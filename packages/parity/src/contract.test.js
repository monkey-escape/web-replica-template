import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkContract } from './contract.js'

function fakeFetch(map) {
  return async (url) => {
    const key = String(url)
    const value = map[key] ?? { status: 404, type: 'text/html' }
    if (value.redirect) {
      return new Response('', {
        status: value.status ?? 302,
        headers: { location: value.redirect },
      })
    }
    return new Response(value.body ?? '<html></html>', {
      status: value.status ?? 200,
      headers: { 'content-type': value.type ?? 'text/html' },
    })
  }
}

test('contract matches status, final path, and content type', async () => {
  const target = 'https://target.example'
  const clone = 'http://127.0.0.1:5173'
  const fetchImpl = fakeFetch({
    [`${target}/`]: { status: 200, type: 'text/html' },
    [`${clone}/`]: { status: 200, type: 'text/html' },
    [`${target}/about/`]: { status: 200, type: 'text/html' },
    [`${clone}/about/`]: { status: 200, type: 'text/html' },
    [`${target}/list?page=2`]: { status: 200, type: 'text/html' },
    [`${clone}/list?page=2`]: { status: 200, type: 'text/html' },
  })
  const result = await checkContract({
    routes: [
      { name: 'home', path: '/' },
      { name: 'about', path: '/about/' },
      { name: 'page2', path: '/list?page=2' },
    ],
    targetOrigin: target,
    cloneOrigin: clone,
    fetchImpl,
  })
  assert.equal(result.ok, true)
  assert.equal(result.results.length, 3)
})

test('contract reports status, path, and redirect differences', async () => {
  const target = 'https://target.example'
  const clone = 'http://127.0.0.1:5173'
  const fetchImpl = fakeFetch({
    [`${target}/`]: { status: 200, type: 'text/html' },
    [`${clone}/`]: { status: 200, type: 'text/html' },
    [`${target}/old`]: { status: 302, redirect: `${target}/new` },
    [`${target}/new`]: { status: 200, type: 'text/html' },
    [`${clone}/old`]: { status: 200, type: 'text/html' },
  })
  const result = await checkContract({
    routes: [{ name: 'old', path: '/old' }],
    targetOrigin: target,
    cloneOrigin: clone,
    fetchImpl,
  })
  assert.equal(result.ok, false)
  assert.match(result.failures[0].errors.join('\n'), /final path/)
})

test('contract reports a title mismatch even when status and path match', async () => {
  const fetchImpl = async (url) => {
    const target = String(url).startsWith('https://target.example')
    return new Response(
      `<html><head><title>${target ? 'Target home' : 'Wrong clone'}</title></head></html>`,
      { status: 200, headers: { 'content-type': 'text/html' } },
    )
  }
  const result = await checkContract({
    routes: [{ name: 'home', path: '/' }],
    targetOrigin: 'https://target.example',
    cloneOrigin: 'http://127.0.0.1:5173',
    fetchImpl,
  })
  assert.equal(result.ok, false)
  assert.match(result.failures[0].errors.join('\n'), /title/)
})

test('contract treats deploy base paths as prefixes, not route identity', async () => {
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname
    if (path === '/' || path === '/sr/') {
      return new Response('<html><head><title>ScrollReveal</title></head><body>ok</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    }
    return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } })
  }
  const result = await checkContract({
    routes: [{ name: 'home', path: '/' }],
    targetOrigin: 'https://target.test',
    cloneOrigin: 'http://127.0.0.1:5173',
    fetchImpl,
    cloneBasePath: '/sr',
  })
  assert.equal(result.ok, true, JSON.stringify(result.results?.[0]?.errors))
})

test('contract can read the clone title at runtime for SPA shells', async () => {
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname
    const title = path === '/guide/' ? 'Guide' : 'Shell'
    return new Response(`<html><head><title>${title}</title></head><body></body></html>`, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })
  }
  const result = await checkContract({
    routes: [{ name: 'guide', path: '/guide/' }],
    targetOrigin: 'https://target.test',
    cloneOrigin: 'http://127.0.0.1:5173',
    fetchImpl,
    cloneTitle: async () => 'Guide',
  })
  assert.equal(result.ok, true, JSON.stringify(result.results?.[0]?.errors))
})
