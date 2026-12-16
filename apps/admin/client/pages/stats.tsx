import { useEffect, useState } from 'react'
import { api, errorMessage } from '../api.ts'
import { ErrorBox, Spinner } from '../components.tsx'

/**
 * 站点访问统计（2026-12-14）。
 *
 * 数据来自 pageviews 表，和文章阅读数（views 表）分开：
 *   - 这里看的是「哪一页被打开了多少次」，覆盖首页/标签/分类/留言板等
 *   - 文章阅读数在文章列表和详情里，口径是「文章」
 *
 * 一个访客同一天打开同一页多次：PV 每次都涨，UV 只算 1。
 */

interface PageRow {
  path: string
  views: number
  visitors: number
  last_seen: string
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

interface StatsResponse {
  window: number | 'all'
  totals: Totals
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
  series: Array<{ day: string; views: number; visitors: number }>
}

const WINDOWS: Array<{ value: string; label: string }> = [
  { value: '7', label: '近 7 天' },
  { value: '30', label: '近 30 天' },
  { value: '90', label: '近 90 天' },
  { value: 'all', label: '全部' },
]

const formatter = new Intl.NumberFormat('zh-CN')

/** 页面排行与地区分布每页条数（2026-12-15） */
const PAGE_SIZE = 20

function formatDay(day: string): string {
  // 2026-12-14 → 12-14
  return day.length >= 10 ? day.slice(5) : day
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
  return path
}

/** 极简柱状图：只画 PV，UV 用点标出来，避免引入图表库。 */
function Trend({ series }: { series: StatsResponse['series'] }) {
  if (series.length === 0) return null
  const max = Math.max(1, ...series.map((d) => d.views))

  return (
    <div className="trend">
      <div className="trend__bars">
        {series.map((d) => {
          const h = Math.round((d.views / max) * 100)
          return (
            <div
              key={d.day}
              className="trend__col"
              title={`${d.day}\nPV ${formatter.format(d.views)} · UV ${formatter.format(d.visitors)}`}
            >
              <div className="trend__bar" style={{ height: `${Math.max(d.views > 0 ? 4 : 0, h)}%` }} />
            </div>
          )
        })}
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
  const [data, setData] = useState<StatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [regionPage, setRegionPage] = useState(1)
  const [pagesPage, setPagesPage] = useState(1)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')

    api<StatsResponse>(
      `/api/stats/pages?window=${windowKey}&limit=${PAGE_SIZE}&page=${pagesPage}&regionPage=${regionPage}`,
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
  }, [windowKey, version, regionPage, pagesPage])

  const regionTotalPages = data
    ? Math.max(
        1,
        Math.ceil(
          (data.regionsTotal ?? data.regions?.length ?? 0) / (data.regionsLimit ?? 20),
        ),
      )
    : 1

  const pagesTotalPages = data
    ? Math.max(
        1,
        Math.ceil((data.pagesTotal ?? data.pages.length ?? 0) / (data.pagesLimit ?? PAGE_SIZE)),
      )
    : 1

  // 数据变少（换窗口 / 列表缩短）时把页码收回来，避免停在空页上
  useEffect(() => {
    if (data && regionPage > regionTotalPages) setRegionPage(regionTotalPages)
  }, [data, regionPage, regionTotalPages])

  useEffect(() => {
    if (data && pagesPage > pagesTotalPages) setPagesPage(pagesTotalPages)
  }, [data, pagesPage, pagesTotalPages])

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>站点访问</h1>
          <p className="muted">
            每一页被打开的次数。PV 是总次数，UV 是独立访客（同一人同一天多次只算 1）。
          </p>
        </div>
        <button className="btn btn-ghost" type="button" onClick={() => setVersion((v) => v + 1)}>
          刷新
        </button>
      </div>

      <div className="toolbar">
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
                {data.totals.visitors > 0
                  ? (data.totals.views / data.totals.visitors).toFixed(1)
                  : '—'}
              </dd>
            </div>
          </dl>

          {data.series.length > 0 && (
            <section className="stats-section">
              <h2 className="stats-section__title">趋势</h2>
              <Trend series={data.series} />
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
                      <th>最近访问</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pages.map((row, index) => {
                      // 行号跨页连续
                      const rowNo =
                        ((data.pagesPage ?? pagesPage) - 1) * (data.pagesLimit ?? PAGE_SIZE) +
                        index +
                        1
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
                          <td className="muted" style={{ fontSize: '0.82rem' }}>
                            {row.last_seen ? row.last_seen.slice(0, 16).replace('T', ' ') : '—'}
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
                      // 按 PV 算占比：每个地区 UV 往往都是 1，按 UV 算会
                      // 全变成「20%」，完全看不出流量差距（实测踩到）。
                      const totalPv = data.totals.views || 1
                      const pct = Math.round((row.views / totalPv) * 100)
                      // 行号跨页连续：第 2 页第一条是 21 而不是 1
                      const rowNo =
                        ((data.regionsPage ?? regionPage) - 1) * (data.regionsLimit ?? 20) +
                        index +
                        1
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
