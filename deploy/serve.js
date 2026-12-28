#!/usr/bin/env node
/**
 * gcBlog 前端网关（零依赖）
 *  - 8090: 公开博客（apps/blog/dist 静态文件）+ /api、/uploads 反代到 admin(3000)
 *  - 8091: 管理端整站反代到 admin(3000)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = process.env.GCBLOG_ROOT || '/root/gcBlog';
const DIST = path.join(ROOT, 'apps/blog/dist');
const ADMIN = { host: '127.0.0.1', port: Number(process.env.GCBLOG_ADMIN_PORT) || 3000 };

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.map': 'application/json',
};

/**
 * 客户端真实 IP。
 *
 * 网关是唯一对外的入口，所以 req.socket.remoteAddress 就是访客地址；
 * 但如果前面还有一层（CDN / 云负载均衡），它才是真实的来源。
 * 依次尝试常见的转发头，全都没有才退回 socket 地址。
 *
 * 注意：这些头客户端可以伪造，所以**只有当本网关确实是链路中最后
 * 一跳可信代理时**才该采信。本站是自建单机部署，成立。
 */
const TRUSTED_PROXIES = new Set(
  (process.env.GC_TRUSTED_PROXIES || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean),
);

function normalizeIp(value) {
  return String(value || '').trim().replace(/^::ffff:/, '');
}

function clientIp(req) {
  const socketIp = normalizeIp(req.socket.remoteAddress);
  // 默认沿用历史行为（信任反代头）；配置 GC_TRUSTED_PROXIES 后，只有来自
  // 白名单反代（或未命中的直连）才采用转发头，防止直连 8090 伪造 X-Real-IP
  // 绕过限速。
  const trustHeaders = TRUSTED_PROXIES.size === 0 || TRUSTED_PROXIES.has(socketIp);
  if (!trustHeaders) return socketIp;
  const h = req.headers;
  const raw =
    (typeof h['cf-connecting-ip'] === 'string' && h['cf-connecting-ip']) ||
    (typeof h['x-real-ip'] === 'string' && h['x-real-ip']) ||
    (typeof h['x-forwarded-for'] === 'string' && h['x-forwarded-for'].split(',')[0]) ||
    socketIp;
  return normalizeIp(raw);
}

function proxy(req, res) {
  const headers = { ...req.headers };
  // 注入真实 IP —— admin 侧 clientIp() 优先读这个头，
  // 不注入的话所有访客在 admin 看来都是 127.0.0.1，
  // UV 永远是 1、地区统计全错。
  headers['x-gc-client-ip'] = clientIp(req);
  // 标记该请求经过公开网关，这样 admin 的全文接口在未配置 build token 时
  // 也不会把本机直连构建的权限误给公网匿名请求。
  headers['x-gc-proxied'] = '1';

  const opts = {
    host: ADMIN.host, port: ADMIN.port, method: req.method,
    path: req.url, headers,
  };
  const up = http.request(opts, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.on('error', (e) => {
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`admin 未运行: ${e.code || e.message}`);
  });
  req.pipe(up);
}

// ---------------------------------------------------------------------------
// 访客身份：边缘命中采集（2026-12-17）
//
// 为什么在网关做：AI 爬虫（GPTBot / ClaudeBot / CCBot …）抓 HTML 时不执行 JS，
// 浏览器信标永远看不到它们。这里把「不像正常浏览器」的 HTML/feed 请求批量发给
// admin（/api/internal/hits），由 admin 统一分类、hash IP、查 geo、写 edge_hits。
// 人类请求不在这里记 —— 前端 JS 信标已经有；网关只做候选过滤，避免给 admin
// 送一堆人类页面访问。
// ---------------------------------------------------------------------------
const INTERNAL_TOKEN = process.env.GC_INTERNAL_TOKEN || '';
const HIT_FLUSH_MS = Math.max(1000, Number(process.env.GC_HIT_FLUSH_MS) || 20000);
const HIT_MAX_BATCH = Number(process.env.GC_HIT_MAX_BATCH) || 300;
const pendingHits = [];
let hitFlushing = false;

/** 明显像正常浏览器（且不带 bot 关键字）的 UA，不需要送 admin。 */
const BROWSER_LIKE_UA = /^Mozilla\/5\.0\b/;
const BOTISH_UA = /(bot|spider|crawl|slurp|headless|playwright|puppeteer|selenium|webdriver|phantom|curl|wget|python|httpx|aiohttp|go-http|okhttp|java\/|axios|node-fetch|undici|scrapy|powershell|libwww|httpclient|monitor|uptime|pingdom|statuscake|hetrix|site24x7|preview|feedly|inoreader|newsblur|miniflux|freshrss|rss|gpt|claude|anthropic|perplexity|openai|ccbot|bytespider|cohere|diffbot|omgili|imagesift|webz|mistral|meta-external|ai2bot|youbot|applebot|petal|sogou|baiduspider|yandex|duckduck|semrush|ahrefs|mj12|dotbot|blexbot|dataforseo|screaming frog|yisou|googleother|google-inspection|adsbot|mediapartners)/i;

function isBotCandidate(ua) {
  if (!ua) return true;
  return !(BROWSER_LIKE_UA.test(ua) && !BOTISH_UA.test(ua));
}

/** 只有文本型页面/订阅源值得记；静态资源、视频、图片跳过。 */
function isTrackablePath(p) {
  if (!p) return false;
  if (p.startsWith('/api/') || p.startsWith('/uploads/')) return false;
  if (p.includes('/_astro/') || p.includes('/_tex/')) return false;
  const ext = path.extname(p).toLowerCase();
  return ext === '' || ext === '.html' || ext === '.xml' || ext === '.txt';
}

function recordEdgeHit(req, res) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') return;
  const rawUrl = req.url || '/';
  const p = rawUrl.split('?')[0] || '/';
  if (!isTrackablePath(p)) return;
  const ua = (req.headers['user-agent'] || '').toString();
  if (!isBotCandidate(ua)) return;

  const started = Date.now();
  res.once('finish', () => {
    try {
      const len = Number(res.getHeader('content-length'));
      pendingHits.push({
        path: p,
        ua: ua.slice(0, 512),
        ip: clientIp(req),
        status: res.statusCode,
        bytes: Number.isFinite(len) ? len : 0,
        ms: Date.now() - started,
        t: Date.now(),
      });
      if (pendingHits.length >= HIT_MAX_BATCH) flushHits();
    } catch {
      /* 统计失败不影响响应 */
    }
  });
}

function flushHits() {
  if (hitFlushing || pendingHits.length === 0) return;
  hitFlushing = true;
  const batch = pendingHits.splice(0, HIT_MAX_BATCH);
  try {
    const payload = JSON.stringify({ hits: batch });
    const headers = {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(payload),
    };
    if (INTERNAL_TOKEN) headers['x-internal-token'] = INTERNAL_TOKEN;
    const up = http.request(
      { host: ADMIN.host, port: ADMIN.port, path: '/api/internal/hits', method: 'POST', headers },
      (r) => {
        r.resume();
        r.on('end', () => {
          hitFlushing = false;
          if (pendingHits.length >= HIT_MAX_BATCH) flushHits();
        });
      },
    );
    up.on('error', () => {
      // admin 暂时不可用：这批丢掉，不重试（避免雪崩），下一轮继续
      hitFlushing = false;
    });
    up.end(payload);
  } catch {
    hitFlushing = false;
  }
}

const hitTimer = setInterval(flushHits, HIT_FLUSH_MS);
hitTimer.unref();

// ---------------------------------------------------------------------------
// P0 反爬虫：AI 爬虫 UA 拦截 + 按 IP 的路径限速
// ---------------------------------------------------------------------------
// 说明：UA 规则与 apps/blog/src/pages/robots.txt.ts 的 AI_AGENTS 对齐；
// robots 只是声明，这里才是真正的 403 执行点。限速用内存 token bucket，
// 单机部署足够；重启清零是预期行为。
const AI_BLOCK_UA = /(?:GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-SearchBot|Claude-User|Claude-Web|anthropic-ai|PerplexityBot|Perplexity-User|Google-Extended|Applebot-Extended|CCBot|cohere-ai|Meta-ExternalAgent|Meta-ExternalFetcher|Amazonbot|Bytespider|YouBot|DuckAssistBot|MistralAI-User|AI2Bot|Diffbot|Omgilibot|ImagesiftBot|PanguBot)/i;

function blockAiCrawler(req, res) {
  const pathname = (req.url || '/').split('?')[0] || '/';
  // robots.txt 本身要让他们拿到 Disallow 声明（也方便排障），不拦。
  if (pathname === '/robots.txt') return false;
  const ua = String(req.headers['user-agent'] || '');
  if (AI_BLOCK_UA.test(ua)) {
    res.writeHead(403, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.end('Forbidden: AI crawlers are not allowed.\n');
    return true;
  }
  return false;
}

const RATE_LIMIT_ENABLED = process.env.GC_RATE_LIMIT !== '0';
const HUMAN_CHECK_ENABLED = process.env.GC_HUMAN_CHECK !== '0';
const RATE_RULES = {
  page: { capacity: 20, perSec: 30 / 60 },       // 30 次/分钟，burst 20
  humanPage: { capacity: 60, perSec: 60 / 60 },  // 通过人机验证后的页面额度
  search: { capacity: 80, perSec: 120 / 60 },    // 已知搜索引擎 UA（P1 再做 rDNS 验证）
  feed: { capacity: 4, perSec: 6 / 60 },         // RSS / sitemap
  api: { capacity: 15, perSec: 20 / 60 },        // 公共 API
  uploads: { capacity: 60, perSec: 120 / 60 },   // 图片 / 视频
  verify: { capacity: 15, perSec: 20 / 60 },     // /__gc/verify
};
const buckets = new Map();
const SEARCH_ENGINE_UA = /(?:Googlebot|Google-InspectionTool|Storebot-Google|bingbot|BingPreview|Baiduspider|YandexBot|DuckDuckBot|Applebot)\b/i;
const PREVIEW_BOT_UA = /(?:facebookexternalhit|Twitterbot|TelegramBot|Slackbot|Discordbot|WhatsApp|LinkedInBot|Pinterest|SkypeUriPreview|redditbot|Embedly|Iframely)\b/i;
const FEED_READER_UA = /(?:Feedly|Inoreader|NewsBlur|Miniflux|FreshRSS|Feedbin|The Old Reader|NetNewsWire|Reeder|Readwise|FeedBurner|Feedspot|RSSReader)\b/i;
const SCRIPT_UA = /(?:curl\/|Wget\/|python-requests|Python-urllib|httpx|aiohttp|Go-http-client|Java\/|okhttp|node-fetch|axios\/|undici|HeadlessChrome|PhantomJS|Playwright|Puppeteer|Scrapy|libwww-perl|Ruby|PHP\/|Apache-HttpClient|PostmanRuntime|httpie|Powershell|WinHttp|libcurl|Guzzle|RestSharp)/i;

function takeToken(key, rule) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b) {
    b = { tokens: rule.capacity, last: now };
    buckets.set(key, b);
  } else {
    const elapsed = Math.max(0, (now - b.last) / 1000);
    b.tokens = Math.min(rule.capacity, b.tokens + elapsed * rule.perSec);
    b.last = now;
  }
  if (b.tokens >= 1) {
    b.tokens -= 1;
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 人机验证（操作认证）：可疑的 HTML 请求返回挑战页，浏览器完成 PoW 后发
// 放行 Cookie；RSS / API / uploads / 搜索引擎 / 预览抓取不走挑战。
// ---------------------------------------------------------------------------
const CHALLENGE_SECRET = process.env.GC_CHALLENGE_SECRET
  ? Buffer.from(process.env.GC_CHALLENGE_SECRET, 'utf8')
  : crypto.randomBytes(32);
const CHALLENGE_DIFFICULTY = Math.min(
  5,
  Math.max(2, Number.parseInt(process.env.GC_CHALLENGE_DIFFICULTY || '4', 10) || 4),
);
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const HUMAN_TTL_MS = 2 * 60 * 60 * 1000;
const HUMAN_COOKIE = 'gc_human';

function b64urlJson(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function signToken(payload) {
  const data = b64urlJson(payload);
  const sig = crypto.createHmac('sha256', CHALLENGE_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (typeof token !== 'string' || token.length < 10 || token.length > 4096) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', CHALLENGE_SECRET).update(data).digest();
  let got;
  try {
    got = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function ipTag(req) {
  return crypto.createHmac('sha256', CHALLENGE_SECRET).update(clientIp(req) || 'unknown').digest('base64url').slice(0, 24);
}

function parseCookie(header, name) {
  const raw = String(header || '');
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return '';
}

function hasValidHumanPass(req) {
  if (!HUMAN_CHECK_ENABLED) return false;
  const token = parseCookie(req.headers.cookie, HUMAN_COOKIE);
  if (!token) return false;
  const payload = verifyToken(token);
  return Boolean(payload && payload.typ === 'p' && payload.exp > Date.now() && payload.ip === ipTag(req));
}

function isHttpsRequest(req) {
  if (req.socket && req.socket.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function safeNextUrl(raw) {
  let value = String(raw || '/').replace(/[\u0000-\u001f\u007f]/g, '');
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
}

function isBrowserLike(ua) {
  return /Mozilla\/5\.0/.test(ua) && !SCRIPT_UA.test(ua);
}

function hasBrowserNavigationHints(req) {
  const h = req.headers;
  return Boolean(h['accept-language']) && Boolean(h['sec-fetch-mode'] || h['sec-fetch-dest'] || h['sec-fetch-site']);
}

function isAllowedNonBrowser(ua) {
  return SEARCH_ENGINE_UA.test(ua) || PREVIEW_BOT_UA.test(ua) || FEED_READER_UA.test(ua);
}

function shouldChallengePage(req, kind, ua, passed) {
  if (!HUMAN_CHECK_ENABLED || kind !== 'page' || passed) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (isAllowedNonBrowser(ua)) return false;
  if (!isBrowserLike(ua)) return true;
  return !hasBrowserNavigationHints(req);
}

function renderChallengePage(token, next) {
  const tokenJson = JSON.stringify(token).replace(/</g, '\\u003c');
  const nextJson = JSON.stringify(safeNextUrl(next)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>操作认证 · 请稍候</title>
<style>
:root { color-scheme: light dark; --bg:#f2f0ea; --card:#fffdf8; --text:#1d2523; --muted:#65706b; --line:#e3ded2; --accent:#2f6f66; --accent2:#c9793a; --shadow:0 24px 70px rgba(29,45,41,.16); }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1312; --card:#151d1b; --text:#e8efeb; --muted:#96a59f; --line:#2a3632; --accent:#7fc6b8; --accent2:#e0a36b; --shadow:0 24px 70px rgba(0,0,0,.55); } }
* { box-sizing:border-box; }
[hidden] { display:none !important; }
html, body { min-height:100%; }
body { margin:0; display:grid; place-items:center; padding:24px; background:radial-gradient(900px 520px at 50% 0%, color-mix(in srgb, var(--accent) 10%, transparent), transparent 68%), var(--bg); color:var(--text); font-family:ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; }
.card { position:relative; width:min(440px, 100%); padding:34px 30px 26px; border:1px solid var(--line); border-radius:20px; background:var(--card); box-shadow:var(--shadow); text-align:center; overflow:hidden; }
.card::before { content:""; position:absolute; inset:0 0 auto; height:4px; background:linear-gradient(90deg, var(--accent), var(--accent2)); }
.badge { display:inline-flex; align-items:center; gap:7px; padding:5px 11px; border:1px solid color-mix(in srgb, var(--accent) 35%, var(--line)); border-radius:999px; color:var(--accent); font-size:12px; letter-spacing:.12em; }
.badge::before { content:""; width:6px; height:6px; border-radius:50%; background:var(--accent); box-shadow:0 0 0 4px color-mix(in srgb, var(--accent) 16%, transparent); }
h1 { margin:15px 0 9px; font-size:22px; font-weight:650; letter-spacing:.01em; }
p { margin:0; color:var(--muted); font-size:14px; line-height:1.75; }
.progress { height:6px; margin:23px 0 11px; border-radius:999px; background:color-mix(in srgb, var(--line) 78%, transparent); overflow:hidden; }
.bar { height:100%; width:6%; border-radius:inherit; background:linear-gradient(90deg, var(--accent), var(--accent2)); transition:width .18s ease; }
.meta { min-height:20px; color:var(--muted); font-size:12px; font-variant-numeric:tabular-nums; }
.meta.error { color:var(--accent2); }
button { margin-top:16px; padding:9px 18px; border:1px solid transparent; border-radius:10px; background:var(--accent); color:var(--card); font:inherit; font-size:13px; font-weight:600; cursor:pointer; }
button:hover { filter:brightness(1.06); }
.foot { margin-top:20px; padding-top:15px; border-top:1px solid var(--line); font-size:12px; color:var(--muted); opacity:.85; }
noscript p { margin-top:14px; color:var(--accent2); }
</style>
</head>
<body>
<main class="card" role="dialog" aria-modal="true" aria-labelledby="gc-title">
  <div class="badge">人机验证</div>
  <h1 id="gc-title">操作认证</h1>
  <p>检测到当前访问需要确认是人类操作。<br>完成本次认证后即可继续浏览，通常只需几秒。</p>
  <div class="progress" aria-hidden="true"><div class="bar" id="gc-bar"></div></div>
  <div class="meta" id="gc-status" role="status" aria-live="polite">正在准备操作认证…</div>
  <button id="gc-retry" type="button" hidden>重新认证</button>
  <noscript><p>需要启用 JavaScript 才能完成操作认证。</p></noscript>
  <p class="foot">只需认证一次 · 本页不会收集个人信息</p>
</main>
<script>
(() => {
  "use strict";
  const TOKEN = ${tokenJson};
  const NEXT = ${nextJson};
  const DIFFICULTY = ${CHALLENGE_DIFFICULTY};
  const ZEROS = "0".repeat(DIFFICULTY);
  const statusEl = document.getElementById("gc-status");
  const barEl = document.getElementById("gc-bar");
  const retryEl = document.getElementById("gc-retry");
  const enc = new TextEncoder();
  async function hexHash(text) {
    const buf = await crypto.subtle.digest("SHA-256", enc.encode(text));
    const bytes = new Uint8Array(buf);
    let out = "";
    for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
    return out;
  }
  async function findCounter() {
    const expected = Math.pow(16, DIFFICULTY);
    const batch = 48;
    let base = 0;
    const started = performance.now();
    let lastPaint = started;
    while (base < 5000000) {
      const jobs = [];
      for (let i = 0; i < batch; i++) jobs.push(hexHash(TOKEN + ":" + (base + i)));
      const hashes = await Promise.all(jobs);
      for (let i = 0; i < batch; i++) {
        if (hashes[i].slice(0, DIFFICULTY) === ZEROS) return base + i;
      }
      base += batch;
      const now = performance.now();
      if (now - lastPaint > 80) {
        const pct = Math.min(92, Math.max(8, Math.round((base / expected) * 100)));
        barEl.style.width = pct + "%";
        statusEl.textContent = "正在进行操作认证… " + ((now - started) / 1000).toFixed(1) + "s";
        lastPaint = now;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    return -1;
  }
  async function run() {
    retryEl.hidden = true;
    statusEl.classList.remove("error");
    barEl.style.width = "6%";
    statusEl.textContent = "正在准备操作认证…";
    if (!window.crypto || !crypto.subtle) {
      statusEl.textContent = "当前浏览器不支持安全校验，请使用 HTTPS 访问并启用 JavaScript。";
      retryEl.hidden = false;
      return;
    }
    try {
      const counter = await findCounter();
      if (counter < 0) throw new Error("timeout");
      statusEl.textContent = "正在确认结果…";
      barEl.style.width = "96%";
      const res = await fetch("/__gc/verify", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: TOKEN, counter: counter })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "verify failed");
      barEl.style.width = "100%";
      statusEl.textContent = "认证通过，正在进入页面…";
      location.replace(NEXT);
    } catch (err) {
      statusEl.classList.add("error");
      statusEl.textContent = "认证失败或已过期，请点击重新认证。";
      barEl.style.width = "0%";
      retryEl.hidden = false;
    }
  }
  retryEl.addEventListener("click", () => location.reload());
  run();
})();
</script>
</body>
</html>`;
}

function sendChallenge(req, res, statusCode) {
  if (req.method !== 'GET') {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('Human verification required.\n');
    return true;
  }
  const payload = {
    typ: 'c',
    exp: Date.now() + CHALLENGE_TTL_MS,
    ip: ipTag(req),
    d: CHALLENGE_DIFFICULTY,
  };
  const token = signToken(payload);
  const html = renderChallengePage(token, req.url || '/');
  res.writeHead(statusCode || 403, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'no-referrer',
    ...(statusCode === 429 ? { 'retry-after': '60' } : {}),
  });
  res.end(html);
  return true;
}

function verifyPowSolution(token, counter) {
  if (!Number.isSafeInteger(counter) || counter < 0 || counter > 5000000) return false;
  const hex = crypto.createHash('sha256').update(`${token}:${counter}`).digest('hex');
  return hex.startsWith('0'.repeat(CHALLENGE_DIFFICULTY));
}

function handleHumanVerify(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
    return;
  }
  const ip = clientIp(req) || 'unknown';
  if (!takeToken(`verify:${ip}`, RATE_RULES.verify)) {
    res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '60' });
    res.end(JSON.stringify({ ok: false, error: 'slow_down' }));
    return;
  }
  let body = '';
  let tooLarge = false;
  req.on('data', (chunk) => {
    if (tooLarge) return;
    body += chunk;
    if (Buffer.byteLength(body) > 8192) {
      tooLarge = true;
      res.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: 'too_large' }));
    }
  });
  req.on('end', () => {
    if (tooLarge) return;
    let data;
    try {
      data = JSON.parse(body || '{}');
    } catch {
      data = null;
    }
    const token = data && typeof data.token === 'string' ? data.token : '';
    const payload = verifyToken(token);
    const valid =
      payload &&
      payload.typ === 'c' &&
      payload.exp > Date.now() &&
      payload.ip === ipTag(req) &&
      Number.isInteger(payload.d) &&
      payload.d >= 2 &&
      payload.d <= 5 &&
      payload.d === CHALLENGE_DIFFICULTY &&
      verifyPowSolution(token, Number(data.counter));
    if (!valid) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: 'invalid_or_expired' }));
      return;
    }
    const pass = signToken({ typ: 'p', exp: Date.now() + HUMAN_TTL_MS, ip: ipTag(req) });
    const cookie = [
      `${HUMAN_COOKIE}=${pass}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${Math.floor(HUMAN_TTL_MS / 1000)}`,
    ];
    if (isHttpsRequest(req)) cookie.push('Secure');
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'set-cookie': cookie.join('; '),
    });
    res.end(JSON.stringify({ ok: true }));
  });
  req.on('error', () => {
    if (!res.headersSent) res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'bad_request' }));
  });
}

function enforceRateLimit(req, res) {
  const pathname = (req.url || '/').split('?')[0] || '/';
  if (pathname === '/robots.txt' || pathname === '/favicon.ico' || pathname === '/favicon.svg') return false;

  let kind = 'page';
  if (pathname.startsWith('/api/')) kind = 'api';
  else if (pathname.startsWith('/uploads/')) kind = 'uploads';
  else if (
    pathname === '/rss.xml' ||
    pathname === '/llms.txt' ||
    pathname.startsWith('/sitemap') ||
    pathname.startsWith('/feed')
  ) kind = 'feed';
  else {
    const ext = path.extname(pathname).toLowerCase();
    // _astro/_tex/图片/字体等静态资源不占内容抓取额度
    if (ext && ext !== '.html') return false;
  }

  const ua = String(req.headers['user-agent'] || '');
  const passed = hasValidHumanPass(req);
  if (shouldChallengePage(req, kind, ua, passed)) return sendChallenge(req, res, 403);

  if (!RATE_LIMIT_ENABLED) return false;

  const isSearchEngine = SEARCH_ENGINE_UA.test(ua);
  const isHumanPage = passed && kind === 'page' && isBrowserLike(ua);
  const rule = isHumanPage
    ? RATE_RULES.humanPage
    : isSearchEngine && (kind === 'page' || kind === 'feed')
      ? RATE_RULES.search
      : RATE_RULES[kind];
  const ip = clientIp(req) || 'unknown';
  const key = `${kind}${isHumanPage ? ':human' : ''}:${ip}`;
  if (takeToken(key, rule)) return false;

  // 页面请求超额：对像浏览器的客户端发操作认证，而不是干巴巴的 429；
  // 通过后再按 humanPage 额度放行。API / RSS / uploads 仍返回 429。
  if (
    kind === 'page' &&
    req.method === 'GET' &&
    isBrowserLike(ua) &&
    (HUMAN_CHECK_ENABLED ? !passed : false)
  ) {
    return sendChallenge(req, res, 429);
  }

  res.writeHead(429, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'retry-after': '60',
  });
  res.end('Too Many Requests: please slow down.\n');
  return true;
}

// 清理长时间不活跃的限速桶，避免内存无上限增长。
const rateCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [key, bucket] of buckets) {
    if (bucket.last < cutoff) buckets.delete(key);
  }
  if (buckets.size > 50000) {
    // 极端情况下保留最近使用的一半，防止 Map 无限膨胀。
    const keep = Math.floor(buckets.size / 2);
    let removed = 0;
    for (const key of buckets.keys()) {
      buckets.delete(key);
      removed += 1;
      if (removed >= keep) break;
    }
  }
}, 60 * 1000);
rateCleanupTimer.unref();

function serveStatic(req, res) {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  let file = path.join(DIST, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end('403'); }

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // 目录 → index.html；其余 → 404 页
      const alt = path.join(file, 'index.html');
      if (fs.existsSync(alt)) return sendFile(res, alt);
      return sendFile(res, path.join(DIST, '404.html'), 404);
    }
    sendFile(res, file);
  });
}

function sendFile(res, file, code = 200) {
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const cache = ext === '.html' ? 'no-cache'
    // `_tex/` 是构建期按内容哈希命名的纹理样式（texture-<hash>.css），
    // 内容变则文件名变，可以放心 immutable，否则每个页面都要重下 99KB gzip。
    : (file.includes('/_astro/') || file.includes('/_tex/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  const stream = fs.createReadStream(file);
  // 先等文件真的打开了再写头（2026-12-15）。
  //
  // 原来先挂 error 处理再 writeHead，文件不存在时 error 异步触发，
  // 此时头已经发出 → writeHead 抛 ERR_HTTP_HEADERS_SENT，
  // **整个网关进程直接崩掉**，博客和 admin 一起 502。
  // 静态站少一个文件是常态（比如 404.html 本身缺失），
  // 不能让它拖垮服务。
  stream.once('open', () => {
    res.writeHead(code, { 'content-type': type, 'cache-control': cache });
    stream.pipe(res);
  });
  stream.once('error', () => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('500');
  });
}

// ---- 8090: 博客 + API ----
http.createServer((req, res) => {
  if (blockAiCrawler(req, res)) return;
  const pathname = (req.url || '/').split('?')[0] || '/';
  if (pathname === '/__gc/verify') return handleHumanVerify(req, res);
  if (enforceRateLimit(req, res)) return;
  const u = req.url || '/';
  if (u.startsWith('/api/') || u.startsWith('/uploads/')) return proxy(req, res);
  recordEdgeHit(req, res);
  serveStatic(req, res);
}).listen(8090, '0.0.0.0', () => console.log('[gcblog] blog  :8090 → dist + /api,/uploads → :3000'));

// ---- 8091: 管理端 ----
http.createServer((req, res) => proxy(req, res))
  .listen(8091, '0.0.0.0', () => console.log('[gcblog] admin :8091 → :3000'));
