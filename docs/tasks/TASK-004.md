# TASK-004 · 合并证据明确的单页差异

## 目标与改动范围

保留 `web-replica-parity` 的单页开工核对、实现顺序、验收和回执。把单页的「每轮只修一项」改成围绕 `next` 合并同轮已有证据、互不影响的修复。整站任务仍按现有顺序和规则推进。

只改 `harness/dsh-web-replica/skills/web-replica-parity/SKILL.md`、本任务回执，以及确实冲突的 `AGENTS.md`、`docs/playbook.md`、`docs/oracle.md`、`harness/dsh-web-replica/{cordis.patch.yml,tools.js,README.md}` 的对应指令句。CLI、工具入参、裁定算法、阈值、测试档案和参考图保持原样。

## 行为与验收

- 每轮先定位 `next`。允许合并同一路由、同一当前阶段且有证据的差异。候选项需要能指出本轮残差、定位明确，且修复不会相互改变布局、状态、共用组件或测量前提。可从当前报告按阶段和路由查看最少必要残差。证据不到位、有依赖、跨阶段或涉及共用组件时单独处理 `next`，复验后再决定。遵守 `stuck`，每批只跑一次复验。
- 回执继续包含证据路径、验收状态和轮数，并简记合并了哪些差异及理由。保留完成判定与共用组件消费者复测。
- 运行 `node --test harness/dsh-web-replica/*.test.js` 和 `git diff --check` 并填写回执。Agent A 用同一个更复杂的本地原创页面对照原逐项流程与新流程，固定模型、起始快照、参考图、工具和预算。

## 开工核对

- 已读 `AGENTS.md`、`ARCHITECTURE.md`、`docs/tasks/TASK-004.md`，并核对 `docs/playbook.md`、`docs/oracle.md`、`docs/agent-workflow.md` 与 `harness/dsh-web-replica/` 的现有指令。
- 本会话按上游模板任务处理，只改 TASK-004 允许的路径；未提交、未推送、未访问外部目标，也未启动浏览器或 dsh preset。
- 起始快照：HEAD `b94e38e`。工作区已有 TASK-001～003 的未提交改动（含 `AGENTS.md`、`docs/oracle.md`、`harness/dsh-web-replica/*`、`scripts/clone-loop.mjs` 等）和未跟踪文件（`ARCHITECTURE.md`、`docs/agent-workflow.md`、`docs/tasks/`、`packages/parity/src/clone-loop.test.js`）。本任务在其上增量修改，不回退既有改动。
- 基线：`node --test harness/dsh-web-replica/*.test.js` → 14 pass / 0 fail。

## 执行回执

- 任务：TASK-004 / 合并证据明确的单页差异
- 状态：Completed
- 变更文件：
  - `harness/dsh-web-replica/skills/web-replica-parity/SKILL.md`：保留单页开工核对、实现顺序、整路由验收和回执五步。第 3 步从「每轮只修 `next`」改为「从 `next` 出发，只合并同路由、同当前阶段、残差有名字和定位、且互不改变布局、状态、共用组件或测量前提的项」；证据不足、有依赖、跨阶段或涉及共用组件时留作单独 `next`，复验后再定；每批只复验一次，尊重 `stuck`。第 5 步回执补充「合并了哪些差异及理由」。整站指引保留「只修 `next`」。
  - `docs/oracle.md`：`next` 字段和阶段循环的同类指令句区分整站单修与单页合并；`stuck` 身份、阈值和裁定逻辑未动。
  - `docs/playbook.md`：第 4 节和 4b 的同类指令句加上整站/单页区分；实现顺序和退出码不变。
  - `AGENTS.md`：站点复刻流程第 4 步同义修正，保留整站每轮只修 `next`。
  - `harness/dsh-web-replica/README.md`、`cordis.patch.yml`（persona）、`tools.js`（`replica_clone_loop` 描述）：只改对应指令句；工具入参、数量和脚本映射未动。
  - `docs/tasks/TASK-004.md`：填写开工核对与本回执。
- 合并规则落点：同一路由 + 同一当前 `stage`；候选项必须能指出本轮残差且定位明确；修复不得相互改变布局、状态、共用组件或测量前提；不得跨阶段或有未决依赖。任一条件不满足则单独作为 `next`，复验后决定。每批只跑一次复验；`stuck` 为 true 时停止并复盘。
- 验收状态：Completed，待 Agent A 复核与对照。
- 验证：
  - `node --test harness/dsh-web-replica/*.test.js` → 14 tests，14 pass，0 fail。测试覆盖 persona 约束、六个 skill 元数据与大小、parity skill 命令引用、工具包装和仓库根解析。证据为本会话命令输出。
  - `git diff --check` → exit 0，无空白错误。
  - 补充回归：`pnpm test` → parity/harness 94 pass、API 5 pass，8 个 CLI self-test 全部 passed。证据为本会话命令输出。
  - 约束复核：persona 3481 字符（测试上限 4000），parity skill 4117 字符（测试上限 8192）；skill 名称、frontmatter、工具名、CLI、阈值和包发现机制未改。
  - 补充：`vp check` 对本次改动文件仍报既有格式问题（`docs/oracle.md` 既有空行、`docs/playbook.md` 既有表格对齐/空行、`tools.js` 既有 `route`/`title` 换行）；对改动句做格式化预览无新增差异。仓库级 `pnpm check` 仍因 51 个既有文件报格式问题，未在任务范围外批量格式化。
- 修复轮数：本任务不是站点复刻，未进入 `clone-loop` 修复循环，无修复轮数和页面残差合并记录。
- 未执行的检查：任务分工给 Agent A 的旧/新流程对照（同一复杂本地原创页面、固定模型、起始快照、参考图、工具和预算）未由 Agent B 执行；未启动 dsh preset、浏览器或目标站。无 CLI/裁定改动，因此未运行浏览器验收。
- 遗留风险或待决策点：
  - 根 `README.md` 第 45 行仍写 `clone-loop` 只修 `report.next`。该文件不在 TASK-004 允许修改范围，未改；如需完全一致，请 Agent A 决定是否追加任务。
  - `scripts/clone-loop.mjs` 的运行时提示（如 `Repair only next`）按任务要求保持 CLI 原样，未改。它们不改变裁定，但会与单页合并指引并存。
  - 整站流程仍严格每轮只修 `next`；单页例外只在 `web-replica-parity` skill 明确定义，并由 `AGENTS.md`、playbook、oracle、persona 和工具描述引用。

## 架构复核与对照结果

独立复跑 14 项 bundle 测试与 `git diff --check` 均通过。实验使用本地原创 Willow Field Station 首页，共有三个响应式资源卡片，含六处起始差异（两处标题、两处底色、两处按钮反馈）。`/about/` 用于回归检查。四次运行使用 `deepseek-official/deepseek-flash`、相同任务指令、工具、浏览器、起始快照、参考图和档案，每次创建新会话。次序为旧、新、新、旧。每次上限 240 秒，初测后最多 8 次修复复验。耗时从 dsh 启动到退出。

| 组别             | 通过 | 修复复验 | 耗时               | 平均耗时 |
| ---------------- | ---- | -------- | ------------------ | -------- |
| 原逐项指引       | 2/2  | 3、4     | 82.45 秒、91.24 秒 | 86.85 秒 |
| 允许合并独立差异 | 2/2  | 3、3     | 86.36 秒、89.06 秒 | 87.71 秒 |

四次均通过原生 Oracle 和独立复验，两个路由、两个视口的最大精确像素残差为 0。参考图和验收档案的校验值一致。新版平均少 0.5 次修复复验，耗时接近。旧版也实际合并了同阶段修复，其中一次一度使 `/about/` 出现额外组件，随后修复。新版两次均按结构、计算样式和交互分别推进，其中一份回执明确解释了合并依据。结果限于一个页面、每组两次，不能把轮数差异单独归因于合并规则。原始结果与事件日志保存在本地 `temp/page-workflow-batch-ab/`。
