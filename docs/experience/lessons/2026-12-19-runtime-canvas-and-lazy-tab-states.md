# 2026-12-19 runtime-canvas-and-lazy-tab-states

- date: 2026-12-19
- site: SPA 站点冻结 DOM 复刻
- routes: 含嵌套 tab 与 canvas 导图的页面 × 桌面/手机双视口

## 发生了什么

静态基线、结构和首屏交互检查都通过，但用户打开同一个公开页面并切到某个次级 tab 后，反馈页面明显不完整：

### 1. canvas 画出来的图形不会进入冻结 DOM

- 现象：页面上的卡片、头像和文案位置都对，但它们之间的树状连线、分支和箭头完全缺失，页面显得空洞；整页基线比较仍然通过，因为默认 tab 下该区域在视口外，或者 canvas 属于离屏面板。
- 根因：目标站用 JS 在 `<canvas class="canvas-connector">` 上运行时绘制连接线。冻结 DOM 只保存空的 `<canvas>` 标签，克隆不执行目标站脚本，因此 canvas 像素从未被复制。
- 修复：分析阶段枚举页面中的 `<canvas>`，按视口和状态从目标站读取 `canvas.toDataURL('image/png')`，存成 `assets/canvas/<route>.<viewport>.<state>.png` 并加入资产清单；生成器把 `<canvas>` 替换为同尺寸、保留原 inline style 的本地 `<img>`。已有图表页也复用同一机制，不要为每个页面另写渲染逻辑。

### 2. 懒挂载的子 tab 只冻结了默认面板

- 现象：点击次级 tab 时只有激活下划线和颜色变化，面板内容仍是默认状态的内容，canvas 高度也不变。默认路由的视觉与交互检查都通过，因为检查只点了主 tab，没有断言子 tab 的内容切换。
- 根因：框架在首次点击子 tab 时才挂载对应面板（或整块教程 DOM）。冻结 HTML 只包含默认面板；交互层只接管了通用 tab 的激活态，没有替换面板 DOM。
- 修复：状态采集脚本逐个点击子 tab，脱敏后保存每个状态的 DOM 片段；生成器按状态把片段嵌入 `<template data-replica-*-state="...">`，模板中的 canvas 同样换成静态图片；交互层在稳定的父节点上做事件委托，点击时替换对应容器并重新设置激活态与下划线。事件委托必须挂在不会被替换的祖先上，否则替换后新 tab 不再有监听。
- 验收：交互检查必须覆盖“点击子 tab → 断言新面板文本 → 断言 canvas 图片/尺寸变化 → 切回默认状态”，并且桌面和手机都要跑。只断言 active class 或 URL 不算覆盖。

### 3. 静态验收为什么没有拦住

- 整页基线默认停在首个主 tab，次级状态不在截图里；`ready_for_review` 只对冻结快照的默认状态负责。
- 用户复现的入口是带 query 的直达链接（例如切换主 tab 后进入次级面板）；分析阶段要把这类可直接访问的状态加入交互检查和状态快照清单。
- 账户与金额文本仍按脱敏规则使用同长度占位，这不属于布局缺陷；canvas 静态图的像素与目标一致，不受文本脱敏影响。

## 下次开工前要检查的陷阱

- 冻结页面前枚举 `canvas`、WebGL 和运行时注入的图形，逐状态转成静态本地图片。
- 逐一点击所有嵌套 tab，保存每个状态 DOM，并确认无默认面板之外的空白/缺失。
- 交互断言覆盖面板文本和 canvas 几何变化，不只断言 tab 激活态。

```yaml
id: trap-0032
status: active
surfaces: [canvas, runtime-js, frozen-dom, capture, pixel-diff]
symptom: 冻结 DOM 复刻的页面布局和文字都在，但图表、连线或绘图区整块缺失；默认状态截图和结构检查可能通过。
cause: 目标站由 JS 在 canvas/WebGL 上运行时绘制图形，冻结 DOM 只保留空 canvas 标签，克隆不执行目标站脚本。
avoid: 分析阶段枚举页面 canvas，按视口/状态从目标站读取 canvas.toDataURL 存为本地图片并登记资产清单，生成时用保留原尺寸和样式的 img 替换；状态切换时一并替换。不要假设 DOM 节点存在就代表像素存在。
first_seen: 2026-12-19
source_lesson: docs/experience/lessons/2026-12-19-runtime-canvas-and-lazy-tab-states.md
regression_tests: manual: 冻结页面的 canvas 区域逐状态本地静态化，切换 tab 后图片与容器尺寸和目标一致
```

```yaml
id: trap-0033
status: active
surfaces: [tabs, lazy-mount, frozen-dom, interaction, capture]
symptom: 点击嵌套 tab 只有激活态/下划线变化，面板内容不变；首屏基线和主 tab 交互检查全部通过。
cause: 目标站首次点击才懒挂载对应子面板，冻结 HTML 只含默认状态；交互层只切换 active class，没有替换面板 DOM。
avoid: 逐个点击全部嵌套 tab 采集每状态 DOM，生成模板或运行时片段；在稳定父节点上做事件委托切换内容并恢复激活态；交互检查断言子面板文本与几何变化，并覆盖直达 query 状态和切回默认状态。
first_seen: 2026-12-19
source_lesson: docs/experience/lessons/2026-12-19-runtime-canvas-and-lazy-tab-states.md
regression_tests: manual: 点击嵌套 tab 后断言新面板文本、canvas 尺寸变化以及切回默认状态
```
