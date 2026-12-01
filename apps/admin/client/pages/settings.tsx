import type { SiteSettings } from '@gascity/shared'
import { useEffect, useState } from 'react'

import { api, errorMessage } from '../api.ts'
import { ErrorBox, Spinner, Toast } from '../components.tsx'

interface SocialRow {
  key: string
  value: string
}

export function SettingsPage() {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [links, setLinks] = useState<SocialRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let alive = true
    api<SiteSettings>('/api/settings')
      .then((settings) => {
        if (!alive) return
        setTitle(settings.site_title ?? '')
        setDescription(settings.site_description ?? '')
        setLinks(
          Object.entries(settings.social_links ?? {}).map(([key, value]) => ({
            key,
            value: String(value),
          })),
        )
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
  }, [])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')

    const social_links: Record<string, string> = {}
    for (const row of links) {
      const key = row.key.trim()
      if (key) social_links[key] = row.value.trim()
    }

    try {
      const settings = await api<SiteSettings>('/api/settings', {
        method: 'PUT',
        json: { site_title: title, site_description: description, social_links },
      })
      setTitle(settings.site_title ?? '')
      setDescription(settings.site_description ?? '')
      setNotice('设置已保存')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <section className="page">
        <Spinner label="加载设置…" />
      </section>
    )
  }

  return (
    <section className="page page-narrow">
      <header className="page-header">
        <div>
          <h1>站点设置</h1>
          <p className="muted">保存到 settings 表，博客端通过 API 读取。</p>
        </div>
      </header>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      <form className="form-card" onSubmit={save}>
        <label className="field">
          <span>站点标题</span>
          <input value={title} onChange={(event) => setTitle(event.target.value)} />
        </label>

        <label className="field">
          <span>站点描述</span>
          <textarea
            className="textarea-small"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        <fieldset className="social-fieldset">
          <legend>社交链接</legend>
          {links.length === 0 ? <p className="muted">尚未配置。</p> : null}
          {links.map((row, index) => (
            <div key={index} className="social-row">
              <input
                placeholder="平台（如 github）"
                value={row.key}
                onChange={(event) =>
                  setLinks((current) =>
                    current.map((item, i) =>
                      i === index ? { ...item, key: event.target.value } : item,
                    ),
                  )
                }
              />
              <input
                placeholder="https://…"
                value={row.value}
                onChange={(event) =>
                  setLinks((current) =>
                    current.map((item, i) =>
                      i === index ? { ...item, value: event.target.value } : item,
                    ),
                  )
                }
              />
              <button
                type="button"
                className="btn btn-danger-ghost"
                onClick={() => setLinks((current) => current.filter((_, i) => i !== index))}
              >
                移除
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setLinks((current) => [...current, { key: '', value: '' }])}
          >
            + 添加链接
          </button>
        </fieldset>

        <div className="form-actions">
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? '保存中…' : '保存设置'}
          </button>
        </div>
      </form>
    </section>
  )
}
