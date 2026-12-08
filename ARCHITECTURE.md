# 架构与契约

更新于 2026-12-08。

`web-replica-template` 为 dsh 提供可复用的多页站点骨架、目标站档案约定、本地预览和验收工具。模板开发走 [双 Agent 协作流程](docs/agent-workflow.md)。下游站点复刻走 [复刻手册](docs/playbook.md)，由 dsh 在下游仓库执行。

## 分层与依赖

| 路径                                         | 职责                                                                                                                                          |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `harness/dsh-web-replica/`                   | `cordis.patch.yml` 注册 preset 和 persona，`skills/` 给出阶段指引，`tools.js` 注册工具并执行仓库脚本，`tools-lib.js` 处理仓库定位与参数构造。 |
| `scripts/`                                   | 提供分析门禁、采集、目标更新、验收编排、复盘和经验回流的 CLI。                                                                                |
| `packages/parity/`                           | 存放档案校验、浏览器采集、结构和视觉比较、可维护性检查、结果裁定与下一项修复的选择逻辑。                                                      |
| `tests/parity/`                              | 保存站点路由与视口档案，以及测量、视觉两项浏览器阶段的 CLI 入口。                                                                             |
| `fixtures/sites/`                            | 保存分析文档、目标基线、结构、样式、资源清单和 mock。模板内的 `example` 用于验证工具链。                                                      |
| `apps/web/`、`apps/api/`、`packages/shared/` | Vite+ 多页前端、Hono 本地服务和共享健康检查契约。                                                                                             |

调用链为 `dsh preset → replica_* 工具 → CLI → parity 逻辑 → 结果和证据`。CLI 也支持独立运行。站点在本地通过 Vite 代理使用 Hono，浏览器验收针对本地站点及档案。站点运行时无需加载 dsh 或 parity 工具。

## 当前接口和行为

- **宿主集成**。一个 `web-replica` preset，通过 dsh 的工具注册接口提供 `replica_check_gates`、`replica_capture_sections`、`replica_capture_api`、`replica_compare_target`、`replica_clone_loop` 和 `replica_trace_css`。工具从调用会话的工作目录查找仓库根，子进程结果包含 `exitCode`、`command`、`stdout`、`stderr`。宿主提供的版本范围以 bundle 的 `package.json` 为准。本机 `deepseek-harness` checkout 作为 dsh 启动器使用，模板集成代码归本仓库维护。 [TASK-014](docs/tasks/TASK-014.md) 把区块语义、parse5 引用链和按需 CSS 追踪接入现有 persona 和 skills。
- **HTTP 合约**。`scripts/check-contract.mjs` 对 profile 路由同时请求目标和克隆，比较状态码、最终 path+query、content-type 家族和 HTML title；结果写 `temp/contract/<site-id>.json`。见 [合约说明](docs/contract.md)。
- **验收结果**。`scripts/clone-loop.mjs` 写入 `temp/clone-loop/<site-id>/report.json`。dsh 关注 `status`、`stage`、`next`、`brief` 和 `stuck`，详情留在报告和阶段产物。退出 `0` 表示 `ready_for_review`，退出 `1` 表示未完成，`2` 和 `3` 分别表示 strict 失败和仅 adapt 失败，`4` 表示主动结束并保留残差。早期门禁失败的报告字段目前较少。阈值和适配规则见 [验收说明](docs/oracle.md) 与 [strict / adapt](docs/adapt.md)。
- **采集与参考图**。目标更新先写 staging，审阅报告后通过 `compare-target --accept` 更新目标档案。验收循环拒绝参考图采集和更新参数。`capture-html --write-clone` 抓渲染 DOM 后先用 `asset-localize` 把已收录资源改写为 `/media/<site-id>/<key>`（未收录的目标 URL 保留并逐条报告，由 check-gates runtime closure 兜底），再 parse5 切成入口与 partial；`apps/web/vite.config.ts` 自动发现 `apps/web/**/index.html` 作为多页入口。文件内的站点标识、路径与视口规格见 [复刻手册](docs/playbook.md)。
- **路由身份与发现**。路由清单、profile 验收路由和排除项使用同一键：普通路由为 pathname（含排序后的显著 query），哈希路由为 `pathname + fragment`（`#/...` 或 `#!/...`），页内锚点和跟踪参数只作证据。发现按 document 去重抓取；浏览器页失败换新 page 重试，同主机 http/https 重定向跟随；来源覆盖 robots.txt、sitemap urlset / sitemapindex / gzip、HTML link/iframe/form/meta、同源脚本路由表与 source map、Next 构建清单，以及默认开启的 Playwright DOM 轮；重定向、canonical、尾斜杠和同内容变体合并为 alias。清单（version 3）按 profile 的每个视口保留浏览器证据；需要执行 JS 而未执行、SPA catch-all、浏览器不可用、必需视口未完成或触发上限时为 `limited`，覆盖门禁拒绝；profile 显式 `allowBrowserOnly: true` 且每条路由均有完整浏览器×视口证据、唯一限制是 `http-fetch-blocked` 时例外。见 [TASK-007](docs/tasks/TASK-007.md) 和 [TASK-009](docs/tasks/TASK-009.md)。
- **测试与任务产物**。`temp/` 分 evidence、log、workspace、cache、secret-risk；`scripts/audit-artifacts.mjs` 负责分类、体积、敏感文件名和缓存清理。`recap-daily --apply-clean` 只删腐烂文件与 temp 缓存，证据默认保留。运行清单用 `scripts/run-manifest.mjs` 写入 `temp/runs/<run-id>/`；真实站回归用 `scripts/replay-sites.mjs`。清单与保留规则见 [产物治理](docs/artifacts.md) 和 [replay](docs/replay.md)。
- **本地服务**。Node 入口从 `fixtures` 提供 `/media/<site-id>/<key>` 和 `/api/mock/<site-id>/<key>`，另有 `/api/health`。Cloudflare 配置保留一个 Worker，目前只复用 Hono 基础应用，文件回放挂在 Node 入口。环境变量使用本地忽略文件，模板中的数据库和缓存配置是占位值。

## 演进顺序

1. 先保证每轮裁定只消费本轮阶段产物，首个任务见 [TASK-001](docs/tasks/TASK-001.md)。
2. 将原生工具绑定到 dsh 会话工作区，见 [TASK-002](docs/tasks/TASK-002.md)。真实 dsh 已在临时 headless profile 中加载分析 skill，并通过原生工具运行 `example` 门禁。
3. [TASK-009](docs/tasks/TASK-009.md) 已明确参考图来源，并保护目标更新和参考图采集入口。[TASK-010](docs/tasks/TASK-010.md) 将独立样式采集对齐为整轮成功后发布。CLI 与 dsh 后续还需统一未完成、取消、证据路径与本地服务探测的结果契约。
4. [TASK-011](docs/tasks/TASK-011.md) 增加可选的区块语义 DOM 档案。启用后，目标采集按视口和状态留档，测量读取同一坐标校验。
5. [TASK-012](docs/tasks/TASK-012.md) 让组件门禁和 Vite 展开复用 parse5 解析结果，并用开发预览及构建产物验证共用 partial。
6. [TASK-013](docs/tasks/TASK-013.md) 提供单节点按需 CSS 追踪。报告计算值和候选规则，终验继续使用现有 Oracle。技术取舍见[设计复审](docs/dom-css-replication.md)。
7. [TASK-014](docs/tasks/TASK-014.md) 将区块语义、parse5 组件门禁和 trace-css 接入 dsh preset；[TASK-015](docs/tasks/TASK-015.md) 至 [TASK-019](docs/tasks/TASK-019.md) 做跨站 AST/CDP 对照、取证止损、skill 对照和可展开控件验收。[TASK-020](docs/tasks/TASK-020.md) 为 Vue SPA 内链卫生门禁（`spa-raw-internal-anchor` / `spa-click-hijack-primary`）与收工复核。任务状态见[任务索引](docs/tasks/INDEX.md)。

## 本地验证

- `pnpm test` 运行单测及 CLI 自检。
- `pnpm check` 运行仓库静态检查，`pnpm build` 生成共享包、API 和前端产物。
- 浏览器验证按 [复刻手册](docs/playbook.md) 准备 Chromium、本地 Web、API 和参考图。启动 dsh 后的工具调用单独记录验证结果。
