import { Fragment, useEffect, useMemo, useState } from 'react'
import { api, errorMessage } from '../api.ts'
import { ErrorBox, Spinner } from '../components.tsx'

/**
 * 站点访问统计（2026-12-14；2026-12-17 加访客身份 / AI 识别）。
 *
 * 数据来源两张表，服务端 UNION 后给数：
 *   - pageviews：浏览器 JS 信标（人类 + 会跑 JS 的脚本）
 *   - edge_hits：serve.js 边缘命中（不跑 JS 的爬虫/脚本/监控/预览）
 *
 * 访客分类（kind）由 shared 的 UA 分类器给出，页面按分组看：
 *   human / ai（ai_search、ai_user、ai_training）/ bot（crawler、preview、monitoring、script）/ unknown
 *
 * 一个访客同一天打开同一页多次：PV 每次都涨，UV 只算 1。
 */

interface PageRow {
  path: string
  views: number
  visitors: number
  last_seen: string
  human_views?: number
  ai_views?: number
}

interface Totals {
  views: number
  visitors: number
  pages: number
}

interface RegionRow {
  region: string
  country: string | null
  province: string | null
  city: string | null
  views: number
  visitors: number
}

interface KindTotal {
  kind: string
  views: number
  visitors: number
}

interface AgentRow {
  kind: string
  agent: string
  vendor: string | null
  views: number
  visitors: number
  pages: number
  llms_reads: number
  last_seen: string
}

interface VisitorRow {
  visitor_hash: string
  kind: string
  agent: string | null
  vendor: string | null
  pv: number
  pages: number
  last_seen: string
  first_seen: string | null
  country: string | null
  province: string | null
  city: string | null
  client_id: string | null
  browser: string | null
  os: string | null
  device: string | null
}

interface VisitorDetail {
  profile: VisitorRow | null
  totals: { pv: number; pages: number; last_seen: string }
  paths: Array<{ path: string; views: number; last_seen: string }>
}

interface SeriesPoint {
  day: string
  human: number
  ai: number
  bot: number
  unknown: number
  views: number
  visitors: number
}

interface StatsResponse {
  window: number | 'all'
  kind?: string
  totals: Totals
  kindTotals?: KindTotal[]
  agents?: AgentRow[]
  pages: PageRow[]
  /** 页面排行分页（2026-12-15） */
  pagesTotal?: number
  pagesPage?: number
  pagesLimit?: number
  regions?: RegionRow[]
  /** 地区分组总数 / 当前页 / 每页条数（分页用，2026-12-15） */
  regionsTotal?: number
  regionsPage?: number
  regionsLimit?: number
  /** 地区覆盖率：total 全部 PV，located 能查出地区的 PV。 */
  geo?: { total: number; located: number }
  series: SeriesPoint[]
  visitors?: VisitorRow[]
  visitorsTotal?: number
  visitorsPage?: number
  visitorsLimit?: number
}

const WINDOWS: Array<{ value: string; label: string }> = [
  { value: '7', label: '近 7 天' },
  { value: '30', label: '近 30 天' },
  { value: '90', label: '近 90 天' },
  { value: 'all', label: '全部' },
]

const KIND_FILTERS: Array<{ value: string; label: string }> = [
  { value: 'all', label: '全部访客' },
  { value: 'human', label: '人类' },
  { value: 'ai', label: 'AI' },
  { value: 'bot', label: '爬虫/脚本' },
  { value: 'unknown', label: '未识别' },
]

const KIND_LABELS: Record<string, string> = {
  human: '人类',
  ai_search: 'AI 搜索',
  ai_user: 'AI 用户抓取',
  ai_training: 'AI 训练',
  bot_crawler: '爬虫',
  preview: '链接预览',
  monitoring: '监控',
  script: '脚本',
  unknown: '未识别',
}

const formatter = new Intl.NumberFormat('zh-CN')

/** 页面排行与地区分布每页条数（2026-12-15） */
const PAGE_SIZE = 20
const VISITOR_PAGE_SIZE = 15

function formatDay(day: string): string {
  return day.length >= 10 ? day.slice(5) : day
}

function fmtTime(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 16).replace('T', ' ') : '—'
}

function kindGroup(kind: string): 'human' | 'ai' | 'bot' | 'unknown' {
  if (kind === 'human') return 'human'
  if (kind.startsWith('ai_')) return 'ai'
  if (['bot_crawler', 'preview', 'monitoring', 'script'].includes(kind)) return 'bot'
  return 'unknown'
}

function kindBadgeClass(kind: string): string {
  if (kind === 'human') return 'badge badge-green'
  if (kind.startsWith('ai_')) return 'badge badge-blue'
  if (kind === 'unknown') return 'badge badge-amber'
  return 'badge badge-gray'
}

/** 把路径转成可读名字，便于快速扫。 */
function pathLabel(path: string): string {
  if (path === '/') return '首页'
  if (path.startsWith('/tags/') && path !== '/tags') return `标签 · ${path.slice(6)}`
  if (path === '/tags') return '标签页'
  if (path.startsWith('/categories/')) return `分类 · ${path.slice(12)}`
  if (path === '/categories') return '分类页'
  if (path.startsWith('/posts/')) return `文章 · ${path.slice(7)}`
  if (path.startsWith('/page/')) return `首页 第 ${path.slice(6)} 页`
  if (path === '/message-board') return '留言板'
  if (path === '/archives') return '归档'
  if (path === '/about') return '关于'
  if (path === '/friends') return '友链'
  if (path === '/search') return '搜索'
  if (path === '/llms.txt') return 'llms.txt（AI 入口）'
  return path
}

/** 极简柱状图：按访客类型堆叠（人类 / AI / 爬虫 / 未知），不引图表库。 */
function Trend({ series }: { series: SeriesPoint[] }) {
  if (series.length === 0) return null
  const max = Math.max(1, ...series.map((d) => d.views))

  return (
    <div className="trend">
      <div className="trend__bars">
        {series.map((d) => {
          const seg = (v: number) => ({ height: v > 0 ? `${Math.max(2, (v / max) * 100)}%` : '0%' })
          const title = `${d.day}\nPV ${formatter.format(d.views)} · UV ${formatter.format(d.visitors)}\n人类 ${formatter.format(d.human)} · AI ${formatter.format(d.ai)} · 其它 ${formatter.format(d.bot + d.unknown)}`
          return (
            <div key={d.day} className="trend__col" title={title}>
              <div className="trend__stack" style={{ opacity: d.views === 0 ? 0.25 : 1 }}>
                <div className="trend__seg trend__seg--human" style={seg(d.human)} />
                <div className="trend__seg trend__seg--ai" style={seg(d.ai)} />
                <div className="trend__seg trend__seg--bot" style={seg(d.bot)} />
                <div className="trend__seg trend__seg--unknown" style={seg(d.unknown)} />
                {d.views === 0 && (
                  <div className="trend__seg trend__seg--bot" style={{ height: '3px', opacity: 0.35 }} />
                )}
              </div>
            </div>
          )
        })}
      </div>
      <div className="trend__legend">
        <span><i className="trend__dot trend__dot--human" />人类</span>
        <span><i className="trend__dot trend__dot--ai" />AI</span>
        <span><i className="trend__dot trend__dot--bot" />爬虫/脚本</span>
        <span><i className="trend__dot trend__dot--unknown" />未识别</span>
      </div>
      <div className="trend__axis">
        <span>{formatDay(series[0].day)}</span>
        <span>{formatDay(series[series.length - 1].day)}</span>
      </div>
    </div>
  )
}

export function StatsPage() {
  const [windowKey, setWindowKey] = useState('7')
  const [kindFilter, setKindFilter] = useState('all')
  const [data, setData] = useState<StatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [regionPage, setRegionPage] = useState(1)
  const [pagesPage, setPagesPage] = useState(1)
  const [visitorPage, setVisitorPage] = useState(1)
  const [activeVisitor, setActiveVisitor] = useState<string | null>(null)
  const [visitorDetail, setVisitorDetail] = useState<VisitorDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')

    api<StatsResponse>(
      `/api/stats/pages?window=${windowKey}&kind=${kindFilter}&limit=${PAGE_SIZE}&page=${pagesPage}&regionPage=${regionPage}&visitorPage=${visitorPage}&visitorLimit=${VISITOR_PAGE_SIZE}`,
    )
      .then((result) => {
        if (alive) setData(result)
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
  }, [windowKey, kindFilter, version, regionPage, pagesPage, visitorPage])

  // 点开某个访客 → 拉他的路径明细
  useEffect(() => {
    if (!activeVisitor) {
      setVisitorDetail(null)
      return
    }
    let alive = true
    setDetailLoading(true)
    api<VisitorDetail>(`/api/stats/visitors/${activeVisitor}?window=${windowKey}`)
      .then((d) => {
        if (alive) setVisitorDetail(d)
      })
      .catch(() => {
        if (alive) setVisitorDetail(null)
      })
      .finally(() => {
        if (alive) setDetailLoading(false)
      })
    return () => {
      alive = false
    }
  }, [activeVisitor, windowKey])

  const regionTotalPages = data
    ? Math.max(1, Math.ceil((data.regionsTotal ?? data.regions?.length ?? 0) / (data.regionsLimit ?? 20)))
    : 1

  const pagesTotalPages = data
    ? Math.max(1, Math.ceil((data.pagesTotal ?? data.pages.length ?? 0) / (data.pagesLimit ?? PAGE_SIZE)))
    : 1

  const visitorTotalPages = data
    ? Math.max(
        1,
        Math.ceil((data.visitorsTotal ?? data.visitors?.length ?? 0) / (data.visitorsLimit ?? VISITOR_PAGE_SIZE)),
      )
    : 1

  // 数据变少（换窗口 / 列表缩短）时把页码收回来，避免停在空页上
  useEffect(() => {
    if (data && regionPage > regionTotalPages) setRegionPage(regionTotalPages)
  }, [data, regionPage, regionTotalPages])

  useEffect(() => {
    if (data && pagesPage > pagesTotalPages) setPagesPage(pagesTotalPages)
  }, [data, pagesPage, pagesTotalPages])

  useEffect(() => {
    if (data && visitorPage > visitorTotalPages) setVisitorPage(visitorTotalPages)
  }, [data, visitorPage, visitorTotalPages])

  // 构成分组（KPI 用）：PV / UV 按人类 / AI / 爬虫脚本 / 未识别汇总
  const grouped = useMemo(() => {
    const base = {
      human: { views: 0, visitors: 0 },
      ai: { views: 0, visitors: 0 },
      bot: { views: 0, visitors: 0 },
      unknown: { views: 0, visitors: 0 },
    }
    for (const t of data?.kindTotals ?? []) {
      const g = kindGroup(t.kind)
      base[g].views += t.views
      base[g].visitors += t.visitors
    }
    return base
  }, [data])

  const aiShare =
    data && data.totals.views > 0 ? Math.round((grouped.ai.views / data.totals.views) * 100) : 0

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>站点访问</h1>
          <p className="muted">
            每一页被打开的次数，并按访客类型（人类 / AI / 爬虫）区分。PV 是总次数，UV 是独立访客。
          </p>
        </div>
        <button className="btn btn-ghost" type="button" onClick={() => setVersion((v) => v + 1)}>
          刷新
        </button>
      </div>

      <div className="toolbar" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
        <div className="segmented" role="tablist" aria-label="统计窗口">
          {WINDOWS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={windowKey === item.value}
              className={windowKey === item.value ? 'segment is-active' : 'segment'}
              onClick={() => {
                setWindowKey(item.value)
                setRegionPage(1)
                setPagesPage(1)
                setVisitorPage(1)
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="segmented" role="tablist" aria-label="访客类型">
          {KIND_FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={kindFilter === item.value}
              className={kindFilter === item.value ? 'segment is-active' : 'segment'}
              onClick={() => {
                setKindFilter(item.value)
                setRegionPage(1)
                setPagesPage(1)
                setVisitorPage(1)
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error ? <ErrorBox message={error} /> : null}

      {loading && !data ? (
        <Spinner />
      ) : data ? (
        <>
          <dl className="stat-row">
            <div>
              <dt>总浏览（PV）</dt>
              <dd>{formatter.format(data.totals.views)}</dd>
            </div>
            <div>
              <dt>独立访客（UV）</dt>
              <dd>{formatter.format(data.totals.visitors)}</dd>
            </div>
            <div>
              <dt>有记录的页面</dt>
              <dd>{formatter.format(data.totals.pages)}</dd>
            </div>
            <div>
              <dt>人均浏览</dt>
              <dd>
                {data.totals.visitors > 0 ? (data.totals.views / data.totals.visitors).toFixed(1) : '—'}
              </dd>
            </div>
          </dl>

          <dl className="stat-row" style={{ marginTop: '-0.4rem' }}>
            <div>
              <dt>人类 PV / UV</dt>
              <dd>
                {formatter.format(grouped.human.views)}
                <span className="muted" style={{ fontSize: '0.85rem', fontWeight: 400 }}>
                  {' '}
                  / {formatter.format(grouped.human.visitors)}
                </span>
              </dd>
            </div>
            <div>
              <dt>AI PV / UV（占比 {aiShare}%）</dt>
              <dd>
                {formatter.format(grouped.ai.views)}
                <span className="muted" style={{ fontSize: '0.85rem', fontWeight: 400 }}>
                  {' '}
                  / {formatter.format(grouped.ai.visitors)}
                </span>
              </dd>
            </div>
            <div>
              <dt>爬虫 / 脚本 PV</dt>
              <dd>{formatter.format(grouped.bot.views)}</dd>
            </div>
            <div>
              <dt>未识别 PV</dt>
              <dd>{formatter.format(grouped.unknown.views)}</dd>
            </div>
          </dl>

          {data.series.length > 0 && (
            <section className="stats-section">
              <h2 className="stats-section__title">趋势</h2>
              <Trend series={data.series} />
            </section>
          )}

          {/* 访客构成明细（按 kind） */}
          {(data.kindTotals?.length ?? 0) > 0 && (
            <section className="stats-section">
              <h2 className="stats-section__title">访客构成</h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>类型</th>
                      <th className="numeric-cell">PV</th>
                      <th className="numeric-cell">UV</th>
                      <th className="numeric-cell">PV 占比</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.kindTotals!.map((row) => {
                      const pct =
                        data.totals.views > 0 ? Math.round((row.views / data.totals.views) * 100) : 0
                      return (
                        <tr key={row.kind}>
                          <td>
                            <span className={kindBadgeClass(row.kind)}>
                              {KIND_LABELS[row.kind] ?? row.kind}
                            </span>
                          </td>
                          <td className="numeric-cell">{formatter.format(row.views)}</td>
                          <td className="numeric-cell">{formatter.format(row.visitors)}</td>
                          <td className="numeric-cell">
                            <div className="pct-bar">
                              <span className="pct-bar__fill" style={{ width: `${Math.min(100, pct)}%` }} />
                              <span className="pct-bar__label">{pct}%</span>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* AI / 爬虫抓取面板（核心） */}
          {(data.agents?.length ?? 0) > 0 && (
            <section className="stats-section">
              <h2 className="stats-section__title">
                AI 抓取与爬虫
                <span className="stats-section__note">非人类流量按 agent 汇总</span>
              </h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Agent</th>
                      <th>类型</th>
                      <th>厂商</th>
                      <th className="numeric-cell">请求</th>
                      <th className="numeric-cell">UV</th>
                      <th className="numeric-cell">页面数</th>
                      <th className="numeric-cell" title="读取 /llms.txt 的次数（AI 入口被发现的信号）">
                        llms.txt
                      </th>
                      <th>最近</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.agents!.map((row) => (
                      <tr key={`${row.kind}:${row.agent}:${row.vendor ?? ''}`}>
                        <td>
                          <span className="cell-strong">{row.agent}</span>
                        </td>
                        <td>
                          <span className={kindBadgeClass(row.kind)}>
                            {KIND_LABELS[row.kind] ?? row.kind}
                          </span>
                        </td>
                        <td className="muted">{row.vendor ?? '—'}</td>
                        <td className="numeric-cell">{formatter.format(row.views)}</td>
                        <td className="numeric-cell">{formatter.format(row.visitors)}</td>
                        <td className="numeric-cell">{formatter.format(row.pages)}</td>
                        <td className="numeric-cell">{row.llms_reads ? formatter.format(row.llms_reads) : '—'}</td>
                        <td className="muted" style={{ fontSize: '0.82rem' }}>
                          {fmtTime(row.last_seen)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="stats-section">
            <h2 className="stats-section__title">
              页面排行
              {data.pagesTotal ? (
                <span className="stats-section__note">
                  共 {formatter.format(data.pagesTotal)} 个页面
                </span>
              ) : null}
            </h2>
            {data.pages.length === 0 ? (
              <div className="empty-state">
                <strong>还没有访问记录</strong>
                <p>这一时间段内没有页面被访问过。</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '3rem' }}>#</th>
                      <th>页面</th>
                      <th className="numeric-cell">PV</th>
                      <th className="numeric-cell">UV</th>
                      <th>构成</th>
                      <th>最近访问</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pages.map((row, index) => {
                      const rowNo =
                        ((data.pagesPage ?? pagesPage) - 1) * (data.pagesLimit ?? PAGE_SIZE) + index + 1
                      const human = row.human_views ?? 0
                      const ai = row.ai_views ?? 0
                      const others = Math.max(0, row.views - human - ai)
                      return (
                        <tr key={row.path}>
                          <td className="muted">{rowNo}</td>
                          <td>
                            <span className="cell-strong">{pathLabel(row.path)}</span>
                            <div className="muted" style={{ fontSize: '0.78rem' }}>
                              {row.path}
                            </div>
                          </td>
                          <td className="numeric-cell">{formatter.format(row.views)}</td>
                          <td className="numeric-cell">{formatter.format(row.visitors)}</td>
                          <td>
                            <div className="mix-bar" title={`人类 ${human} · AI ${ai} · 其它 ${others}`}>
                              {row.views > 0 && (
                                <>
                                  {human > 0 && (
                                    <span
                                      className="mix-bar__seg mix-bar__seg--human"
                                      style={{ width: `${(human / row.views) * 100}%` }}
                                    />
                                  )}
                                  {ai > 0 && (
                                    <span
                                      className="mix-bar__seg mix-bar__seg--ai"
                                      style={{ width: `${(ai / row.views) * 100}%` }}
                                    />
                                  )}
                                  {others > 0 && (
                                    <span
                                      className="mix-bar__seg mix-bar__seg--bot"
                                      style={{ width: `${(others / row.views) * 100}%` }}
                                    />
                                  )}
                                </>
                              )}
                            </div>
                            <span className="muted" style={{ fontSize: '0.72rem' }}>
                              人 {formatter.format(human)} · AI {formatter.format(ai)}
                            </span>
                          </td>
                          <td className="muted" style={{ fontSize: '0.82rem' }}>
                            {fmtTime(row.last_seen)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {pagesTotalPages > 1 && (
              <nav className="pagination" aria-label="页面排行分页">
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={pagesPage <= 1}
                  onClick={() => setPagesPage((value) => Math.max(1, value - 1))}
                >
                  ← 上一页
                </button>
                <span className="muted">
                  第 {pagesPage} / {pagesTotalPages} 页
                </span>
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={pagesPage >= pagesTotalPages}
                  onClick={() => setPagesPage((value) => value + 1)}
                >
                  下一页 →
                </button>
              </nav>
            )}
          </section>

          {/* 访客档案 */}
          {(data.visitorsTotal ?? data.visitors?.length ?? 0) > 0 && (
            <section className="stats-section">
              <h2 className="stats-section__title">
                访客档案
                {data.visitorsTotal ? (
                  <span className="stats-section__note">
                    共 {formatter.format(data.visitorsTotal)} 个访客身份
                  </span>
                ) : null}
              </h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>类型</th>
                      <th>Agent / 标识</th>
                      <th>地区</th>
                      <th className="numeric-cell">PV</th>
                      <th className="numeric-cell">页面</th>
                      <th>设备</th>
                      <th>最近</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {(data.visitors ?? []).map((row) => {
                      const open = activeVisitor === row.visitor_hash
                      return (
                        <Fragment key={`${row.visitor_hash}:${row.kind}`}>
                          <tr>
                            <td>
                              <span className={kindBadgeClass(row.kind)}>
                                {KIND_LABELS[row.kind] ?? row.kind}
                              </span>
                            </td>
                            <td>
                              <span className="cell-strong">
                                {row.agent ??
                                  row.vendor ??
                                  (row.kind === 'human' ? '（人类访客）' : '（未识别）')}
                              </span>
                              <div className="muted" style={{ fontSize: '0.72rem', fontFamily: 'var(--font-mono, monospace)' }}>
                                {row.visitor_hash.slice(0, 12)}
                                {row.client_id ? ' · cid' : ''}
                              </div>
                            </td>
                            <td>
                              {row.province || row.country || '未知'}
                              {row.city && row.city !== row.province ? (
                                <span className="muted"> · {row.city}</span>
                              ) : null}
                            </td>
                            <td className="numeric-cell">{formatter.format(row.pv)}</td>
                            <td className="numeric-cell">{formatter.format(row.pages)}</td>
                            <td className="muted" style={{ fontSize: '0.8rem' }}>
                              {row.browser ? [row.browser, row.os, row.device].filter(Boolean).join(' / ') : '—'}
                            </td>
                            <td className="muted" style={{ fontSize: '0.82rem' }}>
                              {fmtTime(row.last_seen)}
                            </td>
                            <td>
                              <button
                                className="btn btn-ghost"
                                type="button"
                                onClick={() => setActiveVisitor(open ? null : row.visitor_hash)}
                              >
                                {open ? '收起' : '详情'}
                              </button>
                            </td>
                          </tr>
                          {open && (
                            <tr key={`${row.visitor_hash}:${row.kind}:detail`}>
                              <td colSpan={8} style={{ background: 'var(--bg-subtle)' }}>
                                {detailLoading ? (
                                  <Spinner />
                                ) : visitorDetail ? (
                                  <div>
                                    <div className="muted" style={{ fontSize: '0.8rem', marginBottom: '0.4rem' }}>
                                      首次 {fmtTime(visitorDetail.profile?.first_seen)} · 最近{' '}
                                      {fmtTime(visitorDetail.totals.last_seen)} · 窗口内 PV{' '}
                                      {formatter.format(visitorDetail.totals.pv)} · 页面{' '}
                                      {formatter.format(visitorDetail.totals.pages)}
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem 0.8rem' }}>
                                      {visitorDetail.paths.map((p) => (
                                        <span key={p.path} style={{ fontSize: '0.78rem' }}>
                                          <span className="muted" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
                                            {p.path}
                                          </span>{' '}
                                          × {p.views}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="muted">没有明细</span>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {visitorTotalPages > 1 && (
                <nav className="pagination" aria-label="访客档案分页">
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={visitorPage <= 1}
                    onClick={() => setVisitorPage((value) => Math.max(1, value - 1))}
                  >
                    ← 上一页
                  </button>
                  <span className="muted">
                    第 {visitorPage} / {visitorTotalPages} 页
                  </span>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={visitorPage >= visitorTotalPages}
                    onClick={() => setVisitorPage((value) => value + 1)}
                  >
                    下一页 →
                  </button>
                </nav>
              )}
            </section>
          )}

          {(data.regionsTotal ?? data.regions?.length ?? 0) > 0 && (
            <section className="stats-section">
              <h2 className="stats-section__title">
                地区分布
                {data.regionsTotal ? (
                  <span className="stats-section__note">
                    共 {formatter.format(data.regionsTotal)} 个地区
                  </span>
                ) : null}
                {data.geo && data.geo.total > 0 && (
                  <span className="stats-section__note">
                    覆盖率 {Math.round((data.geo.located / data.geo.total) * 100)}%
                  </span>
                )}
              </h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '3rem' }}>#</th>
                      <th>地区</th>
                      <th className="numeric-cell">PV</th>
                      <th className="numeric-cell">UV</th>
                      <th className="numeric-cell" title="该地区 PV 占全站 PV 的比例">
                        PV 占比
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.regions ?? []).map((row, index) => {
                      const totalPv = data.totals.views || 1
                      const pct = Math.round((row.views / totalPv) * 100)
                      const rowNo =
                        ((data.regionsPage ?? regionPage) - 1) * (data.regionsLimit ?? 20) + index + 1
                      return (
                        <tr key={row.region}>
                          <td className="muted">{rowNo}</td>
                          <td>
                            <span className="cell-strong">{row.region}</span>
                            {row.city &&
                              row.city !== row.province &&
                              !row.province?.includes(row.city) && (
                                <span className="muted" style={{ marginLeft: '0.4rem', fontSize: '0.82rem' }}>
                                  {row.city}
                                </span>
                              )}
                          </td>
                          <td className="numeric-cell">{formatter.format(row.views)}</td>
                          <td className="numeric-cell">{formatter.format(row.visitors)}</td>
                          <td className="numeric-cell">
                            <div className="pct-bar">
                              <span className="pct-bar__fill" style={{ width: `${Math.min(100, pct)}%` }} />
                              <span className="pct-bar__label">{pct}%</span>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {regionTotalPages > 1 && (
                <nav className="pagination" aria-label="地区分页">
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={regionPage <= 1}
                    onClick={() => setRegionPage((value) => Math.max(1, value - 1))}
                  >
                    ← 上一页
                  </button>
                  <span className="muted">
                    第 {regionPage} / {regionTotalPages} 页
                  </span>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={regionPage >= regionTotalPages}
                    onClick={() => setRegionPage((value) => value + 1)}
                  >
                    下一页 →
                  </button>
                </nav>
              )}
              {data.geo && data.geo.located < data.geo.total && (
                <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.5rem' }}>
                  有 {formatter.format(data.geo.total - data.geo.located)} 次访问查不到地区
                  （内网地址、未覆盖的 IP 段）。这些访问照常计入上方 PV/UV。
                </p>
              )}
            </section>
          )}
        </>
      ) : null}
    </div>
  )
}
