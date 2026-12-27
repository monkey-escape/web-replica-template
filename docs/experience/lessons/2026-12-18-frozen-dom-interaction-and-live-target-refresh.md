# 2026-12-18 frozen-dom-interaction-and-live-target-refresh

- date: 2026-12-18
- site: Vue SPA 站点（复刻方式通用）
- routes: 多路由 × 双视口，strict 与 adapt 混合

## 发生了什么

这一轮的真实缺陷不是布局，而是「静态像素通过 ≠ 可交付的交互复刻」，以及目标站状态刷新链路里的几处确定性缺口。

### 1. 冻结 DOM 没有事件，静态 clone-loop 全绿但页面点不动

- 现象：截图与结构检查都过，用户打开页面后顶部 tab、卡片、菜单、按钮、弹窗入口全部无响应；只有底部导航和返回被临时写法绑过。
- 原因：基线保真只保存了目标页面的渲染 DOM，而原站的事件监听器、路由跳转、弹窗、toast、表单校验都来自运行时脚本，冻结 DOM 本身不含这些行为。
- 修复：
  - 在页面渲染完成后接入一个手写、分模块的行为层（导航映射、通用 tab/面板、遮罩/弹窗/下拉/toast、mock 登录与表单校验、页面专用规则），按语义和稳定的 `data-replica-*` 标记接线，不改冻结 DOM 的首屏结构。
  - 交互元素保留在可点击区域内；仅在命中测试确实被透明层遮挡时提升层叠，避免把控件移到视口外。
  - profile 增加 `interactionChecks: "required"` 与每条路由的 `checks`，用真实浏览器执行 `click`/`fill`/`goto`/`back`/`press` 以及文本、数量、URL、属性、值断言。
  - `check-gates` 校验交互覆盖和检查格式；`clone-loop` 的交互阶段执行同一批检查；另提供只跑交互断言的快速回归脚本。

### 2. 目标站状态刷新不能只看像素，要同一轮保存 DOM 与参考图

- 现象：目标站登录态页面出现新活动横幅和红点角标，旧冻结 DOM 与基线过期；同一轮里参考图与冻结 HTML 还可能出现奖池数字、动画图标帧不一致。
- 原因：`compare-target` 原先只刷新结构、样式和截图，没有把冻结 HTML 纳入 staging/accept；目标实时脚本的间隔计数器和动画图片继续变化；目标端 <img> 的真实扩展名与内容类型也可能不一致。
- 修复：
  - `compare-target` 同步抓取并接受冻结 HTML；目标抓取安装同源的本地资产回放，使动画图片与本地冻结文件使用同一份字节。
  - 冻结脚本时钟时记录并清理页面加载前已注册的 `setTimeout`/`setInterval`/`requestAnimationFrame`；仅覆盖全局函数不会停止已经排队的回调。
  - 本地媒体服务按文件内容嗅探图片类型（例如 `.avif` 实际是 PNG/JPEG、`.png` 实际是 SVG）。
  - 资产清单按 URL 去重，避免同名资源的多个对象键造成定位歧义；下载失败做有限重试。

### 3. 采集登录态时的会话与账户数据边界

- 现象：登录态页面会带出账户文本；目标站 head 的 PWA manifest data URI 和部分接口 URL 查询串里带有会话/令牌参数。
- 原因：全路由登录态采集如果只在 adapt 路由脱敏，strict 路由仍可能把账户信息和会话标识写进 fixtures。
- 修复：
  - 对全部采集路由统一启用同长度占位脱敏；冻结 HTML 前移除 manifest data URI 并剥离 URL 查询串中的 token/session 类参数；API mock 的 manifest 只保存脱敏后的 URL。
  - 会话只从仓库外环境变量注入，不读取、不打印、不复制 cookie/token。

### 4. 1 像素抗锯齿残差的验收记录

- 现象：只剩个别 route@viewport 在视觉比对中是 1 像素差异；同样的冻结 HTML 在本地静态渲染也复现，而目标 live 渲染匹配基线，DOM、CSSOM、计算样式、资源字节与 MIME、滚动/焦点和 SVG symbol 均一致，属于运行时合成/光栅化历史差异。
- 修复与决定：不重拍参考图、不改全局阈值；将接受策略写入 `.agents/notes/accepted/`，由用户逐条授权后才对具体路由改为 adapt 并设置不高于 1% 的 `visual.maxDiffRatio`。结构完整性仍要求全部通过，不添加 `accepted` 结构豁免。

## 下次开工前要检查的陷阱

无新增陷阱入库；本轮复核过的既有陷阱以 `fixtures/sites/<site-id>/traps-checked.md` 为准。

## 可以删掉的临时代码

无。
