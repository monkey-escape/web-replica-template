# TASK-017 · 湿地站取证止损与交互验收

复盘 TASK-016 的 Reed Atlas 湿地站受控按需组。把取证退出条件和样式到交互的交接补进现有 `web-replica-parity`。使用同一个 dsh 模型、原稿、参考图、提示和 300 秒预算复跑该组。本次只运行湿地站，旧批次有四个交错启动的会话。

## 五次现场取证

| 次数 | 探针 | 新证据 | 秒 |
| --- | --- | --- | ---: |
| 1 | 图书馆手机端，目标 `::before content` | 常规档案只有语义文本差异。Trace 给出 `"Specimen: "`、`--narrow-prefix` 与宽度上限 249px 的容器规则，据此可定位修改。 | 4.678 |
| 2 | 同一探针，本地 `::before content` | 证实同一容器条件下本地生效值为 `"Note: "`。定位到了硬编码，也与可读本地源码相互印证。旧实验提示要求两侧都采。 | 0.395 |
| 3 | 首页桌面端，本地徽标 `color` | 确认改成 400px 后容器规则没有进入候选，颜色回落到继承的 `--ink`。盒宽、计算颜色和本地源码也能解释这次回落。 | 0.393 |
| 4 | 同一探针，目标 `color` | 直接给出目标计算值 `rgb(14, 96, 76)`、解析后的 `--ink`、`edition` 层和 260px 容器条件。已可恢复 260px 并修正本地变量，再交给 Oracle 验证。 | 4.685 |
| 5 | 同一探针，目标 `--ink` | 补出徽标自身和祖先的变量声明位置，计算值与第 4 次一致。实际修改采用第 4 次已支持的容器条件和变量值，可将这次调用推迟到修复验证仍有未解残差时。 | 4.674 |

## 交互超时

颜色修正前的最后一份完整会话内 Oracle 仍把首页颜色列为 `next`，同时记录手机潮汐状态失败。颜色修正后，dsh 发起第五轮 Oracle，事件流在预算耗尽时关闭。独立终检确认颜色和伪元素均通过，`next` 推进至 `lagoon@mobile` 的 `tide-open`，点击 `#tide-toggle` 后 `#tide` 仍不可见。此时 `tide.js` 与原稿一致，点击处理固定写入 `note.hidden = true`，随后把 `aria-expanded` 设为 false。AST 对照切换了 `hidden`，并按切换后的值同步 `aria-expanded`。

五次 trace 的脚本墙钟共 14.825 秒。日志也有重复读取样式、探查脚本和服务状态的操作。脚本时间只覆盖其中一部分，单次实验无法估计各项对总耗时的独立影响。

## 复跑结果

| 指标 | TASK-016 受控按需组 | 更新 skill 后 |
| --- | --- | --- |
| dsh 会话墙钟，含现场 trace | 300.12 秒，触发超时 | 181.38 秒，退出 0 |
| 现场 trace | 5 次，14.825 秒 | 2 次，5.210 秒 |
| 会话内返回结果的 Oracle | 4 轮，第 5 轮发起后超时 | 4 轮，`ready_for_review` |
| 独立终检 | 样式、构建通过，潮汐展开失败 | 全部通过，Oracle 无 `next` |

dsh 加载了更新后的 skill。起始文件哈希和全部 8 张参考图的 SHA-256 与旧组一致。两次 trace 都对应图书馆手机端伪元素，首页颜色直接按档案和本地规则修复。dsh 也用伪元素 trace 附带的样式表哈希校验了颜色修复候选，旧批次有多个会话并发。本次结果因此只能说明完整流程在这一轮跑通。现场 trace 的实际脚本耗时少了 9.615 秒。

Oracle 推进至交互后，dsh 切换了 `hidden`，原有的 `aria-expanded` 同步逻辑随之生效。最终 Oracle、独立浏览器验收和 Vite 产物全部通过。16 项组合包测试与 `git diff --check` 通过。旧证据保存在 `temp/replica-live/controlled/reed-atlas/live-cdp/`，本轮证据保存在 `temp/replica-live/tide-rerun/reed-atlas/live-cdp/`。

## 执行回执

- 状态：Completed（复跑为先前 dsh 会话；本回执由后续会话审计持久化证据后补写，未重跑）。
- 审计：`temp/replica-live/tide-rerun/reed-atlas/live-cdp/`（本轮证据）与 `temp/replica-live/controlled/reed-atlas/live-cdp/`（旧证据）均存在；skill 交付物已在仓库：`harness/dsh-web-replica/skills/web-replica-parity/SKILL.md` 含取证退出条件（trace 前必须指名区块或探针与属性、命中即停、预算耗尽保留残差）与样式到交互的交接（Oracle 推进到交互后按语义状态验收）。
- 未复核项：181.38 秒墙钟、2 次 trace / 5.210 秒等复跑计时属原会话记录。
- 当前仓库验证：`pnpm test` 通过 256 项 Node + 5 项 API；`check-gates --site example` 通过；`git diff --check` 通过。回执随本次提交入库。
