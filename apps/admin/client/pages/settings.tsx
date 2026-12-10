import type { SiteSettings } from '@gascity/shared'
import { useEffect, useState } from 'react'

import { api, errorMessage } from '../api.ts'
import { ErrorBox, Spinner, Toast } from '../components.tsx'
import { ExportPanel } from './export.tsx'
import { RebuildPanel } from './rebuild-panel.tsx'

type SettingsTab = 'general' | 'export'

const SETTINGS_TABS: Array<{ value: SettingsTab; label: string }> = [
  { value: 'general', label: '站点设置' },
  { value: 'export', label: '备份与恢复' },
]

interface SocialRow {
  key: string
  value: string
}

function SiteSettingsForm() {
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
      <div className="settings-section">
        <Spinner label="加载设置…" />
      </div>
    )
  }

  return (
    <div className="settings-section">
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
    </div>
  )
}

function initialTab(forced?: SettingsTab): SettingsTab {
  if (forced) return forced
  return window.location.hash === '#export' ? 'export' : 'general'
}

export function SettingsPage({ initialTab: forcedTab }: { initialTab?: SettingsTab } = {}) {
  const [tab, setTab] = useState<SettingsTab>(() => initialTab(forcedTab))

  // `/export` 归入设置分区：直达时把地址换成 /settings#export。
  useEffect(() => {
    if (window.location.pathname === '/export') {
      window.history.replaceState(null, '', '/settings#export')
    }
  }, [])

  function selectTab(next: SettingsTab) {
    setTab(next)
    window.history.replaceState(
      null,
      '',
      next === 'export' ? '/settings#export' : '/settings',
    )
  }

  return (
    <section className="page page-narrow">
      <header className="page-header">
        <div>
          <h1>设置</h1>
          <p className="muted">站点信息与数据备份/恢复。</p>
        </div>
      </header>

      <div className="settings-tabs segmented" role="tablist" aria-label="设置分区">
        {SETTINGS_TABS.map((item) => (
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

      {tab === 'general' ? (
        <>
          <SiteSettingsForm />
          <RebuildPanel />
        </>
      ) : (
        <ExportPanel />
      )}
    </section>
  )
}
