# 还原目标：Dream2.0 Plus 的版面与观感

参考：`halo-theme-dream2.0-plus`（MIT），本地读本 `/Users/ssh/HermesWorkspace/sandbox/halo-theme-dream2.0-plus`。
目的：把**版面结构 + 视觉规则**搬到我们的 Astro 博客上，能还原的还原，Halo 插件特有的明确不做。

## 1. 设计 token（直接取自 `src/css/theme.less`）

亮色（默认）：
```
--theme #50bfff   主色        --main #1f1f1f   正文
--title #1a1a1a   标题        --background rgba(255,255,255,.94) 卡片底
--light-a #fff    面板        --light-b #ebeef5 分隔线
--light-c #dcdcdc 次级线      --light-d #c0c4cc 弱文字
--radius-wrap 8px  --radius-inner 4px  --radius-img 5px
--box-shadow 0 0 10px -5px #949494
```
暗色（`.night`）：
```
--theme #5d93db   --main #d6d6d6   --title #d0d0d0
--background rgba(40,44,52,.6)     --background-hover rgba(40,44,52,.8)
--style-a #080c28（深藏青底）      --light-b #414243（卡片描边）
--color-a #cbba7d（暗色强调，暖金） --box-shadow 1px 1px 3px 1px #1b1b1b
```
版式尺度：正文列宽跟随卡片，卡片内 `padding: 24px`，卡片间距 16–20px；正文 15–16px / 行高 1.75；标题字重 700；移动端断点 768 / 1024 / 1216 / 1700。

## 2. 组件清单（来自 `templates/`）

| 组件 | 主题里的形态 | 我们怎么落 |
|---|---|---|
| 顶部导航 | 固定、半透明、左汉堡 / 中圆标 / 右搜索，滚动态加深 | 已有，按 token 调：高度 49px、`backdrop-filter`、滚动加 `background` |
| Banner | 全屏封面图 + 站点标题 + 副标题 + 社交图标 + 下箭头；可配轮播 | 单图版；轮播不做（要吃 swiper） |
| 文章卡片 | 4 种：`card-cover`（大封面）、`card-small`（左小图）、`card-fold`（纯文字折叠）、`card` | 做 3 种：cover / small / plain，首页按"首篇 cover + 其余 small"排 |
| 卡片元信息 | `.category` 分类徽标、`.meta` 日期/作者/阅读量/字数、`.title`、摘要 `.details` | 全部保留，字段来自文章 API |
| 面包屑 | 详情页顶部 `面包屑` | 加上：首页 / 分类 / 标题 |
| 目录 | 侧边抽屉（`drawer_toc`）或侧栏 `toc` 部件 | 详情页右侧 sticky + 移动端抽屉（已有，改成抽屉交互） |
| 文章底部 | 版权声明块（作者/链接/许可）、上下篇、相关推荐 | 加版权块（CC BY-NC-SA 文案可配） |
| 侧栏部件 | profile / categories / tags / tagcloud / recent_posts / random_posts / notice / toc / countdown | 保留前 6 个；倒计时、音乐、广告、微信不做 |
| 归档 | 年份分组的时间轴，左侧年份+计数 | 做：`/archives` 时间轴 |
| 分类/标签页 | 卡片网格 + 计数徽标 | 做：`/categories`、`/tags` 索引 + 单页 |
| 友链 | 头像卡片网格（Halo 链接插件数据） | 不做（无数据源），保留页面位与文案配置 |
| 搜索 | 弹层输入 + 结果列表 | 已有 `/search`，加顶部弹层入口 |
| 页脚 | 版权、备案、社交、回到顶部 | 已有，补回到顶部 |
| 动效 | pjax 淡入、鼠标特效、彩字 | 只做淡入与 hover，其余不做（JS 预算） |
| 通知/弹窗 | 首页通知条、弹窗通知 | 已在主题配置里，样式对齐卡片 |

## 3. 我们明确不还原

Halo 插件态页面（动态 moments、图库 photos、留言板 message_board、安全链接 security_link）、AI 摘要、轮播 swiper、PJAX 无刷新、鼠标/点击特效、彩字、音乐盒、倒计时、广告位。

理由统一：**没有数据源或吃 JS 预算**；要还原的部分不依赖 JS 框架。

## 4. 验收口径（每页都要过）

1. 首页：Banner（封面/标题/副标题/社交）→ 通知条（可关）→ 首篇 cover 卡 + 余下 small 卡 → 分页；卡片含分类徽标、日期、阅读量、摘要。
2. 详情：面包屑 → 标题 → 元信息行（作者/日期/分类/字数/阅读量）→ 封面 → 正文（h2/h3 带锚点）→ 版权块 → 上一篇/下一篇 → 相关 → 评论。
3. 归档：按年分组时间轴，年份计数，月份小标题。
4. 分类/标签：网格卡片 + 计数，单页列表复用首页卡片。
5. 侧栏：profile / categories / tags / recent / random / notice 按主题配置顺序；sticky；移动端抽屉。
6. 视觉：暗色默认符合 `.night` 的 token；亮色符合默认 token；卡片圆角 8px、边框 1px、无重阴影。
7. 性能：不新增运行时依赖，文章页内联 JS < 30KB gzip；`prefers-reduced-motion` 下关闭动效。
8. 无障碍：焦点可见、对比度 ≥4.5:1、标题层级连续。
