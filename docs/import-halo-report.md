# Halo 备份导入报告

- 生成时间：2026-12-04T06:11:05.730Z
- 数据源：`/Users/ssh/HermesWorkspace/sandbox/halo-backup/extensions.data`
- 附件目录：`/Users/ssh/HermesWorkspace/sandbox/halo-backup/workdir/attachments`

## 摘要

```json
{
  "posts_imported": 46,
  "posts_skipped_empty": [
    {
      "slug": "zhan-nei",
      "title": "集群站点",
      "length": 18
    },
    {
      "slug": "wei-ming-ming-wen-zhang-uWlDklgK",
      "title": "未命名文章",
      "length": 0
    },
    {
      "slug": "di-dai-ma-ping-tai-wu-dai-ma-ping-tai",
      "title": "低代码平台，无代码平台",
      "length": 0
    },
    {
      "slug": "vite-yuan-ma-xing-jie-du",
      "title": "Vite 源码性解读",
      "length": 0
    },
    {
      "slug": "wei-ming-ming-wen-zhang-h9TG3nfh",
      "title": "未命名文章",
      "length": 0
    }
  ],
  "slug_rewritten": [
    {
      "from": "electron-vs.-tauri",
      "to": "electron-vs--tauri"
    },
    {
      "from": "gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2.0",
      "to": "gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2-0"
    },
    {
      "from": "idea-2024.3-ji-huo-wu-deng-lu-wu-yin-liu",
      "to": "idea-2024-3-ji-huo-wu-deng-lu-wu-yin-liu"
    }
  ],
  "html_bytes_before": 845358,
  "html_bytes_after": 593467,
  "categories": 17,
  "tags": 19,
  "media": 55,
  "link_rewrites": 29,
  "attachments_missing": [
    "blue2.jpg",
    "扫码_搜索联合传播样式-标准色版.png"
  ],
  "unresolved_upload_refs": [
    "2024/07/13/1720861353-8wqhqpGq.png",
    "2025/04/07/1744007082-Vzjq08kC.png"
  ],
  "singlepages_skipped": 2,
  "moments_skipped": 1,
  "comments_skipped": 1,
  "dry_run": false,
  "report": "docs/import-halo-report.md"
}
```

## HTML 清洗

- 清洗前 HTML：845358 bytes → 清洗后：593467 bytes（降幅 29.8%）；content_md 合计 529039 bytes。
- 去掉 style/id/空 class 与无语义 span（保留 color/font-weight 语义）；表格宽度改由博客端 CSS 控制（移除 style/colwidth，保留 table/colspan/rowspan）。

## 文章

| slug | 标题 | 状态 | 正文字数 | 阅读分钟 | 分类 | 标签 | 图片 | 链接改写 | 原 HTML | 清洗后 | MD |
|---|---|---|---:|---:|---|---|---:|---:|---:|---:|---:|
| 2025nian-wei-qian-duan-fang-an | 2025年-微前端方案 | published | 4655 | 18 | 微前端 | blog | 1 | 1 | 34800 | 13367 | 11402 |
| agent-skills | Agent Skills | published | 1100 | 4 | AI | ai | 2 | 2 | 5305 | 3758 | 3258 |
| ai-shi-dai-xie-cheng-shi-ni-shi-zai-xue-xi-huan-shi-zai-tou-lan | AI 時代寫程式，你是在學習還是在偷懶？ | published | 16355 | 59 | 鸡汤 | blog | 0 | 0 | 29062 | 20120 | 17644 |
| android---initent-jian-shu | Android - Initent 简述 | published | 1966 | 7 | Android | android | 0 | 0 | 49621 | 5964 | 5310 |
| ba-yan-jiu-dang-zuo-xiao-qian-yi-jing-shi-chuan | 研究即闲暇的失落艺术 | published | 8391 | 30 | 随想 | blog | 0 | 0 | 11915 | 9614 | 8824 |
| bu-yao-zhe-yang-guan-li-ruan-jian-tuan-dui | 不要这样管理软件团队 | published | 1125 | 5 | 随想 | blog | 0 | 0 | 1918 | 1282 | 1177 |
| cong-gong-ju-dao-tong-shi-aizheng-zai-chong-gou-lao-dong-li-shi-chang | 从工具到同事：AI正在重构劳动力市场 | published | 3922 | 17 | AI | ai | 0 | 0 | 4701 | 4386 | 4050 |
| cong-ling-shang-shou-mcp-chrome-devtools-gemini-yu-vscode-ji-cheng-zhi-nan | 从零上手 MCP：Chrome DevTools、Gemini 与 VSCode 集成指南 | draft | 8279 | 16 | AI | ai、mcp | 1 | 0 | 23225 | 20005 | 14453 |
| cun-chu-fang-wen-kuang-jia-saf---android-storage-access-framework-de-shi-yong | 存储访问框架(SAF - Android Storage Access Framework) 的使用 | published | 943 | 4 | 前端 | android | 1 | 1 | 3350 | 2869 | 2543 |
| cursor-vscode-zed-trae | Zed编辑器集成本地Claude Code及对应ACP编写 | published | 1207 | 4 | Acp | acp、ai | 3 | 3 | 92349 | 91627 | 91014 |
| di-dai-ma-ping-tai-wu-dai-ma-ping-tai | 低代码平台，无代码平台 | draft | 0 | 1 | 未分类 | — | 0 | 0 | 0 | 0 | 0 |
| electron-vs--tauri | Electron vs. Tauri | published | 3088 | 10 | Tools | tools、learn | 1 | 1 | 3819 | 3369 | 3178 |
| element-plus-el-table-biao-tou-yi-chu-tooltip-shi-xiao-wen-ti-ji-tong-yong-jie-jue-fang-an | Element Plus el-table 表头溢出 tooltip 失效问题及通用解决方案 | published | 2178 | 7 | 前端 | vue、js | 0 | 0 | 9810 | 6164 | 5263 |
| flutter-huan-jing-zhun-bei | Flutter 环境准备 | published | 422 | 2 | Flutter | blog | 4 | 0 | 1643 | 1326 | 985 |
| fu-wu-qi-ubuntu-an-zhuang-nvm | 服务器(ubuntu)安装nvm | published | 417 | 2 | Ubuntu | node、shell、linux | 0 | 0 | 1341 | 1131 | 904 |
| gan-kun-wei-qian-duan | 乾坤微前端 | published | 1056 | 4 | 微前端 | blog | 0 | 0 | 6650 | 5991 | 5338 |
| gas-town | Gas Town 多智能体AI编排系统 | published | 9637 | 31 | AI | ai | 1 | 1 | 47186 | 31926 | 28973 |
| gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2-0 | Gas Town v1.0.1 新概念及实践 | published | 3408 | 6 | AI | ai | 0 | 0 | 10888 | 8825 | 7979 |
| gong-cheng-dai-ma-zhuan-huan | 工程代码转换 | published | 656 | 3 | Vue | vue | 0 | 0 | 47297 | 14391 | 14050 |
| hu-yi-hu-dui-hua-di-dong-sheng-dang-ni-quan-qiu-hua-cheng-wei-yi-chang-chao-guo-30-nian-de-chang-pao-wo-men-jiang-mian-lin-shi-me | 胡一虎对话翟东升：当逆全球化成为一场超过 30 年的长跑，我们将面临什么？ | published | 18542 | 78 | 随想 | learn、blog | 2 | 2 | 29710 | 24502 | 21082 |
| idea-2024-3-ji-huo-wu-deng-lu-wu-yin-liu | IDEA 2024.3 激活(无登录，无引流) | draft | 796 | 3 | Tools | software | 11 | 0 | 25812 | 24771 | 23361 |
| introducing-the-model-context-protocol-mcp | Introducing the Model Context Protocol（MCP） | published | 2413 | 7 | Mcp | mcp | 2 | 2 | 22172 | 11819 | 10836 |
| llamaindex-yu-langchain-you-shi-me-qu-bie | LlamaIndex 与 LangChain：有什么区别？ | published | 4683 | 16 | AI | ai | 0 | 0 | 7381 | 5605 | 5081 |
| llamaindexkuai-su-gong-neng | LlamaIndex RAG快速搭建 | published | 160 | 1 | AI | ai | 0 | 0 | 4911 | 4635 | 4526 |
| macnei-wai-wang-tong-shi-fang-wen-she-zhi | Mac内外网同时访问设置 | published | 1407 | 5 | Tools | blog | 9 | 9 | 26586 | 24469 | 22854 |
| module-federation | Vue Module Federation(联邦模块)实践使用 | published | 342 | 1 | 微前端 | js | 0 | 0 | 2461 | 2254 | 2144 |
| ping-xing-yu-jing-zheng | 《平行与竞争》- 翟东升 | published | 3857 | 17 | 随想 | blog | 0 | 0 | 4802 | 4361 | 3904 |
| qdrantxiang-liang-shu-ju-ku | Qdrant向量数据库核心概念 | published | 2525 | 8 | AI | ai | 0 | 0 | 5292 | 4697 | 4228 |
| qian-duan-gong-cheng-csschu-shi-hua-quan-ju-she-zhi | 前端工程CSS初始化全局设置 | published | 442 | 2 | Css | css | 0 | 0 | 3002 | 2799 | 2535 |
| rag-gong-cheng-xing-shi-jian | RAG 工程性实践 | published | 9215 | 23 | AI | ai | 0 | 0 | 34913 | 25901 | 22805 |
| sao-pu-tong-lian-jie-er-wei-ma-da-kai-xiao-cheng-xu | 扫普通链接二维码打开小程序 | published | 561 | 2 | 微信 | wechat | 4 | 4 | 1693 | 1267 | 968 |
| vite-yuan-ma-xing-jie-du | Vite 源码性解读 | draft | 0 | 1 | 未分类 | — | 0 | 0 | 0 | 0 | 0 |
| vuezhong-vuexde-fu-zhu-han-shu-shi-yong-fang-shi | vue中vuex的辅助函数使用方式 | published | 288 | 1 | Vue | vue、vuex | 0 | 0 | 2004 | 1744 | 1529 |
| wei-ming-ming-wen-zhang | 常用网站 | draft | 4632 | 23 | 前端 | blog | 0 | 0 | 78749 | 22600 | 22369 |
| wei-ming-ming-wen-zhang-h9TG3nfh | 未命名文章 | draft | 0 | 1 | 未分类 | — | 0 | 0 | 16 | 7 | 0 |
| wei-ming-ming-wen-zhang-pjKjiLIz | 从 RAG 到 Agent：给知识库加上工具调用、ReAct 与记忆 | published | 4029 | 14 | AI | ai | 0 | 0 | 16026 | 10195 | 8882 |
| wei-ming-ming-wen-zhang-uWlDklgK | 未命名文章 | draft | 0 | 1 | 未分类 | — | 0 | 0 | 16 | 7 | 0 |
| wei-ming-ming-wen-zhang-V00uoWbd | 认知鸡汤 | published | 1548 | 6 | 鸡汤 | blog | 1 | 0 | 3728 | 2657 | 2022 |
| wei-ming-ming-wen-zhang-Ykkoaex2 | AI 时代的架构调研：Remix 3 / HonoX / Astro / Hono | published | 9843 | 22 | AI | ai | 0 | 0 | 31149 | 24196 | 12714 |
| wei-ming-ming-wen-zhang-YzLW5Cp7 | Mac集成Claude Code接入Deepseek模型 | published | 720 | 3 | AI | ai | 0 | 0 | 2349 | 2160 | 1720 |
| xuan-ran-mo-shi-csr-ssr-ssg-isr-jie-shao | 渲染模式 CSR、SSR、SSG、ISR 介绍 | published | 2837 | 11 | 前端 | blog | 4 | 0 | 5781 | 4298 | 3522 |
| yi-fen-hen-bang-de-ying-yu-xue-xi-zhe-zi-yuan-he-ji | 一份很棒的英语学习者资源合集 | published | 5016 | 13 | 新知 | learn | 0 | 0 | 20022 | 17596 | 10578 |
| zed-software | Zed 编辑器配置全攻略：自动保存、Prettier、终端字体与格式化设置一步到位 | draft | 20991 | 42 | Tools | software、tools、ai | 1 | 0 | 126557 | 120911 | 112036 |
| zhan-nei | 集群站点 | draft | 18 | 1 | 未分类 | blog | 1 | 1 | 362 | 288 | 108 |
| zhi-neng-ti-tong-xun-xin-shi-dai | 智能体通讯新时代MCP、ACP、A2A、ANP | published | 406 | 2 | 未分类 | — | 0 | 0 | 3265 | 2629 | 2152 |
| zui-xin-jie-jue-macan-zhuang-ruan-jian-de-yi-sun-pi-wu-fa-da-kai | 解决"Mac软件“已损坏，无法打开。 你应该将它移到废纸篓。 | published | 488 | 2 | Tools | mac、tools、software | 2 | 2 | 1719 | 984 | 738 |

## slug 规范化（`.` → `-`，其余非法字符按 slugify 兜底）

| 原 slug | 导入 slug |
|---|---|
| electron-vs.-tauri | electron-vs--tauri |
| gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2.0 | gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2-0 |
| idea-2024.3-ji-huo-wu-deng-lu-wu-yin-liu | idea-2024-3-ji-huo-wu-deng-lu-wu-yin-liu |

## 空正文/短文（正文 <50 字，导入为 draft，原站即短文）

| slug | 标题 | 正文字数 | 状态 | 备注 |
|---|---|---:|---|---|
| zhan-nei | 集群站点 | 18 | draft | 原站即短文 |
| wei-ming-ming-wen-zhang-uWlDklgK | 未命名文章 | 0 | draft | 原站即短文 |
| di-dai-ma-ping-tai-wu-dai-ma-ping-tai | 低代码平台，无代码平台 | 0 | draft | 原站即短文 |
| vite-yuan-ma-xing-jie-du | Vite 源码性解读 | 0 | draft | 原站即短文 |
| wei-ming-ming-wen-zhang-h9TG3nfh | 未命名文章 | 0 | draft | 原站即短文 |

## 附件

- 备份中附件记录：57 条；可用文件：55 个；缺失：2 个。

| 文件 | 备份路径 | 记录大小（bytes） |
|---|---|---:|
| blue2.jpg | `upload/blue2.jpg` | 385743 |
| 扫码_搜索联合传播样式-标准色版.png | `upload/扫码_搜索联合传播样式-标准色版.png` | 4268298 |

正文中未能映射的 /upload 引用（保持原样）：
- `2024/07/13/1720861353-8wqhqpGq.png`
- `2025/04/07/1744007082-Vzjq08kC.png`

## 转换抽检（原 HTML vs Markdown）

| 元素 | HTML | Markdown | 偏差 |
|---|---:|---:|---:|
| h2 | 108 | 108 | 0.0% |
| h3 | 211 | 211 | 0.0% |
| img | 51 | 51 | 0.0% |
| a | 355 | 356 | 0.3% |

## 快照补丁容错

- 非 JSON rawPatch：0；无效操作：0；定位失败：0；缺失 baseSnapshot：0

## 未导入内容

- 自定义页面（singlepages）：2 个（当前数据模型没有 pages 表）
- 瞬间（moments）：1 条
- 评论（comments）：1 条

> 快照补丁方向以实测为准：`source` 为旧行（定位），`target` 为新行（替换）；
> 正文 = baseSnapshot 内容 + releaseSnapshot 补丁。详见 docs/halo-import-plan.md。
