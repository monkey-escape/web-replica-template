import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { detectHydration, hydrationLabel } from '@replica/parity/hydration'
import { loadProfile } from '@replica/parity/profile'
import { repoRoot } from '@replica/parity/paths'
import { writeJson } from '@replica/parity/report'
import { rebaseInventoryPaths } from '@replica/parity/route-identity'
import { discoverRouteInventory } from '@replica/parity/routes'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/replay-sites.mjs --manifest tests/replay/sites.json [--json]
  node scripts/replay-sites.mjs --self-test

Manifest:
{
  "sites": [
    {
      "siteId": "northwind",
      "target": "https://www.example.com",
      "expect": {
        "complete": true,
        "confidence": "verified",
        "minRoutes": 10,
        "requiredPaths": ["/"],
        "hydration": "static"
      }
    }
  ]
}

Runs read-only public discovery for each site, using the existing
tests/parity/profiles/<siteId>.json. It does not write routes.json or fixtures.
Results and mismatches go to temp/replay/<timestamp>.json unless --json is used.
A site may set "expect": { "confidence": "limited" } for known bot walls.

"expect.hydration" ("required" | "static" | "partial") additionally fetches the
site root once and checks the hydration classification. Use it to pin the
cross-site regression matrix: sites known to need hydration (Next/Nuxt/React)
expect "required", plain static demos expect "static".`)
}

function checkExpectation(report, expect = {}) {
  const errors = []
  const expectedComplete = expect.complete ?? true
  if (report.complete !== expectedComplete) {
    errors.push(`complete=${report.complete}, expected ${expectedComplete}`)
  }
  const expectedConfidence = expect.confidence ?? 'verified'
  if (report.confidence?.status !== expectedConfidence) {
    errors.push(`confidence=${report.confidence?.status}, expected ${expectedConfidence}`)
  }
  if ((report.confidence?.skippedStaticPages ?? 0) > 0) {
    errors.push(`skippedStaticPages=${report.confidence.skippedStaticPages}`)
  }
  if (Array.isArray(expect.requiredPaths)) {
    for (const path of expect.requiredPaths) {
      if (!report.routes.some((route) => route.path === path)) {
        errors.push(`missing required path ${path}`)
      }
    }
  }
  if (Number.isInteger(expect.minRoutes) && report.routes.length < expect.minRoutes) {
    errors.push(`routes=${report.routes.length}, expected at least ${expect.minRoutes}`)
  }
  return errors
}

// 跨站回归矩阵对 hydration 的核对：分类标签必须与期望一致。
export function checkHydrationExpectation(label, expected) {
  if (expected == null) return []
  if (label !== expected) return [`hydration=${label}, expected ${expected}`]
  return []
}

const BROWSER_ACCEPT =
  'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

async function probeHydration(target) {
  // 只抓一次公开首页做分类，不提交表单，不请求受限路径。
  const response = await fetch(target, {
    headers: { accept: BROWSER_ACCEPT, 'user-agent': BROWSER_UA },
    redirect: 'follow',
  })
  if (!response.ok) throw new Error(`hydration probe HTTP ${response.status}`)
  return detectHydration(await response.text(), {
    headers: {
      server: response.headers.get('server') ?? '',
      'cache-control': response.headers.get('cache-control') ?? '',
    },
  })
}

if (args.help) {
  help()
  process.exit(0)
}

if (args['self-test']) {
  const fake = {
    complete: true,
    confidence: { status: 'verified', skippedStaticPages: 0 },
    routes: [{ path: '/' }, { path: '/about' }],
  }
  if (checkExpectation(fake, { minRoutes: 1, requiredPaths: ['/'] }).length !== 0) {
    throw new Error('valid replay expectation failed')
  }
  if (checkExpectation(fake, { requiredPaths: ['/missing'] }).length === 0) {
    throw new Error('missing path was not detected')
  }
  if (checkExpectation({ ...fake, complete: false }, {}).length === 0) {
    throw new Error('incomplete report was not detected')
  }
  if (checkHydrationExpectation('static', 'static').length !== 0) {
    throw new Error('matching hydration label failed')
  }
  if (checkHydrationExpectation('static', 'required').length === 0) {
    throw new Error('hydration mismatch was not detected')
  }
  if (checkHydrationExpectation('static', null).length !== 0) {
    throw new Error('missing hydration expectation should not fail')
  }
  console.log('replay-sites self-test passed')
  process.exit(0)
}

if (typeof args.manifest !== 'string') {
  help()
  process.exit(1)
}

const manifestFile = resolve(repoRoot, args.manifest)
if (!existsSync(manifestFile)) {
  console.error(`manifest not found: ${manifestFile}`)
  process.exit(1)
}
let manifest
try {
  manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
} catch (error) {
  console.error(`manifest is not valid JSON: ${error.message}`)
  process.exit(1)
}
if (!Array.isArray(manifest.sites) || manifest.sites.length === 0) {
  console.error('manifest.sites must be a non-empty array.')
  process.exit(1)
}

const results = []
for (const site of manifest.sites) {
  if (typeof site?.siteId !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(site.siteId)) {
    results.push({ siteId: site?.siteId ?? null, error: 'invalid siteId' })
    continue
  }
  try {
    const profile = loadProfile(site.siteId, repoRoot)
    // 部署前缀不是路由身份：发现结果按 profile.targetBasePath 归一，
    // 与 discover-routes CLI 和 check-gates 的复算保持一致。
    const report = rebaseInventoryPaths(
      await discoverRouteInventory({
        siteId: site.siteId,
        profile,
        origin: typeof site.target === 'string' ? site.target : profile.targetBaseUrl,
        maxPages: site.maxPages,
        maxDepth: site.maxDepth,
        browser: site.browser !== false,
        browserPolicy: site.browserPolicy ?? 'all',
      }),
      profile.targetBasePath ?? '',
    )
    const errors = checkExpectation(report, site.expect)
    let hydration = null
    if (site.expect?.hydration) {
      try {
        hydration = hydrationLabel(
          await probeHydration(
            typeof site.target === 'string' ? site.target : profile.targetBaseUrl,
          ),
        )
        errors.push(...checkHydrationExpectation(hydration, site.expect.hydration))
      } catch (error) {
        hydration = `probe-failed`
        errors.push(`hydration probe failed: ${error.message}`)
      }
    }
    results.push({
      siteId: site.siteId,
      target: report.target,
      complete: report.complete,
      confidence: report.confidence?.status,
      routes: report.routes.length,
      ...(hydration ? { hydration } : {}),
      errors,
      report,
    })
  } catch (error) {
    results.push({ siteId: site.siteId, error: error.message })
  }
}

const failed = results.filter((item) => item.error || item.errors?.length)
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const output = resolve(repoRoot, 'temp/replay', `${stamp}.json`)
mkdirSync(resolve(repoRoot, 'temp/replay'), { recursive: true })
writeJson(output, { manifest: args.manifest, results })

if (args.json) console.log(JSON.stringify({ output, failed: failed.length, results }, null, 2))
else {
  for (const item of results) {
    if (item.error) console.error(`FAIL ${item.siteId}: ${item.error}`)
    else if (item.errors?.length) console.error(`FAIL ${item.siteId}: ${item.errors.join('; ')}`)
    else
      console.log(
        `PASS ${item.siteId}: ${item.routes} routes, confidence=${item.confidence}${item.hydration ? `, hydration=${item.hydration}` : ''}`,
      )
  }
  console.log(`Wrote ${output}`)
}
process.exit(failed.length === 0 ? 0 : 1)
