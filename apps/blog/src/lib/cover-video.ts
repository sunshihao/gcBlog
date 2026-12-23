/**
 * 封面视频的「可直接上网」变体（2026-12-15）。
 *
 * 一个用户上传的封面视频，通常会踩三个坑：
 *
 * 1. **循环停顿** —— Chrome 在 `loop` 回到开头时会重建音频解码器，
 *    带 AAC 的 mp4 每循环一次要停 300~580ms（实测同一文件：带音轨
 *    576ms，去音轨 57~91ms）。封面视频本来就是 `muted` 的装饰，
 *    音轨一点用都没有。
 * 2. **体积** —— 生成的视频动辄 1.5~2Mbps，首屏直接拖慢。720p60 的
 *    装饰性背景压到 720p30 肉眼几乎无差，体积能砍一半。
 * 3. **首帧** —— 视频要下到能解码才出画面，白屏/黑块很明显。
 *    抽一张 poster，首屏立刻有内容。
 *
 * 所以构建时产出三件：`-loop.mp4`（桌面）、`-loop-sm.mp4`（移动）、
 * `-loop.jpg`（poster）。全部按 mtime 缓存，源文件没变就不重跑。
 *
 * 任何一步失败（没 ffmpeg / 非 mp4 / 外链）都回退原文件 ——
 * 宁可慢一点，也不能因为优化把图弄没了。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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

/**
 * 编码参数。改这里会自动换文件名（见 SIG），旧产物自然失效 ——
 * 只靠 mtime 判断的话，调了参数但文件还在，会一直复用旧的（踩过）。
 */
const DESKTOP = { width: 1920, fps: 24, crf: 27 } as const;
const MOBILE = { width: 800, fps: 24, crf: 28 } as const;
const POSTER = { q: 6 } as const;

/** 参数指纹，6 位足够。 */
const SIG = createHash('sha1')
  .update(JSON.stringify({ DESKTOP, MOBILE, POSTER }))
  .digest('hex')
  .slice(0, 6);

export interface CoverVideoAssets {
  /** 桌面用：≤1920 宽（不放大）、24fps、无音轨、faststart。 */
  src: string;
  /** 移动/省流量用：≤800 宽 24fps，约为桌面版的 1/3。 */
  mobileSrc: string;
  /** 首帧截图；拿不到就是 null（页面退回没有 poster）。 */
  poster: string | null;
  /**
   * 高分辨率原片（2026-12-22）：同一目录下按命名约定查找
   * `原名#2k.mp4` / `原名#4k.mp4`，存在才给出 URL，否则 null。
   * 2K 及以上显示器由前端按物理分辨率选用，找不到就回退 src。
   */
  src2k: string | null;
  src4k: string | null;
}

let ffmpegAvailable: boolean | null = null;
function hasFfmpeg(): boolean {
  if (ffmpegAvailable !== null) return ffmpegAvailable;
  const probe = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  ffmpegAvailable = probe.status === 0;
  return ffmpegAvailable;
}

/** `x.mp4` → `x-web-<SIG>.mp4` / `x-web-<SIG>-sm.mp4` / `x-web-<SIG>.jpg`。 */
function variantsOf(file: string) {
  const base = file.slice(0, file.length - path.extname(file).length);
  return {
    desktop: `${base}-web-${SIG}.mp4`,
    mobile: `${base}-web-${SIG}-sm.mp4`,
    poster: `${base}-web-${SIG}.jpg`,
  };
}

/** 变体不比源文件旧就不用重跑 —— 构建很频繁，ffmpeg 一次要 2~3 秒。 */
function isFresh(variant: string, source: string): boolean {
  if (!existsSync(variant)) return false;
  return statSync(variant).mtimeMs >= statSync(source).mtimeMs;
}

/**
 * 编码完验一遍：能不能读出时长。
 *
 * 踩过 —— 一次构建产出过带两个 `moov` 的坏文件，ffmpeg 退出码还是 0，
 * 浏览器只会在 readyState=1 上卡住，页面看着像「视频不播」。
 * 宁可回退原文件，也不要把坏字节推上去。
 */
function probeOk(file: string): boolean {
  const res = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { stdio: 'pipe' },
  );
  const out = res.stdout?.toString().trim() ?? '';
  return res.status === 0 && Number.parseFloat(out) > 0;
}

function runFfmpeg(args: string[]): boolean {
  const res = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' });
  if (res.status !== 0) {
    console.warn('[cover-video] ffmpeg 失败:', res.stderr?.toString().slice(0, 300));
    return false;
  }
  return true;
}

/** 按 `/uploads/xxx.mp4` 生成/复用三件套；不适用时全部回退原地址。 */
export function coverVideoAssets(value: string): CoverVideoAssets {
  const fallback: CoverVideoAssets = {
    src: value,
    mobileSrc: value,
    poster: null,
    src2k: null,
    src4k: null,
  };

  if (!/^\/uploads\//i.test(value)) return fallback;
  if (!uploadsDir) return fallback;

  const rel = decodeURIComponent(value.replace(/^\/uploads\//i, ''));
  // 防穿越：只接受 uploads 目录下的一层文件名
  if (rel.includes('/') || rel.includes('\\') || rel === '..') return fallback;
  // 只处理 mp4：webm/ogv 的容器和编码差异大，别自作主张
  if (path.extname(rel).toLowerCase() !== '.mp4') return fallback;

  const source = path.join(uploadsDir, rel);
  if (!existsSync(source)) return fallback;

  // 高分辨率版本：`原名#2k.mp4` / `原名#4k.mp4`（# 在扩展名之前）。
  // 只按这个约定找，找不到就是 null，前端回退原片（不主动重编码，
  // 2K/4K 原片本来就是给大屏用的，再压成 1280 就失去意义了）。
  const relExt = path.extname(rel);
  const relBase = rel.slice(0, rel.length - relExt.length);
  const hiResUrl = (tag: string): string | null => {
    const name = `${relBase}${tag}${relExt}`;
    return existsSync(path.join(uploadsDir, name)) ? `/uploads/${encodeURIComponent(name)}` : null;
  };
  const src2k = hiResUrl('#2k');
  const src4k = hiResUrl('#4k');

  const names = variantsOf(rel);
  const toUrl = (name: string) => `/uploads/${encodeURIComponent(name)}`;

  const desktopPath = path.join(uploadsDir, names.desktop);
  const mobilePath = path.join(uploadsDir, names.mobile);
  const posterPath = path.join(uploadsDir, names.poster);

  const needDesktop = !isFresh(desktopPath, source);
  const needMobile = !isFresh(mobilePath, source);
  const needPoster = !isFresh(posterPath, source);

  if (needDesktop || needMobile || needPoster) {
    if (!hasFfmpeg()) {
      // 没有 ffmpeg 就整体回退：只做一半会让页面指向不存在的文件
      console.warn('[cover-video] 没装 ffmpeg，封面视频跳过优化（更重、循环有停顿）');
      return { ...fallback, src2k, src4k };
    }

    // 桌面：不超过 1920 宽（不放大；旧版 1280 在 1440/1920 屏上发虚），24fps，CRF 27
    if (needDesktop) {
      const ok = runFfmpeg([
        '-i', source,
        '-an',
        '-vf', `scale='min(${DESKTOP.width},iw)':-2`,
        '-r', String(DESKTOP.fps),
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', String(DESKTOP.crf),
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        desktopPath,
      ]);
      if (!ok) return fallback;
      // 坏文件重试一次，还不行就整个回退（见 probeOk 注释）
      if (!probeOk(desktopPath)) {
        console.warn('[cover-video] 桌面版产物质检不过，重试一次');
        const retry = runFfmpeg([
          '-i', source,
          '-an',
          '-vf', `scale='min(${DESKTOP.width},iw)':-2`,
          '-r', String(DESKTOP.fps),
          '-c:v', 'libx264',
          '-preset', 'medium',
          '-crf', String(DESKTOP.crf),
          '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart',
          desktopPath,
        ]);
        if (!retry || !probeOk(desktopPath)) return fallback;
      }
    }

    // 移动：800 宽 24fps CRF28（实测 248KB；640 宽会明显发软）
    if (needMobile) {
      const ok = runFfmpeg([
        '-i', source,
        '-an',
        '-vf', `scale='min(${MOBILE.width},iw)':-2`,
        '-r', String(MOBILE.fps),
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', String(MOBILE.crf),
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        mobilePath,
      ]);
      if (!ok || !probeOk(mobilePath)) return fallback;
    }

    // poster：第 0.2 秒抽一帧。这个 ffmpeg 没编 libwebp，用 JPEG。
    if (needPoster) {
      const ok = runFfmpeg([
        '-ss', '0.2',
        '-i', source,
        '-frames:v', '1',
        '-vf', `scale='min(${DESKTOP.width},iw)':-2`,
        '-q:v', String(POSTER.q),
        posterPath,
      ]);
      // poster 失败不致命：没有它只是首屏闪一下
      if (!ok) console.warn('[cover-video] poster 生成失败，继续');
    }
  }

  return {
    src: toUrl(names.desktop),
    mobileSrc: toUrl(names.mobile),
    poster: existsSync(posterPath) ? toUrl(names.poster) : null,
    src2k,
    src4k,
  };
}
