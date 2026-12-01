import { useEffect, useState } from 'react'

import { api, errorMessage, uploadMedia } from '../api.ts'
import { EmptyState, ErrorBox, Spinner, Toast } from '../components.tsx'

interface MediaItem {
  url: string
  name: string
  size: number
  uploaded_at: string
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function MediaPage() {
  const [items, setItems] = useState<MediaItem[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)

    api<MediaItem[]>('/api/media')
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
  }, [version])

  async function onUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setUploading(true)
    setError('')
    try {
      const result = await uploadMedia(file)
      setNotice(`已上传 ${result.url}`)
      setVersion((value) => value + 1)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploading(false)
    }
  }

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      setNotice(`已复制 ${url}`)
    } catch {
      setNotice(`复制失败，请手动复制：${url}`)
    }
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <h1>媒体库</h1>
          <p className="muted">图片保存到 apps/admin/data/uploads，通过 /uploads/ 提供。</p>
        </div>
        <label className="btn btn-primary file-button">
          {uploading ? '上传中…' : '+ 上传图片'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={onUpload}
            disabled={uploading}
          />
        </label>
      </header>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      {loading && !items ? (
        <Spinner />
      ) : items && items.length === 0 ? (
        <EmptyState title="媒体库为空" hint="上传 png / jpg / webp / gif，最大 5MB。" />
      ) : (
        <ul className="media-grid">
          {items?.map((item) => (
            <li key={item.url} className="media-card">
              <a href={item.url} target="_blank" rel="noreferrer">
                <img src={item.url} alt={item.name} loading="lazy" />
              </a>
              <div className="media-meta">
                <code>{item.name}</code>
                <span className="muted">{humanSize(item.size)}</span>
              </div>
              <button className="btn btn-ghost btn-block" type="button" onClick={() => copyUrl(item.url)}>
                复制 URL
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
