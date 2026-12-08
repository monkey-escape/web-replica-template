import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  checkFileSoup,
  checkMaintainability,
  checkSpaHygiene,
  detectsVueRouter,
  findHotlinks,
  findSpaClickHijacks,
  findSpaRawInternalAnchors,
  isSpaInternalDocumentHref,
  tokenColorValues,
  stripHtmlComments,
} from './maintain.js'

test('hotlinks catch remote images and fonts, not ordinary anchors', () => {
  const source = `
    <a href="https://www.example.com/about">About</a>
    <img src="https://cdn.example.com/hero.png" alt="" />
    <p style="background:url(https://cdn.example.com/bg.jpg)"></p>
    <img src="/media/example/mark.svg" alt="" />
  `
  assert.deepEqual(findHotlinks(source).sort(), [
    'https://cdn.example.com/bg.jpg',
    'https://cdn.example.com/hero.png',
  ])
})

test('readable files pass soup limits and oversized ones fail', () => {
  assert.equal(
    checkFileSoup('a\n'.repeat(10), { maxLines: 20, maxBytes: 1000, maxAverageLineLength: 240 })
      .length,
    0,
  )
  const long = checkFileSoup('a\n'.repeat(30), {
    maxLines: 20,
    maxBytes: 10_000,
    maxAverageLineLength: 240,
  })
  assert.equal(
    long.some((item) => item.kind === 'source-too-long'),
    true,
  )
  const minified = checkFileSoup('x'.repeat(300), {
    maxLines: 1200,
    maxBytes: 10_000,
    maxAverageLineLength: 240,
  })
  assert.equal(
    minified.some((item) => item.kind === 'source-unreadable'),
    true,
  )
})

test('maintainability fails a soup page with a hotlink and unused tokens', () => {
  const root = mkdtempSync(join(tmpdir(), 'maintain-'))
  const dir = join(root, 'apps/web/src')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(root, 'apps/web/index.html'), `<img src="https://target.example/a.png">\n`)
  writeFileSync(join(dir, 'style.css'), 'body{color:#000}\n')
  const result = checkMaintainability(root, { tokens: { color: { ink: '#112233' } } })
  assert.equal(result.pass, false)
  assert.equal(
    result.failures.some((item) => item.kind === 'hotlink'),
    true,
  )
  assert.equal(
    result.failures.some((item) => item.kind === 'tokens-unused'),
    true,
  )
  rmSync(root, { recursive: true, force: true })
})

test('token colors are collected from nested analysis objects', () => {
  assert.deepEqual(tokenColorValues({ color: { ink: '#112233', paper: '#fff' } }).sort(), [
    '#112233',
    '#fff',
  ])
})

test('findHotlinks skips references inside HTML comments', () => {
  const source = [
    '<body>',
    '<!-- <script src="http://localhost:3002/dist/aos.js"></script> -->',
    '<!--[if lt IE 9]><script src="http://html5shim.googlecode.com/svn/trunk/html5.js"></script><![endif]-->',
    '<script src="https://cdn.example.com/app.js"></script>',
    '</body>',
  ].join('\n')
  assert.deepEqual(findHotlinks(source), ['https://cdn.example.com/app.js'])
})

test('stripHtmlComments keeps script strings intact while removing real comments', () => {
  const source = '<script>const s = "<!-- not a comment -->"</script><!-- real --><p>x</p>'
  const stripped = stripHtmlComments(source)
  assert.ok(stripped.includes('"<!-- not a comment -->"'), 'script string must survive')
  assert.ok(!stripped.includes('real'))
})

test('checkMaintainability treats .vue components as source files', async () => {
  const { checkMaintainability } = await import('./maintain.js')
  const root = mkdtempSync(join(tmpdir(), 'replica-maintain-vue-'))
  mkdirSync(join(root, 'apps/web/src'), { recursive: true })
  const longSfc = `<template>\n${'  <div>row</div>\n'.repeat(1300)}</template>\n`
  writeFileSync(join(root, 'apps/web/src/BigPage.vue'), longSfc)
  try {
    const result = checkMaintainability(root)
    assert.ok(
      result.failures.some(
        (item) => item.kind === 'source-too-long' && item.item.includes('BigPage.vue'),
      ),
      JSON.stringify(result.failures),
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('checkMaintainability skips vendored capture assets', async () => {
  const { checkMaintainability } = await import('./maintain.js')
  const root = mkdtempSync(join(tmpdir(), 'replica-maintain-vendor-'))
  mkdirSync(join(root, 'apps/web/src/styles/vendor'), { recursive: true })
  const minified = `.a{color:red}${'.b{display:block}'.repeat(4000)}\n`
  writeFileSync(join(root, 'apps/web/src/styles/vendor/site.css'), minified)
  writeFileSync(join(root, 'apps/web/src/styles/ui.min.css'), minified)
  try {
    const result = checkMaintainability(root)
    assert.equal(result.pass, true, JSON.stringify(result.failures))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('token usage counts vendored stylesheets as consumers', async () => {
  const { checkMaintainability } = await import('./maintain.js')
  const root = mkdtempSync(join(tmpdir(), 'replica-maintain-tokens-'))
  mkdirSync(join(root, 'apps/web/src/styles/vendor'), { recursive: true })
  writeFileSync(join(root, 'apps/web/src/styles/vendor/site.css'), '.a{color:#123456}\n')
  try {
    const result = checkMaintainability(root, { tokens: { color: { ink: '#123456' } } })
    assert.equal(result.pass, true, JSON.stringify(result.failures))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('spa internal href classifier allows media assets and out-of-app urls', () => {
  assert.equal(isSpaInternalDocumentHref('/hyyy/hyls.html'), true)
  assert.equal(isSpaInternalDocumentHref('/index.html'), true)
  assert.equal(isSpaInternalDocumentHref('/'), true)
  assert.equal(isSpaInternalDocumentHref('#section'), false)
  assert.equal(isSpaInternalDocumentHref('/media/site/a.png'), false)
  assert.equal(isSpaInternalDocumentHref('/static/a.pdf'), false)
  assert.equal(isSpaInternalDocumentHref('https://example.com/x'), false)
  assert.equal(isSpaInternalDocumentHref('mailto:a@b.c'), false)
})

test('findSpaRawInternalAnchors skips out-of-scope and only reads template', () => {
  const source = `
<script setup>
const demo = '<a href="/script-only.html">x</a>'
</script>
<template>
  <a class="link" href="/hyyy/hyls.html">history</a>
  <a data-out-of-scope="true" href="/detail.html">skip</a>
  <a href="/media/site/x.png">asset</a>
  <a href="https://beian.miit.gov.cn/" target="_blank">ext</a>
</template>
`
  assert.deepEqual(findSpaRawInternalAnchors(source), ['/hyyy/hyls.html'])
})

test('findSpaClickHijacks catches installLinkRouter and document click shape', () => {
  assert.deepEqual(findSpaClickHijacks('export function installLinkRouter(router) {}'), [
    'installLinkRouter',
  ])
  const hijack = `
    document.addEventListener('click', (event) => {
      const anchor = event.target.closest('a[href]')
      router.push(anchor.getAttribute('href'))
    })
  `
  assert.ok(findSpaClickHijacks(hijack).includes('document-click-a-href-router'))
})

test('spa hygiene stays off without vue-router', () => {
  const root = mkdtempSync(join(tmpdir(), 'replica-spa-off-'))
  mkdirSync(join(root, 'apps/web/src'), { recursive: true })
  writeFileSync(join(root, 'apps/web/package.json'), JSON.stringify({ name: 'web', private: true }))
  writeFileSync(
    join(root, 'apps/web/src/Page.vue'),
    '<template><a href="/about.html">About</a></template>\n',
  )
  try {
    assert.equal(detectsVueRouter(root), false)
    const hygiene = checkSpaHygiene(root)
    assert.equal(hygiene.enabled, false)
    assert.equal(hygiene.failures.length, 0)
    const maintain = checkMaintainability(root)
    assert.equal(
      maintain.failures.some((item) => item.kind === 'spa-raw-internal-anchor'),
      false,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('spa hygiene fails raw internal anchors and click hijack when vue-router is present', () => {
  const root = mkdtempSync(join(tmpdir(), 'replica-spa-on-'))
  mkdirSync(join(root, 'apps/web/src'), { recursive: true })
  writeFileSync(
    join(root, 'apps/web/package.json'),
    JSON.stringify({
      name: 'web',
      private: true,
      dependencies: { 'vue-router': '^4.0.0' },
    }),
  )
  writeFileSync(
    join(root, 'apps/web/src/Page.vue'),
    '<template><a class="link" href="/about.html">About</a></template>\n',
  )
  writeFileSync(
    join(root, 'apps/web/src/link-router.ts'),
    "export function installLinkRouter(router) { router.push('/') }\n",
  )
  try {
    assert.equal(detectsVueRouter(root), true)
    const result = checkMaintainability(root)
    assert.equal(result.pass, false)
    assert.ok(
      result.failures.some((item) => item.kind === 'spa-raw-internal-anchor'),
      JSON.stringify(result.failures),
    )
    assert.ok(
      result.failures.some((item) => item.kind === 'spa-click-hijack-primary'),
      JSON.stringify(result.failures),
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
