import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * 纹理样式（`--tex-*` 那段）是构建期按主题生成的一段 CSS，体积约 314KB，
 * 其中绝大部分是 4 层 SVG data-URI。它原先以 `<style is:inline>` 直接塞进
 * 每个页面的 `<head>`，而页面响应是 `Cache-Control: no-cache`，于是每次翻页
 * 都要重下同一段字节（gzip 后约 99KB）。
 *
 * 这里把它落到一个按内容哈希命名的静态文件，页面只留一个 `<link>`：
 * 首次访问照常下载一次，之后所有页面（本站所有页共用同一个哈希）全部命中缓存。
 *
 * 返回值是站内 URL；写盘失败时返回 null，由调用方退回内联，保证不会因为
 * 只读文件系统或权限问题把纹理弄丢。
 */
const DIR = '_tex';

function appRoot(): string {
  // `astro build` 与 `astro dev` 的 cwd 都是 apps/blog，但为了不被 npm workspaces
  // 从根目录拉起的情况坑到，向上找到带 astro.config.mjs 与 public/ 的那一层。
  let dir = process.cwd();
  for (let i = 0; i < 4; i += 1) {
    if (existsSync(join(dir, 'astro.config.mjs')) && existsSync(join(dir, 'public'))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return process.cwd();
}

export function emitTextureCss(css: string): string | null {
  if (!css) return null;
  const hash = createHash('sha1').update(css).digest('hex').slice(0, 10);
  const name = `texture-${hash}.css`;
  // public/ 供 dev 与构建复制使用；dist/ 直接落盘，避免依赖 public 的复制时序。
  const targets = [join(appRoot(), 'public', DIR), join(appRoot(), 'dist', DIR)];
  let written = 0;

  for (const dir of targets) {
    try {
      mkdirSync(dir, { recursive: true });
      // 主题反复调整时只保留当前哈希，其余删掉，避免目录里堆一堆历史大文件。
      for (const entry of readdirSync(dir)) {
        if (entry !== name && entry.startsWith('texture-') && entry.endsWith('.css')) {
          rmSync(join(dir, entry), { force: true });
        }
      }
      const file = join(dir, name);
      if (!existsSync(file)) writeFileSync(file, css);
      written += 1;
    } catch {
      /* 只读环境：交给调用方回退内联 */
    }
  }

  return written === targets.length ? `/${DIR}/${name}` : null;
}
