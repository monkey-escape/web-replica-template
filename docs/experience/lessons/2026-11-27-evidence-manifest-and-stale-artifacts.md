# 没有 manifest 的证据不能当新结论

- date: 2026-11-27
- regression_tests: packages/parity/src/artifacts.test.js, scripts/audit-artifacts.mjs --self-test, scripts/run-manifest.mjs --self-test

报告写着 `complete: true` 不代表它属于当前代码和当前 fixtures。

1. **运行写 manifest。** 每次运行在 `temp/runs/<run-id>/manifest.json` 记录 run id、commit、dirty、命令、退出码、输入和输出 SHA-256。`clone-loop` 已自动写，并把路径放进 `report.json` 的 `manifest`。
2. **读取前校验。** 先确认 manifest 在 `temp/` 内；再核对输入和输出哈希。输入 fixture、profile、报告任一变化，旧证据都失效；无 manifest 的旧报告只能查看，不能进入新结论。
3. **区分证据和缓存。** evidence、log、workspace、cache、secret-risk 分开；清理只删 `node_modules`、`dist` 等缓存，保留报告、截图和日志。
4. **旧图不能冒充新图。** 参考图来源、请求/最终 URL 和路由/视口要能追溯；来源未知的旧图不要当目标图。

失败模式：清理整个 `temp/` 后无法复现；报告通过但报告对应的 profile 已被改；旧截图被拿来当本轮 diff 证据。

## 对应陷阱

见 `docs/experience/traps.md` 中的 `trap-0012`。
