# DOM、CSS 与源码复用设计复审

更新于 2026-11-27。现场操作见[复刻手册](playbook.md)，当前裁定规则见[Oracle](oracle.md)。

## 推荐设计

用 Playwright 固定路由、视口和交互状态，采集浏览器实际渲染的区块树、几何框和样式值。用 AST 审查本地实现的引用关系、样式声明和 token。遇到难以解释的样式差异，再通过 Chromium CDP 对少量命中节点收集规则。把诊断接入已有 Oracle，由现有 next 字段把可定位的一条差异及证据路径交给 dsh。阶段性改造保留 Vite+ 多页入口及现有像素门禁。修复效率是否提升由本地对照试验决定。

## 仓库与文档对照

| 部分       | 已有行为                                                                                                                                 | 差距                                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 路由覆盖   | [TASK-007](tasks/TASK-007.md) 与 [TASK-009](tasks/TASK-009.md) 管理身份、逐视口发现与覆盖                                                | 沿用 route key。把菜单或弹层当作已发现路由的状态                                                                                                                                                         |
| 结构与交互 | [structure.js](../packages/parity/src/structure.js) 比四组扁平列表。[measure.js](../packages/parity/src/measure.js) 另跑已配置的本地交互 | 扁平列表丢失父子关系、标签角色、可访问名称和控件状态。状态场景需要明确前置、动作及成功断言                                                                                                               |
| 跨页复用   | [components.js](../packages/parity/src/components.js) 验证消费者和同一 realpath 的 include 链                                            | include 与标记使用正则。应解析真实注释与元素属性。[Vite 配置](../apps/web/vite.config.ts) 中未见 include 展开，需要在开发预览和构建产物中分别证明实际渲染                                                |
| 特殊 CSS   | [styles.js](../packages/parity/src/styles.js) 读取属性白名单和子节点探针                                                                 | 样式文件能指出值差。子探针取首个匹配，缺失时跳过。需要报告歧义、缺失及规则来源                                                                                                                           |
| 样式写入   | TASK-009 保护目标更新和参考图入口；TASK-010 保护独立的样式采集入口                                                                       | 手册还调用独立的 [capture-sections.mjs](../scripts/capture-sections.mjs)。TASK-010 已让该入口先收集整轮证据，任一视口导航异常或主文档非 2xx 时不发布并退出 1，旧 `styles/` 与 `sections.json` 保持原字节 |
| 可维护性   | [maintain.js](../packages/parity/src/maintain.js) 使用扩展名筛选、正则、体积及颜色字面量检查                                             | 本地回归确认 TSX 内的远程图片可绕过。后续应区分实际资源引用、注释与示例字符串，标明动态值的覆盖局限                                                                                                      |

本地 Chromium 159 探针确认，同一区块将按钮换成普通文本后，现有结构比较返回零差异。原创 CSS 探针成功读取了 @layer 内 @container 条件下的 :has() 规则、::before 与实际颜色。上述测试验证了现状与接口能力，端到端修复效率尚待比较。

## 技术方案对比

| 方案                         | 可直接证明                                     | 选择                                                                      |
| ---------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------- |
| 整页截图及区块裁剪           | 指定环境下的绘制结果                           | 保留终验，辅助定位视觉残差                                                |
| 序列化 HTML 或全页树编辑距离 | 标签与树差异                                   | 原始快照留作诊断。直接比较会把包装层、生成 ID、框架属性和数据差异带入验收 |
| Playwright DOM 投影与 ARIA   | 区块层次、语义角色、名称和状态                 | 作为结构对照，几何和绘制继续由浏览器测量                                  |
| CDP DOMSnapshot 和 CSS 规则  | Chromium 当前页面的布局、样式值及匹配证据      | 做按需诊断。原始快照字段及临时节点 ID 不进入长期证据契约                  |
| HTML、CSS、TypeScript AST    | 源码声明、引用关系、源位置和受支持的静态表达式 | 查跨页复用、热链及 token。动态渲染、容器尺寸和当前层叠交由浏览器判定      |

依据为 [WHATWG HTML 解析](https://html.spec.whatwg.org/multipage/parsing.html)、[Playwright ARIA 快照](https://playwright.dev/docs/aria-snapshots)、[CDP DOMSnapshot](https://chromedevtools.github.io/devtools-protocol/tot/DOMSnapshot/) 和 [Playwright CDP 会话](https://playwright.dev/docs/api/class-browsercontext#browser-context-new-cdp-session)。CDP 会话限 Chromium。

## 区块结构与组件复用

1. 复用路由身份、sections.json 和桌面、手机配置。用 routeKey、viewport、state、sectionId 对齐证据，必要时追加 frame。结构证据保留层次、兄弟顺序、标题级别、交互角色、名称和状态，以及列表、表格与表单关联。
2. 先用显式区块映射和语义锚点，再用父子关系、顺序和可见状态缩小范围。零个或多个候选分别报告缺失或歧义。保留 class、生成 ID 和装饰包装层作诊断线索，门禁只约束有语义、布局或交互意义的差异。区分隐藏与缺失，报告封闭 Shadow DOM 和跨域 frame 的证据局限。
3. 用有序语义签名提出跨页候选。数据槽位、变体、状态及行为一致后，再核对源文件引用链与运行时出现。同样的视觉效果可由不同组件实现，复用验收须提交引用和渲染证据。
4. 首轮选原创站首页、详情页和一类移动菜单或弹层。每个状态写明起点、动作、成功断言、视口及采集条件。固定浏览器版本、语言、时区、设备配置和字体加载方式。

## AST 的使用顺序

- **HTML** 优先评估 parse5。把实际元素属性、有效 include 注释、script 字符串和 template 内容分开。用源位置定位文件和行列，复用现有路径隔离、realpath 和循环检查。组件门禁同时检查声明、可达引用与运行时渲染。优先采用当前项目能构建的组织方式，确需 partial 展开时再设计一处 Vite 集成。 [parse5 源位置选项](https://parse5.js.org/interfaces/parse5.ParserOptions.html)
- **CSS** 第一版只读，优先评估 CSSTree。它可解析选择器、值、变量调用和规则条件，便于追踪来源。若后续主要任务是保留格式的代码修改，再比较 PostCSS 的源码位置、raws 和转换能力。新语法无法解析时保留原文和位置。 [CSSTree](https://github.com/csstree/csstree) · [PostCSS API](https://postcss.org/api/)
- **JS、TS、JSX、TSX** 使用 TypeScript Compiler API 的 createSourceFile 和遍历能力定位 import、JSX 属性、静态模板与已支持的 DOM 资源调用。跨文件符号解析再启用 Program。动态资源路径只在可证明时裁定，并用本地浏览器请求补证。当前多页 HTML 优先，JSX 或 TSX 的框架引用按实际消费者扩展。 [TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)

## 特殊 CSS 与证据可信度

- 从已有区块探针出发，对发生差异的节点、属性和状态抓取 CDP。保留实际属性值、盒模型、候选声明、来源范围及相关 layer、media、container、scope、伪元素、变量链和继承路径。源证据使用样式表内容摘要、源位置和场景键。生成样式有已验证的 sourcemap 时再指到原文件。
- CSS.getMatchedStylesForNode 返回候选，命中规则也可能被覆盖。多个规则可能产生同一个值。区分 observed、candidate 和 confirmed。若需确认因果，在隔离页改变一个明确因素、复测预期差异并复位；有歧义时列出候选。据此判断同视口下容器尺寸不同、变量在祖先被重定义或伪元素遗漏等问题。 [CDP CSS](https://chromedevtools.github.io/devtools-protocol/tot/CSS/) · [Chromium DevTools 属性状态实现](https://chromium.googlesource.com/devtools/devtools-frontend/+/acb1cd660f54d897bd589131e4b082d8a4a39405/front_end/core/sdk/CSSMatchedStyles.ts) · [W3C CSS Cascade](https://www.w3.org/TR/css-cascade/) · [CSSOM resolved values](https://www.w3.org/TR/cssom-1/#resolved-values) · [CSS 容器查询](https://www.w3.org/TR/css-contain-3/#container-queries)
- Oracle 给 dsh 的最小证据为路由、视口、状态、区块、节点、属性、现值、预期及文件位置。详细数据按需留在本地证据目录。目标证据的接受与本地实测仍走各自入口。

## 实施和比较顺序

| 次序 | dsh 任务边界                                                          | 正反验收                                                                                                       |
| ---- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 1    | 对齐独立样式采集的主文档检查、整轮完整性与发布。保留局部 --route 合并 | 桌面内容变化且手机 503 时，错误页报告视口和状态，旧结构及样式字节不变。恢复后可发布                            |
| 2    | 复用 capture 和 measure，增加区块语义树和一种明确交互状态             | 无语义包装变化应通过。按钮变文本、标题层级错误、表单关联缺失、手机菜单失败及候选重复分别被定位                 |
| 3    | 先验证 HTML partial 的源码 AST、可达链和构建产物                      | 两页使用同一实际渲染的 partial 通过。注释伪标记、script 字符串、复制块和未展开 include 不能获证                |
| 4    | 按需追踪 CSS 残差，首批覆盖容器、layer、伪元素和变量                  | 同视口不同容器有准确的候选来源。规则命中但被覆盖，以及不同规则算出同值的情况保留歧义。原有像素门禁继续验证输出 |

同一个本地原创多页站比较三组。A 为当前 Oracle，B 增加语义 DOM，C 在 B 上加入 AST 与按需 CDP。冻结模型、起始代码、预算、参考图、路由与状态矩阵、浏览器版本和视口。使用同一组已知缺陷与独立验收标准，多次复跑并调整执行顺序。记录通过率、误报漏报、首轮定位命中率、修复轮数、耗时、证据体积与采集开销。用构建产物和源码引用链共同验证复用。
