# TASK-003 · 为单页复刻补充执行流程

## 目标与范围

在上游模板扩展现有 `harness/dsh-web-replica/skills/web-replica-parity/SKILL.md`。允许修改该 skill 和本任务回执。沿用现有 playbook、CLI、工具名和 Oracle 裁定，保持整站任务原有指引。模型按单页任务触发以下流程。

## 单页契约

1. 开工前确认路由、视口、已冻结的参考图、共用组件和交互验收项。缺少必要证据时说明缺项。
2. 先确认或复用共用组件，再实现页面专用区块。先核对结构和布局，再处理视觉细节。
3. 从原生 `replica_clone_loop`（或现有 CLI）读取 `brief`、`stage`、`next` 和 `stuck`。每轮处理 `next` 所指问题，尊重 `stuck`。保留 strict/adapt、阈值和参考图。
4. 同时核对目标路由的结构、视口、视觉和交互。改动共用组件时复测消费者路由，现有循环按站点档案验收。正式通过以 `ready_for_review` 和退出码 `0` 为准。
5. 回执包含路由与视口、变更、验收状态、修复轮数、回归和证据路径。区分未通过与执行失败。

单页步骤必须短且可执行。保持现有 skill 名称、元数据和包发现机制。沿用当前 Oracle 阶段顺序及复刻边界。

## 验收与分工

- Agent B 实现 skill 并运行 `node --test harness/dsh-web-replica/*.test.js`，写回执。
- Agent A 用相同的本地原创页面、模型、起始代码、参考图、浏览器和预算比较旧版与新版。记录最终通过、修复轮数和耗时。每组独立会话，脚本结果为准。单个页面的结果用于试点观察。

## 执行回执

- 任务：TASK-003 / 为单页复刻补充执行流程
- 状态：Completed
- 变更文件：
  - `harness/dsh-web-replica/skills/web-replica-parity/SKILL.md`：保留整站 Oracle 指引，追加 `Single-page run` 五步流程，覆盖开工证据核对、共用组件优先、只修 `next` 并尊重 `stuck`、双视口/视觉/交互验收、共用组件消费者回归，以及回执字段与「未通过」和「执行失败」的区分。未改 skill 名称、frontmatter、工具名、CLI、阈值或包发现机制。
  - `docs/tasks/TASK-003.md`：填写本回执。
- 验证：`node --test harness/dsh-web-replica/*.test.js` → 14 tests，14 pass，0 fail。测试覆盖 manifest、preset 挂载、persona 约束、六个 skill 的元数据与大小、parity skill 的现有命令引用、工具包装和仓库根解析。证据为本会话命令输出。
- 未执行的检查：旧版/新版对照试验（相同本地原创页面、模型、起始代码、参考图、浏览器和预算，独立会话）按任务分工由 Agent A 执行，Agent B 未运行。未启动 dsh preset、浏览器或实际站点复刻。
- 遗留风险或待决策点：单页流程为 skill 指引，未修改 CLI、Oracle 状态或退出码语义；实际触发效果与对照结果由 Agent A 的试点观察确认。

## 架构复核与对照结果

skill 变更通过复核。独立复跑 14 项 bundle 测试全部通过。对照使用同一个模板原创首页，固定标题、间距和 API 反馈三处起始差异，保留 `/about/` 作回归检查。每次创建新的 dsh 会话并恢复同一工作区快照。两组使用 `deepseek-official/deepseek-flash`、相同指令、工具、浏览器、验收档案和参考图。运行顺序为旧版、新版、新版、旧版。每次最多 180 秒，初测后最多 4 次修复复验。耗时从 dsh 进程启动到退出，修复轮数按初测后的 Oracle 调用计。

| 组别         | 通过 | 修复复验 | 耗时                | 平均耗时  |
| ------------ | ---- | -------- | ------------------- | --------- |
| 现有 skill   | 2/2  | 1、2     | 72.75 秒、62.03 秒  | 67.39 秒  |
| 新增单页流程 | 2/2  | 3、2     | 89.93 秒、133.75 秒 | 111.84 秒 |

四次原生 Oracle 验收及独立复核均为 `ready_for_review`。首页和 About 页在两个视口全部通过，最大精确像素残差均为 0。参考图和验收档案的校验值一致。本页上没有观察到通过率或最终像素质量提升，新版平均多 1 次修复复验和 44.45 秒。结果限于同一页面、同一模型和每组两次运行。原始指标与证据在本地 `temp/page-workflow-ab/results.json`、各组 `agent.jsonl` 和 `audit.log`。
