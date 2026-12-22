import { slugify, UNCATEGORIZED_GROUP } from '@gascity/shared'
import type { Media, MediaGroup, Paginated } from '@gascity/shared'
import { useEffect, useRef, useState } from 'react'

import { ApiError, api, errorMessage, uploadMedia } from '../api.ts'
import { EmptyState, ErrorBox, Spinner, Toast } from '../components.tsx'

const PAGE_SIZE = 48

const ACCEPT_TYPES =
  'image/png,image/jpeg,image/webp,image/gif,image/x-icon,image/svg+xml,' +
  'video/mp4,video/webm,video/ogg,video/quicktime,' +
  'application/pdf,application/msword,application/vnd.ms-excel,application/vnd.ms-powerpoint,' +
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document,' +
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,' +
  'application/vnd.openxmlformats-officedocument.presentationml.presentation,' +
  'text/plain,text/markdown,text/csv,application/zip,' +
  '.png,.jpg,.jpeg,.webp,.gif,.ico,.svg,' +
  '.mp4,.webm,.ogv,.mov,' +
  '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.zip'

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/** 媒体类型（2026-12-15）：缩略图渲染和 Markdown 生成都要用。 */
function kindOf(item: Media): 'image' | 'video' | 'document' {
  const mime = (item.mime ?? '').toLowerCase()
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  return 'document'
}

/** 文档缩略图上的角标文字（扩展名）。 */
function docBadge(item: Media): string {
  const name = item.original_name || item.url
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toUpperCase().slice(0, 5) : 'FILE'
}

function dimensions(item: Media): string {
  if (item.width && item.height) return `${item.width}×${item.height}`
  // 视频/文档本来就没有宽高，报「尺寸未知」会让人以为探测失败
  return kindOf(item) === 'image' ? '尺寸未知' : '—'
}

function markdownFor(item: Media): string {
  const alt = item.alt || item.caption || item.original_name
  const kind = kindOf(item)
  // 视频/文档不能用图片语法：`![](x.mp4)` 在正文里只会渲染成一个破图。
  if (kind === 'video') {
    return `<video src="${item.url}" controls playsinline preload="metadata"></video>`
  }
  if (kind === 'document') return `[${alt}](${item.url})`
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
  /** 类型筛选（2026-12-15）：null = 全部。 */
  const [activeKind, setActiveKind] = useState<'image' | 'video' | 'document' | null>(null)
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
    if (activeKind) params.set('kind', activeKind)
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
  }, [activeGroup, activeKind, query, page, version])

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
    if (uploaded > 0) setNotice(`已上传 ${uploaded} 个文件到「${groupLabel(group)}」`)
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
        ? `删除分组「${group.name}」？组内 ${group.count} 个文件将回到「未分组」，文件不会被删除。`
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
      setNotice(`已移动 ${selected.size} 个文件到「${groupLabel(moveTarget)}」`)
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
    /** 409 details.theme 来的主题设置引用（封面/Logo/头像等）。 */
    const inUseTheme = new Map<number, Array<{ key: string; label: string; group: string }>>()
    setBusy('delete')
    setError('')

    for (const id of ids) {
      try {
        await api(`/api/media/${id}`, { method: 'DELETE' })
      } catch (err) {
        if (err instanceof ApiError && err.code === 'in_use') {
          refused.push(id)
          const details = err.details as
            | { posts?: MediaReference[]; theme?: Array<{ key: string; label: string; group: string }> }
            | undefined
          if (details?.posts) inUsePosts.set(id, details.posts)
          if (details?.theme) inUseTheme.set(id, details.theme)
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
        const theme = (inUseTheme.get(id) ?? []).map((ref) => `${ref.group ? `${ref.group}·` : ''}${ref.label}`)
        const parts = [...titles, ...(theme.length ? [`主题：${theme.join('、')}`] : [])]
        return parts.length > 0 ? `${name}（${parts.join('；')}）` : name
      })
      if (
        window.confirm(
          `${refused.length} 个文件正被文章或主题设置引用：\n${lines.join('\n')}\n\n仍要强制删除？强制删除会同时清空主题里对这些媒体的引用并触发重建。`,
        )
      ) {
        for (const id of refused) {
          try {
            await api(`/api/media/${id}?force=1`, { method: 'DELETE' })
          } catch (err) {
            setError(errorMessage(err))
          }
        }
        setNotice(`已强制删除 ${refused.length} 个被引用的文件（主题引用已清空）`)
      } else {
        setNotice('已跳过被文章或主题引用的文件')
      }
    } else {
      setNotice(`已删除 ${ids.length} 个文件`)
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
            图片 png / jpg / jpeg / webp / gif / ico / svg（≤5MB）；
            视频 mp4 / webm / ogv / mov（≤100MB）；
            文档 pdf / doc / docx / xls / xlsx / ppt / pptx / txt / md / csv / zip（≤20MB）。
            拖拽文件到右侧即可上传。
          </p>
          <p className="muted">
            视频清晰度命名规则：原片 <code>name.mp4</code>；2K 版命名为{' '}
            <code>name#2k.mp4</code>，4K 版命名为 <code>name#4k.mp4</code>
            （原名后加 #2k / #4k，扩展名前）。首页封面在 2K 及以上显示器会自动尝试使用对应版本，找不到则回退原片。
          </p>
        </div>
        <label className="btn btn-primary file-button">
          {uploading ? '上传中…' : '+ 上传文件'}
          <input
            type="file"
            multiple
            accept={ACCEPT_TYPES}
            onChange={(event) => {
              // 先把 FileList 拷进数组再清 value（2026-12-15 修）。
              // FileList 是**活引用**：input.value='' 会立刻把它的 length
              // 清成 0，之后再判断 files.length 就永远是 0 ——
              // 表现是「选了文件完全没反应」，而且不报错。
              const files = Array.from(event.target.files ?? [])
              event.target.value = ''
              if (files.length > 0) void uploadFiles(files)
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
          {/* 类型筛选（2026-12-15）：图片 / 视频 / 文档。
              媒体库里混着三类文件，没有分类的话找一段视频要翻好几页。 */}
          <div className="media-kinds" role="tablist" aria-label="按类型筛选">
            {([
              ['all', '全部'],
              ['image', '图片'],
              ['video', '视频'],
              ['document', '文档'],
            ] as const).map(([value, label]) => {
              const isActive = value === 'all' ? activeKind === null : activeKind === value
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={isActive ? 'media-kind is-active' : 'media-kind'}
                  onClick={() => {
                    setActiveKind(value === 'all' ? null : value)
                    setPage(1)
                    setSelected(new Set())
                  }}
                >
                  {label}
                </button>
              )
            })}
          </div>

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
              {selected.size > 0 ? <span className="muted">已选 {selected.size} 个</span> : null}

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
                      if (window.confirm(`删除选中的 ${selected.size} 个文件？`)) {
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
              title={query ? '没有匹配的文件' : activeGroup ? '该分组还没有文件' : '媒体库为空'}
              hint={
                uploading
                  ? '正在上传…'
                  : `把文件拖到这里，或点右上角上传；目标分组：${groupLabel(activeGroup ?? UNCATEGORIZED_GROUP)}。`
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
                    {kindOf(item) === 'image' ? (
                      <img src={item.url} alt={item.alt ?? item.caption ?? item.original_name} loading="lazy" />
                    ) : kindOf(item) === 'video' ? (
                      // 视频用 <video> 取首帧当封面；preload=metadata 不会下载整个文件
                      <>
                        <video
                          src={item.url}
                          muted
                          playsInline
                          preload="metadata"
                          aria-label={item.original_name}
                        />
                        {/* 首帧可能全黑或没解码出来，叠一个播放键保证一眼能认出是视频 */}
                        <span className="media-thumb__play" aria-hidden="true">
                          <svg viewBox="0 0 24 24" fill="currentColor">
                            <path d="M8 5v14l11-7z" />
                          </svg>
                        </span>
                      </>
                    ) : (
                      // 文档没有画面，用一个带扩展名的占位块
                      <span className="media-thumb__doc" aria-hidden="true">
                        <span className="media-thumb__ext">{docBadge(item)}</span>
                      </span>
                    )}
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
