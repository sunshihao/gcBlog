import type { Paginated, Tag } from '@gascity/shared'
import { useEffect, useState } from 'react'

import { ApiError, api, errorMessage } from '../api.ts'
import { EmptyState, ErrorBox, Spinner, Toast } from '../components.tsx'

const PAGE_SIZE = 50

interface Editing {
  id: number
  name: string
  slug: string
}

export function TagsPage() {
  const [data, setData] = useState<Paginated<Tag> | null>(null)
  const [allTags, setAllTags] = useState<Tag[]>([])
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [mergeTarget, setMergeTarget] = useState('')
  const [editing, setEditing] = useState<Editing | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState('')
  const [newSlug, setNewSlug] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(searchInput.trim())
      setPage(1)
      setSelected(new Set())
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  // 合并目标的候选列表：不受当前搜索/分页影响。
  useEffect(() => {
    let alive = true
    api<Paginated<Tag>>('/api/tags?limit=200')
      .then((result) => {
        if (alive) setAllTags(result.items)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [version])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')

    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) })
    if (query) params.set('q', query)

    api<Paginated<Tag>>(`/api/tags?${params.toString()}`)
      .then((result) => {
        if (alive) setData(result)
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
  }, [page, query, version])

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1
  const pageItems = data?.items ?? []
  const allSelected = pageItems.length > 0 && pageItems.every((tag) => selected.has(tag.id))

  function refresh(message: string) {
    setNotice(message)
    setVersion((value) => value + 1)
  }

  function toggleSelected(id: number) {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelected((previous) => {
      const next = new Set(previous)
      if (allSelected) {
        for (const tag of pageItems) next.delete(tag.id)
      } else {
        for (const tag of pageItems) next.add(tag.id)
      }
      return next
    })
  }

  async function createTag(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy('create')
    setError('')
    setNotice('')
    try {
      const body: { name: string; slug?: string } = { name: newName.trim() }
      if (newSlug.trim()) body.slug = newSlug.trim()
      const created = await api<Tag>('/api/tags', { method: 'POST', json: body })
      setNewName('')
      setNewSlug('')
      setShowCreate(false)
      refresh(`已创建标签「${created.name}」`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function saveEdit() {
    if (!editing || busy) return
    setBusy(`edit-${editing.id}`)
    setError('')
    setNotice('')
    try {
      await api<Tag>(`/api/tags/${editing.id}`, {
        method: 'PATCH',
        json: { name: editing.name.trim(), slug: editing.slug.trim() },
      })
      setEditing(null)
      refresh('标签已更新')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function deleteTag(tag: Tag) {
    const message =
      tag.count > 0
        ? `标签「${tag.name}」还有 ${tag.count} 篇文章在用。删除会从这些文章上摘除该标签，继续？`
        : `删除标签「${tag.name}」？`
    if (!window.confirm(message)) return

    setBusy(`delete-${tag.id}`)
    setError('')
    setNotice('')
    try {
      const suffix = tag.count > 0 ? '?force=1' : ''
      await api(`/api/tags/${tag.id}${suffix}`, { method: 'DELETE' })
      setSelected((previous) => {
        const next = new Set(previous)
        next.delete(tag.id)
        return next
      })
      refresh(`已删除标签「${tag.name}」`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'in_use') {
        const details = err.details as { count?: number } | undefined
        setError(`标签仍被 ${details?.count ?? tag.count} 篇文章使用，请确认后重试`)
      } else {
        setError(errorMessage(err))
      }
    } finally {
      setBusy('')
    }
  }

  async function mergeSelected() {
    if (busy) return
    const targetTag = allTags.find((tag) => tag.slug === mergeTarget)
    if (!targetTag) {
      setError('请选择要合并到的目标标签')
      return
    }
    const fromSlugs = allTags
      .filter((tag) => selected.has(tag.id) && tag.slug !== mergeTarget)
      .map((tag) => tag.slug)
    if (fromSlugs.length === 0) {
      setError('所选标签里没有需要合并的其它标签')
      return
    }

    setBusy('merge')
    setError('')
    setNotice('')
    try {
      const result = await api<{ merged: number }>('/api/tags/merge', {
        method: 'POST',
        json: { from: fromSlugs, to: mergeTarget },
      })
      setSelected(new Set())
      setMergeTarget('')
      refresh(`已合并 ${result.merged} 个标签到「${targetTag.name}」`)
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
          <h1>标签</h1>
          <p className="muted">共 {data?.total ?? 0} 个标签；计数只统计已发布文章。</p>
        </div>
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => setShowCreate((value) => !value)}
        >
          {showCreate ? '收起' : '+ 新建标签'}
        </button>
      </header>

      {showCreate ? (
        <form className="form-card inline-create" onSubmit={createTag}>
          <label className="field">
            <span>名称</span>
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="例如：Remix"
              autoFocus
            />
          </label>
          <label className="field">
            <span>Slug（留空自动生成）</span>
            <input
              value={newSlug}
              onChange={(event) => setNewSlug(event.target.value)}
              placeholder="remix"
            />
          </label>
          <div className="inline-create-actions">
            <button className="btn" type="submit" disabled={busy === 'create' || !newName.trim()}>
              {busy === 'create' ? '创建中…' : '创建'}
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setShowCreate(false)
                setNewName('')
                setNewSlug('')
              }}
            >
              取消
            </button>
          </div>
        </form>
      ) : null}

      <div className="toolbar">
        <label className="search">
          <span className="visually-hidden">搜索标签</span>
          <input
            type="search"
            placeholder="搜索名称或 slug…"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
      </div>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      {selected.size > 0 ? (
        <div className="bulk-bar" role="region" aria-label="批量合并标签">
          <span>已选 {selected.size} 个标签</span>
          <select
            value={mergeTarget}
            onChange={(event) => setMergeTarget(event.target.value)}
            aria-label="合并目标标签"
          >
            <option value="">合并到…</option>
            {allTags.map((tag) => (
              <option key={tag.id} value={tag.slug}>
                {tag.name}（{tag.count}）
              </option>
            ))}
          </select>
          <button
            className="btn btn-primary btn-small"
            type="button"
            onClick={mergeSelected}
            disabled={busy === 'merge' || !mergeTarget}
          >
            {busy === 'merge' ? '合并中…' : '合并'}
          </button>
          <button
            className="btn btn-ghost btn-small"
            type="button"
            onClick={() => setSelected(new Set())}
          >
            清除选择
          </button>
        </div>
      ) : null}

      {loading && !data ? (
        <Spinner />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title={query ? '没有匹配的标签' : '还没有标签'}
          hint={query ? '换个关键词试试。' : '新建标签，或直接在文章编辑器里输入新标签。'}
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th className="checkbox-cell">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label="全选本页标签"
                  />
                </th>
                <th>名称</th>
                <th>Slug</th>
                <th>已发布文章</th>
                <th className="row-actions-head">操作</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((tag) => {
                const isEditing = editing?.id === tag.id
                return (
                  <tr key={tag.id}>
                    <td className="checkbox-cell">
                      <input
                        type="checkbox"
                        checked={selected.has(tag.id)}
                        onChange={() => toggleSelected(tag.id)}
                        aria-label={`选择标签 ${tag.name}`}
                      />
                    </td>
                    {isEditing ? (
                      <>
                        <td>
                          <input
                            className="cell-input"
                            value={editing.name}
                            onChange={(event) =>
                              setEditing({ ...editing, name: event.target.value })
                            }
                            aria-label="标签名称"
                          />
                        </td>
                        <td>
                          <input
                            className="cell-input"
                            value={editing.slug}
                            onChange={(event) =>
                              setEditing({ ...editing, slug: event.target.value })
                            }
                            aria-label="标签 slug"
                          />
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="cell-strong">{tag.name}</td>
                        <td>
                          <code>{tag.slug}</code>
                        </td>
                      </>
                    )}
                    <td>
                      <span className={tag.count > 0 ? 'badge badge-green' : 'badge badge-gray'}>
                        {tag.count}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        {isEditing ? (
                          <>
                            <button
                              className="btn btn-primary btn-small"
                              type="button"
                              onClick={saveEdit}
                              disabled={busy === `edit-${tag.id}` || !editing.name.trim()}
                            >
                              {busy === `edit-${tag.id}` ? '保存中…' : '保存'}
                            </button>
                            <button
                              className="btn btn-ghost btn-small"
                              type="button"
                              onClick={() => setEditing(null)}
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              className="btn btn-ghost btn-small"
                              type="button"
                              onClick={() =>
                                setEditing({ id: tag.id, name: tag.name, slug: tag.slug })
                              }
                            >
                              编辑
                            </button>
                            <button
                              className="btn btn-danger-ghost btn-small"
                              type="button"
                              onClick={() => deleteTag(tag)}
                              disabled={busy === `delete-${tag.id}`}
                            >
                              {busy === `delete-${tag.id}` ? '删除中…' : '删除'}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <nav className="pagination" aria-label="分页">
        <button
          className="btn btn-ghost"
          type="button"
          disabled={page <= 1}
          onClick={() => setPage((value) => Math.max(1, value - 1))}
        >
          ← 上一页
        </button>
        <span className="muted">
          第 {page} / {totalPages} 页
        </span>
        <button
          className="btn btn-ghost"
          type="button"
          disabled={page >= totalPages}
          onClick={() => setPage((value) => value + 1)}
        >
          下一页 →
        </button>
      </nav>
    </section>
  )
}
