#!/usr/bin/env node
/**
 * gcBlog 前端网关（零依赖）
 *  - 8090: 公开博客（apps/blog/dist 静态文件）+ /api、/uploads 反代到 admin(3000)
 *  - 8091: 管理端整站反代到 admin(3000)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = '/root/gcBlog';
const DIST = path.join(ROOT, 'apps/blog/dist');
const ADMIN = { host: '127.0.0.1', port: 3000 };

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
  serveStatic(req, res);
}).listen(8090, '0.0.0.0', () => console.log('[gcblog] blog  :8090 → dist + /api,/uploads → :3000'));

// ---- 8091: 管理端 ----
http.createServer((req, res) => proxy(req, res))
  .listen(8091, '0.0.0.0', () => console.log('[gcblog] admin :8091 → :3000'));
