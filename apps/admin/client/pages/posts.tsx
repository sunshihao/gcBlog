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
import { MediaPicker } from '../media-picker.tsx'
import { Link, navigate } from '../router.tsx'

type Filter = 'all' | 'draft' | 'published'
// v1.10：管理端列表在共享 PostSummary 上附加 pinned（服务端 JSON 已包含）。
type AdminPostSummary = PostSummary & {
  status?: PostStatus
  updated_at?: string
  pinned: boolean
}

/** 与服务端 ORDER BY 一致：pinned DESC, 发布时间/更新时间 DESC, id DESC。 */
function sortByPinnedThenDate(items: AdminPostSummary[]): AdminPostSummary[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const aDate = a.published_at ?? a.updated_at ?? ''
    const bDate = b.published_at ?? b.updated_at ?? ''
    if (aDate !== bDate) return aDate < bDate ? 1 : -1
    return b.id - a.id
  })
}

function PinIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill={active ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9 3.5h6l-.7 5.2 3.2 2.5a1 1 0 0 1-.6 1.8H6.1a1 1 0 0 1-.6-1.8l3.2-2.5L8 3.5" />
      <path d="M12 13v7.5" />
    </svg>
  )
}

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
  const [pinningIds, setPinningIds] = useState<Set<number>>(() => new Set())
  const [coverTarget, setCoverTarget] = useState<AdminPostSummary | null>(null)
  const [coverSavingId, setCoverSavingId] = useState<number | null>(null)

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

  async function togglePinned(post: AdminPostSummary) {
    if (pinningIds.has(post.id)) return
    const next = !post.pinned
    setError('')

    setPinningIds((current) => new Set(current).add(post.id))
    // 乐观更新：先切换并按置顶优先重排，请求失败时回滚。
    setData((current) =>
      current
        ? {
            ...current,
            items: sortByPinnedThenDate(
              current.items.map((item) =>
                item.id === post.id ? { ...item, pinned: next } : item,
              ),
            ),
          }
        : current,
    )

    try {
      await api<AdminPostSummary>(`/api/posts/${post.id}`, {
        method: 'PATCH',
        json: { pinned: next },
      })
      setNotice(next ? `已置顶《${post.title}》` : `已取消置顶《${post.title}》`)
      // 重新拉取，保证跨页位置与服务端排序一致。
      setVersion((value) => value + 1)
    } catch (err) {
      setData((current) =>
        current
          ? {
              ...current,
              items: sortByPinnedThenDate(
                current.items.map((item) =>
                  item.id === post.id ? { ...item, pinned: post.pinned } : item,
                ),
              ),
            }
          : current,
      )
      setError(errorMessage(err))
    } finally {
      setPinningIds((current) => {
        const nextSet = new Set(current)
        nextSet.delete(post.id)
        return nextSet
      })
    }
  }

  async function setCover(post: AdminPostSummary, url: string) {
    setCoverTarget(null)
    setCoverSavingId(post.id)
    setError('')
    try {
      await api<AdminPostSummary>(`/api/posts/${post.id}`, {
        method: 'PATCH',
        json: { cover_url: url },
      })
      setNotice(`已更新《${post.title}》封面`)
      setVersion((value) => value + 1)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setCoverSavingId(null)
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
              <button
                type="button"
                className={post.cover_url ? 'post-cover' : 'post-cover post-cover-empty'}
                onClick={() => navigate(`/posts/${post.id}/edit`)}
                aria-label={`编辑《${post.title}》`}
                title={post.cover_url ? '查看 / 编辑文章' : '尚未设置封面，点击进入编辑'}
              >
                {post.cover_url ? (
                  <img src={post.cover_url} alt="" loading="lazy" />
                ) : (
                  <span>无封面</span>
                )}
              </button>
              <div className="post-main">
                <div className="post-title-line">
                  <Link href={`/posts/${post.id}/edit`} className="post-title">
                    {post.title}
                  </Link>
                  <PostStatusBadge status={post.status ?? 'published'} />
                  {post.pinned ? <span className="badge badge-blue">置顶</span> : null}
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
                  type="button"
                  className={post.pinned ? 'pin-toggle is-pinned' : 'pin-toggle'}
                  aria-pressed={post.pinned}
                  aria-label={post.pinned ? `取消置顶《${post.title}》` : `置顶《${post.title}》`}
                  title={post.pinned ? '取消置顶' : '置顶到列表最前'}
                  disabled={pinningIds.has(post.id)}
                  onClick={() => togglePinned(post)}
                >
                  <PinIcon active={post.pinned} />
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => setCoverTarget(post)}
                  disabled={coverSavingId === post.id}
                >
                  {coverSavingId === post.id ? '设置中…' : '设置封面'}
                </button>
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

      {coverTarget ? (
        <MediaPicker
          title={`为《${coverTarget.title}》设置封面`}
          onClose={() => setCoverTarget(null)}
          onPick={(url) => void setCover(coverTarget, url)}
        />
      ) : null}
    </section>
  )
}
