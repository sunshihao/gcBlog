import type { Media, MediaGroup, Paginated } from '@gascity/shared'
import { UNCATEGORIZED_GROUP } from '@gascity/shared'
import { useEffect, useState } from 'react'

import { api, errorMessage, uploadMedia } from './api.ts'
import { EmptyState, ErrorBox, Spinner } from './components.tsx'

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

/**
 * 媒体库单选弹层：分组筛选 + 搜索 + 分页 + 弹层内上传。
 * 主题字段与文章封面共用这一份实现（blog-6mj），不要再复制第二份列表逻辑。
 */
export function MediaPicker({
  title = '从媒体库选择',
  onClose,
  onPick,
}: {
  title?: string
  onClose: () => void
  onPick: (url: string) => void
}) {
  const [groups, setGroups] = useState<MediaGroup[]>([])
  const [group, setGroup] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [items, setItems] = useState<Media[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    api<MediaGroup[]>('/api/media/groups')
      .then((result) => {
        if (alive) setGroups(result)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(searchInput.trim())
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    let alive = true
    setLoading(true)
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) })
    if (group) params.set('group', group)
    if (query) params.set('q', query)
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
  }, [group, query, page])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const groupLabel = groups.find((item) => item.slug === group)?.name ?? '未分组'

  async function onUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploading(true)
    setError('')
    try {
      // 上传到当前分组（未筛选分组时进 uncategorized），完成后直接选用。
      const result = await uploadMedia(file, group || UNCATEGORIZED_GROUP)
      setUploading(false)
      onPick(result.url)
    } catch (err) {
      setError(errorMessage(err))
      setUploading(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="media-picker" role="dialog" aria-modal="true" aria-label={title}>
        <header className="media-picker-head">
          <h2>{title}</h2>
          <div className="media-picker-tools">
            <select
              value={group}
              aria-label="按分组筛选"
              onChange={(event) => {
                setGroup(event.target.value)
                setPage(1)
              }}
            >
              <option value="">全部分组</option>
              {groups.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.name}（{item.count}）
                </option>
              ))}
            </select>
            <input
              type="search"
              placeholder="搜索文件名 / caption / alt"
              value={searchInput}
              aria-label="搜索媒体"
              onChange={(event) => setSearchInput(event.target.value)}
            />
            <label className="btn btn-ghost btn-small file-button">
              {uploading ? '上传中…' : '上传'}
              <input
                type="file"
                accept={ACCEPT_TYPES}
                onChange={onUpload}
                disabled={uploading}
              />
            </label>
          </div>
          <button className="btn btn-ghost btn-small" type="button" onClick={onClose}>
            关闭
          </button>
        </header>

        {error ? (
          <div className="media-picker-body">
            <ErrorBox message={error} />
          </div>
        ) : null}

        {loading && !items ? (
          <Spinner label="加载媒体…" />
        ) : items && items.length === 0 ? (
          <EmptyState
            title="没有可用的图片"
            hint={`上传一张到「${group ? groupLabel : '未分组'}」，或换个分组 / 关键词再试。`}
          />
        ) : (
          <ul className="picker-grid">
            {(items ?? []).map((item) => (
              <li key={item.id}>
                <button
                  className="picker-item"
                  type="button"
                  title={item.original_name}
                  onClick={() => onPick(item.url)}
                >
                  <img
                    src={item.url}
                    alt={item.alt ?? item.caption ?? item.original_name}
                    loading="lazy"
                  />
                  <span>{item.original_name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <p className="media-picker-hint muted">
          点击图片即选用，弹层内上传完成后也会自动选用。共 {total} 张。
        </p>

        {pageCount > 1 ? (
          <div className="pagination media-picker-pagination">
            <button
              className="btn btn-ghost btn-small"
              type="button"
              onClick={() => setPage((value) => Math.max(1, value - 1))}
              disabled={page <= 1 || loading}
            >
              ← 上一页
            </button>
            <span className="muted">
              第 {page} / {pageCount} 页
            </span>
            <button
              className="btn btn-ghost btn-small"
              type="button"
              onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
              disabled={page >= pageCount || loading}
            >
              下一页 →
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
