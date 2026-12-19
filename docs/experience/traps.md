# 陷阱库

新站点动手之前先读完这一页，以及 `docs/experience/lessons/` 里的每一篇。把核对结果写进 `fixtures/sites/<site-id>/traps-checked.md`。克隆循环会检查这份记录。

这里开始是空的。不要从别的产品或私有仓库迁入陷阱。只有这个仓库里真实发生过、并且写进了教训笔记的问题才加进来。

## 怎么用

1. 收集所有 `status: active` 的条目。`retired` 的留着，但不要当成当前检查项。
2. 看 `surfaces` 是否和这个站点的布局、动效、字体、表单、多语言、吸顶、轮播或登录墙重叠。
3. 在 `traps-checked.md` 里写每个 id，以及这个站点打算怎么避开。
4. 一个都没有时，写上 `active-traps: none`。不要删除这一页的说明。

## 条目格式

id 递增，四位数字。下一次可用的 id 由循环在 `--write-lesson` 时根据本文件现有 id 算出。

```yaml
id: trap-NNNN
status: active
surfaces: []
symptom:
cause:
avoid:
first_seen: YYYY-MM-DD
source_lesson: docs/experience/lessons/YYYY-MM-DD-<slug>.md
regression_tests: path/to/test.js (或 manual: 原因)
```

真实条目只追加在文末的 Active traps 下面。上面的格式示例不会被门禁当成一条 active 陷阱。

`status` 只使用 `active` 或 `retired`。过时的条目改成 `retired`，不要删掉。

## Active traps

id: trap-0001
status: active
surfaces: [media, next-image, parity]
symptom: 布局和图片位置都对，但图片区域有几十到几千个像素差；源文件尺寸也一致。
cause: 用 Node 默认 Accept 抓 next/image 得到 JPEG/PNG，浏览器参考图实际拿到 WebP/AVIF；扩展名和本地 media content-type 也不匹配。
avoid: 用浏览器 Accept 下载优化图，按实际 content-type 保存为 .webp/.avif，并把 srcset/src 一起改成对应本地键；不要只保留原图尺寸。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-next-image-format-and-settled-captures.md

id: trap-0002
status: active
surfaces: [screenshot, animation, parity]
symptom: 本地页面看起来一样，但参考图比较出现按钮变灰、文字整体偏移 1–5px、或 reveal 区块零星像素差；本地秒开时更明显。
cause: 参考图在按钮颜色过渡或 IntersectionObserver reveal 结束前拍摄；本地加载比目标快，截图落在不同动画相位。
avoid: 目标与克隆截图/测量都冻结 CSS 动画、过渡和可暂停的脚本动画；拉高视口后 await 图片 complete+decode；不要靠加载时间或动画相位碰运气。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-next-image-format-and-settled-captures.md

id: trap-0003
status: active
surfaces: [header, animation, mobile, parity]
symptom: 同一套共享顶栏，不同路由或视口的参考图显示了轮播中的不同文案，导致大面积像素差。
cause: 顶栏用 CSS keyframes 轮播两条促销或物流文案；逐页截图时落在不同相位。
avoid: 让共享组件的静态参考态确定下来（按路由固定显示哪一条），或者在抓图辅助里显式暂停或固定动画相位；不要靠加载时间碰运气。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-next-image-format-and-settled-captures.md

id: trap-0004
status: active
surfaces: [screenshot, overlay, parity]
symptom: 整页参考图被半透明或全屏遮罩盖住，结构和视觉比较从一开始就对不上。
cause: 目标站有年龄确认或其他拦截层，拍摄前没有先关掉。
avoid: 分析阶段和拍参考图前先关闭拦截层；不要在遮罩还在时保存基线。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-age-gate-scrollbar-and-offscreen-controls.md

id: trap-0005
status: active
surfaces: [screenshot, viewport, parity]
symptom: 还没比内容就报 size-mismatch，实际图或参考图宽度比档案视口多出十几像素。
cause: Playwright 全页截图把滚动条算进了宽度。
avoid: 拍摄前隐藏滚动条，锁死档案中的桌面和手机宽度，并把视口高度拉到整页再拍。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-age-gate-scrollbar-and-offscreen-controls.md

id: trap-0006
status: active
surfaces: [interactive, overlay, parity]
symptom: 结构里能看到控件，但 Playwright 点击失败，提示 element is outside of the viewport。
cause: 为了避开遮罩或视觉干扰，把可点控件移到了视口外（例如 left: -10000px）。
avoid: 交互检查不要依赖视口外节点；需要点击的控件必须留在可点范围内。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-age-gate-scrollbar-and-offscreen-controls.md

id: trap-0007
status: active
surfaces: [visual, oracle, parity]
symptom: 视觉比较全部通过，报告却被理解成已经逐像素 1:1，或文件哈希明明不同却以为图是同一张。
cause: pixelThreshold 默认 0.1 是感知灵敏度，mismatches 为 0 不等于精确像素一致，也不等于文件哈希相同。
avoid: 同时记录阈值 0 的精确残差；不要靠把阈值收到 0 或 0.03 来当质量门禁。ready_for_review 仍可成立，但 brief 要带 exact_residual，且不要写成「像素差为 0」。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-perceptual-pass-is-not-exact-parity.md

id: trap-0008
status: active
surfaces: [structure, responsive, parity]
symptom: 同一组件在桌面和手机结构测量对不齐，或两个视口互相污染。
cause: 目标站为两个视口准备了两套 DOM，却把同一个 data-component 同时挂在两套节点上。
avoid: 用视口专用属性，在加载时只给当前可见节点挂组件标记。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-next-image-format-and-settled-captures.md

id: trap-0009
status: active
surfaces: [measure, sections, parity]
symptom: 克隆页大量 missing styles，或超长 section 被跳过，尽管页面上对应块是存在的。
cause: sections.json 的 targetSelector 被优先用在克隆 DOM 上；超长 section 被高度过滤器误拒。
avoid: 目标选择器和克隆选择器必须分开；不要用目标站选择器直接查询克隆页。
first_seen: 2026-11-22
source_lesson: docs/experience/lessons/2026-11-22-next-image-format-and-settled-captures.md

id: trap-0010
status: active
surfaces: [interactive, oracle, accessibility]
symptom: 第一次点击后面板可见，Oracle 判打开通过；第二次点击不能收起，或面板与 aria-expanded 状态不同步。
cause: 只验收打开态；实现把可见性切换和 aria-expanded 分开更新，或点击处理固定为打开。
avoid: 披露控件验收完整往返：初始关闭；第一次点击面板可见且 aria-expanded=true；第二次点击同一控制器面板隐藏或移除且 aria-expanded=false；面板和 ARIA 在同一轮采样；保留打开态证据。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-disclosure-roundtrip-and-aria.md
regression_tests: packages/parity/src/semantics-e2e.test.js, packages/parity/src/semantics.test.js

id: trap-0011
status: active
surfaces: [css, trace, evidence, budget]
symptom: CSS trace 反复扩大范围、全站扫 CDP，预算耗尽仍没有可执行修复；或把候选规则当成唯一胜者。
cause: 没有停止条件，先 trace 再定位 section/property，把 CDP 候选当 Oracle。
avoid: 先读盒模型和计算值；指名 section/probe、属性、视口或 state 后只追一次；找到明确编辑就停止并重跑 Oracle；候选规则不等于胜者；预算耗尽保留残差。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-css-trace-stop-and-budget.md
regression_tests: packages/parity/src/css-trace.test.js, packages/parity/src/css-trace-cli.test.js

id: trap-0012
status: active
surfaces: [evidence, manifest, artifacts, parity]
symptom: 旧报告或截图被当成新运行；报告 complete=true 但 profile/fixtures 已变；清理 temp 时误删证据。
cause: 证据没有 run manifest 和输入/输出哈希；清理按整个 temp 删除。
avoid: 运行写 temp/runs/<run-id>/manifest.json；读取前校验 runId、输入/输出 SHA-256 和 dirty；无 manifest 或哈希不匹配的证据不进入新结论；清理只删缓存，保留 evidence/log。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-evidence-manifest-and-stale-artifacts.md
regression_tests: packages/parity/src/artifacts.test.js, scripts/audit-artifacts.mjs --self-test, scripts/run-manifest.mjs --self-test

id: trap-0013
status: active
surfaces: [structure, visual, parity]
symptom: 页面结构和 CSS 看起来一致，但桌面和手机整页截图都比目标少或多出固定的十几像素。
cause: 克隆入口缺少 <!doctype html>，浏览器进入 quirks mode；outerHTML 复制不会带上 doctype。
avoid: 入口第一行保留 doctype；不要直接拿 outerHTML 当完整 HTML 文档；修后重跑 Oracle，不改参考图或阈值。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-doctype-and-size-mismatch.md
regression_tests: manual: 真实浏览器整页高度比较

id: trap-0014
status: active
surfaces: [animation, screenshot, parity]
symptom: 同一页反复截图只有固定角落的几十到几百像素差异，重试同一 next 最终 stuck。
cause: 浮动按钮、shine、轮播或 reveal 动画在目标参考和克隆截图时处于不同时间相位。
avoid: 目标与克隆在同一固定时间点暂停动画；优先 animation-play-state:paused + currentTime=0，过渡关闭；不要用 animation:none 丢掉初始/填充状态，也不要靠重试碰相位。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-animation-freeze-and-replicate.md
regression_tests: manual: 目标与克隆同时间点截图比较

id: trap-0015
status: active
surfaces: [screenshot, viewport, parity]
symptom: 整页截图后 strict 像素残差巨大且位置固定；被指认的元素在克隆里"缺失"，但 measure 状态快照显示两侧 opacity/visibility 一致。
cause: screenshotFullPage 拉高视口到整页高度再截图；100vh/min-height:100vh 的页面布局随视口高度变化，截图拍到的是变异后的页面。
avoid: 整页截图只用 fullPage:true（captureBeyondViewport），不改视口尺寸；滚动条由 preparePage 的 CSS 隐藏来兜住宽度。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-aos-vh-screenshot-and-double-highlight.md
regression_tests: manual: 100vh 页面（aos-demo 样本）整页截图前后 scrollHeight 必须一致

id: trap-0016
status: active
surfaces: [html, highlight, parity]
symptom: 克隆与目标 DOM 逐字节一致，但个别代码块文本区域有几十到几百像素的固定色差；跨轮次完全相同。
cause: 目标页捕获的 DOM 已含 highlight.js 高亮完成态；克隆保留 initHighlightingOnLoad() 对已高亮标记二次处理，生成双层嵌套 span 与错位颜色类。
avoid: 克隆入口不要重放运行时一次性变换（高亮、markdown 渲染等）；捕获产物已是终态时删掉对应的 init 调用，或先还原再执行。
first_seen: 2026-11-27
source_lesson: docs/experience/lessons/2026-11-27-aos-vh-screenshot-and-double-highlight.md
regression_tests: manual: 含 hljs 的捕获产物克隆后比较 pre>code 的 innerHTML 不得出现双层 hljs-* 嵌套

id: trap-0017
status: active
surfaces: [measure, visual, sections, fixed-header]
symptom: fixed/sticky 组件（顶栏、浮动按钮）的区块评分与 diff 图对不上；评分很低但该区域几乎没有红色像素，或分数忽高忽低随滚动状态变化。
cause: 区块测量用 rect + scrollY 换算文档坐标；fixed 元素的 rect 相对视口，滚动后坐标被加上 scrollY，评分裁剪到错误区域。整页截图里固定元素渲染在页面顶部。
avoid: 测量区块框时对 position:fixed 元素不加滚动偏移；滚动后 fixed 不进入 captureBeyondViewport 整页截图（滚动状态该区块无像素可评，目标/克隆一致）。sticky 元素保留 rect + scrollY：截图把它渲染在当前卡住位置，与公式一致（已由 section-boxes-e2e.test.js 钉住）。
first_seen: 2026-11-28
source_lesson: docs/experience/lessons/2026-11-28-scrollreveal-fixed-boxes-live-counter-and-raw-first.md
regression_tests: manual: fixed 顶栏页面在 revealed 状态下 section 评分与 diff 红色像素分布一致

id: trap-0018
status: active
surfaces: [animation, live-data, api-mocks, parity]
symptom: 同一处文本区域在多轮比较里残差几十到几百像素且数值每轮变化；放大看是第三方计数（GitHub star、下载量）或实时数据。
cause: 页面运行时请求第三方/自有公开接口获取实时数字，并用定时器动画到目标值；基线只固定了捕获瞬间的值，克隆直连接口则每轮值都不同，状态等待不足则停在动画中间。
avoid: 分析阶段被动捕获公开接口（capture-api）并改写为 /api/mock；mock 值钉到基线捕获时的稳定值并在 manifest 记录 provenance；状态 wait 覆盖动画时长（4s 动画至少 4.5s），改 wait 后重采目标 fixture 保持采样时点一致。
first_seen: 2026-11-28
source_lesson: docs/experience/lessons/2026-11-28-scrollreveal-fixed-boxes-live-counter-and-raw-first.md
regression_tests: manual: 含实时计数的页面 clone-loop 两态零残差且 mock manifest 带 capturedValue/replayValue

id: trap-0019
status: active
surfaces: [capture-html, clone-start, animation, hydration]
symptom: 克隆与目标的结构/状态快照对不齐（元素 className、inline style 或代码高亮与目标 fixture 不同），但页面视觉看起来接近；状态比较报 animation-element-missing 或固定色差。
cause: 用渲染后的 DOM（page.content）当克隆起点，里面烙着一次性变换的终态：SR 的 data-sr-id/inline 样式/hljs 高亮/第三方注入 iframe。克隆再次运行同一运行时脚本时生命周期起点与真站不同，产生二次变换或状态分歧。
avoid: JS 生命周期站（滚动动画、代码高亮、框架 hydration）用原始 HTTP HTML + 资源本地化作为克隆起点，让站点脚本在克隆上首跑；渲染 DOM 只适合静态页面。第三方运行时注入的节点（stripe iframe）从入口清除。
first_seen: 2026-11-28
source_lesson: docs/experience/lessons/2026-11-28-scrollreveal-fixed-boxes-live-counter-and-raw-first.md
regression_tests: manual: 生命周期站的克隆入口 0 个 data-sr-id/hljs 终态标记，load-hidden 等前置类完整

id: trap-0020
status: active
surfaces: [screenshot, capture, slow-network, background-image]
symptom: 目标与克隆 DOM/CSS/图片字节一致，但某些区块的像素残差集中在 CSS 背景图区域，且基线里图片只画了一部分（半解码）；跨轮次稳定复现。
cause: load 事件只保证资源下载完成，不保证大图解码与合成完成；慢站大图（实测 11.5MB PNG / 55s load）在截图时仍处于半绘制状态。waitForImages 只覆盖 <img>，覆盖不到 background-image。
avoid: 慢站采集在 load 之后加绘制稳定等待（双 rAF + 2s settle）；不要用 Image#decode() 预热背景图——会与页面自身缓存竞争，慢站上更差。基线疑似半解码时，用探针在 load 后再等数秒截图对照，确认后再重采基线（仍在分析阶段）。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-slow-images-paint-settle-and-attachment-links.md
regression_tests: manual: 慢站基线在背景图区块与克隆逐像素一致

id: trap-0021
status: active
surfaces: [discovery, browser-pass, attachment]
symptom: 发现结果置信度 limited（browser-page-errors / viewport-incomplete），但失败页是一个 PDF/文档附件；浏览器轮出现 "Download is starting"。
cause: 首页链接里的附件（PDF/Office/压缩包）被当作页面文档进入浏览器轮；对附件 page.goto 会触发下载并报错，拖垮视口置信度。
avoid: 在发现器的统一注册点（ensureRoute）拒绝资源/附件扩展名；浏览器 DOM 链接来源也要经过同一过滤，不能只在 HTML 链接提取处挡。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-slow-images-paint-settle-and-attachment-links.md
regression_tests: packages/parity/src/route-sources.test.js, manual: 含 PDF 链接的站点发现应为 verified 且附件不出现在路由清单

id: trap-0022
status: active
surfaces: [vue, spa, css, vendor, swiper, route-css]
symptom: SPA 化后某个使用第三方组件的页面尺寸/高度异常，但该页 CSS 集合与目标一致；检查发现另一页面的专用 vendor 样式表里有通用选择器（如容器 height:40vw）在生效。
cause: 为了消除路由切换空白帧而静态导入所有页面组件时，每个页面模块 import 的 CSS 都会被打包成全局样式；页面专用样式表里的通用选择器因此对全站生效。
avoid: 页面专用 vendor CSS 用 ?raw 取文本、按路由注入 <style> 并在切换时移除；保持与目标站 head 相同的注入顺序。只有规则只作用于自身组件且不跨页的 vendor CSS 才保持全局。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-vue-spa-route-css-isolation.md
regression_tests: manual: SPA 多页静态导入时，非本页 vendor 通用选择器不影响其他路由

id: trap-0023
status: active
surfaces: [vue, spa, css, scoped, leakage]
symptom: 某个列表/表格页面比目标高固定像素（如每行多 1px），逐元素对比发现字体或间距被另一页面 SFC 的 <style> 改写；目标站只在那个页面加载这段页面级样式。
cause: SFC 的 <style> 默认全局，且静态导入所有页面后多个页面样式同时生效、重复叠加。
avoid: 页面私有规则用 <style scoped> 或并入按路由注入的页面样式；不要依赖裸 <style> 做页面隔离。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-vue-spa-route-css-isolation.md
regression_tests: manual: 页面 SFC 私有规则不泄漏到使用相同选择器的其他页面

id: trap-0024
status: active
surfaces: [vue, whitespace, inline, font-rendering, pixel-diff]
symptom: 多个页面在同一共享区块（页头/页脚）稳定出现十几个像素残差，位置固定在少数几个字形边缘；桌面为 0 或更小，移动端明显；元素 rect 一致，像亚像素相位差。
cause: 目标 HTML 中内联元素之间的换行缩进空白在浏览器里跨内联边界折叠；模板编译器 condense 删除含换行的元素间空白节点后，文本自身的行首空白变成盒内空格，空白归属改变，整行文字亚像素平移。
avoid: 对目标站依赖「盒外折叠空格」的内联排版，在元素间补显式 &#32;，再逐字符比对 getBoundingClientRect 确认归属一致。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-vue-spa-route-css-isolation.md
regression_tests: manual: 共享页脚内联行在 390 视口逐字符位置与目标一致（0 阈值）

id: trap-0025
status: active
surfaces: [map, third-party, live-data, capture, strict]
symptom: 地图页面某一次 strict 比较出现整块矩形空白差异（约占地图面积一截），单独重采同一路由为 0。
cause: 第三方地图瓦片异步创建与重试，采集等待只覆盖截图时已存在的 <img>；单张瓦片请求失败或未就绪就会留白。
avoid: 遇到整块地图空白先单独重采复核，确认是瓦片丢载而不是样式回归；不要把活地图的偶发丢载当作页面问题去改 DOM/CSS。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-vue-spa-route-css-isolation.md
regression_tests: manual: 地图路由首采出现大块空白时，重采可恢复为 0 残差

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
