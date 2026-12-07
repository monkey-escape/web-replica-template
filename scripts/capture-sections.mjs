import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import {
  assertTargetOrigin,
  buildCaptureFailure,
  buildStylesFixture,
  buildTargetCaptureReport,
  documentResponseFailure,
  isBlockedTargetPath,
  isSuccessfulDocumentStatus,
  candidateTargetSelectors,
  mergeCaptureSummary,
  mergeCapturedSections,
  normalizeStylesFixture,
  prepareTargetPage,
  readPageHeadings,
  resolveTargetSection,
  targetRouteUrl,
} from '@replica/parity/capture'
import { loadProfile } from '@replica/parity/profile'
import { repoRoot, routeUrl } from '@replica/parity/paths'
import {
  captureTargetSemantics,
  parseAriaSnapshot,
  diffSemanticNodes,
  semanticsPath,
  semanticStatesForViewport,
} from '@replica/parity/semantics'
import {
  isSectionPresentOnViewport,
  loadSectionsDocument,
  sectionsFor,
  discoverSections,
} from '@replica/parity/sections'
import {
  STYLE_KEYS,
  readComputedStyles,
  readSectionStyles,
  stylesPath,
} from '@replica/parity/styles'

function help() {
  console.log(`Usage:
  node scripts/capture-sections.mjs --self-test
  node scripts/capture-sections.mjs --site <site-id> --from-target [--target <origin>] [--route <name>]
  node scripts/capture-sections.mjs --site <site-id> --from-clone

--from-target opens the live target origin (profile.targetBaseUrl or --target).
It is GET-only on public pages. An age-gate may be dismissed. It will not log
in, open /api/ or /requisition, or submit forms. Target boxes and computed
styles land in fixtures/sites/<site-id>/styles/<route>.<viewport>.json, and
targetSelector / boxes are merged into fixtures/sites/<site-id>/sections.json
without overwriting clone-side selector fields. All selected route@viewport
evidence is collected before anything is published: a navigation error or a
non-2xx main document response fails the round, leaves existing fixtures and
sections.json byte-for-byte unchanged, writes a failed summary under temp, and
exits non-zero.

sections.json may declare viewport-specific hints (targetSelectors,
targetHeadings, targetTexts, viewports, absentViewports) so desktop and
mobile layouts can bind independently. Optional styleProbes capture child
computed styles (for example an h1) relative to the section root, not just
the container. See docs/oracle.md.

When the profile opts in with semanticDom, the same target round also records
browser ARIA evidence for each planned visible section under
fixtures/sites/<site-id>/semantics/<route>.<viewport>.<state>.json. One
optional route.semanticState click scenario records the before/after state.
Missing or multiple matches are reported, never guessed.

--route merges new route@viewport rows into temp/clone-loop/<site-id>/target-capture.json
instead of replacing the whole summary.

--from-clone reads the running clone (profile.baseUrl) and writes clone-side
boxes and styles under temp/clone-loop/<site-id>/clone-styles/. It does not
overwrite target fixtures in fixtures/sites/<site-id>/styles/.

This script does not rewrite baselines.`)
}

function routeFilter(value) {
  if (value == null || value === true) return null
  const names = String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return names.length ? new Set(names) : null
}

function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

function writeJson(file, value) {
  writeText(file, jsonText(value))
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function styleEvidenceHash(fixture) {
  // 排除 capturedAt 等易变字段，便于与上一轮已发布 fixture 比较样式值。
  return sha256(JSON.stringify({ sections: fixture.sections, missing: fixture.missing }))
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  help()
  process.exit(0)
}

if (args['self-test']) {
  const { document } = loadSectionsDocument('example')
  const home = sectionsFor(document, 'home', 'desktop')
  if (!home.some((item) => item.id === 'hero' && item.selector.includes('hero'))) {
    throw new Error('example sections.json must list the home hero')
  }

  const text = help.toString()
  if (
    !text.includes('--from-target') ||
    !text.includes('fixtures/sites/') ||
    !text.includes('styles/')
  ) {
    throw new Error('help text must document --from-target and the styles fixture path')
  }
  if (isBlockedTargetPath('/api/secret') !== true || isBlockedTargetPath('/requisition') !== true) {
    throw new Error('blocked target paths must include /api/ and /requisition')
  }
  if (isBlockedTargetPath('/account') !== false || isBlockedTargetPath('/catalog/') !== false) {
    throw new Error('public account and catalog paths must stay allowed')
  }
  assertTargetOrigin('https://www.peptidewholesalers.com')
  const fixture = normalizeStylesFixture(
    buildStylesFixture({
      source: 'target',
      origin: 'https://www.example.com',
      siteId: 'example',
      route: 'home',
      viewport: { name: 'desktop', width: 1440, height: 900 },
      captures: [
        {
          id: 'hero',
          selector: "[data-component='hero']",
          styles: { color: 'rgb(0, 0, 0)' },
          box: { x: 0, y: 0, width: 10, height: 10 },
        },
      ],
      missing: [],
    }),
  )
  if (fixture.styleMap.hero.color !== 'rgb(0, 0, 0)' || fixture.source !== 'target') {
    throw new Error('target styles fixture must normalize to a style map')
  }
  const merged = mergeCapturedSections(
    { home: { desktop: [{ id: 'hero', selector: "[data-component='hero']" }] } },
    'home',
    'desktop',
    [
      {
        id: 'hero',
        targetSelector: 'section:nth-of-type(1)',
        box: { x: 1, y: 2, width: 3, height: 4 },
      },
    ],
  )
  const hero = merged.home.desktop[0]
  if (
    hero.selector !== "[data-component='hero']" ||
    hero.targetSelector !== 'section:nth-of-type(1)'
  ) {
    throw new Error('merge must keep the clone selector and add targetSelector')
  }
  if (
    isSectionPresentOnViewport(
      { id: 'band', selector: 'section', viewports: ['mobile'] },
      'desktop',
    ) !== false
  ) {
    throw new Error('viewports must skip a section on other breakpoints')
  }
  const hinted = sectionsFor(
    {
      home: [
        {
          id: 'hero',
          selector: "[data-component='hero']",
          targetSelectors: { desktop: 'header.hero', mobile: 'section.mhero' },
          styleProbes: [{ id: 'heading', selector: 'h1' }],
        },
      ],
    },
    'home',
    'mobile',
  )
  if (hinted[0].targetSelector !== 'section.mhero' || hinted[0].styleProbes[0].id !== 'heading') {
    throw new Error('viewport targetSelectors and styleProbes must resolve in sectionsFor')
  }
  const selectors = candidateTargetSelectors(
    {
      id: 'hero',
      selector: "[data-component='hero']",
      targetSelectors: { desktop: 'header.hero' },
    },
    'desktop',
  )
  if (selectors[0] !== 'header.hero') {
    throw new Error('viewport-specific targetSelectors must be tried first')
  }
  const semanticNodes = parseAriaSnapshot(
    '- banner:\n  - button "Menu" [expanded=false]\n- main:\n  - heading "Welcome" [level=1]',
  )
  if (semanticNodes[1]?.children?.[0]?.states?.includes('level=1') !== true) {
    throw new Error('ARIA snapshots must preserve heading levels')
  }
  const roleDiff = diffSemanticNodes(
    [{ role: 'button', name: 'Menu', states: [], text: null, children: [] }],
    [{ role: 'text', name: null, states: [], text: 'Menu', children: [] }],
    { section: 'header' },
  )
  if (roleDiff[0]?.kind !== 'semantic-role' || roleDiff[0]?.section !== 'header') {
    throw new Error('semantic diffs must name the section and the changed role')
  }
  const stateProfile = {
    semanticDom: { enabled: true },
    routes: [],
  }
  const stateRoute = {
    semanticState: {
      name: 'menu-open',
      viewports: ['mobile'],
      target: { selector: '#menu-toggle', expect: { selector: '#menu-panel' } },
      local: { selector: '#menu-toggle', expect: { selector: '#menu-panel' } },
    },
  }
  if (
    semanticStatesForViewport(stateProfile, stateRoute, 'desktop').length !== 1 ||
    semanticStatesForViewport(stateProfile, stateRoute, 'mobile').length !== 2
  ) {
    throw new Error('semanticState viewports must filter the click state')
  }
  const mergedSummary = mergeCaptureSummary(
    {
      siteId: 'demo',
      origin: 'https://example.com',
      summary: [
        { route: 'home', viewport: 'desktop', captured: 1, missing: [] },
        { route: 'catalog', viewport: 'desktop', captured: 2, missing: [] },
      ],
    },
    {
      siteId: 'demo',
      origin: 'https://example.com',
      summary: [{ route: 'home', viewport: 'desktop', captured: 4, missing: ['x'] }],
    },
    { merge: true },
  )
  const homeRow = mergedSummary.summary.find(
    (item) => item.route === 'home' && item.viewport === 'desktop',
  )
  const catalogRow = mergedSummary.summary.find((item) => item.route === 'catalog')
  if (
    homeRow?.captured !== 4 ||
    catalogRow?.captured !== 2 ||
    !text.includes('target-capture.json')
  ) {
    throw new Error('--route must merge target-capture.json instead of replacing the whole summary')
  }
  const probeFixture = normalizeStylesFixture(
    buildStylesFixture({
      source: 'target',
      origin: 'https://www.example.com',
      siteId: 'example',
      route: 'home',
      viewport: { name: 'desktop', width: 1440, height: 900 },
      captures: [
        {
          id: 'hero',
          selector: "[data-component='hero']",
          styles: { 'font-size': '16px' },
          probes: { heading: { selector: 'h1', styles: { 'font-size': '48px' } } },
        },
      ],
    }),
  )
  if (probeFixture.probeMap.hero.heading['font-size'] !== '48px') {
    throw new Error('style probes must land in the styles fixture probe map')
  }
  if (isSuccessfulDocumentStatus(503) || !isSuccessfulDocumentStatus(200)) {
    throw new Error('only 2xx main document responses may publish target section styles')
  }
  const responseFailure = documentResponseFailure({
    route: 'home',
    viewport: 'mobile',
    response: { status: () => 503 },
    requestUrl: 'https://www.example.com/',
    finalUrl: 'https://www.example.com/',
  })
  if (responseFailure?.status !== 503 || responseFailure.route !== 'home') {
    throw new Error('a 503 main document response must produce a capture failure')
  }
  if (
    documentResponseFailure({
      route: 'home',
      viewport: 'desktop',
      response: { status: () => 200 },
      requestUrl: 'https://www.example.com/',
      finalUrl: 'https://www.example.com/',
    }) !== null
  ) {
    throw new Error('a 200 main document response must not fail the capture round')
  }
  const failedRound = buildTargetCaptureReport({
    existing: { summary: [{ route: 'catalog', viewport: 'desktop', captured: 2, missing: [] }] },
    siteId: 'demo',
    origin: 'https://www.example.com',
    summary: [{ route: 'home', viewport: 'desktop', captured: 1, missing: [], stylesHash: 'abc' }],
    failures: [responseFailure],
  })
  if (
    failedRound.status !== 'failed' ||
    failedRound.published !== false ||
    failedRound.complete !== false ||
    failedRound.summary.length !== 1 ||
    failedRound.previousSummary?.[0]?.route !== 'catalog' ||
    failedRound.failures?.[0]?.status !== 503
  ) {
    throw new Error(
      'a failed round must not publish or merge historical summary rows as current evidence',
    )
  }
  console.log('capture-sections self-test passed')
  process.exit(0)
}

const fromTarget = args['from-target'] === true
const fromClone = args['from-clone'] === true
if (fromTarget === fromClone || typeof args.site !== 'string') {
  help()
  process.exit(1)
}

const siteId = args.site
const root = repoRoot
const profile = loadProfile(siteId, root)
const filter = routeFilter(args.route)
const { newPage, preparePage, withBrowser } = await import('@replica/parity/browser')

if (fromTarget) {
  const origin = assertTargetOrigin(args.target ?? profile.targetBaseUrl, 'target URL')
  let { document, file } = loadSectionsDocument(siteId, root)
  document = document ?? {}
  const summary = []
  const failures = []
  // 整轮先收集；任一失败就丢弃本次待发布内容，不触碰旧 fixtures。
  const pending = []

  await withBrowser(async (browser) => {
    for (const viewport of profile.viewports) {
      const page = await newPage(browser, viewport)
      try {
        for (const route of profile.routes) {
          if (filter && !filter.has(route.name)) continue
          if (isBlockedTargetPath(route.path)) {
            summary.push({ route: route.name, viewport: viewport.name, skipped: 'blocked-path' })
            console.log(`skipped ${route.name}@${viewport.name}: blocked path ${route.path}`)
            continue
          }
          const url = targetRouteUrl(
            origin,
            route.path,
            profile.targetBasePath ?? '',
            profile.trailingSlash ?? 'preserve',
          )
          let response
          try {
            response = await prepareTargetPage(page, url, {
              reveal: profile.revealOnCapture === true,
            })
          } catch (error) {
            const failure = buildCaptureFailure({
              kind: 'navigation-error',
              route: route.name,
              viewport: viewport.name,
              requestUrl: url,
              finalUrl: page.url() || null,
              message: error.message,
            })
            failures.push(failure)
            console.error(
              `failed ${route.name}@${viewport.name}: navigation error ${error.message} (${url})`,
            )
            continue
          }
          const finalUrl = page.url() || url
          const failure = documentResponseFailure({
            route: route.name,
            viewport: viewport.name,
            response,
            requestUrl: url,
            finalUrl,
          })
          if (failure) {
            failures.push(failure)
            console.error(
              `failed ${route.name}@${viewport.name}: HTTP ${failure.status ?? 'none'} (${url} -> ${finalUrl})`,
            )
            continue
          }
          const headings = await readPageHeadings(page)
          const planned = sectionsFor(document, route.name, viewport.name)
          const captures = []
          const missing = []
          for (const section of planned) {
            const resolved = await resolveTargetSection(page, section, headings, viewport.name)
            if (resolved.skipped || resolved.absent) continue
            if (resolved.missing) {
              missing.push(section.id)
              captures.push(resolved)
              continue
            }
            const tree = await readSectionStyles(page, [resolved], STYLE_KEYS)
            const recorded = tree[resolved.id] ?? { styles: {}, probes: {} }
            captures.push({
              ...resolved,
              styles: recorded.styles ?? {},
              probes: recorded.probes ?? {},
            })
          }
          const fixture = buildStylesFixture({
            source: 'target',
            origin,
            siteId,
            route: route.name,
            viewport,
            captures: captures.filter((item) => !item.missing),
            missing,
          })
          let semantics = []
          let semanticStates = []
          try {
            semanticStates = semanticStatesForViewport(profile, route, viewport.name)
          } catch (error) {
            failures.push(
              buildCaptureFailure({
                kind: 'semantic-config',
                route: route.name,
                viewport: viewport.name,
                requestUrl: url,
                finalUrl,
                message: error.message,
              }),
            )
            console.error(
              `failed ${route.name}@${viewport.name}: semantic config ${error.message} (${url})`,
            )
          }
          if (planned.length > 0) {
            for (const state of semanticStates) {
              try {
                const semanticFixture = await captureTargetSemantics(page, {
                  siteId,
                  origin,
                  route: route.name,
                  viewport,
                  sections: planned,
                  state,
                })
                const semanticOut = semanticsPath(
                  siteId,
                  route.name,
                  viewport.name,
                  state.name,
                  root,
                )
                pending.push({ file: semanticOut, content: jsonText(semanticFixture) })
                if (
                  semanticFixture.missing.length > 0 ||
                  semanticFixture.ambiguous.length > 0 ||
                  semanticFixture.errors.length > 0
                ) {
                  console.warn(
                    `semantic ${route.name}@${viewport.name} ${state.name}: missing=${semanticFixture.missing.join(',') || '-'} ambiguous=${semanticFixture.ambiguous.join(',') || '-'} errors=${semanticFixture.errors.map((item) => item.id).join(',') || '-'}`,
                  )
                }
                semantics.push({
                  state: state.name,
                  file: semanticOut,
                  sections: Object.keys(semanticFixture.sections),
                  missing: semanticFixture.missing,
                  ambiguous: semanticFixture.ambiguous,
                  hidden: semanticFixture.hidden,
                  errors: semanticFixture.errors,
                  sectionsHash: semanticFixture.sectionsHash,
                })
              } catch (error) {
                failures.push(
                  buildCaptureFailure({
                    kind: 'semantic-state',
                    route: route.name,
                    viewport: viewport.name,
                    requestUrl: url,
                    finalUrl: page.url() || finalUrl,
                    message: error.message,
                  }),
                )
                console.error(
                  `failed ${route.name}@${viewport.name}: semantic capture ${error.message} (${url})`,
                )
                break
              }
            }
          }
          const out = stylesPath(siteId, route.name, viewport.name, root)
          const content = jsonText(fixture)
          pending.push({ file: out, content })
          document = mergeCapturedSections(document, route.name, viewport.name, captures)
          summary.push({
            route: route.name,
            viewport: viewport.name,
            captured: captures.filter((item) => !item.missing).length,
            missing,
            file: out,
            url,
            stylesHash: styleEvidenceHash(fixture),
            ...(semantics.length ? { semantics } : {}),
          })
          console.log(
            `captured ${route.name}@${viewport.name} from ${url} (${fixture.missing.length} missing)`,
          )
        }
      } finally {
        await page.close()
      }
    }
  })

  const report = resolve(root, 'temp/clone-loop', siteId, 'target-capture.json')
  let previous = null
  if (existsSync(report)) {
    try {
      previous = JSON.parse(readFileSync(report, 'utf8'))
    } catch {
      previous = null
    }
  }
  const payload = buildTargetCaptureReport({
    existing: previous,
    siteId,
    origin,
    summary,
    failures,
    merge: Boolean(filter),
  })
  if (failures.length > 0) {
    writeJson(report, payload)
    console.error(
      `Capture round failed: ${failures.length} route@viewport failure(s); no styles or sections.json were published.`,
    )
    console.error(`Existing target fixtures were left unchanged. Failure summary: ${report}`)
    process.exit(1)
  }
  for (const item of pending) writeText(item.file, item.content)
  writeJson(file, document)
  writeJson(report, payload)
  console.log(`Wrote target styles under fixtures/sites/${siteId}/styles/`)
  console.log(`Merged target boxes into ${file}`)
  console.log(`Capture summary: ${report}`)
  process.exit(0)
}

const summary = []
await withBrowser(async (browser) => {
  for (const viewport of profile.viewports) {
    const page = await newPage(browser, viewport)
    try {
      for (const route of profile.routes) {
        if (filter && !filter.has(route.name)) continue
        await preparePage(
          page,
          routeUrl(
            profile.baseUrl,
            route.path,
            profile.cloneBasePath ?? '',
            profile.trailingSlash ?? 'preserve',
          ),
        )
        const planned = sectionsFor(
          loadSectionsDocument(siteId, root).document,
          route.name,
          viewport.name,
        )
        const items = planned.length ? planned : await discoverSections(page)
        const styles = await readComputedStyles(page, items, STYLE_KEYS)
        const captures = items.map((item) => ({
          ...item,
          styles: styles[item.id] ?? {},
          box: item.box ?? null,
        }))
        const fixture = buildStylesFixture({
          source: 'clone',
          origin: profile.baseUrl,
          siteId,
          route: route.name,
          viewport,
          captures,
        })
        const out = resolve(
          root,
          'temp/clone-loop',
          siteId,
          'clone-styles',
          `${route.name}.${viewport.name}.json`,
        )
        writeJson(out, fixture)
        summary.push({ route: route.name, viewport: viewport.name, file: out })
        console.log(`captured clone ${route.name}@${viewport.name} -> ${out}`)
      }
    } finally {
      await page.close()
    }
  }
})

const report = resolve(root, 'temp/clone-loop', siteId, 'clone-capture.json')
writeJson(report, { siteId, origin: profile.baseUrl, summary })
console.log('Wrote clone-side styles under temp/clone-loop/. Target fixtures were not changed.')
