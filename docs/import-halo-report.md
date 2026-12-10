# Halo 备份导入报告

- 生成时间：2026-12-05T00:46:48.274Z
- 数据源：`/tmp/halo-restore/extensions.data`
- 附件目录：`/tmp/halo-restore/workdir/attachments`

## 摘要

```json
{
  "posts_imported": 46,
  "posts_skipped_empty": [
    {
      "slug": "zhan-nei",
      "title": "集群站点",
      "length": 9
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
  "html_bytes_after": 588136,
  "categories": 17,
  "tags": 19,
  "media": 0,
  "link_rewrites": 0,
  "attachments_missing": [
    "image-crrj.png",
    "favicon.webp",
    "image-FJYe.png",
    "new3.mp4",
    "image-Anlj.png",
    "image-iupL.png",
    "image-Iveh.png",
    "image-JoNi.png",
    "image-xbCP.png",
    "WechatIMG180.jpg",
    "image-mMGu.png",
    "image-GYef.png",
    "kaochenlong.jpg",
    "ssh.png",
    "image-Drgy.png",
    "71600455.jpeg",
    "blue2.jpg",
    "crafted-3d.png",
    "image-rLKJ.png",
    "qrcode_for_gh_e0915c1342ca_430.jpg",
    "demo-banner.D4N9JVSd_Z293csw.webp",
    "Sunset.png",
    "WechatIMG2.jpg",
    "blue.jpg",
    "扫码_搜索联合传播样式-标准色版.png",
    "image-eQRF.png",
    "image-aEDi.png",
    "image-GYAx.png",
    "image-beZP.png",
    "image-kNQB.png",
    "image-jvop.png",
    "new2.mp4",
    "image-uBvp.png",
    "image-GkOD.png",
    "image-PJQO.png",
    "image-oCQU.png",
    "person.png",
    "image-cJSk.png",
    "PingFangSC-Regular.woff2",
    "image-uOGA.png",
    "image-dvVc.png",
    "d22f1fd5-d99d-440e-bbd5-8e3f539e6a75.png",
    "image-NsIp.png",
    "image-JkTL.png",
    "image-tYbN.png",
    "image.png",
    "yellow.jpg",
    "image-YPOe.png",
    "image-jKcL.png",
    "image-JTkO.png",
    "image-TShI.png",
    "image-XvmR.png",
    "a9ad69c568e5335e16e0750616427a4f.jpg",
    "image-UxWH.png",
    "d5be7a6ac83d5c3878c33240164d977c.jpg",
    "image-tHBn.png",
    "head.jpg"
  ],
  "unresolved_upload_refs": [
    "2024/07/13/1720861353-8wqhqpGq.png",
    "2025/04/07/1744007082-Vzjq08kC.png",
    "a9ad69c568e5335e16e0750616427a4f.jpg",
    "blue.jpg",
    "d5be7a6ac83d5c3878c33240164d977c.jpg",
    "image-Anlj.png",
    "image-Drgy.png",
    "image-GYAx.png",
    "image-GkOD.png",
    "image-JTkO.png",
    "image-JkTL.png",
    "image-NsIp.png",
    "image-PJQO.png",
    "image-UxWH.png",
    "image-XvmR.png",
    "image-YPOe.png",
    "image-aEDi.png",
    "image-cJSk.png",
    "image-crrj.png",
    "image-eQRF.png",
    "image-jKcL.png",
    "image-jvop.png",
    "image-kNQB.png",
    "image-mMGu.png",
    "image-rLKJ.png",
    "image-tHBn.png",
    "image-tYbN.png",
    "image-uBvp.png",
    "image-uOGA.png",
    "image-xbCP.png",
    "image.png"
  ],
  "singlepages_skipped": 2,
  "moments_skipped": 1,
  "comments_skipped": 1,
  "tables_html": 35,
  "tables_md": 35,
  "table_header_promoted": 13,
  "code_blocks_html": 167,
  "code_blocks_with_language_md": 143,
  "code_language_inferred_label": 4,
  "code_language_inferred_code": 130,
  "code_language_unresolved": 24,
  "images_html": 51,
  "images_with_size_md": 51,
  "bare_html_md": 0,
  "dry_run": false,
  "report": "docs/import-halo-report.md"
}
```

## HTML 清洗

- 清洗前 HTML：845358 bytes → 清洗后：588136 bytes（降幅 30.4%）；content_md 合计 487795 bytes。
- 去掉 style/id/空 class 与无语义 span（保留 color/font-weight 语义），解包纯布局 div（halo-table-wrapper / align=center / 无 class 包裹层）。
- 表格：移除 colgroup（宽度交给博客 CSS）、压平 td/th 里的 p/div/br、首行无表头时提升为 `<th>`，保证输出标准 GFM 表格；带尺寸图片输出内联 `<img width height>`，裸 div/span/script 混排降为 0。

## 文章

| slug | 标题 | 状态 | 正文字数 | 阅读分钟 | 分类 | 标签 | 图片 | 链接改写 | 原 HTML | 清洗后 | MD |
|---|---|---|---:|---:|---|---|---:|---:|---:|---:|---:|
| 2025nian-wei-qian-duan-fang-an | 2025年-微前端方案 | published | 4897 | 15 | 微前端 | blog | 1 | 0 | 34800 | 12928 | 8382 |
| agent-skills | Agent Skills | published | 1184 | 3 | AI | ai | 2 | 0 | 5305 | 3644 | 2526 |
| ai-shi-dai-xie-cheng-shi-ni-shi-zai-xue-xi-huan-shi-zai-tou-lan | AI 時代寫程式，你是在學習還是在偷懶？ | published | 16355 | 59 | 鸡汤 | blog | 0 | 0 | 29062 | 20120 | 17644 |
| android---initent-jian-shu | Android - Initent 简述 | published | 2059 | 6 | Android | android | 0 | 0 | 49621 | 5878 | 4460 |
| ba-yan-jiu-dang-zuo-xiao-qian-yi-jing-shi-chuan | 研究即闲暇的失落艺术 | published | 8391 | 30 | 随想 | blog | 0 | 0 | 11915 | 9614 | 8824 |
| bu-yao-zhe-yang-guan-li-ruan-jian-tuan-dui | 不要这样管理软件团队 | published | 1125 | 5 | 随想 | blog | 0 | 0 | 1918 | 1282 | 1177 |
| cong-gong-ju-dao-tong-shi-aizheng-zai-chong-gou-lao-dong-li-shi-chang | 从工具到同事：AI正在重构劳动力市场 | published | 3922 | 17 | AI | ai | 0 | 0 | 4701 | 4386 | 4050 |
| cong-ling-shang-shou-mcp-chrome-devtools-gemini-yu-vscode-ji-cheng-zhi-nan | 从零上手 MCP：Chrome DevTools、Gemini 与 VSCode 集成指南 | draft | 8271 | 16 | AI | ai、mcp | 1 | 0 | 23225 | 20321 | 14540 |
| cun-chu-fang-wen-kuang-jia-saf---android-storage-access-framework-de-shi-yong | 存储访问框架(SAF - Android Storage Access Framework) 的使用 | published | 943 | 4 | 前端 | android | 1 | 0 | 3350 | 2909 | 2582 |
| cursor-vscode-zed-trae | Zed编辑器集成本地Claude Code及对应ACP编写 | published | 1207 | 4 | Acp | acp、ai | 3 | 0 | 92349 | 91729 | 91129 |
| di-dai-ma-ping-tai-wu-dai-ma-ping-tai | 低代码平台，无代码平台 | draft | 0 | 1 | 未分类 | — | 0 | 0 | 0 | 0 | 0 |
| electron-vs--tauri | Electron vs. Tauri | published | 3088 | 10 | Tools | tools、learn | 1 | 0 | 3819 | 3369 | 3211 |
| element-plus-el-table-biao-tou-yi-chu-tooltip-shi-xiao-wen-ti-ji-tong-yong-jie-jue-fang-an | Element Plus el-table 表头溢出 tooltip 失效问题及通用解决方案 | published | 2315 | 6 | 前端 | vue、js | 0 | 0 | 9810 | 5915 | 3757 |
| flutter-huan-jing-zhun-bei | Flutter 环境准备 | published | 402 | 2 | Flutter | blog | 4 | 0 | 1643 | 1270 | 1093 |
| fu-wu-qi-ubuntu-an-zhuang-nvm | 服务器(ubuntu)安装nvm | published | 417 | 2 | Ubuntu | node、shell、linux | 0 | 0 | 1341 | 1263 | 928 |
| gan-kun-wei-qian-duan | 乾坤微前端 | published | 1056 | 4 | 微前端 | blog | 0 | 0 | 6650 | 6154 | 5357 |
| gas-town | Gas Town 多智能体AI编排系统 | published | 10578 | 16 | AI | ai | 1 | 0 | 47186 | 30574 | 15635 |
| gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2-0 | Gas Town v1.0.1 新概念及实践 | published | 3408 | 6 | AI | ai | 0 | 0 | 10888 | 8825 | 7979 |
| gong-cheng-dai-ma-zhuan-huan | 工程代码转换 | published | 714 | 2 | Vue | vue | 0 | 0 | 47297 | 14310 | 13372 |
| hu-yi-hu-dui-hua-di-dong-sheng-dang-ni-quan-qiu-hua-cheng-wei-yi-chang-chao-guo-30-nian-de-chang-pao-wo-men-jiang-mian-lin-shi-me | 胡一虎对话翟东升：当逆全球化成为一场超过 30 年的长跑，我们将面临什么？ | published | 18640 | 77 | 随想 | learn、blog | 2 | 0 | 29710 | 24280 | 19816 |
| idea-2024-3-ji-huo-wu-deng-lu-wu-yin-liu | IDEA 2024.3 激活(无登录，无引流) | draft | 732 | 4 | Tools | software | 11 | 0 | 25812 | 24771 | 23801 |
| introducing-the-model-context-protocol-mcp | Introducing the Model Context Protocol（MCP） | published | 2499 | 6 | Mcp | mcp | 2 | 0 | 22172 | 11755 | 9827 |
| llamaindex-yu-langchain-you-shi-me-qu-bie | LlamaIndex 与 LangChain：有什么区别？ | published | 4683 | 16 | AI | ai | 0 | 0 | 7381 | 5605 | 5081 |
| llamaindexkuai-su-gong-neng | LlamaIndex RAG快速搭建 | published | 160 | 1 | AI | ai | 0 | 0 | 4911 | 4703 | 4540 |
| macnei-wai-wang-tong-shi-fang-wen-she-zhi | Mac内外网同时访问设置 | published | 1407 | 5 | Tools | blog | 9 | 0 | 26586 | 24643 | 23173 |
| module-federation | Vue Module Federation(联邦模块)实践使用 | published | 342 | 1 | 微前端 | js | 0 | 0 | 2461 | 2314 | 2150 |
| ping-xing-yu-jing-zheng | 《平行与竞争》- 翟东升 | published | 3857 | 17 | 随想 | blog | 0 | 0 | 4802 | 4361 | 3904 |
| qdrantxiang-liang-shu-ju-ku | Qdrant向量数据库核心概念 | published | 2525 | 8 | AI | ai | 0 | 0 | 5292 | 4745 | 4240 |
| qian-duan-gong-cheng-csschu-shi-hua-quan-ju-she-zhi | 前端工程CSS初始化全局设置 | published | 442 | 2 | Css | css | 0 | 0 | 3002 | 2988 | 2562 |
| rag-gong-cheng-xing-shi-jian | RAG 工程性实践 | published | 9374 | 18 | AI | ai | 0 | 0 | 34913 | 25376 | 17995 |
| sao-pu-tong-lian-jie-er-wei-ma-da-kai-xiao-cheng-xu | 扫普通链接二维码打开小程序 | published | 561 | 3 | 微信 | wechat | 4 | 0 | 1693 | 1283 | 1101 |
| vite-yuan-ma-xing-jie-du | Vite 源码性解读 | draft | 0 | 1 | 未分类 | — | 0 | 0 | 0 | 0 | 0 |
| vuezhong-vuexde-fu-zhu-han-shu-shi-yong-fang-shi | vue中vuex的辅助函数使用方式 | published | 288 | 1 | Vue | vue、vuex | 0 | 0 | 2004 | 1844 | 1539 |
| wei-ming-ming-wen-zhang | 常用网站 | draft | 5440 | 6 | 前端 | blog | 0 | 0 | 78749 | 20796 | 9383 |
| wei-ming-ming-wen-zhang-h9TG3nfh | 未命名文章 | draft | 0 | 1 | 未分类 | — | 0 | 0 | 16 | 7 | 0 |
| wei-ming-ming-wen-zhang-pjKjiLIz | 从 RAG 到 Agent：给知识库加上工具调用、ReAct 与记忆 | published | 4193 | 12 | AI | ai | 0 | 0 | 16026 | 9925 | 7080 |
| wei-ming-ming-wen-zhang-uWlDklgK | 未命名文章 | draft | 0 | 1 | 未分类 | — | 0 | 0 | 16 | 7 | 0 |
| wei-ming-ming-wen-zhang-V00uoWbd | 认知鸡汤 | published | 1525 | 6 | 鸡汤 | blog | 1 | 0 | 3728 | 2657 | 2063 |
| wei-ming-ming-wen-zhang-Ykkoaex2 | AI 时代的架构调研：Remix 3 / HonoX / Astro / Hono | published | 9843 | 22 | AI | ai | 0 | 0 | 31149 | 22593 | 11779 |
| wei-ming-ming-wen-zhang-YzLW5Cp7 | Mac集成Claude Code接入Deepseek模型 | published | 720 | 3 | AI | ai | 0 | 0 | 2349 | 2160 | 1720 |
| xuan-ran-mo-shi-csr-ssr-ssg-isr-jie-shao | 渲染模式 CSR、SSR、SSG、ISR 介绍 | published | 2813 | 11 | 前端 | blog | 4 | 0 | 5781 | 4242 | 3630 |
| yi-fen-hen-bang-de-ying-yu-xue-xi-zhe-zi-yuan-he-ji | 一份很棒的英语学习者资源合集 | published | 5016 | 13 | 新知 | learn | 0 | 0 | 20022 | 17596 | 10578 |
| zed-software | Zed 编辑器配置全攻略：自动保存、Prettier、终端字体与格式化设置一步到位 | draft | 20991 | 42 | Tools | software、tools、ai | 1 | 0 | 126557 | 121029 | 112087 |
| zhan-nei | 集群站点 | draft | 9 | 1 | 未分类 | blog | 1 | 0 | 362 | 286 | 132 |
| zhi-neng-ti-tong-xun-xin-shi-dai | 智能体通讯新时代MCP、ACP、A2A、ANP | published | 406 | 2 | 未分类 | — | 0 | 0 | 3265 | 2629 | 2152 |
| zui-xin-jie-jue-macan-zhuang-ruan-jian-de-yi-sun-pi-wu-fa-da-kai | 解决"Mac软件“已损坏，无法打开。 你应该将它移到废纸篓。 | published | 488 | 2 | Tools | mac、tools、software | 2 | 0 | 1719 | 1050 | 816 |

## slug 规范化（`.` → `-`，其余非法字符按 slugify 兜底）

| 原 slug | 导入 slug |
|---|---|
| electron-vs.-tauri | electron-vs--tauri |
| gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2.0 | gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2-0 |
| idea-2024.3-ji-huo-wu-deng-lu-wu-yin-liu | idea-2024-3-ji-huo-wu-deng-lu-wu-yin-liu |

## 空正文/短文（正文 <50 字，导入为 draft，原站即短文）

| slug | 标题 | 正文字数 | 状态 | 备注 |
|---|---|---:|---|---|
| zhan-nei | 集群站点 | 9 | draft | 原站即短文 |
| wei-ming-ming-wen-zhang-uWlDklgK | 未命名文章 | 0 | draft | 原站即短文 |
| di-dai-ma-ping-tai-wu-dai-ma-ping-tai | 低代码平台，无代码平台 | 0 | draft | 原站即短文 |
| vite-yuan-ma-xing-jie-du | Vite 源码性解读 | 0 | draft | 原站即短文 |
| wei-ming-ming-wen-zhang-h9TG3nfh | 未命名文章 | 0 | draft | 原站即短文 |

## 附件

- 备份中附件记录：57 条；可用文件：0 个；缺失：57 个。

| 文件 | 备份路径 | 记录大小（bytes） |
|---|---|---:|
| image-crrj.png | `upload/image-crrj.png` | 81275 |
| favicon.webp | `upload/favicon.webp` | 2174 |
| image-FJYe.png | `upload/image-FJYe.png` | 137483 |
| new3.mp4 | `upload/new3.mp4` | 2958907 |
| image-Anlj.png | `upload/image-Anlj.png` | 80877 |
| image-iupL.png | `upload/image-iupL.png` | 767613 |
| image-Iveh.png | `upload/image-Iveh.png` | 51248 |
| image-JoNi.png | `upload/image-JoNi.png` | 249487 |
| image-xbCP.png | `upload/image-xbCP.png` | 103110 |
| WechatIMG180.jpg | `upload/WechatIMG180.jpg` | 137483 |
| image-mMGu.png | `upload/image-mMGu.png` | 328009 |
| image-GYef.png | `upload/image-GYef.png` | 109113 |
| kaochenlong.jpg | `upload/kaochenlong.jpg` | 30847 |
| ssh.png | `upload/ssh.png` | 78326 |
| image-Drgy.png | `upload/image-Drgy.png` | 249487 |
| 71600455.jpeg | `upload/71600455.jpeg` | 27001 |
| blue2.jpg | `upload/blue2.jpg` | 385743 |
| crafted-3d.png | `upload/crafted-3d.png` | 1077107 |
| image-rLKJ.png | `upload/image-rLKJ.png` | 38184 |
| qrcode_for_gh_e0915c1342ca_430.jpg | `upload/qrcode_for_gh_e0915c1342ca_430.jpg` | 40525 |
| demo-banner.D4N9JVSd_Z293csw.webp | `upload/demo-banner.D4N9JVSd_Z293csw.webp` | 147432 |
| Sunset.png | `upload/Sunset.png` | 9044 |
| WechatIMG2.jpg | `upload/WechatIMG2.jpg` | 814774 |
| blue.jpg | `upload/blue.jpg` | 97833 |
| 扫码_搜索联合传播样式-标准色版.png | `upload/扫码_搜索联合传播样式-标准色版.png` | 4268298 |
| image-eQRF.png | `upload/image-eQRF.png` | 142007 |
| image-aEDi.png | `upload/image-aEDi.png` | 37640 |
| image-GYAx.png | `upload/image-GYAx.png` | 55768 |
| image-beZP.png | `upload/image-beZP.png` | 48009 |
| image-kNQB.png | `upload/image-kNQB.png` | 80328 |
| image-jvop.png | `upload/image-jvop.png` | 61867 |
| new2.mp4 | `upload/new2.mp4` | 6192678 |
| image-uBvp.png | `upload/image-uBvp.png` | 75066 |
| image-GkOD.png | `upload/image-GkOD.png` | 60652 |
| image-PJQO.png | `upload/image-PJQO.png` | 53644 |
| image-oCQU.png | `upload/image-oCQU.png` | 8063 |
| person.png | `upload/person.png` | 278179 |
| image-cJSk.png | `upload/image-cJSk.png` | 46292 |
| PingFangSC-Regular.woff2 | `upload/PingFangSC-Regular.woff2` | 5243184 |
| image-uOGA.png | `upload/image-uOGA.png` | 386089 |
| image-dvVc.png | `upload/image-dvVc.png` | 226520 |
| d22f1fd5-d99d-440e-bbd5-8e3f539e6a75.png | `upload/d22f1fd5-d99d-440e-bbd5-8e3f539e6a75.png` | 63615 |
| image-NsIp.png | `upload/image-NsIp.png` | 26952 |
| image-JkTL.png | `upload/image-JkTL.png` | 380516 |
| image-tYbN.png | `upload/image-tYbN.png` | 83089 |
| image.png | `upload/image.png` | 81492 |
| yellow.jpg | `upload/yellow.jpg` | 241498 |
| image-YPOe.png | `upload/image-YPOe.png` | 120268 |
| image-jKcL.png | `upload/image-jKcL.png` | 66524 |
| image-JTkO.png | `upload/image-JTkO.png` | 169611 |
| image-TShI.png | `upload/image-TShI.png` | 61693 |
| image-XvmR.png | `upload/image-XvmR.png` | 122976 |
| a9ad69c568e5335e16e0750616427a4f.jpg | `upload/a9ad69c568e5335e16e0750616427a4f.jpg` | 139558 |
| image-UxWH.png | `upload/image-UxWH.png` | 144315 |
| d5be7a6ac83d5c3878c33240164d977c.jpg | `upload/d5be7a6ac83d5c3878c33240164d977c.jpg` | 192175 |
| image-tHBn.png | `upload/image-tHBn.png` | 18884 |
| head.jpg | `upload/head.jpg` | 27263 |

正文中未能映射的 /upload 引用（保持原样）：
- `2024/07/13/1720861353-8wqhqpGq.png`
- `2025/04/07/1744007082-Vzjq08kC.png`
- `a9ad69c568e5335e16e0750616427a4f.jpg`
- `blue.jpg`
- `d5be7a6ac83d5c3878c33240164d977c.jpg`
- `image-Anlj.png`
- `image-Drgy.png`
- `image-GYAx.png`
- `image-GkOD.png`
- `image-JTkO.png`
- `image-JkTL.png`
- `image-NsIp.png`
- `image-PJQO.png`
- `image-UxWH.png`
- `image-XvmR.png`
- `image-YPOe.png`
- `image-aEDi.png`
- `image-cJSk.png`
- `image-crrj.png`
- `image-eQRF.png`
- `image-jKcL.png`
- `image-jvop.png`
- `image-kNQB.png`
- `image-mMGu.png`
- `image-rLKJ.png`
- `image-tHBn.png`
- `image-tYbN.png`
- `image-uBvp.png`
- `image-uOGA.png`
- `image-xbCP.png`
- `image.png`

## 转换抽检（原 HTML vs Markdown）

| 元素 | HTML | Markdown | 偏差 |
|---|---:|---:|---:|
| h2 | 108 | 108 | 0.0% |
| h3 | 211 | 211 | 0.0% |
| img | 51 | 51 | 0.0% |
| a | 355 | 356 | 0.3% |

## 结构对比（逐篇）

| slug | table HTML→MD | pre HTML→MD（带语言） | img HTML→MD（带尺寸） | 裸 HTML |
|---|---:|---:|---:|---:|
| 2025nian-wei-qian-duan-fang-an | 3 → 3 | 3 → 3（0 → 3） | 1 → 1（1 → 1） | 0 |
| agent-skills | 2 → 2 | 4 → 4（0 → 3） | 2 → 2（2 → 2） | 0 |
| ai-shi-dai-xie-cheng-shi-ni-shi-zai-xue-xi-huan-shi-zai-tou-lan | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| android---initent-jian-shu | 2 → 2 | 4 → 4（0 → 4） | 0 → 0（0 → 0） | 0 |
| ba-yan-jiu-dang-zuo-xiao-qian-yi-jing-shi-chuan | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| bu-yao-zhe-yang-guan-li-ruan-jian-tuan-dui | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| cong-gong-ju-dao-tong-shi-aizheng-zai-chong-gou-lao-dong-li-shi-chang | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| cong-ling-shang-shou-mcp-chrome-devtools-gemini-yu-vscode-ji-cheng-zhi-nan | 0 → 0 | 17 → 17（0 → 15） | 1 → 1（1 → 1） | 0 |
| cun-chu-fang-wen-kuang-jia-saf---android-storage-access-framework-de-shi-yong | 0 → 0 | 3 → 3（0 → 2） | 1 → 1（1 → 1） | 0 |
| cursor-vscode-zed-trae | 0 → 0 | 5 → 5（0 → 5） | 3 → 3（3 → 3） | 0 |
| di-dai-ma-ping-tai-wu-dai-ma-ping-tai | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| electron-vs--tauri | 0 → 0 | 0 → 0（0 → 0） | 1 → 1（1 → 1） | 0 |
| element-plus-el-table-biao-tou-yi-chu-tooltip-shi-xiao-wen-ti-ji-tong-yong-jie-jue-fang-an | 2 → 2 | 2 → 2（0 → 1） | 0 → 0（0 → 0） | 0 |
| flutter-huan-jing-zhun-bei | 0 → 0 | 1 → 1（0 → 0） | 4 → 4（4 → 4） | 0 |
| fu-wu-qi-ubuntu-an-zhuang-nvm | 0 → 0 | 6 → 6（0 → 6） | 0 → 0（0 → 0） | 0 |
| gan-kun-wei-qian-duan | 0 → 0 | 8 → 8（0 → 8） | 0 → 0（0 → 0） | 0 |
| gas-town | 2 → 2 | 19 → 19（0 → 19） | 1 → 1（1 → 1） | 0 |
| gas-town-duo-zhi-neng-ti-aibian-pai-xi-tong-2-0 | 0 → 0 | 11 → 11（9 → 9） | 0 → 0（0 → 0） | 0 |
| gong-cheng-dai-ma-zhuan-huan | 1 → 1 | 2 → 2（0 → 2） | 0 → 0（0 → 0） | 0 |
| hu-yi-hu-dui-hua-di-dong-sheng-dang-ni-quan-qiu-hua-cheng-wei-yi-chang-chao-guo-30-nian-de-chang-pao-wo-men-jiang-mian-lin-shi-me | 1 → 1 | 0 → 0（0 → 0） | 2 → 2（2 → 2） | 0 |
| idea-2024-3-ji-huo-wu-deng-lu-wu-yin-liu | 0 → 0 | 1 → 1（0 → 0） | 11 → 11（11 → 11） | 0 |
| introducing-the-model-context-protocol-mcp | 1 → 1 | 5 → 5（0 → 5） | 2 → 2（2 → 2） | 0 |
| llamaindex-yu-langchain-you-shi-me-qu-bie | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| llamaindexkuai-su-gong-neng | 0 → 0 | 5 → 5（0 → 3） | 0 → 0（0 → 0） | 0 |
| macnei-wai-wang-tong-shi-fang-wen-she-zhi | 0 → 0 | 10 → 10（0 → 9） | 9 → 9（9 → 9） | 0 |
| module-federation | 0 → 0 | 3 → 3（0 → 3） | 0 → 0（0 → 0） | 0 |
| ping-xing-yu-jing-zheng | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| qdrantxiang-liang-shu-ju-ku | 0 → 0 | 6 → 6（0 → 2） | 0 → 0（0 → 0） | 0 |
| qian-duan-gong-cheng-csschu-shi-hua-quan-ju-she-zhi | 0 → 0 | 9 → 9（0 → 9） | 0 → 0（0 → 0） | 0 |
| rag-gong-cheng-xing-shi-jian | 4 → 4 | 11 → 11（0 → 7） | 0 → 0（0 → 0） | 0 |
| sao-pu-tong-lian-jie-er-wei-ma-da-kai-xiao-cheng-xu | 0 → 0 | 1 → 1（0 → 1） | 4 → 4（4 → 4） | 0 |
| vite-yuan-ma-xing-jie-du | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| vuezhong-vuexde-fu-zhu-han-shu-shi-yong-fang-shi | 0 → 0 | 5 → 5（0 → 5） | 0 → 0（0 → 0） | 0 |
| wei-ming-ming-wen-zhang | 3 → 3 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| wei-ming-ming-wen-zhang-h9TG3nfh | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| wei-ming-ming-wen-zhang-pjKjiLIz | 3 → 3 | 3 → 3（0 → 3） | 0 → 0（0 → 0） | 0 |
| wei-ming-ming-wen-zhang-uWlDklgK | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| wei-ming-ming-wen-zhang-V00uoWbd | 0 → 0 | 0 → 0（0 → 0） | 1 → 1（1 → 1） | 0 |
| wei-ming-ming-wen-zhang-Ykkoaex2 | 11 → 11 | 4 → 4（0 → 0） | 0 → 0（0 → 0） | 0 |
| wei-ming-ming-wen-zhang-YzLW5Cp7 | 0 → 0 | 10 → 10（0 → 10） | 0 → 0（0 → 0） | 0 |
| xuan-ran-mo-shi-csr-ssr-ssg-isr-jie-shao | 0 → 0 | 0 → 0（0 → 0） | 4 → 4（4 → 4） | 0 |
| yi-fen-hen-bang-de-ying-yu-xue-xi-zhe-zi-yuan-he-ji | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| zed-software | 0 → 0 | 6 → 6（0 → 6） | 1 → 1（1 → 1） | 0 |
| zhan-nei | 0 → 0 | 0 → 0（0 → 0） | 1 → 1（1 → 1） | 0 |
| zhi-neng-ti-tong-xun-xin-shi-dai | 0 → 0 | 0 → 0（0 → 0） | 0 → 0（0 → 0） | 0 |
| zui-xin-jie-jue-macan-zhuang-ruan-jian-de-yi-sun-pi-wu-fa-da-kai | 0 → 0 | 3 → 3（0 → 3） | 2 → 2（2 → 2） | 0 |
| **合计** | 35 → 35 | 167 → 167（9 → 143） | 51 → 51（51 → 51） | 0 |

## 表格与代码块规整

- 表格 35 个；首行无表头、已提升为表头：13 个；压平单元格：1213 个；移除 colgroup：24 个。
- 代码块 167 个：HTML 显式语言 9；相邻 label 推断 4；内容特征推断 130；仍无法判断（空围栏）24。

## 快照补丁容错

- 非 JSON rawPatch：0；无效操作：0；定位失败：0；缺失 baseSnapshot：0

## 未导入内容

- 自定义页面（singlepages）：2 个（当前数据模型没有 pages 表）
- 瞬间（moments）：1 条
- 评论（comments）：1 条

> 快照补丁方向以实测为准：`source` 为旧行（定位），`target` 为新行（替换）；
> 正文 = baseSnapshot 内容 + releaseSnapshot 补丁。详见 docs/halo-import-plan.md。
