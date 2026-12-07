# TASK-013 · 按需 CSS 规则追踪与三组对照

在 TASK-012 通过验收后执行。只在 Chromium 支持时提供诊断，复用已有区块和样式探针。保留现有视觉阈值、分阶段裁定和目标档案的发布边界。

## 规则追踪

- 由 route、viewport、section、可选 state 和属性选定少量节点。用已有目标采集环境及本地实测环境分别读取计算值、匹配规则、伪元素和相关条件。记录可复核的文件/URL、范围与样式表身份。节点不唯一或协议不可用时明确诊断。
- 浏览器负责实际值。CDP 匹配规则标成候选，保护内联、继承、layer 与 container 证据，保留 var() 原文；CSS AST 只解析受支持的源码片段，不实现全站层叠。规则被覆盖、同值来源有歧义时不得宣称找到唯一胜者。第一版只读，无证明时保留候选。报告给 dsh 的体积必须有界。
- 原创 fixture 至少覆盖同一视口不同容器宽度、::before、变量或 layer 覆盖，包含候选与现值并报告证据缺失。验证定向测试和 git diff --check。

## 三组对照

- 同一原创多页站，冻结模型、起始代码、参考图、缺陷清单、路由与状态、预算以及 Chromium 版本。A 使用原 Oracle 数据，B 增加区块语义，C 增加 AST 与按需 CDP。各组独立工作目录，诊断输入之外保持相同。用共同验收器核验，区分检测率和修复成功率。
- 至少记录缺陷检测、首轮定位、修复轮数、各组 CLI 耗时及验收。优先多轮轮换执行。只有单次探索数据时标注样本数和局限，勿将检测用例结果写成 dsh 修复能力提升。

## 执行回执

- 任务：TASK-013 / 按需 CSS 规则追踪（三组对照留给架构师随后独立运行）
- 状态：Completed（规则追踪部分）
- 变更文件：
  - `packages/parity/src/css-trace.js`：只读的 Chromium 按需追踪核心。复用 profile、sections、`styleProbes` 和 `semanticState`；一次解析一个 section 或 probe、一个属性；CDP 匹配规则统一标 `candidate`，保留内联、继承、user-agent、layer、media、container、supports、scope、伪元素、样式表身份、源范围和 `var()` 原文；`selection.winner` 恒为 null。
  - `scripts/trace-css.mjs`：独立 CLI，参数为 `--site --route --viewport --section --property --side target|clone`，可选 `--state`、`--probe`、`--pseudo`、`--target`；stdout 只输出有界 JSON，诊断走 JSON 和 stderr；支持 `--property=--card-color` 写自定义属性。
  - `packages/parity/src/css-trace.test.js`、`packages/parity/src/css-trace-cli.test.js`：声明片段解析、`var()` 提取、非法 property / pseudo、失败载荷，以及本地原创 CSS 站端到端 CLI 正反用例。
  - `packages/parity/package.json`、`packages/parity/src/index.js`、`package.json`：导出 `@replica/parity/css-trace`，把 `trace-css --self-test` 加入测试链。
  - `docs/oracle.md`：补只读用法、候选语义、证据字段、退出码和边界。
- 只读与体积边界：
  - `--side target` 复用 `prepareTargetPage`、`isBlockedTargetPath`、目标 GET 约定；`--side clone` 复用 `preparePage` 和 `profile.baseUrl`。`--state` 用现有 `performSemanticClick({ readOnly: true })`，动作期间阻断网络和导航。
  - 上限：20 个候选、12 个变量、20 条诊断、240 字符源码片段；节点、候选、变量和诊断都按需截断。多候选或同值来源只写 `selection` 证据，不宣称唯一胜者。
  - 不写 fixtures / 参考图，不进入现有视觉阈值或分阶段裁定；未改 TASK-011/012 文件，未安装新依赖，未提交。
- 实际结果：
  - `node scripts/trace-css.mjs --self-test`：exit 0。
  - `node --test packages/parity/src/css-trace.test.js packages/parity/src/css-trace-cli.test.js`：6/6 通过，约 8.2s；CLI 用例覆盖 clone、target、同视口窄/宽容器、`@layer`、`var()`、`::before`、probe、`semanticState`、继承自定义属性、缺失候选和二义节点。
  - 本地原创 CSS fixture 手动 CLI 回归（`temp/task-013/cli/`，同一页面、desktop 1440）：
    - `narrow`：exit 0，8410 B，`computed=rgb(10, 20, 30)`，3 个候选，`sameValueSources=true`，layer `base` / `theme`，`winner=null`。
    - `wide`：exit 0，10367 B，`computed=rgb(0, 128, 0)`，4 个候选，container query `(min-width: 600px)`，`winner=null`。
    - `target-wide`：exit 0，10368 B，`side=target`，其余证据与 clone 一致。
    - `pseudo`：exit 0，4095 B，`computed="Pseudo"`，1 个 `pseudo` 候选。
    - `probe label`：exit 0，3877 B，`computed=13px`，`node.kind=probe`。
    - `state menu-open`：exit 0，5955 B，`computed=rgb(9, 8, 7)`，`action.kind=click`。
    - `--property=--card-color`：exit 0，3938 B，`computed=rgb(10, 20, 30)`，1 个 inherited 候选。
    - `backdrop-filter`：exit 0，1946 B，0 候选，`evidenceMissing=["declaration"]`。
    - 二义节点：exit 1，534 B，`status=error`，`diagnostics[0].code=node-ambiguous`。
  - `pnpm test`：exit 0；parity 195/195、API 5/5、10 个 CLI self-test 全部通过（`temp/task-013/pnpm-test-final.log`）。
  - `node_modules/.bin/vp check packages/parity/src/css-trace.js packages/parity/src/css-trace.test.js packages/parity/src/css-trace-cli.test.js scripts/trace-css.mjs`：exit 0，格式和 lint 通过。
  - `git diff --check`：exit 0；新增/修改文件无行尾空白。
- 清理与边界：
  - 手动回归的临时 profile / site 已删除，证据 JSON 与 stderr 只留在 `temp/task-013/`；未提交、未推送。
  - 这是候选证据，不是已确认的因果或唯一胜者；不实现全站层叠。CDP 仅 Chromium；一次只追一个节点和属性；`rangeScope=stylesheet-text`，`startLine` / `startColumn` 表示样式表在文档资源中的起点。伪元素只接受已列出的 Chromium 类型；不穿透 shadow DOM 或 cross-origin iframe。
  - Builder 回执覆盖规则追踪。三组对照由架构师在下节记录。

## 三组对照结果

同一原创多页站使用相同的源码哈希、四张参考 PNG、dsh headless profile 和 Chromium。每组预算 120 秒，运行顺序为 B、A、C，每组一次。共同验收器有独立的正确实现正对照。试跑发现测试 HTTP 响应没有声明 UTF-8，修正后重新从相同起点运行全部组。试跑数据未纳入。

| 组                  | 初始诊断命中的缺陷 | 最终修复 | 验收脚本调用 |      耗时 | 全部验收                 |
| ------------------- | -----------------: | -------: | -----------: | --------: | ------------------------ |
| A 原有诊断          |                1/3 |      1/3 |            2 | 120.10 秒 | 超时，仍缺按钮语义与复用 |
| B 加区块语义        |                2/3 |      2/3 |            2 | 120.10 秒 | 超时，仍缺复用           |
| C 加 AST 与按需 CDP |                3/3 |      3/3 |            1 |  50.89 秒 | 通过                     |

- 三组最终截图比较均通过。独立验收额外比较按钮语义、跨页实际源码引用，以及颜色和伪元素。
- 表中的调用数只计日志中的 node verify.mjs 命令。A 和 B 还探测过验收 HTTP 端点，共用服务记录的总请求次数分别为 7、4、1。超时后的最终结果来自独立验收，单看 CLI 进程码会漏掉超时。
- 初始机器诊断的有效 JSON 分别为 758、1446 和 9451 字节。C 同时拿到更多可定位证据，单个样本只能说明这组缺陷的结果，无法估计一般通过率和耗时。
- 输入诊断、参考哈希、最终分项复核与耗时见 temp/replica-benchmark/final/comparison.json。原始 CLI 事件在同目录，实验执行脚本在 temp/replica-benchmark/run.mjs。
