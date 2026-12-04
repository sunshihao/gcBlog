#!/usr/bin/env node
/**
 * Build-time uploads sync (bead blog-c60).
 *
 * Post bodies reference images as `/uploads/xxx` (root-relative, see
 * docs/SPEC.md §8.2). Those files live in `apps/admin/data/uploads`, which the
 * static blog cannot serve on its own — on `astro preview` a body image would
 * 404. Before `astro build`/`astro dev` we mirror the directory into
 * `apps/blog/public/uploads`, and Astro copies `public/` into the build (and
 * serves it in dev).
 *
 * The copy is incremental: a file is skipped when the destination exists and
 * already has the same size, so repeated builds stay cheap. Missing source
 * (fresh clone without admin data) only prints a note — the build itself
 * already fails fast when the API is unreachable.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../../..');
const source = path.join(repoRoot, 'apps/admin/data/uploads');
const dest = path.resolve(scriptDir, '../public/uploads');

function walk(dir, relative = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = relative ? path.join(relative, entry.name) : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(abs, rel));
    else if (entry.isFile()) files.push(rel);
  }
  return files;
}

if (!fs.existsSync(source)) {
  console.log(`[sync-uploads] no ${path.relative(repoRoot, source)} — skipping (API build will report its own error)`);
  process.exit(0);
}

let copied = 0;
let skipped = 0;
const files = walk(source);

for (const rel of files) {
  const from = path.join(source, rel);
  const to = path.join(dest, rel);
  try {
    const target = fs.statSync(to);
    if (target.isFile() && target.size === fs.statSync(from).size) {
      skipped += 1;
      continue;
    }
  } catch {
    /* destination missing — copy below */
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  copied += 1;
}

console.log(
  `[sync-uploads] ${path.relative(repoRoot, source)} -> ${path.relative(repoRoot, dest)}: ${copied} copied, ${skipped} unchanged`,
);
