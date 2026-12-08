# 任务索引

状态以每个任务单的「执行回执」为准；本表只做导航。状态变化时先改任务单，再更新这里。当前活跃：无；TASK-001~019 均有执行回执（TASK-015~018 的实验先于回执执行，回执由后续会话审计 `temp/replica-*` 持久化证据后补写并标注）。

| 任务                    | 状态                          | 主题                        | 下一道门                      |
| ----------------------- | ----------------------------- | --------------------------- | ----------------------------- |
| [TASK-001](TASK-001.md) | Completed                     | 防止验收循环复用旧阶段结果  | —                             |
| [TASK-002](TASK-002.md) | Completed                     | dsh 原生工具绑定            | —                             |
| [TASK-003](TASK-003.md) | Completed                     | 单页复刻执行流程            | —                             |
| [TASK-004](TASK-004.md) | Completed                     | 合并证据明确的单页差异      | —                             |
| [TASK-005](TASK-005.md) | Completed，已被 TASK-007 取代 | 路由清单与覆盖门禁          | 不再作为当前契约；看 TASK-007 |
| [TASK-006](TASK-006.md) | Completed                     | 跨页组件清单与实际引用      | 后续 AST 化见 TASK-012        |
| [TASK-007](TASK-007.md) | Completed                     | 路由身份、来源与置信度      | 后续视口证据见 TASK-009       |
| [TASK-008](TASK-008.md) | Completed                     | 修复 API TypeScript build   | —                             |
| [TASK-009](TASK-009.md) | Completed                     | 路由发现与目标证据可信度    | 清单 version 3；双视口        |
| [TASK-010](TASK-010.md) | Completed                     | 独立样式采集拒绝错误页      | —                             |
| [TASK-011](TASK-011.md) | Completed                     | 区块语义 DOM 证据           | —                             |
| [TASK-012](TASK-012.md) | Completed                     | parse5 验证跨页组件复用     | —                             |
| [TASK-013](TASK-013.md) | Completed（规则追踪部分）     | 按需 CSS 规则追踪           | 全站层叠不在范围              |
| [TASK-014](TASK-014.md) | Completed（Builder 部分）     | C 组证据流程接入 dsh preset | 架构师复核真实 dsh smoke      |
| [TASK-015](TASK-015.md) | Completed（回执为审计补写）   | AST 与 CDP 跨站拆分对照     | —                             |
| [TASK-016](TASK-016.md) | Completed（回执为审计补写）   | 常规 AST 验收与现场 CDP     | —                             |
| [TASK-017](TASK-017.md) | Completed（回执为审计补写）   | 湿地站取证止损与交互验收    | —                             |
| [TASK-018](TASK-018.md) | Completed（回执为审计补写）   | 新旧验收 skill 串行对照     | —                             |
| [TASK-019](TASK-019.md) | Completed                     | Oracle 可展开控件收起验收   | —                             |

| [TASK-020](TASK-020.md) | Completed                   | Vue SPA 内链卫生门禁与收工复核 | —                     |

## 约定

- **Completed** 表示 Builder 已提交回执，不等于架构师独立复核通过；复核结果写在任务单末尾。
- **未回执** 的任务不应被当作已完成的契约；相关文档要么标注待定，要么以当前代码为准并明确风险。
- 任务单里的接口、状态、退出码或产物契约变化，先更新 [ARCHITECTURE.md](../../ARCHITECTURE.md) 和对应任务单，再实现。
- 被取代的任务保留原文，不删历史；在索引和任务顶部注明取代关系。
- 任务运行产物按 [产物治理](../artifacts.md) 分类和清理；真实站 replay 见 [replay](../replay.md)；不要把 `temp/` 提交进 git。
