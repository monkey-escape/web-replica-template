import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { discoverRouteInventory, evaluateRouteCoverage } from './routes.js'

// 本地原创 fixture：手机宽度下由脚本拼出路径，静态 HTML、脚本字面量和 sitemap 都没有完整 URL。
async function startMobileOnlySite() {
  let origin = null
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    if (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml') {
      response.writeHead(404, { 'content-type': 'text/plain' })
      response.end('missing')
      return
    }
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(`<!doctype html><html><body>
        <h1>Viewport fixture</h1>
        <script>
          if (window.innerWidth < 500) {
            const href = String.fromCharCode(47,109,111,98,105,108,101,45,111,110,108,121);
            const link = document.createElement('a');
            link.href = href;
            link.textContent = 'Mobile only';
            document.body.appendChild(link);
          }
        </script>
      </body></html>`)
      return
    }
    if (url.pathname === '/mobile-only') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<!doctype html><html><body><h1>Mobile only</h1></body></html>')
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
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function profileFor(origin, routes) {
  return {
    siteId: 'mobile-viewport',
    targetBaseUrl: origin,
    routes,
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  }
}

test('the browser pass runs every profile viewport and keeps a mobile link source', async () => {
  const fixture = await startMobileOnlySite()
  try {
    const report = await discoverRouteInventory({
      siteId: 'mobile-viewport',
      profile: profileFor(fixture.origin, [{ name: 'home', path: '/', mode: 'strict' }]),
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 4,
      browser: true,
      browserPolicy: 'all',
    })
    if (report.browser.status !== 'ran') {
      assert.equal(report.confidence.status, 'limited')
      return
    }
    const mobile = report.routes.find((route) => route.path === '/mobile-only')
    assert.ok(mobile, 'mobile-only link must be discovered')
    const linkSource = mobile.sources.find((source) => source.kind === 'browser-link')
    assert.equal(linkSource.viewport, 'mobile')
    assert.equal(mobile.browserViewports.includes('desktop'), true)
    assert.equal(mobile.browserViewports.includes('mobile'), true)
    assert.equal(mobile.browserEvidence.desktop.status, 'ok')
    assert.equal(mobile.browserEvidence.mobile.status, 'ok')
    assert.equal(report.browser.viewports.desktop.status, 'completed')
    assert.equal(report.browser.viewports.mobile.status, 'completed')
    assert.equal(report.browser.attempts, report.browser.pages)

    const accepted = evaluateRouteCoverage({
      profile: profileFor(fixture.origin, [
        { name: 'home', path: '/', mode: 'strict' },
        { name: 'mobile-only', path: '/mobile-only', mode: 'strict' },
      ]),
      inventory: report,
    })
    assert.equal(accepted.ok, true, accepted.errors.join('\n'))

    const omitted = evaluateRouteCoverage({
      profile: profileFor(fixture.origin, [{ name: 'home', path: '/', mode: 'strict' }]),
      inventory: report,
    })
    assert.equal(omitted.ok, false)
    assert.equal(omitted.coverage.uncovered.includes('/mobile-only'), true)
  } finally {
    await fixture.close()
  }
})

test('a browser budget that only covers desktop reports the incomplete mobile viewport', async () => {
  const fixture = await startMobileOnlySite()
  try {
    const report = await discoverRouteInventory({
      siteId: 'mobile-viewport',
      profile: profileFor(fixture.origin, [{ name: 'home', path: '/', mode: 'strict' }]),
      origin: fixture.origin,
      maxPages: 20,
      maxDepth: 4,
      browser: true,
      browserPolicy: 'all',
      maxBrowserPages: 1,
    })
    if (report.browser.status !== 'ran') {
      assert.equal(report.confidence.status, 'limited')
      return
    }
    assert.equal(report.browser.viewports.desktop.status, 'completed')
    assert.equal(report.browser.viewports.mobile.status, 'omitted')
    assert.equal(report.browser.viewports.mobile.completed, false)
    assert.equal(report.browser.limitHit, true)
    assert.equal(report.confidence.status, 'limited')
    assert.equal(
      report.confidence.reasons.some((reason) => reason.code === 'browser-viewport-incomplete'),
      true,
    )
    assert.equal(report.confidence.viewports.incomplete[0].name, 'mobile')

    const gate = evaluateRouteCoverage({
      profile: profileFor(fixture.origin, [{ name: 'home', path: '/', mode: 'strict' }]),
      inventory: report,
    })
    assert.equal(gate.ok, false)
    assert.match(gate.errors.join('\n'), /did not finish required viewport/)
  } finally {
    await fixture.close()
  }
})

test('a complete inventory with a browser pass but no viewport evidence is rejected', () => {
  const origin = 'http://127.0.0.1:5999'
  const inventory = {
    version: 3,
    siteId: 'old-browser',
    target: origin,
    complete: true,
    confidence: { status: 'verified', reasons: [], jsExecuted: true },
    browser: { status: 'ran' },
    routes: [{ path: '/', sources: [{ kind: 'entry' }], fetched: true, required: true }],
    excluded: [],
    incomplete: [],
    unchecked: [],
  }
  const result = evaluateRouteCoverage({
    profile: profileFor(origin, [{ name: 'home', path: '/', mode: 'strict' }]),
    inventory,
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /without per-viewport evidence/)
})
