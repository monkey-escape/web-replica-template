#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { detectHydration, hydrationLabel } from '@replica/parity/hydration'
import { loadProfile } from '@replica/parity/profile'
import { repoRoot, routeUrl } from '@replica/parity/paths'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/check-hydration.mjs --site <site-id> [--route <name[,name]>]
    [--fail-on-required] [--json]

Fetches target HTML for profile routes and records whether the page needs a
framework runtime. next/nuxt/react shells are required; Astro capo is advisory.
This is evidence, not a pixel gate. Results go to fixtures/sites/<site-id>/hydration.json.`)
}

if (args.help || typeof args.site !== 'string') {
  help()
  process.exit(args.help ? 0 : 1)
}

const profile = loadProfile(args.site, repoRoot)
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
if (!profile.targetBaseUrl) {
  console.error('No targetBaseUrl in profile.')
  process.exit(1)
}

const results = []
for (const route of routes) {
  const url = routeUrl(
    profile.targetBaseUrl,
    route.path,
    profile.targetBasePath ?? '',
    profile.trailingSlash ?? 'preserve',
  )
  try {
    const response = await fetch(url, {
      headers: { accept: 'text/html,application/xhtml+xml' },
      redirect: 'follow',
    })
    const html = await response.text()
    results.push({
      route: route.name,
      path: route.path,
      targetUrl: url,
      status: response.status,
      finalUrl: response.url,
      ...detectHydration(html, {
        headers: {
          server: response.headers.get('server'),
          'cache-control': response.headers.get('cache-control'),
        },
      }),
    })
  } catch (error) {
    results.push({
      route: route.name,
      path: route.path,
      targetUrl: url,
      error: error.message,
    })
  }
}

const output = {
  siteId: args.site,
  targetBaseUrl: profile.targetBaseUrl,
  capturedAt: new Date().toISOString(),
  routes: results,
}
const file = resolve(repoRoot, 'fixtures/sites', args.site, 'hydration.json')
mkdirSync(resolve(repoRoot, 'fixtures/sites', args.site), { recursive: true })
writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`)

if (args.json) {
  console.log(JSON.stringify(output, null, 2))
} else {
  for (const result of results) {
    console.error(
      `${result.route}: ${result.error ? `error ${result.error}` : `${hydrationLabel(result)}${result.required ? ' (required)' : ''}`}`,
    )
  }
  console.log(`Wrote ${file}`)
}

const required = results.filter((result) => result.required)
if (args['fail-on-required'] && required.length > 0) process.exit(1)
