import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { compareSite, readReferenceSources } from './shoot.js'

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function page(title, background) {
  return `<!doctype html><html><body style="margin:0;background:${background};color:#fff">
    <h1 style="margin:0;padding:40px">${title}</h1>
  </body></html>`
}

async function startPageServer(title, background) {
  let mode = 'ok'
  let requests = 0
  const server = createServer((request, response) => {
    const attempt = requests
    requests += 1
    if (mode === '500' || (mode === 'fail-after-first' && attempt > 0)) {
      response.writeHead(503, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<h1>Temporary failure</h1>')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(page(title, background))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    origin: `http://127.0.0.1:${port}`,
    setMode: (value) => {
      mode = value
      requests = 0
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

async function startRouteServer(pages) {
  const server = createServer((request, response) => {
    const body = pages[request.url]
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
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function writeProfile(root, baseUrl, targetBaseUrl) {
  writeJson(join(root, 'tests/parity/profiles/demo.json'), {
    siteId: 'demo',
    baseUrl,
    ...(targetBaseUrl ? { targetBaseUrl } : {}),
    routes: [{ name: 'home', path: '/', mode: 'strict' }],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
    visual: { pixelThreshold: 0.1, strictMaxDiffRatio: 0, adaptMaxDiffRatio: 0.02 },
  })
  writeJson(join(root, 'fixtures/sites/demo/sections.json'), {})
}

function writeMixedProfile(root, baseUrl, targetBaseUrl) {
  writeJson(join(root, 'tests/parity/profiles/demo.json'), {
    siteId: 'demo',
    baseUrl,
    targetBaseUrl,
    routes: [
      { name: 'home', path: '/', mode: 'strict' },
      { name: 'about', path: '/about', mode: 'adapt' },
    ],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
    visual: { pixelThreshold: 0.1, strictMaxDiffRatio: 0, adaptMaxDiffRatio: 0.02 },
  })
  writeJson(join(root, 'fixtures/sites/demo/sections.json'), {})
}

function hashFile(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

test('target references and local actuals stay on their own origins and are traceable', async () => {
  const target = await startPageServer('Target page', '#b00020')
  const clone = await startPageServer('Clone page', '#0033aa')
  const root = mkdtempSync(join(tmpdir(), 'shoot-sources-'))
  try {
    writeProfile(root, clone.origin, target.origin)
    const baseline = join(root, 'fixtures/sites/demo/baselines/home.desktop.png')

    const locked = await compareSite('demo', { root, captureReference: true })
    assert.equal(locked.results[0].failures[0].kind, 'baseline-locked')
    assert.equal(existsSync(baseline), false)

    const captured = await compareSite('demo', {
      root,
      captureReference: true,
      allowStrictCapture: true,
    })
    assert.equal(captured.referenceCapture.kind, 'target')
    assert.equal(captured.referenceCapture.baseUrl, target.origin)
    for (const item of captured.results) {
      assert.equal(item.captured, true)
      assert.equal(item.reference.kind, 'target')
      assert.match(item.reference.requestUrl, new RegExp(target.origin.replace(/\./g, '\\.')))
      assert.match(item.reference.finalUrl, new RegExp(target.origin.replace(/\./g, '\\.')))
      assert.equal(item.reference.route, 'home')
      assert.equal(item.reference.viewport, item.viewport)
    }
    assert.equal(existsSync(baseline), true)
    const recorded = readReferenceSources(
      { siteId: 'demo', baselines: 'fixtures/sites/demo/baselines' },
      root,
    )
    assert.equal(recorded['home.desktop.png'].kind, 'target')
    assert.match(recorded['home.desktop.png'].requestUrl, /127\.0\.0\.1/)

    const compared = await compareSite('demo', { root })
    const desktop = compared.results.find((item) => item.viewport === 'desktop')
    assert.equal(compared.actualBaseUrl, clone.origin)
    assert.equal(desktop.pass, false)
    assert.equal(
      desktop.failures.some((failure) => failure.kind === 'pixel-diff'),
      true,
    )
    assert.equal(desktop.actual.kind, 'local-actual')
    assert.equal(desktop.actual.baseUrl, clone.origin)
    assert.match(desktop.actual.requestUrl, new RegExp(clone.origin.replace(/\./g, '\\.')))
    assert.equal(desktop.reference.kind, 'target')
    assert.equal(desktop.reference.baseUrl, target.origin)
    assert.equal(desktop.reference.image, baseline)
    assert.notEqual(hashFile(desktop.actual.image), hashFile(desktop.reference.image))

    // 旧参考没有来源记录时保持 unknown，不能推断成目标。
    rmSync(join(root, 'fixtures/sites/demo/baselines/sources.json'), { force: true })
    const legacy = await compareSite('demo', { root })
    assert.equal(legacy.results[0].reference.kind, 'unknown')
    assert.equal(legacy.results[0].pass, false)

    const cloneRef = await compareSite('demo', {
      root,
      captureReference: true,
      allowStrictCapture: true,
      cloneSource: true,
    })
    assert.equal(cloneRef.referenceCapture.kind, 'clone-source')
    assert.equal(cloneRef.results[0].reference.kind, 'clone-source')
    assert.match(
      cloneRef.results[0].reference.requestUrl,
      new RegExp(clone.origin.replace(/\./g, '\\.')),
    )
    const passing = await compareSite('demo', { root })
    assert.equal(
      passing.results.every((item) => item.pass),
      true,
    )
    assert.equal(passing.results[0].reference.kind, 'clone-source')

    // 参考图采集遇到临时 5xx 时保住已接受基线和来源记录。
    const acceptedHash = hashFile(baseline)
    const mobileHash = hashFile(join(root, 'fixtures/sites/demo/baselines/home.mobile.png'))
    const acceptedSources = readReferenceSources(
      { siteId: 'demo', baselines: 'fixtures/sites/demo/baselines' },
      root,
    )
    // 桌面先成功、手机随后 503：整轮不得写入，桌面和手机基线及整份 sources 保持原字节。
    target.setMode('fail-after-first')
    const failedCapture = await compareSite('demo', {
      root,
      captureReference: true,
      allowStrictCapture: true,
    })
    const failedDesktop = failedCapture.results.find((item) => item.viewport === 'desktop')
    const failedMobile = failedCapture.results.find((item) => item.viewport === 'mobile')
    assert.equal(failedDesktop.captured, false)
    assert.equal(failedDesktop.failures[0].kind, 'baseline-deferred')
    assert.equal(failedMobile.captured, false)
    assert.equal(failedMobile.failures[0].kind, 'reference-capture-failed')
    assert.match(failedMobile.failures[0].item, /HTTP 503/)
    assert.equal(failedCapture.referenceCaptureCommitted, false)
    assert.equal(hashFile(baseline), acceptedHash)
    assert.equal(hashFile(join(root, 'fixtures/sites/demo/baselines/home.mobile.png')), mobileHash)
    assert.deepEqual(
      readReferenceSources({ siteId: 'demo', baselines: 'fixtures/sites/demo/baselines' }, root),
      acceptedSources,
    )
    target.setMode('ok')

    // 没有目标配置时，参考图采集不得回退到实现，也不改已有基线。
    const before = hashFile(baseline)
    writeProfile(root, clone.origin)
    await assert.rejects(
      compareSite('demo', { root, captureReference: true, allowStrictCapture: true }),
      /targetBaseUrl/,
    )
    assert.equal(hashFile(baseline), before)
  } finally {
    await target.close()
    await clone.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('skipped strict route keeps adapt reference capture in the same round', async () => {
  const sharedAbout = page('Shared about', '#00aa66')
  const target = await startRouteServer({
    '/': page('Reference home', '#b00020'),
    '/about': sharedAbout,
  })
  const clone = await startRouteServer({
    '/': page('Local home', '#0033aa'),
    '/about': sharedAbout,
  })
  const root = mkdtempSync(join(tmpdir(), 'shoot-strict-adapt-'))
  try {
    writeMixedProfile(root, clone.origin, target.origin)
    const captured = await compareSite('demo', { root, captureReference: true })
    assert.equal(captured.referenceCaptureCommitted, true)

    // strict 被跳过：本轮不采集、不落盘，但不再拖住同批 adapt。
    const locked = captured.results.find((item) => item.route === 'home')
    assert.equal(locked.mode, 'strict')
    assert.equal(locked.failures[0].kind, 'baseline-locked')
    assert.equal(locked.captured, undefined)
    assert.equal(existsSync(join(root, 'fixtures/sites/demo/baselines/home.desktop.png')), false)
    assert.equal(existsSync(join(root, 'temp/clone-loop/demo/reference-capture')), false)

    const pendingAdapt = captured.results.filter((item) => item.route === 'about')
    assert.equal(pendingAdapt.length, 2)
    for (const item of pendingAdapt) {
      assert.equal(item.mode, 'adapt')
      assert.equal(item.captured, true)
      assert.equal(item.reference.kind, 'target')
      assert.equal(
        existsSync(join(root, `fixtures/sites/demo/baselines/about.${item.viewport}.png`)),
        true,
      )
    }
    assert.deepEqual(
      Object.keys(
        readReferenceSources({ siteId: 'demo', baselines: 'fixtures/sites/demo/baselines' }, root),
      ).sort(),
      ['about.desktop.png', 'about.mobile.png'],
    )

    // 后续无采集比较里 strict 仍是 strict，同批 adapt 用新参考正常通过。
    const compared = await compareSite('demo', { root })
    const strictDesktop = compared.results.find(
      (item) => item.route === 'home' && item.viewport === 'desktop',
    )
    assert.equal(strictDesktop.mode, 'strict')
    assert.equal(strictDesktop.pass, false)
    assert.deepEqual(
      strictDesktop.failures.map((failure) => failure.kind),
      ['baseline-missing'],
    )
    for (const item of compared.results.filter((entry) => entry.route === 'about')) {
      assert.equal(item.mode, 'adapt')
      assert.equal(item.pass, true)
      assert.equal(item.reference.kind, 'target')
    }
  } finally {
    await target.close()
    await clone.close()
    rmSync(root, { recursive: true, force: true })
  }
})
