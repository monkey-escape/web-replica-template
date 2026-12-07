import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import {
  acceptTargetUpdate,
  compareTargetSite,
  recaptureTargetToStaging,
  reportPaths,
  stagingRoot,
  writeTargetUpdateReport,
} from './target-update.js'

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function writePng(file, rgb) {
  const image = new PNG({ width: 4, height: 4 })
  for (let index = 0; index < image.data.length; index += 4) {
    image.data[index] = rgb[0]
    image.data[index + 1] = rgb[1]
    image.data[index + 2] = rgb[2]
    image.data[index + 3] = 255
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, PNG.sync.write(image))
}

function hashFile(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

async function startFlakyTarget() {
  let origin = null
  let mode = 'desktop-ok-mobile-500'
  let homeRequests = 0
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    if (url.pathname === '/home') {
      homeRequests += 1
      const status =
        mode === 'desktop-ok-mobile-500' && homeRequests > 1
          ? 503
          : mode === 'desktop-200-mobile-404' && homeRequests > 1
            ? 404
            : mode === 'all-500'
              ? 503
              : 200
      if (status !== 200) {
        response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
        response.end(status === 404 ? '<h1>Gone</h1>' : '<h1>Temporary failure</h1>')
        return
      }
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(
        '<!doctype html><html><body><header>Header</header><main><h1>Stable home</h1></main></body></html>',
      )
      return
    }
    if (url.pathname === '/gone') {
      response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<h1>Gone</h1>')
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
    setMode: (value) => {
      mode = value
      homeRequests = 0
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function writeSite(root, origin, routes = [{ name: 'home', path: '/home', mode: 'strict' }]) {
  writeJson(join(root, 'tests/parity/profiles/demo.json'), {
    siteId: 'demo',
    baseUrl: 'http://127.0.0.1:5173',
    targetBaseUrl: origin,
    routes,
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  })
  const site = join(root, 'fixtures/sites/demo')
  writeJson(join(site, 'structure.json'), {
    home: {
      landmarks: ['header', 'main'],
      headings: ['Stable home'],
      components: [],
      interactions: [],
    },
    ...(routes.some((route) => route.name === 'gone')
      ? { gone: { landmarks: [], headings: ['Gone'], components: [], interactions: [] } }
      : {}),
  })
  writeJson(join(site, 'sections.json'), {})
  writeJson(join(site, 'styles/home.desktop.json'), {
    source: 'target',
    sections: { hero: { styles: { 'font-size': '48px' } } },
  })
  writeJson(join(site, 'api/manifest.json'), { siteId: 'demo', apiMocks: 'none', items: [] })
  writeJson(join(site, 'assets/manifest.json'), { siteId: 'demo', items: [] })
  writePng(join(site, 'baselines/home.desktop.png'), [10, 20, 30])
  writePng(join(site, 'baselines/home.mobile.png'), [40, 50, 60])
  if (routes.some((route) => route.name === 'gone')) {
    writePng(join(site, 'baselines/gone.desktop.png'), [70, 80, 90])
  }
  return site
}

test('a temporary 5xx keeps accepted evidence, reports the failed viewport, and blocks accept', async () => {
  const fixture = await startFlakyTarget()
  const root = mkdtempSync(join(tmpdir(), 'target-5xx-'))
  try {
    const site = writeSite(root, fixture.origin)
    const beforeDesktop = hashFile(join(site, 'baselines/home.desktop.png'))
    const beforeMobile = hashFile(join(site, 'baselines/home.mobile.png'))
    const beforeStructure = hashFile(join(site, 'structure.json'))
    const beforeStyle = hashFile(join(site, 'styles/home.desktop.json'))

    await recaptureTargetToStaging('demo', { root })
    const staging = stagingRoot('demo', root)
    const meta = JSON.parse(readFileSync(join(staging, 'capture-meta.json'), 'utf8'))
    assert.equal(meta.complete, false)
    assert.equal(meta.evidence.complete, false)
    assert.equal(meta.failures.length, 1)
    assert.equal(meta.failures[0].route, 'home')
    assert.equal(meta.failures[0].viewport, 'mobile')
    assert.equal(meta.failures[0].status, 503)
    assert.match(meta.failures[0].requestUrl, /\/home$/)
    assert.match(meta.failures[0].finalUrl, /\/home$/)
    assert.deepEqual(meta.missingRoutes, [])

    const report = compareTargetSite('demo', { root })
    assert.equal(report.capture.complete, false)
    assert.equal(report.capture.failures[0].status, 503)
    assert.equal(report.routes.removed.includes('home'), false)
    writeTargetUpdateReport('demo', report, root)

    assert.equal(hashFile(join(site, 'baselines/home.desktop.png')), beforeDesktop)
    assert.equal(hashFile(join(site, 'baselines/home.mobile.png')), beforeMobile)
    assert.equal(hashFile(join(site, 'structure.json')), beforeStructure)
    assert.equal(hashFile(join(site, 'styles/home.desktop.json')), beforeStyle)
    assert.throws(() => acceptTargetUpdate('demo', { root }), /incomplete target evidence/)
    assert.equal(hashFile(join(site, 'baselines/home.desktop.png')), beforeDesktop)
    assert.equal(hashFile(join(site, 'baselines/home.mobile.png')), beforeMobile)
    assert.equal(hashFile(join(site, 'structure.json')), beforeStructure)
    assert.equal(hashFile(join(site, 'styles/home.desktop.json')), beforeStyle)

    // 目标恢复 200 后重新抓取，双视口证据齐了才允许显式接受。
    fixture.setMode('ok')
    await recaptureTargetToStaging('demo', { root })
    const recoveredMeta = JSON.parse(readFileSync(join(staging, 'capture-meta.json'), 'utf8'))
    assert.equal(recoveredMeta.complete, true)
    assert.equal(recoveredMeta.failures.length, 0)
    const recovered = compareTargetSite('demo', { root })
    writeTargetUpdateReport('demo', recovered, root)
    const accepted = acceptTargetUpdate('demo', { root })
    assert.ok(accepted.copied.includes('baselines/home.desktop.png'))
    assert.ok(accepted.copied.includes('baselines/home.mobile.png'))
    assert.notEqual(hashFile(join(site, 'baselines/home.desktop.png')), beforeDesktop)
  } finally {
    await fixture.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('a mixed 200/404 route is incomplete evidence, not a route removal', async () => {
  const fixture = await startFlakyTarget()
  const root = mkdtempSync(join(tmpdir(), 'target-mixed-404-'))
  try {
    const site = writeSite(root, fixture.origin)
    const beforeDesktop = hashFile(join(site, 'baselines/home.desktop.png'))
    const beforeMobile = hashFile(join(site, 'baselines/home.mobile.png'))
    const beforeStructure = hashFile(join(site, 'structure.json'))
    fixture.setMode('desktop-200-mobile-404')
    await recaptureTargetToStaging('demo', { root })
    const staging = stagingRoot('demo', root)
    const meta = JSON.parse(readFileSync(join(staging, 'capture-meta.json'), 'utf8'))
    assert.deepEqual(meta.missingRoutes, [])
    assert.equal(meta.failures.length, 1)
    assert.equal(meta.failures[0].kind, 'http-404-partial')
    assert.equal(meta.failures[0].route, 'home')
    assert.equal(meta.failures[0].viewport, 'mobile')
    assert.equal(meta.failures[0].status, 404)
    assert.equal(meta.complete, false)
    const structure = JSON.parse(readFileSync(join(staging, 'structure.json'), 'utf8'))
    assert.equal(Object.hasOwn(structure, 'home'), true)
    assert.equal(existsSync(join(staging, 'baselines/home.mobile.png')), true)

    const report = compareTargetSite('demo', { root })
    assert.equal(report.routes.removed.includes('home'), false)
    assert.equal(report.capture.failures[0].kind, 'http-404-partial')
    writeTargetUpdateReport('demo', report, root)
    assert.throws(() => acceptTargetUpdate('demo', { root }), /incomplete target evidence/)
    assert.equal(hashFile(join(site, 'baselines/home.desktop.png')), beforeDesktop)
    assert.equal(hashFile(join(site, 'baselines/home.mobile.png')), beforeMobile)
    assert.equal(hashFile(join(site, 'structure.json')), beforeStructure)
  } finally {
    await fixture.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('a real 404 still reports the route as removed without deleting current fixtures', async () => {
  const fixture = await startFlakyTarget()
  const root = mkdtempSync(join(tmpdir(), 'target-404-'))
  try {
    fixture.setMode('ok')
    const routes = [
      { name: 'home', path: '/home', mode: 'strict' },
      { name: 'gone', path: '/gone', mode: 'strict' },
    ]
    const site = writeSite(root, fixture.origin, routes)
    const beforeGone = hashFile(join(site, 'baselines/gone.desktop.png'))
    await recaptureTargetToStaging('demo', { root })
    const staging = stagingRoot('demo', root)
    const meta = JSON.parse(readFileSync(join(staging, 'capture-meta.json'), 'utf8'))
    assert.deepEqual(meta.missingRoutes, ['gone'])
    assert.equal(meta.failures.length, 0)
    const structure = JSON.parse(readFileSync(join(staging, 'structure.json'), 'utf8'))
    assert.equal(Object.hasOwn(structure, 'gone'), false)
    assert.equal(existsSync(join(staging, 'baselines/gone.desktop.png')), false)

    const report = compareTargetSite('demo', { root })
    assert.equal(report.routes.removed.includes('gone'), true)
    writeTargetUpdateReport('demo', report, root)
    const accepted = acceptTargetUpdate('demo', { root })
    assert.deepEqual(accepted.skippedRemoved, ['gone'])
    assert.equal(hashFile(join(site, 'baselines/gone.desktop.png')), beforeGone)
    assert.equal(existsSync(join(site, 'baselines/gone.desktop.png')), true)
    assert.equal(existsSync(reportPaths('demo', root).accepted), true)
  } finally {
    await fixture.close()
    rmSync(root, { recursive: true, force: true })
  }
})
