# 管理端监控与恢复（MONITORING）

配套 [`README.md`](README.md) 的「三条铁律」，面向值守与事故恢复。

## 启动自检

`npm run start -w apps/admin` 启动时会打印：

```text
[admin] listening on http://127.0.0.1:3000
[admin] DB: /Users/ssh/HermesWorkspace/projects/gascity/apps/admin/data/blog.db
[admin] data: posts=47 published=46
[admin] uploads: /Users/ssh/HermesWorkspace/projects/gascity/apps/admin/data/uploads
```

- `DB:` 是**绝对路径**。先确认它指向预期的库，而不是测试库或临时库。
- `data:` 是当前 `posts` / `published` 数。生产库文章数骤降（例如 47 → 0/4）说明库被
  seed 或误删，先停写再恢复。
- 启动日志里出现 `posts=0` 而库里本应有文章时，不要继续发布/导入，按下方步骤处理。

## 三条铁律

1. **生产库禁跑 seed。** seed 只接受 `*.test.db`；覆盖生产库必须 `--yes --force-prod`
   同时给出（先确认有最新快照）。
2. **破坏性验证必须 `DB_PATH=*.test.db`。** 测试库 + 独立端口，绝不指向
   `apps/admin/data/blog.db`。自 2026-12-08（bead blog-5lp）起另有两道代码防线：
   `POST /api/theme/reset` 未设 `ADMIN_ALLOW_RESET=1` 时返回 `403 reset_disabled`
   （库不变，生产 `.env.admin` 永远不设该变量）；`tests/helpers.mjs` 缺少
   `ADMIN_BASE_URL` 或指向 3000 而未设 `ALLOW_LIVE_DB=1` 时直接退出，不发任何请求。
3. **出现数据异常先用 `backups/history/` 里最近的快照恢复。** 没有合适的历史快照时，
   用 `apps/admin/data/pre-<op>-<ts>.db` 自动快照。

## 快照来源

| 位置 | 生成方式 | 保留 |
|---|---|---|
| `backups/history/blog-YYYYMMDD-HHMM.db` | 本机看护脚本每 10 分钟 `sqlite3 .backup`（`/Users/ssh/HermesWorkspace/scripts/gcblog-snapshot.sh`，状态写入 `backups/history/snapshot.log`） | 72 份（约 12 小时） |
| `apps/admin/data/pre-seed-<ts>.db` | `npm run seed` 执行前 | 5 份 |
| `apps/admin/data/pre-import-halo-<ts>.db` | `npm run import-halo` 实跑前 | 5 份 |
| `apps/admin/data/pre-theme-reset-<ts>.db` | `POST /api/theme/reset` 前 | 5 份 |
| `apps/admin/data/theme-backup-<ISO>.json` | 主题 reset 前导出 `theme_config` | 10 份 |
| `/srv/gcblog/backups/blog-YYYY-MM-DD.db` | 部署机 `deploy/backup.sh`（见 `docs/DEPLOY.md` §3.5） | 14 天 |

所有数据库快照都是 SQLite 在线备份（等价 `sqlite3 .backup`），WAL 模式下也是一致副本。
**不要用 `cp blog.db` 备份**。

## 恢复步骤（本机）

```bash
# 1) 停写：停 admin；如果看护进程在跑，先停掉看护进程，避免它自动拉起后写入
pkill -f 'gcblog-supervise.sh'
pkill -f 'remix/node-tsx server.ts'

# 2) 选最近的可用快照并校验（post 数应与异常前一致）
ls -1t backups/history/blog-*.db | head
sqlite3 backups/history/blog-20261205-0847.db \
  "PRAGMA integrity_check; select count(*) from posts;"

# 3) 保留现场：先给当前（坏）库再留一份快照
sqlite3 apps/admin/data/blog.db \
  ".backup 'backups/history/blog-$(date +%Y%m%d-%H%M)-before-restore.db'"

# 4) 停服状态下替换，并清掉旧 WAL/SHM
mv apps/admin/data/blog.db apps/admin/data/blog.db.bad
rm -f apps/admin/data/blog.db-wal apps/admin/data/blog.db-shm
cp backups/history/blog-20261205-0847.db apps/admin/data/blog.db

# 5) 启动并核对启动日志里的 DB 绝对路径与 posts/published 数
npm run start -w apps/admin
```

`pre-*.db` 快照的恢复方式相同（停服 → 复制 → 删除 `-wal`/`-shm` → 启动）。

## 事故记录

- **2026-12-05**：`npm run seed -- --yes` 未带 `DB_PATH`，清空生产库
  `apps/admin/data/blog.db` 并写入 QA 夹具（`qa-cat-post` 等），47 篇导入文章丢失；
  靠重跑 Halo 导入恢复。此后 seed 对非 `*.test.db` 硬失败（exit 2），并为
  seed / import-halo / theme reset 增加自动快照；测试与门禁默认不再指向生产库。
- **2026-12-08**：`tests/theme.test.mjs` 直接 `node --test` 跑，`ADMIN_BASE_URL`
  缺省回落到 3000，命中 live admin；`POST /api/theme/reset` 连续 5 次清空用户
  24 个主题键（快照里是 QA 夹具 `QA Footer 7f3a`）。`backups/history/` 快照恢复。
  此后（bead blog-5lp）测试 helper 无默认端口并对 3000 硬拒绝；
  reset 增加 `ADMIN_ALLOW_RESET=1` 服务端守卫（生产永不开）。
