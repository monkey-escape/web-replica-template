# 2026-12-07 vue-spa-route-css-isolation

- date: 2026-12-07
- site: trial-site（公开静态站，Vue 3 SPA 复刻）
- routes: 19 条导航路由 × 1440/390 双视口，strict，最终 38 张全部通过

## 发生了什么

复刻站从多页静态 HTML 迁移到 Vue 3 SPA（vue-router，静态导入全部页面以消除切换空白帧）后，出现四类只在 SPA 下暴露的回归，另有一次格式化触发的可维护性失败。除地图瓦片为运行时偶发外均已修复，最终 38 张截图全部通过（`ready_for_review`）。

### 1. 页面专用样式表被全局打包，污染使用同一库的页面

- 现象：history 手机端轮播容器与幻灯片塌到 156px，目标 495px；桌面整页高 +22px。
- 原因：所有页面组件被静态导入（为了消除异步路由块的空白帧），每个页面模块里 import 的 CSS 都被 Vite 注入成全局样式。首页专用的 vendor 样式表包含通用选择器 `.swiper-container{height:40vw}`，在 390 视口正好是 156px；Swiper 3 的 `.swiper-slide{height:100%}` 又跟着容器高度塌陷。
- 修复：页面专用 vendor CSS 不再走构建期 import；用 `?raw` 取文本，在 `router.beforeEach` 按路由注入 `<style data-page-asset>`，路由切换时统一移除。注入顺序对齐目标站 head：外域 link → 页面样式 → 页面内联 style。只作用于特定组件、规则不跨页的 vendor CSS（如 swiper.min.css）可以保持全局。

### 2. 页面 SFC 的 `<style>` 默认全局

- 现象：辅料表格在桌面和手机都比目标高 15px；逐行对比发现首列字体 16px vs 目标 15px，1.31px/行 × 11 行。
- 原因：两个产品页 SFC 各写了一份 `.basic-table tr td:nth-of-type(1){font-size:16px}`（目标站是页面级 `<style>`）。SPA 里两个 style 块都全局生效并且重复叠加，泄漏到其它使用 `.basic-table` 的页面。
- 修复：页面私有规则改用 `<style scoped>`（只有本组件模板内的元素带 data-v），或并入按路由注入的页面样式。不要用裸 `<style>` 做页面隔离。

### 3. 模板编译器的空白折叠改变内联空格归属，造成亚像素字形差

- 现象：手机端 18 条路由稳定 15 像素残差（阈值 0.1），位置固定在页脚备案行；桌面为 0。逐像素看只有两个小簇，不像整行偏移。
- 原因：页脚图片与链接之间原本是换行缩进空白，Vue `whitespace: 'condense'` 把含换行的元素间空白节点删掉；链接文本自身的行首空白被压成一个空格并留在链接盒内。目标站里这个空格在链接盒外（行内空白跨边界折叠）。结果整行文字亚像素相位偏移约 0.02px，只在两个字形边缘超过阈值。
- 修复：图片与链接之间补显式 `&#32;`（实体不会被模板编译器折叠），空格回到链接盒外，逐字符 x 与目标完全一致，残差归零。

### 4. 第三方地图瓦片偶发丢载会让 strict 偶发失败

- 现象：contact 手机端一次 3.9% 像素差，重采同一路由为 0；差异区域是地图上一块空白矩形，即单张瓦片未加载。
- 处理：地图是运行时活数据，采集等待只覆盖已有 `<img>`，瓦片是异步创建/重试的；重采可恢复。遇到整块地图空白先单独重采确认，不要当作样式回归去改页面。

### 5. 格式化会把接近上限的表格页推过行数门槛

- 现象：clone-loop 的 maintainability 阶段报 `ProductAPage.vue: 1326 lines (limit 1200)`；页面是一张 158 行的静态登记表，格式化前刚好低于上限。
- 原因：表格逐行写在 SFC 模板里，每个 `<tr>` 展开后约 8 行，格式化重新排版后越过 1200 行上限。
- 修复：把行数据抽到独立数据模块（一行一条、制表符分隔），模板用 `v-for` 渲染。渲染后的行数、单元格类型、rowspan/hidden 属性与改造前一致，表格高度与整页高度不变。不要抬 maintainability 上限，也不要把大表格硬拆成多个纯 markup partial。

## 下次开工前要检查的陷阱

```yaml
id: trap-0022
status: active
surfaces: [vue, spa, css, vendor, swiper, route-css]
symptom: SPA 化后某个使用第三方组件的页面尺寸/高度异常，但该页 CSS 集合与目标一致；检查发现另一页面的专用 vendor 样式表里有通用选择器（如容器 height:40vw）在生效。
cause: 为了消除路由切换空白帧而静态导入所有页面组件时，每个页面模块 import 的 CSS 都会被打包成全局样式；页面专用样式表里的通用选择器因此对全站生效。
avoid: 页面专用 vendor CSS 用 ?raw 取文本、按路由注入 <style> 并在切换时移除；保持与目标站 head 相同的注入顺序。只有规则只作用于自身组件且不跨页的 vendor CSS 才保持全局。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-vue-spa-route-css-isolation.md
regression_tests: manual: SPA 多页静态导入时，非本页 vendor 通用选择器不影响其他路由
```

```yaml
id: trap-0023
status: active
surfaces: [vue, spa, css, scoped, leakage]
symptom: 某个列表/表格页面比目标高固定像素（如每行多 1px），逐元素对比发现字体或间距被另一页面 SFC 的 <style> 改写；目标站只在那个页面加载这段页面级样式。
cause: SFC 的 <style> 默认全局，且静态导入所有页面后多个页面样式同时生效、重复叠加。
avoid: 页面私有规则用 <style scoped> 或并入按路由注入的页面样式；不要依赖裸 <style> 做页面隔离。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-vue-spa-route-css-isolation.md
regression_tests: manual: 页面 SFC 私有规则不泄漏到使用相同选择器的其他页面
```

```yaml
id: trap-0024
status: active
surfaces: [vue, whitespace, inline, font-rendering, pixel-diff]
symptom: 多个页面在同一共享区块（页头/页脚）稳定出现十几个像素残差，位置固定在少数几个字形边缘；桌面为 0 或更小，移动端明显；元素 rect 一致，像亚像素相位差。
cause: 目标 HTML 中内联元素之间的换行缩进空白在浏览器里跨内联边界折叠；模板编译器 condense 删除含换行的元素间空白节点后，文本自身的行首空白变成盒内空格，空白归属改变，整行文字亚像素平移。
avoid: 对目标站依赖「盒外折叠空格」的内联排版，在元素间补显式 &#32;，再逐字符比对 getBoundingClientRect 确认归属一致。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-vue-spa-route-css-isolation.md
regression_tests: manual: 共享页脚内联行在 390 视口逐字符位置与目标一致（0 阈值）
```

```yaml
id: trap-0025
status: active
surfaces: [map, third-party, live-data, capture, strict]
symptom: 地图页面某一次 strict 比较出现整块矩形空白差异（约占地图面积一截），单独重采同一路由为 0。
cause: 第三方地图瓦片异步创建与重试，采集等待只覆盖截图时已存在的 <img>；单张瓦片请求失败或未就绪就会留白。
avoid: 遇到整块地图空白先单独重采复核，确认是瓦片丢载而不是样式回归；不要把活地图的偶发丢载当作页面问题去改 DOM/CSS。
first_seen: 2026-12-07
source_lesson: docs/experience/lessons/2026-12-07-vue-spa-route-css-isolation.md
regression_tests: manual: 地图路由首采出现大块空白时，重采可恢复为 0 残差
```

## 可以删掉的临时代码

本轮的 `/tmp` 探针与 `temp/` 截图不属于仓库，`pnpm recap --apply-clean` 会清理 `temp/` 缓存；仓库内没有新增临时代码。
