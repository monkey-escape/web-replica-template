# example 的陷阱核对

核对日期：2026-11-22。

读过 `docs/experience/traps.md` 和 `docs/experience/lessons/`。当前陷阱库有 active 条目，example 是模板骨架，不涉及目标站媒体、动画或拦截层：

- `trap-0001` next/image 格式协商：example 只用本地 `mark.svg`，没有 next/image，不适用。
- `trap-0002` 截图落在 CSS 过渡中间：example 的参考图仍按稳定的 `screenshots/README.md` 流程生成，不在本占位页使用外部动画。
- `trap-0003` 共享顶栏轮播相位：example 没有轮播顶栏，不适用。
- `trap-0004` 年龄层或其他拦截遮罩：example 没有拦截层，不适用。
- `trap-0005` 全页截图把滚动条算进宽度：占位参考图按档案视口生成，不适用。
- `trap-0006` 视口外控件无法点击：example 没有移到视口外的交互控件，不适用。
- `trap-0007` 感知通过不等于精确像素 1:1：循环仍记录精确残差；不要把感知通过写成像素差为 0。
- `trap-0008` 双 DOM / 视口专用组件标记：example 没有桌面和手机两套 DOM，不适用。
- `trap-0009` 把 targetSelector 用在克隆 DOM 上：example 的区块选择器只服务本页骨架，不适用。
- `trap-0010` 披露控件只验打开：example 没有菜单或弹层交互，不适用。
- `trap-0011` CSS 追踪无停止条件：example 只做模板骨架测量，不涉及现场 trace，不适用。
- `trap-0012` 无 manifest 的旧证据：example 不使用历史验收报告，不适用。
- `trap-0013` 缺 doctype 导致高度差：example 入口包含 doctype。
- `trap-0014` 动画相位导致固定角落像素差：example 无动画。
- `trap-0015` 拉高视口截图改变 100vh 布局：example 无 100vh 区块，且截图已统一走 `fullPage:true`，不适用。
- `trap-0016` 对已高亮产物二次跑 highlight.js：example 无 hljs 代码块，不适用。
- `trap-0017` fixed 元素滚动测框加 scrollY：example 无 fixed 区块，不适用。
- `trap-0018` 第三方实时计数：example 无实时数据组件，不适用。
- `trap-0019` 渲染 DOM 当克隆起点烙进终态：example 是静态骨架、无运行时变换，不适用。
- `trap-0020` 慢站背景图半解码：example 只有本地小图标，无慢速大背景图，不适用。
- `trap-0021` 附件被当页面：example 没有 PDF/Office 附件下载链接，不适用。
- `trap-0022` 页面专用 vendor CSS 全局泄漏：example 是静态骨架、无 SPA 路由，不适用。
- `trap-0023` 页面 SFC `<style>` 全局泄漏：example 不使用 Vue SFC，不适用。
- `trap-0024` 模板空白折叠改变内联空格归属：example 不经过模板编译器，不适用。
- `trap-0025` 第三方地图瓦片偶发丢载：example 没有第三方地图，不适用。

真正开始克隆一个站点时，把每一个 active 陷阱的 id 写进新的 `traps-checked.md`，并写明它在这个站点上会不会碰到。
