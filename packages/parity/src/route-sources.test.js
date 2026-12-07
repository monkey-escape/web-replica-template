import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { isGzipBuffer, parseRobots, parseSitemap, robotsRuleFor } from './sitemaps.js'
import {
  extractBaseHref,
  extractBundleRoutes,
  extractCanonicalUrl,
  extractHtmlLinks,
  extractScriptUrls,
  nextBuildId,
} from './route-sources.js'

test('sitemapindex and urlset are both readable', () => {
  const index = parseSitemap('<sitemapindex><sitemap><loc>/a.xml</loc></sitemap></sitemapindex>')
  assert.equal(index.format, 'sitemapindex')
  assert.equal(index.supported, true)
  assert.deepEqual(index.locations, ['/a.xml'])
  assert.equal(parseSitemap('<html></html>').format, 'unknown')
})

test('gzip magic is detected', () => {
  assert.equal(isGzipBuffer(gzipSync('<urlset/>')), true)
  assert.equal(isGzipBuffer(new Uint8Array([0x3c, 0x75])), false)
})

test('robots.txt collects sitemaps and longest-match rules', () => {
  const robots = parseRobots(`
    User-agent: *
    Disallow: /private
    Allow: /private/public
    Sitemap: https://example.com/sitemap.xml

    User-agent: BadBot
    Disallow: /
  `)
  assert.deepEqual(robots.sitemaps, ['https://example.com/sitemap.xml'])
  assert.equal(robotsRuleFor('/private/x', robots.rules)?.pattern, '/private')
  assert.equal(robotsRuleFor('/private/public/x', robots.rules), null)
  assert.equal(robotsRuleFor('/public', robots.rules), null)
})

test('a multi-agent robots group applies when it contains the wildcard', () => {
  const robots = parseRobots(`
    User-agent: Googlebot
    User-agent: *
    Disallow: /blocked
  `)
  assert.equal(robotsRuleFor('/blocked/page', robots.rules)?.pattern, '/blocked')
})

test('HTML links cover anchors, link rel, iframe, GET form, and meta refresh', () => {
  const html = `<!doctype html><html><head>
    <link rel="canonical" href="/canonical" />
    <link rel="alternate" hreflang="fr" href="/fr/" />
    <link rel="prefetch" href="/prefetched" />
    <link rel="prefetch" as="image" href="/picture.png" />
    <link rel="alternate" type="application/rss+xml" href="/feed/" />
    <link rel="alternate" type="application/json+oembed" href="/oembed?url=x" />
    <meta http-equiv="refresh" content="0; url=/refreshed" />
  </head><body>
    <a href="/a">A</a>
    <a data-href="/not-a-real-href">Data href</a>
    <a xlink:href="/svg-link">SVG link</a>
    <area href="/b" />
    <iframe src="/frame"></iframe>
    <form method="get" action="/search"><input name="q" /></form>
    <form method="post" action="/submit"></form>
  </body></html>`
  const links = extractHtmlLinks(html, 'https://example.com/')
  const keys = links.map((link) => `${link.kind}:${new URL(link.url).pathname}`)
  assert.deepEqual(keys.sort(), [
    'form-action:/search',
    'iframe:/frame',
    'link-rel:/canonical',
    'link-rel:/fr/',
    'link-rel:/prefetched',
    'meta-refresh:/refreshed',
    'page-link:/a',
    'page-link:/b',
    'page-link:/svg-link',
  ])
  assert.equal(extractCanonicalUrl(html, 'https://example.com/').pathname, '/canonical')
})

test('base href redirects relative link resolution', () => {
  const html = '<base href="https://example.com/sub/"><a href="page">Page</a>'
  const base = extractBaseHref(html, 'https://example.com/')
  assert.equal(base.toString(), 'https://example.com/sub/')
  const links = extractHtmlLinks(html, base)
  assert.equal(new URL(links[0].url).pathname, '/sub/page')
})

test('script discovery includes src, modulepreload, and Next build id', () => {
  const html = `<script src="/app.js"></script>
    <link rel="modulepreload" href="/chunk.js">
    <link rel="preload" as="style" href="/x.css">
    <script>window.__NEXT_DATA__ = {"buildId":"abc123"}</script>`
  const urls = extractScriptUrls(html, 'https://example.com/').map((url) => url.pathname)
  assert.deepEqual(urls.sort(), ['/app.js', '/chunk.js'])
  assert.equal(nextBuildId(html), 'abc123')
})

test('bundle route literals and templates are separated', () => {
  const code = `
    const routes = [{ path: "/shop" }, { path: "/product/:id" }, { to: "/contact" }]
    if (window.location.pathname === "/legacy") navigate("/new")
    history.pushState({}, "", "/history")
    const asset = "/static/app.js"
  `
  const parsed = extractBundleRoutes(code)
  assert.deepEqual(parsed.literals.sort(), ['/contact', '/history', '/legacy', '/new', '/shop'])
  assert.deepEqual(parsed.templates, ['/product/:id'])
})

test('build manifest keys are only read in manifest mode', () => {
  const code = 'self.__BUILD_MANIFEST={"/":["static/a.js"],"/about":["static/b.js"]}'
  assert.deepEqual(extractBundleRoutes(code).literals, [])
  assert.deepEqual(extractBundleRoutes(code, { manifest: true }).literals.sort(), ['/', '/about'])
})

test('extractHtmlLinks skips attachment and asset links', () => {
  const html =
    '<a href="/about.html">About</a><a href="/files/catalog.pdf">PDF</a><a href="/files/bundle.zip">ZIP</a><a href="/docs/plan.docx">Doc</a><a href="/img/a.png">Img</a>'
  const links = extractHtmlLinks(html, 'https://target.test/')
  assert.deepEqual(
    links.map((link) => link.url.pathname),
    ['/about.html'],
  )
})
