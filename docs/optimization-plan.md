# 复刻能力优化计划（2026-11-28）

目标：把“找个站试一下”变成可重复的工程能力，先修基础设施再扩站点样本。

## P0

### 1. 自动 DOM 分段

状态：已实现基础库、CLI，并接入 `capture-html` 采集流程。

- `packages/parity/src/html-split.js`
  - parse5 读源码位置。
  - 只切 body 直接 header/footer 和 main 直接 section。
  - 保留原始切片空白，嵌套 section 不重复。
- `scripts/split-html.mjs`
  - `--file`、`--write`、`--out-dir`、`--prefix`、`--json`。
- 测试：`html-split.test.js`。
- `scripts/capture-html.mjs`：
  - 抓目标渲染 HTML，写 `fixtures/sites/<id>/html/<route>.<viewport>.html`。
  - `--write-clone` 时自动生成 `<clone-root>/index.html` 和 `partials/*`。
  - `--force` 才覆盖已有入口。

验收：

- 嵌套 section 不被拆碎。
- `.desktop.mobile` 这类 inline 文本不被格式化插空格。
- 分段后 index 行数/字节满足维护性门禁。

### 2. 动画状态契约

状态：已实现规范与浏览器快照 CLI；measure 与 visual 都按状态裁定，baseline 带 state 后缀。

- `packages/parity/src/animation-state.js`
  - `animationStates` 校验：唯一 name、非负 time、scrollY top/bottom/sweep/数字、wait 0..5000。
  - `applyAnimationState`：滚动、CSS/WAAPI seek、anime/GSAP seek。
  - `snapshotAnimationState`：computed opacity/visibility/transform、running animations。
- `scripts/capture-animation-states.mjs`
  - 支持 `scrollStops` 显式停点。
  - `--site`、`--route`、`--screenshots`、`--json`。
  - 输出 `fixtures/sites/<site-id>/animation-states.json`。

验收：

- 同一 profile 状态在目标与克隆都能重放。
- ScrollReveal 类站记录 reveal 后元素状态。
- GSAP 类站记录时间点，不靠等待。

### 3. Hydration 检测

状态：已实现库与 CLI，并默认接入 check-gates：有 targetBaseUrl 就必须有 hydration.json。

- `packages/parity/src/hydration.js`
  - Next/Nuxt/React 标记 `required`。
  - Astro capo/hydration 标记 advisory。
- `scripts/check-hydration.mjs`
  - 写 `fixtures/sites/<site-id>/hydration.json`。
  - `--fail-on-required` 可选 fail-fast。

验收：

- framework 页面在进入像素循环前就能被分类。
- 不把普通 module script 误判成 hydration。

### 4. 运行时闭包审计

状态：已实现库与 CLI，并默认接入 check-gates：有 targetBaseUrl 就扫描 apps/web 目标热链。

- `packages/parity/src/runtime-closure.js`
  - 扫 HTML/CSS/JS 中目标 origin。
  - 覆盖 canonical、og:image、preconnect、srcset、CSS url()、@import。
- `scripts/check-runtime.mjs`
  - 扫 `apps/web`，写 `temp/runtime/<site-id>.json`。
  - 有 finding 退出 1。

验收：

- canonical/og/preconnect 不再漏过。
- 第三方外链文本不被误判为目标资源。

## P1

### 5. Base path / 尾斜杠

状态：已实现（见第四/五轮结果）。

- profile 增加 `targetBasePath`。
- `routeUrl`、contract、visual、measure、discovery 共用同一路径合成函数。
- 尾斜杠策略显式：`preserve` / `strip` / `add`。

验收：

- GitHub Pages `/aos/`、Vite `/playground` 回退、目标 301 都不再靠手改。

### 6. 视觉/测量接入 animationStates

状态：已实现（见第三轮结果与第十轮的滚动状态协议）。

- `visual` 与 `measure` 按状态生成 `route@viewport@state` 结果。
- 目标与克隆都执行同一状态序列。
- 失败分类：`animation-state`，不混入 `pixel-diff`。

## 测试顺序

1. 跑 `node --test packages/parity/src/html-split.test.js packages/parity/src/hydration.test.js packages/parity/src/animation-state.test.js packages/parity/src/runtime-closure.test.js`。
2. 跑 `pnpm test`。
3. 用 `scripts/split-html.mjs` 对现有失败样本做 dry-run，确认不改变 inline 文本。
4. 用 `check-hydration` 对 v-gsap/GSAP Vault 生成证据。
5. 用 `capture-animation-states` 对 ScrollReveal/GSAP Vault 生成状态快照。
6. 用 `check-runtime` 扫 `apps/web` 当前站点。

## 已知未完成

（本节记录 P0/P1 阶段的快照，各项均已落地：base path/cloneBasePath 与尾斜杠策略、animationStates 参与 measure/visual 裁定、hydration 与 runtime closure 默认进入 `check-gates`、canvas/WebGL 只做状态证据。当前待办见文末「P1 剩余」。）

## 本轮测试结果

- `pnpm test`：220 Node + 5 API 通过。
- `scripts/split-html.mjs`：v-gsap 的 app-root 包裹 main 已能识别 16 个顶层 section；GSAP Vault 识别 8 个。
- `check-hydration`：v-gsap 判为 `vue-nuxt required`；GSAP Vault 判为 `static`。
- `check-runtime`：发现 v-gsap `cover.png`、GSAP Vault `og:image`、ScrollReveal `share.png` 与目标 origin。
- `capture-animation-states`：ScrollReveal 桌面 sweep 后仍只有 9/36 元素可见；说明 sweep 不是充分状态，还需要记录滚动停点和逐元素状态。

## 本轮暴露的不足

1. **animationStates 未参与 visual/measure 裁定**
   - 现在只能生成证据，不能阻止“截图过了但动画状态没对齐”。
2. **ScrollReveal 的 sweep 不足**
   - 需要显式 scroll 停点数组，或多个状态，而不是一次滚到底。
3. **DOM splitter 尚未接入 capture 流程**
   - 目前是 CLI/库，未自动替换人工拆段。
4. **hydration 与 runtime closure 未接入 gate**
   - 现在靠人跑，可能被跳过。
5. **base path / 尾斜杠未实现**
   - `/playground`、`/aos/` 仍靠手改。
6. **parser 只处理 section/header/footer**
   - 超长 nav、div 仍可能需要二次拆分。

## 第二轮补充结果

- `animationStates` 已进入 measure：ScrollReveal 被裁出 `animation-opacity` / `animation-element-count`，不再只报像素差。
- `scrollStops` 已加入状态协议，可传显式滚动停点。
- `check-gates` 新增：
  - 默认 hydration：v-gsap 直接失败，理由 `vue-nuxt required`。
  - 默认 runtime closure：GSAP Vault 抓到 `og:image` 目标热链。
- 仍需解决：
  - visual 已按状态出图；仍需为状态建立独立的 section 比较/预算策略。
  - ScrollReveal 目标/克隆状态差异证明“静态 DOM 快照”不能替代滚动序列。
  - base path 未实现。

## 第三轮结果

- visual 已按 `animationStates` 生成：
  - `fixtures/.../baselines/home.desktop.initial.png`
  - `fixtures/.../baselines/home.desktop.revealed.png`
  - mobile 同名状态。
- 目标参考和克隆实际都先 `applyAnimationState` 再截图；diff/actual 文件名带 state。
- `sources.json` 记录 state。
- oracle residual 保留 state。
- ScrollReveal 实测生成 4 个状态 baseline；比较结果：
  - desktop initial 40.3%
  - desktop revealed 53.4%
  - mobile initial 47.2%
  - mobile revealed 60.9%
- 定向测试：visual/shoot/clone/oracle/animation-state 共 26 个通过。
- 全量 `pnpm test` 本轮被既有浏览器用例拖到超时，未作为通过依据；此前全量为 220 Node + 5 API。

## 第四轮结果

- base path 端到端：
  - AOS profile：`targetBasePath=/aos`、`cloneBasePath=/aos`、route `/`。
  - 发现：1 路由 `/`，`complete=true`，`verified`。
  - clone-loop：`ready_for_review`。
  - contract：`PASS aos /`。
- 新增/更新测试：
  - `rebasePathUnderBase` / `rebaseInventoryPaths`
  - profile base path 校验
  - contract base path 参数
  - baseline state 后缀
- 定向测试：base path、visual、shoot、contract、profile、route identity 均通过。
- 未改：
  - 尾斜杠策略。
  - `css-trace` / `target-update` 已传 base path 和尾斜杠策略。

## 第五轮结果

- `applyTrailingSlash`：`preserve` / `strip` / `add`。
- base path + trailing policy 已接入：
  - discovery seed
  - capture-sections
  - capture-animations
  - capture-animation-states
  - check-hydration
  - capture-api
  - visual / measure
  - contract
  - css-trace / target-update
- AOS 回归：
  - discovery：1 路由 `/`，verified。
  - gate：通过。
  - clone-loop：`ready_for_review`。
  - contract：`PASS aos /`。
- 定向测试：base path/trailing/profile/route/contract/capture/shoot/visual 共 67+ 通过。

## 第六轮结果

- `capture-html` 已接入自动 splitter。
- AOS dry-run：
  - desktop/mobile 原始 HTML 均 20,923B。
  - clone 入口自动生成 8 个 partial。
  - include 链完整：header + 6 section + footer。
- 加 `capture-html --self-test`，进入 `pnpm test`。

## 第七轮结果

- hydration/runtime 已进入默认 check-gates：
  - 有 `targetBaseUrl` → 必须有 `fixtures/sites/<id>/hydration.json`。
  - strict 路由遇到 required hydration 失败；adapt 路由允许。
  - runtime closure 始终扫 `apps/web`，目标热链直接失败。
  - 没有 `targetBaseUrl` 的 example 保持兼容。
- 实测：
  - AOS：hydration static，runtime clean，gate 通过。
  - v-gsap：hydration required + `cover.png` hotlink，gate 失败。
  - GSAP Vault：`og:image` hotlink，gate 失败。
- 全量测试：225 Node + 5 API 通过。

## 第八轮结果（2026-11-28）

- **capture-html 资源本地化**：新增 `packages/parity/src/asset-localize.js`。
  - 从 `assets/manifest.json` 建 URL→key 映射（完整 URL 精确匹配 + 去 query 唯一回退）。
  - parse5 定位、属性级 surgical 重写：`src`/`href`/`srcset`/`poster`、inline `style` 与 `<style>` 块的 `url()`/`@import`。文本节点、script 内容、属性顺序、引号风格、空白全部原样保留。
  - 分类计数：rewritten / missing（映射命中但文件未落盘）/ unmapped（目标 origin 未收录）/ external（第三方）。页面链接、iframe、未映射 script src 只在命中时改写，不制造噪音。
  - `capture-html --write-clone` 在 split 前本地化；JSON 与 stderr 摘要带计数和逐条 URL。raw HTML 仍保留原样作证据。
- **Vite 多页入口自动发现**：`apps/web/vite.config.ts` 的 rollup input 改为扫描 `apps/web/**/index.html`（跳过 partials/node_modules/dist/点目录），根入口记 `main`。`--write-clone` 生成的新入口零登记；`pnpm build` 验证通过。
- **状态级预算与残差身份**：
  - `residualKey` / `nextIdentity` / `memory.open` / `preserveIncompleteMemory` 全部带 state；同一 section 在不同动画状态的残差不再互撞（此前 initial 修复会被 revealed 同 section 残差顶成 regression）。
  - `maxDiffRatioFor(route, profile, state)` 支持 `visual.stateMaxDiffRatio`（路由级 > profile 级），非法值直接报错。
- **Canvas/WebGL 证据语义**：`readSectionBoxes` 数 canvas 计数与尺寸（不调 getContext，避免副作用）；含 canvas 的区块标 `canvas-evidence`，`pass: null` + `evidenceOnly: true`，像素残差只作证据，不进 strict 失败也不算通过；section 整体缺失仍按 composition 失败。
- **跨站点回归矩阵**：replay manifest 支持 `expect.hydration`（required/static/partial），probe 抓一次公开首页核对 `detectHydration` 分类；`sites.example.json` 覆盖静态动画、scroll reveal、hydration required 等能力类。真实 `sites.json` 保持 gitignore。
- 测试：asset-localize 12 个用例；visual 状态预算 2 个；schedule/oracle 状态身份与 canvas 证据 3 个；replay self-test 扩展 hydration 断言。
- 本轮新增均为纯 Node 用例，可直接进 `pnpm test`。

## 第九轮结果（2026-11-28，续）

- **Vite 入口发现可测化**：`pageInputs` 下沉到 `packages/parity/src/web-entries.js`（新增导出），vite.config.ts 只引用；单测覆盖根入口 `main`、嵌套目录连字符键、partials/node_modules/dist/点目录跳过。
- **本地样本档案（gitignore，不进公开模板）**：`aos-demo`（targetBasePath `/aos`）与 `scrollreveal`。证据链全部真实跑通：
  - `check-hydration`：AOS `static`（GitHub Pages），base path 解析正确。
  - `capture-html --write-clone --clone-root temp/sample-clone/<site>`（不污染 apps/web）：
    - AOS：8 partial（与上轮 dry-run 一致）；首轮 unmapped=3 → 补 manifest → `capture-assets` → 重跑 rewritten=3 / unmapped=0。inline `style` 的 bg.jpg 与 partial 内 octocat.png 都被改写。
    - ScrollReveal：`0 partial(s)`——页面不用语义 section，印证“parser 只处理 section/header/footer”已知限制；unmapped=6（4 唯一 URL，计数按出现）→ 闭环 rewritten=6 / unmapped=0。
  - **og:image 本地化**：`asset-localize` 现在把 `og:image` / `twitter:image` 的 content 当资源语境（映射命中改写、未命中点名）；og:url / canonical 是页面身份，留给实现阶段。ScrollReveal 的 share.png 因此被自动点名并闭环。
  - **CSS 内部本地化**：新增 `localizeCssUrls` + `capture-assets --rewrite-css`；ScrollReveal main.css rewritten=2 / unmapped=0，data URI 完好。修复误报：data URI 内嵌 SVG 的 `fill='url(%23a)'` 编码片段引用不算资源（`resolveRef` 跳过 `%23` 前缀）。
  - 无 manifest 时也保留分类：首轮采集的目的就是暴露待收录资源（unmapped 逐条列出）。
- **动画状态证据与 ScrollReveal reset 行为**：
  - AOS：initial 10/39 可见 → revealed 39/39 可见，状态可复现。
  - ScrollReveal：`revealed` 状态 visible 一直是 9——Playwright 诊断证明站点用 **reset 型 reveal**：元素滚出视口被重置回 `opacity:0 + scale(0.85)`。上轮“sweep 后只有 9/36”的根因不是 sweep 不够，而是可见数本来就是视口相关的。`.load-hidden` 类在 reveal 后被 JS 移除，状态选择器需配 `[data-sr-id]`（站点稳定属性）；瞬间 `scrollTo` 跳底不会触发交叉检测，`revealed` 用 `scrollStops` 逐停点。状态证据如实记录该行为，克隆必须实现同样 reset 才能对齐。
  - `capture-animation-states` 修复：新样本站无 fixtures 目录时先建目录再写文件。

## 开发计划（后续轮次）

### P1：样本站走完五步（下轮）

1. **AOS 样本完整验收**：
   - `capture-sections --from-target` + `visual --capture-reference --allow-strict-capture`（目标来源，双视口）。
   - 用状态基线定 `stateMaxDiffRatio`：对比 initial/revealed 的残差分布后写进 profile（先确认默认 0 不够再用，不为状态盲目放宽）。
   - 最小克隆实现（共用 header/footer + section partial，strict /）：`check-gates --analysis-only` → 共用组件 → 拼页 → `clone-loop` 至 `ready_for_review` 或诚实收工。
2. **ScrollReveal 滚动序列**：把 `scrollStops` 逐停点状态序列固化进档案，验证目标/克隆在同一停点序列下的逐元素可见性对齐（reset 行为是主要风险，克隆侧要么复刻 reset、要么该路由按 adapt 处理并写明理由）。
3. **语义 section 缺口**：ScrollReveal 类 div 站 0 partial——给 `split-html` 补“main 直接子 div 容器”作为可选拆分目标的评估（先出 dry-run 对比，不默认开启）。

### P2：回归与回执（排期）

4. **跨站矩阵落地**：`tests/replay/sites.json`（本地）补 aos-demo / scrollreveal 条目 + `expect.hydration`；跑一次真实 replay 留 `temp/replay/` 证据。
5. **TASK-015~018 回执推进**：AST/CDP 跨站对照需要 dsh harness 会话，按任务单串行执行；未回执前不当作已完成契约。

## 第十轮结果（2026-11-28，续：P1 执行）

- **AOS 样本完整验收通过**：`clone-loop` 退出 0，`status=ready_for_review`，`exactPixel` 为空（四状态比较零精确像素差），`check-contract` PASS（base path `/aos` 端到端）。这是首个用 capture-html 产物起步、按五步走完的样本。
- **真站证据链闭环验证**：
  - `capture-sections --from-target`：7 区块双视口 0 missing（footer 是 0 高空块，双方一致，不入 sections）。
  - 基线：`visual --capture-reference --allow-strict-capture` 4 状态基线，sources.json kind=target。
  - `check-gates`（默认）：hydration static + runtime closure clean。
- **两个真实工具链缺陷被发现并修复**（详见 lesson 2026-11-27-aos-vh-screenshot-and-double-highlight，traps 新增 0015/0016）：
  1. `screenshotFullPage` 拉高视口截图改变 100vh 页面布局（hero 900→16755px，整页爆到 162k）→ 改为 `fullPage:true`（captureBeyondViewport 不滚动不改布局）。desktop 残差 227231 → 0。
  2. 克隆对捕获产物二次跑 `hljs.initHighlightingOnLoad()` 生成双层嵌套 span → 删除 init 调用。
- **克隆实现过程中的门禁发现**：maintainability 把 unpkg/jquery/cdnjs 外链和 HTML 注释里的 localhost dev 引用都判 hotlink（6 条）→ 第三方库收进 `/media/aos-demo/vendor/`。已定案：hotlink 扫描跳过 HTML 注释（`stripHtmlComments`，parse5 定位，script 字符串里的 `<!--` 不受影响）。
- **克隆运行时外部依赖**：AOS/jQuery/highlight 全部本地化；入口 0 外链。
- **P1-3 评估结论（div 拆分）**：ScrollReveal 页面 body 直接子级全是 div（`.crown` 包裹整页、`.mobile-nav` 是浮层），通用 div 拆分会产出嵌套重叠块，不可用。**决策：splitter 保持语义标签契约不变**；div 站用 `sections.json` 显式声明区块选择器（aos-demo 已走通：手写 selector+targetSelector → capture-sections 补目标框 → clone-loop 分区裁定）。
- **状态协议经验**：`once:false` 的 AOS 在瞬间跳底不触发 reveal，`revealed` 状态配 `scrollStops`（700px 步长、每停点 80ms）后目标/克隆状态可复现。ScrollReveal 的 reset 型行为也用同协议留证。

## P1 剩余（下轮）

- maintainability 扫描对 HTML 注释的处理评估（跳过注释 vs 保留）。

## 第十一轮结果（2026-11-28，续：ScrollReveal 五步完成）

- **ScrollReveal 样本完整验收通过**：`clone-loop` 退出 0，`status=ready_for_review`，`exactPixel` 为空；`check-contract` PASS（cloneBasePath `/sr` 前缀语义修复后）。这是首个纯 div 布局、reset 型 reveal、带实时数据的样本闭环。
- **四个真实工具链缺陷被发现并修复**（lesson 2026-11-28 + traps 0017/0018/0019）：
  1. **渲染 DOM 当克隆起点不可用于 JS 生命周期站**：SR 的 `data-sr-id`/inline 样式/load-hidden 被移除等一次性终态导致状态快照对不齐（`animation-element-missing`）。改用原始 HTTP HTML + 本地化 + `reformatHtml` 后 composition 直接通过。hljs 双层高亮是同类问题。
  2. **fixed 元素滚动状态测框加 scrollY**：`readSectionBoxes`/`discoverSections`/capture boxOf 对 `position:fixed` 改为不加偏移；crown 残差 4699（裁错区域）→ 128（真实计数差）。
  3. **第三方实时计数**：`fetchStargazers` 打目标自有公开接口（= GitHub 实时星数）；`capture-api` 被动收下 → `/api/mock`，mock 钉到基线捕获值（manifest 记 capturedValue/replayValue），`initial.wait` 500→4500 覆盖 4s 计数动画，fixture 与克隆同采样时点重采。
  4. **contract 把部署前缀当路由身份**：目标 `/` vs 克隆 `/sr/`；比较前按 targetBasePath/cloneBasePath 剥前缀。
- **附带能力**：
  - `reformatHtml`（html-reformat.js）：压缩 HTML 在块级边界断行、文本逐字保留；37 行/29.8KB → 274 行/均值 123，过 maintainability。
  - `stripHtmlComments`（maintain.js）：hotlink 扫描跳过 HTML 注释（条件注释旧 shim、注释掉的 dev 引用不再误报），script 字符串里的 `<!--` 不受影响。
- **测试**：html-reformat 3 例、maintain 注释 2 例、contract base path 1 例，均进入 `pnpm test`。

## 第十二轮结果（2026-12-07）

- **跨站 replay 矩阵落地**：`tests/replay/sites.json`（本地，gitignored）补 aos-demo 与 scrollreveal 条目 + `expect.hydration`。真实跑：
  - aos-demo：1 路由 `/`，verified，hydration=static。
  - scrollreveal：21 路由，verified，hydration=static。
  - 证据：`temp/replay/2026-12-07T11-37-30-289Z.json`。
- **replay 的 base path 归一修复**：replay 直接调 `discoverRouteInventory`，绕过了 `discover-routes` CLI 的 `rebaseInventoryPaths`，AOS 路由以 `/aos/` 形态出现导致 `missing required path /`。replay 现在按 `profile.targetBasePath` 归一，与 CLI / check-gates 一致（部署前缀不是路由身份，同 contract 修复）。
- **sticky 测框语义定论（trap-0017 补全）**：受控实验（scroll 0 / 500 / 1000）确认 Chromium captureBeyondViewport 行为：
  - scroll 0：fixed 渲染在页面顶部，sticky 渲染在布局位置；
  - 滚动后：fixed **不进入**整页截图，sticky 渲染在当前卡住位置（= rect.y + scrollY）。
    结论：fixed 不加滚动偏移、sticky 保留——现有公式无需改动；新增 `section-boxes-e2e.test.js`（本地 HTTP + 真实浏览器 + PNG 行扫描）把两条规则与截图渲染位置钉在一起，包含"滚动后 fixed 无像素"的契约断言。
- **maintainability 注释语义**：P0 轮已实现 `stripHtmlComments`，本轮确认无遗留评估项。
