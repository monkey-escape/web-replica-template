import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { repoRoot } from './paths.js'

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Original CSS trace fixture</title>
<style>
:root { --card-color: rgb(10, 20, 30); }
@layer base, theme;
@layer base { .card { color: rgb(10, 20, 30); } }
@layer theme { .card { color: var(--card-color); } }
.card { color: rgb(10, 20, 30); }
.wrap { container-type: inline-size; }
.narrow { width: 260px; }
.wide { width: 900px; }
@container (min-width: 600px) {
  .card { color: rgb(0, 128, 0); }
}
.card .label { font-size: 13px; }
.card::before { content: "Pseudo"; color: rgb(1, 2, 3); }
.panel { color: rgb(40, 50, 60); }
.panel.is-open { color: rgb(9, 8, 7); }
</style>
</head>
<body>
<main>
  <section class="wrap narrow">
    <div class="card" data-component="narrow"><span class="label">Narrow</span></div>
  </section>
  <section class="wrap wide">
    <div class="card" data-component="wide"><span class="label">Wide</span></div>
  </section>
  <div class="dup">Duplicate one</div>
  <div class="dup">Duplicate two</div>
  <div class="panel" id="panel" hidden>Panel</div>
  <button id="toggle" type="button">Toggle</button>
</main>
<script>
  document.getElementById('toggle').addEventListener('click', () => {
    const panel = document.getElementById('panel')
    panel.hidden = false
    panel.classList.add('is-open')
  })
</script>
</body>
</html>`

function writeJson(file, value) {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function startFixtureServer() {
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    if (url.pathname === '/' || url.pathname === '/state/' || url.pathname === '/ambiguous/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(FIXTURE_HTML)
      return
    }
    response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<h1>Not found</h1>')
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/trace-css.mjs', ...args], {
      cwd: repoRoot,
      env: process.env,
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`trace-css timed out\n${stdout}\n${stderr}`))
    }, 60000)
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

async function trace(args) {
  const result = await runCli(args)
  let payload
  try {
    payload = JSON.parse(result.stdout)
  } catch (error) {
    throw new Error(
      `trace-css did not print JSON: ${error.message}\n${result.stdout}\n${result.stderr}`,
    )
  }
  return { ...result, payload }
}

test('trace-css CLI reports local container, layer, var(), pseudo, probe, state and ambiguity evidence', async (t) => {
  const siteId = `task013-css-${process.pid}-${Date.now().toString(36)}`
  const profileFile = join(repoRoot, 'tests/parity/profiles', `${siteId}.json`)
  const siteRoot = join(repoRoot, 'fixtures/sites', siteId)
  const site = await startFixtureServer()
  t.after(async () => {
    await site.close()
    rmSync(profileFile, { force: true })
    rmSync(siteRoot, { recursive: true, force: true })
  })

  writeJson(profileFile, {
    siteId,
    baseUrl: site.origin,
    targetBaseUrl: site.origin,
    semanticDom: { enabled: true },
    routes: [
      { name: 'containers', path: '/', mode: 'strict' },
      {
        name: 'state',
        path: '/state/',
        mode: 'strict',
        semanticState: {
          name: 'menu-open',
          viewports: ['desktop'],
          target: { selector: '#toggle', expect: { selector: '#panel', visible: true } },
          local: { selector: '#toggle', expect: { selector: '#panel', visible: true } },
        },
      },
      { name: 'ambiguous', path: '/ambiguous/', mode: 'strict' },
    ],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ],
  })
  const sections = {
    narrow: {
      id: 'narrow',
      selector: '.narrow .card',
      styleProbes: [{ id: 'label', selector: '.label' }],
    },
    wide: { id: 'wide', selector: '.wide .card' },
    dup: { id: 'dup', selector: '.dup' },
  }
  writeJson(join(siteRoot, 'sections.json'), {
    containers: {
      desktop: [sections.narrow, sections.wide],
      mobile: [sections.narrow, sections.wide],
    },
    state: {
      desktop: [{ id: 'panel', selector: '#panel' }],
      mobile: [{ id: 'panel', selector: '#panel' }],
    },
    ambiguous: { desktop: [sections.dup], mobile: [sections.dup] },
  })

  const narrow = await trace([
    '--site',
    siteId,
    '--route',
    'containers',
    '--viewport',
    'desktop',
    '--section',
    'narrow',
    '--property',
    'color',
    '--side',
    'clone',
  ])
  assert.equal(narrow.code, 0, narrow.stderr)
  assert.equal(narrow.payload.status, 'ok')
  assert.equal(narrow.payload.side, 'clone')
  assert.equal(narrow.payload.computed.value, 'rgb(10, 20, 30)')
  assert.equal(narrow.payload.matched.selection.winner, null)
  assert.equal(narrow.payload.matched.selection.ambiguous, true)
  assert.equal(narrow.payload.matched.selection.sameValueSources, true)
  assert.equal(narrow.payload.matched.candidateCount >= 3, true)
  assert.equal(
    narrow.payload.matched.candidates.every((candidate) => candidate.evidence === 'candidate'),
    true,
  )
  assert.equal(
    narrow.payload.matched.candidates.some((candidate) =>
      candidate.conditions.layers.some((layer) => layer.text === 'theme'),
    ),
    true,
  )
  assert.equal(
    narrow.payload.matched.candidates.some((candidate) =>
      candidate.declarations.some(
        (declaration) =>
          declaration.raw.includes('var(--card-color)') &&
          declaration.varRefs.includes('--card-color'),
      ),
    ),
    true,
  )
  const variable = narrow.payload.variables.find((item) => item.name === '--card-color')
  assert.equal(variable.value, 'rgb(10, 20, 30)')
  assert.equal(narrow.payload.matched.stylesheets[0].sourceURL, `${site.origin}/`)
  assert.equal(narrow.payload.matched.stylesheets[0].isInline, true)
  assert.match(narrow.payload.matched.stylesheets[0].contentHash, /^[a-f0-9]{64}$/)

  const wide = await trace([
    '--site',
    siteId,
    '--route',
    'containers',
    '--viewport',
    'desktop',
    '--section',
    'wide',
    '--property',
    'color',
    '--side',
    'clone',
  ])
  assert.equal(wide.code, 0, wide.stderr)
  assert.equal(wide.payload.computed.value, 'rgb(0, 128, 0)')
  assert.equal(
    wide.payload.matched.candidates.some((candidate) =>
      candidate.conditions.containerQueries.some((query) =>
        query.text.includes('min-width: 600px'),
      ),
    ),
    true,
  )

  const target = await trace([
    '--site',
    siteId,
    '--route',
    'containers',
    '--viewport',
    'desktop',
    '--section',
    'wide',
    '--property',
    'color',
    '--side',
    'target',
  ])
  assert.equal(target.code, 0, target.stderr)
  assert.equal(target.payload.side, 'target')
  assert.equal(target.payload.computed.value, 'rgb(0, 128, 0)')
  assert.equal(target.payload.section.selectorSource, 'clone-selector')

  const pseudo = await trace([
    '--site',
    siteId,
    '--route',
    'containers',
    '--viewport',
    'desktop',
    '--section',
    'narrow',
    '--property',
    'content',
    '--side',
    'clone',
    '--pseudo',
    'before',
  ])
  assert.equal(pseudo.code, 0, pseudo.stderr)
  assert.equal(pseudo.payload.pseudo.cdpType, 'before')
  assert.equal(pseudo.payload.computed.value, '"Pseudo"')
  assert.equal(
    pseudo.payload.matched.candidates.some((candidate) => candidate.sourceKind === 'pseudo'),
    true,
  )

  const probe = await trace([
    '--site',
    siteId,
    '--route',
    'containers',
    '--viewport',
    'desktop',
    '--section',
    'narrow',
    '--property',
    'font-size',
    '--side',
    'clone',
    '--probe',
    'label',
  ])
  assert.equal(probe.code, 0, probe.stderr)
  assert.equal(probe.payload.node.kind, 'probe')
  assert.equal(probe.payload.computed.value, '13px')

  const state = await trace([
    '--site',
    siteId,
    '--route',
    'state',
    '--viewport',
    'desktop',
    '--section',
    'panel',
    '--property',
    'color',
    '--side',
    'clone',
    '--state',
    'menu-open',
  ])
  assert.equal(state.code, 0, state.stderr)
  assert.equal(state.payload.state, 'menu-open')
  assert.equal(state.payload.action.kind, 'click')
  assert.equal(state.payload.computed.value, 'rgb(9, 8, 7)')

  const missing = await trace([
    '--site',
    siteId,
    '--route',
    'containers',
    '--viewport',
    'desktop',
    '--section',
    'narrow',
    '--property',
    'backdrop-filter',
    '--side',
    'clone',
  ])
  assert.equal(missing.code, 0, missing.stderr)
  assert.equal(missing.payload.matched.candidateCount, 0)
  assert.equal(missing.payload.matched.selection.reason, 'no-candidate')
  assert.equal(missing.payload.matched.evidenceMissing.includes('declaration'), true)

  const inherited = await trace([
    '--site',
    siteId,
    '--route',
    'containers',
    '--viewport',
    'desktop',
    '--section',
    'narrow',
    '--property=--card-color',
    '--side',
    'clone',
  ])
  assert.equal(inherited.code, 0, inherited.stderr)
  assert.equal(inherited.payload.computed.value, 'rgb(10, 20, 30)')
  assert.equal(
    inherited.payload.matched.candidates.some((candidate) => candidate.sourceKind === 'inherited'),
    true,
  )

  const ambiguous = await trace([
    '--site',
    siteId,
    '--route',
    'ambiguous',
    '--viewport',
    'desktop',
    '--section',
    'dup',
    '--property',
    'color',
    '--side',
    'clone',
  ])
  assert.equal(ambiguous.code, 1)
  assert.equal(ambiguous.payload.status, 'error')
  assert.equal(ambiguous.payload.diagnostics[0].code, 'node-ambiguous')
})
