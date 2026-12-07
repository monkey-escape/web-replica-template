# TASK-008 · 修复 API TypeScript build

## 目标

让仓库根 `pnpm build` 通过。`apps/api` 的 `tsc -p tsconfig.json` 在既有代码上报错，阻塞整仓构建；不改变 API 行为。

## 问题

- 测试文件用 `./api-mocks.ts` / `./media.ts` 导入，NodeNext 构建不接受 `.ts` 扩展。
- `loadManifest` 返回 `{ items?: ManifestItem[] }`，和声明的 `{ items: ManifestItem[] }` 不一致。
- Hono `c.req.param('siteId')` 类型为 `string | undefined`，直接传给要求 `string` 的函数。
- `c.body(Buffer, status)` 不匹配 Hono 的 `Data`；`status` 也需要收窄成 `ContentfulStatusCode`。

## 改动

- `apps/api/tsconfig.json`：构建排除 `src/**/*.test.ts`，测试继续由 `tsx --test` 执行。
- `apps/api/src/api-mocks.test.ts`、`media.test.ts`：改 `.js` 扩展导入，符合 NodeNext。
- `apps/api/src/api-mocks.ts`：manifest 返回收窄；`siteId` 缺失时 404；响应体转 `Uint8Array`；status 收窄为 `ContentfulStatusCode`。
- `apps/api/src/media.ts`：`siteId` 缺失时 404。

## 验收

- `pnpm --filter @replica/api exec tsc -p tsconfig.json --noEmit` 退出 0。
- `pnpm --filter @replica/api exec tsx --test src/media.test.ts src/api-mocks.test.ts` 5/5 通过。
- `pnpm build` 退出 0。
- `pnpm test` 通过；`vp check` 对改动文件 0 错误。

## 执行回执

- 任务：TASK-008 / 修复 API TypeScript build
- 状态：Completed
- 验证：
  - `tsc -p tsconfig.json --noEmit`：退出 0。
  - API 测试：5/5 通过。
  - `pnpm build`：退出 0（shared、API、web 全部产出）。
  - `pnpm test`：152 Node + 5 API，全部通过；`vp check` 对 4 个改动文件 0 错误。
- 遗留风险：无；未运行真实 Worker 部署。
