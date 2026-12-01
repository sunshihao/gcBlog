# 主题参考拆解：halo-theme-dream2.0-plus

来源：<https://github.com/hcjike/halo-theme-dream2.0-plus>（MIT，Copyright © 2021 Nineya，© 2025 mjsoftking / hcjike / hc / 宏尘 / 宏尘极客）
本地副本：`/Users/ssh/HermesWorkspace/sandbox/halo-theme-dream2.0-plus`（`--depth 1`，仅用于阅读，不进本仓库）

它是 Halo 2.26+ 的主题：Thymeleaf 模板 + FormKit 设置表单 + LESS。我们不能整包搬（运行时和模板引擎都不同），做的是**拆解后在本项目重写**。MIT 允许这样做，但保留署名：本文件与 README 的 "Acknowledgements" 即为署名。

## 它的设置面板（settings.yaml）

10 个分组、约 180 个可配置字段（另含嵌套 group 字段）：

| 组 | 字段数 | 内容 |
|---|---|---|
| basic_info | 18 | 作者、离屏文案、首页通知、拷贝说明、亮/暗 logo、社交 |
| basic_style | 31 | 控制台按钮、登录组件、加载条、抽屉目录、圆角/配色等 |
| post | 18 | 默认封面、封面模式、元信息显示、AI 摘要 |
| sidebar | 38 | 侧栏展示哪些部件、彩字、地理位置、统计 |
| page_config | 21 | 友链页、关于页、留言板 |
| enhance | 21 | 鼠标风格/特效、Service Worker、PJAX |
| security_link_config | 13 | 安全链接页 |
| pwa | 5 | PWA 清单与图标 |
| pop_notice | 8 | 弹窗通知 |
| custom | 7 | 外部/内联 CSS、JS 注入 |

## 我们取什么（v1.2 契约，见 docs/SPEC.md 第 6 节）

7 组、46 个键：`basic_info`（站点标识/社交/通知/离屏文案）、`basic_style`（强调色、字号、正文宽度、暗色默认、hero）、`post`（封面模式、6 个元信息开关、目录/相关/上下篇）、`sidebar`（部件顺序与资料卡）、`page_config`（友链说明、归档分组）、`pop_notice`、`custom`（CSS/JS 注入）。

## 我们明确不做（v1）

| 项 | 原因 |
|---|---|
| security_link_config（安全链接页） | 是 Halo 插件生态的特性，我们没有对应数据源 |
| pwa（清单/图标/Service Worker） | 需要 SW 与图标构建链，超出"轻量静态博客"预算 |
| enhance 的鼠标特效 / PJAX / 控制台按钮 | 纯装饰且吃 JS 预算，与 <30KB/页 的目标冲突 |
| sidebar 的彩字、音乐、倒计时、广告位 | 属于该主题的运营位，本项目无对应需求 |
| 主题内的 AI 摘要字段 | 我们没有 LLM 摘要管线 |

## 视觉层与它的关系

样式基线是先对齐 `dhc.ink`（同作者站点、同一审美）定的：深藏青 `#080c28`、1px 边框卡片、`#89a876` 强调色、734px 正文列宽、封面大图 + 卡片正文、meta 行带图标。Dream2.0 Plus 提供了这套语言的**可配置维度**（开关与取值），我们不复制它的 DOM/Thymeleaf 结构。

## 许可

代码结构、字段命名与文案取自原项目的设置 schema（MIT）；所有实现为本项目重写。再分发时请保留本文件的署名段落。
