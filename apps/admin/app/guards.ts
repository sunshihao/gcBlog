import { ApiError } from './http.ts'

/**
 * 破坏性端点的环境守卫（2026-12-08 事故，bead blog-5lp）。
 *
 * 事故：`tests/theme.test.mjs` 在默认端口 3000 上跑，`POST /api/theme/reset`
 * 把 live 库的 24 个主题键全部清空，快照里连续 5 个 QA 夹具备份。
 *
 * 规则：只有「NODE_ENV 不是 production」且「显式 ADMIN_ALLOW_RESET=1」时才放行。
 * 生产 `.env.admin` / systemd unit 永远不要设置 ADMIN_ALLOW_RESET；
 * 只有 QA 脚本起的临时实例（`*.test.db`）才设置它。
 */
export function resetAllowed(): boolean {
  return process.env.ADMIN_ALLOW_RESET === '1' && process.env.NODE_ENV !== 'production'
}

/**
 * 不允许时抛 403 `reset_disabled`，并打印一行「如何临时开启」的日志。
 * 只允许挂在需要登录的删除类端点上（theme reset / import replace / seed…），
 * 401 鉴权必须仍然先于本检查，保持 SPEC 的错误码契约。
 */
export function assertResetAllowed(op: string): void {
  if (resetAllowed()) return

  const reason =
    process.env.NODE_ENV === 'production'
      ? 'NODE_ENV=production 下永久禁用'
      : '未设置 ADMIN_ALLOW_RESET=1'
  console.warn(
    `[admin] ${op} 已禁用（403 reset_disabled）：${reason}。` +
      '本地临时开启：ADMIN_ALLOW_RESET=1 重启 admin（仅限 *.test.db 临时库）；生产环境不要设置该变量。',
  )
  throw new ApiError(403, 'reset_disabled')
}
