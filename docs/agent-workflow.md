# 上游模板的双 Agent 协作流程

本流程用于开发 `web-replica-template` 的工程骨架、验收工具和 dsh 集成。实际站点复刻由 dsh 在下游仓库加载 `web-replica` preset，执行 [复刻手册](playbook.md)。两条流程各自使用自己的完成条件。

## 角色与职责

| 角色                          | 职责                                                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent A · 架构师与 Spec Owner | 和用户明确目标与取舍，维护 [架构与契约](../ARCHITECTURE.md)，定义工具接口、工作区、状态、错误及产物边界，写任务单，审查实现与验证结果。需要改契约时先更新任务单。 |
| Agent B · Builder             | 使用 dsh + `deepseek-v4-flash`，在上游模板 checkout 的编码会话中按当前任务单实现、定位常规错误、执行验证并回执。任务涉及 preset 联调时，按任务单启动对应 preset。 |

两方都遵守根 [AGENTS.md](../AGENTS.md)。本机 `~/projects/deepseek-hearness` 用作 dsh 启动器。上游任务的改动落在 `web-replica-template`，宿主启动故障在回执中记录版本、命令和错误。Agent B 只在任务授权范围内改变工具接口、核心状态、报告或退出码语义。发现契约冲突或必须跨出任务边界时，交回 Agent A 决策。

同一个报错或断言失败连续 **4 轮** 未解决时，Agent B 停止修改，回执附上最小复现、已尝试方案和最后一轮结果。站点复刻由 `clone-loop` 的 `stuck` 另行判定。工具描述和回执优先给出状态、下一步与证据位置，日志留在本地。

## 从任务单到审查

1. **定契约**。Agent A 与用户确认目标、范围、可观察结果和兼容性，涉及模块边界或接口时更新 `ARCHITECTURE.md`。
2. **派发**。Agent A 在 `docs/tasks/TASK-NNN.md` 写明目标、工作目录、允许修改的路径、接口约束、验收命令和升级条件。交给 dsh 的输入只需指出上游 checkout 和当前任务单；Agent B 先读根规则、架构与任务单，必要时再读取关联文档。
3. **实现与验证**。Agent B 在该 checkout 内完成任务，运行任务单指定的检查，按实际结果填写回执。验证命令常用 `pnpm test`、`pnpm check` 或 `pnpm build`。有浏览器或宿主依赖的任务明确写出样例、启动方式和应观察的结果，并单独记录未运行项及原因。
4. **审查**。Agent A 对照任务单读 diff 和回执，复核契约、失败路径与验收证据，并记录「通过」「定向修正」或「调整契约」。Builder 的 `Completed` 表示提交审查。合入由用户决策。

仓库保留任务定义和便于审查的回执摘要。完整日志、截图和临时报告放在 `temp/`，公开模板的回执只保留通用证据。

## 通过命令行派发

从上游 checkout 根目录运行。以下命令里的 `dsh` 使用本机启动器或安装后的同名命令。

```bash
dsh plugin --profile web list
dsh plugin --profile web add "$PWD/harness/dsh-web-replica"
dsh --profile web --dump-config
dsh headless --permission-mode workspace-write --json \
  '按 AGENTS.md、ARCHITECTURE.md 和 docs/tasks/TASK-001.md 执行 TASK-001，并填写回执。'
```

`headless` 在当前目录创建一次性编码会话，`--json` 输出逐行事件，便于跟踪执行和最终结果。使用 `deepseek-official` 走 API Key 鉴权时，默认由启动环境提供 `DEEPSEEK_API_KEY`。本机也可以通过一次性 `--patch` 复用 dsh 已保存的 API Key。将下面的配置放在本地 `temp/headless-credentials.yml`，再用 `dsh headless --patch "$PWD/temp/headless-credentials.yml"` 加上任务参数。这个文件只启用 dsh 的本地凭据服务。

```yaml
- id: credentials
  disabled: false
```

先用只读短任务验证模型授权。Web 的账号登录和模型请求凭据分别配置。联调 `web-replica` preset 时使用实际加载该 preset 的会话。

## 任务单格式

每份任务单包含「目标」「工作目录与改动范围」「接口与行为约束」「验收」「升级条件」和「执行回执」。关联前置任务时写明其编号。

```markdown
## 执行回执

- 任务：TASK-NNN / 任务名称
- 状态：Completed / Blocked / Needs Architecture Decision
- 变更文件：逐项注明路径和目的
- 验证：逐项记录命令、结果和证据路径
- 未执行的检查：注明原因
- 遗留风险或待决策点：无则写无
```
