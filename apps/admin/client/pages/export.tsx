import { useState } from 'react'

import { api, errorMessage } from '../api.ts'
import { ErrorBox, Spinner, Toast } from '../components.tsx'

interface ExportDump {
  posts: unknown[]
  tags: unknown[]
  post_tags: unknown[]
  comments: unknown[]
}

export function ExportPanel() {
  const [dump, setDump] = useState<ExportDump | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function load() {
    setLoading(true)
    setError('')
    try {
      setDump(await api<ExportDump>('/api/export'))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  function download() {
    if (!dump) return
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `blog-export-${new Date().toISOString().slice(0, 10)}.json`
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
    setNotice('已开始下载 JSON')
  }

  return (
    <div className="settings-section">
      <header className="section-head">
        <div>
          <h2>导出</h2>
          <p className="muted">全量导出 posts / tags / post_tags / comments。</p>
        </div>
        <div className="editor-actions">
          <button className="btn btn-ghost" type="button" onClick={load} disabled={loading}>
            {loading ? '读取中…' : dump ? '重新读取' : '读取数据'}
          </button>
          <button className="btn btn-primary" type="button" onClick={download} disabled={!dump}>
            下载 JSON
          </button>
        </div>
      </header>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      {loading && !dump ? <Spinner /> : null}

      {dump ? (
        <>
          <dl className="stat-row">
            <div>
              <dt>文章</dt>
              <dd>{dump.posts.length}</dd>
            </div>
            <div>
              <dt>标签</dt>
              <dd>{dump.tags.length}</dd>
            </div>
            <div>
              <dt>关联</dt>
              <dd>{dump.post_tags.length}</dd>
            </div>
            <div>
              <dt>评论</dt>
              <dd>{dump.comments.length}</dd>
            </div>
          </dl>
          <pre className="json-preview">{JSON.stringify(dump, null, 2)}</pre>
        </>
      ) : null}
    </div>
  )
}
