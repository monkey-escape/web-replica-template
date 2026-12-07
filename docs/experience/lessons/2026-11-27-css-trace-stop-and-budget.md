# CSS 追踪必须有停止条件

- date: 2026-11-27
- regression_tests: packages/parity/src/css-trace.test.js, packages/parity/src/css-trace-cli.test.js

CSS trace 是定位工具，不是验收器。没有停止条件时，它会把预算耗在宽范围扫描上，最后仍无法说明哪条规则生效。

1. **先读现有证据。** 先看 `sections.json` 的盒模型、`styles/` 的目标和本地计算值。能定位到 section、probe、属性、视口或 state，再考虑 trace。
2. **一次只追一个具名问题。** 调用 `replica_trace_css` 时只给一个 section/probe、一个属性、一个受影响的视口或状态；不要全站扫 CDP，也不要扫所有选择器。
3. **找到可执行编辑就停。** 证据能指出具体声明或条件、并预期某个结果时，停止 trace，修改并重跑 Oracle。只有 fresh report 又点名新的 CSS 残差时才再追。
4. **候选规则不是胜者。** CDP 返回的是候选，可能被继承、layer、container 或同值来源覆盖；没有唯一证明时写候选，不要宣称唯一来源。
5. **预算耗尽要诚实收工。** 保留残差和已采证据，不把“跑过 trace”写成完成。

## 对应陷阱

见 `docs/experience/traps.md` 中的 `trap-0011`。
