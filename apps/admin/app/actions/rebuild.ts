import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { ApiError, json } from '../http.ts'
import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'

/**
 * POST /api/rebuild —— 手动触发博客静态站重建。
 *
 * 为什么需要它：静态站的 HTML 是在构建时把主题/文章烘焙进去的。admin 里改了
 * 主题或发了文章，dist/ 还是旧的，访客看不到变化。生产上有
 * `gcblog-rebuild.timer` 每 5 分钟兜底，但等人等 5 分钟很别扭 —— 这个端点
 * 让管理端点一下就重建。
 *
 * 实现要点：
 * - **异步**：立刻返回 202，不阻塞请求。构建要 1~3 秒，让 HTTP 干等会超时。
 * - **单飞**：同一时刻只允许一个构建。重复点按钮直接返回「已经在跑了」，
 *   避免并发构建写花 dist/。
 * - **状态可查**：GET /api/rebuild 返回上一轮的 started/finished/ok/log。
 * - 超时兜底：构建超过 5 分钟强杀，防止 node 卡死占住单飞锁。
 */

const BUILD_TIMEOUT_MS = 5 * 60 * 1000
const LOG_TAIL_LINES = 40

interface RebuildState {
  running: boolean
  startedAt: string | null
  finishedAt: string | null
  ok: boolean | null
  exitCode: number | null
  /** 最近一次构建的日志尾部（stdout+stderr 合并，按行保留）。 */
  log: string[]
}

const state: RebuildState = {
  running: false,
  startedAt: null,
  finishedAt: null,
  ok: null,
  exitCode: null,
  log: [],
}

/**
 * 仓库根。
 *
 * 不能靠 `import.meta.dirname` 相对跳 —— 源码跑在 `apps/admin/app/actions/`，
 * 编译产物路径又不同，跳几级很容易错（2026-12-10 实测算出的是 `apps/`）。
 * 改为：环境变量优先，其次问 git。
 */
function repoRoot(): string {
  const fromEnv = process.env.BLOG_REPO_ROOT
  if (fromEnv) return path.resolve(fromEnv)

  // admin 的 cwd 是 apps/admin（npm start -w apps/admin），往上两级就是仓库根
  const fromCwd = path.resolve(process.cwd(), '..', '..')
  if (fs.existsSync(path.join(fromCwd, 'apps/blog/package.json'))) return fromCwd

  throw new ApiError(500, 'repo_missing', {
    message: '无法定位仓库根目录（找不到 apps/blog/package.json）。',
    hint: `尝试过 cwd 上两级：${fromCwd}。请设置环境变量 BLOG_REPO_ROOT 指向仓库根。`,
  })
}

function pushLog(chunk: string): void {
  for (const line of chunk.split('\n')) {
    const trimmed = line.replace(/\r$/, '')
    if (trimmed) state.log.push(trimmed)
  }
  // 只留最后 N 行，避免无限增长
  if (state.log.length > LOG_TAIL_LINES) {
    state.log = state.log.slice(-LOG_TAIL_LINES)
  }
}

/**
 * 环境变量：构建时 blog 需要能访问 admin API。
 *
 * 生产上这些由 systemd 单元（deploy/gcblog-rebuild.service）提供；本地由
 * admin 自己拼一个回环地址。SITE_URL/PUBLIC_API_URL 缺失时构建会直接失败
 * —— 脚本里用 `: "${VAR:?}"` 强制要求，所以这里必须给全。
 */
function buildEnv(): NodeJS.ProcessEnv {
  const port = process.env.ADMIN_PORT ?? '3000'
  return {
    ...process.env,
    BLOG_API_URL: process.env.BLOG_API_URL ?? `http://127.0.0.1:${port}`,
    PUBLIC_API_URL: process.env.PUBLIC_API_URL ?? `http://127.0.0.1:${port}`,
    SITE_URL: process.env.SITE_URL ?? `http://localhost:4321`,
  }
}

/**
 * 构建前自检：确认本进程的摘要接口已带 views 字段（2026-12-11）。
 *
 * 这个检查其实是「自己查自己」——能跑到这里说明 admin 进程是活的。
 * 真正的风险是**代码更新了但进程没重启**，那种情况下这个函数本身
 * 也是旧的，查不到问题。所以校验放在 deploy/precheck-api.sh 里，
 * 由 cron / systemd 那条路径调用；这里只做一次轻量确认，
 * 并把结论写进日志，方便事后排查「为什么阅读数是 0」。
 */
/**
 * 构建前自检：确认摘要接口已带 views 字段（2026-12-11）。
 *
 * 2026-12-14 重写：原来用 execFileSync 起子进程去 fetch，**同步阻塞
 * 主线程最长 8 秒** —— 点「立即重建」后 POST 挂 8 秒才返回，前端
 * 一直停在「重建中…」，用户以为按钮没生效。
 *
 * 而且那次子进程调用在本机环境里根本跑不通（买到 8 秒超时），
 * 每次都记一条「自检未完成」，等于白等。
 *
 * 现在改成：直接用 fetch 异步查一次，失败也不阻断构建 —— 自检的
 * 目的是**留痕**，不是门禁。真正的门禁在 deploy/precheck-api.sh，
 * 那个跑在构建脚本里，阻塞也没关系。
 */
async function assertApiHasViews(): Promise<void> {
  const port = process.env.ADMIN_PORT ?? '3000'
  const api = (process.env.BLOG_API_URL ?? `http://127.0.0.1:${port}`).replace(/\/$/, '')
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3000)
    const res = await fetch(`${api}/api/posts?page=1&limit=1`, { signal: controller.signal })
    clearTimeout(timer)
    if (!res.ok) {
      pushLog(`[rebuild] ⚠ 摘要接口返回 ${res.status}，构建可能产出 0 阅读数`)
      return
    }
    const data = (await res.json()) as { items?: Array<Record<string, unknown>> }
    const items = data.items ?? []
    if (items.length === 0) return
    if (!('views' in items[0])) {
      pushLog(
        '[rebuild] ⚠ 摘要接口没有 views 字段 —— 运行中的 admin 可能是旧代码，' +
          '构建出的卡片会显示 0 阅读。建议先重启 admin。',
      )
    }
  } catch {
    // 自检失败只留痕：不能因为查不到就拦住重建
    pushLog('[rebuild] ⚠ 构建前自检未完成（不影响构建结果）')
  }
}

function startRebuild(): void {
  state.running = true
  state.startedAt = new Date().toISOString()
  state.finishedAt = null
  state.ok = null
  state.exitCode = null
  state.log = []
  // 自检异步跑，**不 await** —— POST 必须立刻返回 202，
  // 否则前端会卡在「重建中…」等自检超时（踩过）。
  void assertApiHasViews()

  const root = repoRoot()
  const child = spawn('npm', ['run', 'build', '-w', 'apps/blog'], {
    cwd: root,
    env: buildEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const timer = setTimeout(() => {
    pushLog(`[rebuild] 超过 ${BUILD_TIMEOUT_MS / 1000}s，强制结束`)
    child.kill('SIGKILL')
  }, BUILD_TIMEOUT_MS)

  child.stdout?.on('data', (buf: Buffer) => pushLog(buf.toString('utf8')))
  child.stderr?.on('data', (buf: Buffer) => pushLog(buf.toString('utf8')))

  child.on('error', (err) => {
    clearTimeout(timer)
    pushLog(`[rebuild] 启动失败: ${err.message}`)
    state.running = false
    state.ok = false
    state.exitCode = -1
    state.finishedAt = new Date().toISOString()
  })

  child.on('close', (code) => {
    clearTimeout(timer)
    state.running = false
    state.exitCode = code
    state.ok = code === 0
    state.finishedAt = new Date().toISOString()
    // 构建成功时顺手更新指纹，让定时器不会因为「指纹没变」重复构建
    if (code === 0) {
      try {
        const stamp = path.join(root, 'apps/blog/dist/.last-build')
        fs.writeFileSync(stamp, state.finishedAt)
      } catch {
        // 指纹写不进去不影响构建结果
      }
    }
    pushLog(`[rebuild] 结束，exit=${code}`)
  })
}

/**
 * 别的地方（比如保存主题）想触发一次重建时用这个。
 *
 * 不 wait、不抛错：调用方只关心「有没有真的开始」。
 * 已经在跑就返回 already_running，避免并发起两个 build 抢 dist。
 */
export function requestRebuild(): 'started' | 'already_running' {
  if (state.running) return 'already_running'
  startRebuild()
  return 'started'
}

/** POST /api/rebuild */
export async function postRebuild(context: RouteContext): Promise<Response> {
  requireAuth(context.request)

  if (state.running) {
    return json({ started: false, reason: 'already_running', state }, 409)
  }

  // 先做一次廉价前置检查：仓库根目录有没有 apps/blog/package.json。
  // repoRoot() 自己会在找不到时抛 repo_missing，这里不用再判一次。
  const root = repoRoot()
  void root

  startRebuild()
  return json({ started: true, state }, 202)
}

/** GET /api/rebuild —— 查状态，前端轮询用。 */
export async function getRebuildStatus(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  return json(state)
}
