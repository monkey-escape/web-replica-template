# TASK-006 · 跨页组件清单与实际引用校验

## 目标

让跨页复用从文字约定变成可复核的源码证据。复用现有多页 HTML 的 `<!-- include:partials/... -->` 约定，验证每个声明的消费者从自己的页面入口实际引用同一份 partial。第一版只认证这种可从源码确认的引用方式。

## 契约与改动范围

- 允许新增 `packages/parity/src/` 检查模块和测试，接入 `checkGates`、相关 CLI 输出和现有早期失败报告。同步 `docs/playbook.md`、分析 skill 的说明与本单回执。保留 TASK-005 的路由门禁、已有测试和其他未提交工作。保持应用源码、bundle 工具 API、截图和视觉裁定方式原样。
- `fixtures/sites/<site-id>/components.json` 使用 `{ "shared": [{ "id": "site-header", "implementation": "apps/web/partials/header.html", "consumers": ["home", "atlas"] }] }`。`consumers` 指当前验收 profile 的路由名称。清单存在时检查，profile 设置 `componentInventory: "required"` 时缺清单也失败，其他旧项目继续兼容。
- 依据现有 `structure.json` 及其视口变体计算消费者集合。实际出现在两个及以上路由的组件 ID 必须登记，声明里的消费者与档案相符，`shared: []` 仅在确无跨页组件时成立。输出哪个组件、哪条路由、为何失败，保留现有 `ok` / `errors` 和 `routeCoverage`。
- 按多页目录约定由路由路径找到实际 HTML 入口，例如 `/` 对应 `apps/web/index.html`，`/atlas/` 对应 `apps/web/atlas/index.html`。从入口跟随 `<!-- include:相对 apps/web 的路径 -->`，支持通过共用外壳间接引用。只有指向声明的同一个真实 partial 才算通过。复制 inline 标记或换成另一个长相相同的文件都不算复用。实现文件有与 ID 对应的组件标记，检查缺失、逃逸和循环引用。浏览器仍由现有 Oracle 检查最终渲染结构。
- 保持边界清楚。这一版不自动抽取、重写或移除重复组件，不猜测其他框架的引用图。遇到超出支持范围的输入给诊断，不假装证明了复用。

## 验收

1. 两条本地原创页面引用同一 partial（至少一个经过共用外壳）时 `check-gates` 退出 0，报告列出实现、消费者和引用证据。
2. 将第二条路由改成外观相同的独立文件或 inline 标记时，`check-gates` 退出 1，并明确指出该消费者缺少共同引用。验证缺清单、声明漏消费者与兼容旧档案。
3. 跑相关单测和 `pnpm test`。Agent A 独立复核门禁和现有路由覆盖结果。

## 执行回执

- 任务：TASK-006 / 跨页组件清单与实际引用校验
- 状态：Completed
- 变更文件：
  - `packages/parity/src/components.js`：新增组件清单校验、`structure.json` 视口消费者复算、路由入口到 partial 的 include 图遍历、标记/逃逸/缺失/循环诊断；默认验证实际引用，`analysisOnly` 只允许计划中的源码缺失并报告未验证。
  - `packages/parity/src/components.test.js`：覆盖共用外壳间接引用、inline/独立复制失败、缺清单、漏消费者、旧档案兼容、视口消费者、标记/逃逸/缺失/循环、路由入口冒充 partial，以及“无源码 analysis-only 通过 → 默认失败 → 拼装后默认通过”的回归。
  - `packages/parity/src/gates.js`：`checkGates` 接入 `components`，新增第三参数 `{ analysisOnly }`；保留原 `ok` / `errors` / `coverage` 和 TASK-005 路由门禁。
  - `packages/parity/src/index.js`、`packages/parity/package.json`：导出新检查模块。
  - `scripts/check-gates.mjs`：新增 `--analysis-only`、帮助文本和自检；默认仍走完整实际引用门禁。
  - `scripts/clone-loop.mjs`：早期分析失败报告追加 `components`；clone-loop 不传 `analysisOnly`，继续使用默认完整门禁。
  - `harness/dsh-web-replica/tools.js`、`tools-lib.js`、`tools-lib.test.js`、`README.md`、`cordis.patch.yml`、`skills/web-replica-analyze/SKILL.md`：原生 `replica_check_gates` 增加 `analysisOnly` 参数和开工入口说明，默认语义保持完整验收。
  - `docs/playbook.md`、`docs/oracle.md`、`README.md`：同步组件清单、include 约定、未验证引用和两种门禁入口。
- 验证：
  - `node --test packages/parity/src/components.test.js packages/parity/src/gates.test.js harness/dsh-web-replica/tools-lib.test.js`：28/28 通过。
  - `node scripts/check-gates.mjs --self-test`：通过；`example` 仍保持 `components.status = "not-required"`，`analysisOnly` 自检通过。
  - `node scripts/check-gates.mjs --site example`：退出 0；`coverage.status = "not-required"` 与 `components.status = "not-required"` 均保留。
  - 真实 CLI 临时本地站点（不改仓库 `apps/web`）：无源码时 `--analysis-only` 退出 0，`components.analysisOnly=true`、`referencesVerified=false`，`unverified` 点名 `site-header` 的实现未创建；同一状态默认 `check-gates` 退出 1。拼装共用外壳和 partial 后默认退出 0，`references` 的 `chain` 为 `apps/web/*/index.html → apps/web/partials/shell.html → apps/web/partials/header.html`。第二条路由改 inline 或改用长相相同的独立 partial 后默认退出 1，`errors` 明确点名 `site-header`、`/atlas/` 和缺失的共同引用。
  - `pnpm test`：119 个 Node 测试、5 个 API 测试及全部脚本 self-test 通过（退出 0）。
- 未通过检查：
  - `pnpm check` 仍失败，报告仓库既有 52 个文件的格式化差异（主要来自 TASK-005 等未提交改动）。本任务新增的 `components.js` / `components.test.js` 已格式化；未批量重排既有文件，避免覆盖前序变更。
- 未执行的检查：
  - 未跑真实浏览器 Oracle / 截图。本任务未改 `apps/web`，最终渲染结构仍由现有 Oracle 验证。
- 遗留风险或待决策点：无。

## 架构复核的开工顺序条件

真实 CLI 已通过同一 partial、独立复制和内联复制三类用例。现有分析 skill 仍要求源码创建前跑同一个实际引用门禁，导致新站点开工顺序互相等待。新增 `check-gates --analysis-only` 作为开工入口：保留路由覆盖及所有分析检查，核对组件清单和消费者档案，允许计划中的源码路径尚未存在，明确报告引用未验证。默认 `check-gates` 和 `clone-loop` 必须继续验证实际引用。更新 playbook、分析 skill、preset persona 及原生工具说明中的入口，保持原生工具的默认完整验收语义。补一个无源码先通过分析、默认失败、拼装后默认通过的回归。改动限对应门禁和流程文案。

## 架构复核结果

通过。Willow Atlas 的 `/` 直接引用 `station-nav.html`，`/atlas/` 经 `atlas-shell.html` 引用同一文件。正例退出 `0` 并列出两条源码引用链。将 Atlas 改成同内容的独立文件或内联导航，都退出 `1`，点名消费者和缺少的共同引用。临时移走前端源码后，`--analysis-only` 退出 `0` 且标记引用未验证，默认门禁与 `clone-loop` 均退出 `1`。恢复源码后默认门禁退出 `0`。独立的 dsh CLI 会话也通过原生工具验证了两种模式的区别。相关 JSON 与会话日志保存在本地 `temp/route-component-trial/`。
