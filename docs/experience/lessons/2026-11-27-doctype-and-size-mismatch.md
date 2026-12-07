# 缺 doctype 会让整页高度差十几像素

- date: 2026-11-27
- regression_tests: manual: 需要真实浏览器截图的整页高度比较

复刻一个纯 HTML 页面时，页面结构和 CSS 看起来完全一致，两个视口却都出现固定高度差，例如 1440x1106 对 1440x1120、390x1883 对 390x1897。

原因是克隆入口缺少 `<!doctype html>`，浏览器进入 quirks mode；行高、盒模型和默认字体度量与目标文档不同。浏览器 `outerHTML` 不包含 doctype，复制 DOM 时很容易漏掉。

修法：入口文件第一行保留 `<!doctype html>`；不要把 `outerHTML` 当成完整文档。修完重新跑 Oracle，不要改参考图或阈值。

## 对应陷阱

见 `docs/experience/traps.md` 中的 `trap-0013`。
