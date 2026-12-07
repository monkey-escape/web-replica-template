import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { captureAnimations, summarizeAnimations } from '@replica/parity/animations'
import { navigateWithFallback, newPage, withBrowser } from '@replica/parity/browser'
import { loadProfile } from '@replica/parity/profile'
import { repoRoot, routeUrl } from '@replica/parity/paths'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/capture-animations.mjs --site <site-id> [--target <origin>] [--route <name[,name]>]
  node scripts/capture-animations.mjs --self-test

Reads the public target page's CSSOM and Web Animations and writes
fixtures/sites/<site-id>/animations.json:
  - @keyframes names and frame declarations
  - rules carrying animation/transition declarations, selectors, classes, media
  - currently running animations
  - cross-origin stylesheets whose cssRules are not readable

This is an evidence inventory, not a gate. It does not modify the page.`)
}

function filterValue(value) {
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
  const summary = summarizeAnimations({
    keyframes: [{ name: 'bob' }],
    rules: [{ selector: ['.float-shine'] }],
    running: [],
    externalSheets: ['https://fonts.googleapis.com/css2'],
  })
  if (summary.keyframes !== 1 || summary.rules !== 1 || summary.running !== 0) {
    throw new Error('animation summary self-test failed')
  }
  console.log('capture-animations self-test passed')
  process.exit(0)
}

if (typeof args.site !== 'string') {
  help()
  process.exit(1)
}

const profile = loadProfile(args.site, repoRoot)
const target = typeof args.target === 'string' ? args.target : profile.targetBaseUrl
if (!target) {
  console.error('No target origin. Set profile.targetBaseUrl or pass --target <origin>.')
  process.exit(1)
}
const filter = filterValue(args.route)
const routes = profile.routes.filter((route) => !filter || filter.has(route.name))
if (routes.length === 0) {
  console.error('No profile routes selected.')
  process.exit(1)
}

const result = await withBrowser(async (browser) => {
  const page = await newPage(browser, profile.viewports?.[0] ?? { width: 1440, height: 900 })
  const captures = []
  for (const route of routes) {
    const url = routeUrl(
      target,
      route.path,
      profile.targetBasePath ?? '',
      profile.trailingSlash ?? 'preserve',
    )
    await navigateWithFallback(page, url, { timeout: 30000 })
    const inventory = await captureAnimations(page)
    captures.push({ route: route.name, path: route.path, targetUrl: url, ...inventory })
  }
  return { siteId: args.site, target, capturedAt: new Date().toISOString(), routes: captures }
})

const file = resolve(repoRoot, 'fixtures/sites', args.site, 'animations.json')
mkdirSync(resolve(repoRoot, 'fixtures/sites', args.site), { recursive: true })
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`)
if (args.json) console.log(JSON.stringify(result, null, 2))
else {
  for (const route of result.routes) {
    console.error(
      `${route.route}: ${JSON.stringify(summarizeAnimations(route))}${route.externalSheets.length ? ' (external css rules unreadable)' : ''}`,
    )
  }
  console.log(`Wrote ${file}`)
}
