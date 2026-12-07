# TASK-002 · 将原生工具绑定到 dsh 会话工作区

## 目标与证据

让 dsh 从独立启动器启动，并在会话选择的复刻 checkout 中执行 `replica_*` 工具。2026-11-26 的 Web 烟测中，新会话选用了 `web-replica` preset，`web-replica-analyze` 成功加载，但 `replica_check_gates(site=example)` 返回 `Not inside a web-replica checkout`。会话的文件工具能定位 `scripts/clone-loop.mjs` 和 `AGENTS.md`，插件原生工具当前却从宿主的 `process.cwd()` 查找仓库。

## 范围与契约

- 在上游 `web-replica-template` checkout 执行。允许修改 `harness/dsh-web-replica/tools.js`、`tools-lib.js`、该 bundle 的测试与说明，以及本任务回执。
- 以本次调用所属的 dsh agent 会话工作目录为起点，复用现有 `findRepoRoot`。检查已安装版本的宿主接口，参考 dsh 自带 Bash 工具如何通过调用 owner 获取工作目录。若宿主版本提供 `exec.agent` 和 `workingDirectory.ensure`，优先复用该接口。
- 会话工作目录缺失、无法解析或不属于复刻 checkout 时，返回可诊断的错误。不能回退到宿主进程目录，避免在另一个 checkout 误跑脚本。
- 保持 5 个工具名、入参、脚本映射、取消信号和现有结果字段。同一 dsh 宿主可并行承载多个会话，不能用全局 `process.chdir()` 切换目录。
- 验证使用 `example` 或合成目录。改动和回执留在模板，启动器源码和试点仓库不在任务范围内。

## 验收

1. 自动化覆盖宿主目录与会话目录不同、会话位于有效 checkout 的子目录、会话工作目录缺失或无效。断言子进程执行目录来自该会话。
2. 运行 `node --test harness/dsh-web-replica/*.test.js` 和 `pnpm test`。
3. 从独立启动器启动 dsh，在新会话中选上游模板和 `web-replica` preset。加载 `web-replica-analyze`，通过 `replica_check_gates` 执行 `site=example`，核对退出 `0` 和空错误列表。真实宿主验证受阻时，回执单独说明原因。

## 升级条件

支持范围内的宿主版本缺少会话工作目录接口时，提交版本和最小证据给 Agent A，先决定兼容策略。连续四轮遇到同一失败时，按协作流程回执。

## 执行回执

- 任务：TASK-002 / 将原生工具绑定到 dsh 会话工作区
- 状态：Completed
- 变更文件：
  - `harness/dsh-web-replica/tools-lib.js`：新增 `resolveSessionRepoRoot(exec, ctx)`，按宿主接口用 `exec.agent` 和 `ctx.workingDirectory.ensure(agent, signal)` 取会话目录，再交给现有 `findRepoRoot`。agent 缺失、宿主无 `workingDirectory.ensure`、`ensure` 抛错、返回空/相对路径、目录不在复刻 checkout 时都返回带会话起点的诊断错误，不回退 `process.cwd()`。`runScript` / `scriptCommand` 从 `tools.js` 移入本文件，子进程 `cwd` 只来自解析后的 checkout；`spawnProcess` 可注入以便测试。`findRepoRoot` 的错误消息补充了起始目录。
  - `harness/dsh-web-replica/tools.js`：`inject` 增加 `workingDirectory`；`execute` 改为 `await resolveSessionRepoRoot(exec, ctx)` 后再运行脚本，并把 `exec.signal` 原样传给子进程。5 个工具名、入参、脚本映射、输出字段和取消信号未变；没有 `process.cwd()` / `process.chdir()`。
  - `harness/dsh-web-replica/tools-lib.test.js`：新增 8 个回归，覆盖宿主目录与会话目录不同、会话在 checkout 子目录、子进程实际 cwd 来自会话、缺 agent、宿主缺 `workingDirectory.ensure`、`ensure` 失败、空/相对目录、会话目录不在 checkout。
  - `harness/dsh-web-replica/bundle.test.js`：断言 `workingDirectory` 注入、`resolveSessionRepoRoot(exec, ctx)` 接线，并禁止工具层回退宿主目录。
  - `harness/dsh-web-replica/README.md`：说明工具从调用所属会话解析仓库根，以及不回退宿主目录的约束。
- 验证：
  - `node --test harness/dsh-web-replica/*.test.js`：退出 `0`，14/14 通过。日志：`temp/task-002/harness-test.log`。
  - `pnpm test`：退出 `0`；94 个 parity / harness 测试、5 个 API 测试和 8 个脚本自检全部通过。日志：`temp/task-002/pnpm-test.log`。
  - `node scripts/check-gates.mjs --site example`：退出 `0`，输出 `{"ok": true, "errors": []}`，作为宿主烟测的本地门禁基线。
  - 独立启动器真实宿主联调：用 `~/projects/deepseek-harness/apps/cli/lib/bin.js`（dsh `0.2.3-alpha.2`）从上游 checkout 启动，使用 `temp/task-002/dsh-home` 下的隔离 `DSH_HOME` 和从 `headless` 模板新建的 `task002` profile，未改动 `~/projects/deepseek-harness` 或 `~/.dsh` 里已有的 profile。新会话实际调用了 `replica_check_gates(site=example)`，返回 `exitCode: 0`、`stdout` 为 `{"ok": true, "errors": []}`、`stderr` 为空；session 为 `session-d9c8fd0d-bdb2-4724-af00-76a57be554cc`。证据：`temp/task-002/host-smoke-direct.jsonl`、`temp/task-002/host-smoke-direct.err`。为让 `link:` 安装的 bundle 解析 peer `@deepseek-ai/dsh-tools`，测试时临时在本机 bundle 下建了指向启动器包的 `node_modules` 软链，测试后已删除；未改 `package.json` 或 lockfile。凭据通过 `--patch temp/task-002/credentials.yml` 只读复用本机已保存的 DeepSeek 凭据，未复制或写入密钥。
  - 宿主 preset 边界：headless profile 不组合 `agent-presets` 服务，`preset-web-replica` 在配置中为 pending，headless 会话无法选择 `web-replica` preset；上述宿主联调用 overlay 直接挂载 preset 中的同一个 `dsh-web-replica/tools` 模块。真实 Web 会话选择 preset 的烟测未由 Builder 执行，按用户要求留给 Agent A 复核。另尝试用同一 session 从不同宿主目录 resume 以复现目录错位，headless 按设计拒绝跨目录 resume；目录错位与子目录场景已由单测覆盖。
- 未执行的检查：未跑真实 Web preset 选择烟测（见上）、未复刻站点、未访问目标站、未启动本地站点、未跑 `pnpm build` / `pnpm check`（任务单未要求，本轮只改 dsh bundle）。
- 遗留风险或待决策点：本机宿主为 `0.2.3-alpha.2`；另外核对了 bundle 标注的 `0.2.3-alpha.1` 修订 `d98f5d6`，其 Bash 工具同样使用 `exec.agent` 与 `workingDirectory.ensure`，支持范围内未发现接口缺口。真实 Web preset 路径（新 Web 会话选 preset、加载 skill 后调用工具）仍需 Agent A 复核；headless 会话不能替代该选择器路径。

## 架构复核证据

- 真实 dsh `0.2.3-alpha.2` 的临时 headless profile 安装了上游 bundle。宿主从 `deepseek-harness` 启动，会话工作区设为 `web-replica-template`。修复前原生工具报找不到 checkout，修复后同一测试返回 `ok: true`、`errors: []`、退出 `0`。本地事件记录为 `temp/dsh-builder/cli-workspace-before.events.jsonl` 和 `temp/dsh-builder/cli-workspace-after.events.jsonl`。
- 临时 profile 的配置树含 `web-replica` preset。为跳过 Web 选择器，headless 通过 overlay 加载同一份 skill 目录和原生工具，`web-replica-analyze` 与 `replica_check_gates(site=example)` 两个调用都成功。证据为 `temp/dsh-builder/cli-bundle-after.events.jsonl`。完整 Web preset 会话仍可作为后续补充验证。
- 独立复跑 `pnpm test`，94 个 parity / harness 测试、5 个 API 测试和 8 个脚本自检全部通过。
