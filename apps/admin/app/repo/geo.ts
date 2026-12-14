import { createRequire } from 'node:module'

const req = createRequire(import.meta.url)

/**
 * IP → 地区（2026-12-14）。
 *
 * 用 ip2region 的离线 xdb 库：
 *   - 自带数据文件（随 npm 包发布，约 49MB），不联网、不调第三方 API
 *   - 无运行时依赖，查询是内存二分查找，微秒级
 *   - 只到省级 / 市级，不含街道 —— 对统计足够，也避免过度收集
 *
 * 单例 + 懒加载：xdb 只在第一次查询时打开，避免影响启动速度。
 * 查询失败一律返回 null，统计不能因为查不到地区就报错。
 */

/** 归属地，字段都可以缺失（内网 IP、库里的保留段都查不到）。 */
export interface GeoInfo {
  /** 国家名，如「中国」「United States」。 */
  country: string | null
  /** 国家代码，如 CN / US。 */
  country_code: string | null
  /** 省 / 州。 */
  province: string | null
  /** 市。 */
  city: string | null
  /** 运营商（可选，仅国内段较准）。 */
  isp: string | null
}

/** 用于展示的短标签：「浙江 杭州」/「United States」。 */
export function geoLabel(geo: GeoInfo | null): string {
  if (!geo) return ''
  const parts = [geo.province, geo.city].filter((v): v is string => Boolean(v))
  // 省市同名（北京市/北京市）只留一个
  const uniq = parts.filter((v, i) => parts.indexOf(v) === i)
  if (uniq.length > 0) return uniq.join(' ')
  return geo.country ?? ''
}

type Lookup = (ip: string) => {
  country?: { name?: string; code?: string }
  subdivisions?: Array<{ name?: string }>
  city?: { name?: string }
  isp?: string
} | null

let lookupFn: Lookup | null = null
let closed = false

function getLookup(): Lookup | null {
  if (lookupFn) return lookupFn
  if (closed) return null
  try {
    // 项目是 ESM（remix/node-tsx 启动），没有 require。
    // 用 createRequire 拿到 CJS 加载器 —— 顶层 import 会把 49MB 数据
    // 在模块图里静态拉进来，拖慢启动。
    const mod = req('ip2region/node') as {
      IP2Region: new () => { lookup: Lookup; close: () => void }
    }
    const instance = new mod.IP2Region()
    lookupFn = (ip: string) => instance.lookup(ip)
    return lookupFn
  } catch {
    // 包没装 / 数据文件缺失：停用，不影响统计主流程
    closed = true
    return null
  }
}

/**
 * 查 IP 归属地。
 *
 * 内网地址直接返回 null（查了也是空，省一次查找）：
 *   10/8、172.16/12、192.168/16、127/8、::1
 */
export function lookupGeo(ip: string | null | undefined): GeoInfo | null {
  if (!ip) return null
  const addr = ip.trim().replace(/^::ffff:/, '')
  if (addr === '' || addr === '127.0.0.1' || addr === '::1') return null
  if (isPrivate(addr)) return null

  const lookup = getLookup()
  if (!lookup) return null

  try {
    const r = lookup(addr)
    if (!r) return null
    const province = r.subdivisions?.[0]?.name ?? null
    const city = r.city?.name ?? null
    const country = r.country?.name ?? null
    if (!country && !province && !city) return null
    return {
      country,
      country_code: r.country?.code ?? null,
      province,
      city,
      isp: r.isp ?? null,
    }
  } catch {
    return null
  }
}

/** RFC1918 + 回环 + 链路本地。 */
function isPrivate(ip: string): boolean {
  if (ip.includes(':')) {
    // IPv6 回环 / 链路本地 / ULA
    return (
      ip === '::1' ||
      ip.startsWith('fe80:') ||
      ip.startsWith('fc') ||
      ip.startsWith('fd')
    )
  }
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false
  }
  const [a, b] = parts
  if (a === 10) return true
  if (a === 127) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
  return false
}

/** 测试 / 诊断用：数据文件是否可用。 */
export function geoAvailable(): boolean {
  return getLookup() !== null
}

/** 数据文件路径（诊断用）。 */
export function geoDbPath(): string {
  try {
    return req.resolve('ip2region/node')
  } catch {
    return ''
  }
}
