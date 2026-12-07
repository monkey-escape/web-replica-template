#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { splitHtmlBlocks } from '@replica/parity/html-split'
import { buildAssetUrlIndex, localizeAssetUrls } from '@replica/parity/asset-localize'
import { newPage, withBrowser } from '@replica/parity/browser'
import { prepareTargetPage } from '@replica/parity/capture'
import { loadProfile } from '@replica/parity/profile'
import { assertSiteId, repoRoot } from '@replica/parity/paths'
import { targetRouteUrl } from '@replica/parity/target'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/capture-html.mjs --site <site-id> [--route <name[,name]>]
    [--out <dir>] [--write-clone --clone-root <dir>] [--force] [--json]

Captures rendered target HTML after fonts/reveal preparation, writes it under
fixtures/sites/<site-id>/html/<route>.html, and optionally creates a clone HTML
entry plus parse5-split partials under the clone root.

The splitter only cuts body-level header/footer and outermost main sections; it
preserves source whitespace. With --write-clone, resource URLs that map to
downloaded assets (fixtures/sites/<site-id>/assets/manifest.json) are rewritten
to /media/<site-id>/<key> before splitting. Unmapped target-origin URLs stay
hotlinked on purpose and are reported so you can add them to the manifest and
run capture-assets; check-gates runtime closure will keep rejecting apps/web
until they are localized.`)
}

function selectedRouteNames(value) {
  if (value == null || value === true) return null
  return new Set(
    String(value)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  )
}

function safeUnder(root, target, label) {
  const full = resolve(root, target)
  const rel = relative(root, full)
  if (rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith(`../`)) {
    throw new Error(`${label} must stay inside ${root}.`)
  }
  return full
}

if (args['self-test']) {
  const sample =
    '<body><header>H</header><main><section><pre>.desktop</pre><pre>.mobile</pre></section><section>S</section></main><footer>F</footer></body>'
  const split = splitHtmlBlocks(sample, { prefix: 'self' })
  if (split.blocks.length !== 4 || !split.blocks[1].source.includes('.desktop')) {
    throw new Error('capture-html splitter self-test failed')
  }
  if (!split.html.includes('include:partials/self-section-1.html')) {
    throw new Error('capture-html include self-test failed')
  }
  // 本地化自检：命中映射改写为 /media，未命中的目标 URL 保留并计数。
  const index = buildAssetUrlIndex([{ key: 'mark.svg', url: 'https://target.test/img/mark.svg' }])
  const withAssets =
    '<body><main><section><img src="https://target.test/img/mark.svg"><img src="/img/missing.webp"><a href="/about">x</a></section></main></body>'
  const localized = localizeAssetUrls(withAssets, {
    index,
    baseUrl: 'https://target.test/home',
    mediaPrefix: '/media/self',
    fileExists: () => true,
  })
  if (
    !localized.html.includes('src="/media/self/mark.svg"') ||
    !localized.html.includes('src="/img/missing.webp"') ||
    !localized.html.includes('href="/about"')
  ) {
    throw new Error('capture-html localization self-test failed')
  }
  if (localized.counts.rewritten !== 1 || localized.counts.unmapped !== 1) {
    throw new Error(`capture-html localization counts wrong: ${JSON.stringify(localized.counts)}`)
  }
  console.log('capture-html self-test passed')
  process.exit(0)
}

if (args.help || typeof args.site !== 'string') {
  help()
  process.exit(args.help ? 0 : 1)
}
assertSiteId(args.site)
const profile = loadProfile(args.site, repoRoot)
if (!profile.targetBaseUrl) throw new Error('Profile has no targetBaseUrl.')

const filter = selectedRouteNames(args.route)
const routes = profile.routes.filter((route) => !filter || filter.has(route.name))
if (routes.length === 0) throw new Error('No profile routes selected.')
const outRoot = safeUnder(repoRoot, String(args.out ?? `fixtures/sites/${args.site}/html`), '--out')
const cloneRoot = args['write-clone']
  ? safeUnder(repoRoot, String(args['clone-root'] ?? 'apps/web'), '--clone-root')
  : null
if (cloneRoot && !args.force) {
  for (const route of routes) {
    const target = cloneEntryPath(cloneRoot, route)
    if (existsSync(target)) {
      throw new Error(`${target} exists; pass --force to replace it.`)
    }
  }
}

function cloneEntryPath(root, route) {
  if (route.path === '/' || route.path === '') return resolve(root, 'index.html')
  const clean = route.path.replace(/^\/+|\/+$/g, '')
  return resolve(root, clean, 'index.html')
}

// 资源映射只认已经收进 manifest 的公开资源；manifest 缺失时明确提示。
const assetsRoot = resolve(repoRoot, `fixtures/sites/${args.site}/assets`)
const manifestFile = join(assetsRoot, 'manifest.json')
const assetIndex =
  args['write-clone'] && existsSync(manifestFile)
    ? buildAssetUrlIndex(JSON.parse(readFileSync(manifestFile, 'utf8')).items ?? [])
    : null
const fileExists = (key) => existsSync(join(assetsRoot, key))

const results = await withBrowser(async (browser) => {
  const captured = []
  for (const viewport of profile.viewports) {
    const page = await newPage(browser, viewport)
    try {
      for (const route of routes) {
        const url = targetRouteUrl(
          profile.targetBaseUrl,
          route.path,
          profile.targetBasePath ?? '',
          profile.trailingSlash ?? 'preserve',
        )
        await prepareTargetPage(page, url, { reveal: profile.revealOnCapture === true })
        const html = await page.content()
        const rawFile = resolve(outRoot, `${route.name}.${viewport.name}.html`)
        mkdirSync(dirname(rawFile), { recursive: true })
        writeFileSync(rawFile, html)

        let split = null
        let localization = null
        if (cloneRoot && viewport.name === profile.viewports[0].name) {
          const entry = cloneEntryPath(cloneRoot, route)
          const partialDir = resolve(cloneRoot, 'partials')
          // 先把命中的资源 URL 改写成 /media，再切段；未命中的目标 URL 保留并计数。
          const localized = localizeAssetUrls(html, {
            index: assetIndex,
            baseUrl: page.url(),
            mediaPrefix: `/media/${args.site}`,
            fileExists,
          })
          localization = localized.counts
          split = splitHtmlBlocks(localized.html, {
            prefix: route.name,
            tags: ['header', 'footer', 'section'],
          })
          mkdirSync(partialDir, { recursive: true })
          for (const block of split.blocks) {
            writeFileSync(resolve(partialDir, block.include), block.source)
          }
          mkdirSync(dirname(entry), { recursive: true })
          writeFileSync(entry, split.html)
        }
        captured.push({
          route: route.name,
          viewport: viewport.name,
          targetUrl: url,
          finalUrl: page.url(),
          rawFile,
          bytes: html.length,
          localization,
          split: split
            ? {
                entry: cloneRoot ? cloneEntryPath(cloneRoot, route) : null,
                blocks: split.blocks.length,
                blockFiles: split.blocks.map((block) => block.include),
              }
            : null,
        })
      }
    } finally {
      await page.close()
    }
  }
  return {
    siteId: args.site,
    targetBaseUrl: profile.targetBaseUrl,
    capturedAt: new Date().toISOString(),
    routes: captured,
  }
})

if (args.json) console.log(JSON.stringify(results, null, 2))
else {
  for (const item of results.routes) {
    const counts = item.localization
    const localized = counts
      ? ` localized=${counts.rewritten} missing=${counts.missing} unmapped=${counts.unmapped} external=${counts.external}`
      : ''
    console.error(
      `${item.route}@${item.viewport}: ${item.bytes}B${item.split ? ` -> ${item.split.blocks} partial(s)` : ''}${localized}`,
    )
    for (const url of counts?.details.unmapped ?? []) {
      console.error(
        `  unmapped target asset (add to assets/manifest.json, run capture-assets): ${url}`,
      )
    }
    for (const url of counts?.details.missing ?? []) {
      console.error(`  mapped but file missing on disk: ${url}`)
    }
  }
  console.log(
    `Wrote raw HTML under ${outRoot}${cloneRoot ? `; clone HTML under ${cloneRoot}` : ''}`,
  )
  if (cloneRoot) {
    console.log(
      'Clone entries are auto-registered in vite.config.ts multi-page discovery (apps/web/**/index.html).',
    )
  }
  if (!assetIndex && cloneRoot) {
    console.error(
      'No assets manifest found; target-origin refs are listed as unmapped above. Add them to fixtures/sites/<site-id>/assets/manifest.json and run capture-assets.',
    )
  }
}
