/**
 * 所见即所得 Markdown 编辑器。
 *
 * 设计取舍：
 * - 内核是浏览器原生 contenteditable（零编辑器框架，新增 JS gzip ≈ 10KB）；
 * - Markdown → HTML 用博客端同一份 marked 配置（`markdownToHtml`）；
 * - 保存时用 Turndown + GFM 把 DOM 序列化回 Markdown，content_md 契约不变。
 *
 * 工具条覆盖：H1–H3、粗体、斜体、删除线、无序/有序列表、引用、代码块、
 * 行内代码、链接、图片（/api/media 上传）、表格、分隔线、撤销/重做。
 */
import { plainText, readingTime } from '@gascity/shared'
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { Icon } from './icons.tsx'
import type { IconName } from './icons.tsx'
import { htmlToMarkdown, markdownToHtml } from './markdown.ts'
import { sanitizePastedHtml } from './paste.ts'
import {
  convertPastedImages,
  convertRemoteImage,
  isPasteableImageFile,
  MAX_PASTE_IMAGES,
  measureImageFile,
  normalizePastedFile,
} from './paste-images.ts'

export interface EditorStats {
  chars: number
  minutes: number
}

export interface RichTextEditorHandle {
  getMarkdown: () => string
  focus: () => void
}

interface RichTextEditorProps {
  markdown: string
  onChange: (markdown: string) => void
  onUploadImage: (file: File) => Promise<string>
  placeholder?: string
}

type EditorMode = 'wysiwyg' | 'source' | 'preview'

type ActiveState = Record<string, boolean>

function isEditableEmpty(element: HTMLElement): boolean {
  const text = (element.textContent ?? '').replace(/[\s\u00a0\u200b]/g, '')
  return text === '' && !element.querySelector('img,hr,table,pre')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function commandState(command: string): boolean {
  try {
    return document.queryCommandState(command)
  } catch {
    return false
  }
}

function currentBlockTag(): string {
  try {
    return String(document.queryCommandValue('formatBlock') || '')
      .toLowerCase()
      .replace(/[<>]/g, '')
  } catch {
    return ''
  }
}

function closestIn(
  element: HTMLElement | null,
  selector: string,
  root: HTMLElement,
): HTMLElement | null {
  const found = element?.closest(selector) ?? null
  return found instanceof HTMLElement && root.contains(found) ? found : null
}

function unwrapElement(element: HTMLElement): void {
  const parent = element.parentNode
  if (!parent) return
  while (element.firstChild) parent.insertBefore(element.firstChild, element)
  parent.removeChild(element)
  if (parent instanceof HTMLElement) parent.normalize()
}

function selectContents(element: HTMLElement): void {
  const range = document.createRange()
  range.selectNodeContents(element)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function collapseToEnd(element: HTMLElement): void {
  const range = document.createRange()
  range.selectNodeContents(element)
  range.collapse(false)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function insertTextAtSelection(text: string): void {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0)
  range.deleteContents()
  const node = document.createTextNode(text)
  range.insertNode(node)
  range.setStartAfter(node)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}

function ToolButton({
  icon,
  label,
  active,
  disabled,
  onClick,
}: {
  icon: IconName
  label: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={active ? 'tb-btn is-active' : 'tb-btn'}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  )
}

export const RichTextEditor = forwardRef<RichTextEditorHandle, RichTextEditorProps>(
  function RichTextEditor(
    { markdown, onChange, onUploadImage, placeholder = '开始写正文…' },
    ref,
  ) {
    const [mode, setMode] = useState<EditorMode>('wysiwyg')
    const [stats, setStats] = useState<EditorStats>({ chars: 0, minutes: 1 })
    const [empty, setEmpty] = useState(true)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [active, setActive] = useState<ActiveState>({})

    const editableRef = useRef<HTMLDivElement | null>(null)
    const fileInputRef = useRef<HTMLInputElement | null>(null)
    const modeRef = useRef<EditorMode>(mode)
    const latestMarkdownRef = useRef(markdown)
    const onChangeRef = useRef(onChange)
    const uploadRef = useRef(onUploadImage)
    const historyRef = useRef<{ stack: string[]; index: number }>({ stack: [], index: -1 })
    const historyTimerRef = useRef(0)
    const imageRangeRef = useRef<Range | null>(null)
    const composingRef = useRef(false)
    const selectionRafRef = useRef(0)
    /** 图片入库（粘贴 / 转存）进行中的同步锁：state 的 busy 在一次事件循环内不可靠。 */
    const pasteLockRef = useRef(false)

    modeRef.current = mode
    onChangeRef.current = onChange
    uploadRef.current = onUploadImage

    const updateStats = useCallback((nextMarkdown: string) => {
      const text = plainText(nextMarkdown).replace(/\s+/g, '')
      setStats({ chars: text.length, minutes: readingTime(nextMarkdown) })
    }, [])

    const serialize = useCallback((): string => {
      const element = editableRef.current
      if (!element) return latestMarkdownRef.current
      const next = htmlToMarkdown(element.innerHTML)
      latestMarkdownRef.current = next
      return next
    }, [])

    const emitChange = useCallback(() => {
      const next = serialize()
      onChangeRef.current(next)
      updateStats(next)
      const element = editableRef.current
      setEmpty(element ? isEditableEmpty(element) : true)
    }, [serialize, updateStats])

    const snapshot = (): string => editableRef.current?.innerHTML ?? ''

    const pushHistory = useCallback((html: string) => {
      const history = historyRef.current
      if (history.stack[history.index] === html) return
      const stack = history.stack.slice(0, history.index + 1)
      stack.push(html)
      if (stack.length > 120) stack.shift()
      historyRef.current = { stack, index: stack.length - 1 }
    }, [])

    const scheduleHistory = useCallback(() => {
      window.clearTimeout(historyTimerRef.current)
      historyTimerRef.current = window.setTimeout(() => pushHistory(snapshot()), 500)
    }, [pushHistory])

    const restoreHtml = useCallback(
      (html: string) => {
        const element = editableRef.current
        if (!element) return
        element.innerHTML = html
        const next = htmlToMarkdown(element.innerHTML)
        latestMarkdownRef.current = next
        onChangeRef.current(next)
        updateStats(next)
        setEmpty(isEditableEmpty(element))
        element.focus()
        collapseToEnd(element)
      },
      [updateStats],
    )

    const undo = useCallback(() => {
      window.clearTimeout(historyTimerRef.current)
      pushHistory(snapshot())
      const history = historyRef.current
      if (history.index <= 0) return
      history.index -= 1
      restoreHtml(history.stack[history.index])
    }, [pushHistory, restoreHtml])

    const redo = useCallback(() => {
      const history = historyRef.current
      if (history.index >= history.stack.length - 1) return
      history.index += 1
      restoreHtml(history.stack[history.index])
    }, [restoreHtml])

    const updateActive = useCallback(() => {
      const root = editableRef.current
      const selection = window.getSelection()
      if (!root || !selection || selection.rangeCount === 0) return

      const anchor = selection.anchorNode
      const base =
        anchor instanceof HTMLElement ? anchor : (anchor?.parentElement ?? null)
      if (!base || !root.contains(base)) return

      const block = currentBlockTag()
      const inPre = Boolean(closestIn(base, 'pre', root))

      setActive({
        h1: block === 'h1',
        h2: block === 'h2',
        h3: block === 'h3',
        bold: commandState('bold'),
        italic: commandState('italic'),
        strike: commandState('strikeThrough'),
        bulletList: commandState('insertUnorderedList'),
        orderedList: commandState('insertOrderedList'),
        blockquote: block === 'blockquote' || Boolean(closestIn(base, 'blockquote', root)),
        codeBlock: inPre,
        inlineCode: !inPre && Boolean(closestIn(base, 'code', root)),
        link: Boolean(closestIn(base, 'a', root)),
        table: Boolean(closestIn(base, 'table', root)),
      })
    }, [])

    const selectionElement = useCallback((): HTMLElement | null => {
      const root = editableRef.current
      const selection = window.getSelection()
      if (!root || !selection || selection.rangeCount === 0) return null
      const anchor = selection.anchorNode
      const element =
        anchor instanceof HTMLElement ? anchor : (anchor?.parentElement ?? null)
      return element && root.contains(element) ? element : null
    }, [])

    const captureRange = useCallback((): Range | null => {
      const root = editableRef.current
      const selection = window.getSelection()
      if (!root || !selection || selection.rangeCount === 0) return null
      const range = selection.getRangeAt(0)
      if (!root.contains(range.commonAncestorContainer)) return null
      return range.cloneRange()
    }, [])

    const restoreRange = useCallback((range: Range | null) => {
      editableRef.current?.focus()
      if (!range) return
      const selection = window.getSelection()
      if (!selection) return
      selection.removeAllRanges()
      selection.addRange(range)
    }, [])

    const exec = useCallback((command: string, value?: string) => {
      editableRef.current?.focus()
      try {
        document.execCommand('styleWithCSS', false, 'false')
        document.execCommand(command, false, value)
      } catch {
        // 某些浏览器对个别命令会抛错（例如已经废弃的 formatBlock 变体），忽略。
      }
    }, [])

    const mutate = useCallback(
      (action: () => void) => {
        window.clearTimeout(historyTimerRef.current)
        pushHistory(snapshot())
        action()
        pushHistory(snapshot())
        emitChange()
        updateActive()
      },
      [emitChange, pushHistory, updateActive],
    )

    // 初次挂载 / 切回富文本模式时，把 Markdown 灌进 contenteditable。
    useLayoutEffect(() => {
      if (mode !== 'wysiwyg') return
      const element = editableRef.current
      if (!element) return

      const current = latestMarkdownRef.current
      element.innerHTML = markdownToHtml(current)
      historyRef.current = { stack: [element.innerHTML], index: 0 }
      setEmpty(isEditableEmpty(element))
      updateStats(current)

      try {
        document.execCommand('styleWithCSS', false, 'false')
        document.execCommand('defaultParagraphSeparator', false, 'p')
      } catch {
        // 忽略：命令不可用时浏览器仍可编辑。
      }
    }, [mode, updateStats])

    useEffect(() => {
      const onSelectionChange = () => {
        if (modeRef.current !== 'wysiwyg') return
        if (selectionRafRef.current) return
        selectionRafRef.current = window.requestAnimationFrame(() => {
          selectionRafRef.current = 0
          updateActive()
        })
      }
      document.addEventListener('selectionchange', onSelectionChange)
      return () => {
        document.removeEventListener('selectionchange', onSelectionChange)
        if (selectionRafRef.current) window.cancelAnimationFrame(selectionRafRef.current)
      }
    }, [updateActive])

    useImperativeHandle(
      ref,
      () => ({
        getMarkdown() {
          return modeRef.current === 'wysiwyg' ? serialize() : latestMarkdownRef.current
        },
        focus() {
          if (modeRef.current === 'wysiwyg') editableRef.current?.focus()
        },
      }),
      [serialize],
    )

    function switchMode(next: EditorMode) {
      if (next === modeRef.current) return
      if (modeRef.current === 'wysiwyg') {
        const nextMarkdown = serialize()
        onChangeRef.current(nextMarkdown)
        updateStats(nextMarkdown)
      }
      setMode(next)
    }

    function onSourceChange(event: React.ChangeEvent<HTMLTextAreaElement>) {
      const value = event.target.value
      latestMarkdownRef.current = value
      onChangeRef.current(value)
      updateStats(value)
      setEmpty(!value.trim())
    }

    function toggleHeading(level: 1 | 2 | 3) {
      const target = `h${level}`
      mutate(() => exec('formatBlock', currentBlockTag() === target ? 'p' : target))
    }

    function toggleBlockquote() {
      mutate(() => exec('formatBlock', currentBlockTag() === 'blockquote' ? 'p' : 'blockquote'))
    }

    function toggleList(kind: 'unordered' | 'ordered') {
      mutate(() => exec(kind === 'unordered' ? 'insertUnorderedList' : 'insertOrderedList'))
    }

    function toggleInlineCode() {
      const root = editableRef.current
      if (!root) return
      const base = selectionElement()
      const code = base ? closestIn(base, 'code', root) : null
      const pre = base ? closestIn(base, 'pre', root) : null

      if (code && !pre) {
        mutate(() => unwrapElement(code))
        return
      }

      const selection = window.getSelection()
      if (!selection || selection.rangeCount === 0) return
      const range = selection.getRangeAt(0)

      if (range.collapsed) {
        mutate(() => {
          const element = document.createElement('code')
          element.textContent = '代码'
          range.insertNode(element)
          selectContents(element)
        })
        return
      }

      const text = range.toString()
      mutate(() => {
        const contents = range.extractContents()
        const element = document.createElement('code')
        if (
          contents.querySelector(
            'p,div,h1,h2,h3,h4,h5,h6,li,pre,table,ul,ol,blockquote',
          )
        ) {
          element.textContent = text
        } else {
          element.appendChild(contents)
        }
        range.insertNode(element)
        selectContents(element)
      })
    }

    function toggleCodeBlock() {
      const root = editableRef.current
      if (!root) return
      const base = selectionElement()
      const pre = base ? closestIn(base, 'pre', root) : null
      const selection = window.getSelection()
      const range =
        selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null

      if (pre) {
        mutate(() => {
          const lines = (pre.textContent ?? '').split('\n')
          const fragment = document.createDocumentFragment()
          for (const line of lines) {
            const paragraph = document.createElement('p')
            if (line) paragraph.textContent = line
            else paragraph.appendChild(document.createElement('br'))
            fragment.appendChild(paragraph)
          }
          pre.replaceWith(fragment)
        })
        return
      }

      const selectedText = range && !range.collapsed ? range.toString() : ''
      const block = base
        ? closestIn(base, 'p,h1,h2,h3,h4,h5,h6,li,blockquote', root)
        : null

      mutate(() => {
        const preElement = document.createElement('pre')
        const code = document.createElement('code')
        code.textContent = selectedText || (block?.textContent ?? '') || '代码'
        preElement.appendChild(code)

        if (!selectedText && block) {
          block.replaceWith(preElement)
        } else if (range) {
          range.deleteContents()
          range.insertNode(preElement)
        } else {
          root.appendChild(preElement)
        }
        selectContents(code)
      })
    }

    function insertRule() {
      mutate(() => exec('insertHorizontalRule'))
    }

    function insertTable() {
      const range = captureRange()
      const answer = window.prompt('插入表格：行 × 列', '3 × 3')
      if (answer === null) return

      const match = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(answer.trim())
      if (!match) {
        window.alert('请输入「行 × 列」，例如 3 × 3')
        return
      }

      const rows = Math.min(20, Math.max(2, Number(match[1])))
      const cols = Math.min(8, Math.max(1, Number(match[2])))
      const cell = (tag: string) => `<${tag}><p><br></p></${tag}>`
      const header = `<tr>${cell('th').repeat(cols)}</tr>`
      const body = Array.from({ length: rows - 1 }, () => `<tr>${cell('td').repeat(cols)}</tr>`).join(
        '',
      )
      const html = `<table><thead>${header}</thead><tbody>${body}</tbody></table>`

      mutate(() => {
        restoreRange(range)
        exec('insertHTML', html)
      })
    }

    function editLink() {
      const root = editableRef.current
      if (!root) return
      const base = selectionElement()
      const anchor = base ? (closestIn(base, 'a', root) as HTMLAnchorElement | null) : null
      const range = captureRange()
      const current = anchor?.getAttribute('href') ?? 'https://'

      const answer = window.prompt('链接地址（留空则移除链接）', current)
      if (answer === null) return
      const href = answer.trim()

      mutate(() => {
        if (anchor) {
          if (!href) unwrapElement(anchor)
          else anchor.setAttribute('href', href)
          return
        }
        if (!href) return
        restoreRange(range)
        const selection = window.getSelection()
        if (selection && selection.rangeCount > 0 && !selection.getRangeAt(0).collapsed) {
          exec('createLink', href)
        } else {
          exec(
            'insertHTML',
            `<a href="${escapeHtml(href)}">${escapeHtml(href)}</a>`,
          )
        }
      })
    }

    function openImagePicker() {
      imageRangeRef.current = captureRange()
      fileInputRef.current?.click()
    }

    async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (!file) return

      setBusy(true)
      setError('')
      try {
        const url = await uploadRef.current(file)
        mutate(() => {
          restoreRange(imageRangeRef.current)
          exec(
            'insertHTML',
            `<img src="${escapeHtml(url)}" alt="${escapeHtml(file.name)}">`,
          )
        })
      } catch (uploadError) {
        setError(uploadError instanceof Error ? uploadError.message : String(uploadError))
      } finally {
        setBusy(false)
      }
    }

    function insertPastedHtml(html: string, range: Range | null) {
      const clean = sanitizePastedHtml(html)
      if (!clean) return false
      restoreRange(range)
      document.execCommand('insertHTML', false, clean)
      return true
    }

    /** 粘贴进来的真实图片文件：并发上传（顺序稳定插入），失败不阻断其余。 */
    async function insertFilesAsMedia(files: File[], range: Range | null) {
      const results = await Promise.all(
        files.map(async (file) => {
          try {
            const url = await uploadRef.current(file)
            const size = await measureImageFile(file)
            return { ok: true as const, url, size, name: file.name || '粘贴的图片' }
          } catch (uploadError) {
            return {
              ok: false as const,
              message: uploadError instanceof Error ? uploadError.message : String(uploadError),
            }
          }
        }),
      )

      const failed = results.filter((result) => !result.ok)
      const succeeded = results.filter((result) => result.ok)
      if (succeeded.length > 0) {
        const html = succeeded
          .map((result) => {
            const attrs = [`src="${escapeHtml(result.url)}"`, `alt="${escapeHtml(result.name)}"`]
            if (result.size) {
              attrs.push(`width="${result.size.width}"`, `height="${result.size.height}"`)
            }
            return `<img ${attrs.join(' ')}>`
          })
          .join('')
        mutate(() => {
          restoreRange(range)
          exec('insertHTML', html)
        })
      }
      return {
        failed: failed.length,
        messages: failed.map((result) => result.message),
      }
    }

    function beginPaste(): boolean {
      if (pasteLockRef.current) return false
      pasteLockRef.current = true
      setBusy(true)
      setError('')
      setNotice('')
      return true
    }

    function endPaste() {
      pasteLockRef.current = false
      setBusy(false)
    }

    async function onPaste(event: React.ClipboardEvent<HTMLDivElement>) {
      const data = event.clipboardData
      if (!data) return
      // clipboardData 在事件回调返回后失效：preventDefault 与读取数据都必须在第一个 await 之前。
      event.preventDefault()

      // 上传要等网络，期间选区可能被点击/滚动破坏：先记下粘贴点。
      const pasteRange = captureRange()
      const clipboardFiles = Array.from(data.files ?? []).filter((file) =>
        isPasteableImageFile(file),
      )
      const html = data.getData('text/html')
      const text = data.getData('text/plain')

      // ① 剪贴板真实文件（截图 / 复制的本地图片）——优先级最高。
      if (clipboardFiles.length > 0) {
        if (clipboardFiles.length > MAX_PASTE_IMAGES) {
          setError(
            `一次粘贴 ${clipboardFiles.length} 张图片，超过 ${MAX_PASTE_IMAGES} 张上限；请分批粘贴。`,
          )
          return
        }
        if (!beginPaste()) {
          setNotice('上一批图片还在上传，请稍候再粘贴。')
          return
        }
        try {
          const { failed, messages } = await insertFilesAsMedia(
            clipboardFiles.map(normalizePastedFile),
            pasteRange,
          )
          if (failed > 0) {
            const detail = messages[0] ? `（${messages[0]}）` : ''
            setError(`${failed} 张图片上传失败${detail}`)
          }
        } finally {
          endPaste()
        }
        return
      }

      const root = editableRef.current
      const base = selectionElement()
      const inPre = base && root ? closestIn(base, 'pre', root) : null
      // 代码块内粘贴纯文本：保留换行（insertHTML 的 <br> 不会被 textContent 捕获）。
      if (inPre && text) {
        window.clearTimeout(historyTimerRef.current)
        pushHistory(snapshot())
        insertTextAtSelection(text.replace(/\r\n?/g, '\n'))
        pushHistory(snapshot())
        emitChange()
        updateActive()
        return
      }

      // ② 富文本：内联 base64 / 外站 <img> 先转存媒体库，再清洗插入。
      const hasImages = Boolean(html) && /<img\b/i.test(html)
      if (hasImages) {
        if (!beginPaste()) {
          setNotice('上一批图片还在上传，请稍候再粘贴。')
          return
        }
        try {
          const converted = await convertPastedImages(html, async (file) => {
            return uploadRef.current(file)
          })
          window.clearTimeout(historyTimerRef.current)
          pushHistory(snapshot())
          let inserted = false
          if (converted.html) {
            inserted = insertPastedHtml(converted.html, pasteRange)
          }
          if (!inserted && text) {
            restoreRange(pasteRange)
            const safe = text.split(/\r?\n/).map(escapeHtml).join('<br>')
            document.execCommand('insertHTML', false, safe)
          }
          pushHistory(snapshot())
          emitChange()
          updateActive()
          if (converted.notes.length > 0) setNotice(converted.notes.join('；'))
        } finally {
          endPaste()
        }
        return
      }

      window.clearTimeout(historyTimerRef.current)
      pushHistory(snapshot())

      let inserted = false
      if (html) {
        inserted = insertPastedHtml(html, pasteRange)
      }
      if (!inserted && text) {
        restoreRange(pasteRange)
        const safe = text.split(/\r?\n/).map(escapeHtml).join('<br>')
        document.execCommand('insertHTML', false, safe)
      }

      pushHistory(snapshot())
      emitChange()
      updateActive()
    }

    /**
     * 工具栏「转存外链图片」：扫描正文里的 http(s) <img>，下载 → 上传媒体库 →
     * 就地替换 src（blog-ffh8 3.4；批量修复已有文章）。
     */
    async function convertRemoteImagesInContent() {
      const root = editableRef.current
      if (!root || !beginPaste()) return
      try {
        const remoteImages = Array.from(root.querySelectorAll('img')).filter((image) =>
          /^https?:\/\//i.test(image.getAttribute('src') ?? ''),
        )
        if (remoteImages.length === 0) {
          setNotice('正文里没有外链图片，无需转存。')
          return
        }
        const results = await Promise.all(
          remoteImages.map((image, index) =>
            convertRemoteImage(image.getAttribute('src') ?? '', async (file) => {
              return uploadRef.current(file)
            }, index),
          ),
        )
        let converted = 0
        let failed = 0
        mutate(() => {
          results.forEach((result, index) => {
            const image = remoteImages[index]
            if (result.status === 'converted') {
              image.setAttribute('src', result.url)
              image.removeAttribute('srcset')
              converted += 1
            } else {
              failed += 1
            }
          })
        })
        if (failed === 0) {
          setNotice(`已转存 ${converted} 张外链图片到媒体库。`)
        } else {
          setNotice(`已转存 ${converted} 张，${failed} 张失败（过大 / 超时 / CORS），原链接保留。`)
        }
      } finally {
        endPaste()
      }
    }

    function onInput() {
      if (composingRef.current) return
      emitChange()
      scheduleHistory()
      updateActive()
    }

    function onCompositionEnd() {
      composingRef.current = false
      emitChange()
      scheduleHistory()
    }

    function moveTableCell(cell: HTMLElement, backwards: boolean): boolean {
      const table = cell.closest('table')
      if (!table) return false
      const cells = Array.from(table.querySelectorAll('td,th'))
      const index = cells.indexOf(cell)
      const next = cells[index + (backwards ? -1 : 1)]
      if (!next) return false
      selectContents(next as HTMLElement)
      ;(next as HTMLElement).scrollIntoView({ block: 'nearest' })
      return true
    }

    function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
      const meta = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      const root = editableRef.current
      if (!root) return

      if (meta && key === 'k') {
        event.preventDefault()
        editLink()
        return
      }
      if (meta && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (meta && key === 'y') {
        event.preventDefault()
        redo()
        return
      }

      const base = selectionElement()
      const pre = base ? closestIn(base, 'pre', root) : null

      if (event.key === 'Tab') {
        if (pre) {
          event.preventDefault()
          insertTextAtSelection('  ')
          scheduleHistory()
          return
        }
        const cell = base ? closestIn(base, 'td,th', root) : null
        if (cell) {
          if (!moveTableCell(cell, event.shiftKey)) event.preventDefault()
          return
        }
      }

      if (event.key === 'Enter' && pre) {
        event.preventDefault()
        if (meta) {
          const paragraph = document.createElement('p')
          paragraph.appendChild(document.createElement('br'))
          pre.after(paragraph)
          paragraph.scrollIntoView({ block: 'nearest' })
          collapseToEnd(paragraph)
        } else {
          insertTextAtSelection('\n')
        }
        scheduleHistory()
      }
    }

    const previewHtml = mode === 'preview' ? markdownToHtml(markdown) : ''

    return (
      <div className="rich-shell">
        <div className="rich-toolbar" role="toolbar" aria-label="格式工具条">
          <div className="tb-group">
            <ToolButton icon="h1" label="一级标题" active={active.h1} onClick={() => toggleHeading(1)} />
            <ToolButton icon="h2" label="二级标题" active={active.h2} onClick={() => toggleHeading(2)} />
            <ToolButton icon="h3" label="三级标题" active={active.h3} onClick={() => toggleHeading(3)} />
          </div>
          <span className="tb-sep" aria-hidden="true" />
          <div className="tb-group">
            <ToolButton icon="bold" label="粗体 (⌘B)" active={active.bold} onClick={() => mutate(() => exec('bold'))} />
            <ToolButton icon="italic" label="斜体 (⌘I)" active={active.italic} onClick={() => mutate(() => exec('italic'))} />
            <ToolButton icon="strike" label="删除线" active={active.strike} onClick={() => mutate(() => exec('strikeThrough'))} />
          </div>
          <span className="tb-sep" aria-hidden="true" />
          <div className="tb-group">
            <ToolButton icon="inlineCode" label="行内代码" active={active.inlineCode} onClick={toggleInlineCode} />
            <ToolButton icon="codeBlock" label="代码块" active={active.codeBlock} onClick={toggleCodeBlock} />
          </div>
          <span className="tb-sep" aria-hidden="true" />
          <div className="tb-group">
            <ToolButton icon="bulletList" label="无序列表" active={active.bulletList} onClick={() => toggleList('unordered')} />
            <ToolButton icon="orderedList" label="有序列表" active={active.orderedList} onClick={() => toggleList('ordered')} />
            <ToolButton icon="quote" label="引用" active={active.blockquote} onClick={toggleBlockquote} />
          </div>
          <span className="tb-sep" aria-hidden="true" />
          <div className="tb-group">
            <ToolButton icon="link" label="链接 (⌘K)" active={active.link} onClick={editLink} />
            <ToolButton icon="image" label="插入图片" disabled={busy} onClick={openImagePicker} />
            <ToolButton
              icon="download"
              label="转存外链图片到媒体库"
              disabled={busy}
              onClick={convertRemoteImagesInContent}
            />
            <ToolButton icon="table" label="插入表格" active={active.table} onClick={insertTable} />
            <ToolButton icon="hr" label="分隔线" onClick={insertRule} />
          </div>
          <span className="tb-sep" aria-hidden="true" />
          <div className="tb-group">
            <ToolButton icon="undo" label="撤销 (⌘Z)" onClick={undo} />
            <ToolButton icon="redo" label="重做 (⇧⌘Z)" onClick={redo} />
          </div>

          <span className="tb-spacer" />

          <div className="tb-right">
            {busy ? <span className="tb-busy">上传中…</span> : null}
            <span className="tb-stats" title="字数（不含空白）/ 预计阅读时间">
              {stats.chars} 字 · 约 {stats.minutes} 分钟
            </span>
            <div className="segmented tb-modes" role="group" aria-label="编辑模式">
              {(
                [
                  ['wysiwyg', '富文本'],
                  ['source', 'Markdown'],
                  ['preview', '预览'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={mode === value ? 'segment is-active' : 'segment'}
                  aria-pressed={mode === value}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => switchMode(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {error ? (
          <div className="editor-error" role="alert">
            {error}
          </div>
        ) : null}

        {notice ? (
          <div className="editor-notice" role="status">
            {notice}
          </div>
        ) : null}

        {mode === 'wysiwyg' ? (
          <div className="rich-editor-wrap">
            <div
              ref={editableRef}
              className="rich-editor markdown-body"
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="正文编辑器"
              data-empty={empty ? 'true' : 'false'}
              data-placeholder={placeholder}
              spellCheck={false}
              onInput={onInput}
              onCompositionStart={() => {
                composingRef.current = true
              }}
              onCompositionEnd={onCompositionEnd}
              onPaste={onPaste}
              onKeyDown={onKeyDown}
            />
          </div>
        ) : mode === 'source' ? (
          <textarea
            className="editor-source"
            value={markdown}
            onChange={onSourceChange}
            spellCheck={false}
            aria-label="Markdown 源码"
          />
        ) : (
          <div
            className="editor-preview markdown-body"
            aria-label="文章预览"
            dangerouslySetInnerHTML={{ __html: previewHtml }}
          />
        )}

        <div className="rich-footer">
          <span>粘贴或插入的图片自动入库；保存时序列化为 Markdown，契约不变。</span>
          <span className="kbd-hint">
            <kbd>⌘/Ctrl+S</kbd> 保存 · <kbd>⌘/Ctrl+B</kbd> 粗体 · <kbd>⌘/Ctrl+I</kbd> 斜体 ·{' '}
            <kbd>⌘/Ctrl+K</kbd> 链接
          </span>
        </div>

        <input
          ref={fileInputRef}
          className="visually-hidden"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          tabIndex={-1}
          onChange={handleFile}
        />
      </div>
    )
  },
)
