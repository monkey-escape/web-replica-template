# TASK-007 · 路由身份、发现来源与置信度

> 后续任务 [TASK-009](TASK-009.md) 将清单版本升到 3，并加入必需视口证据；本单回执中的 version 2 是当时状态。

## 目标

把路由清单从「同源锚点 + sitemap urlset」升级到可验收的侦察级发现：哈希路由、History SPA、robots、sitemap index / gzip、HTML/脚本/框架路由表、浏览器执行轮、软 404 和置信度门禁。修掉哈希路由被并成 `/` 的假绿，也修掉「纯客户端 SPA 只发现首页仍报 complete」的假绿。

## 问题证据

- 旧 `normalizeRoutePath` 只取 `pathname`，`#/about` 全部并入 `/`。
- 旧 `routeUrl` 用 `url.pathname = path`，`/#/about` 变成 `/%23/about`。
- 发现只读原始 HTML 锚点，不执行 JS，不读 robots / sitemapindex / gzip / 脚本路由表。
- `complete` 只看 incomplete/unchecked，sitemap 缺失和 SPA catch-all 不影响结论。

## 契约与行为

### 路由身份

1. 普通路由：归一化 pathname + 排序后的显著 query。`utm_*`、`gclid`、`fbclid`、`_ga` 等跟踪参数不参与身份。
2. 哈希路由：fragment 匹配 `^#!?\//`。键为 `pathname + fragment`，例如 `/#/about`、`/#!/settings`。两种写法不互相合并。
3. 页内锚点（`#team`）只作 variant 证据。
4. 百分号转义只解码 unreserved 字符；`%2F` 等保留。
5. `routeUrl` / `targetRouteUrl` 用 `new URL(path, base)`，不再给 pathname 赋值，任何输入不得产生 `%23`。

### 发现来源

- 入口 `/`、profile 路由。
- `/robots.txt`：`Sitemap:` 声明和 `Disallow` / `Allow`（最长匹配）。
- `/sitemap.xml`、sitemapindex、`.xml.gz`、`/sitemap_index.xml`、`/sitemap-index.xml`、`/wp-sitemap.xml`；robots 声明的 sitemap 与主 sitemap 并存时全部读取。
- HTML：`<a>` / `<area>`、`link rel=canonical|alternate|next|prev|prefetch|prerender`（alternate 只取 HTML；预取只取文档型）、`iframe src`、GET 表单 action、`meta refresh`。
- 同源脚本：路由字面量（`path`、`to`、`href`、`navigate`、`pushState`、`location`）、Next `_buildManifest.js`、source map 的 `sourcesContent`。
- 浏览器轮：默认开启，Playwright 执行页面脚本后按 `document.baseURI` 解析并枚举 DOM 链接、`data-href` / `data-to` / `to`、iframe、link rel、meta refresh、GET 表单；HTTP 抓取与浏览器轮默认各 4 并发；浏览器共享上下文、30s 页超时、就绪后等 500ms、最多滚动 4 轮（高度稳定即停）；默认 `all` 策略每页执行，`adaptive` 只作为显式速度模式并会被门禁拒绝；浏览器轮重复到不再发现新页面（最多 50 轮），总页数受 `--max-browser-pages` 预算限制；非 GET/HEAD 一律中止，图片/媒体/字体和常见追踪器不下载，私网地址拦截，`commit` 起步、DCL/load 各有上限，挑战页记 `bot-challenge` 不算已抓取。HTTP 获取失败的必需路由也会进浏览器轮，成功时记 `fetchedVia: "browser"` 并触发 `http-fetch-blocked` 置信度。
- 软 404：两次随机路径探测；与入口相同标记 `soft404.spaCatchAll`，两次彼此相同标记 `soft404.identicalProbes`。
- HTTP 429/502/503/504 有界重试，尊重 `Retry-After`，最多 3 次；403 等策略拒绝不重试。
- 受限路径检查会对 pathname 反复解码，`/api%2F...` 等编码绕过同样拦截；robots / sitemapindex 声明的地址在请求前先过同一检查。

### 去重与别名

- 抓取按 document 键去重；哈希路由共享同一响应，`pagesFetched` 只计文档。
- 同源重定向、`rel=canonical`、尾斜杠重复、内容相同的 query 变体合并成 alias，保留来源证据。
- 页面链接里的 query 变体探测返回 404/410 时记入 `dropped`，并把 query 证据留在基础路由，不算缺页。
- 同一 pathname 的显著 query 变体默认上限 100，超出写 `unchecked` 并触发置信度原因。

### 安全边界

- 只做公开 GET；不登录、不提交表单、不点击导航。
- 外域、受限路径、robots `Disallow`、`profile.routeExclusions` 只记录排除，不抓取。
- 浏览器轮中止受限路径请求、非 GET/HEAD 请求（不提交表单）和外域导航；外域子资源允许加载并记录数量。相对链接按 `document.baseURI` 解析。
- 不读取 `/api/`、`/requisition`、登录、购物车、结账路径。

### 置信度与门禁

- `routes.json` 新增：`confidence`、`robots`、`aliases`、`dropped`、`soft404`、`bundles`、每条路由的 `routeKind` / `documentPath` / `contentHash` / `aliases`。
- `confidence.status` 为 `limited` 的条件包括 browser-page-limit：哈希路由、SPA catch-all、空挂载点客户端外壳或两次随机探测相同但没有正向渲染证据（`renderVerified`），bot challenge，浏览器不可用，浏览器页错误，被策略拦截的受限导航，HTTP 只能靠浏览器读取，query 变体上限，bundle 上限，以及只有动态路由模板且未执行 JS。`jsExecuted` 只表示浏览器跑过；`renderVerified` 才表示观察到挂载点渲染、锚点增长、哈希锚点或框架全局。
- `discover-routes` 退出 0 要求 `complete && confidence.status !== "limited"`。
- `check-gates` 在 `confidence.status === "limited"` 或 `confidence.skippedStaticPages > 0` 时失败，并列出原因。旧格式清单（`version` 小于 2）直接失败并要求重新发现，不把旧发现当成等价证据。
- 清单里 `robots-disallow` 的排除属于有效排除，不再报未覆盖。

### CLI

- 默认开启浏览器轮；`--no-browser` 关闭。
- 新增 `--max-query-variants`；保留 `--max-pages` / `--max-depth` / `--target`。
- 帮助文本和 self-test 覆盖哈希身份、`routeUrl`、sitemapindex。

## 工作目录与改动范围

- `packages/parity/src/route-identity.js`（新增）：身份、query、百分号、文档键、alias 家族。
- `packages/parity/src/sitemaps.js`（新增）：sitemap / sitemapindex / gzip / robots 解析。
- `packages/parity/src/route-sources.js`（新增）：HTML 与脚本路由提取、canonical、Next buildId。
- `packages/parity/src/route-browser.js`（新增）：Playwright DOM 发现与受限路径拦截。
- `packages/parity/src/routes.js`：发现编排、别名、置信度、覆盖门禁。
- `packages/parity/src/paths.js`：`routeUrl` 保留 hash 与显著 query。
- `packages/parity/src/index.js`：导出新模块。
- `scripts/discover-routes.mjs`：CLI 参数、帮助、self-test、退出码。
- 测试：`routes.test.js` 扩展；新增 `route-identity.test.js`、`route-sources.test.js`。
- 文档：`docs/playbook.md`、`ARCHITECTURE.md`、分析 skill。
- 不改 `apps/web`、`apps/api`、`packages/shared`、strict/adapt 规则、视觉阈值和参考图。

## 验收

1. 哈希路由：`/` 上的 `#/about`、`#/about/team` 成为独立路由；`#team` 只进 variants；文档只请求一次。
2. 浏览器轮：同一哈希站点在 Chromium 可用时 `confidence.status = verified`；不可用时如实降级为 `limited`。
3. SPA catch-all：随机路径与入口同内容时 `soft404.spaCatchAll = true`；HTTP-only 置信度 `limited`；浏览器轮执行脚本后发现客户端链接。
4. robots + sitemapindex + gzip：robots 声明的 index 经 gzip 子 sitemap 读出页面；`Disallow` 路径记为 `robots-disallow`。
5. 别名与 query：`/a` 与 `/a/` 同内容合并为 alias；`?page=2` 内容不同成为独立路由；`?utm_source=x` 只作 variant；`?b=2&a=1` 归一为 `?a=1&b=2`。
6. 覆盖门禁：哈希路由进入 profile 后可验收；未纳入时报 `uncovered`；`limited` 清单直接失败。
7. `node scripts/discover-routes.mjs --self-test`、`pnpm test` 全绿。
8. 真实 CLI 临时站点：robots + gzip sitemap + 哈希路由 + 浏览器轮，退出 0；`evaluateRouteCoverage` 通过并要求机器人排除的路由不算未覆盖。

## 已知边界

- 只能靠点击触发、DOM 无 href、bundle 无字面量的路由无法枚举；报告用 `confidence` 说明未验证范围，不假装完整。
- 动态模板（`:id`、`[slug]`）只记录为 `bundles.routeTemplates`，不凭空生成样本。
- 脚本里的相对 `path` / `to` 字面量无法可靠确定父路由，只认绝对路径；这类客户端路由依赖浏览器轮或后续交互式发现。
- 哈希 fragment 内部的 query 不做排序归一，保留原样。
- 目录爆破式强制浏览不默认开启；不作为公开只读流程的一部分。
- 单个 sitemap 超过 10000 条 `loc` 时截断并让清单不完整；sitemap 文件总数上限 20、索引深度上限 2。

## 执行回执

- 任务：TASK-007 / 路由身份、发现来源与置信度
- 状态：Completed
- 变更文件：
  - `packages/parity/src/route-identity.js`：哈希路由、显著 query、百分号归一、文档键、同页家族。
  - `packages/parity/src/sitemaps.js`：urlset / sitemapindex / gzip 魔数 / robots 解析与最长匹配。
  - `packages/parity/src/route-sources.js`：HTML 链接、canonical、脚本、Next buildId、bundle 字面量与模板。
  - `packages/parity/src/route-browser.js`：Playwright DOM 收集、多轮发现所需结果结构、受限路径与外域导航拦截。
  - `packages/parity/src/routes.js`：重写发现编排；document 去重抓取、robots/sitemap/脚本/浏览器来源、alias、dropped、soft-404、confidence、覆盖门禁（含 alias 与 robots 排除）。
  - `packages/parity/src/paths.js`：`routeUrl` 保留 hash 和显式 query。
  - `packages/parity/src/index.js`：导出新模块；清单版本升到 2。
  - `scripts/discover-routes.mjs`：默认浏览器轮、`--no-browser`、`--max-query-variants`、新帮助与 self-test、limited 时退出 1。
  - `packages/parity/src/routes.test.js`：新增哈希、浏览器、robots+gzip、SPA catch-all、alias/query、门禁用例；更新 sitemapindex 期望。
  - `packages/parity/src/route-identity.test.js`、`packages/parity/src/route-sources.test.js`：新增单测。
  - `docs/playbook.md`、`ARCHITECTURE.md`、`harness/dsh-web-replica/skills/web-replica-analyze/SKILL.md`：同步身份、来源、confidence 与门禁语义。
- 验证：
  - `node --test packages/parity/src/routes.test.js packages/parity/src/route-identity.test.js packages/parity/src/route-sources.test.js packages/parity/src/route-browser.test.js`：46/46 通过，含空挂载点客户端外壳、robots 多 UA 分组、浏览器 baseURI、POST 阻断、私网识别、自适应跳过和无渲染证据用例。
  - `pnpm test`：152 个 Node 测试、5 个 API 测试及全部 CLI self-test 通过。
  - 真实 CLI 临时站点（robots → sitemapindex → gzip urlset；入口含 `#/about`、`#/about/team`、`/plain/`、`/private/secret`）：`discover-routes` 退出 0，`complete=true`、`confidence=verified`、`sitemap=read`、`browser=ran`、`fetched=3`；`evaluateRouteCoverage` 通过，5 条路由进入 `accepted`，`/private/secret` 以 `robots-disallow` 排除。
  - `vp check`：0 errors、0 warnings。
  - 覆盖门禁拒绝 `version: 1` 清单；alias 路径（profile 写带尾斜杠）可验收规范键。
- 并发、自适应与边界优化：
  - 默认值改为完整性优先：500 页、深度 10、单 pathname 100 个 query 变体；脚本 100 个/10MB、总计 64MB；sitemap 100 个文件/50000 条 loc；页超时 30s；浏览器轮最多 5 轮。
  - HTTP BFS 改为 document 级并发批次，默认 4；哈希路由仍共享同一文档请求。浏览器轮从固定 5 轮改为收敛循环：每轮把新发现页面加入下一轮，直到无新页；安全上限 50 轮和 `--max-browser-pages` 预算，触发预算记 `browser-page-limit` 并让门禁失败。
  - 浏览器默认 `all`；`adaptive` 改为显式速度模式：跳过锚点数 ≥ `--adaptive-min-anchors`（默认 20）、无空挂载点/哈希路由锚点/catch-all 的 SSR 页面，`skippedStaticPages` 写入 `confidence`，门禁直接拒绝带跳过的清单。
  - `adaptive` 试跑 30 页上限：americanpeptides 约 15 秒、peptidemanufacturingchina 约 22 秒；后者浏览器页从 29 降到 2。默认 `all` 不跳过页面，耗时按全量计。
- 真实站点试跑后的修正：
  - 浏览器轮改为默认 4 并发、共享浏览器上下文；去掉固定 `networkidle`，改为 `commit` + DCL/load 上限 + 500ms settle；图片/媒体/字体与常见追踪器直接中止；最多 4 轮滚动触发懒加载。
  - 私网与本地主机拦截：`127/8`、`10/8`、`172.16/12`、`192.168/16`、`169.254/16`、`100.64/10`、IPv6 ULA/link-local、`localhost`/`.local`，DNS 结果也检查。
  - 新增 `--browser-concurrency`、`--browser-settle`、`--no-scroll`；CLI stderr 每 10 页输出进度。
  - 三个公开目标复测：两站完整浏览器轮从约 77–100 秒降到约 50–55 秒；被 Cloudflare 挑战的站点如实记 `bot-challenge`。
- 真实站点试跑后的修正：
  - 非 HTML 的 `alternate`（RSS、oEmbed、JSON）不再当页面；试跑中 WordPress 站的 query 变体误报消失。
  - CLI 被 403 的站点，浏览器仍可读时继续发现路由并记录 `http-fetch-blocked`，不再直接跳过浏览器轮。
  - 浏览器轮跳过图片/媒体/字体，并在 `domcontentloaded` 超时后退到 `commit`；重资源页面不再拖垮整轮。
- 独立复查修正：
  - 浏览器轮阻断非 GET/HEAD；相对链接使用 `document.baseURI`；空挂载点不再依赖全页零锚点。
  - gzip sitemap 限制解压字节；requestResource 在请求前拦截受限起始地址；robots / sitemapindex 的受限声明不会被 GET。
  - `jsExecuted` 之外新增 `renderVerified`；哈希/SPA/空外壳只有正向渲染证据才算 verified。
  - 覆盖门禁不再采信清单里过期的 `manual-exclusion`，只采信 robots 和受限路径。
  - `isBlockedTargetPath` 反复解码，`/api%2F...`、`/api%252F...` 均被拦截；回归测试已补。
- 未执行的检查与既有失败：
  - 未对真实第三方站点跑浏览器轮；本任务只用本地原创 fixture 验证。
  - `pnpm build` 已通过；`apps/api` 既有 TS 错误由 [TASK-008](TASK-008.md) 修复。
- 遗留风险或待决策点：点击专属路由无法静态枚举；报告用 `confidence` 限制结论，后续如遇到再补交互式发现任务。
