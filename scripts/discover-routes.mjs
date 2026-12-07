import { parseArgs } from '@replica/parity/args'
import { loadProfile } from '@replica/parity/profile'
import { repoRoot, routeUrl } from '@replica/parity/paths'
import { writeJson } from '@replica/parity/report'
import { rebaseInventoryPaths } from '@replica/parity/route-identity'
import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_QUERY_VARIANTS,
  discoverRouteInventory,
  normalizeRoutePath,
  parseSitemap,
  routeInventoryPath,
} from '@replica/parity/routes'

function help() {
  console.log(`Usage:
  node scripts/discover-routes.mjs --self-test
  node scripts/discover-routes.mjs --site <site-id> [--target <origin>] [--max-pages <n>] [--max-depth <n>]
    [--max-query-variants <n>] [--http-concurrency <n>] [--browser-concurrency <n>]
    [--browser-settle <ms>] [--browser-policy <adaptive|all>]
    [--adaptive-min-anchors <n>] [--max-browser-pages <n>] [--no-scroll] [--no-browser]

Public, same-origin, read-only discovery for the route inventory.

Sources:
  - the entry /, the paths in the parity profile, and page links
  - /robots.txt (Sitemap: declarations, Disallow rules) and
    /sitemap.xml, sitemapindex, .xml.gz, and common alternates
  - link rel=canonical/alternate/next/prev, iframe src, GET form action,
    meta refresh
  - same-origin script route tables, Next _buildManifest.js, and source maps
  - a Playwright pass over rendered DOM links and router attributes
    (default on; disable with --no-browser). Pages run concurrently
    (default 4), skip images/media/fonts, block trackers and private
    targets, and scroll for lazy links (up to 4 rounds, stopping when
    height stabilizes). The default policy is all: every fetched page
    runs in the browser. --browser-policy adaptive is a speed mode that
    skips per-page browser work for server-rendered pages with at least
    --adaptive-min-anchors (default 20) anchors, no empty app mount, no
    hash links, and no catch-all shell; check-gates rejects an inventory
    with skipped pages. Browser discovery repeats until no new page is
    found, capped by --max-browser-pages (default max-pages x 10).

Route identity:
  A path route is its pathname plus any significant query. Tracking parameters
  (utm_*, gclid, fbclid, ...) are dropped. A hash route (#/... or #!/...) is
  pathname + fragment and is a separate page. In-page anchors (#team) stay as
  evidence only. Redirects, rel=canonical, and identical content merge into
  aliases instead of duplicate routes.

Safety:
  No login, no form submission, no click navigation. External origins and
  restricted paths (/api/, /requisition, login, cart, checkout) are recorded as
  exclusions, not crawled. Browser requests to restricted paths are aborted.

Output: fixtures/sites/<site-id>/routes.json
The profile is not modified. A later node scripts/check-gates.mjs --site <site-id>
recomputes coverage against the current profile. Sites without routes.json stay
compatible unless the profile sets routeInventory: "required".

Limits default to ${DEFAULT_MAX_PAGES} pages, depth ${DEFAULT_MAX_DEPTH},
${DEFAULT_MAX_QUERY_VARIANTS} significant query variants per pathname,
HTTP concurrency 4, browser concurrency 4, a 30s page timeout, and a
500ms settle after DOM ready. Access errors,
limit truncation, unsupported sitemaps, and unchecked paths are written to the
report; the command exits 1 when the inventory is incomplete or discovery
confidence is limited. A missing sitemap is reported as missing so it is not
mistaken for proof that no routes were omitted.`)
}

function positiveInteger(value, label) {
  if (value === undefined) return undefined
  if (value === true) throw new Error(`${label} needs a value.`)
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`${label} must be a positive integer.`)
  }
  return number
}

function nonNegativeInteger(value, label) {
  if (value === undefined) return undefined
  if (value === true) throw new Error(`${label} needs a value.`)
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0) {
    throw new Error(`${label} must be a non-negative integer.`)
  }
  return number
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  help()
  process.exit(0)
}

if (args['self-test']) {
  const text = help.toString()
  for (const token of [
    '--site',
    '--target',
    'routes.json',
    '--no-browser',
    '--browser-concurrency',
    '--http-concurrency',
    '--browser-policy',
    '--adaptive-min-anchors',
    '--max-browser-pages',
    '--no-scroll',
    'hash route',
  ]) {
    if (!text.includes(token)) throw new Error(`help text must mention ${token}`)
  }
  if (normalizeRoutePath('/a/b?x=1#y') !== '/a/b') {
    throw new Error('in-page fragments and query must not change route identity')
  }
  if (normalizeRoutePath('/#/about') !== '/#/about') {
    throw new Error('hash routes must keep their fragment')
  }
  if (normalizeRoutePath('/#team') !== '/') {
    throw new Error('in-page anchors must stay inside their page')
  }
  const hashUrl = routeUrl('http://127.0.0.1:5173', '/#/about')
  if (!hashUrl.endsWith('/#/about') || hashUrl.includes('%23')) {
    throw new Error(`routeUrl must preserve hash routes, got ${hashUrl}`)
  }
  const index = parseSitemap(
    '<?xml version="1.0"?><sitemapindex><sitemap><loc>https://example.com/a.xml</loc></sitemap></sitemapindex>',
  )
  if (!index.supported || index.locations[0] !== 'https://example.com/a.xml') {
    throw new Error('sitemapindex must be readable')
  }
  const sitemap = parseSitemap(
    '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/a/</loc></url></urlset>',
  )
  if (!sitemap.supported || sitemap.locations[0] !== 'https://example.com/a/') {
    throw new Error('plain XML urlset must be readable')
  }
  console.log('discover-routes self-test passed')
  process.exit(0)
}

if (typeof args.site !== 'string' || args.site.startsWith('--')) {
  help()
  process.exit(1)
}

try {
  if (args.target === true || (typeof args.target === 'string' && args.target.startsWith('--'))) {
    throw new Error('--target needs an http(s) origin value.')
  }
  const maxPages = positiveInteger(args['max-pages'], '--max-pages')
  const maxDepth = nonNegativeInteger(args['max-depth'], '--max-depth')
  const maxQueryVariants = nonNegativeInteger(args['max-query-variants'], '--max-query-variants')
  const httpConcurrency = positiveInteger(args['http-concurrency'], '--http-concurrency')
  const browserConcurrency = positiveInteger(args['browser-concurrency'], '--browser-concurrency')
  const browserSettleMs = nonNegativeInteger(args['browser-settle'], '--browser-settle')
  const adaptiveMinAnchors = nonNegativeInteger(
    args['adaptive-min-anchors'],
    '--adaptive-min-anchors',
  )
  const maxBrowserPages = positiveInteger(args['max-browser-pages'], '--max-browser-pages')
  const browserPolicy = args['browser-policy']
  if (browserPolicy !== undefined && browserPolicy !== 'adaptive' && browserPolicy !== 'all') {
    throw new Error('--browser-policy must be "adaptive" or "all".')
  }
  const profile = loadProfile(args.site, repoRoot)
  const file = routeInventoryPath(args.site, repoRoot)
  const targetBasePath = profile.targetBasePath ?? ''
  const discoveryProfile = profile
  const rawReport = await discoverRouteInventory({
    siteId: args.site,
    profile: discoveryProfile,
    origin: typeof args.target === 'string' ? args.target : profile.targetBaseUrl,
    maxPages: maxPages ?? DEFAULT_MAX_PAGES,
    maxDepth: maxDepth ?? DEFAULT_MAX_DEPTH,
    maxQueryVariants: maxQueryVariants ?? DEFAULT_MAX_QUERY_VARIANTS,
    browser: args['no-browser'] !== true,
    browserConcurrency: browserConcurrency ?? 4,
    browserSettleMs: browserSettleMs ?? 500,
    browserScroll: args['no-scroll'] !== true,
    browserPolicy,
    adaptiveMinAnchors: adaptiveMinAnchors ?? 20,
    maxBrowserPages: maxBrowserPages ?? null,
    httpConcurrency: httpConcurrency ?? 4,
    onProgress: (event) => {
      if (event.kind === 'http' && (event.fetched === 1 || event.fetched % 10 === 0)) {
        console.error(`http fetched ${event.fetched} page(s), ${event.discovered} discovered`)
      }
      if (
        event.kind === 'browser' &&
        (event.index === 1 || event.index % 10 === 0 || event.error)
      ) {
        console.error(
          `browser ${event.index}/${event.total}${event.error ? ` error: ${event.url}` : ''}`,
        )
      }
    },
  })

  const report = rebaseInventoryPaths(rawReport, targetBasePath)
  writeJson(file, report)
  console.log(
    `Discovered ${report.routes.length} paths (${report.excluded.length} excluded, ${report.aliases.length} aliases) from ${report.target}.`,
  )
  console.log(`Wrote ${file}`)
  console.log(
    `complete=${report.complete} confidence=${report.confidence.status} sitemap=${report.sitemap.status} browser=${report.browser.status} fetched=${report.limits.pagesFetched}`,
  )
  if (report.notes.length > 0) {
    for (const note of report.notes) console.log(`note: ${note}`)
  }
  if (report.confidence.reasons.length > 0) {
    console.error('Limited discovery confidence:')
    for (const reason of report.confidence.reasons) {
      console.error(`- ${reason.code}: ${reason.detail}`.trim())
    }
  }
  if (report.incomplete.length > 0) {
    console.error('Incomplete discovery:')
    for (const item of report.incomplete) {
      console.error(`- ${item.kind}: ${item.path ?? item.url ?? ''} ${item.message ?? ''}`.trim())
    }
  }
  if (report.unchecked.length > 0) {
    console.error('Unchecked paths:')
    for (const item of report.unchecked) {
      console.error(`- ${item.reason}: ${item.path}`)
    }
  }
  process.exit(report.complete && report.confidence.status !== 'limited' ? 0 : 1)
} catch (error) {
  console.error(`discover-routes: ${error.message}`)
  process.exit(1)
}
