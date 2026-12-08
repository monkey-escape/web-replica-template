# 克隆操作手册

用这个仓库开始一个新的网站 1:1 克隆时，按下面的顺序做。不要跳过分析，也不要在 strict 路由还没对齐时改阈值收工。

这里的方法是通用的：先看清目标，再查以前的坑，然后只在 `apps/web` 和 `apps/api` 里实现，用 Playwright 测量和视觉对比只追失败项，最后把教训写回经验库。不要从别的产品仓库拷贝业务代码、文案、环境文件或账号。

## 0. 从模板起一个新目录

```bash
git clone https://github.com/monkey-escape/web-replica-template.git my-clone
cd my-clone
pnpm install
cp .env.example .env
pnpm browsers
```

`.env` 里的 `DATABASE_URL` 和 `REDIS_URL` 继续保持占位，除非这个克隆真的要接数据库。模板的 API 不会读取它们。

私有仓库已经存在时，不要重新 clone 盖掉它。按根目录 `README.md` 的「下游私有仓库跟上模板」：把 `https://github.com/monkey-escape/web-replica-template.git` 加为 `upstream`，`git fetch upstream`，再 `git merge upstream/main` 或 `git rebase upstream/main`。`origin` 保持私有仓库。

给站点起一个 id：小写字母、数字、单个连字符，例如 `northwind`。后文记为 `<site-id>`。

## 复刻方法的五步

前提：已获得目标站授权；已给站点起好 kebab-case `<site-id>`；先读 `docs/experience/traps.md` 和 `docs/experience/lessons/`，把核对写进 `fixtures/sites/<site-id>/traps-checked.md`。先写 profile 草稿：`baseUrl`、`targetBaseUrl`、`routeInventory: "required"`、一个入口路由、桌面 1440 和手机 390 视口。五步是唯一操作清单；`AGENTS.md` 只补充仓库操作规则。

每一步固定写清五件事：输入、命令、产物、通过条件、停止条件。DOM、CSS 与 AST 的方案取舍和待实现能力见[设计复审](dom-css-replication.md)。

### 1. 普查路由并确定范围

- **输入**：授权 origin、profile 草稿、robots / sitemap / 页面。
- **命令**：`node scripts/discover-routes.mjs --site <site-id>`。默认 `--browser-policy all`、500 页、深度 10、单 pathname 100 个显著 query；可调 `--max-pages` / `--max-depth` / `--max-query-variants` / `--max-browser-pages`。
- **产物**：`fixtures/sites/<site-id>/routes.json`；回填后的 profile `routes` 与 `routeExclusions`。
- **通过**：`complete=true`、`confidence.status=verified`、`skippedStaticPages=0`、`confidence.viewports.incomplete` 为空；每条公开路由已验收或有非空排除原因。
- **停止**：出现 `limited`、`incomplete`、`bot-challenge`、必需视口未完成或上限截断时停；先提高上限或修复访问问题，再重新发现。不要手写“全量”结论。

### 2. 采集页面和状态证据

- **输入**：已确认的路由、公开页面、媒体和公开数据接口。
- **命令**：`node scripts/capture-sections.mjs --site <site-id> --from-target`；`node tests/parity/visual.mjs --site <site-id> --capture-reference --allow-strict-capture`；`node scripts/capture-assets.mjs --site <site-id>`；`node scripts/capture-api.mjs --site <site-id>` 或写 `apiMocks: "none"`。参考图来源选择按 TASK-009 D 执行。
- **产物**：`analysis/`、`structure.json`、`sections.json`、`styles/`、`assets/`、`api/`；`analysis/interactions.md` 记录关键状态，建议另写 `states.json`。
- **通过**：分析文件非空壳；媒体已落盘并改写为 `/media`；API mock 已决定且不是 `pending`；交互、菜单、弹层、表单错误、空态/加载态有证据；截图可复现（固定视口、语言、时区；目标与克隆统一冻结动画/过渡；scroll reveal 站点设置 `revealOnCapture: true` 并先滚动到最终状态）。
- **停止**：媒体未下载、API 未决定、状态证据缺失或截图不可复现时停。不要用运行时热链或猜测代替采集。

### 3. 先定跨页组件边界，再写实现

- **输入**：结构、样式、页面证据。
- **命令**：写 `fixtures/sites/<site-id>/components.json` 后跑 `node scripts/check-gates.mjs --site <site-id> --analysis-only`。
- **产物**：`components.json`（`id`、`implementation`、`consumers`）；共用 partial 和实际 include 入口。
- **通过**：组件门禁通过；出现在两个及以上路由的组件已登记，消费者与 profile 路由名一致；没有共用块时明确 `shared: []`。
- **停止**：`analysis-only` 失败时停。不要先写路由页面、复制 inline 标记或用长相相同的文件冒充共用组件。

### 4. 解释有影响的样式差异

- **输入**：目标站与克隆侧的计算样式、盒模型、截图。
- **命令**：`node scripts/capture-sections.mjs --site <site-id> --from-target`；`node scripts/capture-sections.mjs --site <site-id> --from-clone`，结果在 `temp/clone-loop/<site-id>/clone-styles/`。
- **产物**：区块选择器、断点、容器条件、伪元素、状态 class、CSS 变量及对应实现文件。
- **通过**：影响布局或视觉的差异能对应到区块和视口。当前工具验证盒模型和计算样式，规则来源需要从浏览器另行核对。差异也应能对应到组件和实现文件。token 来自 `tokens.json`。
- **停止**：只剩“看起来不一样”但说不出生效规则时停。不要临时另起一套 token 或改阈值掩盖差异。

### 5. 验收覆盖、页面和源码

- **输入**：新发现的 `routes.json`、fixtures、实现。
- **命令**：`node scripts/check-gates.mjs --site <site-id>`；`node scripts/check-contract.mjs --site <site-id>`；`node scripts/clone-loop.mjs --site <site-id>`。
- **产物**：`temp/clone-loop/<site-id>/report.json`（内含 `manifest` 路径）、`temp/runs/<run-id>/manifest.json`；最终 `status`、`next`、`stage`、失败证据。
- **通过**：`check-contract` 通过；`status=ready_for_review`，strict 结构、像素与源码门禁通过。报告来自一次不带 `--capture-reference` 的比较。若以 `failed_with_residuals` 收工，保留残差和证据。
- **停止**：`next` 连续失败被标 `stuck`、像素不达标、源码不可维护时停。不要把 strict 改 adapt、不给 strict 加 `accepted`、不提高阈值、不在修复循环里重拍参考图。

公共停止条件：任何一步出现 `confidence=limited`、`incomplete`、`bot-challenge`、必需视口未完成或 `stuck`，都先停下修证据或契约，不带残缺结论进入下一步。`--capture-reference` 写完参考图仍会以失败退出；它只负责采集，不是验收通过。

五步的自动化能力由任务单落地（状态见[任务索引](tasks/INDEX.md)）：路由身份、来源与置信度见 [TASK-007](tasks/TASK-007.md)；跨页组件与实际引用见 [TASK-006](tasks/TASK-006.md)；手机视口独有路由和双视口证据见 [TASK-009](tasks/TASK-009.md)，以该单执行回执为准；API build 见 [TASK-008](tasks/TASK-008.md)。

建议的可选产物：

- `fixtures/sites/<site-id>/states.json`：`route × viewport × state × selector × expected` 的状态矩阵，补充 `interactions.md` 的自由文本。
- `fixtures/sites/<site-id>/trace.json`：发现来源 → 路由 → 区块 → 实现文件 → 验收报告的索引，便于审查和回归。
- 动态路由按模板选稳定样本，记录模板与样本映射；不要用样本冒充全量。

## 1. 先分析目标站

在写 `apps/web` 之前，把观察结果放进 `fixtures/sites/<site-id>/`。可以复制 `fixtures/sites/example/` 再改掉。example 只是模板骨架，不是某个真实网站。

必须有这些文件，而且不能是空壳：

| 文件                            | 要写清楚的内容                                                                                                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analysis/overview.md`          | 整站怎么分路由。正文里要覆盖截图、结构、组件、交互、token 五件事                                                                                                                         |
| `analysis/screenshots/`         | 目标站整页截图，每个视口一份，例如 `home.desktop.png`、`home.mobile.png`                                                                                                                 |
| `analysis/tokens.json`          | 颜色、字体、间距、圆角。实现时用这些值，不要另起一套                                                                                                                                     |
| `analysis/components.md`        | 先列出共用组件（页头、页脚、导航、重复卡片等）和页面专用块；每个共用组件写明出现在哪些路由。没有共用块时必须写 `shared-components: none`。空壳或 `shared-components: pending` 不能过门禁 |
| `analysis/interactions.md`      | 点击、提交、展开这类会改变页面的行为，以及成功时页面上应出现的文本                                                                                                                       |
| `structure.json`                | 每条路由的地标、标题、组件、交互，顺序与 DOM 一致。某个视口结构不同时，可另写 `<route>.desktop` / `<route>.mobile` 键                                                                    |
| `assets/README.md`              | 本地媒体清单说明。分析阶段必须把公开图片、字体、视频下到 `assets/`                                                                                                                       |
| `assets/manifest.json`          | 资源来源 URL 与稳定对象键                                                                                                                                                                |
| `api/manifest.json`             | 公开 API mock 的决定：已捕获的 items，或明确的 `apiMocks: "none"`。缺文件或 `pending` 不能过门禁                                                                                         |
| `baselines/<route>.desktop.png` | 桌面宽度 1440、缩放 1 的整页参考图                                                                                                                                                       |
| `baselines/<route>.mobile.png`  | 手机宽度 390、缩放 1 的整页参考图                                                                                                                                                        |

档案里的 `viewports` 必须包含 `desktop`（宽度 1440）和 `mobile`（宽度 390）。这是 ShopSite 实践，不要只测一个桌面宽度。截图前会隐藏滚动条，避免整页宽度变成 1457。

分析阶段还要把目标站的公开图片、字体和视频下载到 `fixtures/sites/<site-id>/assets/`，并把页面里的运行时地址改成 `/media/<site-id>/<key>`。不要在运行时热链到目标站。做法见 `docs/media.md`：

```bash
node scripts/capture-assets.mjs --site <site-id>
```

公开页若会打目标站的数据接口，同样要在分析阶段用被动监听把公开 JSON 收到 `fixtures/sites/<site-id>/api/`，并把运行时地址改成 `/api/mock/<site-id>/<key>`。不要在运行时热链到目标站 API。脚本只在加载公开页面时听网络，不会把浏览器导航到 `/api/` 或 `/requisition`。若公开站没有这类数据接口，在 `api/manifest.json` 里写明 `apiMocks: "none"`。分析在这件事上没做决定之前不算完成。做法见 `docs/api-mocks.md`：

```bash
node scripts/capture-api.mjs --site <site-id>
```

要用目标站的渲染 DOM 作为克隆起点时，`node scripts/capture-html.mjs --site <site-id> --write-clone` 会抓渲染后的 HTML，把已收进 `assets/manifest.json` 的资源 URL 改写成 `/media/<site-id>/<key>`，再 parse5 切成入口和 partial 写进 `apps/web`。未命中的目标资源 URL 会原样保留并逐条列出——先补 manifest、跑 `capture-assets`，再重跑 capture-html；资源本地化完成之前不要把入口接进验收，`check-gates` 的 runtime closure 也会一直拒绝热链。新入口由 `apps/web/vite.config.ts` 的多页发现自动登记（`apps/web/**/index.html` 都是入口），不需要手改配置。

`analysis/components.md` 必须分清共用组件和页面专用块，并写下每个共用组件出现的路由。没有共用块时写 `shared-components: none`。在共用组件识别完成之前，不要开始实现路由页面。实现顺序是：先做共用组件，再用它们去拼各条路由。

还要从线上目标站抓区块几何框和计算样式（只读公开页；年龄门可以关掉；不要登录，不要打开 `/api/` 或 `/requisition`，不要向目标站提交表单）。档案里可写可选字段 `targetBaseUrl`。结果写到 `fixtures/sites/<site-id>/styles/`，并把目标站的 `box` / `targetSelector` 合并进 `sections.json`，不要覆盖克隆侧的 `selector`。做法见 `docs/oracle.md`：

```bash
node scripts/capture-sections.mjs --site <site-id> --from-target
node scripts/capture-sections.mjs --site <site-id> --from-target --target https://www.example.com --route home
```

`--from-clone` 只刷新克隆侧证据，写到 `temp/clone-loop/<site-id>/clone-styles/`，不会覆盖目标 fixtures。

桌面和手机布局不同时，在 `sections.json` 里用 `targetSelectors`、`targetHeadings`、`viewports` 或 `absentViewports` 按视口声明提示，不要指望一次标题匹配同时绑对两个视口。需要标题字号这类子节点样式时，给区块加 `styleProbes`。只重抓部分路由时，`--route` 会合并进已有的 `target-capture.json`。详见 `docs/oracle.md`。

参考图只在分析阶段生成或从目标站截取。参考图默认访问 `profile.targetBaseUrl`，也可以在命令行用 `--target` 覆盖；没有目标配置时必须明确失败，不能回退到实现地址：

```bash
node tests/parity/visual.mjs --site <site-id> --capture-reference --allow-strict-capture
node tests/parity/visual.mjs --site <site-id> --capture-reference --allow-strict-capture --target https://www.example.com
```

模板自带的本地 example 没有线上目标时，用显式的 `--clone-source` 从 `profile.baseUrl` 生成本地参考图；这类参考会标成 `clone-source`，不能冒充目标来源：

```bash
node tests/parity/visual.mjs --site example --capture-reference --clone-source --allow-strict-capture
```

本轮获准采集的所有路由和视口都成功后，命令才一起写入参考图和 `sources.json`。任一采集遇到 5xx 或导航失败时，命令会保留已接受基线和整份来源记录。命令写完参考图后仍然以失败退出。它不是测量通过。新参考会把来源种类和请求/最终 URL 写进 `fixtures/sites/<site-id>/baselines/sources.json`，报告里每条结果也带 `reference` / `actual` 来源与图像路径；没有来源记录的旧图保持 `unknown`，不推断成目标。修复循环里禁止再跑它，否则等于用克隆结果覆盖目标。目标站后来改版时，用 `node scripts/compare-target.mjs --site <site-id>` 对比，再 `--accept` 刷新档案，不要在 clone-loop 里重拍。文件名是 `<route>.desktop.png` 和 `<route>.mobile.png`。

同时写好 `tests/parity/profiles/<site-id>.json`。每条路由的 `mode` 只能是 `strict` 或 `adapt`。哪条该用哪种，看 `docs/adapt.md`。

### 路由清单与覆盖

写好 `tests/parity/profiles/<site-id>.json` 的 `targetBaseUrl`、路由和视口之后，先建公开路径清单：

```bash
node scripts/discover-routes.mjs --site <site-id>
node scripts/discover-routes.mjs --site <site-id> --target https://www.example.com
```

它只做公开同源只读发现，来源包括：入口 `/`、profile 路径、`/robots.txt` 的 `Sitemap:` 声明与 `Disallow`、`/sitemap.xml` 及其 sitemapindex / `.xml.gz` / 常见替代路径、页面里的 `<a>`、`link rel=canonical|alternate|next|prev|prefetch|prerender`（alternate 只取 HTML，预取只取文档型）、`iframe src`、GET 表单 action、`meta refresh`、同源脚本里的路由字面量和 source map、Next `_buildManifest.js`，最后默认跑 Playwright，枚举执行脚本后的 DOM 链接与 router 属性；HTTP 抓取和浏览器轮都默认 4 并发。默认完整浏览器轮使用 profile 声明的每个视口（桌面 1440 和手机 390 都必须有），逐路由×视口保留结果和链接来源；每一轮都会把新发现的页面加入下一轮，直到不再发现新页面。浏览器预算按实际文档×视口采集计数，受 `--max-browser-pages` 限制（默认 `max-pages × 10`）；某个必需视口没跑完或被预算省略时，已得证据保留，但 `confidence.viewports.incomplete` 会点名该视口，覆盖门禁不会判为已验证。默认 `--browser-policy all`：每条已抓取路由都在每个视口执行。`--browser-policy adaptive` 是速度模式，会跳过锚点不少于 20、无空挂载点/哈希链接/catch-all 的 SSR 页面；这类清单的 `confidence.skippedStaticPages > 0`，`check-gates` 会拒绝，必须用 `all` 重新发现。哈希路由（`#/...`、`#!/...`）是独立身份，页内锚点 `#team` 只作证据。显著 query 排序后参与身份，`utm_*`、`gclid` 等跟踪参数不参与；同一 pathname 的显著 query 变体默认上限 100。尾斜杠、重定向、`rel=canonical` 和内容相同的变体会合并成 alias，而不是重复路由；页面链接里的 query 探测返回 404/410 时记入 `dropped`，不算缺页。外域、受限路径（`/api/`、`/requisition`、登录和结账等）、robots `Disallow` 和 `profile.routeExclusions` 只记录原因，不抓取；浏览器轮会中止受限路径的请求、非 GET/HEAD 请求（不提交表单）、图片/媒体/字体和外域导航；失败页会换新 page 重试一次；同主机 http/https 重定向跟随并记录；HTTP 被 403 或超时挡住时，必需路由会再走浏览器轮，记录 `fetchedVia: "browser"`，并用 `http-fetch-blocked` 限制结论。结果在 `fixtures/sites/<site-id>/routes.json`，包含目标 origin、每条路由的来源、alias、排除原因、访问错误、上限截断、未检查范围和 `confidence`；命令不会改 profile。默认上限 500 页、深度 10、单 pathname 100 个 query 变体，可加 `--max-pages` / `--max-depth` / `--max-query-variants` / `--http-concurrency` / `--browser-concurrency` / `--browser-settle` / `--browser-policy` / `--adaptive-min-anchors`；`--no-scroll` 取消滚动，`--no-browser` 关闭浏览器轮，但会在需要执行 JS 的信号下让 `confidence` 变成 `limited`。没有 sitemap 时报告会标成 `missing`，并写明覆盖范围，不能据此宣称没有遗漏。

人工排除写在 profile 里，键是路由身份（普通 pathname，或 `/#/about` 这样的哈希路由；显著 query 也可写进键），值是非空原因；不能同时把这条路径放进验收 `routes`：

```json
{
  "routeInventory": "required",
  "routeExclusions": {
    "/legacy/": "公开页面已下线，保留旧链接但不在本次验收范围"
  }
}
```

`routeInventory: "required"` 用于新克隆；已有站点没有 `routes.json` 时保持兼容。清单存在或 profile 要求后，`node scripts/check-gates.mjs --site <site-id>` 会用当前 profile 复算覆盖：公开发现但既未验收也未排除的路径、profile 里有但清单没核对的路径、之前排除过且没有抓取却后来纳入的路径，以及清单目标 origin 与当前 profile 不一致，都会让门禁失败。清单里只有 `robots-disallow` 和受限路径这类可复算的排除会被直接采信；旧的 `manual-exclusion` 必须由当前 profile 重新声明，否则按未覆盖处理。清单不完整、required 缺清单、非法排除同样失败。旧格式清单（`version` 小于 3）不再被信任，必须重新跑 `discover-routes`。清单里的 `confidence.status` 是 `limited`，或 `confidence.skippedStaticPages > 0` 时门禁也失败，必须先跑浏览器轮或修掉报告中列出的 hash-router / SPA catch-all / client-rendered / soft-404-identical-probes / bot-challenge / browser-unavailable / browser-page-errors / browser-page-limit / restricted-navigation-blocked / http-fetch-blocked / query-limit / bundle-limit 等原因，不能把未验证的发现当成全量。robots `Disallow` 的路由按清单排除证据处理，不计入未覆盖。HTTP 429/502/503/504 会做有界重试；两次随机路径返回相同 HTML 时记 `soft404.identicalProbes` 并限制结论；Cloudflare 等挑战页记为 `bot-challenge`，不会被当成已抓取。`--target` 可覆盖采集地址；如果它和 profile 的 `targetBaseUrl` 不同，先用同一个地址重新发现或对齐 profile 再验收。`clone-loop` 复用同一份门禁结果。

### 组件清单与实际引用

路由覆盖之后，把跨页组件写进 `fixtures/sites/<site-id>/components.json`：

```json
{
  "shared": [
    {
      "id": "site-header",
      "implementation": "apps/web/partials/header.html",
      "consumers": ["home", "atlas"]
    }
  ]
}
```

`consumers` 用 `tests/parity/profiles/<site-id>.json` 里的路由名。实现文件放在 `apps/web` 下，并包含对应的 `data-component="<id>"` 标记。页面入口按多页目录约定从路由路径找到：`/` 是 `apps/web/index.html`，`/atlas/` 是 `apps/web/atlas/index.html`。入口用 `<!-- include:partials/header.html -->` 引用 partial，路径相对 `apps/web`；可以经共用外壳间接引用。只有从消费者入口实际跟随到同一份实现文件才算通过；复制一份内联标记或另存一个长相相同的文件都不算。

`node scripts/check-gates.mjs --site <site-id>` 会从现有 `structure.json` 及其视口变体算出每条路由实际出现的组件。出现在两条及以上路由的组件必须登记；声明的 `consumers` 必须和档案一致；`"shared": []` 只在确实没有跨页组件时成立。清单存在就检查，profile 写 `componentInventory: "required"` 时缺清单也失败；其他旧档案没有清单仍兼容。结果里的 `components` 列出实现、消费者和从入口到 partial 的 `chain`，失败时 `errors` 点名组件、路由、源文件行列和原因（缺标记、include 逃逸、缺失或循环等）。

门禁和 Vite 展开共用同一套 parse5 规则：只认真正的 include 注释和真实元素上的 `data-component`，脚本字符串、普通注释里的说明文字、属性值里的伪指令和未激活的 `<template>` 内容都不算证据。`apps/web/vite.config.ts` 只接入 `htmlIncludes()` 这一处 pre HTML transform；开发预览和 `dist` 构建会替换真实 include 注释，其余文本原样保留，不整页重序列化。这一版仍不自动抽取组件，也不猜其他框架的引用图。

源码还没创建时先跑开工入口：

```bash
node scripts/check-gates.mjs --site <site-id> --analysis-only
```

它保留分析文件、路由覆盖、组件清单和消费者档案的检查，允许计划中的页面入口和 partial 还不存在，并把无法确认的引用列在 `components.unverified` 里，`referencesVerified` 为 `false`。这不是完成检查；拼好共用 partial 和页面入口后必须跑默认的 `check-gates`，默认模式和 `clone-loop` 都不接受未验证的实际引用。

## 2. 先读经验库，再写代码

打开：

- `docs/experience/traps.md`
- `docs/experience/lessons/` 里每一篇

把还有效的陷阱（`status: active`）对照这个站点过一遍，写到 `fixtures/sites/<site-id>/traps-checked.md`。

- 没有 active 陷阱时，文件里要有一行 `active-traps: none`。
- 有 active 陷阱时，每个 id 都要出现，并写这个站点会不会踩到、准备怎么避开。
- 不要把别的私有项目里的陷阱默写进来。经验库里没有的，就不算数。

`node scripts/clone-loop.mjs --site <site-id>` 在这一步的文件齐之前不会开浏览器。

## 3. 只在两个应用里实现

- 先实现分析里列出的共用组件，再拿它们去拼路由页面。不要先写完整页面再复制页头页脚。
- 页面、样式、客户端交互：`apps/web`。工具链是 Vite+（`vp dev` / `vp build`），配置在 `apps/web/vite.config.ts`。
- HTTP API：`apps/api`。Hono 应用在 `src/app.ts`，Node 启动在 `src/index.ts`。
- 两边都要用的类型和纯函数：`packages/shared`。改完先 `pnpm --filter @replica/shared build`。
- 测量逻辑：`packages/parity` 和 `tests/parity`。不要把某个站点的业务写进这里。

本地同时开：

```bash
pnpm dev:api
pnpm dev:web
```

Web 在 `http://127.0.0.1:5173`，并把 `/api` 和 `/media` 代理到 `http://127.0.0.1:3000`。页面里的静态资源写 `/media/<site-id>/<key>`，由本地媒体服务从 `fixtures/sites/<site-id>/assets/` 提供。目标站的公开数据接口写 `/api/mock/<site-id>/<key>`，由本地 mock 从 `fixtures/sites/<site-id>/api/` 回放。细节见 `docs/media.md` 和 `docs/api-mocks.md`。

Cloudflare 只保留根目录 `wrangler.jsonc` 里的那一个 Worker，入口是 `apps/api/src/worker.ts`。不要加 KV、R2、D1、队列或第二个 Worker。账号和路由写在被 gitignore 的 `wrangler.local.jsonc`，不要写进提交。生产环境再把同一 `/media` 前缀换到 R2，不要把账号 id 写进仓库。

Postgres 和 Redis 不是这个模板的运行时。需要它们的克隆再加驱动，并继续把真实 URL 留在 `.env`。

## 4. 测量，并且只重做失败项

```bash
node scripts/clone-loop.mjs --site <site-id>
```

循环按组件级渐进门禁调度，主要给 AI 用：先过共用组件骨架和页面拼装，再比盒模型与计算样式，通过之后才跑视觉残差，最后才是交互。结构没过时不会跑整页像素比对。报告面向模型的字段是 `status`、`stage`、`next`、`brief`；残差全文在 `temp/clone-loop/<site-id>/report.json`。整站流程只修 `next`；单页流程可在同路由、同阶段内合并证据明确且互不影响的残差，每批只复验一次（见 `web-replica-parity` skill）。不要重做已经通过的路由和区块。

循环会调用：

- 本地 Hono `/api/mock` 健康检查（有抓取的 mock 时；不是 Cloudflare Workers 路由）
- `tests/parity/measure.mjs`：地标、标题、`data-component`、计算样式；结构没过就先不比样式和交互
- `tests/parity/visual.mjs`：仅在更早阶段都过了之后，按档案视口（必须包含桌面 1440 和手机 390）做像素比较。像素图是后证，但 strict 的视觉残差仍挡住 `ready_for_review`

退出码：

| 码  | 含义                                                                                                              |
| --- | ----------------------------------------------------------------------------------------------------------------- |
| 0   | 全部通过                                                                                                          |
| 1   | 分析或陷阱门禁没过，或某一相没有跑完                                                                              |
| 2   | 还有 strict 路由不是 1:1。必须继续修，不能把该路由改成 adapt，也不能给它加 `accepted` 或放宽 `strictMaxDiffRatio` |
| 3   | 只剩 adapt 路由失败。先修；只有 `docs/adapt.md` 允许的那类差异才能写进档案                                        |
| 4   | `--conclude` 后带着残差收工（`failed_with_residuals`），不是通过                                                  |

strict 的像素差比例默认是 0。缺参考图（`baseline-missing`）也算没过。

单独重跑一相：

```bash
node tests/parity/measure.mjs --site <site-id>
node tests/parity/visual.mjs --site <site-id>
```

## 4.1 Vue SPA 内链与收工复核

一旦 `apps/web` 使用 `vue-router`，站内文档链必须用 `RouterLink` 或项目约定的 `SiteLink`（样例见 `docs/snippets/SiteLink.vue`），`to` 用干净路径（如 `/hyyy/hyls`），不要保留目标站的 `<a href="/path.html">`。外链、下载、`mailto:`/`tel:`、以及范围外失效化链接可以继续用普通 `<a>`（或无 `href` + `data-out-of-scope`）。

禁止把 `document` 点击劫持（如 `installLinkRouter`）当作站内主导航。可维护性门禁会报：

- `spa-raw-internal-anchor`
- `spa-click-hijack-primary`

这两条并入 `maintainability`（早拦），`clone-loop` 每轮都会跑；收工前也可单独复核：

```bash
node scripts/check-spa-hygiene.mjs
```

## 5. 把教训写回去

strict 全部对齐、循环退出 0 之后：

```bash
node scripts/clone-loop.mjs --site <site-id> --write-lesson --slug <slug>
```

编辑生成的 `docs/experience/lessons/YYYY-MM-DD-<slug>.md`。

- 这一轮如果没有真实失败，就写没有新陷阱，并删掉空的 yaml 块。
- 有真实失败时，把 yaml 追加到 `docs/experience/traps.md`，`status` 保持 `active`。
- 不要编造一个没发生过的陷阱来充实仓库。

模板本身不跑这次克隆。教训先写在实现仓库里，编辑成可复用、不含业务数据的条目之后，再提回公开模板：

```bash
node scripts/promote-experience.mjs
node scripts/promote-experience.mjs --pr
```

默认只预览。`--pr` 会从已设置的 `upstream`（公开模板）拉出分支并打开 PR，只带上 `docs/experience/lessons/` 里的新文件，以及陷阱库中模板还没有的条目。站点 fixtures、参考图、`apps/` 和接口数据都不会进去。站点 id 和目标域名会被改写成通用写法；含密钥的文件会被拒绝。时机是 `clone-loop` 达到 `ready_for_review`，或 `failed_with_residuals` 之后已经写好可复用教训。不要把实现仓库的整棵提交推到模板。

## 6. 当天复盘，并清掉腐烂代码

```bash
node scripts/recap-daily.mjs
```

脚本用 UTC 日期汇总：

- 当天 `git log`
- `temp/clone-loop/**/*.json` 里 `complete: true` 的日志
- 没有 `complete: true` 的日志只点名，不拿来下结论

输出写到 `docs/recap/YYYY-MM-DD.md`。已存在时加 `--force` 才覆盖。

可删除的残留只有：第一行含 `@replica-rotten` 的文件、`*.bak` / `*.orig` / `*.obsolete.*`，以及 `temp/` 下的 `node_modules` / `dist` / `.wrangler` / `.vite` / `.turbo` 缓存。`temp/` 的报告、截图和日志是证据，默认保留。确认列表之后：

```bash
node scripts/audit-artifacts.mjs              # 分类审计；不删除
node scripts/audit-artifacts.mjs --apply-clean # 只删 temp 缓存目录
node scripts/recap-daily.mjs --apply-clean     # 腐烂文件 + temp 缓存
```

不要用手删仍被引用的源码，也不要让脚本去猜「看起来没用」的文件。

## 4b. Oracle 才有权宣布结果

`clone-loop` 不只比较整页。它按阶段指出下一刀该修哪一块，并检查可维护性。详细约定见 `docs/oracle.md`。

- 模型不能凭感觉宣布 1:1。只有 `status` 为 `ready_for_review`（退出码 0）才进入人工审查。
- 先读 `brief` 和 `next`，不要把整份 residuals 塞进上下文。像素分不够过不了；像素很高但源码不可维护，也过不了。
- 整站任务每一轮只修 `report.next`；单页任务可合并同路由、同阶段、证据明确且互不影响的残差，每批只复验一次（见 `web-replica-parity` skill）。`stuck` 为 true 时停止并跑复盘，不要反复修同一项。
- 还没对齐又必须收工时，用 `--conclude` 留下 `failed_with_residuals` 和证据，不要假装通过。

## 7. 目标站更新后：先对比，再接受，再测差值

文档里说的「更新」如果是指把本模板当 `upstream` 做 `git fetch`，那是同步模板代码，不是目标站改版。目标站增加功能、页面，或布局 / 公开 API 有变化时，走下面这条按需流程（不是定时监控）：

```bash
node scripts/compare-target.mjs --site <site-id>
```

它把公开目标站抓到 `temp/clone-loop/<site-id>/target-update/staging/`，不覆盖现有 fixtures 和参考图，并写出带 `status` / `next` / `residuals` 的报告。看过差值之后再显式接受：

```bash
node scripts/compare-target.mjs --site <site-id> --accept
```

`--accept` 只拷新增和变更的分析档案（baselines、styles、api、assets、structure、sections）。被删掉的路由只出现在报告里，不会自动删除 `apps/web` 里的页面。接受之后，先分析新的共用组件和新页面，再实现（仍然先共用组件、后拼页面），然后用 `clone-loop` 只追变更或失败的路由。

刷新参考图只允许发生在这次接受 / 分析步骤，不能写进修复循环。细节见 `docs/target-update.md`。

## 模板自检

不启动浏览器也可以确认门禁和比较函数：

```bash
pnpm test
```

`fixtures/sites/example` 会走同一套门禁。它的参考图需要本机字体，所以不提交。要看完整的 strict 循环，按 example 的 `analysis/screenshots/README.md` 生成参考图后再跑 `--site example`。
