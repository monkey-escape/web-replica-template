# TASK-012 · 用 HTML AST 验证跨页组件实际复用

在 TASK-011 通过独立验收后派发。本单沿用 Vite+ 多页入口、components.json、现有路径隔离和消费链约定。CSS 因果追踪另单。

## 契约

- 增加 parse5 作为工具链依赖。用真实注释节点识别既有 include 指令，并保留源位置。使用真实元素属性确认 data-component。脚本内容、普通注释、属性值中的伪指令及未激活的 template 均不能证明组件引用。保留 realpath、越界、循环、缺文件、analysis-only 和旧站兼容。
- 验证构建真实使用同一 partial。若模板当前缺展开，实现一个小型 Vite pre HTML transform，复用同一套指令识别和安全路径规则。保留原始文本与非指令节点，避免整页 AST 重序列化。Vite config 仅接入此插件。沿用 apps/web 根相对的 partial 路径约定。
- 增加原创站端到端证明。两条路由直接或间接引用同一 header partial，开发入口及 dist 的 HTML 真正包含同一组件。只改一份 partial 后复建，两个页面都更新。负例包含 script 中的假 include、注释中的假组件、外观相同的复制块、失效引用。检查 check-gates 的阶段报告及最终产物，未使用该能力的存量站仍可运行。
- 跑定位测试、真实构建、git diff --check。不要改 dsh launcher、不提交、不引入运行时依赖给站点浏览器。记录实际结果。

## 执行回执

- 任务：TASK-012 / 用 HTML AST 验证跨页组件实际复用
- 状态：Completed
- 起始状态：工作区包含 TASK-001～011 的未提交改动；本单增量实现，未回退、未提交。未改动 TASK-011 的 `semantics*`、`measure.js`、`capture-sections.mjs`、`fixtures/sites/task011-*` 和 `tests/parity/profiles/task011-*`。

### 实现

- `packages/parity/src/html.js`：新增 parse5 事实层。`parseHtmlFacts()` 用 `parseFragment({ sourceCodeLocationInfo: true })` 读取真实 `#comment` 和真实元素 `data-component`，保留行列和源区间；脚本文本、普通注释、属性值伪指令、未激活的 `<template>` 内容不进入事实。`readIncludeGraph()` 从既有入口跟随 include，保留 realpath、越界、缺失、目录、循环和 `analysisOnly` 语义。`expandHtmlIncludes()` 只替换真实 include 注释的源区间，其余文本原样保留，不重序列化整页。`htmlIncludes()` 是唯一的 Vite pre HTML transform，复用同一套指令识别和路径规则。
- `packages/parity/src/components.js`：删除 include 与 marker 的正则路径，改为调用 `readIncludeGraph()` 和 `hasComponentMarker()`；组件清单、消费者、结构档案、analysis-only 和旧站无清单兼容行为保持不变。
- `apps/web/vite.config.ts`：只接入 `htmlIncludes({ webRoot, root })`。`apps/web/partials/header.html` 与 `footer.html` 作为 shared partial；`apps/web/index.html`、`apps/web/about/index.html` 改为真实 include 注释。
- `fixtures/sites/example/components.json`：登记 `site-header`、`site-footer` 及 `home` / `about` 消费者。
- `packages/parity/src/html.test.js`：7 项 AST / 展开 / 安全路径 / Vite transform / 无指令 no-op 测试。`components.test.js` 新增 script 假 include、属性值假 include、普通注释、未激活 template、注释/脚本/template 假 marker、缺失 include 行列共 3 组负例；现 15 项。`clone-loop.test.js` 在临时 checkout 中链接 parse5。
- `packages/parity/package.json`、`pnpm-lock.yaml`：增加工具链依赖 `parse5@8.0.1`（连同 `entities@8.1.0`）和 `./html` 导出。parse5 不进入站点浏览器运行时。
- `scripts/check-gates.mjs`：自检允许 `example` 的组件门禁为 `ok` 或 `not-required`；旧站无清单的兼容仍由 `components.test.js` 覆盖。
- `docs/playbook.md`：补充 parse5 证据边界和 Vite 展开说明。

### 验证

- `node --test packages/parity/src/html.test.js packages/parity/src/components.test.js packages/parity/src/clone-loop.test.js`：29/29 通过（html 7、components 15、clone-loop 7）。
- `node scripts/check-gates.mjs --site example`：退出 0；`components.status = "ok"`、`referencesVerified = true`。`site-header` 的两条源码链分别是 `apps/web/index.html → apps/web/partials/header.html` 与 `apps/web/about/index.html → apps/web/partials/header.html`；`site-footer` 同理。报告在 `temp/task-012/check-gates-example.json`。
- 真实本地开发预览：`pnpm dev:web` 启动 `http://127.0.0.1:5173`，抓取 `/` 与 `/about/`。两份 HTML 都各含 1 个 `data-component="site-header"`，都不含 `include:partials` 注释。证据：`temp/task-012/dev-html/`、`temp/task-012/dev-server-final.log`。
- 真实构建：`pnpm build` 退出 0；`apps/web/dist/index.html` 与 `apps/web/dist/about/index.html` 都各含 1 个 header，且都不含 include 注释。`pnpm exec tsc -p apps/web/tsconfig.json --noEmit` 退出 0。
- 单份 partial 变更：只把 `apps/web/partials/header.html` 的 `About` 改成 `About proof` 后重建，两个 dist 页面各出现 1 次 `About proof`；恢复 partial 后重建，两个页面都不再出现该临时文本，header 仍各 1 个。证据：`temp/task-012/changed-dist/`、`temp/task-012/restored-dist/`、`temp/task-012/partial-change-greps.log`、`temp/task-012/proof.json`。
- 开发预览也会在刷新时读取同一 partial：只改 `header.html` 后，`/` 与 `/about/` 的开发 HTML 都出现 `About proof`；恢复后都消失。证据：`temp/task-012/dev-partial-change.log`。
- 负例：script 中的假 include、属性值中的假 include、普通注释、未激活 template 都不能建立引用；注释/脚本/template 中的假 `data-component` 不能证明实现标记；外观相同的独立 partial 仍不算复用；失效 include 仍失败并带 `apps/web/index.html:2:1` 行列。以上由 `components.test.js` 和 `html.test.js` 覆盖。
- 兼容：无 `components.json` 的旧站仍是 `not-required`；无 include 指令的 HTML 经 Vite transform 后逐字节不变。
- 完整测试（排除并行的 css-trace 测试文件，其余步骤与仓库 `pnpm test` 相同）：退出 0，parity / harness 189、API 5、9 个脚本 self-test 全部通过。日志：`temp/task-012/pnpm-test-nonconcurrent.log`。
- `git diff --check`：退出 0。

### 未通过或未执行

- `pnpm check` 退出 1，报 55 个既有文件的格式化问题；其中 `docs/playbook.md`、`scripts/clone-loop.mjs`、`fixtures/sites/example/analysis/components.md` 等在本单开始前已存在。本单新增/修改的 15 个代码与配置文件的 `vp fmt --check` 通过。为避免批量重排既有 Markdown，未对 `docs/playbook.md` 的既有表格做整篇格式化。
- `pnpm install --frozen-lockfile --lockfile-only` 仍因本单开始前 `harness/dsh-web-replica/package.json` 的 `@deepseek-ai/dsh-tools` 与旧 lock 不一致而退出 1；本单的 `parse5@8.0.1` / `entities@8.1.0` 已手工写入 lock，未展开该既有 harness 差异。
- 未跑浏览器 Oracle / 像素比较：本单不涉及目标站，Vite 展开和组件门禁已由真实 dev/build 与单测覆盖。
- 未改 dsh launcher，未提交，未加站点运行时依赖。

### 并发说明

工作区在本单执行期间出现了并行的 CSS trace 改动（`css-trace*`、`scripts/trace-css.mjs`，以及 `package.json`、`packages/parity/package.json`、`packages/parity/src/index.js` 中的附加导出/self-test）。本单只保留自己的 html/parse5 行，未回退并行内容；最终定向测试和真实 web build 均在本单文件上通过。

## 独立验收结论

parse5 独立复跑。同一 partial 从首页直达、从详情页间接引用。开发预览及两个构建版本均渲染真实组件，单改 partial 会更新两页。伪脚本、未激活 template、注释标记、复制块与缺失引用被拒绝。证据见 temp/task-012-review/summary.json。全仓冻结安装仍受原有 dsh-tools peer 依赖与锁文件不一致影响。
