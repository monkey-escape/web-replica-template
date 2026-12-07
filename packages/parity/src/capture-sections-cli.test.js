import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { repoRoot } from './paths.js'

const PHASES = {
  initial: {
    desktop: 'rgb(10, 20, 30)',
    mobile: 'rgb(40, 50, 60)',
    heroHeight: 80,
  },
  flaky: {
    desktop: 'rgb(200, 10, 10)',
    mobile: 'rgb(0, 0, 0)',
    heroHeight: 90,
  },
  partial: {
    desktop: 'rgb(120, 130, 140)',
    mobile: 'rgb(150, 160, 170)',
    heroHeight: 110,
  },
  recovered: {
    desktop: 'rgb(70, 80, 90)',
    mobile: 'rgb(100, 110, 120)',
    heroHeight: 100,
  },
  routed: {
    desktop: 'rgb(1, 2, 3)',
    mobile: 'rgb(4, 5, 6)',
    heroHeight: 150,
  },
}

function hashFile(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function styleEvidenceHash(fixture) {
  return createHash('sha256')
    .update(JSON.stringify({ sections: fixture.sections, missing: fixture.missing }))
    .digest('hex')
}

function writeJson(file, value) {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function pageHtml({ component, heading, desktopColor, mobileColor, height }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
[data-component="${component}"] { color: ${desktopColor}; height: ${height}px; }
@media (max-width: 500px) {
  [data-component="${component}"] { color: ${mobileColor}; }
}
</style>
</head>
<body>
<button type="button">Yes, I'm 21 or older</button>
<section data-component="${component}"><h1>${heading}</h1></section>
</body>
</html>`
}

function errorHtml() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Temporary failure</title></head>
<body><button type="button">Yes, I'm 21 or older</button><section data-component="hero"><h1>Temporary failure</h1></section></body></html>`
}

async function startOriginalSite() {
  let origin = null
  let phase = 'initial'
  let homeHits = 0
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin ?? 'http://127.0.0.1')
    const colors = PHASES[phase]
    if (url.pathname === '/') {
      homeHits += 1
      if (phase === 'flaky' && homeHits === 2) {
        response.writeHead(503, { 'content-type': 'text/html; charset=utf-8' })
        response.end(errorHtml())
        return
      }
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(
        pageHtml({
          component: 'hero',
          heading: `Home ${phase}`,
          desktopColor: colors.desktop,
          mobileColor: colors.mobile,
          height: colors.heroHeight,
        }),
      )
      return
    }
    if (url.pathname === '/about/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(
        pageHtml({
          component: 'about-copy',
          heading: 'About the original site',
          desktopColor: colors.desktop,
          mobileColor: colors.mobile,
          height: 60,
        }),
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
    setPhase(value) {
      phase = value
      homeHits = 0
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/capture-sections.mjs', ...args], {
      cwd: repoRoot,
      env: process.env,
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`capture-sections timed out\n${stdout}\n${stderr}`))
    }, 120000)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

test('capture-sections --from-target publishes atomically across viewports', async (t) => {
  const siteId = `task010-${process.pid}-${Date.now().toString(36)}`
  const profileFile = join(repoRoot, 'tests/parity/profiles', `${siteId}.json`)
  const siteRoot = join(repoRoot, 'fixtures/sites', siteId)
  const reportFile = join(repoRoot, 'temp/clone-loop', siteId, 'target-capture.json')
  const site = await startOriginalSite()
  const artifact = (route, viewport) =>
    join(siteRoot, 'styles', `${route}.${viewport}.json`)

  t.after(async () => {
    await site.close()
    rmSync(profileFile, { force: true })
    rmSync(siteRoot, { recursive: true, force: true })
    rmSync(join(repoRoot, 'temp/clone-loop', siteId), { recursive: true, force: true })
  })

  writeJson(profileFile, {
    siteId,
    baseUrl: 'http://127.0.0.1:5173',
    targetBaseUrl: site.origin,
    routes: [
      { name: 'home', path: '/', mode: 'strict' },
      { name: 'about', path: '/about/', mode: 'adapt' },
    ],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  })
  const hero = {
    id: 'hero',
    selector: "[data-component='hero']",
    styleProbes: [{ id: 'heading', selector: 'h1' }],
  }
  const aboutCopy = { id: 'about-copy', selector: "[data-component='about-copy']" }
  writeJson(join(siteRoot, 'sections.json'), {
    home: { desktop: [hero], mobile: [hero] },
    about: { desktop: [aboutCopy], mobile: [aboutCopy] },
  })

  const first = await runCli(['--site', siteId, '--from-target'])
  assert.equal(first.code, 0, first.stderr)
  assert.match(first.stdout, /captured home@desktop/)
  assert.match(first.stdout, /captured home@mobile/)

  const artifacts = [
    artifact('home', 'desktop'),
    artifact('home', 'mobile'),
    artifact('about', 'desktop'),
    artifact('about', 'mobile'),
    join(siteRoot, 'sections.json'),
  ]
  for (const file of artifacts) assert.equal(existsSync(file), true, file)
  const original = Object.fromEntries(artifacts.map((file) => [file, hashFile(file)]))
  const firstReport = readJson(reportFile)
  assert.equal(firstReport.status, 'published')
  assert.equal(firstReport.published, true)
  assert.equal(firstReport.complete, true)
  assert.equal(firstReport.summary.length, 4)

  const firstHomeDesktop = readJson(artifact('home', 'desktop'))
  const firstHomeMobile = readJson(artifact('home', 'mobile'))
  assert.equal(firstHomeDesktop.sections.hero.styles.color, PHASES.initial.desktop)
  assert.equal(firstHomeMobile.sections.hero.styles.color, PHASES.initial.mobile)

  site.setPhase('flaky')
  const second = await runCli(['--site', siteId, '--from-target'])
  assert.equal(second.code, 1, second.stderr)
  assert.match(second.stderr, /home@mobile/)
  assert.match(second.stderr, /503/)
  assert.match(second.stderr, /no styles or sections\.json were published/)

  const failedReport = readJson(reportFile)
  assert.equal(failedReport.status, 'failed')
  assert.equal(failedReport.published, false)
  assert.equal(failedReport.complete, false)
  const failure = failedReport.failures.find(
    (item) => item.route === 'home' && item.viewport === 'mobile',
  )
  assert.equal(failure?.status, 503)
  assert.equal(failure?.requestUrl, `${site.origin}/`)
  assert.equal(failure?.finalUrl, `${site.origin}/`)
  // 历史摘要单列；当前轮成功观察留在 summary 中，不能被当成已发布结果。
  assert.equal(
    failedReport.previousSummary.some(
      (item) => item.route === 'home' && item.viewport === 'mobile',
    ),
    true,
  )
  assert.equal(
    failedReport.summary.some((item) => item.route === 'home' && item.viewport === 'mobile'),
    false,
  )
  const pendingDesktop = failedReport.summary.find(
    (item) => item.route === 'home' && item.viewport === 'desktop',
  )
  assert.equal(typeof pendingDesktop?.stylesHash, 'string')
  // 桌面确实抓到了改后的样式，只是整轮失败而没有发布。
  assert.notEqual(pendingDesktop.stylesHash, styleEvidenceHash(firstHomeDesktop))
  for (const file of artifacts) assert.equal(hashFile(file), original[file], file)

  // 连续失败仍以上一次已发布摘要为历史基准，而不是上一轮未发布的观察。
  site.setPhase('flaky')
  const secondFailure = await runCli(['--site', siteId, '--from-target'])
  assert.equal(secondFailure.code, 1, secondFailure.stderr)
  const failedAgainReport = readJson(reportFile)
  assert.deepEqual(failedAgainReport.previousSummary, firstReport.summary)
  assert.equal(
    failedAgainReport.summary.some(
      (item) => item.route === 'home' && item.viewport === 'mobile',
    ),
    false,
  )

  // 失败后先只恢复 home：摘要以已发布基准合并，about 的行和样式都不应丢失。
  site.setPhase('partial')
  const partial = await runCli(['--site', siteId, '--from-target', '--route', 'home'])
  assert.equal(partial.code, 0, partial.stderr)
  const partialReport = readJson(reportFile)
  assert.equal(partialReport.status, 'published')
  assert.equal(partialReport.summary.length, 4)
  assert.deepEqual(
    partialReport.summary.filter((item) => item.route === 'about'),
    firstReport.summary.filter((item) => item.route === 'about'),
  )
  assert.equal(hashFile(artifact('about', 'desktop')), original[artifact('about', 'desktop')])
  assert.equal(hashFile(artifact('about', 'mobile')), original[artifact('about', 'mobile')])
  assert.equal(
    readJson(artifact('home', 'desktop')).sections.hero.styles.color,
    PHASES.partial.desktop,
  )
  assert.equal(
    readJson(artifact('home', 'mobile')).sections.hero.styles.color,
    PHASES.partial.mobile,
  )

  site.setPhase('recovered')
  const third = await runCli(['--site', siteId, '--from-target'])
  assert.equal(third.code, 0, third.stderr)
  const recoveredReport = readJson(reportFile)
  assert.equal(recoveredReport.status, 'published')
  assert.equal(recoveredReport.published, true)
  assert.equal(recoveredReport.complete, true)
  assert.equal(recoveredReport.summary.length, 4)
  const recoveredHomeDesktop = readJson(artifact('home', 'desktop'))
  const recoveredHomeMobile = readJson(artifact('home', 'mobile'))
  assert.equal(recoveredHomeDesktop.sections.hero.styles.color, PHASES.recovered.desktop)
  assert.equal(recoveredHomeMobile.sections.hero.styles.color, PHASES.recovered.mobile)
  assert.equal(recoveredHomeDesktop.sections.hero.styles['font-size'] !== undefined, true)
  assert.equal(
    recoveredHomeDesktop.sections.hero.probes.heading.styles['font-size'] !== undefined,
    true,
  )
  const recoveredSections = readJson(join(siteRoot, 'sections.json'))
  assert.ok(recoveredSections.home.desktop[0].boxes.desktop.width > 1000)
  assert.ok(recoveredSections.home.mobile[0].boxes.mobile.width < 500)
  assert.equal(recoveredSections.home.desktop[0].boxes.desktop.height, PHASES.recovered.heroHeight)

  const aboutBefore = {
    desktop: hashFile(artifact('about', 'desktop')),
    mobile: hashFile(artifact('about', 'mobile')),
  }
  const aboutRowsBefore = recoveredReport.summary.filter((item) => item.route === 'about')
  site.setPhase('routed')
  const fourth = await runCli(['--site', siteId, '--from-target', '--route', 'home'])
  assert.equal(fourth.code, 0, fourth.stderr)
  const routedReport = readJson(reportFile)
  assert.equal(routedReport.status, 'published')
  assert.equal(routedReport.summary.length, 4)
  assert.deepEqual(
    routedReport.summary.filter((item) => item.route === 'about'),
    aboutRowsBefore,
  )
  assert.equal(hashFile(artifact('about', 'desktop')), aboutBefore.desktop)
  assert.equal(hashFile(artifact('about', 'mobile')), aboutBefore.mobile)
  const routedHomeDesktop = readJson(artifact('home', 'desktop'))
  const routedHomeMobile = readJson(artifact('home', 'mobile'))
  assert.equal(routedHomeDesktop.sections.hero.styles.color, PHASES.routed.desktop)
  assert.equal(routedHomeMobile.sections.hero.styles.color, PHASES.routed.mobile)
  const routedSections = readJson(join(siteRoot, 'sections.json'))
  assert.equal(routedSections.home.desktop[0].boxes.desktop.height, PHASES.routed.heroHeight)
  assert.deepEqual(routedSections.about, recoveredSections.about)
})
