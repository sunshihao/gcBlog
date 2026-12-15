/**
 * 封面视频的「循环友好」变体（2026-12-15）。
 *
 * 为什么需要这个：Chrome 在 `loop` 回到开头时会重建音频解码器，
 * 带 AAC 音轨的 mp4 每循环一次要停 300~580ms（实测同一文件：
 * 带音轨 576ms，去掉音轨 57~91ms，约等于一帧）。
 * 而封面视频是 `muted` 的装饰，音轨本来就听不到。
 *
 * 所以：封面用的视频自动产出一份 `-loop.mp4`（去音轨 + faststart），
 * 页面引用变体；生成失败/没有 ffmpeg 就回退原文件，不影响出图。
 *
 * 只对 `/uploads/` 下的本地文件做处理 —— 外链视频无从下手。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * 找 admin 的 uploads 目录。
 *
 * 不能用 `import.meta.dirname` —— Vite 打包后它指向构建产物目录，
 * 结果是文件被写到 `apps/blog/dist/uploads/`，页面还是引用原文件（踩过）。
 * 改成从 cwd 向上找：`npm run build -w apps/blog` 的 cwd 是 apps/blog，
 * 直接 `node` 跑脚本时是仓库根，两种都能命中。
 */
function locateUploadsDir(): string | null {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(dir, 'apps/admin/data/uploads');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const uploadsDir = locateUploadsDir();

/** 变体文件名：`x.mp4` → `x-loop.mp4`。 */
function variantPathOf(file: string): string {
  const ext = path.extname(file);
  return `${file.slice(0, file.length - ext.length)}-loop${ext}`;
}

let ffmpegAvailable: boolean | null = null;
function hasFfmpeg(): boolean {
  if (ffmpegAvailable !== null) return ffmpegAvailable;
  const probe = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  ffmpegAvailable = probe.status === 0;
  return ffmpegAvailable;
}

/**
 * 传入 `/uploads/xxx.mp4`，返回可以拿去播放的 URL 路径。
 *
 * - 不是本地 mp4 → 原样返回
 * - 变体已存在且不比原文件旧 → 用变体
 * - 否则尝试生成；生成不出来就原样返回
 */
export function loopFriendlyVideo(value: string): string {
  if (!/^\/uploads\//i.test(value)) return value;
  if (!uploadsDir) return value;

  const rel = decodeURIComponent(value.replace(/^\/uploads\//i, ''));
  // 防穿越：只接受 uploads 目录下的一层文件名
  if (rel.includes('/') || rel.includes('\\') || rel === '..') return value;

  const source = path.join(uploadsDir, rel);

  // 只处理 mp4：webm/ogv 的容器里音轨行为不同，别自作主张
  if (path.extname(rel).toLowerCase() !== '.mp4') return value;
  if (!existsSync(source)) return value;

  const variant = path.join(uploadsDir, variantPathOf(rel));
  const variantUrl = `/uploads/${encodeURIComponent(variantPathOf(rel))}`;

  // 变体比源文件新就直接用，构建不用每次重跑 ffmpeg
  if (existsSync(variant) && statSync(variant).mtimeMs >= statSync(source).mtimeMs) {
    return variantUrl;
  }

  if (!hasFfmpeg()) {
    console.warn('[cover-video] 没装 ffmpeg，封面视频回退原文件（循环会有停顿）');
    return value;
  }

  // -c:v copy：不重编码，只重封装 + 丢音轨，2MB 的文件约 100ms
  const res = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-y', '-i', source, '-an', '-c:v', 'copy', '-movflags', '+faststart', variant],
    { stdio: 'pipe' },
  );

  if (res.status !== 0 || !existsSync(variant)) {
    console.warn('[cover-video] 生成循环变体失败，回退原文件:', res.stderr?.toString().slice(0, 200));
    return value;
  }

  return variantUrl;
}
