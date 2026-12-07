# HTTP contract gate 与吸收后评分

- date: 2026-11-27
- status: implemented
- site: template

## 决策

吸收 rust-anything 的“行为等价 + 自动 gate”思路，但不移植 Rust。新增便宜的双跑 HTTP 合约：

- `scripts/check-contract.mjs` 对 profile 每条路由同时请求目标和克隆。
- 比较状态码、最终 path+query、content-type 家族、HTML `<title>`。
- 结果写 `temp/contract/<site-id>.json`，不一致退出 1。
- 不替代 structure/visual/interaction Oracle；作为 visual 之前的便宜门禁。

## 评分依据

同一 rubric 下，吸收前后从 **74 到 91（+17）**。变化来自：

- 路由发现修复：quotes 从 214 路由 / 39 browser errors / 50 incomplete / limited 到 214 / 0 / 0 / verified。
- books 死链降级：3,118 路由 / 2,000 incomplete 到 1,195 路由 / complete=true / 2,000 dropped。
- 5 个样本站 `ready_for_review`；4 个 exact 0；addremove 14px 阈值内。
- add/delete 交互通过；books 20 封面 + CSS/字体走 `/media`；dog.ceo 2 个 API mock 可回放。
- 主仓 208 Node + 5 API 测试通过。

## 证据

本轮本地证据在 `temp/eval-workspace/evidence/`（gitignored）：`scorecard.md`、`scorecard.json`、logs 和 reports。不要把站点 fixture 或截图提交到模板。

## 遗留

- books 全量浏览器证据停在 1020/1195；不冒充完成。
- 全站 books/addremove 克隆未做，当前是样本范围加显式排除。
- 真实 API 页面闭环、SPA、反爬仍低分。
- `apps/web` 同一时间只能承载一个站点；跨站点验证需要独立 workspace 或反向代理。
