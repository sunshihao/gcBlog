import { useCallback, useEffect, useRef, useState } from 'react'

import { ApiError, api, errorMessage } from '../api.ts'

/**
 * 「重建博客」按钮（设置 → 站点信息 下方）。
 *
 * 静态站的页面是在构建时把主题和文章烘焙进去的。改了设置或发了文章之后
 * dist/ 不会自己更新，这个按钮直接触发一次 `npm run build -w apps/blog`。
 *
 * 交互：
 * - 点一下 → POST /api/rebuild（202 立刻返回）→ 轮询 GET /api/rebuild
 * - 跑的时候禁用按钮，文案变「重建中…」
 * - 结束后按钮旁给一句结果 + 折叠的日志尾部
 * - 多人同时点：后端返回 409 already_running，前端把它当「已在跑」处理
 */

interface RebuildState {
  running: boolean
  startedAt: string | null
  finishedAt: string | null
  ok: boolean | null
  exitCode: number | null
  log: string[]
}

const POLL_MS = 1200

function fmtTime(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleTimeString('zh-CN', { hour12: false })
}

function elapsed(from: string | null, to: string | null): string {
  if (!from) return ''
  const a = new Date(from).getTime()
  const b = to ? new Date(to).getTime() : Date.now()
  const s = Math.max(0, (b - a) / 1000)
  return s < 60 ? `${s.toFixed(1)}s` : `${(s / 60).toFixed(1)}min`
}

export function RebuildPanel() {
  const [state, setState] = useState<RebuildState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showLog, setShowLog] = useState(false)
  const timer = useRef<number | null>(null)

  const stopPolling = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  const poll = useCallback(async () => {
    try {
      const next = await api<RebuildState>('/api/rebuild')
      setState(next)
      if (next.running) {
        timer.current = window.setTimeout(poll, POLL_MS)
      } else {
        setBusy(false)
      }
    } catch (cause) {
      // 轮询失败不该让界面卡在「重建中」
      setBusy(false)
      setError(errorMessage(cause))
      stopPolling()
    }
  }, [stopPolling])

  // 首次进入时同步一次，避免刷新后看不到「正在跑」
  useEffect(() => {
    void poll()
    return stopPolling
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function trigger() {
    setError('')
    setBusy(true)
    try {
      const res = await api<{ started: boolean; reason?: string; state: RebuildState }>(
        '/api/rebuild',
        { method: 'POST' },
      )
      setState(res.state)
      if (!res.started && res.reason === 'already_running') {
        // 别人已经在跑，接上轮询即可，不当成错误
        timer.current = window.setTimeout(poll, POLL_MS)
        return
      }
      timer.current = window.setTimeout(poll, POLL_MS)
    } catch (cause) {
      setBusy(false)
      if (cause instanceof ApiError && cause.code === 'already_running') {
        timer.current = window.setTimeout(poll, POLL_MS)
        return
      }
      setError(errorMessage(cause))
    }
  }

  const running = busy || state?.running === true
  const lastOk = state && !state.running && state.ok !== null ? state.ok : null

  return (
    <section className="settings-section rebuild-panel">
      <div className="section-head rebuild-panel__head">
        <div className="rebuild-panel__copy">
          <h2>重建博客</h2>
          <p className="muted">
            静态页面在构建时生成。改完设置或发布文章后点这里，访客才能看到新内容。
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void trigger()}
          disabled={running}
        >
          {running ? '重建中…' : '立即重建'}
        </button>
      </div>

      {error && <p className="error-text">{error}</p>}

      {state && (
        <div className="rebuild-panel__status">
          {running ? (
            <p className="muted">
              正在构建… 已用时 {elapsed(state.startedAt, null)}
              <span className="rebuild-panel__dot" aria-hidden="true" />
            </p>
          ) : lastOk === true ? (
            <p className="rebuild-panel__ok">
              ✓ 重建完成（{elapsed(state.startedAt, state.finishedAt)}），{fmtTime(state.finishedAt)}
            </p>
          ) : lastOk === false ? (
            <p className="error-text">
              ✗ 重建失败（exit {state.exitCode}），{fmtTime(state.finishedAt)}
            </p>
          ) : (
            <p className="muted">还没有在本进程里重建过。</p>
          )}

          {state.log.length > 0 && (
            <>
              <button
                type="button"
                className="rebuild-panel__toggle"
                onClick={() => setShowLog((v) => !v)}
              >
                {showLog ? '收起日志' : `查看日志（${state.log.length} 行）`}
              </button>
              {showLog && (
                <pre className="rebuild-panel__log">{state.log.join('\n')}</pre>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
