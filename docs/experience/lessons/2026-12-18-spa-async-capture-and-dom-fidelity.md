# 2026-12-18 spa-async-capture-and-dom-fidelity

- date: 2026-12-18
- site: 任意 Vue SPA 目标站（复刻方式通用）
- routes: 双视口（1440 / 390），strict 与 adapt 混合，最终全部 `ready_for_review`

## 发生了什么

这次不是布局或阈值问题，而是「参考图、冻结 HTML、克隆 DOM」三者之间的保真链路出了多个独立缺口。每一处都表现为：参考图与克隆差几个到几万个像素，或者结构检查说少了组件/地标。按顺序修完后 clone-loop 的 measure 与 visual 全过。

### 1. SPA 先渲染骨架屏/空壳，再异步挂载路由内容

- 现象：个别路由手机端的参考图是一张只有 Logo 的骨架屏，整页高度和克隆不同；同一轮里其余路由正常。
- 原因：`preparePage` 的 load/图片等待发生在路由真正挂载之前；慢路由的 `#app` 还是空节点，`.skeleton-screen-main` 仍可见。
- 修复：采集时在导航后等 `#app` 出现子节点且骨架屏不可见，再重新等图片和背景图；不要只凭 load 或固定 sleep 判定就绪。普通非 SPA 页面没有 `#app`/骨架屏，应按已就绪处理，不能把 4xx/5xx 响应页误判成 navigation-error。

### 2. 路由级 CSS 和延迟浮窗在参考截图时还没到位

- 现象：参考图里页脚/统计文字没有样式、页面被撑高（例如 900px 的视口拍出 1071px 的整页图）；或者同一按钮在参考图里有推广条目、克隆里是空容器。
- 原因：SPA 在挂载后动态追加 `<link rel=stylesheet>`；浮动栏先渲染空的左右盒子，推广条目再由接口填充。冻结 HTML 时链接已写入页面，但截图时样式表尚未生效。
- 修复：等所有 `link[rel~=stylesheet]` 的 `sheet` 就绪且数量稳定；延迟弹层等待结束后再等一次；浮窗存在时等其内容标记（滚动内容 / `data-module-id` / `data-id`）出现，超时再兜底。不要删除或隐藏未加载完的元素来「对齐」。

### 3. 浏览器序列化的 DOM 再解析时，HTML 解析器会改写非法嵌套

- 现象：某个标题行文字整体比参考图低 1px；某些状态色块/固定底部按钮栏在克隆里消失或跑到屏幕外。
- 原因：真实 DOM 由 JS 创建，可以出现 `<p>` 内放 `<div>`、`<form>` 内再嵌套 `<form>`。`page.content()` 能把它们序列化出来，但静态 HTML 再解析时解析器会自动闭合 `<p>`、忽略内层 `<form>` 并用后续 `</form>` 提前关闭外层，祖先关系彻底变化，CSS 后代选择器随之失效。
- 修复：在把冻结 HTML 交给解析器前做结构修复：含块级子元素的 `<p>` 改成同 class 的 `<div>`，嵌套的内层 `<form>` 改成 `<div>`。样式是 class 驱动时渲染等价；用归一化 HTML diff 确认除这些标签外 DOM 一致。

### 4. 相邻/空文本节点在序列化后合并，字距和行内宽度变了

- 现象：只剩十几个像素残差，集中在几个字形边缘；元素 rect 看起来一致，但文本容器的宽度相差 1/64px 左右。
- 原因：目标 DOM 里由框架插值产生的文本被拆成多个文本节点（中间还有空文本节点）；HTML 序列化会直接拼成一个字符串，重新解析后变成一个文本节点，字形 shaping 结果略有不同。
- 修复：保存冻结 DOM 前，在相邻文本节点之间插入空注释作为边界（跳过 script/style/textarea/title），克隆生成器保留注释而不是删光。注释不参与渲染，但重新解析后能保留文本 run 边界。

### 5. 可读性格式化不能往渲染文本里塞空白

- 现象：某个带 `white-space: pre-wrap` 的说明卡片高度多出几十像素，标题横向偏移。
- 原因：格式化工具在块级元素边界插入换行和缩进，这些字符在普通元素里被折叠，在 `pre-wrap` 祖先下却变成真实文本节点。
- 修复：给格式化工具加 comment-breaks 选项，把插入的换行包在 `<!--\n  -->` 注释里；这样源码仍然分行，DOM 不新增可见文本。拆分大 partial 时 include 之间不要额外插换行，避免在拼接处重新引入字面空白。

### 6. 动画图片与移动视口文字基线

- 现象：大量 strict 路由只剩几十到上千像素，差异集中在 GIF/动画 WebP/AVIF 图标；个别移动端标题文字整体低 1px，而桌面端为 0，nudge 重排后又反过来。
- 原因：动画图片在目标与克隆里各自按独立时间播放；移动视口 SPA 挂载后还会经历多次布局调整，静态克隆只插入一次 DOM，个别 inline 文本停在过渡期的亚像素基线上。
- 修复：分析阶段把动画图片冻结成单帧并在目标回放与克隆里使用同一份文件；截图准备阶段对移动视口的 inline 文本做一次媒体查询限定的重排触发（临时样式插入后同步移除，不改变源码和几何位置）。先用目标站本轮的稳定截图验证，再只重采受影响的路由；不要改 `pixelThreshold` 或 `strictMaxDiffRatio`。

### 7. 参考采集按路由重建页面，别让一条路由的异常拖垮整轮

- 现象：一条路由遇到导航中 context 被销毁或代理瞬时断连后，后续所有路由都报页面已关闭，整轮参考图全部 deferred。
- 修复：参考采集每个路由使用独立页面；可重试错误（context 销毁、页面关闭、chrome-error、net::ERR_*）换新页面重试，并在重试间等待；客户端重定向时从落定的最终 URL 继续，代理错误保留原 URL 重试。整轮仍然只在全部成功时才提交基线、来源记录和冻结 HTML。

## 下次开工前要检查的陷阱

```yaml
id: trap-0027
status: active
surfaces: [spa, capture, skeleton, async-loading, reference-baseline]
symptom: 参考图拍到只有 Logo 的骨架屏或空壳，或路由内容/延迟浮窗/CSS 尚未到位，导致整页高度或区块像素与克隆不一致。
cause: SPA 在 load 后异步挂载内容、动态追加样式表并延迟填充浮窗；固定等待或只等 load 不足以判定稳定。
avoid: 采集前等 SPA 根节点有内容且骨架屏不可见，等所有 stylesheet 的 sheet 就绪且数量稳定，再有界等待延迟浮窗内容；弹层等待后再复验一次。无 SPA 根节点的普通页面按已就绪处理，4xx/5xx 响应页不能被误判为 navigation-error。
first_seen: 2026-12-18
source_lesson: docs/experience/lessons/2026-12-18-spa-async-capture-and-dom-fidelity.md
regression_tests: packages/parity/src/target-update-5xx.test.js
```

```yaml
id: trap-0028
status: active
surfaces: [html, serialization, parser, invalid-nesting, css-modules]
symptom: 克隆里某个后代选择器不生效：状态色块消失、固定按钮栏跑到视口外、页面高度变化；冻结 HTML 里明明有对应 class。
cause: 真实 DOM 由 JS 创建，可能有 p 内放 div、form 内嵌 form；HTML 序列化后再解析时解析器自动闭合 p、忽略内层 form，祖先链被改写。
avoid: 冻结 HTML 交给静态解析器前，先做结构修复：含块级子元素的 p 改同 class 的 div，嵌套 form 的内层改 div；用归一化 DOM diff 确认其余结构一致。
first_seen: 2026-12-18
source_lesson: docs/experience/lessons/2026-12-18-spa-async-capture-and-dom-fidelity.md
regression_tests: manual: 含 p 内块级子元素和嵌套 form 的冻结页面，克隆 DOM 祖先链与目标一致
```

```yaml
id: trap-0029
status: active
surfaces: [dom, text-node, serialization, font-shaping, pixel-diff]
symptom: strict 残差只剩几个到几百个像素，集中在文本字形边缘；元素 rect/字体一致，文本容器宽度相差 1/64px 量级。
cause: 框架插值把文本拆成多个文本节点（含空文本节点）；HTML 序列化会拼成一个字符串，重新解析后文本 run 被合并，shaping 宽度变化。
avoid: 保存冻结 DOM 前在相邻文本节点间插入空注释作为边界（跳过 script/style/textarea/title）；克隆生成器保留注释，不要统一删光。
first_seen: 2026-12-18
source_lesson: docs/experience/lessons/2026-12-18-spa-async-capture-and-dom-fidelity.md
regression_tests: manual: 多文本节点容器在克隆中保留 run 边界且宽度与目标一致
```

```yaml
id: trap-0030
status: active
surfaces: [format, whitespace, pre-wrap, partial-split, maintainability]
symptom: 格式化或拆 partial 后，pre-wrap 文案高度多出几十像素或标题横向偏移；普通元素看不出差异。
cause: 在块级边界插入的换行/缩进进入渲染文本；include 指令之间拼接时插入的换行也会成为字面空白。
avoid: 用注释包住插入的换行（<!--\n  -->），让源码分行但不给 DOM 增加文本节点；拆分大文件时 include 之间不要额外加换行，并确认拼接后与原文一致。
first_seen: 2026-12-18
source_lesson: docs/experience/lessons/2026-12-18-spa-async-capture-and-dom-fidelity.md
regression_tests: manual: pre-wrap 区块在格式化与拆分后高度和位置不变
```

```yaml
id: trap-0031
status: active
surfaces: [animation, image, gif, webp, avif, text-baseline, capture, strict]
symptom: strict 像素差集中在动画图标区域，或移动视口某行 inline 文本整体稳定偏移 1px，而桌面端为 0；重置 DOM 后偏移又会变化。
cause: 动画图片在目标与克隆里按独立时间播放；静态克隆只做一次 DOM 插入，个别 inline 文本停在过渡期的亚像素基线上。
avoid: 分析阶段把动画图片冻结成单帧并让目标回放和克隆使用同一文件；移动视口截图准备时用临时媒体查询样式触发一次重排后同步移除，且用目标站稳定截图验证 reflow 不改变目标基线。不要放宽像素阈值，也不要在修复循环里重采参考图。
first_seen: 2026-12-18
source_lesson: docs/experience/lessons/2026-12-18-spa-async-capture-and-dom-fidelity.md
regression_tests: manual: 动画图片与移动端 inline 文本在目标/克隆双视口逐像素一致
```
