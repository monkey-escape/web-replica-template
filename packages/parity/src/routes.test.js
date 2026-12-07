import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { checkGates } from './gates.js'
import {
  discoverRouteInventory,
  evaluateRouteCoverage,
  extractAnchors,
  normalizeRoutePath,
  parseSitemap,
  validateRouteExclusions,
} from './routes.js'

async function startFixtureSite() {
  const requests = []
  let origin = null
  const pages = {
    '/': `<!doctype html><html><body>
      <nav>
        <a href="/about/">About</a>
        <a href="catalog/">Catalog</a>
        <a href="https://outside.example/elsewhere">Outside</a>
        <a href="/login">Account</a>
        <a href="/legacy/">Legacy</a>
        <a href="/about/?utm=1#team">About team</a>
      </nav>
    </body></html>`,
    '/about/': `<!doctype html><html><body>
      <a href="team/">Team</a>
      <a href="../catalog/">Catalog</a>
    </body></html>`,
    '/about/team/': '<!doctype html><html><body><h1>Team</h1></body></html>',
    '/catalog/': `<!doctype html><html><body>
      <a href="?page=2">Page 2</a>
    </body></html>`,
    '/sitemap-only/': '<!doctype html><html><body><h1>Sitemap only</h1></body></html>',
    '/legacy/': '<!doctype html><html><body><h1>Legacy</h1></body></html>',
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    requests.push(url.pathname + url.search)
    if (url.pathname === '/sitemap.xml') {
      response.writeHead(200, { 'content-type': 'application/xml; charset=utf-8' })
      response.end(`<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>${origin}/sitemap-only/</loc></url>
          <url><loc>${origin}/about/</loc></url>
          <url><loc>https://outside.example/sitemap-page</loc></url>
        </urlset>`)
      return
    }
    const body = pages[url.pathname]
    if (!body) {
      response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<h1>Not found</h1>')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`

  return {
    origin,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function baseProfile(origin, extra = {}) {
  return {
    siteId: 'local-pages',
    baseUrl: 'http://127.0.0.1:5173',
    targetBaseUrl: origin,
    routes: [
      { name: 'home', path: '/', mode: 'strict' },
      { name: 'about', path: '/about/', mode: 'strict' },
      { name: 'team', path: '/about/team/', mode: 'strict' },
      { name: 'catalog', path: '/catalog/', mode: 'strict' },
      { name: 'sitemap-only', path: '/sitemap-only/', mode: 'strict' },
    ],
    routeExclusions: {
      '/legacy/': '旧公开页已下线，保留链接但不在本次验收范围',
    },
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
    ...extra,
  }
}

const sharedComponentsDoc = `# Components

## Shared

- \`site-header\` — routes: \`/\`, \`/about/\`

## Page-specific

- \`hero\` — \`/\`
`

function writePassingSite(
  root,
  siteId,
  { routes, routeExclusions, required, inventory, targetBaseUrl } = {},
) {
  const site = join(root, `fixtures/sites/${siteId}`)
  mkdirSync(join(site, 'analysis/screenshots'), { recursive: true })
  mkdirSync(join(site, 'assets'), { recursive: true })
  mkdirSync(join(site, 'api'), { recursive: true })
  const profiles = join(root, 'tests/parity/profiles')
  mkdirSync(profiles, { recursive: true })
  mkdirSync(join(root, 'docs/experience/lessons'), { recursive: true })
  writeFileSync(
    join(site, 'analysis/overview.md'),
    'screenshot structure component interaction token\n',
  )
  writeFileSync(join(site, 'analysis/tokens.json'), '{}\n')
  writeFileSync(join(site, 'analysis/components.md'), sharedComponentsDoc)
  writeFileSync(join(site, 'analysis/interactions.md'), 'interactions\n')
  writeFileSync(join(site, 'analysis/screenshots/README.md'), 'shots\n')
  writeFileSync(join(site, 'assets/README.md'), 'assets\n')
  writeFileSync(
    join(site, 'api/manifest.json'),
    JSON.stringify({ siteId, apiMocks: 'none', items: [] }),
  )
  writeFileSync(join(site, 'traps-checked.md'), 'active-traps: none\n')
  writeFileSync(
    join(profiles, `${siteId}.json`),
    JSON.stringify({
      siteId,
      baseUrl: 'http://127.0.0.1:5173',
      ...(targetBaseUrl ? { targetBaseUrl } : {}),
      routes: routes ?? [{ name: 'home', path: '/', mode: 'strict' }],
      ...(routeExclusions ? { routeExclusions } : {}),
      ...(required ? { routeInventory: 'required' } : {}),
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 390, height: 844 },
      ],
    }),
  )
  writeFileSync(join(root, 'docs/experience/traps.md'), '# Traps\n')
  writeFileSync(join(root, 'docs/experience/lessons/README.md'), 'lessons\n')
  if (inventory !== undefined) {
    writeFileSync(join(site, 'routes.json'), JSON.stringify(inventory))
  }
  return site
}

function completeInventory(paths, extra = {}) {
  return {
    version: 3,
    siteId: 'demo',
    complete: true,
    routes: paths.map((path) => ({
      path,
      sources: [{ kind: 'entry', path }],
    })),
    excluded: [],
    incomplete: [],
    unchecked: [],
    ...extra,
  }
}

test('route discovery reads entry, profile, sitemap, and nested page links from a local site', async () => {
  const fixture = await startFixtureSite()
  try {
    // --target/origin overrides profile.targetBaseUrl; the report records the
    // address actually crawled, not the stale profile value.
    const profile = { ...baseProfile(fixture.origin), targetBaseUrl: 'https://wrong.example' }
    const report = await discoverRouteInventory({
      siteId: 'local-pages',
      profile,
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
    })

    assert.equal(report.complete, true)
    assert.equal(report.target, fixture.origin)
    assert.equal(report.origin, fixture.origin)
    assert.equal(report.sitemap.status, 'read')
    assert.deepEqual(report.notes, [])

    const byPath = new Map(report.routes.map((route) => [route.path, route]))
    for (const path of ['/', '/about/', '/about/team/', '/catalog/', '/sitemap-only/']) {
      assert.equal(byPath.has(path), true, `missing ${path}`)
    }
    assert.equal(report.routes.filter((route) => route.path === '/about/').length, 1)

    const about = byPath.get('/about/')
    assert.equal(
      byPath.get('/').sources.some((source) => source.kind === 'entry'),
      true,
    )
    assert.equal(
      about.sources.some((source) => source.kind === 'profile'),
      true,
    )
    assert.equal(
      about.sources.some((source) => source.kind === 'sitemap'),
      true,
    )
    assert.equal(
      about.sources.some((source) => source.kind === 'page-link' && source.from === '/'),
      true,
    )
    assert.equal(about.merged.query.includes('?utm=1'), true)
    assert.equal(about.merged.fragment.includes('#team'), true)

    const team = byPath.get('/about/team/')
    assert.equal(
      team.sources.some(
        (source) =>
          source.kind === 'page-link' && source.from === '/about/' && source.href === 'team/',
      ),
      true,
    )
    assert.equal(
      byPath.get('/sitemap-only/').sources.some((source) => source.kind === 'sitemap'),
      true,
    )
    const catalog = byPath.get('/catalog/')
    assert.equal(catalog.merged.query.includes('?page=2'), true)

    const external = report.excluded.find(
      (item) => item.url === 'https://outside.example/elsewhere',
    )
    assert.equal(external?.reason, 'external-origin')
    const sitemapExternal = report.excluded.find(
      (item) => item.url === 'https://outside.example/sitemap-page',
    )
    assert.equal(sitemapExternal?.reason, 'external-origin')

    const legacy = report.excluded.find((item) => item.path === '/legacy/')
    assert.equal(legacy?.reason, 'manual-exclusion')
    assert.equal(legacy?.detail, '旧公开页已下线，保留链接但不在本次验收范围')
    const login = report.excluded.find((item) => item.path === '/login')
    assert.equal(login?.reason, 'restricted-path')

    assert.equal(fixture.requests.includes('/legacy/'), false)
    assert.equal(fixture.requests.includes('/login'), false)
  } finally {
    await fixture.close()
  }
})

test('a missing sitemap is stated in the report instead of being treated as no omissions', async () => {
  const profile = {
    siteId: 'demo',
    targetBaseUrl: 'https://demo.example',
    routes: [{ name: 'home', path: '/' }],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  }
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/sitemap.xml')) {
      return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } })
    }
    return new Response('<html><body>home</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })
  }
  const report = await discoverRouteInventory({
    siteId: 'demo',
    profile,
    origin: 'https://demo.example',
    fetchImpl,
  })
  assert.equal(report.sitemap.status, 'missing')
  assert.match(report.notes.join('\n'), /sitemap/i)
  assert.match(report.scope, /sitemap was not read/)
})

test('path normalization merges query and fragment but keeps different pathnames', () => {
  assert.equal(normalizeRoutePath('/a/b?x=1#y'), '/a/b')
  assert.equal(normalizeRoutePath('/a/b/'), '/a/b/')
  assert.notEqual(normalizeRoutePath('/a'), normalizeRoutePath('/a/'))
  assert.deepEqual(extractAnchors('<a href="/a?x=1&amp;y=2">A</a><area href=/b/>'), [
    '/a?x=1&y=2',
    '/b/',
  ])
})

test('sitemap parsing supports urlset and reports special forms', () => {
  assert.deepEqual(parseSitemap('<urlset><url><loc>https://example.com/a/</loc></url></urlset>'), {
    format: 'urlset',
    supported: true,
    locations: ['https://example.com/a/'],
  })
  assert.equal(
    parseSitemap('<sitemapindex><sitemap><loc>/a.xml</loc></sitemap></sitemapindex>').supported,
    true,
  )
  assert.equal(parseSitemap('<html></html>').format, 'unknown')
})

test('route exclusions need a reason and cannot overlap acceptance routes', () => {
  const profile = {
    siteId: 'demo',
    routes: [{ name: 'home', path: '/' }],
    routeExclusions: {
      '/': 'invalid overlap',
      '/legacy/': '',
    },
  }
  const result = validateRouteExclusions(profile)
  assert.equal(result.ok, false)
  assert.deepEqual(result.overlaps, ['/'])
  assert.match(result.errors.join('\n'), /non-empty reason/)
  assert.match(result.errors.join('\n'), /cannot also be manually excluded/)
})

test('the coverage gate fails on discovered paths missing from the profile', () => {
  const root = mkdtempSync(join(tmpdir(), 'routes-gate-'))
  writePassingSite(root, 'demo', {
    inventory: completeInventory(['/', '/about/']),
  })

  const missing = checkGates('demo', root)
  assert.equal(missing.ok, false)
  assert.match(missing.errors.join('\n'), /\/about\//)
  assert.deepEqual(missing.coverage.uncovered, ['/about/'])
  assert.deepEqual(
    missing.coverage.missing.map((item) => item.path),
    ['/about/'],
  )

  rmSync(root, { recursive: true, force: true })
})

test('adding a route or an explicit exclusion clears the coverage gate', () => {
  const root = mkdtempSync(join(tmpdir(), 'routes-clear-'))
  writePassingSite(root, 'demo', {
    inventory: completeInventory(['/', '/about/']),
    routes: [
      { name: 'home', path: '/', mode: 'strict' },
      { name: 'about', path: '/about/', mode: 'strict' },
    ],
  })
  const added = checkGates('demo', root)
  assert.equal(added.ok, true, added.errors.join('\n'))
  assert.equal(added.coverage.status, 'ok')
  assert.deepEqual(added.coverage.accepted, ['/', '/about/'])

  const excludedRoot = mkdtempSync(join(tmpdir(), 'routes-excluded-'))
  writePassingSite(excludedRoot, 'demo', {
    inventory: completeInventory(['/', '/about/']),
    routeExclusions: { '/about/': '公开页面不在本次范围' },
  })
  const excluded = checkGates('demo', excludedRoot)
  assert.equal(excluded.ok, true, excluded.errors.join('\n'))
  assert.equal(
    excluded.coverage.excluded.some(
      (item) => item.path === '/about/' && item.reason === 'manual-exclusion',
    ),
    true,
  )

  rmSync(root, { recursive: true, force: true })
  rmSync(excludedRoot, { recursive: true, force: true })
})

test('required inventory, incomplete discovery, malformed inventory, and illegal exclusions fail', () => {
  const requiredRoot = mkdtempSync(join(tmpdir(), 'routes-required-'))
  writePassingSite(requiredRoot, 'demo', { required: true })
  const required = checkGates('demo', requiredRoot)
  assert.equal(required.ok, false)
  assert.equal(required.coverage.status, 'missing')
  assert.equal(required.coverage.applies, true)
  assert.match(required.errors.join('\n'), /Route inventory is required/)

  const incompleteRoot = mkdtempSync(join(tmpdir(), 'routes-incomplete-'))
  writePassingSite(incompleteRoot, 'demo', {
    inventory: completeInventory(['/'], {
      complete: false,
      incomplete: [{ kind: 'fetch-error', path: '/about/', status: 500 }],
    }),
  })
  const incomplete = checkGates('demo', incompleteRoot)
  assert.equal(incomplete.ok, false)
  assert.match(incomplete.errors.join('\n'), /incomplete/)

  const malformedRoot = mkdtempSync(join(tmpdir(), 'routes-malformed-'))
  const malformedSite = writePassingSite(malformedRoot, 'demo', {})
  writeFileSync(join(malformedSite, 'routes.json'), '{not json')
  const malformed = checkGates('demo', malformedRoot)
  assert.equal(malformed.ok, false)
  assert.match(malformed.errors.join('\n'), /not valid JSON/)

  const illegalRoot = mkdtempSync(join(tmpdir(), 'routes-illegal-'))
  writePassingSite(illegalRoot, 'demo', {
    inventory: completeInventory(['/']),
    routes: [{ name: 'home', path: '/', mode: 'strict' }],
    routeExclusions: { '/': 'cannot exclude an accepted route' },
  })
  const illegal = checkGates('demo', illegalRoot)
  assert.equal(illegal.ok, false)
  assert.deepEqual(illegal.coverage.illegalExclusions, ['/'])
  assert.match(illegal.errors.join('\n'), /cannot also be manually excluded/)

  rmSync(requiredRoot, { recursive: true, force: true })
  rmSync(incompleteRoot, { recursive: true, force: true })
  rmSync(malformedRoot, { recursive: true, force: true })
  rmSync(illegalRoot, { recursive: true, force: true })
})

test('a site without an inventory stays compatible', () => {
  const compatibleRoot = mkdtempSync(join(tmpdir(), 'routes-compatible-'))
  writePassingSite(compatibleRoot, 'demo')
  const compatible = checkGates('demo', compatibleRoot)
  assert.equal(compatible.ok, true, compatible.errors.join('\n'))
  assert.equal(compatible.coverage.status, 'not-required')
  assert.equal(compatible.coverage.applies, false)
  rmSync(compatibleRoot, { recursive: true, force: true })
})

test('a profile route that was never discovered fails and is listed unverified', () => {
  const root = mkdtempSync(join(tmpdir(), 'routes-unverified-'))
  writePassingSite(root, 'demo', {
    inventory: completeInventory(['/']),
    routes: [
      { name: 'home', path: '/', mode: 'strict' },
      { name: 'orphan', path: '/orphan/', mode: 'strict' },
    ],
  })
  const unverified = checkGates('demo', root)
  assert.equal(unverified.ok, false)
  assert.deepEqual(unverified.coverage.profileUnverified, ['/orphan/'])
  assert.match(unverified.errors.join('\n'), /not in the route inventory/)
  rmSync(root, { recursive: true, force: true })
})

test('an excluded route that was never fetched cannot become accepted without rediscovery', () => {
  const root = mkdtempSync(join(tmpdir(), 'routes-stale-exclusion-'))
  const inventory = completeInventory(['/'])
  inventory.routes.push({
    path: '/about/',
    sources: [{ kind: 'page-link', from: '/' }],
    fetched: false,
    excluded: { reason: 'manual-exclusion', detail: 'previously out of scope' },
  })
  writePassingSite(root, 'demo', {
    inventory,
    routes: [
      { name: 'home', path: '/', mode: 'strict' },
      { name: 'about', path: '/about/', mode: 'strict' },
    ],
  })
  const result = checkGates('demo', root)
  assert.equal(result.ok, false)
  assert.deepEqual(result.coverage.excludedNotFetched, ['/about/'])
  assert.match(result.errors.join('\n'), /never fetched it/)
  rmSync(root, { recursive: true, force: true })
})

test('an accepted route explicitly recorded as not fetched fails', () => {
  const root = mkdtempSync(join(tmpdir(), 'routes-not-fetched-'))
  const inventory = completeInventory(['/'])
  inventory.routes.push({
    path: '/about/',
    sources: [{ kind: 'sitemap', sitemap: 'https://demo.test/sitemap.xml' }],
    fetched: false,
  })
  writePassingSite(root, 'demo', {
    inventory,
    routes: [
      { name: 'home', path: '/', mode: 'strict' },
      { name: 'about', path: '/about/', mode: 'strict' },
    ],
  })
  const result = checkGates('demo', root)
  assert.equal(result.ok, false)
  assert.deepEqual(result.coverage.notFetched, ['/about/'])
  assert.match(result.errors.join('\n'), /records it as not fetched/)
  rmSync(root, { recursive: true, force: true })
})

test('an inventory from a different target origin fails until the profile or inventory is aligned', () => {
  const root = mkdtempSync(join(tmpdir(), 'routes-target-mismatch-'))
  writePassingSite(root, 'demo', {
    targetBaseUrl: 'https://new.example',
    inventory: completeInventory(['/'], { target: 'https://old.example' }),
  })
  const result = checkGates('demo', root)
  assert.equal(result.ok, false)
  assert.deepEqual(result.coverage.targetMismatch, {
    profile: 'https://new.example',
    inventory: 'https://old.example',
  })
  assert.match(result.errors.join('\n'), /differs from profile.targetBaseUrl/)

  // 清单只记录 origin 时也要按 origin 核对，不能因为缺少 target 字段就放行。
  const originRoot = mkdtempSync(join(tmpdir(), 'routes-target-origin-'))
  const originInventory = completeInventory(['/'])
  originInventory.origin = 'https://older.example'
  writePassingSite(originRoot, 'demo', {
    targetBaseUrl: 'https://new.example',
    inventory: originInventory,
  })
  const originResult = checkGates('demo', originRoot)
  assert.equal(originResult.ok, false)
  assert.deepEqual(originResult.coverage.targetMismatch, {
    profile: 'https://new.example',
    inventory: 'https://older.example',
  })
  assert.match(originResult.errors.join('\n'), /differs from profile.targetBaseUrl/)

  rmSync(root, { recursive: true, force: true })
  rmSync(originRoot, { recursive: true, force: true })
})

async function startHashSite() {
  const requests = []
  let origin = null
  const pages = {
    '/': `<!doctype html><html><body>
      <a href="#/about">About (hash)</a>
      <a href="#/about/team">Team (hash)</a>
      <a href="#team">In-page team</a>
      <a href="/plain/">Plain</a>
    </body></html>`,
    '/plain/': '<!doctype html><html><body><h1>Plain</h1></body></html>',
  }
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    requests.push(url.pathname + url.search)
    const body = pages[url.pathname]
    response.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
    response.end(body ?? '<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  return { origin, requests, close: () => new Promise((resolve) => server.close(resolve)) }
}

function hashProfile(origin, routes = []) {
  return {
    siteId: 'hash-site',
    targetBaseUrl: origin,
    routes,
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  }
}

test('hash routes are separate identities and share one document request', async () => {
  const fixture = await startHashSite()
  try {
    const report = await discoverRouteInventory({
      siteId: 'hash-site',
      profile: hashProfile(fixture.origin),
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
    })
    const byPath = new Map(report.routes.map((route) => [route.path, route]))
    for (const path of ['/', '/#/about', '/#/about/team', '/plain/']) {
      assert.equal(byPath.has(path), true, `missing ${path}`)
    }
    assert.equal(byPath.get('/#/about').routeKind, 'hash')
    assert.equal(byPath.get('/#/about').documentPath, '/')
    assert.equal(byPath.get('/').merged.fragment.includes('#team'), true)
    assert.equal(
      byPath.get('/').variants.some((variant) => variant.fragment === '#team'),
      true,
    )
    assert.equal(fixture.requests.filter((item) => item === '/').length, 1)
    assert.equal(report.confidence.hashRoutingSuspected, true)
    assert.equal(report.confidence.status, 'limited')
    assert.equal(
      report.confidence.reasons.some((reason) => reason.code === 'hash-router-without-js'),
      true,
    )
  } finally {
    await fixture.close()
  }
})

test('a hash-route inventory is rejected by the gate until the browser pass runs', async () => {
  const fixture = await startHashSite()
  try {
    const inventory = await discoverRouteInventory({
      siteId: 'hash-site',
      profile: hashProfile(fixture.origin),
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
    })
    const limited = evaluateRouteCoverage({
      profile: hashProfile(fixture.origin, [
        { name: 'home', path: '/' },
        { name: 'about', path: '/#/about' },
        { name: 'team', path: '/#/about/team' },
        { name: 'plain', path: '/plain/' },
      ]),
      inventory,
    })
    assert.equal(limited.ok, false)
    assert.match(limited.errors.join('\n'), /limited/)

    const verified = {
      ...inventory,
      complete: true,
      confidence: { ...inventory.confidence, status: 'verified', reasons: [] },
      incomplete: [],
      unchecked: [],
    }
    const accepted = evaluateRouteCoverage({
      profile: hashProfile(fixture.origin, [
        { name: 'home', path: '/' },
        { name: 'about', path: '/#/about' },
        { name: 'team', path: '/#/about/team' },
        { name: 'plain', path: '/plain/' },
      ]),
      inventory: verified,
    })
    assert.equal(accepted.ok, true, accepted.errors.join('\n'))
    assert.deepEqual(accepted.coverage.accepted, ['/', '/#/about', '/#/about/team', '/plain/'])

    const omitted = evaluateRouteCoverage({
      profile: hashProfile(fixture.origin, [{ name: 'home', path: '/' }]),
      inventory: verified,
    })
    assert.equal(omitted.ok, false)
    assert.equal(omitted.coverage.uncovered.includes('/#/about'), true)
  } finally {
    await fixture.close()
  }
})

test('the browser pass makes a hash site verified and enumerates the same routes', async () => {
  const fixture = await startHashSite()
  try {
    const report = await discoverRouteInventory({
      siteId: 'hash-site',
      profile: hashProfile(fixture.origin),
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
      browser: true,
    })
    if (report.browser.status !== 'ran') {
      // 没有 Chromium 时明确跳过，而不是假通过。
      assert.equal(report.confidence.status, 'limited')
      return
    }
    assert.equal(report.confidence.jsExecuted, true)
    assert.equal(report.confidence.status, 'verified')
    assert.equal(
      report.routes.some((route) => route.path === '/#/about'),
      true,
    )
  } finally {
    await fixture.close()
  }
})

async function startDiscoverySite() {
  const requests = []
  let origin = null
  const sitemapPages = `<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>ORIGIN/about/</loc></url>
      <url><loc>ORIGIN/gz-page/</loc></url>
    </urlset>`
  const sitemapIndex = `<?xml version="1.0" encoding="UTF-8"?>
    <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>ORIGIN/sitemap-pages.xml.gz</loc></sitemap>
    </sitemapindex>`
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    requests.push(url.pathname + url.search)
    const send = (status, type, body) => {
      response.writeHead(status, { 'content-type': type })
      response.end(body)
    }
    if (url.pathname === '/robots.txt') {
      send(200, 'text/plain', 'User-agent: *\nDisallow: /private\nSitemap: /sitemap-index.xml\n')
      return
    }
    if (url.pathname === '/sitemap.xml') {
      send(404, 'text/plain', 'missing')
      return
    }
    if (url.pathname === '/sitemap-index.xml') {
      send(200, 'application/xml', sitemapIndex.replaceAll('ORIGIN', origin))
      return
    }
    if (url.pathname === '/sitemap-pages.xml.gz') {
      send(200, 'application/gzip', gzipSync(sitemapPages.replaceAll('ORIGIN', origin)))
      return
    }
    const pages = {
      '/': '<!doctype html><html><body><a href="/private/x">Private</a><a href="/about/">About</a></body></html>',
      '/about/': '<!doctype html><html><body><h1>About</h1></body></html>',
      '/gz-page/': '<!doctype html><html><body><h1>Gzip sitemap page</h1></body></html>',
      '/private/x': '<!doctype html><html><body><h1>Private</h1></body></html>',
    }
    const body = pages[url.pathname]
    send(body ? 200 : 404, 'text/html; charset=utf-8', body ?? '<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  return { origin, requests, close: () => new Promise((resolve) => server.close(resolve)) }
}

test('robots.txt sitemap declarations, sitemapindex, and gzip sitemaps are read', async () => {
  const fixture = await startDiscoverySite()
  try {
    const report = await discoverRouteInventory({
      siteId: 'robots-site',
      profile: {
        siteId: 'robots-site',
        targetBaseUrl: fixture.origin,
        routes: [{ name: 'home', path: '/' }],
        viewports: [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 390, height: 844 },
        ],
      },
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
    })
    assert.equal(report.robots.status, 'read')
    assert.equal(report.sitemap.status, 'read')
    assert.equal(report.sitemap.format, 'sitemapindex')
    assert.equal(
      report.routes.some((route) => route.path === '/gz-page/'),
      true,
    )
    const excluded = report.excluded.find((item) => item.path === '/private/x')
    assert.equal(excluded?.reason, 'robots-disallow')
  } finally {
    await fixture.close()
  }
})

async function startSpaSite() {
  const requests = []
  let origin = null
  const index = `<!doctype html><html><body>
    <div id="root"></div>
    <script src="/app.js"></script>
  </body></html>`
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    requests.push(url.pathname + url.search)
    if (url.pathname === '/app.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' })
      response.end(
        'document.getElementById("root").innerHTML = \'<a href="/client-page">C</a>\';' +
          'const routes=[{path:"/bundle-page"}];',
      )
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(index)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  return { origin, requests, close: () => new Promise((resolve) => server.close(resolve)) }
}

test('SPA catch-all is flagged and script route literals are discovered', async () => {
  const fixture = await startSpaSite()
  try {
    const profile = {
      siteId: 'spa-site',
      targetBaseUrl: fixture.origin,
      routes: [{ name: 'home', path: '/' }],
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 390, height: 844 },
      ],
    }
    const httpOnly = await discoverRouteInventory({
      siteId: 'spa-site',
      profile,
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
    })
    assert.equal(httpOnly.soft404.spaCatchAll, true)
    assert.equal(httpOnly.confidence.status, 'limited')
    assert.equal(
      httpOnly.confidence.reasons.some((reason) => reason.code === 'spa-catch-all-without-js'),
      true,
    )
    assert.equal(
      httpOnly.routes.some((route) => route.path === '/bundle-page'),
      true,
    )

    const withBrowser = await discoverRouteInventory({
      siteId: 'spa-site',
      profile,
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
      browser: true,
    })
    if (withBrowser.browser.status === 'ran') {
      assert.equal(withBrowser.confidence.jsExecuted, true)
      assert.equal(withBrowser.confidence.clientRendered, true)
      assert.equal(
        withBrowser.routes.some((route) => route.path === '/client-page'),
        true,
      )
      assert.equal(withBrowser.confidence.status, 'verified')
    }
  } finally {
    await fixture.close()
  }
})

async function startAliasSite() {
  let origin = null
  const list = '<!doctype html><html><body><h1>List</h1></body></html>'
  const page2 = '<!doctype html><html><body><h1>List page 2</h1></body></html>'
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    const send = (body, status = 200) => {
      response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
      response.end(body)
    }
    if (url.pathname === '/') {
      send(`<!doctype html><html><body>
        <a href="/a">A</a><a href="/a/">A slash</a>
        <a href="/list">List</a>
      </body></html>`)
      return
    }
    if (url.pathname === '/a' || url.pathname === '/a/') {
      send('<!doctype html><html><body><h1>Same page</h1></body></html>')
      return
    }
    if (url.pathname === '/list' && (url.search === '?b=2&a=1' || url.search === '?a=1&b=2')) {
      send('<!doctype html><html><body><h1>Filtered</h1></body></html>')
      return
    }
    if (url.pathname === '/list') {
      if (url.search === '?page=2') {
        send(page2)
        return
      }
      send(
        `<!doctype html><html><body>
          <a href="?page=2">Page 2</a>
          <a href="?utm_source=x">Tracking</a>
          <a href="?b=2&amp;a=1">Sorted</a>
        </body></html>`,
      )
      return
    }
    send(list)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  return { origin, close: () => new Promise((resolve) => server.close(resolve)) }
}

test('trailing-slash duplicates become aliases and significant query variants become routes', async () => {
  const fixture = await startAliasSite()
  try {
    const report = await discoverRouteInventory({
      siteId: 'alias-site',
      profile: {
        siteId: 'alias-site',
        targetBaseUrl: fixture.origin,
        routes: [{ name: 'home', path: '/' }],
        viewports: [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 390, height: 844 },
        ],
      },
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
    })
    const byPath = new Map(report.routes.map((route) => [route.path, route]))
    assert.equal(byPath.has('/a'), true)
    assert.equal(byPath.has('/a/'), false)
    assert.equal(
      byPath.get('/a').aliases.some((alias) => alias.path === '/a/'),
      true,
    )
    assert.equal(byPath.has('/list?page=2'), true)
    assert.equal(byPath.has('/list?a=1&b=2'), true)
    assert.equal(byPath.has('/list?utm_source=x'), false)
    assert.equal(byPath.get('/list').merged.query.includes('?utm_source=x'), true)
    assert.equal(byPath.get('/list').merged.query.includes('?page=2'), true)
  } finally {
    await fixture.close()
  }
})

async function startClientShellSite() {
  let origin = null
  const methods = []
  const server = createServer((request, response) => {
    methods.push(request.method)
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    if (url.pathname === '/app.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' })
      response.end(
        'document.getElementById("root").innerHTML = \'<a href="/client-only">C</a>\'; fetch("/submit", { method: "POST", body: "x" });',
      )
      return
    }
    if (url.pathname === '/client-only') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<!doctype html><html><body><h1>Client only</h1></body></html>')
      return
    }
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(
        '<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>',
      )
      return
    }
    response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  return {
    origin,
    methods,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

test('an empty client mount without JS discovery is marked limited, not verified', async () => {
  const fixture = await startClientShellSite()
  try {
    const profile = {
      siteId: 'client-shell',
      targetBaseUrl: fixture.origin,
      routes: [{ name: 'home', path: '/', mode: 'strict' }],
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 390, height: 844 },
      ],
    }
    const httpOnly = await discoverRouteInventory({
      siteId: 'client-shell',
      profile,
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
    })
    assert.equal(httpOnly.soft404.spaCatchAll, false)
    assert.equal(httpOnly.confidence.clientRenderedSuspected, true)
    assert.equal(
      httpOnly.confidence.reasons.some((reason) => reason.code === 'client-rendered-without-js'),
      true,
    )

    const withBrowser = await discoverRouteInventory({
      siteId: 'client-shell',
      profile,
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 6,
      browser: true,
    })
    if (withBrowser.browser.status === 'ran') {
      assert.equal(
        withBrowser.routes.some((route) => route.path === '/client-only'),
        true,
      )
      assert.equal(withBrowser.confidence.status, 'verified')
      assert.equal(withBrowser.confidence.clientRendered, true)
      assert.equal(fixture.methods.includes('POST'), false)
      assert.equal(
        withBrowser.browser.blockedMethods.some((item) => item.method === 'POST'),
        true,
      )
    }
  } finally {
    await fixture.close()
  }
})

test('an inventory from the old discovery format is rejected instead of trusted', () => {
  const root = mkdtempSync(join(tmpdir(), 'routes-stale-version-'))
  writePassingSite(root, 'demo', {
    inventory: completeInventory(['/'], { version: 1 }),
  })
  const result = checkGates('demo', root)
  assert.equal(result.ok, false)
  assert.equal(result.coverage.staleInventory, true)
  assert.match(result.errors.join('\n'), /requires version 3/)
  rmSync(root, { recursive: true, force: true })
})

test('an inventory-only manual exclusion does not hide a path from the current profile', () => {
  const root = mkdtempSync(join(tmpdir(), 'routes-stale-manual-'))
  const inventory = completeInventory(['/'])
  inventory.routes.push({
    path: '/about/',
    sources: [{ kind: 'page-link', from: '/' }],
    fetched: false,
    excluded: { reason: 'manual-exclusion', detail: 'old scope' },
  })
  writePassingSite(root, 'demo', { inventory })
  const result = checkGates('demo', root)
  assert.equal(result.ok, false)
  assert.equal(result.coverage.uncovered.includes('/about/'), true)
  rmSync(root, { recursive: true, force: true })
})

test('robots-declared sitemap paths on restricted paths are never requested', async () => {
  const requests = []
  let origin = null
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    requests.push(url.pathname)
    if (url.pathname === '/robots.txt') {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('User-agent: *\nSitemap: /api/sitemap.xml\n')
      return
    }
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end('<!doctype html><html><body><h1>Home</h1></body></html>')
      return
    }
    response.writeHead(404, { 'content-type': 'text/html' })
    response.end('<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  try {
    const report = await discoverRouteInventory({
      siteId: 'restricted-sitemap',
      profile: {
        siteId: 'restricted-sitemap',
        targetBaseUrl: origin,
        routes: [{ name: 'home', path: '/', mode: 'strict' }],
        viewports: [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 390, height: 844 },
        ],
      },
      origin,
      maxPages: 10,
      maxDepth: 3,
    })
    assert.equal(requests.includes('/api/sitemap.xml'), false)
    assert.equal(
      report.incomplete.some((item) => item.kind === 'sitemap-error'),
      true,
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('a browser pass with no render evidence stays limited', async () => {
  let origin = null
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end(
        '<!doctype html><html><body><div id="root"></div><script src="/missing.js"></script></body></html>',
      )
      return
    }
    response.writeHead(404, { 'content-type': 'text/html' })
    response.end('<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  try {
    const report = await discoverRouteInventory({
      siteId: 'no-render-evidence',
      profile: {
        siteId: 'no-render-evidence',
        targetBaseUrl: origin,
        routes: [{ name: 'home', path: '/', mode: 'strict' }],
        viewports: [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 390, height: 844 },
        ],
      },
      origin,
      maxPages: 10,
      maxDepth: 3,
      browser: true,
    })
    assert.equal(report.confidence.renderVerified, false)
    assert.equal(report.confidence.status, 'limited')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('the browser pass resolves links against document baseURI', async () => {
  let origin = null
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end(
        '<!doctype html><html><head><base href="/sub/"></head><body><a href="linked">L</a></body></html>',
      )
      return
    }
    if (url.pathname === '/sub/linked') {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end('<!doctype html><html><body><h1>Linked</h1></body></html>')
      return
    }
    response.writeHead(404, { 'content-type': 'text/html' })
    response.end('<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  try {
    const report = await discoverRouteInventory({
      siteId: 'base-href',
      profile: {
        siteId: 'base-href',
        targetBaseUrl: origin,
        routes: [{ name: 'home', path: '/', mode: 'strict' }],
        viewports: [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 390, height: 844 },
        ],
      },
      origin,
      maxPages: 10,
      maxDepth: 3,
      browser: true,
    })
    assert.equal(
      report.routes.some((route) => route.path === '/sub/linked'),
      true,
    )
    assert.equal(
      report.routes.some((route) => route.path === '/linked'),
      false,
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('browser fallback verifies routes when the HTTP client is blocked', async () => {
  let origin = null
  const browserUserAgent = /HeadlessChrome|Chrome\//i
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    const isBrowser = browserUserAgent.test(request.headers['user-agent'] ?? '')
    if (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml') {
      response.writeHead(404, { 'content-type': 'text/plain' })
      response.end('missing')
      return
    }
    if (!isBrowser) {
      response.writeHead(403, { 'content-type': 'text/plain' })
      response.end('blocked')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html' })
    if (url.pathname === '/shop') {
      response.end('<!doctype html><html><body><h1>Shop</h1></body></html>')
      return
    }
    response.end('<!doctype html><html><body><a href="/shop">Shop</a></body></html>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  try {
    const report = await discoverRouteInventory({
      siteId: 'browser-fallback',
      profile: {
        siteId: 'browser-fallback',
        targetBaseUrl: origin,
        routes: [{ name: 'home', path: '/', mode: 'strict' }],
        viewports: [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 390, height: 844 },
        ],
      },
      origin,
      maxPages: 10,
      maxDepth: 3,
      browser: true,
    })
    if (report.browser.status === 'ran') {
      const home = report.routes.find((route) => route.path === '/')
      assert.equal(home.fetched, true)
      assert.equal(home.fetchedVia, 'browser')
      const shop = report.routes.find((route) => route.path === '/shop')
      assert.equal(shop?.fetched, true)
      assert.equal(
        report.incomplete.some((item) => item.kind === 'fetch-error'),
        false,
      )
      assert.equal(
        report.confidence.reasons.some((item) => item.code === 'http-fetch-blocked'),
        true,
      )
    } else {
      assert.equal(report.confidence.status, 'limited')
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('429 and 503 responses are retried before failing', async () => {
  let entryCalls = 0
  const fetchImpl = async (url) => {
    const parsed = new URL(url)
    if (parsed.pathname === '/robots.txt' || parsed.pathname === '/sitemap.xml') {
      return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } })
    }
    if (parsed.pathname === '/') {
      entryCalls += 1
      if (entryCalls === 1) {
        return new Response('busy', {
          status: 503,
          headers: { 'content-type': 'text/plain', 'retry-after': '0' },
        })
      }
      return new Response('<!doctype html><html><body><h1>Home</h1></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    }
    return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } })
  }
  const report = await discoverRouteInventory({
    siteId: 'retry-site',
    profile: {
      siteId: 'retry-site',
      targetBaseUrl: 'https://retry.example',
      routes: [{ name: 'home', path: '/', mode: 'strict' }],
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 390, height: 844 },
      ],
    },
    origin: 'https://retry.example',
    fetchImpl,
    maxPages: 5,
    maxDepth: 2,
  })
  assert.equal(entryCalls, 2)
  assert.equal(report.complete, true)
  assert.equal(report.incomplete.length, 0)
})

test('two identical 200 probes mark a soft-404 without render evidence', async () => {
  let origin = null
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    if (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml') {
      response.writeHead(404, { 'content-type': 'text/plain' })
      response.end('missing')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html' })
    response.end(
      url.pathname === '/'
        ? '<!doctype html><html><body><h1>Home</h1></body></html>'
        : '<!doctype html><html><body><h1>Custom not found</h1></body></html>',
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  try {
    const report = await discoverRouteInventory({
      siteId: 'soft-404',
      profile: {
        siteId: 'soft-404',
        targetBaseUrl: origin,
        routes: [{ name: 'home', path: '/', mode: 'strict' }],
        viewports: [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 390, height: 844 },
        ],
      },
      origin,
      maxPages: 5,
      maxDepth: 2,
    })
    assert.equal(report.soft404.identicalProbes, true)
    assert.equal(report.soft404.spaCatchAll, false)
    assert.equal(report.confidence.status, 'limited')
    assert.equal(
      report.confidence.reasons.some((reason) => reason.code === 'soft-404-identical-probes'),
      true,
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('a bot challenge page is recorded instead of marked fetched', async () => {
  let origin = null
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' })
    response.end(
      '<!doctype html><html><head><title>Just a moment...</title></head><body><div id="challenge"></div></body></html>',
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  try {
    const report = await discoverRouteInventory({
      siteId: 'challenge-site',
      profile: {
        siteId: 'challenge-site',
        targetBaseUrl: origin,
        routes: [{ name: 'home', path: '/', mode: 'strict' }],
        viewports: [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 390, height: 844 },
        ],
      },
      origin,
      maxPages: 5,
      maxDepth: 2,
      browser: true,
    })
    if (report.browser.status === 'ran') {
      assert.equal(report.browser.challenges.includes(`${origin}/`), true)
      assert.equal(report.confidence.status, 'limited')
      assert.equal(
        report.confidence.reasons.some((reason) => reason.code === 'bot-challenge'),
        true,
      )
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('adaptive browser policy skips server-rendered pages with enough anchors', async () => {
  let origin = null
  const anchors = Array.from(
    { length: 24 },
    (_, index) => `<a href="/static-${index}">Static ${index}</a>`,
  ).join('')
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    if (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml') {
      response.writeHead(404, { 'content-type': 'text/plain' })
      response.end('missing')
      return
    }
    if (url.pathname === '/app.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' })
      response.end(
        'document.body.insertAdjacentHTML("beforeend", \'<a href="/client-link">Client</a>\');',
      )
      return
    }
    response.writeHead(200, { 'content-type': 'text/html' })
    if (url.pathname === '/static') {
      response.end(
        `<!doctype html><html><body>${anchors}<script src="/app.js"></script></body></html>`,
      )
      return
    }
    if (url.pathname === '/') {
      response.end('<!doctype html><html><body><a href="/static">Static</a></body></html>')
      return
    }
    response.end('<!doctype html><html><body><h1>Page</h1></body></html>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  const profile = {
    siteId: 'adaptive-policy',
    targetBaseUrl: origin,
    routes: [{ name: 'home', path: '/', mode: 'strict' }],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  }
  try {
    const adaptive = await discoverRouteInventory({
      siteId: 'adaptive-policy',
      profile,
      origin,
      maxPages: 10,
      maxDepth: 3,
      browser: true,
      browserPolicy: 'adaptive',
    })
    if (adaptive.browser.status === 'ran') {
      assert.equal(adaptive.browser.skippedStatic >= 1, true)
      assert.equal(
        adaptive.routes.some((route) => route.path === '/client-link'),
        false,
      )
    }

    const forced = await discoverRouteInventory({
      siteId: 'adaptive-policy',
      profile,
      origin,
      maxPages: 10,
      maxDepth: 3,
      browser: true,
      browserPolicy: 'all',
    })
    if (forced.browser.status === 'ran') {
      assert.equal(
        forced.routes.some((route) => route.path === '/client-link'),
        true,
      )
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('same-host http/https redirects are followed instead of treated as external', async () => {
  const seen = []
  const fetchImpl = async (url) => {
    seen.push(String(url))
    const parsed = new URL(String(url))
    if (parsed.pathname === '/robots.txt' || parsed.pathname === '/sitemap.xml') {
      return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } })
    }
    if (parsed.protocol === 'https:' && parsed.pathname === '/') {
      return new Response('', {
        status: 302,
        headers: { location: 'http://scheme.example/' },
      })
    }
    if (parsed.protocol === 'http:' && parsed.pathname === '/') {
      return new Response('<!doctype html><html><body><h1>Home</h1></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    }
    return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } })
  }
  const report = await discoverRouteInventory({
    siteId: 'scheme-site',
    profile: {
      siteId: 'scheme-site',
      targetBaseUrl: 'https://scheme.example',
      routes: [{ name: 'home', path: '/', mode: 'strict' }],
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 390, height: 844 },
      ],
    },
    origin: 'https://scheme.example',
    fetchImpl,
    maxPages: 5,
    maxDepth: 2,
  })
  assert.equal(report.complete, true)
  assert.equal(
    seen.some((url) => url.startsWith('http://scheme.example/')),
    true,
  )
  assert.equal(
    report.routes.find((route) => route.path === '/')?.finalUrl,
    'http://scheme.example/',
  )
})

test('dead page links are dropped instead of making the inventory incomplete', async () => {
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url))
    if (parsed.pathname === '/robots.txt' || parsed.pathname === '/sitemap.xml') {
      return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } })
    }
    if (parsed.pathname === '/') {
      return new Response(
        '<!doctype html><html><body><a href="/missing">Missing</a></body></html>',
        {
          status: 200,
          headers: { 'content-type': 'text/html' },
        },
      )
    }
    return new Response('missing', { status: 404, headers: { 'content-type': 'text/html' } })
  }
  const report = await discoverRouteInventory({
    siteId: 'dead-link',
    profile: {
      siteId: 'dead-link',
      targetBaseUrl: 'https://dead.example',
      routes: [{ name: 'home', path: '/', mode: 'strict' }],
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 390, height: 844 },
      ],
    },
    origin: 'https://dead.example',
    fetchImpl,
    maxPages: 10,
    maxDepth: 2,
  })
  assert.equal(report.complete, true)
  assert.equal(
    report.routes.some((route) => route.path === '/missing'),
    false,
  )
  assert.equal(
    report.dropped.some((item) => item.path === '/missing'),
    true,
  )
  assert.equal(report.incomplete.length, 0)
})

test('allowBrowserOnly accepts browser-verified inventories blocked only by HTTP fetch', () => {
  const inventory = completeInventory(['/'], {
    confidence: {
      status: 'limited',
      reasons: [
        { code: 'http-fetch-blocked', detail: '1 route(s) could only be fetched by the browser' },
      ],
      skippedStaticPages: 0,
      viewports: { incomplete: [] },
    },
  })
  const baseProfile = {
    siteId: 'demo',
    targetBaseUrl: 'https://demo.example',
    routes: [{ name: 'home', path: '/', mode: 'strict' }],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  }
  const denied = evaluateRouteCoverage({ profile: baseProfile, inventory })
  assert.equal(denied.ok, false)
  assert.match(denied.errors.join('\n'), /limited/)

  const allowed = evaluateRouteCoverage({
    profile: { ...baseProfile, allowBrowserOnly: true },
    inventory,
  })
  assert.equal(allowed.ok, true, allowed.errors.join('\n'))
  assert.equal(allowed.coverage.confidence.overriddenByBrowserOnly, true)
})
