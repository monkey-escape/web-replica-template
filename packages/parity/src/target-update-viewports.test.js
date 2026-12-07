import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { loadProfile } from './profile.js'
import {
  acceptTargetUpdate,
  capturesExpectedEvidence,
  compareTargetSite,
  recaptureTargetToStaging,
  stagingRoot,
  writeTargetUpdateReport,
} from './target-update.js'

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

async function startViewportTarget() {
  let origin = null
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    if (url.pathname === '/home') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(`<!doctype html><html><body>
        <header>Header</header>
        <main><h1 id="title">Loading</h1></main>
        <script>
          document.getElementById('title').textContent =
            window.innerWidth < 500 ? 'Mobile landing' : 'Desktop landing';
        </script>
      </body></html>`)
      return
    }
    response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  origin = `http://127.0.0.1:${port}`
  return { origin, close: () => new Promise((resolve) => server.close(resolve)) }
}

function writeViewportSite(root, origin) {
  writeJson(join(root, 'tests/parity/profiles/demo.json'), {
    siteId: 'demo',
    baseUrl: 'http://127.0.0.1:5173',
    targetBaseUrl: origin,
    routes: [
      {
        name: 'home',
        structureKey: 'landing',
        path: '/home',
        mode: 'strict',
      },
    ],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  })
  writeJson(join(root, 'fixtures/sites/demo/structure.json'), {
    home: { landmarks: [], headings: ['Legacy home'], components: [], interactions: [] },
    landing: {
      landmarks: [],
      headings: ['Legacy landing'],
      components: ['site-header'],
      interactions: [],
    },
  })
  writeJson(join(root, 'fixtures/sites/demo/sections.json'), {})
  writeJson(join(root, 'fixtures/sites/demo/api/manifest.json'), {
    siteId: 'demo',
    apiMocks: 'none',
    items: [],
  })
  writeJson(join(root, 'fixtures/sites/demo/assets/manifest.json'), { siteId: 'demo', items: [] })
}

test('target refresh writes structure per structureKey and viewport without overwriting the other viewport', async () => {
  const fixture = await startViewportTarget()
  const root = mkdtempSync(join(tmpdir(), 'target-viewports-'))
  try {
    writeViewportSite(root, fixture.origin)
    await recaptureTargetToStaging('demo', { root })

    const staging = stagingRoot('demo', root)
    const structure = JSON.parse(readFileSync(join(staging, 'structure.json'), 'utf8'))
    assert.equal(structure['landing.desktop'].headings.includes('Desktop landing'), true)
    assert.equal(structure['landing.mobile'].headings.includes('Mobile landing'), true)
    assert.deepEqual(structure.landing.headings, ['Legacy landing'])
    assert.deepEqual(structure['landing.desktop'].components, ['site-header'])
    assert.deepEqual(structure['landing.mobile'].components, ['site-header'])
    assert.deepEqual(structure.home.headings, ['Legacy home'])
    assert.equal(existsSync(join(staging, 'styles/home.desktop.json')), true)
    assert.equal(existsSync(join(staging, 'styles/home.mobile.json')), true)
    assert.equal(existsSync(join(staging, 'baselines/home.desktop.png')), true)
    assert.equal(existsSync(join(staging, 'baselines/home.mobile.png')), true)
    const desktopStyle = JSON.parse(readFileSync(join(staging, 'styles/home.desktop.json'), 'utf8'))
    const mobileStyle = JSON.parse(readFileSync(join(staging, 'styles/home.mobile.json'), 'utf8'))
    assert.equal(desktopStyle.viewport.name, 'desktop')
    assert.equal(mobileStyle.viewport.name, 'mobile')

    const report = compareTargetSite('demo', { root })
    assert.equal(report.routes.changed.includes('home'), true)
    assert.equal(report.routes.added.includes('landing'), false)
    assert.equal(report.capture.complete, true)
    assert.equal(report.capture.evidence.complete, true)

    const profile = loadProfile('demo', root)
    writeTargetUpdateReport('demo', report, root)
    const accepted = acceptTargetUpdate('demo', { root })
    assert.ok(accepted.copied.includes('structure.json'))
    const acceptedStructure = JSON.parse(
      readFileSync(join(root, 'fixtures/sites/demo/structure.json'), 'utf8'),
    )
    assert.deepEqual(acceptedStructure.landing.headings, ['Legacy landing'])
    assert.equal(acceptedStructure['landing.desktop'].headings.includes('Desktop landing'), true)
    assert.equal(acceptedStructure['landing.mobile'].headings.includes('Mobile landing'), true)

    // 接受目标刷新后，来源必须写成 target；即使 PNG 字节没变也要覆盖旧的 clone-source。
    const sourcesFile = join(root, 'fixtures/sites/demo/baselines/sources.json')
    let sources = JSON.parse(readFileSync(sourcesFile, 'utf8'))
    assert.equal(sources['home.desktop.png'].kind, 'target')
    assert.match(sources['home.desktop.png'].requestUrl, /47820|127\.0\.0\.1/)
    writeJson(sourcesFile, {
      'home.desktop.png': { kind: 'clone-source', image: 'home.desktop.png' },
      'home.mobile.png': { kind: 'clone-source', image: 'home.mobile.png' },
    })
    await recaptureTargetToStaging('demo', { root })
    const unchanged = compareTargetSite('demo', { root })
    assert.equal(unchanged.status, 'unchanged')
    writeTargetUpdateReport('demo', unchanged, root)
    const acceptedAgain = acceptTargetUpdate('demo', { root })
    assert.equal(acceptedAgain.copied.includes('baselines/home.desktop.png'), false)
    assert.equal(acceptedAgain.sources.includes('home.desktop.png'), true)
    sources = JSON.parse(readFileSync(sourcesFile, 'utf8'))
    assert.equal(sources['home.desktop.png'].kind, 'target')
    assert.match(sources['home.desktop.png'].requestUrl, /127\.0\.0\.1/)

    // 缺任一必需视口的证据不能被当成可接受的双视口完整结果。
    rmSync(join(staging, 'baselines/home.mobile.png'), { force: true })
    const incomplete = capturesExpectedEvidence(profile, staging, profile.routes)
    assert.equal(incomplete.complete, false)
    assert.equal(
      incomplete.missing.some(
        (item) => item.route === 'home' && item.viewport === 'mobile' && item.kind === 'baseline',
      ),
      true,
    )
    const metaFile = join(staging, 'capture-meta.json')
    const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
    meta.evidence = incomplete
    meta.complete = false
    writeJson(metaFile, meta)
    writeTargetUpdateReport(
      'demo',
      {
        ...report,
        stagingRoot: staging,
        capture: { ...report.capture, complete: false, evidence: incomplete },
      },
      root,
    )
    assert.throws(() => acceptTargetUpdate('demo', { root }), /incomplete target evidence/)
  } finally {
    await fixture.close()
    rmSync(root, { recursive: true, force: true })
  }
})
