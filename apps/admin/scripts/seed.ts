/**
 * 种子数据：3 篇已发布（含代码块、图片、带 TOC 的长文）+ 1 篇草稿
 * + 2 个标签 + 2 条已审核评论（SPEC §7）。
 *
 * 运行：DB_PATH=apps/admin/data/scratch.test.db npm run seed -w apps/admin -- --yes
 * 首次初始化（目标库不存在或业务表全空）：直接 `npm run seed -w apps/admin` 即可
 *（README 快速开始的原样命令，SPEC §8.7）。
 * 破坏性：会清空博客业务表后重新写入；已有数据的库必须显式 --yes，
 * 非 `.test.db` 库还必须再加 --force-prod。
 * 执行前会对已存在的目标库自动生成 `pre-seed-<ts>.db` 快照（保留 5 份）。
 */
import fs from 'node:fs'

import { excerptFrom, readingTime, slugify, UNCATEGORIZED_CATEGORY } from '@gascity/shared'
import Database from 'better-sqlite3'

import { dbPath, getDb, nowIso } from '../app/db.ts'
import { ensureTag, setPostTags } from '../app/repo/posts.ts'
import { renderRichText } from '../app/richtext.ts'
import { ensureCategory } from '../app/repo/taxonomy.ts'
import { preOpSnapshot } from '../app/snapshots.ts'

interface SeedPost {
  slug: string
  title: string
  content_md: string
  status: 'draft' | 'published'
  featured: boolean
  author: string
  published_at: string | null
  tags: string[]
}

const DATA_IMAGE =
  'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20640%20320%22%3E%3Crect%20width%3D%22640%22%20height%3D%22320%22%20rx%3D%2224%22%20fill%3D%22%231f2937%22%2F%3E%3Ctext%20x%3D%22320%22%20y%3D%22148%22%20fill%3D%22%23f8fafc%22%20font-family%3D%22monospace%22%20font-size%3D%2230%22%20text-anchor%3D%22middle%22%3ERemix%203%20%2B%20SQLite%3C%2Ftext%3E%3Ctext%20x%3D%22320%22%20y%3D%22196%22%20fill%3D%22%23f59e0b%22%20font-family%3D%22monospace%22%20font-size%3D%2220%22%20text-anchor%3D%22middle%22%3EHTTP%20in%20%2F%20JSON%20out%3C%2Ftext%3E%3C%2Fsvg%3E'

const postOne = [
  '# 你好，Remix 3',
  '',
  '> 这是一篇种子文章，用来验证从 SQLite 到 JSON API、再到静态博客的完整链路。',
  '',
  'Remix 3 是一次彻底的重新出发：它不再依赖 React，而是带着自己的组件运行时、路由、数据校验与测试工具回到 Web 标准本身。对一个小型博客来说，这意味着更少的依赖、更清晰的请求边界。',
  '',
  '## 为什么是 Remix 3',
  '',
  '博客的后端只需要做三件事：读 SQLite、返回 JSON、保护写操作。Remix 3 的 `fetch-router` 把这件事压缩成了几十行代码：',
  '',
  '```ts',
  "import { createRouter } from 'remix/router'",
  '',
  'const router = createRouter()',
  '',
  "router.get('/api/posts', () => Response.json({ items: [] }))",
  '```',
  '',
  '没有构建期魔法，没有隐式数据加载。路由表就是普通的 TypeScript 对象，测试时直接 `fetch()` 即可。',
  '',
  '## 数据与表单',
  '',
  'SQLite 是单人博客最合适的数据层：一个文件、零运维、事务可靠。我们只维护一套 SQL 迁移，管理端与博客端共享同一份契约。',
  '',
  '- 文章：`posts` 表保存 Markdown 原文与派生字段',
  '- 标签：`tags` + `post_tags` 多对多',
  '- 互动：评论、点赞、按天浏览量各自独立',
  '',
  '## 小结',
  '',
  '工具应该消失在写作背后。数据库、API 与页面各司其职，内容才是这个站点唯一的主角。',
  '',
].join('\n')

const postTwo = [
  '# SQLite 就够用了：博客的数据层设计',
  '',
  `![Remix 3 与 SQLite 的请求路径](${DATA_IMAGE})`,
  '',
  '很多博客项目一上来就引入 Postgres 和 ORM，最后发现每天只有几十次查询。对个人站点而言，SQLite 的可靠性、备份便利性与零运维成本几乎没有对手。',
  '',
  '## 一次请求的路径',
  '',
  '浏览器请求文章列表，Remix 路由读取 SQLite，返回 JSON；Astro 在构建期把这些 JSON 落成静态 HTML。运行时没有数据库，也没有服务端渲染。',
  '',
  '```sql',
  'SELECT p.id, p.slug, p.title, p.published_at',
  'FROM posts p',
  "WHERE p.status = 'published'",
  'ORDER BY p.published_at DESC',
  'LIMIT 10 OFFSET 0;',
  '```',
  '',
  '## 迁移与种子',
  '',
  '迁移文件按文件名排序执行，执行记录写入 `_migrations`。种子脚本负责生成一篇带代码块的文章、一篇带图片的文章和一篇长文，保证博客端在空环境下也能完成构建。',
  '',
  '## 取舍',
  '',
  'SQLite 的写入是串行的，但博客的写入频率极低；读取则受益于页缓存。真正需要担心的是备份：定期复制 `blog.db` 与 `uploads/` 目录即可。',
  '',
].join('\n')

const postThree = [
  '# 用 Markdown 写长文：结构、节奏与可读性',
  '',
  '长文难写，往往不是因为没有内容，而是因为结构松散。Markdown 只提供很少的语法，但足够搭出一篇有呼吸感的文章。',
  '',
  '## 一、先搭骨架，再填血肉',
  '',
  '### 1.1 标题层级',
  '',
  '一级标题只出现一次，二级标题是章节，三级标题是章节内的分组。不要为了视觉大小而跳级，目录与无障碍导航都依赖层级。',
  '',
  '### 1.2 每节一个中心',
  '',
  '每节只回答一个问题。如果一节里出现了两个"但是"，通常意味着它应该拆成两节。',
  '',
  '## 二、段落与节奏',
  '',
  '### 2.1 一段只做一件事',
  '',
  '移动端屏幕上，超过五行的段落会让人失去耐心。把长段落拆开，用空行制造呼吸。',
  '',
  '### 2.2 列表的边界',
  '',
  '列表适合并列项，不适合论证。连续的列表会让文章看起来像说明书；需要解释因果时，回到段落。',
  '',
  '## 三、代码块的礼仪',
  '',
  '代码块要能独立阅读：标注语言、去掉无关的日志、保留关键注释。',
  '',
  '```ts',
  'export function readingTime(contentMd: string): number {',
  '  const units = countWords(contentMd)',
  '  return Math.max(1, Math.ceil(units / 200))',
  '}',
  '```',
  '',
  '行内代码用于命令、字段名与文件名，例如 `npm run seed -w apps/admin`。不要用它做强调。',
  '',
  '## 四、链接与图片',
  '',
  '链接文字要能独立表达含义，避免"点击这里"。图片必须有 alt 文本，既是无障碍要求，也是图片加载失败时的兜底。',
  '',
  '## 五、发布前的清单',
  '',
  '- 通读一遍，删掉所有"显然""众所周知"',
  '- 检查标题层级是否连续',
  '- 检查每个代码块是否能运行',
  '- 确认摘要能在两行内说清文章价值',
  '- 预览一次移动端排版',
  '',
  '## 六、结语',
  '',
  '写作是思考的显影。Markdown 的价值不在于语法，而在于它逼你把结构想清楚：先有骨架，再有句子。',
  '',
].join('\n')

const posts: SeedPost[] = [
  {
    slug: 'hello-remix-3',
    title: '你好，Remix 3',
    content_md: postOne,
    status: 'published',
    featured: true,
    author: 'Gas City Blog',
    published_at: '2026-11-02T08:30:00.000Z',
    tags: ['Remix'],
  },
  {
    slug: 'sqlite-is-enough',
    title: 'SQLite 就够用了：博客的数据层设计',
    content_md: postTwo,
    status: 'published',
    featured: false,
    author: 'Gas City Blog',
    published_at: '2026-11-18T10:00:00.000Z',
    tags: ['SQLite', 'Remix'],
  },
  {
    slug: 'markdown-longform-guide',
    title: '用 Markdown 写长文：结构、节奏与可读性',
    content_md: postThree,
    status: 'published',
    featured: false,
    author: 'Gas City Blog',
    published_at: '2026-11-28T02:15:00.000Z',
    tags: ['Remix'],
  },
  {
    slug: 'draft-next-post',
    title: '下一篇文章（草稿）',
    content_md: [
      '# 下一篇文章',
      '',
      '这是一篇草稿，用来验证管理端「草稿」筛选与博客端不可见。',
      '',
      '## 待办',
      '',
      '- 补充示例代码',
      '- 选择封面图',
      '- 校对链接',
      '',
    ].join('\n'),
    status: 'draft',
    featured: false,
    author: 'Gas City Blog',
    published_at: null,
    tags: ['SQLite'],
  },
]

// 破坏性操作保护（SPEC §7 / 2026-12-05 事故复盘）：
// 1. 首次初始化（目标库不存在、0 字节，或业务表全空）放行，无需 --yes——
//    README 快速开始的 `npm run seed -w apps/admin` 必须逐字可跑（SPEC §8.7）；
// 2. 覆盖已有数据必须显式 --yes；
// 3. 已有数据的非 `.test.db` 库还必须再加 --force-prod。
// 检查都在打开数据库之前完成，失败时目标库不会被触碰。
const seedArgs = process.argv.slice(2)
const confirmed = seedArgs.includes('--yes') || seedArgs.includes('-y')
const forceProd = seedArgs.includes('--force-prod')

/** 会被下方 seed 事务清空的业务表（与 DELETE 列表保持一致）。 */
const SEED_MANAGED_TABLES = [
  'posts',
  'tags',
  'categories',
  'post_tags',
  'comments',
  'guestbook',
  'reactions',
  'views',
  'settings',
] as const

/**
 * 目标库是否为「首次初始化」：文件不存在、0 字节、没有 posts 表，或上述业务表全空。
 * 只读探测，不创建/修改目标库。
 */
function isFirstRunTarget(): boolean {
  if (!fs.existsSync(dbPath)) return true
  try {
    if (fs.statSync(dbPath).size === 0) return true
    const probe = new Database(dbPath, { readonly: true, fileMustExist: true })
    try {
      const tables = new Set(
        (
          probe
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all() as Array<{ name: string }>
        ).map((row) => row.name),
      )
      for (const table of SEED_MANAGED_TABLES) {
        if (!tables.has(table)) continue
        if (table === 'categories') {
          // 迁移 0004 预置保留分类 uncategorized（seed 自己也会重建），不算用户数据。
          if (probe.prepare("SELECT 1 FROM categories WHERE slug <> 'uncategorized' LIMIT 1").get()) {
            return false
          }
          continue
        }
        if (probe.prepare(`SELECT 1 FROM "${table}" LIMIT 1`).get()) return false
      }
      return true
    } finally {
      probe.close()
    }
  } catch {
    // 打不开（权限/损坏/被占用）：按已有数据处理，交给下方守卫拒绝。
    return false
  }
}

const firstRun = isFirstRunTarget()

if (!confirmed && !firstRun) {
  console.error(
    [
      '',
      '[admin] seed 已拒绝执行：会清空 posts / categories / tags / comments / guestbook /',
      '        reactions / views / settings，然后重建种子数据。',
      `        目标库已有数据：${dbPath}`,
      '',
      '  确认目标是独立测试库后，追加 --yes 再运行：',
      '    DB_PATH=apps/admin/data/scratch.test.db npm run seed -w apps/admin -- --yes',
      '',
      '  全新/空库首次初始化无需 --yes：直接 npm run seed -w apps/admin（README 快速开始）。',
      '',
    ].join('\n'),
  )
  process.exit(1)
}
if (!dbPath.endsWith('.test.db') && !forceProd && !firstRun) {
  console.error(
    [
      '',
      '[admin] seed 已拒绝执行：DB_PATH 不是独立测试库（必须以 .test.db 结尾）。',
      `        目标库：${dbPath}`,
      '',
      '  破坏性测试请改用测试库：',
      '    DB_PATH=apps/admin/data/scratch.test.db npm run seed -w apps/admin -- --yes',
      '',
      '  确需覆盖生产库时，必须同时追加 --yes --force-prod（危险：会清空全部内容）：',
      `    DB_PATH=${dbPath} npm run seed -w apps/admin -- --yes --force-prod`,
      '',
    ].join('\n'),
  )
  process.exit(2)
}
if (!dbPath.endsWith('.test.db') && forceProd) {
  console.warn('!'.repeat(78))
  console.warn('[admin] --force-prod：目标不是 .test.db，仍会清空 posts/settings/categories…')
  console.warn(`[admin] 目标库：${dbPath}`)
  console.warn('[admin] 已生成 pre-seed 快照；出现问题可从快照恢复。')
  console.warn('!'.repeat(78))
}
if (firstRun && !confirmed) {
  console.log('[admin] 首次初始化：目标库为空，跳过 --yes 确认（SPEC §8.7）。')
}

const snapshot = await preOpSnapshot('seed')
if (snapshot) console.log(`[admin] 快照：${snapshot.file}（${snapshot.bytes} bytes）`)

const db = getDb()

const insertPost = db.prepare(
  `INSERT INTO posts
     (slug, title, excerpt, content_md, cover_url, status, featured, author,
      published_at, created_at, updated_at, reading_minutes, category_id)
   VALUES
     (@slug, @title, @excerpt, @content_md, NULL, @status, @featured, @author,
      @published_at, @created_at, @updated_at, @reading_minutes, @category_id)`,
)

const insertComment = db.prepare(
  `INSERT INTO comments (post_id, author, email, body, body_html, status, created_at, ip_hash)
   VALUES (?, ?, NULL, ?, ?, 'approved', ?, NULL)`,
)

db.transaction(() => {
  db.exec(`
    DELETE FROM post_tags;
    DELETE FROM comments;
    DELETE FROM guestbook;
    DELETE FROM reactions;
    DELETE FROM views;
    DELETE FROM posts;
    DELETE FROM tags;
    DELETE FROM categories;
    DELETE FROM settings;
  `)
  try {
    db.exec('DELETE FROM sqlite_sequence')
  } catch {
    // 没有 AUTOINCREMENT 记录时忽略
  }

  // 保留分类 + 按每篇文章第一个标签建同名分类（与 0004 迁移的回填规则一致）。
  ensureCategory(UNCATEGORIZED_CATEGORY, '未分类', 1_000_000)

  for (const post of posts) {
    const timestamp = post.published_at ?? nowIso()
    const firstTag = post.tags[0]
    const categoryId = firstTag
      ? ensureCategory(slugify(firstTag), firstTag)
      : ensureCategory(UNCATEGORIZED_CATEGORY, '未分类', 1_000_000)

    const result = insertPost.run({
      slug: post.slug,
      title: post.title,
      excerpt: excerptFrom(post.content_md, 160),
      content_md: post.content_md,
      status: post.status,
      featured: post.featured ? 1 : 0,
      author: post.author,
      published_at: post.published_at,
      created_at: timestamp,
      updated_at: timestamp,
      reading_minutes: readingTime(post.content_md),
      category_id: categoryId,
    })
    setPostTags(Number(result.lastInsertRowid), post.tags)
  }

  const hello = db.prepare('SELECT id FROM posts WHERE slug = ?').get('hello-remix-3') as {
    id: number
  }
  const commentOne = '很喜欢这篇对 Remix 3 的梳理，尤其是路由表即代码的部分。'
  const commentTwo = 'SQLite + 静态站点这个组合很务实，期待后续讲讲搜索的实现。'
  insertComment.run(
    hello.id,
    '小明',
    commentOne,
    renderRichText(commentOne).html,
    '2026-11-06T12:00:00.000Z',
  )
  insertComment.run(
    hello.id,
    'Ada',
    commentTwo,
    renderRichText(commentTwo).html,
    '2026-11-07T01:30:00.000Z',
  )

  // 确保两个标签都存在（即使某篇文章被手动改过标签）。
  ensureTag('Remix')
  ensureTag('SQLite')
})()

const counts = {
  posts: (db.prepare('SELECT COUNT(*) AS c FROM posts').get() as { c: number }).c,
  tags: (db.prepare('SELECT COUNT(*) AS c FROM tags').get() as { c: number }).c,
  categories: (db.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }).c,
  comments: (db.prepare('SELECT COUNT(*) AS c FROM comments').get() as { c: number }).c,
}

console.log(
  `[admin] seed complete: ${counts.posts} posts (3 published + 1 draft), ${counts.tags} tags, ` +
    `${counts.categories} categories, ${counts.comments} approved comments`,
)
