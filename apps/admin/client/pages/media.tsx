import { slugify, UNCATEGORIZED_GROUP } from '@gascity/shared'
import type { Media, MediaGroup, Paginated } from '@gascity/shared'
import { useEffect, useRef, useState } from 'react'

import { ApiError, api, errorMessage, uploadMedia } from '../api.ts'
import { EmptyState, ErrorBox, Spinner, Toast } from '../components.tsx'

const PAGE_SIZE = 48

const ACCEPT_TYPES =
  'image/png,image/jpeg,image/webp,image/gif,image/x-icon,image/vnd.microsoft.icon,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.ico,.svg'

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function dimensions(item: Media): string {
  if (item.width && item.height) return `${item.width}×${item.height}`
  return '尺寸未知'
}

function markdownFor(item: Media): string {
  const alt = item.alt || item.caption || item.original_name
  return `![${alt}](${item.url})`
}

/** `GET /api/media/references` 的引用项（与 409 in_use 的 details.posts 同形）。 */
interface MediaReference {
  id: number
  slug: string
  title: string
}

export function MediaPage() {
  const [groups, setGroups] = useState<MediaGroup[] | null>(null)
  const [items, setItems] = useState<Media[] | null>(null)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [activeGroup, setActiveGroup] = useState<string | null>(null)
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [moveTarget, setMoveTarget] = useState('')
  const [editing, setEditing] = useState<Media | null>(null)
  const [editName, setEditName] = useState('')
  const [editCaption, setEditCaption] = useState('')
  const [editAlt, setEditAlt] = useState('')
  const [editGroup, setEditGroup] = useState(UNCATEGORIZED_GROUP)
  const [showGroupForm, setShowGroupForm] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupSlug, setNewGroupSlug] = useState('')
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState('')
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)
  /** url → 引用它的文章（bead blog-ffh8 3.5）。未加载完时不显示徽标。 */
  const [references, setReferences] = useState<Record<string, MediaReference[]>>({})
  const dragDepth = useRef(0)

  const refresh = () => setVersion((value) => value + 1)

  // 分组与计数
  useEffect(() => {
    let alive = true
    api<MediaGroup[]>('/api/media/groups')
      .then((result) => {
        if (alive) setGroups(result)
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err))
      })
    return () => {
      alive = false
    }
  }, [version])

  // 搜索防抖
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(searchInput.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  // 媒体列表
  useEffect(() => {
    let alive = true
    setLoading(true)
    setItems(null)

    const params = new URLSearchParams()
    if (activeGroup) params.set('group', activeGroup)
    if (query) params.set('q', query)
    params.set('page', String(page))
    params.set('limit', String(PAGE_SIZE))

    api<Paginated<Media>>(`/api/media?${params.toString()}`)
      .then((result) => {
        if (!alive) return
        setItems(result.items)
        setTotal(result.total)
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })

    return () => {
      alive = false
    }
  }, [activeGroup, query, page, version])

  // 引用计数（blog-ffh8 3.5）：当前页每张图的「被哪些文章引用」。
  useEffect(() => {
    const urls = (items ?? []).map((item) => item.url)
    if (urls.length === 0) {
      setReferences({})
      return
    }
    let alive = true
    const params = new URLSearchParams()
    for (const url of urls) params.append('urls', url)
    api<Record<string, MediaReference[]>>(`/api/media/references?${params.toString()}`)
      .then((result) => {
        if (alive) setReferences(result)
      })
      .catch(() => {
        // 计数是辅助信息：接口失败时不打断媒体库主流程。
      })
    return () => {
      alive = false
    }
  }, [items, version])

  const allCount = groups?.reduce((sum, group) => sum + group.count, 0) ?? 0
  const namedGroups = groups?.filter((group) => group.slug !== UNCATEGORIZED_GROUP) ?? []
  const uncategorized = groups?.find((group) => group.slug === UNCATEGORIZED_GROUP)
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  function groupLabel(slug: string): string {
    return groups?.find((group) => group.slug === slug)?.name ?? slug
  }

  function selectGroup(slug: string | null) {
    setActiveGroup(slug)
    setPage(1)
    setSelected(new Set())
    setError('')
  }

  function toggleSelected(id: number) {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function selectAllOnPage() {
    setSelected(new Set((items ?? []).map((item) => item.id)))
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      setNotice(`已复制${label}：${text}`)
    } catch {
      setNotice(`复制失败，请手动复制：${text}`)
    }
  }

  async function uploadFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList)
    if (files.length === 0) return

    const group = activeGroup ?? UNCATEGORIZED_GROUP
    setUploading(true)
    setError('')
    setNotice('')
    let uploaded = 0
    const failures: string[] = []

    for (const file of files) {
      try {
        await uploadMedia(file, group)
        uploaded += 1
      } catch (err) {
        failures.push(`${file.name}: ${errorMessage(err)}`)
      }
    }

    setUploading(false)
    if (uploaded > 0) setNotice(`已上传 ${uploaded} 张图片到「${groupLabel(group)}」`)
    if (failures.length > 0) setError(failures.join('；'))
    setPage(1)
    refresh()
  }

  async function saveGroup() {
    const name = newGroupName.trim()
    if (!name) {
      setError('请填写分组名称')
      return
    }
    const slug = slugify(newGroupSlug.trim() || name) || slugify(name)
    if (!slug) {
      setError('分组标识无效')
      return
    }
    setBusy('group')
    setError('')
    try {
      const group = await api<MediaGroup>('/api/media/groups', {
        method: 'POST',
        json: { slug, name },
      })
      setNotice(`已创建分组「${group.name}」`)
      setShowGroupForm(false)
      setNewGroupName('')
      setNewGroupSlug('')
      setActiveGroup(group.slug)
      setPage(1)
      refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function renameGroup(group: MediaGroup) {
    const name = window.prompt(`重命名分组「${group.name}」`, group.name)
    if (name === null) return
    const trimmed = name.trim()
    if (!trimmed) return
    setError('')
    try {
      await api(`/api/media/groups/${encodeURIComponent(group.slug)}`, {
        method: 'PATCH',
        json: { name: trimmed },
      })
      setNotice(`分组已重命名为「${trimmed}」`)
      refresh()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function removeGroup(group: MediaGroup) {
    const hint =
      group.count > 0
        ? `删除分组「${group.name}」？组内 ${group.count} 张图片将回到「未分组」，文件不会被删除。`
        : `删除空分组「${group.name}」？`
    if (!window.confirm(hint)) return
    setError('')
    try {
      await api(`/api/media/groups/${encodeURIComponent(group.slug)}`, { method: 'DELETE' })
      setNotice(`已删除分组「${group.name}」`)
      if (activeGroup === group.slug) setActiveGroup(null)
      setSelected(new Set())
      refresh()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function moveSelected() {
    if (!moveTarget || selected.size === 0) return
    setBusy('move')
    setError('')
    try {
      for (const id of selected) {
        await api(`/api/media/${id}`, { method: 'PATCH', json: { group: moveTarget } })
      }
      setNotice(`已移动 ${selected.size} 张图片到「${groupLabel(moveTarget)}」`)
      setSelected(new Set())
      setMoveTarget('')
      refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function deleteIds(ids: number[]) {
    if (ids.length === 0) return
    const byId = new Map((items ?? []).map((item) => [item.id, item]))
    const refused: number[] = []
    /** 409 details.posts 来的「图片 → 文章标题」，确认弹窗里列出。 */
    const inUsePosts = new Map<number, MediaReference[]>()
    setBusy('delete')
    setError('')

    for (const id of ids) {
      try {
        await api(`/api/media/${id}`, { method: 'DELETE' })
      } catch (err) {
        if (err instanceof ApiError && err.code === 'in_use') {
          refused.push(id)
          const details = err.details as { posts?: MediaReference[] } | undefined
          if (details?.posts) inUsePosts.set(id, details.posts)
        } else {
          setError(errorMessage(err))
          setBusy('')
          return
        }
      }
    }

    if (refused.length > 0) {
      const lines = refused.map((id) => {
        const name = byId.get(id)?.original_name ?? `#${id}`
        const titles = (inUsePosts.get(id) ?? []).map((post) => `《${post.title}》`)
        return titles.length > 0 ? `${name}（${titles.join('、')}）` : name
      })
      if (window.confirm(`${refused.length} 张图片正被文章引用：\n${lines.join('\n')}\n\n仍要强制删除？`)) {
        for (const id of refused) {
          try {
            await api(`/api/media/${id}?force=1`, { method: 'DELETE' })
          } catch (err) {
            setError(errorMessage(err))
          }
        }
        setNotice(`已强制删除 ${refused.length} 张被引用的图片`)
      } else {
        setNotice('已跳过被文章引用的图片')
      }
    } else {
      setNotice(`已删除 ${ids.length} 张图片`)
    }

    setSelected(new Set())
    setEditing(null)
    setBusy('')
    refresh()
  }

  function startEdit(item: Media) {
    setEditing(item)
    setEditName(item.original_name)
    setEditCaption(item.caption ?? '')
    setEditAlt(item.alt ?? '')
    setEditGroup(item.group_slug)
  }

  async function saveEdit() {
    if (!editing) return
    setBusy('edit')
    setError('')
    try {
      await api<Media>(`/api/media/${editing.id}`, {
        method: 'PATCH',
        json: {
          original_name: editName.trim() || editing.original_name,
          caption: editCaption.trim(),
          alt: editAlt.trim(),
          group: editGroup,
        },
      })
      setNotice('图片信息已保存')
      setEditing(null)
      refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <h1>媒体库</h1>
          <p className="muted">
            支持 png / jpg / jpeg / webp / gif / ico / svg，单个文件 ≤5MB。拖拽图片到右侧即可上传。
          </p>
        </div>
        <label className="btn btn-primary file-button">
          {uploading ? '上传中…' : '+ 上传图片'}
          <input
            type="file"
            multiple
            accept={ACCEPT_TYPES}
            onChange={(event) => {
              const files = event.target.files
              event.target.value = ''
              if (files && files.length > 0) void uploadFiles(files)
            }}
            disabled={uploading}
          />
        </label>
      </header>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      {editing ? (
        <div className="form-card media-edit-panel">
          <div className="media-edit-head">
            <h2>编辑图片 #{editing.id}</h2>
            <button className="btn btn-ghost btn-small" type="button" onClick={() => setEditing(null)}>
              关闭
            </button>
          </div>
          <div className="media-edit-grid">
            <label className="field">
              <span>文件名</span>
              <input value={editName} onChange={(event) => setEditName(event.target.value)} />
            </label>
            <label className="field">
              <span>分组</span>
              <select value={editGroup} onChange={(event) => setEditGroup(event.target.value)}>
                {(groups ?? []).map((group) => (
                  <option key={group.slug} value={group.slug}>
                    {group.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Caption</span>
              <input value={editCaption} onChange={(event) => setEditCaption(event.target.value)} />
            </label>
            <label className="field">
              <span>Alt 文本</span>
              <input value={editAlt} onChange={(event) => setEditAlt(event.target.value)} />
            </label>
          </div>
          <div className="media-edit-actions">
            <a className="btn btn-ghost btn-small" href={editing.url} target="_blank" rel="noreferrer">
              查看原图
            </a>
            <button className="btn btn-danger-ghost btn-small" type="button" onClick={() => void deleteIds([editing.id])}>
              删除图片
            </button>
            <button className="btn btn-primary btn-small" type="button" onClick={() => void saveEdit()} disabled={busy === 'edit'}>
              {busy === 'edit' ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      ) : null}

      <div className="media-layout">
        <aside className="media-sidebar" aria-label="媒体分组">
          <div className="side-card">
            <h2>分组</h2>
            <div className="group-list">
              <button
                type="button"
                className={activeGroup === null ? 'group-item is-active' : 'group-item'}
                onClick={() => selectGroup(null)}
              >
                <span>全部</span>
                <span className="group-count">{allCount}</span>
              </button>

              {namedGroups.map((group) => (
                <div className="group-row" key={group.slug}>
                  <button
                    type="button"
                    className={activeGroup === group.slug ? 'group-item is-active' : 'group-item'}
                    onClick={() => selectGroup(group.slug)}
                  >
                    <span className="group-name">{group.name}</span>
                    <span className="group-count">{group.count}</span>
                  </button>
                  <span className="group-actions">
                    <button type="button" title="重命名分组" aria-label={`重命名 ${group.name}`} onClick={() => void renameGroup(group)}>
                      改
                    </button>
                    <button type="button" title="删除分组" aria-label={`删除 ${group.name}`} onClick={() => void removeGroup(group)}>
                      删
                    </button>
                  </span>
                </div>
              ))}

              {uncategorized ? (
                <button
                  type="button"
                  className={activeGroup === UNCATEGORIZED_GROUP ? 'group-item is-active' : 'group-item'}
                  onClick={() => selectGroup(UNCATEGORIZED_GROUP)}
                >
                  <span>{uncategorized.name}</span>
                  <span className="group-count">{uncategorized.count}</span>
                </button>
              ) : null}
            </div>

            {showGroupForm ? (
              <form
                className="group-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  void saveGroup()
                }}
              >
                <input
                  placeholder="分组名称"
                  value={newGroupName}
                  onChange={(event) => setNewGroupName(event.target.value)}
                  autoFocus
                />
                <input
                  placeholder="标识（可留空）"
                  value={newGroupSlug}
                  onChange={(event) => setNewGroupSlug(event.target.value)}
                />
                <div className="group-form-actions">
                  <button className="btn btn-primary btn-small" type="submit" disabled={busy === 'group'}>
                    创建
                  </button>
                  <button
                    className="btn btn-ghost btn-small"
                    type="button"
                    onClick={() => {
                      setShowGroupForm(false)
                      setNewGroupName('')
                      setNewGroupSlug('')
                    }}
                  >
                    取消
                  </button>
                </div>
              </form>
            ) : (
              <button
                className="btn btn-ghost btn-small btn-block"
                type="button"
                onClick={() => setShowGroupForm(true)}
              >
                + 新建分组
              </button>
            )}
          </div>
        </aside>

        <div
          className={dragging ? 'media-main is-dragging' : 'media-main'}
          onDragEnter={(event) => {
            event.preventDefault()
            dragDepth.current += 1
            setDragging(true)
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => {
            event.preventDefault()
            dragDepth.current -= 1
            if (dragDepth.current <= 0) setDragging(false)
          }}
          onDrop={(event) => {
            event.preventDefault()
            dragDepth.current = 0
            setDragging(false)
            if (event.dataTransfer.files.length > 0) void uploadFiles(event.dataTransfer.files)
          }}
        >
          <div className="media-toolbar">
            <div className="media-toolbar-group">
              <button
                className="btn btn-ghost btn-small"
                type="button"
                onClick={() => (selected.size === (items?.length ?? 0) ? setSelected(new Set()) : selectAllOnPage())}
                disabled={!items || items.length === 0}
              >
                {selected.size === (items?.length ?? 0) && selected.size > 0 ? '取消全选' : '全选本页'}
              </button>
              {selected.size > 0 ? <span className="muted">已选 {selected.size} 张</span> : null}

              {selected.size > 0 ? (
                <>
                  <select value={moveTarget} onChange={(event) => setMoveTarget(event.target.value)} aria-label="移动目标分组">
                    <option value="">移动到…</option>
                    {(groups ?? []).map((group) => (
                      <option key={group.slug} value={group.slug}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn btn-small"
                    type="button"
                    onClick={() => void moveSelected()}
                    disabled={!moveTarget || busy === 'move'}
                  >
                    {busy === 'move' ? '移动中…' : '移动'}
                  </button>
                  <button
                    className="btn btn-danger-ghost btn-small"
                    type="button"
                    onClick={() => {
                      if (window.confirm(`删除选中的 ${selected.size} 张图片？`)) {
                        void deleteIds([...selected])
                      }
                    }}
                    disabled={busy === 'delete'}
                  >
                    {busy === 'delete' ? '删除中…' : '删除所选'}
                  </button>
                </>
              ) : null}
            </div>

            <div className="search">
              <input
                type="search"
                placeholder="搜索文件名 / caption / alt"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                aria-label="搜索媒体"
              />
            </div>
          </div>

          {loading ? (
            <Spinner />
          ) : items && items.length === 0 ? (
            <EmptyState
              title={query ? '没有匹配的图片' : activeGroup ? '该分组还没有图片' : '媒体库为空'}
              hint={
                uploading
                  ? '正在上传…'
                  : `把图片拖到这里，或点右上角上传；目标分组：${groupLabel(activeGroup ?? UNCATEGORIZED_GROUP)}。`
              }
            />
          ) : (
            <ul className="media-grid">
              {items?.map((item) => (
                <li key={item.id} className={selected.has(item.id) ? 'media-card is-selected' : 'media-card'}>
                  <label className="media-check" title={selected.has(item.id) ? '取消选择' : '选择'}>
                    <input
                      type="checkbox"
                      checked={selected.has(item.id)}
                      onChange={() => toggleSelected(item.id)}
                      aria-label={`选择 ${item.original_name}`}
                    />
                  </label>
                  <a className="media-thumb" href={item.url} target="_blank" rel="noreferrer">
                    <img src={item.url} alt={item.alt ?? item.caption ?? item.original_name} loading="lazy" />
                  </a>
                  <div className="media-meta">
                    <code title={item.original_name}>{item.original_name}</code>
                    <span className="muted">
                      {dimensions(item)} · {humanSize(item.bytes)}
                    </span>
                    <span className="media-group-tag">{groupLabel(item.group_slug)}</span>
                    {references[item.url] && references[item.url].length > 0 ? (
                      <span
                        className="media-ref-tag"
                        title={`被引用：${references[item.url]
                          .map((reference) => reference.title)
                          .join('、')}`}
                      >
                        引用 {references[item.url].length} 篇
                      </span>
                    ) : null}
                  </div>
                  <div className="media-actions">
                    <button className="btn btn-ghost btn-small" type="button" onClick={() => void copyText(item.url, ' URL')}>
                      URL
                    </button>
                    <button className="btn btn-ghost btn-small" type="button" onClick={() => void copyText(markdownFor(item), ' Markdown')}>
                      Markdown
                    </button>
                    <button className="btn btn-ghost btn-small" type="button" onClick={() => startEdit(item)}>
                      编辑
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {total > PAGE_SIZE ? (
            <div className="pagination">
              <button
                className="btn btn-ghost btn-small"
                type="button"
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={page <= 1 || loading}
              >
                上一页
              </button>
              <span className="muted">
                第 {page} / {pageCount} 页 · 共 {total} 张
              </span>
              <button
                className="btn btn-ghost btn-small"
                type="button"
                onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                disabled={page >= pageCount || loading}
              >
                下一页
              </button>
            </div>
          ) : null}

          {dragging ? (
            <div className="media-drop-hint" aria-hidden="true">
              松开鼠标，上传到「{groupLabel(activeGroup ?? UNCATEGORIZED_GROUP)}」
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
