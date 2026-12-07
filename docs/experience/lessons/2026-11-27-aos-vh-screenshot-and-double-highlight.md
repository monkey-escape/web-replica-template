# 2026-11-27 aos-vh-screenshot-and-double-highlight

- date: 2026-11-27
- site: aos-demo
- routes: home（base path /aos，双视口双状态）

## 发生了什么

本轮有两次真实失败，都已修复并有回归验证。

### 1. 拉高视口截图改变了 100vh 页面布局

- 现象：clone-loop 的 visual 阶段 desktop 报 227231 像素差（0.94%），残差集中在两个 `div.code` 块——目标基线里有、克隆截图里"没有"。但 measure 的状态快照（39/39 元素 opacity/visibility）两侧一致，且残差跨轮次完全相同（确定性）。
- 原因：`screenshotFullPage` 先把视口拉高到整页高度再 `fullPage:false` 截图。AOS demo 的 hero 是 `height:100vh`，视口 900→16755 时 hero 也变成 16755px，整页从 16755 爆到 161987px。截图拍到的是被变异的布局，AOS 在变异过程中对元素的 reveal 状态与真实页面不同。
- 定位手段：逐步复现截图序列（加载 → reveal sweep → freeze → scrollStops → 拉高视口），在每个步骤 dump `div.code` 的 `aos-animate`/opacity 和 `getBoundingClientRect`；再单独对比扩展视口前后的 `scrollHeight`（16755 → 161987）锁死根因。
- 修复：`screenshotFullPage` 改为 `fullPage:true`（Chromium captureBeyondViewport，不滚动页面、不触发 scroll 事件、不改布局）。滚动条已由 preparePage 隐藏，不会重演 trap-0005 的宽度问题。修后同页面 desktop 残差 227231 → 141 像素。

### 2. 克隆对已高亮代码二次运行 highlight.js

- 现象：修掉截图问题后仍剩 141/145 像素，位置固定在页面底部最后一个代码块的 `AOS.init();` 文本区，initial 与 revealed 状态完全相同。
- 原因：目标页捕获的 DOM 里 `<pre><code>` 已经是 highlight.js 高亮完成态；克隆入口保留了 `hljs.initHighlightingOnLoad()`，对已高亮标记再跑一遍，产出双层嵌套 span（`<span class="hljs-tag"><span class="hljs-tag">…`），颜色类错位。对比两侧该块的 `innerHTML` 直接实锤。
- 修复：克隆入口删除 `initHighlightingOnLoad()` 调用（脚本本体保留）。修后 clone-loop 退出 0，`ready_for_review`，`exactPixel` 为空——四个状态比较零精确像素差。

### 附带发现

- maintainability 的 hotlink 扫描连 HTML 注释里的引用也抓（目标页注释掉的 `localhost:3002` dev 链接被算作 residual）。本轮按"删注释残渣"处理；扫描器是否跳过注释留待后续评估。
- `once:false` 的 AOS 页面在瞬间跳底时元素不触发 reveal，`revealed` 状态必须配 `scrollStops` 逐停点（每停点 80ms 足够 AOS 的 rAF 处理器跟上）。

## 下次开工前要检查的陷阱

只有在上面有真实失败时，才把下面的块追加到 `docs/experience/traps.md` 的 Active traps 下面。没有新陷阱就删掉这个代码块。

```yaml
id: trap-0015
status: active
surfaces: [screenshot, viewport, parity]
symptom: 整页截图后 strict 像素残差巨大且位置固定；被指认的元素在克隆里"缺失"，但 measure 状态快照显示两侧 opacity/visibility 一致。
cause: screenshotFullPage 拉高视口到整页高度再截图；100vh/min-height:100vh 的页面布局随视口高度变化，截图拍到的是变异后的页面。
avoid: 整页截图只用 fullPage:true（captureBeyondViewport），不改视口尺寸；滚动条由 preparePage 的 CSS 隐藏来兜住宽度。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-aos-vh-screenshot-and-double-highlight.md
regression_tests: manual: 100vh 页面（aos-demo 样本）整页截图前后 scrollHeight 必须一致
```

```yaml
id: trap-0016
status: active
surfaces: [html, highlight, parity]
symptom: 克隆与目标 DOM 逐字节一致，但个别代码块文本区域有几十到几百像素的固定色差；跨轮次完全相同。
cause: 目标页捕获的 DOM 已含 highlight.js 高亮完成态；克隆保留 initHighlightingOnLoad() 对已高亮标记二次处理，生成双层嵌套 span 与错位颜色类。
avoid: 克隆入口不要重放运行时一次性变换（高亮、markdown 渲染等）；捕获产物已是终态时删掉对应的 init 调用，或先还原再执行。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-aos-vh-screenshot-and-double-highlight.md
regression_tests: manual: 含 hljs 的捕获产物克隆后比较 pre>code 的 innerHTML 不得出现双层 hljs-* 嵌套
```

## 可以删掉的临时代码

把确认无用的文件第一行标成 `@replica-rotten`，或改成 `*.obsolete.*`。当天复盘的 `pnpm recap --apply-clean` 只会删这些，外加 `temp/`。
