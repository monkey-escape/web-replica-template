# TASK-010 · 独立样式采集拒绝发布错误页

## 缺陷

本地原创 HTML 在 HTTP 503 时仍含可定位的 hero。现有 capture-sections --from-target 忽略主文档响应，写入逐视口样式和 sections.json 并退出 0。目标更新和参考图入口的 TASK-009 防护未覆盖这条手册入口。

## 范围与契约

- 修复 scripts/capture-sections.mjs 的 from-target 分支。读取主文档响应，导航异常或非成功响应使本轮失败。允许的路由与视口证据先收集，整次 CLI 中任一失败时，先前已发布的全部样式及 sections.json 原字节保持。失败摘要仍写入 temp，保留成功的观察信息，但明确本轮未发布，并记录路由、视口、HTTP 状态、请求及最终 URL 或导航错误。退出非零。
- 成功时发布逐视口样式及 sections.json，保留 --route 的局部合并语义及受限路径跳过约定。沿用现有报告 summary 字段，保留 target / clone 来源隔离。保留 from-clone 输出、style probe 与当前缺失区块诊断。若局部失败，历史摘要不能被误认成本轮成功发布。
- 修改直接负责的 CLI、必要的 parity helper 与定向测试，可同步一处手册和本单回执。区块 DOM、parse5、CSS 追踪、目标站复刻不在本单。仅使用本地原创 fixture，不访问目标外站、不改现有站点档案、不提交。

## 验收

1. 本地原创站先用旧版内容让双视口采集成功落盘。记录 desktop、mobile 样式和 sections.json SHA-256。
2. 桌面返回改过的样式且 HTTP 200，手机随后返回结构可匹配的 HTTP 503。CLI 退出 1，报告 home@mobile、503 与 URL，所有旧档案 SHA-256 不变。用路由或视口证据确认桌面确实抓到了不同的值。
3. 手机恢复 200 后同一命令退出 0，新桌面和手机各发布正确的样式，sections.json 和双视口摘要一起更新。核对 --route 不改未选路由既有记录。
4. 补自动化正反回归，执行 capture-sections 自检、定向测试及 git diff --check。列实际退出码和证据。架构师独立用真实 CLI 复跑后才进入区块语义 DOM。

## 执行回执

- 任务：TASK-010 / 独立样式采集拒绝发布错误页
- 状态：Completed
- 变更文件：
  - `scripts/capture-sections.mjs`：`--from-target` 读取主文档响应；每轮先把全部选中路由与视口的样式、sections 合并结果和摘要收进内存，全部成功后才统一写盘。导航异常或主文档非 2xx 时丢弃待发布内容、保留旧 `styles/` 与 `sections.json` 原字节，在 `target-capture.json` 写 `status: "failed"`、`published: false`、`complete: false` 及 `failures`，退出 1。成功仍保留 `--route` 局部合并和受限路径跳过；`--from-clone` 未改。
  - `packages/parity/src/capture.js`：新增 `isSuccessfulDocumentStatus`、`buildCaptureFailure`、`documentResponseFailure`、`buildTargetCaptureReport` 与 `publishedCaptureSummary`。失败轮只把本轮成功观察放进 `summary`，历史已发布行单列进 `previousSummary`；连续失败后再次 `--route` 成功时，以上一次已发布摘要为合并基准。
  - `packages/parity/src/capture.test.js`：补主文档状态、导航缺响应、失败摘要和历史合并基准的定向单元回归。
  - `packages/parity/src/capture-sections-cli.test.js`：用本地原创 HTTP 服务启动真实 CLI，覆盖初始双视口成功、桌面 200 改值后手机 503、连续失败后的局部恢复、手机恢复 200 后完整发布、`--route home` 不改 about 的行/样式/sections。
  - `docs/oracle.md`、`docs/dom-css-replication.md`：同步整轮先采集后发布、失败退出 1 与旧档案保字节的语义。
- 验证（本地原创 fixture + 真实 CLI，未访问外站、未修改现有站点档案）：
  - `node scripts/capture-sections.mjs --self-test`：exit 0。
  - `node --test packages/parity/src/capture.test.js packages/parity/src/capture-sections-cli.test.js`：exit 0，11 pass / 0 fail。
  - `node temp/task-010/proof.mjs`：exit 0；6 次真实 CLI 的退出码依次为 `0 / 1 / 1 / 0 / 0 / 0`，证据在 `temp/task-010/summary.json`、`reports/` 与 `initial.log`、`flaky.log`、`flaky-again.log`、`partial.log`、`recovered.log`、`route.log`。
    - 初始双视口成功：home.desktop `a926e0d078eb272a20ce462256c9ad3beaa1179b857ffc27feb71ef9e84e6498`，home.mobile `7457ef60a8ec0bdebbb61a62c89481b0c0c848841588f11c72de2c48094c85be`，sections.json `035763fae3483d93d671e4abff59b39e246cc998643e9e7fa90af35c12bbac34`。
    - 桌面 200 改值、手机 503：报告 `status=failed`、`published=false`、`complete=false`，`failures` 记录 `home@mobile`、`status=503`、`requestUrl=http://127.0.0.1:60930/`、`finalUrl=http://127.0.0.1:60930/`；上述 5 个档案（含 about 两个样式）SHA-256 与初始完全一致。当前轮 `summary` 只含 `home@desktop`、`about@desktop`、`about@mobile`，历史 4 行在 `previousSummary`。本地站访问记录显示桌面请求返回 `rgb(200, 10, 10)`、height 90，`home@desktop` 的稳定样式摘要 `e6e42e3a78056d47f2e1a65eb9ba6fe7dbb6251fa908593b1efeac3ea5687c7f` 与初始不同，确认桌面确实抓到改值但未发布。
    - 连续失败：同一命令再次 exit 1，`previousSummary` 仍是初始已发布的 4 行，没有退化成上一轮未发布的观察；`summary` 仍不含 `home@mobile`。
    - 连续失败后局部恢复：切到 home 双视口 200、只跑 `--route home`，exit 0；`summary` 恢复为 4 行，about 的摘要行、两个样式 SHA-256 与 sections 记录都和初始已发布值一致；home 颜色为 `rgb(120, 130, 140)` / `rgb(150, 160, 170)`。
    - 手机恢复 200：同一完整命令 exit 0，`status=published`、`published=true`、4 行摘要；home.desktop `7c950546358fdc761f35a79191312722ce453e276a64b8bc63f8eb90e89680ae`，home.mobile `39ae96d9f1b699fe96e047942a3f6c1c7073d3a8b4ef53a69cd42d384ba59e1d`，sections.json `af244f92bcece93aa572b12158daf6ccc8a9963728dae5e5526033f1c6083aec`；颜色分别为 `rgb(70, 80, 90)` / `rgb(100, 110, 120)`，双视口 boxes 均已更新。
    - `--route home`：exit 0；about 的两个样式 SHA-256、摘要行与 sections 记录均保持恢复轮原值，home 颜色更新为 `rgb(1, 2, 3)` / `rgb(4, 5, 6)`，home 盒高更新为 150。
  - `pnpm test`：exit 0；parity/bundle 163 pass，API 5 pass，9 个 CLI self-test 全部通过。证据 `temp/task-010/pnpm-test.log`。
  - `git diff --check`：exit 0。
  - 独立复核：架构师用本地双路由真实 CLI 复跑，退出码 `0 / 1 / 1 / 0`；结论见下方「独立验收结论」与 `temp/task-010-review/summary.json`。
- 范围与清理：未提交、未推送；未修改现有站点 fixtures 或档案。验证用临时 profile、站点和报告已在 proof 结束时清理，证据只留在 `temp/task-010/`。区块语义 DOM、parse5 与 CSS 追踪未在本单开始。


## 独立复核发现

桌面成功、手机 503 后退出 1 且样式档案受保护。局部恢复当前会丢掉上一次已发布的 about 两个摘要行，因为合并读的是失败轮的观察。失败报告应以既有已发布摘要作为 previousSummary，连续失败也保留这一份。局部恢复成功只能在该已发布摘要上合并 home。新增连续失败后的局部恢复断言。见 temp/task-010/independent-after.log。

## 独立验收结论

本地双路由真实 CLI 的退出码依次为 0、1、1、0。桌面以新版 50px 成功响应、手机两次 503 时，结构和四份视口样式的 SHA-256 均保持一致。恢复后首页发布 50px 与 40px，未选 about 的样式和两个已发布摘要仍保留。证据见 temp/task-010-review/summary.json。
