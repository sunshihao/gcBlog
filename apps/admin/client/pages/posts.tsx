import type { Paginated, PostStatus, PostSummary } from '@gascity/shared'
import { formatDate } from '@gascity/shared'
import { useEffect, useState } from 'react'

import { api, errorMessage } from '../api.ts'
import {
  ConfirmButton,
  EmptyState,
  ErrorBox,
  PostStatusBadge,
  Spinner,
  TagChips,
  Toast,
} from '../components.tsx'
import { Link, navigate } from '../router.tsx'

type Filter = 'all' | 'draft' | 'published'
type AdminPostSummary = PostSummary & { status?: PostStatus; updated_at?: string }

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'published', label: '已发布' },
  { value: 'draft', label: '草稿' },
]

export function PostsPage() {
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Paginated<AdminPostSummary> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')

    const params = new URLSearchParams({
      status: filter,
      page: String(page),
      limit: '10',
    })
    if (debouncedQuery) params.set('q', debouncedQuery)

    api<Paginated<AdminPostSummary>>(`/api/posts?${params.toString()}`)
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
  }, [filter, page, debouncedQuery, version])

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1

  async function removePost(post: PostSummary) {
    try {
      await api(`/api/posts/${post.id}`, { method: 'DELETE' })
      setNotice(`已删除《${post.title}》`)
      setVersion((value) => value + 1)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <h1>文章</h1>
          <p className="muted">共 {data?.total ?? 0} 篇</p>
        </div>
        <button className="btn btn-primary" type="button" onClick={() => navigate('/posts/new')}>
          + 新建文章
        </button>
      </header>

      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="筛选文章状态">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={filter === item.value}
              className={filter === item.value ? 'segment is-active' : 'segment'}
              onClick={() => {
                setFilter(item.value)
                setPage(1)
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <label className="search">
          <span className="visually-hidden">搜索文章</span>
          <input
            type="search"
            placeholder="搜索标题、摘要或正文…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      {loading && !data ? (
        <Spinner />
      ) : data && data.items.length === 0 ? (
        <EmptyState title="还没有文章" hint="点击右上角「新建文章」开始写作。" />
      ) : (
        <ul className="post-list">
          {data?.items.map((post) => (
            <li key={post.id} className="post-row">
              <div className="post-main">
                <div className="post-title-line">
                  <Link href={`/posts/${post.id}/edit`} className="post-title">
                    {post.title}
                  </Link>
                  <PostStatusBadge status={post.status ?? 'published'} />
                  {post.featured ? <span className="badge badge-amber">精选</span> : null}
                </div>
                <p className="post-excerpt">{post.excerpt || '（无摘要）'}</p>
                <div className="post-meta">
                  <code>/{post.slug}</code>
                  <span>{formatDate(post.published_at ?? post.updated_at)}</span>
                  <span>{post.reading_minutes} 分钟</span>
                  <TagChips tags={post.tags} />
                </div>
              </div>
              <div className="post-actions">
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => navigate(`/posts/${post.id}/edit`)}
                >
                  编辑
                </button>
                <ConfirmButton
                  onConfirm={() => removePost(post)}
                  confirmText={`删除《${post.title}》及其评论、点赞？`}
                >
                  删除
                </ConfirmButton>
              </div>
            </li>
          ))}
        </ul>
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
