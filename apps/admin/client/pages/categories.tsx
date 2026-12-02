import type { Category, Paginated } from '@gascity/shared'
import { UNCATEGORIZED_CATEGORY } from '@gascity/shared'
import { useEffect, useState } from 'react'

import { api, errorMessage } from '../api.ts'
import { EmptyState, ErrorBox, Spinner, Toast } from '../components.tsx'

const PAGE_SIZE = 50

interface Editing {
  id: number
  name: string
  slug: string
  description: string
  sort: string
}

export function CategoriesPage() {
  const [data, setData] = useState<Paginated<Category> | null>(null)
  const [allCategories, setAllCategories] = useState<Category[]>([])
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Editing | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState('')
  const [newSlug, setNewSlug] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newSort, setNewSort] = useState('0')
  const [deleteFor, setDeleteFor] = useState<Category | null>(null)
  const [reassign, setReassign] = useState(UNCATEGORIZED_CATEGORY)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(searchInput.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  // 删除转移与编辑用的完整分类列表（不受搜索/分页影响）。
  useEffect(() => {
    let alive = true
    api<Paginated<Category>>('/api/categories?limit=200')
      .then((result) => {
        if (alive) setAllCategories(result.items)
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

    api<Paginated<Category>>(`/api/categories?${params.toString()}`)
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

  function refresh(message: string) {
    setNotice(message)
    setVersion((value) => value + 1)
  }

  async function createCategory(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy('create')
    setError('')
    setNotice('')
    try {
      const body: { name: string; slug?: string; description?: string; sort?: number } = {
        name: newName.trim(),
      }
      if (newSlug.trim()) body.slug = newSlug.trim()
      if (newDescription.trim()) body.description = newDescription.trim()
      const sort = Number.parseInt(newSort, 10)
      if (Number.isInteger(sort)) body.sort = sort

      const created = await api<Category>('/api/categories', { method: 'POST', json: body })
      setNewName('')
      setNewSlug('')
      setNewDescription('')
      setNewSort('0')
      setShowCreate(false)
      refresh(`已创建分类「${created.name}」`)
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
      const sort = Number.parseInt(editing.sort, 10)
      await api<Category>(`/api/categories/${editing.id}`, {
        method: 'PATCH',
        json: {
          name: editing.name.trim(),
          slug: editing.slug.trim(),
          description: editing.description.trim() || null,
          sort: Number.isInteger(sort) ? sort : 0,
        },
      })
      setEditing(null)
      refresh('分类已更新')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  function askDelete(category: Category) {
    setDeleteFor(category)
    setReassign(UNCATEGORIZED_CATEGORY)
    setError('')
    setNotice('')
  }

  async function confirmDelete() {
    if (!deleteFor || busy) return
    setBusy(`delete-${deleteFor.id}`)
    setError('')
    setNotice('')
    try {
      await api(
        `/api/categories/${deleteFor.id}?reassign=${encodeURIComponent(reassign)}`,
        { method: 'DELETE' },
      )
      const target = allCategories.find((category) => category.slug === reassign)
      setNotice(
        `已删除分类「${deleteFor.name}」，文章转移到「${target?.name ?? reassign}」`,
      )
      setDeleteFor(null)
      setVersion((value) => value + 1)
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
          <h1>分类</h1>
          <p className="muted">
            一篇文章一个分类；共 {data?.total ?? 0} 个分类，计数只统计已发布文章。
          </p>
        </div>
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => setShowCreate((value) => !value)}
        >
          {showCreate ? '收起' : '+ 新建分类'}
        </button>
      </header>

      {showCreate ? (
        <form className="form-card inline-create category-create" onSubmit={createCategory}>
          <label className="field">
            <span>名称</span>
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="例如：技术"
              autoFocus
            />
          </label>
          <label className="field">
            <span>Slug（留空自动生成）</span>
            <input
              value={newSlug}
              onChange={(event) => setNewSlug(event.target.value)}
              placeholder="tech"
            />
          </label>
          <label className="field field-wide">
            <span>描述（可选）</span>
            <input
              value={newDescription}
              onChange={(event) => setNewDescription(event.target.value)}
              placeholder="一句话说明这个分类"
            />
          </label>
          <label className="field field-narrow">
            <span>排序</span>
            <input
              type="number"
              value={newSort}
              onChange={(event) => setNewSort(event.target.value)}
            />
          </label>
          <div className="inline-create-actions">
            <button className="btn" type="submit" disabled={busy === 'create' || !newName.trim()}>
              {busy === 'create' ? '创建中…' : '创建'}
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => setShowCreate(false)}
            >
              取消
            </button>
          </div>
        </form>
      ) : null}

      {deleteFor ? (
        <div className="form-card delete-panel" role="region" aria-label="删除分类">
          <div>
            <strong>删除分类「{deleteFor.name}」</strong>
            <p className="muted">
              该分类下的 {deleteFor.count} 篇已发布文章（以及草稿）会转移到所选分类。
            </p>
          </div>
          <label className="field field-narrow">
            <span>转移到</span>
            <select value={reassign} onChange={(event) => setReassign(event.target.value)}>
              {allCategories
                .filter((category) => category.id !== deleteFor.id)
                .map((category) => (
                  <option key={category.id} value={category.slug}>
                    {category.name}（{category.count}）
                  </option>
                ))}
            </select>
          </label>
          <div className="inline-create-actions">
            <button
              className="btn btn-primary"
              type="button"
              onClick={confirmDelete}
              disabled={busy === `delete-${deleteFor.id}`}
            >
              {busy === `delete-${deleteFor.id}` ? '删除中…' : '确认删除'}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setDeleteFor(null)}>
              取消
            </button>
          </div>
        </div>
      ) : null}

      <div className="toolbar">
        <label className="search">
          <span className="visually-hidden">搜索分类</span>
          <input
            type="search"
            placeholder="搜索名称、slug 或描述…"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
      </div>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      {loading && !data ? (
        <Spinner />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title={query ? '没有匹配的分类' : '还没有分类'}
          hint={query ? '换个关键词试试。' : '新建分类后即可在文章编辑器里选择。'}
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>名称</th>
                <th>Slug</th>
                <th>描述</th>
                <th className="numeric-cell">排序</th>
                <th className="numeric-cell">已发布文章</th>
                <th className="row-actions-head">操作</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((category) => {
                const isEditing = editing?.id === category.id
                const isReserved = category.slug === UNCATEGORIZED_CATEGORY
                return (
                  <tr key={category.id}>
                    {isEditing ? (
                      <>
                        <td>
                          <input
                            className="cell-input"
                            value={editing.name}
                            onChange={(event) =>
                              setEditing({ ...editing, name: event.target.value })
                            }
                            aria-label="分类名称"
                          />
                        </td>
                        <td>
                          <input
                            className="cell-input"
                            value={editing.slug}
                            onChange={(event) =>
                              setEditing({ ...editing, slug: event.target.value })
                            }
                            aria-label="分类 slug"
                            disabled={isReserved}
                            title={isReserved ? '未分类的 slug 不可修改' : undefined}
                          />
                        </td>
                        <td>
                          <input
                            className="cell-input"
                            value={editing.description}
                            onChange={(event) =>
                              setEditing({ ...editing, description: event.target.value })
                            }
                            aria-label="分类描述"
                          />
                        </td>
                        <td>
                          <input
                            className="cell-input numeric-cell"
                            type="number"
                            value={editing.sort}
                            onChange={(event) =>
                              setEditing({ ...editing, sort: event.target.value })
                            }
                            aria-label="分类排序"
                          />
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="cell-strong">
                          {category.name}
                          {isReserved ? <span className="badge badge-gray">保留</span> : null}
                        </td>
                        <td>
                          <code>{category.slug}</code>
                        </td>
                        <td className="cell-muted">{category.description || '—'}</td>
                        <td className="numeric-cell">{category.sort}</td>
                      </>
                    )}
                    <td className="numeric-cell">
                      <span
                        className={
                          category.count > 0 ? 'badge badge-green' : 'badge badge-gray'
                        }
                      >
                        {category.count}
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
                              disabled={busy === `edit-${category.id}` || !editing.name.trim()}
                            >
                              {busy === `edit-${category.id}` ? '保存中…' : '保存'}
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
                                setEditing({
                                  id: category.id,
                                  name: category.name,
                                  slug: category.slug,
                                  description: category.description ?? '',
                                  sort: String(category.sort),
                                })
                              }
                            >
                              编辑
                            </button>
                            {isReserved ? (
                              <span className="muted reserved-hint">不可删除</span>
                            ) : (
                              <button
                                className="btn btn-danger-ghost btn-small"
                                type="button"
                                onClick={() => askDelete(category)}
                              >
                                删除
                              </button>
                            )}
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
