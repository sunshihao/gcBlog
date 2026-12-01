import { MARKED_OPTIONS } from '@gascity/shared'
import type { CommentStatus, PostStatus } from '@gascity/shared'
import { marked } from 'marked'
import type { ReactNode } from 'react'

export function Spinner({ label = '加载中…' }: { label?: string }) {
  return (
    <div className="spinner" role="status" aria-live="polite">
      <span className="spinner-dot" /> {label}
    </div>
  )
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="error-box" role="alert">
      {message}
    </div>
  )
}

export function Toast({ message, tone = 'ok' }: { message: string; tone?: 'ok' | 'error' }) {
  return (
    <div className={tone === 'error' ? 'toast toast-error' : 'toast'} role="status">
      {message}
    </div>
  )
}

export function PostStatusBadge({ status }: { status: PostStatus }) {
  return (
    <span className={status === 'published' ? 'badge badge-green' : 'badge badge-gray'}>
      {status === 'published' ? '已发布' : '草稿'}
    </span>
  )
}

const COMMENT_LABELS: Record<CommentStatus, string> = {
  pending: '待审核',
  approved: '已通过',
  spam: '垃圾',
}

export function CommentStatusBadge({ status }: { status: CommentStatus }) {
  const tone = status === 'approved' ? 'badge-green' : status === 'spam' ? 'badge-red' : 'badge-amber'
  return <span className={`badge ${tone}`}>{COMMENT_LABELS[status]}</span>
}

export function TagChips({ tags }: { tags: string[] }) {
  if (tags.length === 0) return <span className="muted">无标签</span>
  return (
    <span className="chips">
      {tags.map((tag) => (
        <span key={tag} className="chip">
          #{tag}
        </span>
      ))}
    </span>
  )
}

export function MarkdownPreview({ markdown }: { markdown: string }) {
  const html = marked.parse(markdown || '', MARKED_OPTIONS) as string
  return (
    <div
      className="markdown-body"
      // 内容只来自已登录的管理员，且 marked 不执行输入中的脚本。
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

export function EmptyState({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      {hint ? <p>{hint}</p> : null}
    </div>
  )
}

export function ConfirmButton({
  onConfirm,
  children,
  className = 'btn btn-danger-ghost',
  confirmText = '确定删除？此操作不可撤销。',
}: {
  onConfirm: () => void
  children: ReactNode
  className?: string
  confirmText?: string
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        if (window.confirm(confirmText)) onConfirm()
      }}
    >
      {children}
    </button>
  )
}
