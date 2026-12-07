# 2026-11-28 scrollreveal-fixed-boxes-live-counter-and-raw-first

- date: 2026-11-28
- site: scrollreveal
- routes: home（cloneBasePath /sr，双视口双状态）

## 发生了什么

这个样本从 `failed`（composition）走到 `ready_for_review`，期间四个真实失败，全部修复并验证。

### 1. 渲染 DOM 当克隆起点：一次性变换终态被烙进产物

- 现象：composition 阶段 `animation-element-missing`——目标 fixture 里 `.load-hidden` 元素的 className 在克隆侧对不上。
- 原因：ScrollReveal 的元素在捕获时（reveal sweep 之后）已全部 reveal，`load-hidden` 类被站点 JS 移除、SR 加了 `data-sr-id` 和 inline 可见样式。把这份渲染 DOM 当克隆入口，SR 的 init 再跑一次，生命周期起点与真站（未处理状态）不同，状态快照永远对不齐。highlight.js 的双层高亮（trap-0016）是同一类问题的另一实例。
- 修复：**JS 生命周期站用原始 HTTP HTML + 资源本地化当克隆起点**——`load-hidden` 完好（37 处）、0 个 `data-sr-id`、代码块未高亮；`bundle.js`/SR 库在克隆上首跑，生命周期与真站一致。修复后 composition 直接通过。
- 定位手段：对比 `curl` 得到的原始 HTML 与 `page.content()` 渲染 DOM 的差异（load-hidden 37 vs 1、data-sr-id 0 vs 36）。

### 2. fixed 元素在滚动状态下测出错误文档坐标

- 现象：crown（`position:fixed` 顶栏）区块评分 0.95 却与页面顶部 0 个红像素——评分裁到了错误区域。
- 原因：`readSectionBoxes` 用 `rect.y + window.scrollY` 换算文档坐标。fixed 元素的 rect 相对视口，scrollStops 下到底后 `0 + 4451 = 4451`，评分把页面底部条带当成了顶栏。整页截图（captureBeyondViewport）里固定元素渲染在页面顶部，正确坐标就是 `rect.y`。
- 修复：`readSectionBoxes` / `discoverSections` / capture 的 boxOf 对 `position:fixed` 不加滚动偏移。修后 crown 残差从 4699（裁错区域）降到 128（真实计数差值）。
- 定位手段：比较 section 评分（0.95）与 diff 图红色像素分布（顶部区域 0 个），推断裁剪框错位。

### 3. 第三方实时计数：GitHub star 数是活的

- 现象：crown 剩 128/167 像素差，两态固定在 star 数字区域。
- 原因：站点 `bundle.js` 的 `fetchStargazers` 请求自己的公开接口 `https://scrollrevealjs.org/api/stargazers`（= GitHub 实时星数，40 分钟内 19,996→22,474），4 秒 rAF 动画从静态 18,000 滚到实时值。克隆若直连目标 API 是运行时热链；基线又只记录了捕获瞬间的值。
- 修复（三步）：
  1. `capture-api` 被动收下接口 → `/api/mock/scrollreveal/get/api-stargazers`，改写 `bundle.js` 的取数路径（原始捕获值保留为 provenance 文件）。
  2. mock 值钉到基线捕获时的稳定值（manifest 里记 `capturedValue` / `replayValue` / 说明）。
  3. 状态等待覆盖动画时长：`initial.wait` 500 → 4500ms，让计数器落定后再截图。
- 状态协议一致性：改 wait 后必须重采目标 fixture（`capture-animation-states`）——fixture 与克隆必须在同一采样时点，否则 500ms 与 4500ms 的站点状态不同（`load-hidden` 时序差异）。

### 4. contract 把部署前缀当成路由身份

- 现象：`check-contract` FAIL：`final path / vs /sr/`。
- 原因：契约直接比较目标与克隆的最终 pathname，没有剥掉各自的 base path。AOS 两侧 base path 相同（`/aos`）掩盖了这个问题；SR 只有 cloneBasePath `/sr` 才暴露。
- 修复：比较前按 `targetBasePath` / `cloneBasePath` 剥前缀；`targetBasePath` 与 `cloneBasePath` 是部署前缀，不是文档身份。

### 附带

- hotlink 扫描跳过 HTML 注释（`stripHtmlComments`，parse5 定位）：IE 条件注释里的旧 shim 与注释掉的 dev 引用不再被判 hotlink；script 字符串里的 `<!--` 不受影响。
- 压缩 HTML 的 maintainability：新增 `reformatHtml`（块级边界断行，文本节点逐字保留），37 行/29.8KB 的压缩 shell → 274 行、平均行长 123，过 240 限制。

## 下次开工前要检查的陷阱

```yaml
id: trap-0017
status: active
surfaces: [measure, visual, sections, fixed-header]
symptom: fixed/sticky 组件（顶栏、浮动按钮）的区块评分与 diff 图对不上；评分很低但该区域几乎没有红色像素，或分数忽高忽低随滚动状态变化。
cause: 区块测量用 rect + scrollY 换算文档坐标；fixed 元素的 rect 相对视口，滚动后坐标被加上 scrollY，评分裁剪到错误区域。整页截图里固定元素渲染在页面顶部。
avoid: 测量区块框时对 position:fixed 元素不加滚动偏移；滚动后 fixed 不进入 captureBeyondViewport 整页截图（滚动状态该区块无像素可评，目标/克隆一致）。sticky 元素保留 rect + scrollY：截图把它渲染在当前卡住位置，与公式一致（已由 section-boxes-e2e.test.js 钉住）。
first_seen: 2026-11-28
source_lesson: docs/experience/lessons/2026-11-28-scrollreveal-fixed-boxes-live-counter-and-raw-first.md
regression_tests: manual: fixed 顶栏页面在 revealed 状态下 section 评分与 diff 红色像素分布一致
```

```yaml
id: trap-0018
status: active
surfaces: [animation, live-data, api-mocks, parity]
symptom: 同一处文本区域在多轮比较里残差几十到几百像素且数值每轮变化；放大看是第三方计数（GitHub star、下载量）或实时数据。
cause: 页面运行时请求第三方/自有公开接口获取实时数字，并用定时器动画到目标值；基线只固定了捕获瞬间的值，克隆直连接口则每轮值都不同，状态等待不足则停在动画中间。
avoid: 分析阶段被动捕获公开接口（capture-api）并改写为 /api/mock；mock 值钉到基线捕获时的稳定值并在 manifest 记录 provenance；状态 wait 覆盖动画时长（4s 动画至少 4.5s），改 wait 后重采目标 fixture 保持采样时点一致。
first_seen: 2026-11-28
source_lesson: docs/experience/lessons/2026-11-28-scrollreveal-fixed-boxes-live-counter-and-raw-first.md
regression_tests: manual: 含实时计数的页面 clone-loop 两态零残差且 mock manifest 带 capturedValue/replayValue
```

```yaml
id: trap-0019
status: active
surfaces: [capture-html, clone-start, animation, hydration]
symptom: 克隆与目标的结构/状态快照对不齐（元素 className、inline style 或代码高亮与目标 fixture 不同），但页面视觉看起来接近；状态比较报 animation-element-missing 或固定色差。
cause: 用渲染后的 DOM（page.content）当克隆起点，里面烙着一次性变换的终态：SR 的 data-sr-id/inline 样式/hljs 高亮/第三方注入 iframe。克隆再次运行同一运行时脚本时生命周期起点与真站不同，产生二次变换或状态分歧。
avoid: JS 生命周期站（滚动动画、代码高亮、框架 hydration）用原始 HTTP HTML + 资源本地化作为克隆起点，让站点脚本在克隆上首跑；渲染 DOM 只适合静态页面。第三方运行时注入的节点（stripe iframe）从入口清除。
first_seen: 2026-11-28
source_lesson: docs/experience/lessons/2026-11-28-scrollreveal-fixed-boxes-live-counter-and-raw-first.md
regression_tests: manual: 生命周期站的克隆入口 0 个 data-sr-id/hljs 终态标记，load-hidden 等前置类完整
```

## 可以删掉的临时代码

把确认无用的文件第一行标成 `@replica-rotten`，或改成 `*.obsolete.*`。当天复盘的 `pnpm recap --apply-clean` 只会删这些，外加 `temp/`。
