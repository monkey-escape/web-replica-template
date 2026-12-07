# 双跑 HTTP 合约

页面看起来一样不够。`check-contract` 对 profile 的每条路由同时请求目标和克隆，比较：

- 状态码。
- 最终 pathname + search（跟随重定向后）。
- content-type 家族：html / json / xml / text / other。
- HTML 的 `<title>`：同路径状态相同但页面标题不同，仍算失败。

```bash
node scripts/check-contract.mjs --site <site-id>
node scripts/check-contract.mjs --site <site-id> --route <name[,name]>
node scripts/check-contract.mjs --site <site-id> --json
```

结果写 `temp/contract/<site-id>.json`，不一致退出 1。

它不替代视觉、结构或交互验收，也不读取登录后的页面。哈希路由在 HTTP 层只比较文档路径；页面状态仍由 Oracle 负责。目标站有外域重定向时，路由清单会把它排除，合约不会跟随外域。

建议顺序：`discover-routes` → `check-gates` → `check-contract` → 采集 → `clone-loop`。
