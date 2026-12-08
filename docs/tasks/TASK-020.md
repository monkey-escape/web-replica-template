# TASK-020 · Vue SPA 内链卫生门禁与收工复核

## 目标

下游 Vue SPA 复刻常把目标站 `<a href="/path.html">` 原样塞进 SFC，再用 `document` 点击劫持走 `router.push`。像素能过，但不是可维护的 Vue 路由。把这条失败写进 `maintainability`，并给出标准修法（`SiteLink` / `RouterLink`），使 `ready_for_review` 前必须改完。

## 工作目录与范围

在模板仓库根读 `AGENTS.md`、`ARCHITECTURE.md`、本任务单。改动限：

- `packages/parity/src/maintain.js` 与对应测试
- `docs/playbook.md`、`docs/oracle.md`（可维护性 / SPA 约定）
- 可选：`scripts/check-spa-hygiene.mjs`（收工复核 CLI，内部调用同一套 maintain 规则）
- 可选样例：`docs/snippets/SiteLink.vue`（不给模板 example 强加 `vue-router` 依赖）
- 陷阱/教训可复用条目（不含站点业务数据）

下游站点源码、fixtures、参考图不进本任务。禁止提交，除非用户另行要求。

## 契约

1. **触发条件**：`apps/web/package.json` 声明 `vue-router`，或源码出现 `from 'vue-router'` / `from "vue-router"` 时，启用 SPA 卫生检查；纯多页 HTML 模板不受影响。
2. **`spa-raw-internal-anchor`（硬失败）**：`.vue` 模板中出现站内文档型 `<a href="/...">`（path 以 `/` 开头、非 `//`、非 `/media/`、非附件扩展名、非 `mailto:`/`tel:`/`sms:`）。例外：同标签带 `data-out-of-scope`；`href` 仅为 `#...` 页内锚点；外链协议。
3. **`spa-click-hijack-primary`（硬失败）**：源码导出或安装 `installLinkRouter`，或以 `document.addEventListener('click'…)` + `closest('a[href]')` + `router.push` 作为站内主导航。brief 要求改为 `RouterLink`/`SiteLink` 后删除劫持。
4. **阶段位置**：规则并入现有 `maintainability`（`STAGE_ORDER` 第 2 段），挡住后续 composition/visual，也挡住 `ready_for_review`。`clone-loop` 每轮已跑 maintain，即「早拦 + 收工前同规则再确认」；可选独立 CLI 方便 agent 收工扫描。
5. **修法**：文档写明站内链用 `SiteLink`（或等价 `RouterLink`，`to` 为干净路径），外链/下载/范围外保持普通 `<a>` 或无 href 失效化。不要靠全局 click 劫持当主路径。
6. **兼容**：不改变现有 hotlink / 行数 / token 失败 kind；新 kind 进入 `MAINTAIN_KINDS` 调度。

## 验收

1. `packages/parity/src/maintain.test.js` 覆盖：无 vue-router 不触发；有 vue-router 时 raw 内链失败；`data-out-of-scope` / `/media` / 附件 / 外链通过；`installLinkRouter` 失败。
2. `node --test packages/parity/src/maintain.test.js` 与既有 maintain/oracle 相关测试通过；`git diff --check` 通过。
3. 文档可检索到 SPA 内链约定与失败 kind 名。

## 执行回执

- 状态：Completed（实现与 chimoph 验证在下游仓完成；待合入公开模板）
- 变更文件：`packages/parity/src/maintain.js`、`maintain.test.js`、`schedule.js`；`scripts/check-spa-hygiene.mjs`；`docs/snippets/SiteLink.vue`；`docs/playbook.md`、`docs/oracle.md`、`docs/tasks/INDEX.md`、`ARCHITECTURE.md`；经验 `trap-0026` 与对应 lesson
- 验证：`node --test packages/parity/src/maintain.test.js` 14 pass；`node scripts/check-spa-hygiene.mjs` ok（chimoph 全量 SiteLink 后）
- 遗留：向 `web-replica-template` 开 PR 合入门禁与文档；chimoph 像素回归建议再跑一轮 `clone-loop`（未在本回执强制）
