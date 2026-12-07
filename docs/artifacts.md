# 测试与任务产物治理

适用范围：`temp/` 下的评测、任务工作区、浏览器证据，以及 `fixtures/sites/` 里被门禁消费的档案。`temp/` 已被 gitignore，不提交；但本地体积、保留期和来源仍要管理。

## 分类

| 类别        | 例子                                                                                     | 处理                                                   |
| ----------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| evidence    | `temp/clone-loop/*/report.json`、`actual/`、`diff/` PNG、结构/样式 JSON、provenance 摘要 | 保留；审查、复盘和失败复现依赖它                       |
| log         | `*.log`、`*.jsonl`、`*.sha`、其他 JSON/text                                              | 保留到任务结束；可压缩，不自动删                       |
| workspace   | `temp/<task>/*-workspace/` 里的源码树                                                    | 任务结束后删除或归档；不参与内容审查                   |
| cache       | `temp/**/node_modules`、`dist`、`.wrangler`、`.vite`、`.turbo`                           | 随时可删；`audit-artifacts --apply-clean` 只处理这一类 |
| secret-risk | `.env`、`wrangler.local.jsonc`、`deploy.local.jsonc`、私钥、credentials                  | 不共享、不提交；任务结束前手删或轮换                   |

判定以 `packages/parity/src/artifacts.js` 的 `classifyArtifactPath` 为准。

## 运行清单

新任务/评测在 `temp/runs/<run-id>/manifest.json` 写一份清单，至少包含：

```json
{
  "runId": "2026-11-27T05-12-00Z-task-019",
  "task": "TASK-019",
  "command": "node scripts/clone-loop.mjs --site copper-switch",
  "exitCode": 0,
  "startedAt": "2026-11-27T05:12:00Z",
  "finishedAt": "2026-11-27T05:18:30Z",
  "commit": "b94e38e",
  "dirty": true,
  "inputs": [{ "path": "tests/parity/profiles/copper-switch.json", "sha256": "..." }],
  "outputs": [
    { "path": "temp/clone-loop/copper-switch/report.json", "kind": "evidence", "sha256": "..." }
  ],
  "retainUntil": "2026-12-11"
}
```

证据读取方必须同时检查：`runId` 存在、输入/输出哈希匹配、`dirty` 与当前工作树状态一致。`recap-daily` 已把没有 manifest 或哈希不匹配的 `complete: true` 报告排除在完整日志之外；旧报告可以查看，但不能当成新运行的等价证据。

## 写运行清单

```bash
node scripts/run-manifest.mjs --task TASK-019 \
  --command "node scripts/clone-loop.mjs --site copper-switch" \
  --exit-code 0 \
  --input tests/parity/profiles/copper-switch.json \
  --output temp/clone-loop/copper-switch/report.json
```

写入 `temp/runs/<run-id>/manifest.json`，包含 commit、dirty、命令、退出码和输入/输出哈希。它记录来源，不是验收结果。

## 审计与清理

```bash
node scripts/audit-artifacts.mjs                 # 分类体积、顶层大项、敏感文件名
node scripts/audit-artifacts.mjs --json          # 机器输出
node scripts/audit-artifacts.mjs --apply-clean   # 只删 temp 缓存目录
node scripts/audit-artifacts.mjs --apply-clean --purge-workspaces
```

`--apply-clean` 不删除 evidence、log 或 `temp/clone-loop` 里的截图；`--purge-workspaces` 额外删除目录名是 `workspace` 或 `*-workspace` 的源码副本，使用前先确认任务已结束。

`node scripts/recap-daily.mjs --apply-clean` 同理：只删腐烂文件、`.bak` / `.orig` / `.obsolete.*` 和 temp 缓存。

## 工作区策略

不要在 temp 里复制整个仓库和 `node_modules`。推荐：

```bash
git worktree add --detach temp/ws/<task> HEAD
# 在 worktree 内按需 pnpm install --offline；或把根 node_modules 以符号链接共享
```

至少要做到：复制前排除 `node_modules`、`dist`、`.wrangler`；任务结束后用 `git worktree remove` 或删除目录。当前历史产物里每个 workspace 约 600MB，主要是重复的 `node_modules`。

## 测试产物

- 单测必须写 `mkdtempSync(join(tmpdir(), ...))` 并在 `finally` 清理；不要在仓库根写临时文件。
- CLI 证据写到 `temp/`；报告、截图、diff 和日志都带来源路径。
- 浏览器失败先保留 `actual/` 与 `diff/`，修绿后再由人工或清理脚本处理。
- 共享截图、日志、HTML 前检查是否含目标站账号、token、cookie 或未公开内容；仓库只提交模板自己的材料。

## 推荐流程

1. 运行前写 manifest 或至少记录 run id、commit、命令。
2. 任务结束运行 `audit-artifacts`，确认 evidence 与 secret-risk。
3. 删除 cache；确认不再复现后再删 workspace。
4. 复盘只引用有完整 manifest 或 `complete: true` 的 evidence。
