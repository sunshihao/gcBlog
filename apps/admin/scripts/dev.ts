import * as esbuild from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const adminRoot = fileURLToPath(new URL('..', import.meta.url))

const context = await esbuild.context({
  absWorkingDir: adminRoot,
  entryPoints: ['client/main.tsx'],
  outdir: path.join(adminRoot, 'dist', 'client'),
  entryNames: 'app',
  bundle: true,
  minify: false,
  sourcemap: 'inline',
  target: ['es2022'],
  jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': '"development"',
  },
  logLevel: 'info',
})

await context.watch()
console.log('[admin] client bundle watching (client/**)')

// 启动服务端；esbuild watch 与 http server 同进程存活。
await import('../server.ts')
