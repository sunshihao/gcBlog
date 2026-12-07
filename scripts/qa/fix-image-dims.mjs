#!/usr/bin/env node
/**
 * 修正文章正文里 img 的宽高（blog-xc6 配套）。
 *
 * 背景：Halo 导入后不少 img 保留了当时的「显示尺寸」，而图片实际尺寸更大、
 * 长宽比也与显示尺寸不一致（例：声明 480×66，实际 1326×536），浏览器按声明值
 * 渲染就会把图压扁/拉长——这就是「有些图片显示不正常」。
 *
 * 策略：以图片真实尺寸为准，保留 width（不超过真实宽度），按真实长宽比重算 height；
 *       没有 width 的图保持原样。先备份数据库再写。
 *
 * 用法：node scripts/qa/fix-image-dims.mjs [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dbPath = path.join(root, 'apps/admin/data/blog.db');
const uploadDir = path.join(root, 'apps/admin/data/uploads');
const dryRun = process.argv.includes('--dry-run');

function imageSize(buf, ext) {
  try {
    if (ext === '.png' && buf.length > 24 && buf.toString('ascii', 12, 16) === 'IHDR') {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (ext === '.gif' && buf.length > 10) return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (ext === '.webp' && buf.length > 30) {
      const fmt = buf.toString('ascii', 12, 16);
      if (fmt === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (fmt === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
      }
      if (fmt === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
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
  } catch { /* ignore */ }
  return null;
}

const db = new Database(dbPath);
const posts = db.prepare("select id, slug, content_md from posts where content_md like '%<img%'").all();
let changed = 0;
const touched = [];

const update = db.prepare('update posts set content_md = ? where id = ?');
db.exec('begin');
for (const post of posts) {
  let md = post.content_md;
  let localChanged = 0;
  md = md.replace(/<img\b([^>]*)>/gi, (whole, attrs) => {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    const width = /\bwidth\s*=\s*["'](\d+)["']/i.exec(attrs)?.[1];
    if (!src || !width || !src.startsWith('/uploads/')) return whole;
    const name = decodeURIComponent(src.replace(/^\/uploads\//, '').split('?')[0]);
    const file = path.join(uploadDir, name);
    if (!fs.existsSync(file)) return whole;
    const real = imageSize(fs.readFileSync(file), path.extname(name).toLowerCase());
    if (!real) return whole;
    const declaredH = /\bheight\s*=\s*["'](\d+)["']/i.exec(attrs)?.[1];
    const w = Math.min(Number(width), real.w);
    const h = Math.round((w * real.h) / real.w);
    if (declaredH && Math.abs(Number(declaredH) - h) <= Math.max(2, h * 0.02)) return whole;
    localChanged += 1;
    let next = attrs;
    next = /\bwidth\s*=/i.test(next)
      ? next.replace(/\bwidth\s*=\s*["'][^"']*["']/i, `width="${w}"`)
      : `${next} width="${w}"`;
    next = /\bheight\s*=/i.test(next)
      ? next.replace(/\bheight\s*=\s*["'][^"']*["']/i, `height="${h}"`)
      : `${next} height="${h}"`;
    return `<img${next}>`;
  });
  if (localChanged > 0) {
    changed += localChanged;
    touched.push(`${post.slug} (${localChanged})`);
    if (!dryRun) update.run(md, post.id);
    else fs.writeFileSync(path.join(root, `artifacts/dryrun-${post.slug}.md`), md);
  }
}
db.exec(dryRun ? 'rollback' : 'commit');

if (!dryRun) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(root, 'backups', `pre-dims-${stamp}.db`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  db.backup(backup).then(() => console.log(`[dims] 备份：${backup}`));
}
console.log(`[dims] ${dryRun ? '（dry-run）' : ''}修正 ${changed} 处，涉及 ${touched.length} 篇`);
if (touched.length) console.log('  ' + touched.join(', '));
