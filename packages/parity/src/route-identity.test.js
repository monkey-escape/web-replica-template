import assert from 'node:assert/strict'
import { rebaseInventoryPaths, rebasePathUnderBase } from './route-identity.js'
import { test } from 'node:test'
import {
  documentKeyForRouteKey,
  isHashRouteFragment,
  isTrackingParam,
  normalizePercentEncoding,
  normalizeRouteKey,
  normalizeSignificantQuery,
  routeKeyFromUrl,
  samePageFamily,
  splitRouteKey,
} from './route-identity.js'
import { routeUrl } from './paths.js'

test('hash routes keep their fragment; in-page anchors do not', () => {
  assert.equal(isHashRouteFragment('#/about'), true)
  assert.equal(isHashRouteFragment('#!/settings'), true)
  assert.equal(isHashRouteFragment('#team'), false)
  assert.equal(isHashRouteFragment(''), false)
  assert.equal(normalizeRouteKey('/#/about'), '/#/about')
  assert.equal(normalizeRouteKey('#!/settings'), '/#!/settings')
  assert.equal(normalizeRouteKey('/#team'), '/')
  assert.equal(normalizeRouteKey('/#/about?x=1'), '/#/about?x=1')
  assert.notEqual(normalizeRouteKey('#/settings'), normalizeRouteKey('#!/settings'))
})

test('significant query is sorted, tracking parameters dropped', () => {
  assert.equal(isTrackingParam('utm_source'), true)
  assert.equal(isTrackingParam('gclid'), true)
  assert.equal(isTrackingParam('page'), false)
  assert.equal(normalizeSignificantQuery('?b=2&a=1'), 'a=1&b=2')
  assert.equal(normalizeSignificantQuery('?utm_source=x&page=2'), 'page=2')
  assert.equal(normalizeSignificantQuery('?utm_source=x'), '')
  assert.equal(normalizeRouteKey('/list?b=2&a=1'), '/list?a=1&b=2')
  assert.equal(normalizeRouteKey('/list?utm_source=x'), '/list')
  assert.equal(normalizeRouteKey('/list?page=2#/detail'), '/list?page=2#/detail')
})

test('percent encoding only normalizes unreserved characters', () => {
  assert.equal(normalizePercentEncoding('/%7euser/%2fpath'), '/~user/%2Fpath')
  assert.equal(normalizePercentEncoding('/caf%C3%A9'), '/caf%C3%A9')
})

test('document identity and same-page family', () => {
  assert.equal(documentKeyForRouteKey('/#/about'), '/')
  assert.equal(documentKeyForRouteKey('/atlas/#/settings'), '/atlas/')
  assert.equal(documentKeyForRouteKey('/list?page=2'), '/list?page=2')
  assert.deepEqual(splitRouteKey('/list?b=2&a=1#/detail'), {
    pathname: '/list',
    query: 'b=2&a=1',
    fragment: '#/detail',
    documentKey: '/list?b=2&a=1',
  })
  assert.equal(samePageFamily('/a', '/a/'), true)
  assert.equal(samePageFamily('/a', '/a/?x=1'), false)
  assert.equal(samePageFamily('/a', '/b'), false)
})

test('routeKeyFromUrl normalizes a URL object', () => {
  const url = new URL('https://example.com/a/b?utm_x=1&z=2#/route')
  assert.equal(routeKeyFromUrl(url), '/a/b?z=2#/route')
})

test('routeUrl preserves hash routes and explicit query without encoding the hash', () => {
  assert.equal(routeUrl('http://127.0.0.1:5173', '/#/about'), 'http://127.0.0.1:5173/#/about')
  assert.equal(
    routeUrl('http://127.0.0.1:5173', '/list?page=2'),
    'http://127.0.0.1:5173/list?page=2',
  )
  assert.equal(routeUrl('http://127.0.0.1:5173', '/about/'), 'http://127.0.0.1:5173/about/')
  assert.equal(routeUrl('http://127.0.0.1:5173', '/#/about').includes('%23'), false)
})

test('rebasePathUnderBase strips only the configured site prefix', () => {
  assert.equal(rebasePathUnderBase('/aos/', '/aos'), '/')
  assert.equal(rebasePathUnderBase('/aos/about?x=1#top', '/aos'), '/about?x=1#top')
  assert.equal(rebasePathUnderBase('/other', '/aos'), null)
  assert.equal(rebasePathUnderBase('/aosx', '/aos'), null)
})

test('rebaseInventoryPaths deduplicates and drops outside routes', () => {
  const inventory = {
    routes: [
      { path: '/aos/', sources: [] },
      { path: '/aos/about', sources: [] },
      { path: '/aos/', sources: [] },
      { path: '/other', sources: [] },
    ],
  }
  const rebased = rebaseInventoryPaths(inventory, '/aos')
  assert.deepEqual(
    rebased.routes.map((route) => route.path),
    ['/', '/about'],
  )
  assert.equal(rebased.basePath, '/aos')
})
