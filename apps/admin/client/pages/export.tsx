import { useRef, useState } from 'react'

import { ApiError, api, errorMessage } from '../api.ts'
import { ErrorBox, Spinner, Toast } from '../components.tsx'

/**
 * 设置 →「备份与恢复」（SPEC §10，bead blog-7p4）。
 *
 * 导出 tab：展示各表条数与「包含主题 N 键」，按钮「下载完整 JSON」/「仅下载文章」
 * （后者只含 posts/tags/post_tags/comments 四表，体积小、兼容旧脚本）。
 * 导入 tab：选择 .json → 预览（多少篇/新增还是覆盖）→ 模式单选（合并/替换）→
 * 替换需输入 REPLACE 二次确认 → 导入并展示 affected counts 或具体错误。
 */

interface ExportSite {
  schema: number
  exported_at: string
  software: string
}

interface ExportDump {
  posts: unknown[]
  tags: unknown[]
  post_tags: unknown[]
  comments: unknown[]
  theme: { version: number; values: Record<string, unknown> }
  categories: unknown[]
  media: {
    items: Array<{ base64?: string; url?: string }>
    groups: unknown[]
    /** `inline` 档时，≤2MB 的文件本体（base64）；`archive` 档为空。 */
    files?: Array<{ name: string; base64: string; bytes?: number }>
    /** 没进 `files` 的文件及原因（三档都会给，用来核对）。 */
    omitted?: Array<{ name: string; reason: string; bytes: number }>
    /** 本次导出的档位。 */
    mode?: 'manifest' | 'inline' | 'archive'
    /** inline 档的单文件上限。 */
    limit_bytes?: number
  }
  guestbook: unknown[]
  settings: Record<string, unknown>
  site: ExportSite
}

interface ImportResult {
  posts: { created: number; updated: number }
  tags: number
  categories: number
  media: number
  comments: number
  guestbook: number
  settings: number
  theme: { updated: number; skipped: number }
  replaced: boolean
  snapshot: string | null
}

type ImportMode = 'merge' | 'replace'

interface ImportPreview {
  raw: Record<string, unknown>
  posts: number
  tags: number
  categories: number
  comments: number
  guestbook: number
  media: number
  themeKeys: number
  settingsKeys: number
  exportedAt: string | null
  software: string | null
}

const REPLACE_PHRASE = 'REPLACE'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function previewFrom(raw: Record<string, unknown>): ImportPreview {
  const site = isRecord(raw.site) ? raw.site : {}
  const media = isRecord(raw.media) ? raw.media : {}
  const theme = isRecord(raw.theme) ? raw.theme : {}
  const values = isRecord(theme.values) ? theme.values : {}
  return {
    raw,
    posts: asArray(raw.posts).length,
    tags: asArray(raw.tags).length,
    categories: asArray(raw.categories).length,
    comments: asArray(raw.comments).length,
    guestbook: asArray(raw.guestbook).length,
    media: asArray(media.items).length,
    themeKeys: Object.keys(values).length,
    settingsKeys: isRecord(raw.settings) ? Object.keys(raw.settings).length : 0,
    exportedAt: typeof site.exported_at === 'string' ? site.exported_at : null,
    software: typeof site.software === 'string' ? site.software : null,
  }
}

function downloadJson(dump: unknown, name: string, onDone: () => void) {
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
  onDone()
}

export function ExportPanel() {
  const [tab, setTab] = useState<'export' | 'import'>('export')
  return (
    <div className="settings-section">
      <div className="segmented backup-tabs" role="tablist" aria-label="备份与恢复">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'export'}
          className={tab === 'export' ? 'segment is-active' : 'segment'}
          onClick={() => setTab('export')}
        >
          导出
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'import'}
          className={tab === 'import' ? 'segment is-active' : 'segment'}
          onClick={() => setTab('import')}
        >
          导入
        </button>
      </div>
      {tab === 'export' ? <ExportTab /> : <ImportTab />}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 导出                                                                */
/* ------------------------------------------------------------------ */

function ExportTab() {
  const [dump, setDump] = useState<ExportDump | null>(null)
  const [loading, setLoading] = useState(false)
  const [downloading, setDownloading] = useState(false)
  /**
   * 三档导出（bead blog-1tnx）：
   * - manifest：只有元数据，文件靠 rsync 同步（最小，默认）
   * - inline：≤2 MiB 的文件 base64 内联（纯图片站够用）
   * - archive：tar.gz，自带全部文件（能装视频，换机最省事）
   */
  const [mode, setMode] = useState<'manifest' | 'inline' | 'archive'>('manifest')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const exportUrl = (next = mode) => `/api/export?mode=${next}`

  async function load() {
    setLoading(true)
    setError('')
    try {
      // 统计用 manifest 档读：体积小、字段全（omitted 会列出全部文件）。
      setDump(await api<ExportDump>('/api/export?mode=manifest'))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  /** 归档是二进制，交给浏览器直接下载，避免把 20MB 读进 JS 内存。 */
  function downloadArchive() {
    const link = document.createElement('a')
    link.href = exportUrl('archive')
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setNotice('已开始下载 tar.gz 归档（含全部文件）')
  }

  async function downloadFull() {
    if (!dump) return
    if (mode === 'archive') {
      downloadArchive()
      return
    }
    const stamp = new Date().toISOString().slice(0, 10)
    setDownloading(true)
    setError('')
    try {
      // inline 档体积大，重新取一次避免预读占内存；manifest 档直接用已读到的。
      const payload =
        mode === 'inline' ? await api<ExportDump>(exportUrl('inline')) : dump
      const files = payload.media?.files?.length ?? 0
      const omitted = payload.media?.omitted?.length ?? 0
      downloadJson(payload, `blog-backup-${stamp}.json`, () =>
        setNotice(
          mode === 'inline'
            ? `已开始下载（内联 ${files} 个文件，${omitted} 个超出 2MB 未内联）`
            : '已开始下载纯清单（文件需另行 rsync 同步 uploads 目录）',
        ),
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setDownloading(false)
    }
  }

  async function downloadPostsOnly() {
    setDownloading(true)
    setError('')
    try {
      // 仅文章：复用 /api/export 的前四张表，保持 v1 兼容形状。
      const full = await api<ExportDump>('/api/export')
      const stamp = new Date().toISOString().slice(0, 10)
      downloadJson(
        {
          posts: full.posts,
          tags: full.tags,
          post_tags: full.post_tags,
          comments: full.comments,
        },
        `blog-posts-${stamp}.json`,
        () => setNotice('已开始下载文章数据'),
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div>
      <header className="section-head">
        <div>
          <h2>导出</h2>
          <p className="muted">
            完整备份包含文章、标签、分类、评论、留言板、友链、媒体、站点设置与主题配置。
            三档区别在于「文件本体怎么带走」：纯清单最小、内联适合纯图片站、归档自带全部文件。
          </p>
        </div>
        <div className="editor-actions">
          <button className="btn btn-ghost" type="button" onClick={load} disabled={loading}>
            {loading ? '读取中…' : dump ? '重新读取' : '读取数据'}
          </button>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => void downloadPostsOnly()}
            disabled={downloading}
          >
            {downloading ? '导出中…' : '仅下载文章'}
          </button>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => void downloadFull()}
            disabled={!dump || downloading}
          >
            {downloading ? '导出中…' : mode === 'archive' ? '下载 tar.gz 归档' : '下载 JSON'}
          </button>
        </div>
      </header>

      <fieldset className="backup-modes">
        <legend className="muted">导出方式</legend>
        {(
          [
            {
              value: 'manifest' as const,
              title: '纯清单',
              hint: '只带元数据（约 1MB）。文件用 rsync 同步 uploads 目录。最快、最省空间。',
            },
            {
              value: 'inline' as const,
              title: '清单 + 小文件内联',
              hint: '≤2MB 的文件以 base64 写进 JSON。纯图片站可单文件还原；更大的文件会列进 omitted。',
            },
            {
              value: 'archive' as const,
              title: '完整归档（tar.gz）',
              hint: 'manifest.json + files/ 打成压缩包，自带全部文件，视频也能带走。换机首选。',
            },
          ] as const
        ).map((option) => (
          <label key={option.value} className="backup-mode">
            <input
              type="radio"
              name="export-mode"
              value={option.value}
              checked={mode === option.value}
              onChange={() => setMode(option.value)}
            />
            <span>
              <strong>{option.title}</strong>
              <span className="muted">{option.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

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
              <dt>分类</dt>
              <dd>{dump.categories?.length ?? 0}</dd>
            </div>
            <div>
              <dt>评论</dt>
              <dd>{dump.comments.length}</dd>
            </div>
            <div>
              <dt>留言</dt>
              <dd>{dump.guestbook?.length ?? 0}</dd>
            </div>
            <div>
              <dt>媒体</dt>
              <dd>
                {dump.media?.items.length ?? 0}
                {dump.media?.files?.length
                  ? `（含 ${dump.media.files.length} 个文件）`
                  : ''}
              </dd>
            </div>
            <div>
              <dt>主题键</dt>
              <dd>{Object.keys(dump.theme?.values ?? {}).length}</dd>
            </div>
          </dl>
          <p className="muted backup-meta">
            包含主题 {Object.keys(dump.theme?.values ?? {}).length} 键 · schema v
            {dump.site?.schema ?? '?'} · 导出于 {dump.site?.exported_at ?? '未知'}
          </p>
          <pre className="json-preview">{JSON.stringify(dump, null, 2)}</pre>
        </>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 导入                                                                */
/* ------------------------------------------------------------------ */

function ImportTab() {
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [fileName, setFileName] = useState('')
  const [mode, setMode] = useState<ImportMode>('merge')
  const [replacePhrase, setReplacePhrase] = useState('')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement | null>(null)

  function reset() {
    setPreview(null)
    setFileName('')
    setResult(null)
    setError('')
    setReplacePhrase('')
    setMode('merge')
    if (fileInput.current) fileInput.current.value = ''
  }

  async function pickFile(file: File | undefined) {
    setError('')
    setResult(null)
    setPreview(null)
    if (!file) return
    setFileName(file.name)
    try {
      const text = await file.text()
      const parsed: unknown = JSON.parse(text)
      if (!isRecord(parsed)) throw new Error('JSON 顶层必须是对象')
      setPreview(previewFrom(parsed))
    } catch (err) {
      setError(`无法解析文件：${errorMessage(err)}`)
    }
  }

  async function run() {
    if (!preview) return
    if (mode === 'replace' && replacePhrase.trim().toUpperCase() !== REPLACE_PHRASE) {
      setError(`替换模式需要输入 ${REPLACE_PHRASE} 确认`)
      return
    }
    setRunning(true)
    setError('')
    setResult(null)
    try {
      const body = {
        ...preview.raw,
        mode,
        confirm: true,
      }
      setResult(
        await api<ImportResult>('/api/import', {
          method: 'POST',
          json: body,
        }),
      )
    } catch (err) {
      if (err instanceof ApiError && err.code === 'reset_disabled') {
        setError(
          '服务端已禁用替换导入（未设置 ADMIN_ALLOW_RESET=1）。这是保护生产库的默认行为；' +
            '如需整库替换，请在维护窗口临时开启该变量，或改用合并模式。',
        )
      } else if (err instanceof ApiError && err.code === 'confirm_required') {
        setError('服务端要求显式确认（confirm:true），请重试。')
      } else {
        setError(errorMessage(err))
      }
    } finally {
      setRunning(false)
    }
  }

  const canRun =
    preview !== null &&
    !running &&
    (mode === 'merge' || replacePhrase.trim().toUpperCase() === REPLACE_PHRASE)

  return (
    <div>
      <header className="section-head">
        <div>
          <h2>导入</h2>
          <p className="muted">
            接受「下载完整 JSON」或「仅下载文章」导出的文件。导入前会自动生成整库快照；
            写库事务失败时整体回滚。
          </p>
        </div>
      </header>

      {error ? <ErrorBox message={error} /> : null}

      <div className="import-drop">
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          aria-label="选择导入文件"
          onChange={(event) => void pickFile(event.target.files?.[0])}
        />
        {fileName ? <span className="muted">已选择：{fileName}</span> : null}
        {preview ? (
          <button className="btn btn-ghost btn-small" type="button" onClick={reset}>
            清除
          </button>
        ) : null}
      </div>

      {preview ? (
        <div className="import-preview">
          <h3>将导入</h3>
          <dl className="stat-row">
            <div>
              <dt>文章</dt>
              <dd>{preview.posts}</dd>
            </div>
            <div>
              <dt>标签</dt>
              <dd>{preview.tags}</dd>
            </div>
            <div>
              <dt>分类</dt>
              <dd>{preview.categories}</dd>
            </div>
            <div>
              <dt>评论</dt>
              <dd>{preview.comments}</dd>
            </div>
            <div>
              <dt>留言</dt>
              <dd>{preview.guestbook}</dd>
            </div>
            <div>
              <dt>媒体</dt>
              <dd>{preview.media}</dd>
            </div>
            <div>
              <dt>主题键</dt>
              <dd>{preview.themeKeys}</dd>
            </div>
          </dl>
          <p className="muted backup-meta">
            {preview.exportedAt ? `导出于 ${preview.exportedAt}` : '文件没有站点元信息'}
            {preview.software ? ` · ${preview.software}` : ''}
          </p>

          <fieldset className="import-mode">
            <legend>导入模式</legend>
            <label className={mode === 'merge' ? 'import-mode-option is-active' : 'import-mode-option'}>
              <input
                type="radio"
                name="import-mode"
                checked={mode === 'merge'}
                onChange={() => setMode('merge')}
              />
              <span>
                <strong>合并（推荐）</strong>
                <small>
                  按 slug 更新/新增文章；标签按名称去重；分类按 slug；主题只覆盖提供的键；
                  评论与留言追加为待审核。
                </small>
              </span>
            </label>
            <label
              className={mode === 'replace' ? 'import-mode-option is-active' : 'import-mode-option'}
            >
              <input
                type="radio"
                name="import-mode"
                checked={mode === 'replace'}
                onChange={() => setMode('replace')}
              />
              <span>
                <strong>替换（危险）</strong>
                <small>
                  先清空文章/标签/分类/媒体/评论/留言/主题/设置，再写入文件内容。
                  需要服务端开启 ADMIN_ALLOW_RESET=1。
                </small>
              </span>
            </label>
          </fieldset>

          {mode === 'replace' ? (
            <div className="import-confirm">
              <label>
                输入 <code>{REPLACE_PHRASE}</code> 确认整库替换：
                <input
                  type="text"
                  value={replacePhrase}
                  autoComplete="off"
                  aria-label="输入 REPLACE 确认"
                  onChange={(event) => setReplacePhrase(event.target.value)}
                />
              </label>
            </div>
          ) : null}

          <div className="form-actions">
            <button className="btn btn-primary" type="button" onClick={() => void run()} disabled={!canRun}>
              {running ? '导入中…' : mode === 'replace' ? '执行替换导入' : '执行合并导入'}
            </button>
          </div>
        </div>
      ) : null}

      {result ? (
        <div className="import-result" role="status">
          <h3>{result.replaced ? '替换导入完成' : '合并导入完成'}</h3>
          <ul>
            <li>
              文章：新增 {result.posts.created} 篇，更新 {result.posts.updated} 篇
            </li>
            <li>标签：新增 {result.tags}</li>
            <li>分类：新增 {result.categories}</li>
            <li>媒体：登记 {result.media}</li>
            <li>评论：追加 {result.comments}（待审核）</li>
            <li>留言：追加 {result.guestbook}（待审核）</li>
            <li>
              设置：写入 {result.settings} 项
            </li>
            <li>
              主题：更新 {result.theme.updated} 键
              {result.theme.skipped > 0 ? `，跳过 ${result.theme.skipped} 个未知键` : ''}
            </li>
            {result.snapshot ? (
              <li className="muted">
                导入前快照：<code>{result.snapshot}</code>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
