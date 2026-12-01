import type { Post, PostStatus } from '@gascity/shared'
import { formatDate } from '@gascity/shared'
import { useEffect, useRef, useState } from 'react'

import { api, errorMessage, uploadMedia } from '../api.ts'
import {
  ConfirmButton,
  ErrorBox,
  MarkdownPreview,
  Spinner,
  Toast,
} from '../components.tsx'
import { Link, navigate } from '../router.tsx'

interface Draft {
  title: string
  slug: string
  excerpt: string
  content_md: string
  cover_url: string | null
  status: PostStatus
  featured: boolean
  author: string
  tagsText: string
}

const EMPTY_DRAFT: Draft = {
  title: '',
  slug: '',
  excerpt: '',
  content_md: '',
  cover_url: null,
  status: 'draft',
  featured: false,
  author: '',
  tagsText: '',
}

function draftFromPost(post: Post): Draft {
  return {
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt ?? '',
    content_md: post.content_md,
    cover_url: post.cover_url,
    status: post.status,
    featured: post.featured,
    author: post.author ?? '',
    tagsText: post.tags.join(', '),
  }
}

function parseTags(value: string): string[] {
  const seen = new Set<string>()
  for (const part of value.split(/[,，]/)) {
    const tag = part.trim()
    if (tag) seen.add(tag)
  }
  return [...seen]
}

export function EditorPage({ id }: { id: string | null }) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [meta, setMeta] = useState<Post | null>(null)
  const [loading, setLoading] = useState(Boolean(id))
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const saveRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!id) {
      setDraft(EMPTY_DRAFT)
      setMeta(null)
      setLoading(false)
      return
    }
    let alive = true
    setLoading(true)
    setError('')

    api<Post>(`/api/posts/${id}`)
      .then((post) => {
        if (!alive) return
        setMeta(post)
        setDraft(draftFromPost(post))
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
  }, [id])

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  async function save() {
    if (saving) return
    if (!draft.title.trim()) {
      setError('标题不能为空')
      return
    }
    if (!draft.content_md.trim()) {
      setError('正文不能为空')
      return
    }

    setSaving(true)
    setError('')
    setNotice('')

    const payload = {
      title: draft.title,
      slug: draft.slug.trim() || undefined,
      excerpt: draft.excerpt.trim() || null,
      content_md: draft.content_md,
      cover_url: draft.cover_url || null,
      status: draft.status,
      featured: draft.featured,
      author: draft.author.trim() || null,
      tags: parseTags(draft.tagsText),
    }

    try {
      if (id) {
        const updated = await api<Post>(`/api/posts/${id}`, {
          method: 'PATCH',
          json: payload,
        })
        setMeta(updated)
        setDraft(draftFromPost(updated))
        setNotice('已保存')
      } else {
        const created = await api<Post>('/api/posts', { method: 'POST', json: payload })
        setMeta(created)
        setDraft(draftFromPost(created))
        setNotice('已创建')
        navigate(`/posts/${created.id}/edit`)
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  saveRef.current = save

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        saveRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  async function onCoverChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploading(true)
    setError('')
    try {
      const result = await uploadMedia(file)
      update('cover_url', result.url)
      setNotice('封面已上传')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploading(false)
    }
  }

  async function removePost() {
    if (!id) return
    try {
      await api(`/api/posts/${id}`, { method: 'DELETE' })
      navigate('/')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  if (loading) {
    return (
      <section className="page">
        <Spinner label="加载文章…" />
      </section>
    )
  }

  return (
    <section className="page page-editor">
      <header className="page-header">
        <div>
          <p className="breadcrumb">
            <Link href="/">← 文章列表</Link>
          </p>
          <h1>{id ? '编辑文章' : '新建文章'}</h1>
        </div>
        <div className="editor-actions">
          {id ? <ConfirmButton onConfirm={removePost}>删除</ConfirmButton> : null}
          <button className="btn btn-primary" type="button" onClick={save} disabled={saving}>
            {saving ? '保存中…' : '保存 (⌘S)'}
          </button>
        </div>
      </header>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      <div className="editor-grid">
        <div className="editor-main">
          <label className="field field-title">
            <span>标题</span>
            <input
              className="input-title"
              value={draft.title}
              onChange={(event) => update('title', event.target.value)}
              placeholder="文章标题"
            />
          </label>

          <div className="split-fields">
            <label className="field">
              <span>Slug（留空自动生成）</span>
              <input
                value={draft.slug}
                onChange={(event) => update('slug', event.target.value)}
                placeholder="hello-remix"
              />
            </label>
            <label className="field">
              <span>标签（逗号分隔）</span>
              <input
                value={draft.tagsText}
                onChange={(event) => update('tagsText', event.target.value)}
                placeholder="Remix, SQLite"
              />
            </label>
          </div>

          <div className="editor-columns">
            <label className="field field-content">
              <span>正文（Markdown）</span>
              <textarea
                value={draft.content_md}
                onChange={(event) => update('content_md', event.target.value)}
                spellCheck={false}
                placeholder={'## 小标题\n\n开始写正文…'}
              />
            </label>
            <div className="field field-preview">
              <span>实时预览</span>
              <div className="preview-pane">
                <MarkdownPreview markdown={draft.content_md} />
              </div>
            </div>
          </div>
        </div>

        <aside className="editor-side">
          <div className="side-card">
            <h2>发布</h2>
            <label className="field">
              <span>状态</span>
              <select
                value={draft.status}
                onChange={(event) => update('status', event.target.value as PostStatus)}
              >
                <option value="draft">草稿</option>
                <option value="published">已发布</option>
              </select>
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={draft.featured}
                onChange={(event) => update('featured', event.target.checked)}
              />
              <span>首页精选</span>
            </label>
            <label className="field">
              <span>作者</span>
              <input
                value={draft.author}
                onChange={(event) => update('author', event.target.value)}
                placeholder="可选"
              />
            </label>
            {meta ? (
              <dl className="meta-list">
                <div>
                  <dt>slug</dt>
                  <dd>/{meta.slug}</dd>
                </div>
                <div>
                  <dt>阅读</dt>
                  <dd>{meta.reading_minutes} 分钟</dd>
                </div>
                <div>
                  <dt>点赞 / 浏览</dt>
                  <dd>
                    {meta.likes} / {meta.views}
                  </dd>
                </div>
                <div>
                  <dt>更新时间</dt>
                  <dd>{formatDate(meta.updated_at)}</dd>
                </div>
              </dl>
            ) : null}
          </div>

          <div className="side-card">
            <h2>摘要</h2>
            <label className="field">
              <span>留空则自动截取正文</span>
              <textarea
                className="textarea-small"
                value={draft.excerpt}
                onChange={(event) => update('excerpt', event.target.value)}
                placeholder="一句话介绍这篇文章"
              />
            </label>
          </div>

          <div className="side-card">
            <h2>封面</h2>
            {draft.cover_url ? (
              <div className="cover-preview">
                <img src={draft.cover_url} alt="封面预览" />
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => update('cover_url', null)}
                >
                  移除封面
                </button>
              </div>
            ) : (
              <p className="muted">尚未设置封面。</p>
            )}
            <label className="btn btn-ghost btn-block file-button">
              {uploading ? '上传中…' : '上传图片（≤5MB）'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={onCoverChange}
                disabled={uploading}
              />
            </label>
          </div>
        </aside>
      </div>
    </section>
  )
}
