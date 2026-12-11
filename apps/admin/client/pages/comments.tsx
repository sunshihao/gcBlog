import type {
  AdminComment,
  AdminGuestbookEntry,
  CommentStatus,
  GuestbookStatus,
  Paginated,
} from '@gascity/shared'
import { formatDate } from '@gascity/shared'
import { useEffect, useState } from 'react'

import { api, errorMessage } from '../api.ts'
import {
  CommentStatusBadge,
  ConfirmButton,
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

const GUESTBOOK_PAGE_SIZE = 20

type CommentsTab = 'post' | 'guestbook'

const COMMENTS_TABS: Array<{ value: CommentsTab; label: string }> = [
  { value: 'post', label: '文章评论' },
  { value: 'guestbook', label: '留言板' },
]

const SUMMARY_LENGTH = 80

function initialTab(): CommentsTab {
  return window.location.hash === '#guestbook' ? 'guestbook' : 'post'
}

/** 把服务端清洗后的 body_html 压成列表摘要用的纯文本（前 80 字）。 */
function plainTextFromHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|li|blockquote|pre)>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 评论正文：body_html 已在服务端完成转义、marked 渲染与白名单清洗。
 * 列表默认显示 80 字纯文本摘要；长文可展开查看完整富文本。
 */
function CommentContent({ body, html }: { body: string; html: string }) {
  if (!html) return <p className="comment-body">{body}</p>

  const summary = plainTextFromHtml(html)
  if (summary.length <= SUMMARY_LENGTH) {
    return (
      <div
        className="comment-body comment-body-rich"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    )
  }

  return (
    <details className="comment-body comment-body-rich comment-details">
      <summary>{summary.slice(0, SUMMARY_LENGTH)}…</summary>
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </details>
  )
}

function ArticleCommentsPanel() {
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
    <>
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
              <CommentContent body={comment.body} html={comment.body_html} />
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
    </>
  )
}

function ReplyStatusBadge({ status }: { status?: 'pending' | 'approved' | 'spam' }) {
  if (!status) return null
  const tone = status === 'approved' ? 'badge-green' : status === 'spam' ? 'badge-red' : 'badge-amber'
  const label = status === 'approved' ? '已通过' : status === 'spam' ? '垃圾' : '待审'
  return <span className={`badge ${tone}`}>{label}</span>
}

function GuestbookCard({
  entry,
  onPatch,
  onDelete,
  onModerateReply,
  onDeleteReply,
}: {
  entry: AdminGuestbookEntry
  onPatch: (entry: AdminGuestbookEntry, patch: { status?: GuestbookStatus; reply_body?: string }) => Promise<void>
  onDelete: (entry: AdminGuestbookEntry) => void
  onModerateReply: (replyId: number, status: 'approved' | 'spam') => Promise<void>
  onDeleteReply: (replyId: number) => Promise<void>
}) {
  const [reply, setReply] = useState(entry.reply_body ?? '')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setReply(entry.reply_body ?? '')
  }, [entry.reply_body])

  async function saveReply() {
    setSaving(true)
    try {
      await onPatch(entry, { reply_body: reply })
    } finally {
      setSaving(false)
    }
  }

  return (
    <li className="comment-card">
      <div className="comment-head">
        <strong>{entry.author}</strong>
        <CommentStatusBadge status={entry.status} />
        <span className="muted">{formatDate(entry.created_at)}</span>
        <span className="muted">{entry.email ?? '未留邮箱'}</span>
        <span className="muted">IP {entry.ip_hash ? entry.ip_hash.slice(0, 8) : '—'}</span>
      </div>

      <CommentContent body={entry.body} html={entry.body_html} />

      {entry.reply_body ? (
        <div className="guestbook-reply">
          <div className="muted">
            管理员回复{entry.reply_at ? ` · ${formatDate(entry.reply_at)}` : ''}
          </div>
          <p className="comment-body">{entry.reply_body}</p>
        </div>
      ) : null}

      <div className="comment-actions">
        {entry.status !== 'approved' ? (
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => onPatch(entry, { status: 'approved' })}
          >
            通过
          </button>
        ) : null}
        {entry.status !== 'spam' ? (
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => onPatch(entry, { status: 'spam' })}
          >
            标为垃圾
          </button>
        ) : null}
        {entry.status !== 'pending' ? (
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => onPatch(entry, { status: 'pending' })}
          >
            重新挂起
          </button>
        ) : null}
        <ConfirmButton
          onConfirm={() => onDelete(entry)}
          confirmText={`删除 ${entry.author} 的留言及其回复？`}
        >
          删除
        </ConfirmButton>
      </div>

      {/* 访客回复（单层）—— 待审的要在这里通过/标垃圾，2026-12-11 */}
      {(entry.all_replies ?? []).length > 0 && (
        <div className="guestbook-replies">
          <div className="muted guestbook-replies__title">
            访客回复（{(entry.all_replies ?? []).length}）
          </div>
          {(entry.all_replies ?? []).map((reply) => (
            <div key={reply.id} className="guestbook-reply-item">
              <div className="guestbook-reply-item__head">
                <strong>{reply.author}</strong>
                {reply.is_owner && <span className="badge">站长</span>}
                {reply.reply_to_author && (
                  <span className="muted">回复 @{reply.reply_to_author}</span>
                )}
                <span className="muted">{formatDate(reply.created_at)}</span>
                <ReplyStatusBadge status={reply.status} />
              </div>
              <p className="comment-body">{reply.body}</p>
              <div className="comment-actions">
                {reply.status !== 'approved' && (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => void onModerateReply(reply.id, 'approved')}
                  >
                    通过
                  </button>
                )}
                {reply.status !== 'spam' && (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => void onModerateReply(reply.id, 'spam')}
                  >
                    标为垃圾
                  </button>
                )}
                <ConfirmButton
                  onConfirm={() => void onDeleteReply(reply.id)}
                  confirmText={`删除 ${reply.author} 的这条回复？`}
                >
                  删除
                </ConfirmButton>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="guestbook-reply-form">
        <textarea
          className="textarea-small"
          placeholder="回复这条留言…（留空保存可清除回复）"
          value={reply}
          onChange={(event) => setReply(event.target.value)}
        />
        <button
          className="btn btn-ghost"
          type="button"
          disabled={saving || reply === (entry.reply_body ?? '')}
          onClick={saveReply}
        >
          {saving ? '保存中…' : '保存回复'}
        </button>
      </div>
    </li>
  )
}

function GuestbookPanel() {
  const [filter, setFilter] = useState<Filter>('pending')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<
    (Paginated<AdminGuestbookEntry> & { pending_replies?: number }) | null
  >(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')

    api<Paginated<AdminGuestbookEntry>>(
      `/api/guestbook?status=${filter}&page=${page}&limit=${GUESTBOOK_PAGE_SIZE}`,
    )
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
  }, [filter, page, version])

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.limit ?? GUESTBOOK_PAGE_SIZE)))

  // 删除最后一页的最后一条后回落到有效页。
  useEffect(() => {
    if (data && page > totalPages) setPage(totalPages)
  }, [data, page, totalPages])

  function changeFilter(next: Filter) {
    setFilter(next)
    setPage(1)
  }

  async function patchEntry(
    entry: AdminGuestbookEntry,
    patch: { status?: GuestbookStatus; reply_body?: string },
  ) {
    try {
      await api(`/api/guestbook/${entry.id}`, { method: 'PATCH', json: patch })
      setNotice(
        patch.status
          ? `已将 ${entry.author} 的留言标记为「${patch.status}」`
          : `已保存对 ${entry.author} 的回复`,
      )
      setVersion((value) => value + 1)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function removeEntry(entry: AdminGuestbookEntry) {
    try {
      await api(`/api/guestbook/${entry.id}`, { method: 'DELETE' })
      setNotice(`已删除 ${entry.author} 的留言`)
      setVersion((value) => value + 1)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  // 回复审核（2026-12-11）：待审回复必须能在这里通过/标垃圾，
  // 否则前端提交的回复永远上不了墙。
  async function moderateReply(replyId: number, status: 'approved' | 'spam') {
    try {
      await api(`/api/guestbook/replies/${replyId}`, { method: 'PATCH', json: { status } })
      setNotice(status === 'approved' ? '已通过回复' : '已标为垃圾回复')
      setVersion((value) => value + 1)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function deleteReply(replyId: number) {
    try {
      await api(`/api/guestbook/replies/${replyId}`, { method: 'DELETE' })
      setNotice('已删除回复')
      setVersion((value) => value + 1)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <>
      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="筛选留言状态">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={filter === item.value}
              className={filter === item.value ? 'segment is-active' : 'segment'}
              onClick={() => changeFilter(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      {loading && !data ? (
        <Spinner />
      ) : data && data.items.length === 0 ? (
        <>
          <EmptyState title="没有留言" hint="这个筛选条件下暂时没有内容。" />
          {/* 回复挂在已通过的留言下，按留言状态筛选时会看不到它们。
              这里明说有多少条待审回复，并指路到「已通过」（2026-12-11）。 */}
          {(data.pending_replies ?? 0) > 0 && filter !== 'all' && (
            <p className="muted comments-pending-hint">
              另有 <strong>{data.pending_replies}</strong> 条待审回复挂在已通过的留言下，
              切到「已通过」就能审核。
            </p>
          )}
        </>
      ) : (
        <>
          <ul className="comment-list">
            {data?.items.map((entry) => (
              <GuestbookCard
                key={entry.id}
                entry={entry}
                onPatch={patchEntry}
                onDelete={removeEntry}
                onModerateReply={moderateReply}
                onDeleteReply={deleteReply}
              />
            ))}
          </ul>

          {data && data.total > 0 ? (
            <nav className="pagination" aria-label="留言分页">
              <button
                className="btn btn-ghost"
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                ← 上一页
              </button>
              <span className="muted">
                第 {page} / {totalPages} 页 · 共 {data.total} 条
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
          ) : null}
        </>
      )}
    </>
  )
}

export function CommentsPage() {
  const [tab, setTab] = useState<CommentsTab>(initialTab)

  function selectTab(next: CommentsTab) {
    setTab(next)
    window.history.replaceState(
      null,
      '',
      next === 'guestbook' ? '/comments#guestbook' : '/comments',
    )
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <h1>评论</h1>
          <p className="muted">文章评论与留言板审核；待审核内容不会出现在博客端。</p>
        </div>
      </header>

      <div className="settings-tabs segmented" role="tablist" aria-label="评论分区">
        {COMMENTS_TABS.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={tab === item.value}
            className={tab === item.value ? 'segment is-active' : 'segment'}
            onClick={() => selectTab(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'post' ? <ArticleCommentsPanel /> : <GuestbookPanel />}
    </section>
  )
}
