import type { AdminComment, CommentStatus } from '@gascity/shared'
import { formatDate } from '@gascity/shared'
import { useEffect, useState } from 'react'

import { api, errorMessage } from '../api.ts'
import {
  CommentStatusBadge,
  EmptyState,
  ErrorBox,
  Spinner,
  Toast,
} from '../components.tsx'
import { Link } from '../router.tsx'

type Filter = CommentStatus | 'all'

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'pending', label: '待审核' },
  { value: 'approved', label: '已通过' },
  { value: 'spam', label: '垃圾' },
  { value: 'all', label: '全部' },
]

export function CommentsPage() {
  const [filter, setFilter] = useState<Filter>('pending')
  const [items, setItems] = useState<AdminComment[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')

    api<AdminComment[]>(`/api/comments?status=${filter}`)
      .then((result) => {
        if (alive) setItems(result)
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
  }, [filter, version])

  async function setStatus(comment: AdminComment, status: CommentStatus) {
    try {
      await api(`/api/comments/${comment.id}`, { method: 'PATCH', json: { status } })
      setNotice(`已将 ${comment.author} 的评论标记为「${status}」`)
      setVersion((value) => value + 1)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <h1>评论审核</h1>
          <p className="muted">待审核的评论不会出现在博客端。</p>
        </div>
      </header>

      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="筛选评论状态">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={filter === item.value}
              className={filter === item.value ? 'segment is-active' : 'segment'}
              onClick={() => setFilter(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      {loading && !items ? (
        <Spinner />
      ) : items && items.length === 0 ? (
        <EmptyState title="没有评论" hint="这个筛选条件下暂时没有内容。" />
      ) : (
        <ul className="comment-list">
          {items?.map((comment) => (
            <li key={comment.id} className="comment-card">
              <div className="comment-head">
                <strong>{comment.author}</strong>
                <CommentStatusBadge status={comment.status} />
                <span className="muted">
                  {formatDate(comment.created_at)} · 文章{' '}
                  <Link href={`/posts/${comment.post_id}/edit`} className="inline-link">
                    /{comment.post_slug}
                  </Link>
                </span>
              </div>
              <p className="comment-body">{comment.body}</p>
              <div className="comment-actions">
                {comment.status !== 'approved' ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => setStatus(comment, 'approved')}
                  >
                    通过
                  </button>
                ) : null}
                {comment.status !== 'spam' ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => setStatus(comment, 'spam')}
                  >
                    标为垃圾
                  </button>
                ) : null}
                {comment.status !== 'pending' ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => setStatus(comment, 'pending')}
                  >
                    重新挂起
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
