# 披露控件只验打开会漏掉收起和 ARIA

- date: 2026-11-27
- regression_tests: packages/parity/src/semantics-e2e.test.js, packages/parity/src/semantics.test.js

菜单、弹层、`details` 或带切换按钮的面板，只有第一次点击变成可见，不代表交互完成。

1. **验收完整往返。** 初始状态应为关闭；第一次点击后同一面板可见，控制器是 `aria-expanded="true"`；第二次点击同一控制器后面板隐藏或移除，`aria-expanded="false"`。只测打开、只测可见性、或两次用不同控制器，都不算通过。
2. **面板和 ARIA 同一采样窗口。** 面板和属性可能异步更新，不能先锁存面板状态再单独等 ARIA，也不能反过来。打开和收起各用一轮条件采样，保留打开态已采集的证据。
3. **显式声明优于推断。** profile 可用 `semanticState.disclosure: true` 强制往返；不要在实现漏写 `aria-expanded` 时静默降级成旧的单击行为。
4. **样式通过不等于交互通过。** Oracle 的 visual/style 阶段过了，仍要按 `next` 的 interactive 项重跑。

真实失败包括：实现把第二次点击固定成打开、`hidden` 切换但 `aria-expanded` 不跟随、打开和 ARIA 时序不同步。

## 对应陷阱

见 `docs/experience/traps.md` 中的 `trap-0010`。
