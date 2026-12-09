# 无缝质感背景 —— 移植说明

原始参考：`docs/reference/texture-background.html`（用户提供的演示页，可调出 8 种无缝图案 + 颗粒 + 暗角，并输出 CSS）。

我们不做「输出 CSS 让人手动贴」，而是把这些参数变成主题配置项，在管理端可视化调，博客端纯 CSS 渲染（零 JS、零网络请求）。

---

## 一、原始页面的可调参数（需要被收进管理端）

| 原始控件 | 含义 | theme 键 | 类型 | 默认 |
|---|---|---|---|---|
| 主图案 chips | 8 种图案选一 | `bg_pattern` | select | `none` |
| 副图案 select | 叠加第二种图案 | `bg_pattern_sub` | select | `none` |
| 底色 swatches | 5 个预设色 | `bg_color` | color | `#1f3b31` |
| 线色 swatches | 4 个预设色 | `bg_line_color` | color | `#e9d8a6` |
| `po` 主图案透明度 | 0–100 | `bg_pattern_opacity` | number(0-100) | 100 |
| `so` 副图案透明度 | 0–100 | `bg_pattern_sub_opacity` | number(0-100) | 45 |
| `gr` 纸张颗粒 | 0–100 | `bg_grain` | number(0-100) | 60 |
| `vg` 暗角 | 0–100 | `bg_vignette` | number(0-100) | 50 |
| `sz` 图案大小 | 50–200（倍率） | `bg_pattern_scale` | number(50-200) | 100 |
| （新增）开关 | 总开关 | `bg_texture_enabled` | switch | false |
| （新增）生效范围 | 见下 | `bg_texture_scope` | multi-select | `['home','post']` |
| （新增）是否固定 | `background-attachment:fixed` | `bg_texture_fixed` | switch | true |
| （新增）按主题区分 | 亮/暗两套底色线色 | `bg_texture_theme_aware` | switch | true |
| （新增）暗色下的底色/线色 | 上面两项的暗色版本 | `bg_color_dark` / `bg_line_color_dark` | color | `#1c1b1a` / `#f4efe3` |

`bg_pattern` 取值：`none`、`floral`（复古花卉）、`daisy`（小碎花）、`badge`（复古徽章）、`deco`（装饰艺术）、`argyle`（菱格）、`star`（星芒）、`chevron`（山形纹）、`sunburst`（日芒）。

---

## 二、生效范围（用户本轮明确要求）

`bg_texture_scope` 多选，可选值：

| 值 | 作用 |
|---|---|
| `home` | 首页（含 hero 下方） |
| `post` | 文章详情页 |
| `archive` | 归档 / 分类 / 标签列表页 |
| `page` | 关于、友链、留言板等独立页 |
| `site` | 全站兜底（选中则以上全部生效） |
| `body` | 只作用于 body 背景，不覆盖卡片/侧栏表面 |
| `hero` | 只作用于首页 hero 区域 |

约束：
- 默认 `['home','post']`
- 选 `site` 时忽略其它选项（UI 里自动置灰，保存时序列化为 `['site']`）
- `body` 与 `hero` 互斥：同时选中时以 `hero` 为准（hero 范围更小，避免视觉冲突），保存时提示

---

## 三、实现要求（博客端）

1. **纯 CSS，零 JS、零请求**：图案是内联 SVG 转 data-URI，编译进 `apps/blog/src/styles/texture.css`，用 CSS 变量控制尺寸与透明度：
   ```css
   :root {
     --tex-pattern: url("data:image/svg+xml,...");
     --tex-size: 120px;
     --tex-opacity: 1;
   }
   body[data-texture='on'] { ... }
   ```
2. **透明度不能靠 SVG opacity 每次重算**——那样每种组合都要新 data-URI，CSS 膨胀。改为「图案层单独一个 `::before` 伪元素」+ `opacity` 变量，图案本身固定为不透明描边。
3. **颗粒与暗角**用独立的 `::after` 与 `radial-gradient`，各自独立 opacity 变量。
4. **层级**：`body::before { position: fixed; inset: 0; z-index: -1; pointer-events: none }`，确保不挡点击、不参与滚动。
5. **范围**：构建期为每个页面输出 `data-texture-scope="home|post|archive|page"`，CSS 用属性选择器决定是否启用。
6. **与现有视觉不打架**：卡片、侧栏、代码块仍用 `--surface`（不透明），纹理只在页面底色层；暗色主题下若 `bg_texture_theme_aware=true` 用暗色版底色/线色。
7. **可访问性**：`prefers-reduced-motion` 无关（无动画）；确保正文对比度 ≥ 4.5:1（纹理 opacity 上限建议 ≤ 0.25 时自动提示）。
8. **性能**：单页新增 CSS ≤ 6KB gzip（8 种图案只输出被选中的 1–2 种，其余 tree-shake 掉）。

---

## 四、管理端 UI

主题 → 新增分组「背景质感」：
- 总开关（关时其余控件置灰）
- 图案选择：**9 个预览卡片**（每个用同一个 SVG 渲染 48×48 缩略图 + 中文名），选中高亮；副图案用同款网格（含「无」）
- 底色/线色：色块选择 + 取色器
- 三个滑杆：主图案透明度、副图案透明度、颗粒、暗角、图案大小（实时显示数值）
- 生效范围：多选框（含 `site` 全站、`body`、`hero` 说明）
- 「按主题区分」开关 → 展开暗色版底色/线色
- **实时预览**：右侧一块 320×200 的预览区，与博客端使用同一份 CSS 逻辑（可以 iframe srcdoc 或直接套同样的变量）
- 「恢复默认」按钮

---

## 五、验收

- 9 种图案逐个切换，预览与前台一致（截图）
- 生效范围：选 `home` 时文章页无纹理；选 `post` 时首页无纹理；选 `site` 时全站都有
- 关闭总开关 → 页面 DOM 无 texture 相关节点、无额外 CSS 变量
- 暗色/亮色主题下底色与线色各自正确
- 颗粒 0 / 暗角 0 时不输出对应层
- 移动端 390px：图案不错位、不产生横向滚动
- build exit 0；单页 CSS 增量 ≤ 6KB gzip
