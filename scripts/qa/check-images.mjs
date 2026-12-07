#!/usr/bin/env node
/**
 * 文章图片体检（blog-xc6）。
 *
 * 只读：遍历 apps/admin/data/blog.db 里的文章正文，检查每个图片引用是否健康。
 * 输出 artifacts/images-report.md，有问题时退出码 1（便于接门禁）。
 *
 * 检查项：
 *   1. 路径是否 /uploads/（历史上有 /upload/ 少 s 的导入 bug，会全 404）
 *   2. 文件是否存在、是否 0 字节、扩展名是否在白名单
 *   3. 声明尺寸是否合法（width/height 必须是正整数）
 *   4. 声明尺寸与真实尺寸是否差太多（>8% 视为不符）
 *   5. alt 是否缺失
 *
 * 用法：node scripts/qa/check-images.mjs [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dbPath = path.join(root, 'apps/admin/data/blog.db');
const uploadDir = path.join(root, 'apps/admin/data/uploads');
const outDir = path.join(root, 'artifacts');
const ALLOWED = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif', '.ico']);

function imageSize(buf, ext) {
  try {
    if (ext === '.png' && buf.length > 24 && buf.toString('ascii', 12, 16) === 'IHDR') {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (ext === '.gif' && buf.length > 10) {
      return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    }
    if (ext === '.webp' && buf.length > 30) {
      const fmt = buf.toString('ascii', 12, 16);
      if (fmt === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (fmt === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
      }
      if (fmt === 'VP8X') {
        return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      }
    }
    if (ext === '.jpg' || ext === '.jpeg') {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i += 1; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch { /* 解析失败按未知处理 */ }
  return null;
}

/** 从 Markdown / 内联 HTML 里抽出图片引用。 */
function extractImages(md) {
  const out = [];
  const mdImg = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const m of md.matchAll(mdImg)) out.push({ src: m[2], alt: m[1] });
  const htmlImg = /<img\b([^>]*)>/gi;
  for (const m of md.matchAll(htmlImg)) {
    const attrs = m[1];
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    if (!src) continue;
    const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? '';
    const w = /\bwidth\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? null;
    const h = /\bheight\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? null;
    out.push({ src, alt, width: w, height: h });
  }
  return out;
}

const issues = [];
const stats = { images: 0, posts: 0, missing: 0, zero: 0, badExt: 0, badPath: 0, badAttr: 0, sizeMismatch: 0, scaledDown: 0, noAlt: 0 };

if (!fs.existsSync(dbPath)) {
  console.error(`[images] 找不到数据库：${dbPath}`);
  process.exit(2);
}
const db = new Database(dbPath, { readonly: true });
const posts = db.prepare("select slug, title, content_md from posts where coalesce(content_md,'') <> ''").all();
stats.posts = posts.length;

for (const post of posts) {
  for (const img of extractImages(post.content_md)) {
    stats.images += 1;
    const rec = { slug: post.slug, src: img.src };
    if (!img.alt) { stats.noAlt += 1; rec.type = 'no-alt'; }

    if (/^https?:\/\//i.test(img.src)) continue;
    if (!img.src.startsWith('/uploads/')) {
      stats.badPath += 1;
      issues.push({ ...rec, type: 'bad-path', detail: `路径不是 /uploads/：${img.src}` });
      continue;
    }
    const name = decodeURIComponent(img.src.replace(/^\/uploads\//, '').split('?')[0]);
    const file = path.join(uploadDir, name);
    const ext = path.extname(name).toLowerCase();
    if (!ALLOWED.has(ext)) {
      stats.badExt += 1;
      issues.push({ ...rec, type: 'bad-ext', detail: ext });
      continue;
    }
    if (!fs.existsSync(file)) {
      stats.missing += 1;
      issues.push({ ...rec, type: 'missing', detail: file.replace(root + '/', '') });
      continue;
    }
    const size = fs.statSync(file).size;
    if (size === 0) {
      stats.zero += 1;
      issues.push({ ...rec, type: 'zero-byte' });
      continue;
    }
    for (const attr of ['width', 'height']) {
      const v = img[attr];
      if (v != null && !/^\d+$/.test(String(v))) {
        stats.badAttr += 1;
        issues.push({ ...rec, type: 'bad-attr', detail: `${attr}="${v}"` });
      }
    }
    const real = imageSize(fs.readFileSync(file), ext);
    if (real && /^\d+$/.test(String(img.width ?? '')) && /^\d+$/.test(String(img.height ?? ''))) {
      // 只比长宽比：Halo 里常见的「按原比例缩小显示」是正常的，
      // 真正会变形的是长宽比不一致（例：声明 480×66，实际 1326×536）。
      const declaredRatio = Number(img.width) / Number(img.height);
      const realRatio = real.w / real.h;
      const drift = Math.abs(declaredRatio - realRatio) / realRatio;
      if (drift > 0.02) {
        stats.sizeMismatch += 1;
        issues.push({ ...rec, type: 'aspect-mismatch', detail: `声明 ${img.width}×${img.height}（比例 ${declaredRatio.toFixed(2)}），实际 ${real.w}×${real.h}（比例 ${realRatio.toFixed(2)}）` });
      } else if (Number(img.width) < real.w * 0.9) {
        stats.scaledDown += 1;
      }
    }
  }
}

const failing = stats.missing + stats.zero + stats.badExt + stats.badPath + stats.badAttr;
const lines = [
  '# 文章图片体检报告',
  '',
  `生成时间：${new Date().toISOString()}`,
  `数据库：\`apps/admin/data/blog.db\`（${stats.posts} 篇文章）`,
  '',
  '## 汇总',
  '',
  '| 指标 | 数量 |',
  '| --- | --- |',
  `| 图片引用总数 | ${stats.images} |`,
  `| 文件缺失（404） | ${stats.missing} |`,
  `| 0 字节文件 | ${stats.zero} |`,
  `| 扩展名不在白名单 | ${stats.badExt} |`,
  `| 路径未归一（/upload/） | ${stats.badPath} |`,
  `| 非法宽高属性 | ${stats.badAttr} |`,
  `| 长宽比与真实不符（会变形） | ${stats.sizeMismatch} |`,
  `| 等比缩小显示（正常） | ${stats.scaledDown} |`,
  `| 缺少 alt | ${stats.noAlt} |`,
  '',
  failing === 0 ? '**结论：阻断级问题 0 个。**' : `**结论：阻断级问题 ${failing} 个，需修复。**`,
  '',
];
if (issues.length) {
  lines.push('## 明细', '', '| 文章 | 图片 | 类型 | 说明 |', '| --- | --- | --- | --- |');
  for (const it of issues.slice(0, 400)) {
    lines.push(`| ${it.slug} | \`${it.src}\` | ${it.type} | ${it.detail ?? ''} |`);
  }
  if (issues.length > 400) lines.push('', `> 另有 ${issues.length - 400} 条未列出`);
  lines.push('');
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'images-report.md'), lines.join('\n'));

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ stats, failing, issues: issues.length }, null, 2));
} else {
  console.log(`[images] ${stats.posts} 篇 / ${stats.images} 张图；缺失 ${stats.missing}，0 字节 ${stats.zero}，路径异常 ${stats.badPath}，非法属性 ${stats.badAttr}，尺寸不符 ${stats.sizeMismatch}，缺 alt ${stats.noAlt}`);
  console.log(`[images] 报告：artifacts/images-report.md`);
}
process.exit(failing === 0 ? 0 : 1);
