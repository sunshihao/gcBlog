import { useEffect, useState } from 'react'

import { api, errorMessage } from '../api.ts'
import { EmptyState, ErrorBox, Spinner, Toast } from '../components.tsx'
import { MediaPicker } from '../media-picker.tsx'

/**
 * 友链管理（bead blog-1tnx）。
 *
 * 数据源从 Halo 的 link 插件搬过来：这里是唯一入口，博客端 `/friends` 直接读
 * `GET /api/friend-links`（只返回 visible 的，按 sort 升序）。
 *
 * 排序用「上移 / 下移」而不是让用户填数字：sort 是相对顺序，直接编辑数字
 * 容易出现并列与空洞，交换相邻两行最省心。
 */

interface FriendLink {
  id: number
  name: string
  url: string
  avatar: string
  description: string
  sort: number
  visible: boolean
  created_at: string
}

interface Draft {
  name: string
  url: string
  avatar: string
  description: string
  visible: boolean
}

const EMPTY_DRAFT: Draft = { name: '', url: '', avatar: '', description: '', visible: true }

export function FriendsPage() {
  const [items, setItems] = useState<FriendLink[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<FriendLink | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [creating, setCreating] = useState(false)
  const [deleteFor, setDeleteFor] = useState<FriendLink | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)
    api<{ items: FriendLink[] }>('/api/friend-links?all=1')
      .then((result) => {
        if (alive) {
          setItems(result.items)
          setError('')
        }
      })
      .catch((cause: unknown) => {
        if (alive) setError(errorMessage(cause))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [version])

  const refresh = (message: string) => {
    setNotice(message)
    setVersion((value) => value + 1)
  }

  const startCreate = () => {
    setCreating(true)
    setEditing(null)
    setPickerOpen(false)
    setDraft(EMPTY_DRAFT)
  }

  const startEdit = (item: FriendLink) => {
    setEditing(item)
    setCreating(false)
    setPickerOpen(false)
    setDraft({
      name: item.name,
      url: item.url,
      avatar: item.avatar,
      description: item.description,
      visible: item.visible,
    })
  }

  const closeForm = () => {
    setEditing(null)
    setCreating(false)
    setPickerOpen(false)
    setDraft(EMPTY_DRAFT)
  }

  const submit = async () => {
    setBusy('save')
    setError('')
    try {
      if (editing) {
        await api(`/api/friend-links/${editing.id}`, { method: 'PATCH', json: draft })
        refresh('已更新')
      } else {
        await api('/api/friend-links', { method: 'POST', json: draft })
        refresh('已添加')
      }
      closeForm()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy('')
    }
  }

  const toggleVisible = async (item: FriendLink) => {
    setBusy(`v${item.id}`)
    try {
      await api(`/api/friend-links/${item.id}`, {
        method: 'PATCH',
        json: { visible: !item.visible },
      })
      refresh(!item.visible ? '已显示' : '已隐藏')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy('')
    }
  }

  /** 与相邻行交换 sort；相邻两行 sort 相同则按索引重新编号后再换。 */
  const move = async (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= items.length) return
    const current = items[index]!
    const other = items[target]!
    setBusy(`m${current.id}`)
    try {
      // 先保证两行 sort 不同，否则交换没有效果。
      const nextSort = current.sort === other.sort ? (delta === -1 ? other.sort - 1 : other.sort + 1) : other.sort
      await api(`/api/friend-links/${current.id}`, { method: 'PATCH', json: { sort: nextSort } })
      if (current.sort === other.sort) {
        await api(`/api/friend-links/${other.id}`, {
          method: 'PATCH',
          json: { sort: current.sort },
        })
      }
      refresh('顺序已更新')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy('')
    }
  }

  const remove = async (item: FriendLink) => {
    setBusy(`d${item.id}`)
    try {
      await api(`/api/friend-links/${item.id}`, { method: 'DELETE' })
      setDeleteFor(null)
      refresh('已删除')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy('')
    }
  }

  const formOpen = creating || editing !== null

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>友链</h1>
          <p className="page-subtitle">
            博客端 <code>/friends</code> 按这里的顺序展示；隐藏的不会出现在前台。
          </p>
        </div>
        <button type="button" className="button" onClick={startCreate} disabled={formOpen}>
          添加友链
        </button>
      </header>

      {error && <ErrorBox message={error} />}
      {notice && <Toast message={notice} />}

      {formOpen && (
        <section className="card friend-form">
          <h2>{editing ? '编辑友链' : '新增友链'}</h2>
          <div className="friend-form__grid">
            <label className="theme-field">
              <span className="theme-field-label">名称</span>
              <input
                className="input"
                value={draft.name}
                maxLength={60}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                placeholder="宏尘极客"
              />
            </label>
            <label className="theme-field">
              <span className="theme-field-label">网址</span>
              <input
                className="input"
                value={draft.url}
                onChange={(event) => setDraft({ ...draft, url: event.target.value })}
                placeholder="https://dhc.ink"
              />
            </label>
            <div className="theme-field friend-avatar-field">
              <span className="theme-field-label">头像（可空）</span>
              <div className="friend-avatar-field__row">
                <span className="friend-avatar-field__preview">
                  {draft.avatar ? (
                    <img src={draft.avatar} alt="头像预览" />
                  ) : (
                    <span aria-hidden="true">{Array.from(draft.name)[0] ?? '?'}</span>
                  )}
                </span>
                <input
                  className="input"
                  value={draft.avatar}
                  onChange={(event) => setDraft({ ...draft, avatar: event.target.value })}
                  placeholder="/uploads/xxx.png 或 https://…"
                />
              </div>
              <div className="friend-avatar-field__actions">
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => setPickerOpen(true)}
                >
                  从媒体库选择
                </button>
                {draft.avatar ? (
                  <button
                    type="button"
                    className="button button--ghost"
                    onClick={() => setDraft({ ...draft, avatar: '' })}
                  >
                    清除头像
                  </button>
                ) : null}
              </div>
            </div>
            <label className="theme-field">
              <span className="theme-field-label">描述（可空）</span>
              <input
                className="input"
                value={draft.description}
                maxLength={200}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>
            <label className="theme-field theme-field--switch">
              <span className="theme-field-label">显示在博客</span>
              <input
                type="checkbox"
                checked={draft.visible}
                onChange={(event) => setDraft({ ...draft, visible: event.target.checked })}
              />
            </label>
          </div>
          <div className="friend-form__actions">
            <button type="button" className="button" onClick={submit} disabled={busy !== ''}>
              {busy === 'save' ? '保存中…' : '保存'}
            </button>
            <button type="button" className="button button--ghost" onClick={closeForm}>
              取消
            </button>
          </div>
        </section>
      )}

      {loading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <EmptyState
          title="还没有友链"
          hint="添加第一条后，博客的 /friends 页面就会渲染出来。"
        />
      ) : (
        <ul className="friend-list" role="list">
          {items.map((item, index) => (
            <li key={item.id} className="card friend-list__row">
              <span className="friend-list__avatar">
                {item.avatar ? (
                  <img src={item.avatar} alt="" width={36} height={36} />
                ) : (
                  <span aria-hidden="true">{Array.from(item.name)[0] ?? '?'}</span>
                )}
              </span>
              <span className="friend-list__main">
                <strong>{item.name}</strong>
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="friend-list__url">
                  {item.url}
                </a>
                {item.description && <span className="friend-list__desc">{item.description}</span>}
              </span>
              <span className="friend-list__badge">
                {item.visible ? <span className="badge badge--ok">显示</span> : <span className="badge">隐藏</span>}
              </span>
              <span className="friend-list__actions">
                <button type="button" className="button button--ghost" disabled={index === 0 || busy !== ''} onClick={() => move(index, -1)} aria-label="上移">
                  ↑
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  disabled={index === items.length - 1 || busy !== ''}
                  onClick={() => move(index, 1)}
                  aria-label="下移"
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => toggleVisible(item)}
                  disabled={busy !== ''}
                >
                  {item.visible ? '隐藏' : '显示'}
                </button>
                <button type="button" className="button button--ghost" onClick={() => startEdit(item)} disabled={formOpen}>
                  编辑
                </button>
                <button type="button" className="button button--danger" onClick={() => setDeleteFor(item)}>
                  删除
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {pickerOpen && (
        <MediaPicker
          title="选择友链头像"
          onClose={() => setPickerOpen(false)}
          onPick={(url) => {
            setDraft((current) => ({ ...current, avatar: url }))
            setPickerOpen(false)
            setNotice('已从媒体库选用头像')
          }}
        />
      )}

      {deleteFor && (
        <div className="modal-backdrop" role="presentation" onClick={() => setDeleteFor(null)}>
          <div className="modal card" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <h2>删除「{deleteFor.name}」？</h2>
            <p>前台会立即移除这条友链，无法撤销。</p>
            <div className="modal__actions">
              <button type="button" className="button button--danger" onClick={() => remove(deleteFor)} disabled={busy !== ''}>
                确认删除
              </button>
              <button type="button" className="button button--ghost" onClick={() => setDeleteFor(null)}>
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
