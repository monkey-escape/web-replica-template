# 真实站 replay 回归

本地 fixture 测不到 Cloudflare、登录墙、超大分页和真实导航。真实站 replay 用同一套 `discover-routes` 逻辑跑公开只读发现，并把结果与预期比较。

## 使用

1. 准备 `tests/parity/profiles/<site-id>.json`，至少包含 `targetBaseUrl`、桌面 1440 / 手机 390 视口和一个入口路由。
2. 复制 `tests/replay/sites.example.json` 为 `tests/replay/sites.json`，填写站点。`sites.json` 属于本地回归清单，不要提交真实客户站点。
3. 运行：

```bash
node scripts/replay-sites.mjs --manifest tests/replay/sites.json
node scripts/replay-sites.mjs --manifest tests/replay/sites.json --json
```

4. 结果写到 `temp/replay/<timestamp>.json`。失败退出 1。

## 期望

```json
{
  "siteId": "northwind",
  "target": "https://www.example.com",
  "maxPages": 50,
  "maxDepth": 3,
  "expect": {
    "complete": true,
    "confidence": "verified",
    "minRoutes": 5,
    "requiredPaths": ["/"]
  }
}
```

- `complete` 默认 true。
- `confidence` 默认 `verified`；已知 bot 墙可以写 `limited`，但报告里的原因仍要人工核对。
- `skippedStaticPages` 必须为 0。
- `requiredPaths` 是清单里必须出现的路由身份。
- `minRoutes` 只防明显退化，不代替人工看来源、排除和 confidence reasons。

replay 不写 `routes.json`、fixtures 或参考图；它只产出 `temp/replay/*.json`。
