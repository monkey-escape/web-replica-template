#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { captureAnimationStates } from '@replica/parity/animation-state'
import { freezeMotion, navigateWithFallback, newPage, withBrowser } from '@replica/parity/browser'
import { loadProfile } from '@replica/parity/profile'
import { repoRoot, routeUrl } from '@replica/parity/paths'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/capture-animation-states.mjs --site <site-id> [--route <name[,name]>]
    [--screenshots] [--json]

Reads profile.animationStates and captures each deterministic state:
  - scrollY top/bottom/number
  - animation time via CSS/WAAPI/anime/GSAP seek
  - wait for reveal/observer work
  - computed opacity/visibility/transform and running animations

Writes fixtures/sites/<site-id>/animation-states.json. Screenshots are optional
and go to temp/animation-states/<site-id>/.`)
}

if (args.help || typeof args.site !== 'string') {
  help()
  process.exit(args.help ? 0 : 1)
}

const profile = loadProfile(args.site, repoRoot)
if (!Array.isArray(profile.animationStates) || profile.animationStates.length === 0) {
  console.error('Profile has no animationStates. Add a deterministic state list first.')
  process.exit(1)
}
const filter = args.route
  ? new Set(
      String(args.route)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    )
  : null
const routes = profile.routes.filter((route) => !filter || filter.has(route.name))
if (routes.length === 0) {
  console.error('No profile routes selected.')
  process.exit(1)
}

const output = await withBrowser(async (browser) => {
  const all = []
  for (const viewport of profile.viewports) {
    for (const route of routes) {
      const page = await newPage(browser, viewport)
      try {
        const url = routeUrl(
          profile.targetBaseUrl,
          route.path,
          profile.targetBasePath ?? '',
          profile.trailingSlash ?? 'preserve',
        )
        await navigateWithFallback(page, url, { timeout: 30000 })
        await page.evaluate(async () => {
          await document.fonts?.ready
        })
        await freezeMotion(page)
        const states = await captureAnimationStates(page, { states: profile.animationStates })
        all.push({
          route: route.name,
          path: route.path,
          viewport: viewport.name,
          targetUrl: url,
          ...states,
        })
        if (args.screenshots) {
          const dir = resolve(repoRoot, 'temp/animation-states', args.site)
          mkdirSync(dir, { recursive: true })
          for (const state of states.states) {
            await page.screenshot({
              path: resolve(dir, `${route.name}.${viewport.name}.${state.name}.png`),
              fullPage: true,
            })
          }
        }
      } finally {
        await page.close()
      }
    }
  }
  return {
    siteId: args.site,
    targetBaseUrl: profile.targetBaseUrl,
    capturedAt: new Date().toISOString(),
    routes: all,
  }
})

const file = resolve(repoRoot, 'fixtures/sites', args.site, 'animation-states.json')
// 新样本站可能还没有 fixtures 目录；先建目录再写证据。
mkdirSync(resolve(repoRoot, 'fixtures/sites', args.site), { recursive: true })
writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`)
if (args.json) console.log(JSON.stringify(output, null, 2))
else {
  for (const route of output.routes) {
    console.error(
      `${route.route}@${route.viewport}: ${route.states.map((state) => state.name).join(', ')}`,
    )
  }
  console.log(`Wrote ${file}`)
}
