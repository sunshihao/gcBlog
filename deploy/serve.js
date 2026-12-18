#!/usr/bin/env node
/**
 * gcBlog 前端网关（零依赖）
 *  - 8090: 公开博客（apps/blog/dist 静态文件）+ /api、/uploads 反代到 admin(3000)
 *  - 8091: 管理端整站反代到 admin(3000)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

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
function clientIp(req) {
  const h = req.headers;
  const raw =
    (typeof h['cf-connecting-ip'] === 'string' && h['cf-connecting-ip']) ||
    (typeof h['x-real-ip'] === 'string' && h['x-real-ip']) ||
    (typeof h['x-forwarded-for'] === 'string' && h['x-forwarded-for'].split(',')[0]) ||
    req.socket.remoteAddress ||
    '';
  // IPv4-mapped IPv6（::ffff:1.2.3.4）还原成 IPv4，否则 geo 库匹配不上
  return String(raw).trim().replace(/^::ffff:/, '');
}

function proxy(req, res) {
  const headers = { ...req.headers };
  // 注入真实 IP —— admin 侧 clientIp() 优先读这个头，
  // 不注入的话所有访客在 admin 看来都是 127.0.0.1，
  // UV 永远是 1、地区统计全错。
  headers['x-gc-client-ip'] = clientIp(req);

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
  const u = req.url || '/';
  if (u.startsWith('/api/') || u.startsWith('/uploads/')) return proxy(req, res);
  recordEdgeHit(req, res);
  serveStatic(req, res);
}).listen(8090, '0.0.0.0', () => console.log('[gcblog] blog  :8090 → dist + /api,/uploads → :3000'));

// ---- 8091: 管理端 ----
http.createServer((req, res) => proxy(req, res))
  .listen(8091, '0.0.0.0', () => console.log('[gcblog] admin :8091 → :3000'));
