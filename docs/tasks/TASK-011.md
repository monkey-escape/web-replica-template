# TASK-011 · 区块语义 DOM 证据

## 边界

TASK-010 独立验收通过后启动。本单复用现有 capture-sections、measure 和 sections.json。只做 Playwright 区块语义投影、对照及一个显式点击状态。非激活的老 profile 不新增要求。parse5、CSS 追踪和三组对照留给下一单。

## 契约

- 以 profile 的显式 opt-in 启用。对选中路由和必需视口，采用 sections.json 区块的目标、本地选择器，明确处理缺失、可见性和多重匹配。显式区块入口优先，遇到模糊或缺失则报告，不任意取首个。只检查已有 section 配置中的可见区块，尊重 absentViewports。
- 投影保留受支持的可见语义节点、顺序、标题级别、控件角色和名称、关键可访问状态。容许无语义的 div/span 包裹差异。有标签、role、语义降级或关键关联差异时能点名区块和节点。优先利用 Playwright 可获得的浏览器语义。用单一受支持的显式点击场景验证手机菜单/弹层，目标与本地可声明各自的选择器、作用视口与状态成功条件。目标采集保持公开只读，不提交表单或触发导航/写请求。状态前后证据可区分。
- 目标证据按 route、viewport、state 存档，纳入 TASK-010 先收集再发布的同一批次。测量对比只读已采集目标档案。缺少要求的证据时失败。Oracle 输出沿用 failure/section 与现有阶段，静态 DOM 差异是 composition，点击场景定位 interactive。旧结构数组及原视觉阈值保留。
- 使用本地原创多页 fixture，补自动化与 CLI 或 measureSite 端到端正反用例。包装层变化仍通过；按钮变 span、标题级别不一致、二义性、移动菜单未打开至少四项负例。报告实际结果并运行定向测试。不要安装新依赖，不改生产站点或下游，不提交。

## 架构复核补充

首版保留小型实现。优先直接对比 Playwright 自己的区块 ARIA 快照或最小投影，避免手写一个通用 YAML 解析器、序列对齐器和重复报告层。严格限定目标侧场景为纯客户端状态切换，动作期间阻止导航和写请求，也阻止未批准的 GET 网络调用。基线比较要校验目标证据的路由、视口、状态及来源。以正反用例为准，保持轮次与产物兼容。

独立 Chromium 另复现同一按钮输出 [disabled] [expanded] [pressed] 时，现投影只读第一个状态。补真实多状态按钮回归，三个状态及后续文字应保留。规则作用中的 nav/fetch 阻断、目标基线坐标校验与此同轮核对。

## 执行回执

- 任务：TASK-011 / 区块语义 DOM 证据
- 状态：Completed
- 变更文件：
  - `packages/parity/src/semantics.js`：新增显式 opt-in、ARIA 快照投影、唯一 locator 解析、目标/本地状态场景、语义差异定位、证据档案读写。
  - `packages/parity/src/measure.js`：在已有测量阶段读取目标语义档案并对比；静态差异进 `composition`，点击状态失败进 `interactive`，失败同时保留 route failure 与 section failure。
  - `scripts/capture-sections.mjs`：`--from-target` 在同一先收集后发布批次内写 `fixtures/sites/<site-id>/semantics/<route>.<viewport>.<state>.json`；缺失、二义和状态失败可诊断；语义失败同样阻止整轮发布。
  - `packages/parity/src/index.js`、`packages/parity/package.json`：导出 `@replica/parity/semantics`。
  - `packages/parity/src/semantics.test.js`、`packages/parity/src/semantics-e2e.test.js`：解析、投影、opt-in、状态校验、唯一 locator、证据缺失，以及本地原创多页站七条路由的正反端到端回归。
  - `docs/oracle.md`：补 profile opt-in、`semanticState`、证据落点、只读目标和阶段语义。未改 CSS 或 TASK-012。
- 端到端 fixture：两个本地原创 HTTP origin，七条路由 `positive`、`wrapper`、`button`、`heading`、`ambiguous`、`menu`、`evidence`，桌面 1440、手机 390。目标 origin 只用于 `capture-sections --from-target` 采证；采集后关闭目标 origin，`measure` 仍只读本地档案并通过正例。
- 实际结果：
  - `node scripts/capture-sections.mjs --site task011-semantic-pos --from-target`：exit 0。`node scripts/capture-sections.mjs --site task011-semantic-neg --from-target --route button,heading,ambiguous,menu`：exit 0。证据 `temp/task-011/capture-pos.log`、`capture-neg.log`。
  - 状态证据可区分：`menu.mobile.default` 的 `sectionsHash=eec3af35…` 不含 `navigation`；`menu.mobile.menu-open` 的 `sectionsHash=32627454…`，`beforeState=default`、`state=menu-open`，header 快照含 `navigation "Primary"`。样件在 `temp/task-011/evidence/`。
  - 采集负例：对本地负例 origin 执行 `capture-sections --from-target --route menu`，手机菜单不打开时 exit 1，报告 `menu@mobile not-visible`，全部旧 styles / semantics / sections.json 的 SHA-256 不变（`temp/task-011/neg-before.sha` 与 `neg-after.sha` 相同）。
  - `node tests/parity/measure.mjs --site task011-semantic-pos`：exit 0，4/4 route@viewport 通过；包装层 `wrapper` 的正例通过。
  - `node tests/parity/measure.mjs --site task011-semantic-neg`：exit 1，9 个 route@viewport 失败：`button`→`semantic-role`、`heading`→`semantic-level`、`ambiguous`→`semantic-ambiguous`、`menu@mobile`→`interaction`、`evidence`→`semantic-evidence-missing`。证据 `temp/task-011/measure-pos.json`、`measure-neg.json`、`summary.json`。
  - 用 `buildOracleReport` 单独复跑：`button`/`heading`/`ambiguous` 的 `next.stage=composition` 并点名 section；`menu@mobile` 的 `next.stage=interactive`。
  - 定向测试：`node --test packages/parity/src/semantics.test.js packages/parity/src/semantics-e2e.test.js` 16/16 通过；`node --test packages/parity/src/capture-sections-cli.test.js` 1/1 通过；`clone-loop --self-test` 通过。
  - `pnpm test`：exit 0；parity 188/188、API 5/5、9 个 CLI self-test 全部通过（`temp/task-011/pnpm-test-final4.log`）。
  - `git diff --check`：exit 0。
  - `pnpm check`：exit 1，仍是仓库既有的 55 个文件格式问题；本单新增的 `semantics*.js` 和 `measure.js` 已用 `vp check --no-lint --fix` 格式化，未对无关文件做全仓重排。
- 遗留风险或待决策点：
  - 语义投影以 Playwright `ariaSnapshot` 为准；`aria-controls`、显式表格 `headers` 等未在 ARIA 名称/角色中体现的关联属性不单独建模。
  - 每条路由只支持一个显式点击状态；`semanticState` 只接受 `click`。
  - 目标档案包含 `nodes` 和 `snapshot`；Playwright 升级改变快照格式时需要重新采集目标语义证据。
  - 临时 profile、站内 fixture 和本地服务器已删除；证据日志与样件保留在 `temp/task-011/`，未提交、未推送。

## 独立验收结论

区块语义独立复跑。原创站的无语义包装层通过。按钮降级、同文案标题层级变化、重复区块锚点及手机菜单失败均出现对应的可定位报告。证据见 temp/task-011-review/summary.json。
