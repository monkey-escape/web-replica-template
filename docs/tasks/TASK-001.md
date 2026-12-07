# TASK-001 · 防止验收循环复用旧阶段结果

## 目标

常规验收中，测量或视觉子进程在写出本轮结果前失败时，`clone-loop` 应返回 `incomplete`。上轮通过的 `measure.json` 或 `visual.json` 不得参与本轮裁定。

现有复现是在隔离临时目录预置两份 `complete: true` 的通过报告，然后让两个阶段进程退出 `1` 且不写文件。当前循环仍返回 `ready_for_review` 和退出码 `0`。

## 工作目录与改动范围

- 在 `web-replica-template` 根目录执行。
- 允许修改 `scripts/clone-loop.mjs`。如需共用报告写入逻辑，可修改 `packages/parity/src/report.js`。回归测试放在 `packages/parity/src/clone-loop.test.js`，回执写入本任务单。
- 保持 dsh bundle、指标算法、公开 CLI 参数、站点配置和参考图不变。复现和验证只使用本地临时目录或合成阶段产物。

## 接口与行为约束

- 继续向调用方提供 `temp/clone-loop/<site-id>/report.json` 及现有状态和退出码。阶段结果可以使用本轮独立路径。
- 阶段无本轮有效结果、异常退出或被终止时，报告应标明未完成的阶段和原因。本轮生成的有效失败结果继续参与正常裁定。测量和视觉 CLI 在已完成且有差异时有自己的非零退出码。
- 继续支持使用前一轮汇总报告跟踪重复失败和回归。前一轮汇总只作为历史，不能证明本轮阶段通过。
- 保留门禁导致跳过视觉的现有行为，以及主动 `--conclude` 的公开语义。

## 验收

1. 用自动化回归覆盖两种情况。测量进程失败且未写报告时，预置的旧测量报告不能使本轮通过。测量成功、视觉进程失败且未写报告时，预置的旧视觉报告同样不能使本轮通过。两种情况下均验证退出码 `1`、`incomplete` 和阶段信息。
2. 验证本轮有效的失败结果仍产生正常差异裁定，并保留原有阶段跳过行为。
3. 运行 `node --test packages/parity/src/clone-loop.test.js` 和 `pnpm test`，记录真实结果。

## 升级条件

发现必须改变公开状态或退出码、增加并发调度机制，或修改 dsh 工具契约时，交回 Agent A。连续四轮遇到同一失败时，附复现命令与尝试记录后停止。

## 执行回执

- 任务：TASK-001 / 防止验收循环复用旧阶段结果
- 状态：Completed
- 变更文件：
  - `scripts/clone-loop.mjs`：每轮把 measure / visual 结果写入 `temp/clone-loop/<site-id>/runs/<run-id>/`，只接受本轮写出且 `complete: true` 的阶段结果。子进程无法启动、被信号终止、未写文件、写出坏 JSON 或写 `complete: false` 时，报告标为 `incomplete`，并写入 `incomplete` / `phaseFailures` 和对应 `stage`。本轮有效的失败结果仍走原有差异裁定；门禁跳过视觉和主动 `--conclude` 的现有行为未变。
  - `packages/parity/src/clone-loop.test.js`（新增）：在隔离临时 checkout 中预置旧的通过阶段报告和上一轮汇总报告，让阶段退出 `1` 且不写文件；另覆盖 `complete: false`、本轮有效失败结果和视觉跳过。
  - `docs/tasks/TASK-001.md`：本回执。
- 验证：
  - `node --test packages/parity/src/clone-loop.test.js`：退出 `0`，5/5 通过。日志：`temp/task-001/clone-loop-test.log`。
  - `pnpm test`：退出 `0`；85 个 parity / harness 测试、5 个 API 测试和 8 个脚本自检全部通过。日志：`temp/task-001/pnpm-test.log`。本机默认 corepack shim 解析到 pnpm `11.28.5`，与仓库 `packageManager: 10.33.4` 冲突；本次用临时 PATH shim 固定 corepack 缓存中的 `10.33.4` 执行，未改仓库配置。
  - 修复前复现：用 `git show HEAD:scripts/clone-loop.mjs` 在同一隔离夹具上运行，两个阶段都退出 `1` 且不写文件时报告 `ready_for_review`、退出 `0`；修复后同一夹具返回 `incomplete`、退出 `1`，阶段分别为 `measure` / `visual`。
- 未执行的检查：未跑 `pnpm build`、浏览器和目标站联调（任务单未要求，本轮只做本地合成验证）。额外尝试的 `pnpm check` 仍报告全仓库 50 个文件的格式差异（包含未改动文件），未执行 `--fix`，避免超出授权范围。
- 遗留风险或待决策点：阶段产物从固定的 `measure.json` / `visual.json` 改为每轮 `runs/<run-id>/` 子目录；`report.json` 路径、状态、退出码和 previous memory 均未变。`docs/oracle.md` 仍写“分相文件”而未写 run 子目录，是否更新该文档由 Agent A 决定。

## 架构审查

定向修正。当前实现已拦截旧阶段报告，已有回归全部通过。合入前补上这两个失败路径：

1. 只有 `complete: true`、阶段正确且包含有效结果数组的本轮阶段报告可以进入裁定。缺少 `results` 的报告目前可以触发 `ready_for_review`。增加最小回归，断言结果不完整时退出 `1`，并写入阶段和原因。
2. 阶段未完成时保留上一轮的缺陷记忆。已复现视觉差异在中断时被误标为已解决，恢复测量又被误报为回归。增加「视觉失败 → 视觉中断 → 同一视觉失败」三轮测试，验证中断没有推进重复次数，也没有移动已知缺陷到已解决项。

### 复核结果（Agent B）

- 状态：Completed，两项定向修正均已闭合。
- 变更文件：
  - `scripts/clone-loop.mjs`：
    - `runAndReadPhase` 只接受 `complete: true`、阶段名一致、且带非空 `results` 数组（条目为对象）的本轮报告。缺失、空数组或条目非法时记为 `invalid` 阶段失败，写入 `phaseFailures` / `incomplete` / `stage`，最终退出码 `1`，不再进入 `ready_for_review`。
    - 新增 `preserveIncompleteMemory`：阶段未完成时冻结上一轮的 `resolved` / `open` / `regressions` / `repeatCount` / `nextIdentity`，仅把本轮已确认残差并入 `open`。中断不会移动已知缺陷到已解决项，也不会推进重复次数；下一轮完整结果仍按原 `applyLoopMemory` 累计。
  - `packages/parity/src/clone-loop.test.js`：新增两个回归（`complete: true` 但缺少 `results`；视觉失败 → 视觉中断 → 同一视觉失败三轮记忆）。原有 5 个回归未改。
  - `docs/tasks/TASK-001.md`：本复核记录。
- 验证：
  - `node --test packages/parity/src/clone-loop.test.js`：退出 `0`，7/7 通过（含新增 2 个）。日志：`temp/task-001/clone-loop-test-arch-review.log`。
  - `pnpm test`：退出 `0`；87 个 parity / harness 测试、5 个 API 测试和 8 个脚本自检全部通过。日志：`temp/task-001/pnpm-test-arch-review.log`。
  - 修复前复现：两个新增回归在同一隔离夹具上失败。缺 `results` 的报告返回 `ready_for_review`、退出 `0`；视觉中断轮 `repeatCount` 从 `1` 重置为 `0`，且按修复前逻辑上一轮 `open` 的 `hero` 残差会被移入 `resolved`，导致下一轮同一差异被标为回归。
- 边界：只改上述实现/测试文件与本回执；未改 TASK-002，未复刻，未访问目标站，未提交或推送。`report.json` 路径、公开状态/退出码、`--conclude`、门禁跳过视觉和 previous memory 作为历史的行为均未改。

## 架构复核结论

通过。独立复跑 `pnpm test`，87 个 parity / harness 测试、5 个 API 测试和 8 个脚本自检全部通过。`docs/oracle.md` 已补充每轮证据路径。未提交或合入。
