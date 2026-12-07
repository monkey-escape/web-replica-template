# TASK-009 · 修复路由发现和目标证据的采集可信度

## 工作顺序与范围

dsh Builder 先完成 A 的定向正反回归，再处理 B、C、D。只修改 `packages/parity` 内对应采集、路由、目标更新和视觉证据模块及测试，关联的 CLI 与文档；保留用户已有修正。保持目标范围、只读限制、route identity、指标算法、阈值和已有站点源码。DOM 归一化、CSS 生效规则追踪、站点复刻和外站访问均不在本单内。

## A. 手机独有路由及覆盖误过

- 复现：同源原创首页只在宽度 390 时由 JS 拼接并挂出一个路径，静态 HTML、脚本字面量和 sitemap 都不提供完整 URL。旧版固定 1440，输出 `verified` 且门禁通过。
- 默认完整浏览器轮使用 profile 声明的视口；逐路由、逐视口保留结果与链接来源，HTTP 文档去重规则保持。已发现 URL 仍加入现有遍历，浏览器预算按实际采集计数。某个必需视口没跑完、失败或被省略时，保留已得证据，并明确指出未完成的视口；覆盖不得判为已验证。保留旧的有限模式和旧档案的迁移可诊断性，浏览器发现已存在但无必需视口证据的旧完整清单不能冒充新结果。
- 验收正例：390 独有路由进入清单，来源指向 mobile；补齐 profile 后通过。反例：故意漏填该路由，或制造 mobile 工作未执行（例如预算只够桌面），结果分别报告遗漏和未完成，门禁均退出 `1`。已有桌面、哈希、query 和范围拦截的回归继续通过。

## B. 桌面和手机分别留档

- 目标刷新按 `route.structureKey ?? route.name` 与 viewport 名分别写结构，与验收端 `structureKeyFor` 同一约定。截图、样式和结构彼此能对应到同一路由与视口。保留已有通用结构作为旧档案后备，采集第二个视口时不覆盖另一个视口的记录。目标无现成组件/交互钩子时保留当前约定的已登记标记。
- 正例：同一路由在 desktop/mobile 输出不同标题，用非默认 `structureKey` 验证两个档案及截图/样式分别可读。反例：缺任一必需视口或读取错键时，不得生成可接受的双视口完整证据。

## C. 临时 5xx 保住有效证据

- 区分路由确实 404 与临时 HTTP 5xx/导航异常。5xx 不应报告成路由删除，不删除有效基线，也不把该次采集的部分结果发布为完整证据。记录路由、视口、状态和请求/最终 URL。`--accept` 在本次证据不完整时拒绝发布，至少覆盖一次桌面采集成功后、手机请求失败的情况。老的 staging-only 工作流继续可用。
- 正例：本地站恢复 200 后可重新抓取、对比并显式接受。反例：其中一次返回 5xx，已接受的截图、结构和样式校验值不变，`--accept` 退出失败，报告对应原因。另核对真实 404 保持原有移除报告语义。

## D. 目标参考图和本地实测来源可区分

- 正常实测继续访问 `profile.baseUrl`。参考图采集默认目标来源，使用 `targetBaseUrl` 或显式目标覆盖，无目标配置时明确失败。模板自有本地示例可通过明确的 clone-source 选项创建本地参考，兼容流程需要更新示例文档，不能默认从实现截目标参考。保留 strict 捕获的显式门槛、修复循环禁止覆盖以及旧参考图可正常比较。
- 为新采集参考和本地实测记录来源种类与请求/最终 URL，并关联路由、视口及对应图像。对已有引用的报告保持兼容；旧图来源未知时不得推断为目标。
- 正例：本地原创目标和实现用两个 origin，故意有不同内容。目标参考和实测各自访问属于自己的 origin，图像不同并报视觉差异，报告可追溯。反例：缺失目标配置时不得回退到本地实现或改写已有基线；显式 clone-source 只把结果标成本地来源。

## 证据与验收

- 用本地原创 HTTP fixture 重现正反用例，包含手机 JS 独有链接、按视口生成不同 DOM 和可控 5xx。新增自动化回归并在真实 CLI 入口复核。修复过程中不要改生产 fixtures 或下游工作树。
- 记录 A 的先行测试结果、各阶段命令、成功及预期失败的退出码、校验值/证据位置；结束运行 `pnpm test` 与 `git diff --check`，填执行回执。Agent A 独立审查和复跑。遇到契约冲突或既有数据迁移问题先报告，禁止靠放宽门禁让结果变绿。

## 执行回执

- 任务：TASK-009 / 修复路由发现和目标证据的采集可信度
- 状态：Completed
- 变更文件：
  - `packages/parity/src/route-browser.js`：浏览器轮按 profile 的每个视口建上下文，逐文档×视口返回结果；预算按实际采集计数，视口失败/省略时保留已完成结果并标记状态。
  - `packages/parity/src/routes.js`：清单版本升到 3；逐路由×视口保存 `browserEvidence`/`browserViewports`，链接来源带 `viewport`；`confidence.viewports` 点名未完成视口和缺失的 route@viewport 证据；覆盖门禁拒绝旧版/无逐视口证据的清单。浏览器 CLI 参数改为真实解析。
  - `packages/parity/src/target-update.js`：目标结构按 `structureKey ?? route.name` + 视口分别写，旧通用结构作为组件/交互标记后备；真实 404 需所有必需视口一致，混合 200/404 按不完整证据处理；5xx/导航异常记录 failures 并阻止接受；采集写入 `evidence` / `sources`，接受时把目标来源覆盖进 `baselines/sources.json`。
  - `packages/parity/src/shoot.js`、`packages/parity/src/browser.js`：参考图默认访问 `targetBaseUrl`/显式 target，`--clone-source` 才读本地实现；5xx 不覆盖已接受基线或来源；报告记录 reference/actual 的来源种类、请求/最终 URL、路由、视口和图像。
  - `packages/parity/src/route-viewports.test.js`、`target-update-viewports.test.js`、`target-update-5xx.test.js`、`shoot-sources.test.js`：新增 A/B/C/D 自动化回归。
  - `scripts/discover-routes.mjs`、`scripts/compare-target.mjs`、`scripts/clone-loop.mjs`、`tests/parity/visual.mjs`：CLI 参数、`--target` / `--clone-source`、接受失败原因与提示更新。
  - `docs/playbook.md`、`docs/oracle.md`、`docs/target-update.md`：同步双视口证据、5xx/混合 404、参考图来源与 clone-source 示例。
- 验证（本地原创 fixture + 真实 CLI，未访问外站）：
  - A 先行正反回归：
    - `node --test packages/parity/src/route-viewports.test.js packages/parity/src/routes.test.js`：33 pass，0 fail；已有桌面、哈希、query、范围拦截回归通过。
    - 正例：`node scripts/discover-routes.mjs --site task009-a` exit 0，`confidence=verified`，`browser.attempts=4`，390 独有 `/mobile-only` 的链接来源为 `kind=browser-link, viewport=mobile`；`node scripts/check-gates.mjs --site task009-a` exit 0。证据 `temp/task-009/a-discover-positive.log`、`a-gate-positive.json`。
    - 反例漏填：profile 去掉 `/mobile-only` 后 `check-gates` exit 1，报告 uncovered `/mobile-only`。证据 `a-gate-omitted.json`。
    - 反例 mobile 未执行：`--max-browser-pages 1` 时 discover exit 1、`check-gates` exit 1；`browser.viewports.mobile.status=omitted`，`confidence.reasons` 含 `browser-viewport-incomplete` 和 `browser-route-viewport-incomplete`。证据 `a-discover-budget.log`、`a-gate-budget.json`。
  - B：`node scripts/compare-target.mjs --site task009-b` exit 0，staging 写入 `landing.desktop`/`landing.mobile`，标题分别为 Desktop/Mobile landing，旧 `landing`/`home` 保留且通用组件标记由旧键继承；desktop/mobile 的 styles 与 baselines 分别存在；`--accept` exit 0，接受后来源写为 `target`，PNG 未变化时再次接受也会覆盖旧的 `clone-source` 标签。证据 `temp/task-009/b-compare.log`、`b-accept.log`。
  - C：`compare-target` 在 desktop 200、mobile 503 时 `capture.complete=false`、`failures` 记录 `home@mobile HTTP 503` 和请求/最终 URL，`missingRoutes=[]`；`--accept` exit 1，baselines/structure/styles 校验值不变。恢复 200 后重新抓取 `capture.complete=true`，`--accept` exit 0。真实 404 全视口一致时仍进入 `missingRoutes` 并保留当前 fixtures；混合 200/404 自动化回归判定为不完整证据。证据 `temp/task-009/c-*.log`、`c-before.sha`、`c-after.sha`。
  - D：两个本地 origin 内容不同。`visual.mjs --capture-reference` 默认从目标 origin 截参考（exit 1 为预期的 baseline-written），正常比较访问 `profile.baseUrl` 并以 `pixel-diff` 失败；报告含 `reference.kind=target`、`actual.kind=local-actual` 及各自 URL/图像。`--clone-source` 参考标为 `clone-source` 并可通过比较。无 `targetBaseUrl` 时参考采集 exit 1 且基线不变；桌面成功后手机 5xx 时整轮不写，桌面/手机基线与整份 `sources.json` 原字节保留；目标 5xx 时保留已接受基线和 sources。证据 `temp/task-009/d-*.log`。
  - `pnpm test`：exit 0；parity 与 bundle 161 tests / 161 pass，API 5 tests / 5 pass，全部 CLI self-test 通过。证据 `temp/task-009/pnpm-test-final4.log`。
  - `git diff --check`：exit 0。
- 额外检查：`pnpm check` 已运行但退出 1，报告了 53 个文件的格式问题，包含本单相关文件；未运行 `vp check --fix`，避免扩大改动。任务要求的 `pnpm test` 与 `git diff --check` 已通过。
- 遗留风险或待决策点：
  - `routes.json` 版本升到 3；旧版本清单会以迁移诊断失败，必须用 `discover-routes` 重新生成，这是有意收紧。
  - 临时 CLI fixture 与 profile 在验证后已删除；证据日志保留在 `temp/task-009/`，未提交、未推送。

## 独立复核发现

- A 的独立本地 CLI 回归已通过，见 `temp/capture-trust/A-summary.json` 与独立事件输出。B 的独立复跑进一步确认：首次生成 `front.desktop` / `front.mobile` 时，目标 HTML 没有实现侧 `data-component` 和 `data-interaction`，这两个新档案必须从已登记的通用 `structure.front` 继承标记。仅使用尚不存在的视口键会产生空列表。使用当前视口证据优先、原通用键兜底，并补回归。证据为 `temp/capture-trust/independent-first.log`。
- C 的「真实 404」指所有必需视口都观测到 404 或 410。混合 200/404 同样属于缺少完整证据，不删除或发布该路由的已有有效证据。额外覆盖该对照，保证同一个路由不会因为后采集的一个视口异常而丢失成对证据。
- C/D 的入口交叉验证包含两条路径。直接 `visual.mjs --capture-reference` 遇到临时 5xx 必须保住已接受基线和来源记录。先成功采到内容有变化的桌面，然后手机 503 时，先前的桌面和手机 PNG 以及整份来源记录均必须保持原字节。待本轮全部成功再写入。经 `compare-target` 成功刷新后，新 PNG 的来源必须随接受操作写入常规视觉报告，覆盖之前记录的来源，即使 PNG 字节相同。以先显式收本地参考、再成功接受目标刷新作为反例，可识别陈旧的 `clone-source` 标签。
- 判断采集是否完整时以本轮实际成功的路由及视口记录为准，避免误把 staging 里继承的旧文件当本轮证据。真移除须先处理 staging，再写最终结构文件。
- 直接截参考图时，待发布的图像使用本轮独占的临时目录并清理，防止两个 CLI 采集相互替换临时证据。保留 strict 的显式授权。若一个 profile 同时含 strict 和 adapt，未授权的 strict 继续跳过，临时错误只阻止本轮允许采集的证据发布。

## 独立验收结论

- 2026-11-27 在上游隔离目录独立运行同一个本地原创站。22 次 CLI 调用的结果均符合预期，含成功与预期失败。退出码见 `temp/capture-trust/summary.json`，断言可在 `temp/capture-trust/proof.mjs` 查看。
- 390 视口独有的 `/mobile-only/` 带 mobile 发现来源。漏列路径或只够桌面预算时门禁退出 1，路径纳入档案且完成两个视口后退出 0。
- 桌面与手机的结构标题、样式盒和 PNG 宽度分别核对。刷新后手机 503 或混合 200/404 时，接受命令退出 1，两个 PNG、两个样式档案和结构档案的 SHA-256 保持一致。目标恢复 200 后正常接受。所有视口实际 404 的路由进入删除报告，现有 fixture 保留。校验值见 `temp/capture-trust/BC-hashes.json`。
- 直接采图时复现了桌面内容已变、手机随后 503 的情况，确认两张旧 PNG 与 `sources.json` 都保持原字节。实测与参考来自不同本地 origin，故意保留的视觉差异触发 `pixel-diff`。显式接受同像素的目标截图后，来源由 `clone-source` 更新为 `target`。带 strict 和 adapt 的混合 profile 也通过兼容回归。
- 完整 `pnpm test`（161 项 parity 与 bundle、5 项 API、9 个 CLI 自检）及 `git diff --check` 通过。全仓 `pnpm check` 仍报告 53 个文件的格式问题。旧版路由清单须重新运行 `discover-routes` 生成。
