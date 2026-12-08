# 2026-12-08 vue-spa-sitelink-and-hygiene-gate

- date: 2026-12-08
- site: trial-site（公开静态站，Vue 3 SPA 复刻）
- routes: 导航级多路由 × 双视口

## 发生了什么

复刻已通过像素与旧 maintainability，但站内导航仍是目标站 `<a href="/path.html">`，靠 `installLinkRouter` 在 `document` 上拦截 click 再 `router.push`。这不是可维护的 Vue SPA：路由真源不在组件里，active 与可访问性都脆弱。

### 修复

1. 引入 `SiteLink`：站内文档链 → `RouterLink`（干净路径）；外链/下载/`data-out-of-scope` → 普通 `<a>`。
2. 全站模板内链改写，删除 `installLinkRouter`。
3. 模板门禁新增 `spa-raw-internal-anchor` / `spa-click-hijack-primary`（仅当检测到 `vue-router`），并入 `maintainability`；收工 CLI：`node scripts/check-spa-hygiene.mjs`。

## 下次开工前要检查的陷阱

```yaml
id: trap-0026
status: active
surfaces: [vue, spa, router, maintainability, navigation]
symptom: Vue SPA 复刻里站内导航仍是目标站 dump 的 <a href="/path.html">；靠 document 点击劫持 router.push 才能不整页刷新。
cause: 采集/拼装阶段把多页 HTML 锚点原样塞进 SFC，又用 installLinkRouter 一类全局拦截冒充 SPA 路由；可维护性旧门禁不检查路由语义。
avoid: 站内文档链用 SiteLink/RouterLink（to 为干净路径）；外链/下载/范围外保留 <a> 或 data-out-of-scope。删除 document 点击劫持主导航。maintainability 会报 spa-raw-internal-anchor / spa-click-hijack-primary；收工前可跑 node scripts/check-spa-hygiene.mjs。
first_seen: 2026-12-08
source_lesson: docs/experience/lessons/2026-12-08-vue-spa-sitelink-and-hygiene-gate.md
regression_tests: packages/parity/src/maintain.test.js
```

## 可以删掉的临时代码

无。
