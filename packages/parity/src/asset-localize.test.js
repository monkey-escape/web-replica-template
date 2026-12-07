import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildAssetUrlIndex, localizeAssetUrls, matchAssetUrl } from './asset-localize.js'

const MANIFEST_ITEMS = [
  { key: 'hero.webp', url: 'https://target.test/img/hero.webp?w=800' },
  { key: 'promo.webp', url: 'https://cdn.target.test/img/promo.webp' },
  { key: 'mark.svg', url: 'https://target.test/img/mark.svg' },
  { key: 'site.css', url: 'https://target.test/css/site.css' },
  { key: 'title.ttf', url: 'https://target.test/fonts/title.ttf' },
  { key: 'clip.mp4', url: 'https://target.test/media/clip.mp4' },
  { key: 'local-only.svg', from: '../local/mark.svg' },
]

const BASE = 'https://target.test/home'
const PREFIX = '/media/demo'

function makeIndex() {
  return buildAssetUrlIndex(MANIFEST_ITEMS)
}

function localize(html, options = {}) {
  return localizeAssetUrls(html, {
    index: options.index ?? makeIndex(),
    baseUrl: options.baseUrl ?? BASE,
    mediaPrefix: PREFIX,
    fileExists: options.fileExists ?? (() => true),
  })
}

test('buildAssetUrlIndex keeps exact and no-query lookup', () => {
  const index = makeIndex()
  assert.equal(index.exact.get('https://cdn.target.test/img/promo.webp'), 'promo.webp')
  assert.equal(index.exact.get('https://target.test/img/hero.webp?w=800'), 'hero.webp')
  assert.equal(index.exact.get('https://target.test/img/mark.svg'), 'mark.svg')
  // 同一 key 的 from/local 条目不参与索引。
  assert.equal(index.noQuery.get('https://target.test/img/mark.svg').keys.size, 1)
})

test('matchAssetUrl matches full URL, no-query fallback, and reports ambiguity', () => {
  const index = makeIndex()
  assert.equal(
    matchAssetUrl('https://target.test/img/hero.webp?w=1600&fm=webp', BASE, index).key,
    'hero.webp',
  )
  assert.equal(matchAssetUrl('/img/mark.svg', BASE, index).key, 'mark.svg')
  assert.equal(matchAssetUrl('//target.test/fonts/title.ttf', BASE, index).key, 'title.ttf')
  // data: 和锚点跳过。
  assert.equal(matchAssetUrl('data:image/png;base64,AAA', BASE, index).status, 'skip')
  assert.equal(matchAssetUrl('#top', BASE, index).status, 'skip')
  const ambiguous = buildAssetUrlIndex([
    { key: 'a.png', url: 'https://x.test/p.png?v=1' },
    { key: 'b.png', url: 'https://x.test/p.png?v=2' },
  ])
  assert.equal(
    matchAssetUrl('https://x.test/p.png', 'https://x.test/', ambiguous).status,
    'ambiguous',
  )
})

test('localizeAssetUrls rewrites img src and keeps surrounding bytes', () => {
  const html =
    '<!DOCTYPE html><html><body><img src="https://cdn.target.test/img/promo.webp" alt="Promo"><img src="https://target.test/img/hero.webp?w=800" alt="Hero"><p>keep .desktop text</p></body></html>'
  const result = localize(html)
  assert.ok(result.html.includes(`<img src="${PREFIX}/promo.webp" alt="Promo">`))
  assert.ok(result.html.includes(`<img src="${PREFIX}/hero.webp" alt="Hero">`))
  assert.ok(result.html.includes('keep .desktop text'))
  assert.ok(result.html.startsWith('<!DOCTYPE html>'))
  assert.equal(result.counts.rewritten, 2)
  assert.equal(result.counts.unmapped, 0)
})

test('localizeAssetUrls rewrites root-relative and protocol-relative refs', () => {
  const html =
    '<body><img src="/img/mark.svg"><source src="//target.test/fonts/title.ttf" type="font/ttf"></body>'
  const result = localize(html)
  assert.ok(result.html.includes(`<img src="${PREFIX}/mark.svg">`))
  assert.ok(result.html.includes(`<source src="${PREFIX}/title.ttf"`))
  assert.equal(result.counts.rewritten, 2)
})

test('localizeAssetUrls rewrites srcset with descriptors', () => {
  const html =
    '<body><img srcset="/img/hero.webp?w=800 800w, /img/hero.webp?w=1600 1600w" src="/img/hero.webp?w=800"></body>'
  const result = localize(html)
  assert.ok(
    result.html.includes(
      `srcset="${PREFIX}/hero.webp 800w, ${PREFIX}/hero.webp 1600w" src="${PREFIX}/hero.webp"`,
    ),
  )
  assert.equal(result.counts.rewritten, 3)
})

test('localizeAssetUrls rewrites inline style and style blocks', () => {
  const html = `<body><div style="background:url(/img/mark.svg) no-repeat"></div>
  <style>
    @font-face { font-family: T; src: url('/fonts/title.ttf') format('truetype'); }
    @import "/css/site.css";
    .keep { content: "not a url ref"; }
  </style></body>`
  const result = localize(html)
  assert.ok(result.html.includes(`background:url(${PREFIX}/mark.svg) no-repeat`))
  assert.ok(result.html.includes(`src: url('${PREFIX}/title.ttf')`))
  assert.ok(result.html.includes(`@import "${PREFIX}/site.css"`))
  assert.ok(result.html.includes('.keep { content: "not a url ref"; }'))
  assert.equal(result.counts.rewritten, 3)
})

test('localizeAssetUrls counts missing when the local file is absent', () => {
  const html = '<body><img src="/img/mark.svg"><img src="/media/clip.mp4x"></body>'
  const result = localize(html, { fileExists: () => false })
  assert.ok(result.html.includes('src="/img/mark.svg"'))
  assert.equal(result.counts.rewritten, 0)
  assert.equal(result.counts.missing, 1)
  assert.deepEqual(result.counts.details.missing, ['https://target.test/img/mark.svg'])
})

test('localizeAssetUrls reports unmapped target assets and leaves them hotlinked', () => {
  const html =
    '<body><img src="/img/missing.webp"><a href="/about">About</a><img src="https://other.test/pic.png"></body>'
  const result = localize(html)
  assert.ok(result.html.includes('src="/img/missing.webp"'))
  assert.ok(result.html.includes('href="/about"'))
  assert.equal(result.counts.unmapped, 1)
  assert.deepEqual(result.counts.details.unmapped, ['https://target.test/img/missing.webp'])
  // 页面链接不算 unmapped；外域资源只计 external。
  assert.equal(result.counts.external, 1)
  assert.deepEqual(result.counts.details.external, ['https://other.test/pic.png'])
})

test('localizeAssetUrls does not touch text nodes or script bodies', () => {
  const html = `<body><script>const url = "https://target.test/img/mark.svg"; document.write("<img src='/img/mark.svg'>")</script>
  <pre>src="/img/mark.svg" stays</pre>
  <img src="/img/mark.svg"></body>`
  const result = localize(html)
  assert.ok(result.html.includes('const url = "https://target.test/img/mark.svg"'))
  assert.ok(result.html.includes(`document.write("<img src='/img/mark.svg'>")`))
  assert.ok(result.html.includes(`src="/img/mark.svg" stays`))
  assert.equal(result.counts.rewritten, 1)
})

test('localizeAssetUrls rewrites mapped page links and script srcs without counting them', () => {
  const html = '<body><a href="/img/mark.svg">download</a><script src="/js/app.js"></script></body>'
  const result = localize(html)
  assert.ok(result.html.includes(`<a href="${PREFIX}/mark.svg">download</a>`))
  // 未映射的脚本地址保持原样，交给 check-runtime 在 apps/web 层拦截。
  assert.ok(result.html.includes('src="/js/app.js"'))
  assert.equal(result.counts.unmapped, 0)
})

test('localizeAssetUrls preserves attr order, quoting, and whitespace', () => {
  const html = `<html><head><link rel="stylesheet" href='/css/site.css' media="all">
  <link rel="preload" as="font" href="/fonts/title.ttf" crossorigin></head>
  <body><video poster="/media/clip.mp4" controls muted></video></body></html>`
  const result = localize(html)
  assert.ok(result.html.includes(`href='${PREFIX}/site.css' media="all"`))
  assert.ok(result.html.includes(`href="${PREFIX}/title.ttf" crossorigin`))
  assert.ok(result.html.includes(`poster="${PREFIX}/clip.mp4" controls muted`))
  assert.equal(result.counts.rewritten, 3)
})

test('localizeAssetUrls without an index still classifies target-origin refs', () => {
  const html =
    '<body><img src="/img/mark.svg"><a href="/about">About</a><img src="https://other.test/pic.png"></body>'
  const result = localizeAssetUrls(html, { index: null, baseUrl: BASE, mediaPrefix: PREFIX })
  // 没有映射就不改写，但目标 origin 的资源仍要被点名，第三方只计 external。
  assert.equal(result.html, html)
  assert.equal(result.counts.rewritten, 0)
  assert.equal(result.counts.unmapped, 1)
  assert.deepEqual(result.counts.details.unmapped, ['https://target.test/img/mark.svg'])
  assert.equal(result.counts.external, 1)
  assert.deepEqual(result.counts.details.external, ['https://other.test/pic.png'])
})

test('localizeAssetUrls rewrites og:image and twitter:image content', () => {
  const html =
    '<head><meta property="og:image" content="https://target.test/img/mark.svg"><meta name="twitter:image" content="/img/hero.webp?w=800"><meta name="description" content="not a url, keep /img/mark.svg"></head><body></body>'
  const result = localize(html)
  assert.ok(result.html.includes(`property="og:image" content="${PREFIX}/mark.svg"`))
  assert.ok(result.html.includes(`content="${PREFIX}/hero.webp"`))
  // 普通文本型 meta content 不参与改写。
  assert.ok(result.html.includes('content="not a url, keep /img/mark.svg"'))
  assert.equal(result.counts.rewritten, 2)
})

test('localizeAssetUrls reports unmapped og:image as a target asset', () => {
  const html = '<head><meta property="og:image" content="https://target.test/img/share.png"></head>'
  const result = localize(html, { fileExists: () => false })
  assert.equal(result.counts.unmapped, 1)
  assert.deepEqual(result.counts.details.unmapped, ['https://target.test/img/share.png'])
})

import { localizeCssUrls } from './asset-localize.js'

test('localizeCssUrls resolves refs against the css source URL', () => {
  const css = `@import "theme.css";
  .star { background: url("../img/mark.svg") no-repeat; }
  .png { background: url(/img/hero.webp?w=800); }
  .icon { background: url("data:image/svg+xmlutf8,<svg/>"); }
  .keep { color: red; }`
  const result = localizeCssUrls(css, {
    index: makeIndex(),
    baseUrl: 'https://target.test/css/site.css',
    mediaPrefix: PREFIX,
    fileExists: () => true,
  })
  assert.ok(result.css.includes('@import "theme.css"'))
  // ../img/mark.svg 相对 https://target.test/css/site.css 解析为 /img/mark.svg。
  assert.ok(result.css.includes(`url("${PREFIX}/mark.svg")`))
  assert.ok(result.css.includes(`url(${PREFIX}/hero.webp)`))
  assert.ok(result.css.includes('url("data:image/svg+xmlutf8,<svg/>")'))
  assert.ok(result.css.includes('.keep { color: red; }'))
  assert.equal(result.counts.rewritten, 2)
  // theme.css 不在映射里，保持原样并计入 unmapped。
  assert.equal(result.counts.unmapped, 1)
  assert.deepEqual(result.counts.details.unmapped, ['https://target.test/css/theme.css'])
})

test('localizeCssUrls reports unmapped and missing refs without rewriting them', () => {
  const css = `.a { background: url(/img/missing.webp); }
  .b { background: url(/img/mark.svg); }`
  const result = localizeCssUrls(css, {
    index: makeIndex(),
    baseUrl: 'https://target.test/css/site.css',
    mediaPrefix: PREFIX,
    fileExists: () => false,
  })
  assert.ok(result.css.includes('url(/img/missing.webp)'))
  assert.ok(result.css.includes('url(/img/mark.svg)'))
  assert.equal(result.counts.unmapped, 1)
  assert.deepEqual(result.counts.details.unmapped, ['https://target.test/img/missing.webp'])
  assert.equal(result.counts.missing, 1)
  assert.deepEqual(result.counts.details.missing, ['https://target.test/img/mark.svg'])
})

test('localizeCssUrls skips encoded fragment refs inside data URIs', () => {
  const css = `.icon { background: url("data:image/svg+xml;utf8,<svg viewBox='0 0 130 18'><defs><linearGradient id='a'/></defs><g fill='url(%23a)'><path d='M0 0'/></g></svg>"); }`
  const result = localizeCssUrls(css, {
    index: makeIndex(),
    baseUrl: 'https://target.test/css/site.css',
    mediaPrefix: PREFIX,
    fileExists: () => true,
  })
  // data URI 原样保留，内部 url(%23a) 不算资源引用。
  assert.equal(result.css, css)
  assert.equal(result.counts.rewritten, 0)
  assert.equal(result.counts.unmapped, 0)
})
