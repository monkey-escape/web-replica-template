# TASK-019 · Oracle 的可展开控件收起验收

## 目标

TASK-018 中公交旧版第二轮把点击实现为固定 `note.hidden = false`。Oracle 的 `notice-open` 通过，第二次点击无法收起。让 Oracle 对披露控件验收一次完整的打开、收起，以及每次操作后控件的 `aria-expanded`。

## 工作目录与范围

在模板仓库根读 `AGENTS.md`、`ARCHITECTURE.md` 和 `docs/oracle.md`。运行时改动限 `packages/parity/src/semantics.js`、`packages/parity/src/measure.js`，可更新对应测试及 `docs/oracle.md`。本地执行产物放入 `temp/task-019/`。保留现有工作树改动、profile、档案、参考图、preset、退出码和其他仓库。禁止提交。三个实际站点产物由架构师独立运行终检。

## 契约

- 现有 `semanticState` 的局部 `expect.visible` 为 true（含简写省略）且本地触发器初始声明 `aria-expanded` 时，走往返验收。增加可选布尔字段 `semanticState.disclosure: true` 显式要求往返，即使本地漏写 `aria-expanded`；如实现支持显式 false，定义为旧单击行为。隐式推断只用于可见性期望为 true 的旧 profile。普通单击、期望隐藏的旧状态仍保持原契约。公交与湿地的旧 profile 无需改写就应覆盖。
- 在已选中的视口和路由，控制面板起始应为关闭。第一击验证原有 opened 期望（含文本规则）和同一控制器 `aria-expanded="true"`；在打开时采集原有语义快照。第二击同一个控制器，验证同一面板隐藏和控制器 `aria-expanded="false"`，收起阶段不沿用打开文本约束。面板移除也可视为关闭，但歧义选择器不能通过。失败仍属于 `interactive`，报告点明打开或收起，以及预期和失败原因。第二次失败不得吞掉第一击已采集的证据。
- 两次点击都重用现有只读网络和导航防护。既有目标证据采集、显式 trace 状态仍是打开态单击；继续消费旧的打开态档案，无需重采。保留语义比较和报告阶段优先顺序。

## 验收

1. 增加浏览器回归，覆盖只能打开、完整往返、打开与收起各自的 ARIA 不同步。覆盖一般单击的兼容性和收起触发外部请求的阻断（可沿用现有测试结构）。显式启用时漏写 ARIA 必须失败。
2. 运行 `node --test packages/parity/src/semantics.test.js packages/parity/src/semantics-e2e.test.js packages/parity/src/clone-loop.test.js packages/parity/src/css-trace.test.js` 和 `git diff --check`。架构师用 `temp/replica-live/skill-comparison/copper-switch/round-2/old` 复现拒绝，再用对应公交新版及湿地正确版本确认通过。只在临时工作区接入新验收器，保持站点源码与参考图。
3. 四轮同因失败或需要修改未授权范围时，说明复现和决策点。完成后在 CLI 输出结构化回执，列出文件、验证结果与遗留项。

## 审查补充 · 同步状态

初版对面板和 ARIA 分别等待。独立 Playwright 反例 `node temp/task-019/check-aria-timing.mjs` 中，第一击先显示面板，此时 ARIA 仍为 false。随后面板隐藏的同时 ARIA 才变成 true。初版错误返回 `ok: true`。

接续执行只修这处。打开和收起各自以同一轮采样同时满足面板条件和 ARIA 为通过条件，共享该阶段等待窗口。不要锁存较早的面板或 ARIA 观测，再独立等待另一条件。保留异步动画的重试机会、打开态证据、既有失败阶段与两击保护。补一条可复现错时反例，并验证正常异步更新仍可通过。优先复用现有面板读取与点击逻辑，普通单击可继续沿用当前校验。

## 执行回执

- 状态：Completed
- dsh CLI 完成实现和同步状态复核。普通单击、只读操作、目标打开态采集及 CSS trace 的现有契约通过回归。
- 架构师用独立临时目录运行真实 `clone-loop`，逐文件比对实现源文件与参考图哈希。公交旧版第二轮在旧 Oracle 返回退出码 0，在新版返回退出码 2，`next` 指向 `service@mobile` 的 `collapse`，报告面板仍可见、`aria-expanded="true"`，并保留打开态证据。
- 公交和湿地正确版本在新版 Oracle 均返回退出码 0、`ready_for_review`。逐场证据见 `temp/task-019/before.json`、`temp/task-019/after.json`。
- 最终 `pnpm test` 通过 206 项测试及 10 项 CLI 自检，`git diff --check` 通过。未提交。
