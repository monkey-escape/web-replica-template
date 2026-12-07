# TASK-005 · 路由清单与覆盖门禁

> 后续任务：[TASK-007](TASK-007.md) 取代本单的「query / fragment 合并到 pathname」和「sitemapindex 不支持」等发现语义；本单保留为历史回执。

## 目标

给复刻分析增加一个可反复执行的 CLI。它从授权同源入口、导航、公开 sitemap 和嵌套链接建立路径清单，并说明哪些发现被档案覆盖、哪些遗漏、哪些排除。接入现有 `checkGates`，使 `check-gates` 和 `clone-loop` 共享裁定。保持已有项目兼容。

## 契约与范围

- 复用 `packages/parity` 的目标 URL、路径约束和 profile 约定。实现位于 `packages/parity/src/`、`scripts/` 和对应测试。允许同步 `docs/playbook.md` 的真实用法、本单回执和分析 skill 的入口指引。保持 bundle 工具 API、站点源码和采集基线原样。
- 入口为 `node scripts/discover-routes.mjs --site <site-id>`，支持 `--target <origin>` 覆盖 profile 的 `targetBaseUrl`。读取 `/`、档案里的路径、同源 `/sitemap.xml` 中的路径和页面锚点。逐层遍历新增路径，保留入口、sitemap 或页面链接及来源路径证据。相对链接以实际页面 URL 解析。至少支持普通 XML urlset；没有读取到的 sitemap 或特殊形式需在报告中说明，不能把未查到当成无遗漏。
- 本次清单按同源 pathname 归一化，记录 query/fragment 被合并的事实，保留不同 pathname 的身份。采集有确定的上限，访问错误、达到上限和未检查范围显式输出。排除外域、受限路径及人工声明的排除。人工声明使用 profile 可选 `routeExclusions` 对象（键为路径，值为非空原因）；包含在验收路由里的路径不能同时人工排除。不要登录、提交表单或访问外域/受限导航。使用只读公开页面。
- 输出至 `fixtures/sites/<site-id>/routes.json`，至少记录目标 origin、发现路径和来源、排除原因、未完成原因；不改 profile。再运行 `check-gates` 时以当前 profile 复算覆盖，列出公开发现但未纳入的路径及档案里未核对的路径。现有 profile 无清单仍兼容；`routeInventory: "required"` 或清单已存在时执行覆盖门禁，required 缺清单、清单不完整、遗漏或非法排除时退出 1。保留既有 JSON 字段，追加可机器读取的覆盖详情。

## 验收

- 用本地原创多页站验证三个独立来源：导航路径、仅 sitemap 可达的路径，以及从已有导航进入后才发现的嵌套路径。断言来源证据、去重、相对路径和至少一个排除原因。可用 Node 本地 HTTP server 生成测试内容，无需浏览外站。
- 故意让 profile 漏一条路径，`check-gates` 应明确列出遗漏并退出 1。补齐或显式排除后，应输出相应原因并退出 0。另验证 required 缺清单、已有站点兼容和发现不完整时失败。
- 运行任务相关测试和 `pnpm test`，给出执行回执。Agent A 独立验证实际 CLI。

## 执行回执

- 任务：TASK-005 / 路由清单与覆盖门禁
- 状态：Completed，待 Agent A 独立验证实际 CLI
- 起始状态：HEAD `b94e38e`。工作区已有 TASK-001～004 的未提交改动和未跟踪文件，本任务在其上增量修改，未回退、未提交、未推送。本轮没有开始或修改 TASK-006；工作区后期出现了并行的 `packages/parity/src/components.*` 和 `docs/tasks/TASK-006.md` 未提交内容，本任务未改动或回退它们。
- 变更文件：
  - `packages/parity/src/routes.js`（新增）：同源 BFS 路由发现、URL pathname 归一化、query/fragment 合并证据、sitemap urlset 解析、`routeExclusions` 校验、`routes.json` 读写和覆盖复算。页面请求只 GET 公开同源 URL，手动处理重定向，不跟随外域，不访问受限路径，不提交表单。
  - `packages/parity/src/target.js`（新增）：从 `capture.js` 抽出 `assertTargetOrigin`、`isBlockedTargetPath`、`targetRouteUrl`，供路由发现和既有采集共用；`capture.js` 仍原样导出这三个函数，外部 API 未变。
  - `packages/parity/src/gates.js`：接入 `routeCoverageGate`。无清单且 profile 未要求时保持兼容；`routeInventory: "required"` 或 `routes.json` 存在时，用当前 profile 复算 `coverage`，保留原有 `ok` / `errors` 并追加机器可读字段。
  - `packages/parity/src/index.js`、`packages/parity/package.json`：导出 `./routes`、`./target` 和路由清单函数。
  - `scripts/discover-routes.mjs`（新增）：`node scripts/discover-routes.mjs --site <site-id> [--target <origin>] [--max-pages <n>] [--max-depth <n>]`。读取 `/`、profile 路径、同源 `/sitemap.xml` 普通 urlset 和页面锚点；相对链接按实际页面 URL 解析；逐层遍历；输出 `fixtures/sites/<site-id>/routes.json`，不改 profile。默认 50 页 / 深度 5，访问错误、上限截断、未检查路径和未读取的 sitemap 都写入报告；发现不完整时退出 1。
  - `scripts/check-gates.mjs`：帮助文字说明覆盖门禁；输出现有 JSON 字段加 `coverage`。
  - `scripts/clone-loop.mjs`：门禁失败和最终报告带上 `coverage`，仍复用同一个 `checkGates` 裁定。
  - `package.json`：`pnpm test` 增加 `node scripts/discover-routes.mjs --self-test`。
  - `packages/parity/src/routes.test.js`（新增）：13 个回归，使用本地原创多页 HTTP 夹具覆盖导航、sitemap-only、嵌套相对链接、来源去重、query/fragment 合并、外域/受限/人工排除、required 缺清单、清单不完整、已有站点兼容、档案新增但未抓取的路由、之前排除且未抓取但后来纳入的路由、目标 origin 不一致，以及明确 `fetched: false` 的验收路由。
  - `docs/playbook.md`：加入真实命令、`routes.json` / `routeExclusions` / `routeInventory` 用法和门禁语义。
  - `harness/dsh-web-replica/skills/web-replica-analyze/SKILL.md`：在分析入口加入先建路由清单、再识别共用组件的步骤。
  - 本回执。
- 行为要点：
  - 清单身份是同源 pathname；`/a` 与 `/a/` 保留为不同路径。query / fragment 不另建路径，记录在 `routes[].variants` 和 `routes[].merged`。
  - 每条路径保留 `sources`：入口、profile、sitemap（含 sitemap URL / loc）或 page-link（含来源路径、实际页面 URL 和 href）。同一路径的重复来源只记一次。`routes[].fetched` 记录该路径是否实际抓取；被排除或未抓取的路径不能因为后来加入 profile 就通过。
  - 外域、非 HTTP(S)、受限路径和 `routeExclusions` 不抓取，写入 `excluded` 并带原因；人工原因取 profile 的非空值。人工排除与验收路由 pathname 重叠时，CLI 和门禁都报错。
  - 覆盖门禁方向：清单发现但 profile 既未验收也未排除的路径进入 `coverage.uncovered` / `coverage.missing` 并失败；profile 有但清单未核对的路径进入 `coverage.unverified` / `profileUnverified` 并失败；清单里标成排除、`fetched: false` 的路径后来被 profile 纳入时进入 `coverage.excludedNotFetched` 并失败，任何 `fetched: false` 的验收路由进入 `coverage.notFetched` 并失败；清单 target origin 与 profile 的 `targetBaseUrl` 不一致时进入 `coverage.targetMismatch` 并失败，提示对齐 profile 或带同一个 `--target` 重新发现。`complete: false`、`incomplete` / `unchecked` 非空、required 缺清单和非法排除都失败。
- 验证：
  - `node --test packages/parity/src/routes.test.js`：退出 `0`，13/13 通过。日志：`temp/task-005/routes-test.log`。
  - `pnpm test`：退出 `0`；当时工作区含并行 TASK-006 的 `components.test.js`，共 117 个 parity / harness 测试、5 个 API 测试、9 个脚本自检全部通过。TASK-005 自身新增的 `routes.test.js` 为 13 项。日志：`temp/task-005/pnpm-test.log`。
  - `node --test harness/dsh-web-replica/*.test.js`：退出 `0`，14/14 通过。日志：`temp/task-005/harness-test.log`。
  - `git diff --check`：退出 `0`，无空白错误。
  - 本地原创 HTTP 多页站 CLI 验收：`node temp/task-005/acceptance.mjs` 退出 `0`。它启动本地 Node HTTP server，生成 `/`、`/about/`、`/catalog/`、`/sitemap-only/`、`/legacy/` 等原创页面，不含外部站。实际执行与断言结果：
    - `discover-routes --site task005-cli` 退出 `0`；`/about/` 同时有 profile、sitemap、page-link 来源，`/about/team/` 由 `/about/` 的 `team/` 相对链接发现，`/sitemap-only/` 只有 sitemap 来源；`/about/?utm=1#team` 合并到 `/about/`，`?page=2` 合并到 `/catalog/`；重复路径只保留一条。
    - `/legacy/` 人工排除、`/login` 受限、外域链接均只出现在 `excluded`，本地 server 未收到 `/legacy/` 或 `/login` 请求。
    - 故意让 profile 漏掉 `/sitemap-only/` 后，`check-gates --site task005-cli` 退出 `1`，`coverage.uncovered` / `coverage.missing` 明确列出该路径。
    - 补上 `/sitemap-only/` 后退出 `0`，`coverage.status` 为 `ok`；改成 `routeExclusions` 后退出 `0`，`coverage.excluded` 带人工原因。
    - 设置 `routeInventory: "required"` 但不写 `routes.json` 时退出 `1`，`coverage.status` 为 `missing`。
    - `discover-routes --max-pages 1` 退出 `1`，报告写入 `unchecked`；随后 `check-gates` 退出 `1`。
    - `check-gates --site example` 退出 `0`，`coverage.status` 为 `not-required`，验证无清单旧站点兼容。
    - 新增的 13 个回归在隔离临时目录覆盖三条旧清单拒绝条件：profile 新增但清单未抓取的路由、清单里排除且未抓取但后来纳入的路由、清单与 profile 的目标 origin 不一致；另覆盖明确 `fetched: false` 的验收路由和无清单旧档案兼容。
    - 证据：`temp/task-005/acceptance.stdout.log`、`temp/task-005/acceptance.log`。验收创建的 `fixtures/sites/task005-*` 和临时 profile 已在脚本 `finally` 中删除。
  - `node scripts/discover-routes.mjs --site example --target`：退出 `1`，输出 `--target needs an http(s) origin value.`。
- 未执行的检查：未跑 `pnpm build`；未访问任何外部目标站；未登录、未提交表单；未启动浏览器（本任务只要求公开页面锚点，验收用本地 Node HTTP 夹具）。未修改 `apps/web`、`apps/api`、站点源码、采集基线、示例 profile 或参考图。
- 遗留风险或待决策点：
  - `/sitemap.xml` 返回 404/410 时报告标 `sitemap.status: "missing"`、写入 `scope` 和 `notes`，但不会仅因此把 `complete` 设为 false；无法读取的 5xx、网络错误和 `sitemapindex` / 非 urlset 形式会标 `unsupported` / `error` 并失败。若 Agent A 认为缺失 sitemap 本身应直接判清单不完整，需改一处 `complete` 条件；当前选择是「显式声明检查范围」而不是让没有 sitemap 的站点永远无法通过。
  - `sitemapindex` 不递归展开子 sitemap，只报告特殊形式并判不完整；任务只要求至少支持普通 XML urlset。
  - 本次按架构复核追加条件收紧为：profile 有但清单未发现的路径、清单排除且未抓取但后来纳入的路径、清单与 profile 目标 origin 不一致都会失败。若已有下游清单来自旧版格式且没有 `fetched` 字段，旧的未排除路由按已抓取兼容；旧清单里明确标 `excluded` 的路由按未抓取处理，需要重新发现。
  - 发现器读取的是服务端 HTML 锚点，不执行 JavaScript；JS 运行时才注入的导航不在本版清单内。任务验收要求页面锚点，故未引入浏览器。

## 架构复核的追加条件

本地原创 CLI 三类路径发现、排除与遗漏的正反用例已通过。以下三种旧清单不能得到通过结论：档案新增但未抓取的路由、之前排除且未抓取但后来纳入的路由、profile 已经声明不同目标 origin。保持 `--target` 能覆盖采集地址。若显式采集地址与 profile 声明不同，门禁应提示先对齐 profile 或重采。补自动化回归，确保无清单的旧档案仍兼容。

## 架构复核结果

通过。原创 Willow Atlas 站从首页导航发现 `/atlas/`，从 `/atlas/` 的相对链接发现 `/atlas/ridge/`，从普通 XML sitemap 发现 `/field-log/`。仅保留首页的 profile 让门禁退出 `1`，补齐三条后退出 `0`。人工、受限路径和外域排除均有原因。达到页面上限时发现命令和门禁均退出 `1`。另用真实 CLI 核对上述三种旧清单情况均退出 `1`，未修改清单的正例仍退出 `0`。本地证据位于 `temp/route-component-trial/`。

### 对追加条件的复核

- 档案新增但清单未抓取：profile 路由不在 `routes.json` 时进入 `coverage.unverified` 并失败；清单里 `fetched: false` 的路由被 profile 接受时进入 `coverage.notFetched` 并失败。
- 之前排除且未抓取、后来纳入：清单路由带 `excluded` 且 `fetched: false` 时进入 `coverage.excludedNotFetched` 并失败，必须先重新运行 `discover-routes`。
- 目标 origin 不同：`coverage.targetMismatch` 记录 profile 与清单 origin，门禁失败并提示对齐 profile 或带同一 `--target` 重采；`--target` 仍覆盖采集地址，清单记录实际抓取 origin。
- 以上三条及无清单旧档案兼容均有自动化回归；`node --test packages/parity/src/routes.test.js` 为 13/13，`pnpm test` 当时 117 个 parity / harness 测试全部通过（含并行 TASK-006 的 components 测试）。
