/**
 * 路由处理器用到的最小请求上下文。remix/router 的 RequestContext 是它的超集，
 * 因此该形状既方便单元测试，也能直接注册到 router。
 */
export interface RouteContext {
  request: Request
  url: URL
  method: string
  params: Record<string, string>
}
