# 动画清单与复刻

`capture-animations` 读取目标页已加载的 CSSOM 和 Web Animations：

```bash
node scripts/capture-animations.mjs --site <site-id>
node scripts/capture-animations.mjs --site <site-id> --route <name[,name]>
node scripts/capture-animations.mjs --site <site-id> --json
```

写出 `fixtures/sites/<site-id>/animations.json`：

- `@keyframes` 名称和帧声明。
- 带 `animation*` / `transition*` 的规则、selector、class 和 media 条件。
- 当前 `document.getAnimations()`。
- 跨域 stylesheet 的地址（cssRules 不可读，单独列出）。

## 复刻顺序

1. 先按清单复刻 `@keyframes`、时长、delay、easing、iteration、fill-mode、pseudo-element 和 media/container 条件。
2. 用浏览器比较 `animationName`、computed timing、running animations 和伪元素样式。
3. 滚动 reveal 站点在 profile 设置 `revealOnCapture: true`，目标和克隆都先滚动触发最终状态，再冻结截图。
4. 截图/视觉测量时统一冻结：目标与克隆都在同一 fixed time 暂停，而不是让动画相位随机。冻结钩子覆盖 CSS、Web Animations、`window.anime.running` 和 GSAP globalTimeline；库不暴露暂停 API 时记录限制。
5. JS/WAAPI/scroll-driven 动画需要单独记录触发器和状态；CSSOM 清单不会自动证明它们。

## 边界

CSS AST/CSSOM 只能看到声明的动画。看不到：

- JS 定时器、requestAnimationFrame、GSAP/Three.js。
- IntersectionObserver、滚动驱动的 class/变量变化。
- 动态插入的 Web Animations。
- 跨域 stylesheet 内的 keyframes。

这些必须通过浏览器运行时清单和 DOM 状态证据补。
