import assert from 'node:assert/strict'
import test from 'node:test'
import { detectHydration, hydrationLabel } from './hydration.js'

test('detectHydration marks Next and Nuxt shells as required', () => {
  const next = detectHydration('<script id="__NEXT_DATA__" type="application/json">{}</script>')
  assert.equal(next.required, true)
  assert.equal(next.framework, 'react-next')
  assert.equal(hydrationLabel(next), 'react-next')

  const nuxt = detectHydration('<div id="__nuxt"></div><script src="/_nuxt/entry.js"></script>')
  assert.equal(nuxt.required, true)
  assert.equal(nuxt.framework, 'vue-nuxt')
})

test('detectHydration keeps Astro capo advisory instead of required', () => {
  const astro = detectHydration('<html data-capo=""><body><main>static</main></body></html>')
  assert.equal(astro.required, false)
  assert.equal(astro.advisory, true)
  assert.equal(astro.framework, 'astro')
  assert.equal(hydrationLabel(astro), 'partial')
})

test('detectHydration treats plain HTML and module scripts as static', () => {
  const plain = detectHydration(
    '<html><body><script type="module" src="/app.js"></script></body></html>',
  )
  assert.equal(plain.required, false)
  assert.equal(plain.advisory, false)
  assert.equal(hydrationLabel(plain), 'static')
})
