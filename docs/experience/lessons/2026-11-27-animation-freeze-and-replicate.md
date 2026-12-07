# 动画要复刻，截图要冻结

- date: 2026-11-27
- regression_tests: manual: 需要目标与克隆同时间点截图比较

动画不是只靠截图碰运气。两类工作分开：

1. **复刻**：读 CSSOM/@keyframes 和运行时 `document.getAnimations()`，记录 selector/class、时长、delay、easing、iteration、fill-mode、pseudo-element 和 media/container 条件。JS/WAAPI/scroll 驱动另记触发器。
2. **验收**：目标采集和克隆测量都把动画暂停到同一固定时间点，再截图。直接 `animation:none` 会丢掉初始/填充状态，可能改变布局；优先 `animation-play-state:paused` + `currentTime=0`，过渡关闭。

失败模式：浮动按钮的 shine/旋转动画让固定角落出现 10–547 像素随机差异；连续重试同一 `next` 会触发 stuck，应先统一冻结。

## 对应证据

动画清单命令：`node scripts/capture-animations.mjs --site <site-id>`。
