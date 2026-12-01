import * as esbuild from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const adminRoot = fileURLToPath(new URL('..', import.meta.url))
const outdir = path.join(adminRoot, 'dist', 'client')

fs.rmSync(outdir, { recursive: true, force: true })

await esbuild.build({
  absWorkingDir: adminRoot,
  entryPoints: ['client/main.tsx'],
  outdir,
  entryNames: 'app',
  bundle: true,
  minify: true,
  sourcemap: false,
  target: ['es2022'],
  jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  logLevel: 'info',
})

const bundlePath = path.join(outdir, 'app.js')
const bytes = fs.statSync(bundlePath).size
console.log(`[admin] client bundle: ${(bytes / 1024).toFixed(1)} KB → ${bundlePath}`)
