# Oracle 循环

决策背景见 `.agents/notes/proposed/2026-11-22-oracle-loop-and-maintainability.md`。这里只写怎么跑。

脚本是眼睛和手，模型不能自行宣布完成。像素分是必要的，但不是充分的：源码不可维护，就算截图接近，也算失败。 启用 `vue-router` 时，站内裸 `<a href="/...">` 与 document 点击劫持主导航分别记为 `spa-raw-internal-anchor` / `spa-click-hijack-primary`，同属可维护性失败；修法是 `SiteLink`/`RouterLink`，见 `docs/playbook.md` 与 `docs/snippets/SiteLink.vue`。

```bash
pnpm dev:api
pnpm dev:web
node scripts/clone-loop.mjs --site <site-id>
```

汇总报告在 `temp/clone-loop/<site-id>/report.json`。测量与视觉阶段报告写入本轮 `temp/clone-loop/<site-id>/runs/<run-id>/`。阶段未完成时，汇总报告的 `incomplete` 字段给出阶段、原因和预期报告路径。重点查看以下字段：

- `status`：`ready_for_review`、`failed`、`adapt_failed`、`failed_with_residuals` 或 `incomplete`
- `next`：下一刀的锚点，通常是最差的一个区块或一条可维护性失败。整站流程只修这一项；单页流程可合并同路由、同阶段且有证据的残差（见 `web-replica-parity` skill）
- `residuals`：还没过的证据清单
- `stage` / `brief`：当前停在哪一阶段，以及给模型看的短摘要
- `stuck`：同一条 `next` 是否已熔断
- `exactPixel`：色差阈值为 0 时的精确像素残差，只作证据，不单独挡住 `ready_for_review`

默认 `pixelThreshold` 仍是 `0.1`，用来忽略抗锯齿一类的细微色差。不要为了“更严”把它改成 `0`：那会把满页散点都当成失败，循环会去修不可维护的噪声。若感知比对已通过、但精确像素差异达到 1% 及以上，`brief` 会写出 `exact_residual`，供人审查时判断是不是真的 1:1。

## 动画状态预算与残差身份

profile 声明 `animationStates` 时，visual 会按 `route@viewport@state` 出结果；残差身份（`residuals`、`memory.json` 的 resolved/open、`stuck` 熔断）都带 state，同一个 section 在不同状态下的失败是两条独立线索，修掉一条不会掩盖另一条。

整页与区块预算默认仍是 `strictMaxDiffRatio` / `adaptMaxDiffRatio`。滚动中间态或 reveal 进行中的状态残差天然更高，可以给单个状态声明自己的预算，不要为此放宽整页阈值：

```json
{
  "visual": {
    "strictMaxDiffRatio": 0,
    "stateMaxDiffRatio": { "sweeping": 0.02 }
  }
}
```

路由级 `routes[].visual.stateMaxDiffRatio` 优先于 profile 级；未声明的状态回退到默认预算。预算只对声明的状态生效，写进档案前先用 `capture-animation-states` 的快照确认该状态可复现。

## Canvas / WebGL 区块只做状态证据

含 `<canvas>` 的区块在视觉比较中标 `canvas-evidence`：像素残差和 diff 图仍然记录（score / mismatched / blame 保留在 report.json），但既不算 strict 失败，也不算 strict 通过——`pass` 是 `null`，不会进 `next` 或 `residuals`。Canvas 内容不承诺 1:1；它的可复现性由 `capture-animation-states` 的状态快照（计算样式、运行中的动画）和人工审查兜底。区块整体缺失（`section-missing`）仍按 composition 失败处理，canvas 语义不豁免结构问题。

退出码：0 才能进入人工审查；2 表示 strict 或可维护性未过；3 表示只剩 adapt；4 是带着残差收工。收工用：

```bash
node scripts/clone-loop.mjs --site <site-id> --conclude
```

不要在修复循环里重拍参考图，也不要把模型的口头判断写进完成说明。目标站改版后，用 `scripts/compare-target.mjs` 先对比再 `--accept` 刷新档案，见 `docs/target-update.md`。

## 组件级渐进门禁（给 AI 用）

循环按阶段往前走，前一阶段没过就不会把后一阶段当成 `next`，也不会跑更贵的视觉比对：

1. 分析门禁（含本地 Hono `/api/mock` 健康检查，不是 Cloudflare Workers 路由）
2. 可维护性
3. 共用组件骨架（`analysis/components.md` 里的 shared components 必须存在；有 `components.json` 时还要通过消费者与 HTML partial 实际引用门禁）
4. 页面拼装（地标、顺序、页面专用块）
5. 盒模型与计算样式
6. 视觉残差（像素图只作后证；strict 的视觉残差仍挡住 `ready_for_review`）
7. 交互回放

模型只读 `brief` 和 `next`，残差全文在 `report.json`。整站流程只修 `next`；单页流程可从 `report.json` 按路由和阶段取最少必要残差，合并证据明确、定位清楚且互不改变布局、状态、共用组件或测量前提的项，每批只复验一次（见 `web-replica-parity` skill）。源码还没创建时先用 `check-gates --analysis-only` 过开工门禁；它把实际 partial 引用标为未验证，拼装后必须再用默认门禁或 `clone-loop` 验证。同一条 `next`（同一阶段、路由、视口、动画状态、选择器、原因）连续失败 4 次会把 `stuck` 设为 true，此时应停止并跑 `node scripts/recap-daily.mjs`，不要反复修同一项。先前已修复又复发的残差会标 `regression`，记在 `temp/clone-loop/<site-id>/memory.json`，并进 residuals，不另建 fixtures 里的缺陷文件。

## 普通交互检查

profile 的 `routes[].checks` 支持 `click`、`type`、`fill`。断言：

- `expectText: { selector, includes }`：等待目标 locator 出现并包含文本。
- `expectCount: { selector, count }`：等待匹配元素数量等于 `count`，用于删除、收起或列表增删。

检查按数组顺序执行，同一个页面状态会保留。删除类交互应至少写一条“新增后数量增加”和一条“删除后数量归零”。

## 如何抓取目标站计算样式

分析阶段要从线上目标站（不是正在跑的克隆）记录区块几何框和计算样式。只打开公开页，用 GET。年龄门可以关掉。不要登录，不要打开 `/api/` 或 `/requisition`，不要向目标站提交表单或写入数据。

来源优先用档案里的可选字段 `targetBaseUrl`，也可以在命令行传 `--target`：

```bash
node scripts/capture-sections.mjs --site <site-id> --from-target
node scripts/capture-sections.mjs --site <site-id> --from-target --target https://www.example.com --route home
```

文件落点：

- 目标站计算样式和几何框：`fixtures/sites/<site-id>/styles/<route>.<viewport>.json`（`source` 为 `"target"`）
- 目标站 `targetSelector` / `boxes` 会合并进 `fixtures/sites/<site-id>/sections.json`，不会覆盖克隆侧的 `selector`
- 抓取摘要：`temp/clone-loop/<site-id>/target-capture.json`

一次 `--from-target` 会先收集本次选中的所有路由与视口证据，再统一发布。任一路由或视口导航异常、或主文档返回非 2xx 时整轮失败：已有 `styles/` 与 `sections.json` 保持原字节，`target-capture.json` 写入 `status: "failed"`、`published: false` 和逐条 `failures`（路由、视口、HTTP 状态、请求/最终 URL 或导航错误），本轮成功的观察留在 `summary`，历史行单列到 `previousSummary`，CLI 退出 1。全部成功后才写文件并退出 0。`--route` 成功时仍只合并选中路由的摘要行；失败轮不会把历史摘要当成已发布结果。

之后 `clone-loop` 会把克隆上的计算样式跟这些目标 fixtures 对比，并在报告的 `next` / `residuals` 里指出出错的区块（例如 `home@desktop #hero` 的 `style-mismatch`）。

`--from-clone` 只读 `profile.baseUrl` 上的克隆，结果写到 `temp/clone-loop/<site-id>/clone-styles/`，不会覆盖 `fixtures/.../styles/`。

## 参考图来源

参考图采集与分析阶段的实测分开：

```bash
node tests/parity/visual.mjs --site <site-id> --capture-reference --allow-strict-capture
node tests/parity/visual.mjs --site <site-id> --capture-reference --target https://www.example.com --allow-strict-capture
node tests/parity/visual.mjs --site example --capture-reference --clone-source --allow-strict-capture
```

`--capture-reference` 默认访问 `profile.targetBaseUrl`，显式 `--target` 可覆盖；两者都没有时直接失败，不会从实现地址截参考图。目标返回 5xx 或导航失败时不会写参考图，也不会改动已接受的基线或 `sources.json`；参考图先写入本轮专用的临时目录。所有获准采集的路由和视口都成功后，才一起替换参考图和来源记录。未授权截取的 strict 路由继续跳过。只有模板自带的本地 example 才用 `--clone-source` 从 `profile.baseUrl` 生成本地参考，结果标成 `clone-source`。正常实测永远访问 `profile.baseUrl`。新参考的来源会写进 `fixtures/sites/<site-id>/baselines/sources.json`，报告每条结果带 `reference` / `actual` 的来源种类、请求/最终 URL 和图像路径；旧图没有记录时是 `unknown`，不能当目标来源。strict 的 `--allow-strict-capture` 门槛和修复循环禁止重拍保持不变。

## 视口专属提示

桌面和手机布局经常不是同一套 DOM。不要靠一次标题匹配去绑两个视口。在 `fixtures/sites/<site-id>/sections.json` 里为每个区块声明提示：

- `viewports`：只在这些视口里尝试；没写就两个都试
- `absentViewports`：明确说某个视口没有这块（例如只在手机出现的区块）
- `targetSelectors`：`{ "desktop": "header.hero", "mobile": "section.mhero" }`。某个视口写成 `null` 也表示该视口没有这块
- `targetHeadings` / `targetTexts`：按视口给出标题或可见文案
- 单层的 `targetSelector` / `heading` / `targetText` 仍是所有视口的后备

视口专属 `targetSelectors` 会先于地标、标题搜索和以前抓取留下的通用选择器。这样不会把只在手机出现的区块硬绑到桌面，也不会让标题搜索误打到别的大容器。

同一条也可以拆成 `home.desktop` / `home.mobile` 两份列表；共享列表加上面这些字段即可，不必复制整页。

## 区块语义证据（显式 opt-in）

老 profile 不启用时没有新增要求。要在目标分析阶段顺便记录浏览器 ARIA 语义，在 profile 顶层显式启用：

```json
{
  "semanticDom": { "enabled": true }
}
```

可选 `semanticDom.routes: ["home"]` 只选中部分路由；单条路由可用 `"semanticDom": false` 退出。路由需要手机菜单或弹层的前后对照时，再声明唯一一个点击状态：

```json
{
  "name": "home",
  "path": "/",
  "mode": "strict",
  "semanticState": {
    "name": "menu-open",
    "viewports": ["mobile"],
    "target": {
      "selector": "#menu-toggle",
      "expect": { "selector": "#menu-panel", "visible": true }
    },
    "local": {
      "selector": "[data-menu-toggle]",
      "expect": { "selector": "[data-menu-panel]", "visible": true }
    }
  }
}
```

profile 可设 `revealOnCapture: true`：目标参考与克隆测量先滚动到底触发 scroll reveal，再回到顶部冻结动画、截图。之后截图和测量前会冻结 CSS 动画、过渡和可暂停的脚本动画，目标参考与克隆使用同一确定性相位；不要用动画相位碰运气。

`semanticState` 只支持 `action: "click"`。`target` / `local` 可以写不同的选择器、`expect.visible` 或 `expect.includes`；两边都必须是唯一 locator。点击状态期间会拦截所有网络请求和导航，只验证纯客户端状态；状态前后分别存证。

披露控件可选 `disclosure` 布尔字段。省略时，如果局部 `expect.visible` 为 true（含简写）且本地触发器在第一次点击前已经声明 `aria-expanded`，Oracle 自动做打开、收起的往返验收；显式 `true` 即使本地漏写 `aria-expanded` 也要求往返，显式 `false` 保留旧的一次点击行为。往返要求面板起始关闭，第一击验证原有打开期望（含文本规则）和同一控制器的 `aria-expanded="true"`，并在打开态采集原有语义快照；第二击验证同一面板隐藏（节点被移除也算关闭）和 `aria-expanded="false"`，收起阶段不沿用打开文本约束。歧义选择器不会通过，打开或收起失败都归入 `interactive`，报告会标明阶段；收起失败时仍保留第一击采集的打开态证据。打开和收起各自在同一个等待窗口内反复整轮采样，只有同一轮同时满足面板条件与对应 `aria-expanded` 才算通过；先出现面板、稍后才改 ARIA 的错时动画不能拼成通过。目标证据采集和 `trace-css --state` 仍是打开态的一次点击，旧档案无需重采。

`capture-sections --from-target` 在同一个先收集后发布的批次里，为每个选中路由、视口和状态写：

- `fixtures/sites/<site-id>/semantics/<route>.<viewport>.default.json`：交互前证据
- `fixtures/sites/<site-id>/semantics/<route>.<viewport>.<state>.json`：点击后证据，带 `beforeState` 和 `action`

证据包含 `source: "target"`、路由、视口、状态、每个区块的 `status`（`visible` / `hidden` / `missing` / `ambiguous` / `error`）、快照摘要和按顺序投影的 ARIA 节点。目标采集不猜候选：sections.json 里视口专属 `targetSelectors` 优先，其次 `targetSelector`，最后才是克隆 `selector`；零个或多个匹配都写进 `missing` / `ambiguous`，不会取第一个。任一视口或语义状态失败时，整轮仍不发布样式、sections.json 或语义档案。

`measure` 只读这些已发布的档案。缺少本轮要求的默认或点击状态证据、目标区块缺失或二义、本地选择器缺失或二义都会失败；目标上隐藏的区块不要求本地对应。无语义 `div` / `span` 包装差异不改 ARIA 投影，因此不报差异。静态语义差异按 `composition` 进入 `next` / `residuals`，并点名区块和节点路径；点击状态失败按 `interactive` 进入。`absentViewports` 和 `viewports` 继续由 sections.json 决定要检查哪些区块。

## 子元素样式探针

区块容器的计算样式经常只是 `16px` 正文，标题字号、字重在子节点上。可选字段 `styleProbes` 会相对**区块根节点**再抓一层：

```json
{
  "id": "hero",
  "selector": "[data-component='hero']",
  "targetSelectors": { "desktop": "header.hero", "mobile": "section.mhero" },
  "styleProbes": [
    { "id": "heading", "selector": "h1" },
    { "id": "kicker", "selector": ".kicker", "viewports": ["desktop"] }
  ]
}
```

也可以写成 `{ "desktop": [...], "mobile": [...] }`。探针选择器是相对该区块根节点的 `querySelector`，不要写页面级绝对路径。结果写在 `fixtures/sites/<site-id>/styles/<route>.<viewport>.json` 对应区块的 `probes` 里。`clone-loop` 会把这些子样式和容器样式一起对比；失败时 `next` / `residuals` 仍指向该区块（例如 `home@desktop #hero`），证据条文会带上探针名和属性（例如 `hero heading font-size`）。

## 按需 CSS 规则追踪（只读）

样式 fixture 只能指出哪个区块、探针和属性的值不同。要追到规则来源时，用独立 CLI 对**一个**区块或 `styleProbe` 的**一个**属性做 Chromium 诊断：

```bash
node scripts/trace-css.mjs --site <site-id> --route <name> --viewport <name> \
  --section <section-id> --property <css-property> --side target|clone \
  [--state <name>] [--probe <style-probe-id>] [--pseudo before] [--target <origin>]
```

- 复用 `tests/parity/profiles/<site-id>.json` 和 `fixtures/sites/<site-id>/sections.json`，包括视口提示和 `styleProbes`。`--side target` 使用 `profile.targetBaseUrl`（或 `--target`）和 `capture-sections --from-target` 相同的公开 GET 准备；被阻止的路径不会打开。`--side clone` 使用 `profile.baseUrl`。
- `--state` 复用显式配置的 `semanticState`，按已有只读点击保护执行；`--probe` 选择区块根节点下的子探针；`--pseudo` 支持 `before`、`after`、`marker`、`selection`、`placeholder`、`first-line`、`first-letter`、`backdrop`、`file-selector-button`。
- stdout 只有一份有界 JSON，机器可直接消费；日志和错误摘要走 stderr。节点缺失、不唯一、CDP 不可用、状态打不开或目标路径被阻止时，JSON 带 `status: "error"` / `"unsupported"` 和 `diagnostics[].code`，CLI 退出 1。`status: "partial"` 表示计算值已读到，但样式表身份、源文本或源范围缺失，退出码仍是 0。
- 浏览器给实际值：`computed.value`。CDP 匹配规则一律标 `evidence: "candidate"`，同时保留内联、继承、user-agent、media、container、supports、scope、layer 和伪元素条件。`selection.winner` **永远为 null**；多候选或同值来源只写进 `selection` 的证据，不宣称唯一胜者。
- 每条候选带样式表身份：`sourceURL`、`styleSheetId`、`origin`、`isInline`、`contentHash`，以及可复核的 `range`。`rangeScope: "stylesheet-text"` 表示范围相对 CDP 返回的样式表文本，行列从 1 起、end 不含；`startLine` / `startColumn` 是该样式表在文档资源中的起点。`declarations[].raw` 保留源码片段，`varRefs` 和顶层 `variables` 保留 `var()` 原文与实际计算值。
- 这是诊断入口，不写档案、不改参考图、不进入现有视觉阈值或分阶段裁定。一次只追一个节点和一个属性；候选、诊断和文本都有上限。没有 CDP 证明时保留候选，不把候选写成已确认的因果关系。

## `--route` 会合并摘要

`--route home` 只会重抓指定路由，但会把新的 `route@viewport` 行合并进已有的 `temp/clone-loop/<site-id>/target-capture.json`，不会丢掉其他路由的上次结果。不带 `--route` 的完整抓取仍会重写整份摘要。
