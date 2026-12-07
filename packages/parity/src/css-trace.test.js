import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CssTraceError,
  MAX_CANDIDATES,
  buildTraceFailure,
  extractVarNames,
  normalizeProperty,
  normalizePseudo,
  parseDeclarationSnippet,
} from './css-trace.js'

test('declaration snippets keep raw var(), strings, url data, comments and !important', () => {
  const parsed = parseDeclarationSnippet(`
    color: var(--brand, rgb(1, 2, 3));
    background-image: url("data:image/svg+xml;utf8,<svg></svg>");
    content: "a;b:c";
    /* margin: 99px; */
    padding: calc(1px + 2px) !important
  `)
  assert.equal(parsed.supported, true)
  assert.equal(parsed.declarations.length, 4)
  assert.deepEqual(parsed.declarations[0], {
    name: 'color',
    value: 'var(--brand, rgb(1, 2, 3))',
    important: false,
  })
  assert.equal(parsed.declarations[1].value, 'url("data:image/svg+xml;utf8,<svg></svg>")')
  assert.equal(parsed.declarations[2].value, '"a;b:c"')
  assert.deepEqual(parsed.declarations[3], {
    name: 'padding',
    value: 'calc(1px + 2px)',
    important: true,
  })
})

test('declaration parser rejects whole rule blocks instead of pretending to do cascade work', () => {
  const parsed = parseDeclarationSnippet('.card { color: red }')
  assert.equal(parsed.supported, false)
  assert.deepEqual(parsed.declarations, [])
})

test('var() references are deduplicated and preserve custom property case', () => {
  assert.deepEqual(
    extractVarNames('linear-gradient(var(--Brand), var(--gap, 4px), var(--Brand))'),
    ['--Brand', '--gap'],
  )
})

test('property and pseudo inputs fail with explicit diagnostics', () => {
  assert.equal(normalizeProperty('Color'), 'color')
  assert.equal(normalizeProperty('--Brand'), '--Brand')
  assert.throws(() => normalizeProperty('color; display'), CssTraceError)
  assert.equal(normalizePseudo('before').selector, '::before')
  assert.equal(normalizePseudo('::before').cdpType, 'before')
  assert.equal(normalizePseudo(':marker').legacy, true)
  assert.throws(() => normalizePseudo('view-transition'), /not in the supported/)
})

test('trace failure payload is bounded, read-only and machine-readable', () => {
  const payload = buildTraceFailure({
    error: new CssTraceError('node-ambiguous', 'two nodes', { count: 2 }),
    options: { siteId: 'example', side: 'clone', route: 'home', section: 'hero' },
  })
  assert.equal(payload.kind, 'css-trace')
  assert.equal(payload.status, 'error')
  assert.equal(payload.readOnly, true)
  assert.equal(payload.section, 'hero')
  assert.equal(payload.diagnostics[0].code, 'node-ambiguous')
  assert.equal(payload.diagnostics[0].details.count, 2)
  assert.ok(MAX_CANDIDATES > 0)
})
