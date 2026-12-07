import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { withBrowser, newPage } from '@replica/parity/browser'
import { checkContract } from '@replica/parity/contract'
import { loadProfile } from '@replica/parity/profile'
import { repoRoot } from '@replica/parity/paths'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/check-contract.mjs --site <site-id> [--target <origin>] [--clone <origin>]
    [--route <name[,name]>] [--json]
  node scripts/check-contract.mjs --self-test

Double-run HTTP contract for the profile routes. It requests the same path and
query from the target and clone, follows same-origin redirects, and compares:
  - status code
  - final pathname + search
  - content-type family (html/json/xml/text/other)

It does not replace visuals, structure, or interaction acceptance. Results go
to temp/contract/<site-id>.json; exit 1 on any mismatch.`)
}

function routeFilter(value) {
  if (value == null || value === true) return null
  const names = String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return names.length ? new Set(names) : null
}

if (args.help) {
  help()
  process.exit(0)
}

if (args['self-test']) {
  const fetchImpl = async (url) => {
    const path = new URL(String(url)).pathname
    return new Response('<html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html', 'x-path': path },
    })
  }
  const result = await checkContract({
    routes: [{ name: 'home', path: '/' }],
    targetOrigin: 'https://target.example',
    cloneOrigin: 'http://127.0.0.1:5173',
    fetchImpl,
  })
  if (!result.ok || result.results.length !== 1) throw new Error('contract self-test failed')
  console.log('check-contract self-test passed')
  process.exit(0)
}

if (typeof args.site !== 'string') {
  help()
  process.exit(1)
}

const profile = loadProfile(args.site, repoRoot)
const targetOrigin = typeof args.target === 'string' ? args.target : profile.targetBaseUrl
const cloneOrigin = typeof args.clone === 'string' ? args.clone : profile.baseUrl
if (!targetOrigin) {
  console.error('No target origin. Set profile.targetBaseUrl or pass --target <origin>.')
  process.exit(1)
}
const filter = routeFilter(args.route)
const routes = profile.routes.filter((route) => !filter || filter.has(route.name))
const contractOptions = {
  routes,
  targetOrigin,
  cloneOrigin,
  targetBasePath: profile.targetBasePath ?? '',
  cloneBasePath: profile.cloneBasePath ?? '',
  targetTrailingSlash: profile.trailingSlash ?? 'preserve',
  cloneTrailingSlash: profile.trailingSlash ?? 'preserve',
}
// Vue/SPA 克隆的标题在客户端设置；titleMode=runtime 时用浏览器读运行时标题。
const result =
  profile.contract?.titleMode === 'runtime'
    ? await withBrowser(async (browser) => {
        const page = await newPage(browser, profile.viewports[0])
        const resolveTitle = async (url) => {
          try {
            await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
            return await page.title()
          } catch {
            return null
          }
        }
        return checkContract({ ...contractOptions, cloneTitle: resolveTitle })
      })
    : await checkContract(contractOptions)
const output = resolve(repoRoot, 'temp/contract', `${args.site}.json`)
mkdirSync(resolve(repoRoot, 'temp/contract'), { recursive: true })
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`)

if (args.json) console.log(JSON.stringify(result, null, 2))
else {
  for (const item of result.results) {
    console.error(
      `${item.pass ? 'PASS' : 'FAIL'} ${item.name} ${item.path}${item.pass ? '' : `: ${item.errors.join('; ')}`}`,
    )
  }
  console.log(`Wrote ${output}`)
}
process.exit(result.ok ? 0 : 1)
