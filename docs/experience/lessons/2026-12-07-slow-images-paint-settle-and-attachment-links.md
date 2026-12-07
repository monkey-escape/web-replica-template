# 2026-12-07 slow-images-paint-settle-and-attachment-links

- date: 2026-12-07
- site: trial-site（上海沪源医药有限公司官网首页，CMS/jQuery/Swiper 静态站）
- routes: home（双视口，static）

## 发生了什么

首页 1:1 复刻达到 `ready_for_review`（零精确像素差，contract PASS）。过程中四个真实失败，全部修复。

### 1. load 事件不代表大图可绘制：基线拍到半解码背景

- 现象：desktop `#culture` 区块稳定 10% 像素差；三张卡片背景图在基线里只显示绿色覆盖层和边角照片碎片，克隆里是完整照片。跨轮次不变。
- 原因：目标站背景图是 11.5MB PNG，站点带宽约 150KB/s，`load` 在 ~55s 才触发；load 只保证字节下载完成，解码/合成尚未完成时整页截图就拍到了半绘制背景。`waitForImages` 只覆盖 `<img>`，覆盖不到 CSS `background-image`。
- 定位：用探针在 load 后再等 3 秒截同一区域，得到与克隆一致的结果，锁定为采集时机的绘制竞态。
- 修复：`navigateWithFallback` 的回落路径在 load 之后加 `waitForPaintSettle`（双 rAF + 2s settle，不发起新请求）。重采基线后文化区块残差归零。
- 反例记录：先试过用 `Image#decode()` 预热背景图（3s/图上限），在慢站上会发起与页面缓存竞争的新请求，效果反而更差（culture 残差 0.894→0.771），已弃用。

### 2. 附件被当页面：浏览器轮访问 PDF 导致视口置信度 partial

- 现象：发现结果 `browser-page-errors: 2 page(s) failed`、`required viewports did not finish`，limited 置信度，门禁拒绝。
- 原因：首页导航有 `trial-site-product.pdf` 下载链接。`page.goto` 到 PDF 触发 "Download is starting" 报错；该 URL 从浏览器 DOM 链接（`browser-link`）来源进入文档队列，绕过了 `extractHtmlLinks` 的扩展名过滤。
- 修复：把 `ASSET_EXTENSION` 过滤提到发现器的统一注册点 `ensureRoute`（HTTP 链接、浏览器 DOM 链接、脚本、sitemap 都经过这里），并补齐 Office/压缩包扩展名。
- 验证：重跑发现 `complete=true confidence=verified fetched=1`。

### 3. 断链资源让批量下载整体中断

- 现象：`capture-assets` 在目标站自身 404 的 `static/base/css/base.css` 处抛错退出，其余资源全部未下载。
- 修复：单项失败不中断整批，结尾汇总失败清单并以非 0 退出；断链项用本地空占位 + manifest note 保持运行时本地、行为与目标一致。

### 4. 长入口超 maintainability 行数上限

- 现象：入口 1784 行 > 1200 上限（source-too-long）。
- 修复：按 header + 6 个 main 区块 + footer 拆 partial（include 注释，结构切分用 parse5 源偏移），入口降到 599 行，其余单文件均 < 460 行。不抬阈值。

## 下次开工前要检查的陷阱

```yaml
id: trap-0020
status: active
surfaces: [screenshot, capture, slow-network, background-image]
symptom: 目标与克隆 DOM/CSS/图片字节一致，但某些区块的像素残差集中在 CSS 背景图区域，且基线里图片只画了一部分（半解码）；跨轮次稳定复现。
cause: load 事件只保证资源下载完成，不保证大图解码与合成完成；慢站大图（实测 11.5MB PNG / 55s load）在截图时仍处于半绘制状态。waitForImages 只覆盖 <img>，覆盖不到 background-image。
avoid: 慢站采集在 load 之后加绘制稳定等待（双 rAF + 2s settle）；不要用 Image#decode() 预热背景图——会与页面自身缓存竞争，慢站上更差。基线疑似半解码时，用探针在 load 后再等数秒截图对照，确认后再重采基线（仍在分析阶段）。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-slow-images-paint-settle-and-attachment-links.md
regression_tests: manual: 慢站基线在背景图区块与克隆逐像素一致
```

```yaml
id: trap-0021
status: active
surfaces: [discovery, browser-pass, attachment]
symptom: 发现结果置信度 limited（browser-page-errors / viewport-incomplete），但失败页是一个 PDF/文档附件；浏览器轮出现 "Download is starting"。
cause: 首页链接里的附件（PDF/Office/压缩包）被当作页面文档进入浏览器轮；对附件 page.goto 会触发下载并报错，拖垮视口置信度。
avoid: 在发现器的统一注册点（ensureRoute）拒绝资源/附件扩展名；浏览器 DOM 链接来源也要经过同一过滤，不能只在 HTML 链接提取处挡。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-slow-images-paint-settle-and-attachment-links.md
regression_tests: packages/parity/src/route-sources.test.js（附件链接过滤）；
  manual: 含 PDF 链接的站点发现应为 verified 且附件不出现在路由清单
```

## 可以删掉的临时代码

把确认无用的文件第一行标成 `@replica-rotten`，或改成 `*.obsolete.*`。当天复盘的 `pnpm recap --apply-clean` 只会删这些，外加 `temp/`。
