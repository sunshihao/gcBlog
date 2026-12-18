/**
 * 访客 UA 分类器（2026-12-17）。
 *
 * 目标：把每个访问者归到 9 类之一（human / 三类 AI / 通用爬虫 / 预览 / 监控 / 脚本 / 未知），
 * 并尽量给出 agent 名与厂商。纯字符串规则，零依赖，浏览器/Node 都能跑。
 *
 * 规则顺序很重要：先精确的 AI/爬虫/脚本规则，最后才回落到「像浏览器的 → human」。
 * 没匹配上任何 ruling 的 UA 不硬判 human，只给 unknown（置信度低）。
 */

export type VisitorKind =
  | 'human'
  | 'ai_search'
  | 'ai_user'
  | 'ai_training'
  | 'bot_crawler'
  | 'preview'
  | 'monitoring'
  | 'script'
  | 'unknown'

/** 展示分组：AI 三类合成一组、爬虫类合成一组，供管理端 KPI / 筛选使用。 */
export type VisitorGroup = 'human' | 'ai' | 'bot' | 'unknown'

export interface VisitorClass {
  kind: VisitorKind
  /** 具体的 agent / 产品名，如 GPTBot、ClaudeBot、ChatGPT-User、HeadlessChrome。 */
  agent: string | null
  /** 背后的公司/组织，如 OpenAI、Anthropic、Google。 */
  vendor: string | null
  /** 0-100，越高越确定。 */
  confidence: number
  /** 命中的依据：ua:gptbot / ua:curl / js:webdriver / header:x / fallback */
  evidence: string
}

interface Rule {
  re: RegExp
  kind: VisitorKind
  agent: string
  vendor: string | null
  /** 置信度，默认 90。 */
  confidence?: number
}

/**
 * 顺序敏感：越具体、越「AI」的规则放越前。
 * 正则不区分大小写，所以在 UA 原文上做 /i 匹配。
 */
const RULES: Rule[] = [
  // ---------------- AI 搜索 / 引用抓取 ----------------
  { re: /\bOAI-SearchBot\b/i, kind: 'ai_search', agent: 'OAI-SearchBot', vendor: 'OpenAI', confidence: 95 },
  { re: /\bChatGPT-User\b/i, kind: 'ai_user', agent: 'ChatGPT-User', vendor: 'OpenAI', confidence: 95 },
  { re: /\bChatGPT-Atlas\b/i, kind: 'ai_user', agent: 'ChatGPT Atlas', vendor: 'OpenAI', confidence: 85 },
  { re: /\bClaude-SearchBot\b/i, kind: 'ai_search', agent: 'Claude-SearchBot', vendor: 'Anthropic', confidence: 95 },
  { re: /\bClaude-User\b/i, kind: 'ai_user', agent: 'Claude-User', vendor: 'Anthropic', confidence: 95 },
  { re: /\bPerplexityBot\b/i, kind: 'ai_search', agent: 'PerplexityBot', vendor: 'Perplexity', confidence: 95 },
  { re: /\bPerplexity-User\b/i, kind: 'ai_user', agent: 'Perplexity-User', vendor: 'Perplexity', confidence: 95 },
  { re: /\bYouBot\b/i, kind: 'ai_search', agent: 'YouBot', vendor: 'You.com', confidence: 85 },
  { re: /\bDuckAssistBot\b/i, kind: 'ai_search', agent: 'DuckAssistBot', vendor: 'DuckDuckGo', confidence: 90 },
  { re: /\bMistralAI-User\b/i, kind: 'ai_user', agent: 'MistralAI-User', vendor: 'Mistral AI', confidence: 90 },
  { re: /\bChatGPT\b/i, kind: 'ai_user', agent: 'ChatGPT', vendor: 'OpenAI', confidence: 70 },

  // ---------------- AI 训练 / 数据采集 ----------------
  { re: /\bGPTBot\b/i, kind: 'ai_training', agent: 'GPTBot', vendor: 'OpenAI', confidence: 98 },
  { re: /\bClaudeBot\b/i, kind: 'ai_training', agent: 'ClaudeBot', vendor: 'Anthropic', confidence: 98 },
  { re: /\banthropic-ai\b/i, kind: 'ai_training', agent: 'anthropic-ai', vendor: 'Anthropic', confidence: 95 },
  { re: /\bCCBot\b/i, kind: 'ai_training', agent: 'CCBot', vendor: 'Common Crawl', confidence: 95 },
  { re: /\bApplebot-Extended\b/i, kind: 'ai_training', agent: 'Applebot-Extended', vendor: 'Apple', confidence: 95 },
  { re: /\bBytespider\b/i, kind: 'ai_training', agent: 'Bytespider', vendor: 'ByteDance', confidence: 90 },
  { re: /\bMeta-ExternalAgent\b/i, kind: 'ai_training', agent: 'Meta-ExternalAgent', vendor: 'Meta', confidence: 95 },
  { re: /\bMeta-ExternalFetcher\b/i, kind: 'ai_user', agent: 'Meta-ExternalFetcher', vendor: 'Meta', confidence: 90 },
  { re: /\bcohere-ai\b/i, kind: 'ai_training', agent: 'cohere-ai', vendor: 'Cohere', confidence: 95 },
  { re: /\bAI2Bot\b/i, kind: 'ai_training', agent: 'AI2Bot', vendor: 'Allen Institute for AI', confidence: 90 },
  { re: /\bDiffbot\b/i, kind: 'ai_training', agent: 'Diffbot', vendor: 'Diffbot', confidence: 90 },
  { re: /\bOmgili[iI]?bot\b/i, kind: 'ai_training', agent: 'Omgilibot', vendor: 'Webz.io', confidence: 85 },
  { re: /\bImagesiftBot\b/i, kind: 'ai_training', agent: 'ImagesiftBot', vendor: 'Imagesift', confidence: 85 },
  { re: /\bWebz\.io\b/i, kind: 'ai_training', agent: 'Webz.io', vendor: 'Webz.io', confidence: 80 },
  { re: /\bPanguBot\b/i, kind: 'ai_training', agent: 'PanguBot', vendor: 'Huawei', confidence: 80 },
  { re: /\bAmazonbot\b/i, kind: 'bot_crawler', agent: 'Amazonbot', vendor: 'Amazon', confidence: 90 },

  // ---------------- 无头浏览器 / 脚本 ----------------
  { re: /\bHeadlessChrome\b/i, kind: 'script', agent: 'HeadlessChrome', vendor: null, confidence: 90 },
  { re: /\bPlaywright\b/i, kind: 'script', agent: 'Playwright', vendor: 'Microsoft', confidence: 90 },
  { re: /\bPuppeteer\b/i, kind: 'script', agent: 'Puppeteer', vendor: 'Google', confidence: 90 },
  { re: /\bPhantomJS\b/i, kind: 'script', agent: 'PhantomJS', vendor: null, confidence: 90 },
  { re: /\bSelenium\b|\bWebDriver\b/i, kind: 'script', agent: 'WebDriver', vendor: null, confidence: 85 },
  { re: /\bcurl\//i, kind: 'script', agent: 'curl', vendor: null, confidence: 95 },
  { re: /\bWget\//i, kind: 'script', agent: 'Wget', vendor: null, confidence: 95 },
  { re: /\bpython-requests\b|\bpython-urllib\b|\bhttpx\b|\baiohttp\b/i, kind: 'script', agent: 'python-requests', vendor: null, confidence: 90 },
  { re: /\bGo-http-client\b/i, kind: 'script', agent: 'Go-http-client', vendor: null, confidence: 90 },
  { re: /\bokhttp\b/i, kind: 'script', agent: 'okhttp', vendor: null, confidence: 85 },
  { re: /\bJava\/\d/i, kind: 'script', agent: 'Java', vendor: null, confidence: 80 },
  { re: /\bnode-fetch\b|\baxios\b|\bundici\b|\bnode\b/i, kind: 'script', agent: 'Node.js', vendor: null, confidence: 70 },
  { re: /\bScrapy\b/i, kind: 'script', agent: 'Scrapy', vendor: null, confidence: 90 },
  { re: /\bPowerShell\b/i, kind: 'script', agent: 'PowerShell', vendor: 'Microsoft', confidence: 80 },
  { re: /\blibwww-perl\b/i, kind: 'script', agent: 'libwww-perl', vendor: null, confidence: 90 },
  { re: /\bApache-HttpClient\b/i, kind: 'script', agent: 'Apache HttpClient', vendor: null, confidence: 80 },

  // ---------------- 监控 / 可用性检测 ----------------
  { re: /\bUptimeRobot\b/i, kind: 'monitoring', agent: 'UptimeRobot', vendor: 'UptimeRobot', confidence: 95 },
  { re: /\bPingdom\b/i, kind: 'monitoring', agent: 'Pingdom', vendor: 'SolarWinds', confidence: 95 },
  { re: /\bStatusCake\b/i, kind: 'monitoring', agent: 'StatusCake', vendor: 'StatusCake', confidence: 95 },
  { re: /\bBetter\s?Stack\b|\bBetter Uptime\b/i, kind: 'monitoring', agent: 'Better Stack', vendor: 'Better Stack', confidence: 90 },
  { re: /\bHetrixTools\b/i, kind: 'monitoring', agent: 'HetrixTools', vendor: 'HetrixTools', confidence: 90 },
  { re: /\bSite24x7\b/i, kind: 'monitoring', agent: 'Site24x7', vendor: 'Zoho', confidence: 90 },
  { re: /\bUptime-Kuma\b|\bUptime Kuma\b/i, kind: 'monitoring', agent: 'Uptime Kuma', vendor: null, confidence: 85 },

  // ---------------- 社交预览 / 链接展开 ----------------
  { re: /\bTwitterbot\b/i, kind: 'preview', agent: 'Twitterbot', vendor: 'X', confidence: 95 },
  { re: /\bfacebookexternalhit\b|\bFacebot\b/i, kind: 'preview', agent: 'facebookexternalhit', vendor: 'Meta', confidence: 95 },
  { re: /\bLinkedInBot\b/i, kind: 'preview', agent: 'LinkedInBot', vendor: 'LinkedIn', confidence: 95 },
  { re: /\bSlackbot\b|\bSlack-ImgProxy\b/i, kind: 'preview', agent: 'Slackbot', vendor: 'Slack', confidence: 95 },
  { re: /\bTelegramBot\b/i, kind: 'preview', agent: 'TelegramBot', vendor: 'Telegram', confidence: 95 },
  { re: /\bDiscordbot\b/i, kind: 'preview', agent: 'Discordbot', vendor: 'Discord', confidence: 95 },
  { re: /\bWhatsApp\b/i, kind: 'preview', agent: 'WhatsApp', vendor: 'Meta', confidence: 90 },
  { re: /\bPinterestbot\b|\bPinterest\b/i, kind: 'preview', agent: 'Pinterest', vendor: 'Pinterest', confidence: 85 },
  { re: /\bSkypeUriPreview\b/i, kind: 'preview', agent: 'SkypeUriPreview', vendor: 'Microsoft', confidence: 90 },
  { re: /\bredditbot\b/i, kind: 'preview', agent: 'redditbot', vendor: 'Reddit', confidence: 90 },

  // ---------------- 搜索引擎 / SEO 工具 ----------------
  { re: /\bGooglebot\b|\bGoogle-InspectionTool\b|\bAdsBot-Google\b|\bMediapartners-Google\b/i, kind: 'bot_crawler', agent: 'Googlebot', vendor: 'Google', confidence: 95 },
  { re: /\bGoogleOther\b/i, kind: 'bot_crawler', agent: 'GoogleOther', vendor: 'Google', confidence: 85 },
  { re: /\bbingbot\b|\bBingPreview\b|\bmsnbot\b/i, kind: 'bot_crawler', agent: 'Bingbot', vendor: 'Microsoft', confidence: 95 },
  { re: /\bBaiduspider\b|\bBaiduSpider\b/i, kind: 'bot_crawler', agent: 'Baiduspider', vendor: 'Baidu', confidence: 95 },
  { re: /\bYandexBot\b|\bYandexImages\b/i, kind: 'bot_crawler', agent: 'YandexBot', vendor: 'Yandex', confidence: 95 },
  { re: /\bDuckDuckBot\b/i, kind: 'bot_crawler', agent: 'DuckDuckBot', vendor: 'DuckDuckGo', confidence: 95 },
  { re: /\bSogou\b/i, kind: 'bot_crawler', agent: 'Sogou Spider', vendor: 'Sogou', confidence: 90 },
  { re: /\b360Spider\b|\bHaosouSpider\b/i, kind: 'bot_crawler', agent: '360Spider', vendor: '360', confidence: 90 },
  { re: /\bPetalBot\b/i, kind: 'bot_crawler', agent: 'PetalBot', vendor: 'Huawei', confidence: 90 },
  { re: /\bApplebot\b/i, kind: 'bot_crawler', agent: 'Applebot', vendor: 'Apple', confidence: 85 },
  { re: /\bSemrushBot\b/i, kind: 'bot_crawler', agent: 'SemrushBot', vendor: 'Semrush', confidence: 95 },
  { re: /\bAhrefsBot\b/i, kind: 'bot_crawler', agent: 'AhrefsBot', vendor: 'Ahrefs', confidence: 95 },
  { re: /\bMJ12bot\b/i, kind: 'bot_crawler', agent: 'MJ12bot', vendor: 'Majestic', confidence: 95 },
  { re: /\bDotBot\b/i, kind: 'bot_crawler', agent: 'DotBot', vendor: 'Moz', confidence: 90 },
  { re: /\bBLEXBot\b/i, kind: 'bot_crawler', agent: 'BLEXBot', vendor: 'WebMeUp', confidence: 90 },
  { re: /\bDataForSeoBot\b/i, kind: 'bot_crawler', agent: 'DataForSeoBot', vendor: 'DataForSEO', confidence: 90 },
  { re: /\bScreaming Frog\b/i, kind: 'bot_crawler', agent: 'Screaming Frog', vendor: 'Screaming Frog', confidence: 90 },
  { re: /\bYisouSpider\b/i, kind: 'bot_crawler', agent: 'YisouSpider', vendor: 'UC', confidence: 85 },

  // ---------------- 阅读器 / 订阅客户端（自动抓取，非人类点击） ----------------
  { re: /\bFeedly\b/i, kind: 'bot_crawler', agent: 'Feedly', vendor: 'Feedly', confidence: 80 },
  { re: /\bInoreader\b/i, kind: 'bot_crawler', agent: 'Inoreader', vendor: 'Innologica', confidence: 80 },
  { re: /\bNewsBlur\b/i, kind: 'bot_crawler', agent: 'NewsBlur', vendor: 'NewsBlur', confidence: 80 },
  { re: /\bMiniflux\b|\bFreshRSS\b|\bTiny ?Tiny ?RSS\b|\bNetNewsWire\b|\bReeder\b/i, kind: 'bot_crawler', agent: 'RSS Reader', vendor: null, confidence: 70 },

  // ---------------- 其它常见通用爬虫 ----------------
  { re: /\bAhrefsSiteAudit\b/i, kind: 'bot_crawler', agent: 'AhrefsSiteAudit', vendor: 'Ahrefs', confidence: 90 },
  { re: /\bAhrefs\b/i, kind: 'bot_crawler', agent: 'Ahrefs', vendor: 'Ahrefs', confidence: 80 },
  { re: /\bcrawler\b|\bspider\b|\bcrawl\b|\bslurp\b|\bbot\b/i, kind: 'bot_crawler', agent: 'Generic Bot', vendor: null, confidence: 60 },
]

function fallback(ua: string | null | undefined): VisitorClass {
  const s = (ua || '').trim()
  if (!s) return { kind: 'unknown', agent: null, vendor: null, confidence: 20, evidence: 'ua:empty' }
  return { kind: 'unknown', agent: null, vendor: null, confidence: 30, evidence: 'ua:unrecognized' }
}

/** 从 UA 字符串判类（不看 JS 信号、不看 client hints）。 */
export function classifyUserAgent(ua: string | null | undefined): VisitorClass {
  const s = (ua || '').trim()
  if (!s) return fallback(ua)
  for (const rule of RULES) {
    if (rule.re.test(s)) {
      return {
        kind: rule.kind,
        agent: rule.agent,
        vendor: rule.vendor,
        confidence: rule.confidence ?? 90,
        evidence: `ua:${rule.agent.toLowerCase()}`,
      }
    }
  }
  // 能走到这里说明没有命中任何 bot/ai/脚本规则；但也不是所有未知 UA 都是人。
  if (/^Mozilla\/5\.0\b/i.test(s) || /\bAppleWebKit\b/i.test(s) || /\bGecko\/\d/i.test(s)) {
    return {
      kind: 'human',
      agent: null,
      vendor: null,
      confidence: 70,
      evidence: 'ua:browser-like',
    }
  }
  return fallback(ua)
}

export interface ClientSignals {
  /** navigator.webdriver（JS 上报） */
  webdriver?: boolean
  /** 请求头 sec-fetch-mode（服务器侧能看到） */
  secFetchMode?: string | null
  /** 请求头 sec-ch-ua */
  secChUa?: string | null
  /** 请求头 accept-language */
  acceptLanguage?: string | null
}

/**
 * 综合 UA + 客户端/头部信号，给最终判类。
 *
 * 保守原则：
 *  - webdriver=true → 直接降为 script（无头浏览器）
 *  - 浏览器 UA 但缺 sec-ch-ua / accept-language → 仍是 human，只降置信度
 *  - 未知 UA 不硬判 human
 */
export function classifyVisitor(
  ua: string | null | undefined,
  signals: ClientSignals = {},
): VisitorClass {
  const s = (ua || '').trim()
  let res = classifyUserAgent(s)

  if (res.kind === 'human') {
    if (signals.webdriver) {
      return { kind: 'script', agent: 'WebDriver', vendor: null, confidence: 90, evidence: 'js:webdriver' }
    }
    let confidence = 70
    const ev: string[] = ['ua:browser-like']
    if (signals.secFetchMode === 'navigate') {
      confidence += 15
      ev.push('header:sec-fetch-mode=navigate')
    }
    if (signals.secChUa || !/Chrome\//i.test(s)) {
      // Chrome 系浏览器实际都会带 sec-ch-ua；不带说明可能是伪造 UA。
      confidence += 5
    } else {
      confidence -= 25
      ev.push('header:no-sec-ch-ua')
    }
    if (signals.acceptLanguage) confidence += 5
    return {
      kind: 'human',
      agent: res.agent,
      vendor: res.vendor,
      confidence: Math.max(30, Math.min(95, confidence)),
      evidence: ev.join(' '),
    }
  }
  if (res.kind === 'unknown' && signals.webdriver) {
    res = { kind: 'script', agent: 'WebDriver', vendor: null, confidence: 85, evidence: 'js:webdriver' }
  }
  return res
}

export function kindGroup(kind: string | null | undefined): VisitorGroup {
  if (kind === 'human') return 'human'
  if (kind === 'ai_search' || kind === 'ai_user' || kind === 'ai_training') return 'ai'
  if (kind === 'bot_crawler' || kind === 'preview' || kind === 'monitoring' || kind === 'script') return 'bot'
  return 'unknown'
}

/** 把 kind 分组名（human/ai/bot/unknown）展开成具体 kind 列表，供 SQL 过滤。 */
export function kindsForGroup(group: string | null | undefined): VisitorKind[] | null {
  if (!group || group === 'all') return null
  if (group === 'human') return ['human']
  if (group === 'ai') return ['ai_search', 'ai_user', 'ai_training']
  if (group === 'bot') return ['bot_crawler', 'preview', 'monitoring', 'script']
  if (group === 'unknown') return ['unknown']
  return null
}

// ---------------------------------------------------------------------------
// 人类访客的浏览器 / 系统 / 设备（只从 UA 粗解析，够看分布就行）
// ---------------------------------------------------------------------------

export interface ClientInfo {
  browser: string | null
  os: string | null
  device: 'desktop' | 'mobile' | 'tablet' | 'bot' | null
}

export function describeClient(ua: string | null | undefined): ClientInfo {
  const s = (ua || '').trim()
  if (!s) return { browser: null, os: null, device: null }
  let browser: string | null = null
  if (/Edg(?:e|A|iOS)?\//i.test(s)) browser = 'Edge'
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera'
  else if (/MicroMessenger/i.test(s)) browser = 'WeChat'
  else if (/CriOS|Chrome\//i.test(s)) browser = 'Chrome'
  else if (/Firefox\/|FxiOS\//i.test(s)) browser = 'Firefox'
  else if (/Safari\//i.test(s)) browser = 'Safari'
  else if (/curl\/|Wget\/|python-requests|Go-http-client/i.test(s)) browser = 'CLI/脚本'

  let os: string | null = null
  if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS'
  else if (/Android/i.test(s)) os = 'Android'
  else if (/Windows NT/i.test(s)) os = 'Windows'
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS'
  else if (/CrOS/i.test(s)) os = 'ChromeOS'
  else if (/Linux/i.test(s)) os = 'Linux'

  let device: ClientInfo['device'] = null
  const isBotish = /\b(bot|crawler|spider|curl|wget|python|headless|go-http|okhttp|java\/)\b/i.test(s)
  if (isBotish) device = 'bot'
  else if (/iPad|Tablet/i.test(s)) device = 'tablet'
  else if (/Mobile|iPhone|Android/i.test(s) && !/iPad/i.test(s)) device = 'mobile'
  else if (s) device = 'desktop'

  return { browser, os, device }
}
