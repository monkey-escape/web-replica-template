# 真实站 replay 与跨站点回归矩阵

复制 `sites.example.json` 为 `sites.json`（已 gitignore，只提交 example），为每个站点准备
`tests/parity/profiles/<site-id>.json`，再运行：

```bash
node scripts/replay-sites.mjs --manifest tests/replay/sites.json
node scripts/replay-sites.mjs --manifest tests/replay/sites.json --json
```

这是公开只读发现，不是站点写入。报告写到 `temp/replay/<timestamp>.json`；
每个站点核对 `complete`、`confidence`、`skippedStaticPages`、必需路由和最少路由数。
已知有 Cloudflare 或访问限制的站点可以把期望写成 `"confidence": "limited"`，
但不要为了让它通过而放宽 `complete` 或绕过访问策略。

## 跨站点回归矩阵

矩阵按“站点能力类”组织，每类至少一个真实样本；声明了 `expect.hydration` 的站点
会额外抓一次公开首页并核对 `detectHydration` 的分类（`required` / `static` / `partial`）：

| 能力类                                | 样本                                            | 矩阵期望                                                         |
| ------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------- |
| 纯 CSS 动画                           | animate.style                                   | `hydration: "static"`，discovery verified                        |
| scroll reveal（IntersectionObserver） | ScrollReveal 官网、AOS demo（base path `/aos`） | `hydration: "static"`，`requiredPaths: ["/"]`                    |
| GSAP 时间轴                           | 本仓库已跑过的 GSAP 样本站                      | discovery verified；动画状态另用 `capture-animation-states` 留证 |
| 框架 hydration（Next/Nuxt/React）     | 任一 Nuxt demo                                  | `hydration: "required"`                                          |
| canvas/WebGL 重度                     | 任一 WebGL demo                                 | discovery 只验证路由；像素验收走 canvas-evidence 语义            |

约定：

- 样本站失败时先修基础能力，不要为单个站点放宽门禁或改阈值。
- `hydration` 期望写错比不写更糟：先本地跑 `node scripts/check-hydration.mjs --site <id>`
  确认分类，再把结果固化进矩阵。
- 矩阵只覆盖 discovery 与分类回归；克隆验收（clone-loop / contract / visual）仍按
  单站点流程执行，不并入本命令。
