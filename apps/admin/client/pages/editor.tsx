import type { Category, Paginated, Post, PostStatus, Tag } from '@gascity/shared'
import { formatDate, slugify, UNCATEGORIZED_CATEGORY } from '@gascity/shared'
import { useEffect, useRef, useState } from 'react'

import { api, errorMessage, uploadMedia } from '../api.ts'
import { ConfirmButton, ErrorBox, Spinner, Toast } from '../components.tsx'
import { RichTextEditor } from '../editor/RichTextEditor.tsx'
import type { RichTextEditorHandle } from '../editor/RichTextEditor.tsx'
import { MediaPicker } from '../media-picker.tsx'
import { Link, navigate } from '../router.tsx'

/** v1.10：管理端 API 在共享 Post 上附加 pinned（shared 类型暂未并入）。 */
type EditablePost = Post & { pinned: boolean }

interface Draft {
  title: string
  slug: string
  excerpt: string
  content_md: string
  cover_url: string | null
  status: PostStatus
  featured: boolean
  /** v1.10：精选置顶。 */
  pinned: boolean
  author: string
  category: string
  tags: string[]
  /** 赞赏三态：null=跟随全局，true=显示，false=隐藏。 */
  donate_enabled: boolean | null
}

const EMPTY_DRAFT: Draft = {
  title: '',
  slug: '',
  excerpt: '',
  content_md: '',
  cover_url: null,
  status: 'draft',
  featured: false,
  pinned: false,
  author: '',
  category: UNCATEGORIZED_CATEGORY,
  tags: [],
  donate_enabled: null,
}

function draftFromPost(post: EditablePost): Draft {
  return {
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt ?? '',
    content_md: post.content_md,
    cover_url: post.cover_url,
    status: post.status,
    featured: post.featured,
    pinned: post.pinned,
    author: post.author ?? '',
    category: post.category?.slug ?? UNCATEGORIZED_CATEGORY,
    tags: post.tags,
    donate_enabled: post.donate_enabled ?? null,
  }
}

export function EditorPage({ id }: { id: string | null }) {
  // 专注模式：隐藏侧栏，正文独占整行（2026-12-14）
  const [focusMode, setFocusMode] = useState(false)

  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [meta, setMeta] = useState<EditablePost | null>(null)
  const [loading, setLoading] = useState(Boolean(id))
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tagOptions, setTagOptions] = useState<Tag[]>([])
  const [categoryOptions, setCategoryOptions] = useState<Category[]>([])
  const [newTagName, setNewTagName] = useState('')
  const [newCategoryName, setNewCategoryName] = useState('')
  const [creatingCategory, setCreatingCategory] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)

  const saveRef = useRef<() => void>(() => {})
  const editorRef = useRef<RichTextEditorHandle>(null)

  // 标签/分类候选（文章编辑器：分类单选可现场新建，标签多选显示计数）。
  useEffect(() => {
    let alive = true
    api<Paginated<Tag>>('/api/tags?limit=200')
      .then((result) => {
        if (alive) setTagOptions(result.items)
      })
      .catch(() => undefined)
    api<Paginated<Category>>('/api/categories?limit=200')
      .then((result) => {
        if (alive) setCategoryOptions(result.items)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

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

    api<EditablePost>(`/api/posts/${id}`)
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

  function toggleTag(slugOrName: string) {
    setDraft((current) =>
      current.tags.includes(slugOrName)
        ? { ...current, tags: current.tags.filter((tag) => tag !== slugOrName) }
        : { ...current, tags: [...current.tags, slugOrName] },
    )
  }

  function addNewTag() {
    const name = newTagName.trim()
    if (!name) return
    const slug = slugify(name)
    const existing = tagOptions.find((tag) => tag.slug === slug || tag.name === name)
    const value = existing ? existing.slug : name
    if (!draft.tags.includes(value)) {
      setDraft((current) => ({ ...current, tags: [...current.tags, value] }))
    }
    setNewTagName('')
  }

  async function createCategory() {
    const name = newCategoryName.trim()
    if (!name || creatingCategory) return
    setCreatingCategory(true)
    setError('')
    try {
      const created = await api<Category>('/api/categories', {
        method: 'POST',
        json: { name },
      })
      setCategoryOptions((current) => [...current, created])
      update('category', created.slug)
      setNewCategoryName('')
      setNotice(`已创建分类「${created.name}」`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setCreatingCategory(false)
    }
  }

  async function save() {
    if (saving) return

    // 富文本模式下先序列化当前 DOM，保证保存的是屏幕上看到的内容。
    const contentMd = editorRef.current?.getMarkdown() ?? draft.content_md

    if (!draft.title.trim()) {
      setError('标题不能为空')
      return
    }
    if (!contentMd.trim()) {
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
      content_md: contentMd,
      cover_url: draft.cover_url || null,
      status: draft.status,
      featured: draft.featured,
      pinned: draft.pinned,
      author: draft.author.trim() || null,
      category: draft.category,
      tags: draft.tags,
      donate_enabled: draft.donate_enabled,
    }

    // 正文只允许 Markdown；裸 div/script 不阻断保存，但提示作者收拾干净。
    const bareHtml = /<(?:div|script)\b/i.test(contentMd)
    const bareWarning = '（警告：正文含裸 <div>/<script> HTML，已按 Markdown 原样保存）'
    if (bareHtml) console.warn('[editor] content_md 含裸 <div>/<script>，已按原样保存')

    try {
      if (id) {
        const updated = await api<EditablePost>(`/api/posts/${id}`, {
          method: 'PATCH',
          json: payload,
        })
        setMeta(updated)
        setDraft(draftFromPost(updated))
        setNotice(bareHtml ? `已保存${bareWarning}` : '已保存')
      } else {
        const created = await api<EditablePost>('/api/posts', { method: 'POST', json: payload })
        setMeta(created)
        setDraft(draftFromPost(created))
        setNotice(bareHtml ? `已创建${bareWarning}` : '已创建')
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
          <button
            className={focusMode ? 'btn btn-ghost is-active' : 'btn btn-ghost'}
            type="button"
            onClick={() => setFocusMode((v) => !v)}
            title={focusMode ? '显示侧栏' : '隐藏侧栏，正文独占全宽'}
          >
            {focusMode ? '显示侧栏' : '专注写作'}
          </button>
          {id ? <ConfirmButton onConfirm={removePost}>删除</ConfirmButton> : null}
          <button className="btn btn-primary" type="button" onClick={save} disabled={saving}>
            {saving ? '保存中…' : '保存 (⌘S)'}
          </button>
        </div>
      </header>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}

      <div className={focusMode ? 'editor-grid is-focus' : 'editor-grid'}>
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
              <span>分类</span>
              <select
                value={draft.category}
                onChange={(event) => update('category', event.target.value)}
              >
                {categoryOptions.map((category) => (
                  <option key={category.id} value={category.slug}>
                    {category.name}（{category.count}）
                  </option>
                ))}
                {categoryOptions.some((category) => category.slug === draft.category) ? null : (
                  <option value={draft.category}>{draft.category}</option>
                )}
              </select>
            </label>
          </div>

          <div className="inline-create category-inline">
            <input
              value={newCategoryName}
              onChange={(event) => setNewCategoryName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void createCategory()
                }
              }}
              placeholder="新建分类名称，回车创建"
              aria-label="新建分类名称"
            />
            <button
              className="btn btn-ghost btn-small"
              type="button"
              onClick={createCategory}
              disabled={creatingCategory || !newCategoryName.trim()}
            >
              {creatingCategory ? '创建中…' : '新建分类'}
            </button>
          </div>

          <div className={focusMode ? 'field field-tags is-collapsed' : 'field field-tags'}>
            <span>
              标签（多选，计数只统计已发布文章）
              {focusMode && (
                <button
                  className="btn btn-ghost btn-small tag-expand"
                  type="button"
                  onClick={() => setFocusMode(false)}
                >
                  显示标签矩阵
                </button>
              )}
            </span>
            <div className="tag-selected">
              {draft.tags.length === 0 ? (
                <span className="muted">未选择标签</span>
              ) : (
                draft.tags.map((tag) => {
                  const option = tagOptions.find((item) => item.slug === tag)
                  return (
                    <button
                      key={tag}
                      type="button"
                      className="chip chip-removable"
                      onClick={() => toggleTag(tag)}
                      title="点击移除"
                    >
                      #{option?.name ?? tag} ×
                    </button>
                  )
                })
              )}
            </div>
            <div className="tag-options">
              {tagOptions.map((tag) => (
                <label
                  key={tag.id}
                  className={
                    draft.tags.includes(tag.slug) ? 'tag-option is-selected' : 'tag-option'
                  }
                >
                  <input
                    type="checkbox"
                    checked={draft.tags.includes(tag.slug)}
                    onChange={() => toggleTag(tag.slug)}
                  />
                  <span className="tag-name">{tag.name}</span>
                  <span className="tag-count">{tag.count}</span>
                </label>
              ))}
            </div>
            <div className="inline-create">
              <input
                value={newTagName}
                onChange={(event) => setNewTagName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addNewTag()
                  }
                }}
                placeholder="新建标签，回车添加"
                aria-label="新建标签名称"
              />
              <button
                className="btn btn-ghost btn-small"
                type="button"
                onClick={addNewTag}
                disabled={!newTagName.trim()}
              >
                添加
              </button>
            </div>
          </div>

          <div className="field field-content">
            <span>正文（富文本 · 保存为 Markdown）</span>
            <RichTextEditor
              ref={editorRef}
              markdown={draft.content_md}
              onChange={(value) => update('content_md', value)}
              onUploadImage={async (file) => (await uploadMedia(file)).url}
            />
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
            <label className="checkbox">
              <input
                type="checkbox"
                checked={draft.pinned}
                onChange={(event) => update('pinned', event.target.checked)}
              />
              <span>置顶（列表最前）</span>
            </label>
            <label className="field">
              <span>作者</span>
              <input
                value={draft.author}
                onChange={(event) => update('author', event.target.value)}
                placeholder="可选"
              />
            </label>
            <label className="field">
              <span>赞赏</span>
              <select
                value={
                  draft.donate_enabled === null ? 'inherit' : draft.donate_enabled ? 'on' : 'off'
                }
                onChange={(event) => {
                  const value = event.target.value
                  update('donate_enabled', value === 'inherit' ? null : value === 'on')
                }}
              >
                <option value="inherit">跟随全局</option>
                <option value="on">显示</option>
                <option value="off">隐藏</option>
              </select>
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
              </div>
            ) : (
              <p className="muted">尚未设置封面。</p>
            )}
            <div className="cover-actions">
              <button
                className="btn btn-ghost btn-block"
                type="button"
                onClick={() => setPickerOpen(true)}
              >
                从媒体库选择
              </button>
              <label className="btn btn-ghost btn-block file-button">
                {uploading ? '上传中…' : '上传图片（≤5MB）'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={onCoverChange}
                  disabled={uploading}
                />
              </label>
              {draft.cover_url ? (
                <button
                  className="btn btn-ghost btn-block"
                  type="button"
                  onClick={() => update('cover_url', null)}
                >
                  移除封面
                </button>
              ) : null}
            </div>
          </div>
        </aside>
      </div>

      {pickerOpen ? (
        <MediaPicker
          title="选择封面"
          onClose={() => setPickerOpen(false)}
          onPick={(url) => {
            update('cover_url', url)
            setPickerOpen(false)
            setNotice('已从媒体库选用封面')
          }}
        />
      ) : null}
    </section>
  )
}
