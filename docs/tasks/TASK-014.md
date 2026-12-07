# TASK-014 · 将 C 组证据流程接入 dsh preset

## 边界

在上游模板修复 dsh-tools 锁文件后实施。复用已有区块语义、parse5 组件门禁、trace-css CLI 与 Oracle，不改结构判断、视觉阈值或 dsh 启动器。原创站的多轮对照由 Agent A 执行。

## 验收

- 现有 web-replica persona 按残差阶段选择证据。结构、控件和状态走区块语义，跨页复用走 parse5 include 引用链及开发/构建输出，盒模型和计算样式仍无法解释时才定向 trace-css。避免为每个区块或全站抓 CDP。
- 更新现有 analyze、parity 和 maintain skill 内的最短操作与停止条件。标明 profile 的 semanticDom opt-in 和各自证据产物，默认 check-gates 验证真实引用，单次 trace 只读且匹配声明仅是候选。保留旧档案兼容、原修复循环和先分析后实现。
- 在 bundle 内注册一个 replica_trace_css 薄封装，复用会话目录定位、spawn、取消与结果格式。参数仅接受已支持的 route、viewport、section、property、side、probe、pseudo、state。不提供 target override 或任意 CLI flags。使用最小输入校验防止把参数当 flag。
- 更新 bundle README 和相关测试，验证原有工具、skill 路径、精确 argv、origin 与只读候选约定。运行定向 tests 和 git diff --check。构建与真实 dsh smoke 由架构师复核。不要提交。

## 执行回执

- 任务：TASK-014 / 将 C 组证据流程接入 dsh preset
- 状态：Completed（Builder 实现部分；构建与真实 dsh smoke 留给架构师复核）
- 起始状态：锁文件由 Agent A 处理；本单未改 `pnpm-lock.yaml`、结构判断、视觉阈值、dsh 启动器或原始站对照数据。工作区已有 TASK-001～013 的未提交改动，本单只做增量，未回退、未提交。
- 变更文件：
  - `harness/dsh-web-replica/cordis.patch.yml`：persona 增加按残差阶段选证据的段落。结构、控件和状态用 profile 显式 opt-in 的 `semanticDom`；跨页复用用 parse5 `components.shared[].references[].chain` 加开发/构建输出；只有盒模型和计算样式仍解释不了时，才对单个区块或探针、单个属性调用一次只读 `replica_trace_css`。明确 CDP 匹配只是候选（`selection.winner` 为 null），不逐区块或全站抓 CDP；原阶段顺序、修复循环、`report.next`、基线保护和先分析后实现保持。
  - `harness/dsh-web-replica/skills/web-replica-analyze/SKILL.md`：补 `semanticDom` opt-in、语义证据落点 `fixtures/sites/<site-id>/semantics/<route>.<viewport>[.<state>].json`、parse5 引用链和开发/构建证据，以及单次 trace 的最短操作和停止条件；旧 profile 不启用语义时继续兼容，默认 `check-gates` 仍验证真实引用。
  - `harness/dsh-web-replica/skills/web-replica-parity/SKILL.md`：补按阶段选证据和停止条件。先过语义、结构和复用，再解释盒模型/计算样式；只对已点名的 section/probe 和 property 做一次只读 `replica_trace_css`，不提供 target override，不扫全站 CDP；原 Oracle 循环和单页合并规则不变。
  - `harness/dsh-web-replica/skills/web-replica-maintain/SKILL.md`：补复用/语义/样式三类证据及停止条件，明确 trace 只读、匹配仅候选；修正经验笔记路径到 `implemented/`。
  - `harness/dsh-web-replica/tools-lib.js`：新增 `traceCssArgs()`。参数为 `site`、`route`、`viewport`、`section`、`property`、`side`、`state`、`probe`、`pseudo`；精确生成 `--site … --side target|clone` 等 argv，可选参数按 state/probe/pseudo 顺序附加。拒绝空值、首尾空白和会被 CLI 当成 flag 的值；`property` 允许已支持的 `--card-color` 形式和 vendor 前缀，但拒绝 `--target`、`--help` 等会被解析成新 flag 的名称，并继续拒绝 `--accept` 等循环危险 flag。不读取、不转发 `target`。`SCRIPT.traceCss` 指向现有 `scripts/trace-css.mjs`。
  - `harness/dsh-web-replica/tools.js`：注册 `replica_trace_css`，复用 `resolveSessionRepoRoot()`、`runScript()`、`exec.signal` 取消和同一 `OUTPUT` 结果格式。工具参数只暴露上述字段，不暴露 `target` 或任意 CLI flags；描述写明只读、候选和禁止全站/逐区块 trace。
  - `harness/dsh-web-replica/README.md`：登记 `replica_trace_css` 的只读、单区块/探针、单属性、无 target override、候选语义，并补按阶段选证据说明。
  - `harness/dsh-web-replica/bundle.test.js`、`harness/dsh-web-replica/tools-lib.test.js`：覆盖原有 5 个工具仍存在、skill 文件路径与 `semanticDom`/trace 约定、关键片段、精确 argv、可选参数顺序、`--target` 不可注入、`side` 枚举、flag 注入拒绝、自定义属性放行、spawn 实际 argv 和 `exec.signal` 透传。
- 实际结果：
  - `node --test harness/dsh-web-replica/tools-lib.test.js harness/dsh-web-replica/bundle.test.js`：16/16 通过。
  - `node --test packages/parity/src/css-trace.test.js packages/parity/src/css-trace-cli.test.js`：6/6 通过，约 8.3s，复用 TASK-013 CLI 的容器、layer、var()、伪元素、探针和状态用例。
  - `node scripts/trace-css.mjs --self-test`：exit 0。
  - `pnpm test`：exit 0；parity/bundle 197/197、API 5/5、10 个脚本 self-test 全部通过。日志：`temp/task-014/pnpm-test-task014.log`。
  - `node_modules/.bin/vp fmt --check` 检查本单 4 个 JS 文件：通过。
  - `git diff --check`：exit 0。
- 边界与未执行：
  - 按任务单未跑构建和真实 dsh smoke，由架构师复核。
  - `replica_trace_css` 仍是薄封装，不新增 CDP 逻辑、不改 `packages/parity` 或 `scripts/trace-css.mjs`；一次调用仍只追一个节点和一个属性。
  - 未提交、未推送；临时测试日志留在 `temp/task-014/`。

## 架构复核

- 保留 bundle 的 dsh-tools peer 兼容范围。pnpm 锁定 0.2.3-alpha.2 及依赖解析，Parse5 的已有条目保留。全新目录的 pnpm install --frozen-lockfile、pnpm test、pnpm build 均已通过。证据在 temp/task-014。
- 隔离的 Web profile 成功组合 web-replica preset。真实 headless 会话加载 web-replica-parity 并调用原生 replica_trace_css，返回 Chromium 计算颜色及候选信息。源项目和用户现用 profile 无需重配。
- 复核将 persona、skills 和测试中的链字段对齐为 components.shared[].references[].chain，并保留 persona 的长度限制。CLI 按状态、属性和侧别取证，语义仍由现有 profile 显式启用。

## 多轮对照方法

使用四路由原创站，含嵌套档案、移动展开交互、标题层级、共用 partial、普通颜色和窄容器伪元素。固定 deepseek-official/deepseek-flash、Chromium、起始文件哈希和八张桌面/手机 PNG。每组 150 秒、最多三次共同验收，三轮使用 A/B/C、B/C/A、C/A/B 的顺序。每次创建干净工作目录。共用验收器独立核对六项行为和整页视觉。

A 读取原有诊断，B 增加区块语义，C 增加 parse5 真实引用证据与按需 CDP，并读取 preset 的对应阶段指引。用于公平对照的是受控的 CLI 修复题，平台级 preset 与原生工具由上面的真实联调单独验证。样本之外的泛化需要更多独立站点。

## 多轮对照结果

Chromium 159.0.8154.6。九次运行均通过了起始源码和参考 PNG 哈希检查，结束后参考图哈希仍一致。下表时间为 CLI 墙钟耗时。

| 组                     | 初始发现 | 六项与像素全过 | 第 1 / 2 / 3 轮耗时      | 成功用时中位数 | 验收调用中位数 |
| ---------------------- | -------: | -------------: | ------------------------ | -------------: | -------------: |
| A 原有诊断             |      2/6 |            2/3 | 超时 / 87.05 / 104.38 秒 |       95.72 秒 |              1 |
| B 加区块语义           |      5/6 |            2/3 | 超时 / 111.02 / 66.18 秒 |       88.60 秒 |              1 |
| C 加 parse5 和按需 CDP |      6/6 |            3/3 | 78.26 / 65.23 / 69.24 秒 |       69.24 秒 |              1 |

第一轮 A 和 B 均在 150 秒预算内修复 5/6 项，唯一残留是外观相同的伪组件复用。全部九次的最终截图均通过。C 在三轮全部完成，成功用时中位数更低。第三轮 B 更快，验收调用中位数各组相同。本样例支持用 C 提高完成率，尚无修复轮数下降的证据，也无法单独归因到 AST 或 CDP。

证据在 temp/replica-stability/results/summary.json 与 comparison.json。逐轮事件、验收分项、源码和证据留在同目录。执行和汇总脚本分别在 temp/replica-stability/run.mjs 与 summarize.mjs。
