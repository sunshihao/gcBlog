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

function proxy(req, res) {
  const opts = {
    host: ADMIN.host, port: ADMIN.port, method: req.method,
    path: req.url, headers: { ...req.headers },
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
    : (file.includes('/_astro/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  const stream = fs.createReadStream(file);
  stream.on('error', () => { res.writeHead(500); res.end('500'); });
  res.writeHead(code, { 'content-type': type, 'cache-control': cache });
  stream.pipe(res);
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
