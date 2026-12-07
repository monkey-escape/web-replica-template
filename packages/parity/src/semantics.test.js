import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_SEMANTIC_STATE,
  compareSemanticFixture,
  diffSemanticNodes,
  normalizeSemanticState,
  parseAriaSnapshot,
  semanticDisclosureEnabled,
  semanticDomEnabled,
  semanticSelectors,
  semanticStatesForViewport,
  semanticsPath,
} from './semantics.js'

const HEADER_SNAPSHOT = `- banner:
  - button "Menu" [expanded=false]
  - navigation "Primary":`

test('ARIA projection keeps roles, names, labels, levels, order, and control state', () => {
  const nodes = parseAriaSnapshot(`- banner:
  - link "Home":
    - /url: /
- main:
  - heading "Welcome" [level=1]
  - paragraph: Read the intro
  - checkbox "Agree" [checked]
  - button "Send" [disabled]`)
  assert.equal(nodes[0].role, 'banner')
  assert.equal(nodes[0].children[0].role, 'link')
  assert.equal(nodes[0].children[0].name, 'Home')
  assert.equal(nodes[1].children[0].role, 'heading')
  assert.equal(nodes[1].children[0].name, 'Welcome')
  assert.deepEqual(nodes[1].children[0].states, ['level=1'])
  assert.equal(nodes[1].children[1].role, 'paragraph')
  assert.equal(nodes[1].children[1].children[0].text, 'Read the intro')
  assert.deepEqual(nodes[1].children[2].states, ['checked'])
  assert.deepEqual(nodes[1].children[3].states, ['disabled'])
})

test('real multi-state button keeps every state and the text that follows', () => {
  const nodes = parseAriaSnapshot(`- banner:
  - button "Menu" [disabled] [expanded] [pressed]
  - text: Menu items`)
  assert.deepEqual(nodes[0].children[0].states, ['disabled', 'expanded', 'pressed'])
  assert.equal(nodes[0].children[1].role, 'text')
  assert.equal(nodes[0].children[1].text, 'Menu items')
})

test('consecutive state groups stop at inline text', () => {
  const nodes = parseAriaSnapshot('- button "Menu" [disabled] [expanded] [pressed]: Open menu')
  assert.deepEqual(nodes[0].states, ['disabled', 'expanded', 'pressed'])
  assert.equal(nodes[0].children[0].text, 'Open menu')
})

test('semantic wrappers with no role or label do not create differences', () => {
  const wrapped = parseAriaSnapshot(`- main:
  - paragraph: Hello world`)
  const plain = parseAriaSnapshot(`- main:
  - paragraph: Hello world`)
  assert.deepEqual(diffSemanticNodes(wrapped, plain, { section: 'hero' }), [])
})

test('button downgraded to text is named by section and node', () => {
  const button = parseAriaSnapshot('- banner:\n  - button "Menu"')
  const text = parseAriaSnapshot('- banner:\n  - text: Menu')
  const failures = diffSemanticNodes(button, text, { section: 'site-header' })
  assert.equal(failures[0].kind, 'semantic-role')
  assert.equal(failures[0].section, 'site-header')
  assert.match(failures[0].item, /button "Menu"/)
  assert.match(failures[0].item, /text "Menu"/)
})

test('heading level mismatch is reported as a semantic level difference', () => {
  const h1 = parseAriaSnapshot('- heading "Welcome" [level=1]')
  const h2 = parseAriaSnapshot('- heading "Welcome" [level=2]')
  const failures = diffSemanticNodes(h1, h2, { section: 'hero' })
  assert.equal(failures.length, 1)
  assert.equal(failures[0].kind, 'semantic-level')
  assert.equal(failures[0].section, 'hero')
  assert.match(failures[0].item, /level=1.*level=2/)
})

test('missing and extra semantic nodes keep order evidence', () => {
  const expected = parseAriaSnapshot('- main:\n  - heading "A"\n  - button "B"')
  const actual = parseAriaSnapshot('- main:\n  - button "B"')
  const failures = diffSemanticNodes(expected, actual, { section: 'hero' })
  assert.equal(failures[0].kind, 'semantic-node-missing')
  assert.match(failures[0].item, /heading "A"/)
})

test('semantic profile opt-in selects routes and viewport-specific click states', () => {
  const profile = { semanticDom: { enabled: true, routes: ['home'] } }
  const route = {
    name: 'home',
    semanticState: {
      name: 'menu-open',
      viewports: ['mobile'],
      target: { selector: '#target-toggle', expect: { selector: '#target-panel' } },
      local: { selector: '#local-toggle', expect: '#local-panel' },
    },
  }
  assert.equal(semanticDomEnabled(profile, route), true)
  assert.equal(semanticDomEnabled(profile, { name: 'about' }), false)
  assert.equal(semanticDomEnabled({ semanticDom: false }, route), false)
  assert.equal(semanticStatesForViewport(profile, route, 'desktop').length, 1)
  const mobile = semanticStatesForViewport(profile, route, 'mobile')
  assert.deepEqual(
    mobile.map((state) => state.name),
    [DEFAULT_SEMANTIC_STATE, 'menu-open'],
  )
  assert.deepEqual(mobile[1].local, {
    selector: '#local-toggle',
    expect: { selector: '#local-panel', visible: true },
  })
})

test('semantic state validation rejects unsupported actions and reserved names', () => {
  assert.throws(
    () => normalizeSemanticState({ name: 'default', target: {}, local: {} }),
    /reserved/,
  )
  assert.throws(
    () =>
      normalizeSemanticState({
        name: 'open-panel',
        action: 'hover',
        target: { selector: '#a', expect: '#b' },
        local: { selector: '#a', expect: '#b' },
      }),
    /only "click" is supported/,
  )
})

test('explicit target selectors win and local selectors stay separate', () => {
  const selectors = semanticSelectors(
    {
      selector: '[data-component="hero"]',
      targetSelector: 'main .hero',
      targetSelectors: { mobile: 'section.mobile-hero' },
    },
    'mobile',
  )
  assert.equal(selectors.target, 'section.mobile-hero')
  assert.equal(selectors.local, '[data-component="hero"]')
  assert.equal(selectors.targetSource, 'targetSelectors')
})

test('comparison requires target evidence and reports ambiguity without picking first', () => {
  const planned = [
    { id: 'site-header', selector: 'header' },
    { id: 'hero', selector: '[data-component="hero"]' },
  ]
  const missing = compareSemanticFixture({
    fixture: null,
    planned,
    local: {},
    state: DEFAULT_SEMANTIC_STATE,
    stage: 'composition',
  })
  assert.equal(missing.failures[0].kind, 'semantic-evidence-missing')

  const fixture = {
    source: 'target',
    state: DEFAULT_SEMANTIC_STATE,
    sections: {
      'site-header': { status: 'visible', nodes: parseAriaSnapshot(HEADER_SNAPSHOT) },
      hero: { status: 'visible', nodes: parseAriaSnapshot('- heading "Welcome" [level=1]') },
    },
  }
  const compared = compareSemanticFixture({
    fixture,
    planned,
    local: {
      'site-header': { status: 'ambiguous', sourceSelector: 'header', count: 2 },
      hero: { status: 'visible', nodes: parseAriaSnapshot('- heading "Welcome" [level=1]') },
    },
    state: DEFAULT_SEMANTIC_STATE,
    stage: 'composition',
  })
  assert.equal(
    compared.failures.some(
      (item) => item.kind === 'semantic-ambiguous' && item.section === 'site-header',
    ),
    true,
  )
  assert.equal(compared.sections.find((item) => item.id === 'hero').pass, true)
})

test('target hidden sections are not required and evidence paths are route/viewport/state keyed', () => {
  const fixture = {
    source: 'target',
    state: DEFAULT_SEMANTIC_STATE,
    sections: { hero: { status: 'hidden' } },
  }
  const compared = compareSemanticFixture({
    fixture,
    planned: [{ id: 'hero', selector: '[data-component="hero"]' }],
    local: {},
    state: DEFAULT_SEMANTIC_STATE,
    stage: 'composition',
  })
  assert.deepEqual(compared.failures, [])
  assert.match(
    semanticsPath('example', 'home', 'mobile', 'menu-open', '/tmp/root'),
    /fixtures\/sites\/example\/semantics\/home\.mobile\.menu-open\.json$/,
  )
})

test('comparison rejects evidence archived for another site, route, viewport, state, or source', () => {
  const fixture = {
    source: 'target',
    siteId: 'example',
    route: 'home',
    viewport: { name: 'mobile', width: 390, height: 844 },
    state: DEFAULT_SEMANTIC_STATE,
    sections: { hero: { status: 'hidden' } },
  }
  const compared = compareSemanticFixture({
    fixture,
    planned: [{ id: 'hero', selector: '[data-component="hero"]' }],
    local: {},
    siteId: 'other-site',
    route: 'about',
    viewport: 'desktop',
    state: 'menu-open',
    stage: 'composition',
  })
  const kinds = new Set(compared.failures.map((item) => item.kind))
  for (const kind of [
    'semantic-evidence-site',
    'semantic-evidence-route',
    'semantic-evidence-viewport',
    'semantic-evidence-state',
  ]) {
    assert.equal(kinds.has(kind), true, kind)
  }

  const source = compareSemanticFixture({
    fixture: { ...fixture, source: 'clone' },
    planned: [],
    local: {},
    siteId: 'example',
    route: 'home',
    viewport: 'mobile',
    state: DEFAULT_SEMANTIC_STATE,
    stage: 'composition',
  })
  assert.equal(source.failures[0].kind, 'semantic-evidence-source')

  const matching = compareSemanticFixture({
    fixture,
    planned: [],
    local: {},
    siteId: 'example',
    route: 'home',
    viewport: 'mobile',
    state: DEFAULT_SEMANTIC_STATE,
    stage: 'composition',
  })
  assert.deepEqual(matching.failures, [])
})

test('comparison rejects evidence recorded for another route or viewport', () => {
  const compared = compareSemanticFixture({
    fixture: {
      source: 'target',
      state: DEFAULT_SEMANTIC_STATE,
      route: 'about',
      viewport: { name: 'desktop' },
      sections: {},
    },
    planned: [],
    local: {},
    state: DEFAULT_SEMANTIC_STATE,
    stage: 'composition',
    route: 'home',
    viewport: 'mobile',
  })
  assert.equal(
    compared.failures.some((item) => item.kind === 'semantic-evidence-route'),
    true,
  )
  assert.equal(
    compared.failures.some((item) => item.kind === 'semantic-evidence-viewport'),
    true,
  )
})

test('disclosure is explicit or inferred only for visible legacy states with a declared trigger', async () => {
  const base = {
    name: 'menu-open',
    target: { selector: '#target-toggle', expect: { selector: '#target-panel' } },
    local: { selector: '#local-toggle', expect: { selector: '#local-panel' } },
  }
  const fakePage = (value, count = 1) => ({
    locator: () => ({
      count: async () => count,
      getAttribute: async () => value,
    }),
  })

  const legacy = normalizeSemanticState(base)
  assert.equal('disclosure' in legacy, false)
  assert.equal(await semanticDisclosureEnabled(fakePage('false'), legacy), true)
  assert.equal(await semanticDisclosureEnabled(fakePage(null), legacy), false)

  const hidden = normalizeSemanticState({
    ...base,
    local: { selector: '#local-toggle', expect: { selector: '#local-panel', visible: false } },
  })
  assert.equal(await semanticDisclosureEnabled(fakePage('false'), hidden), false)

  const explicit = normalizeSemanticState({ ...base, disclosure: true })
  assert.equal(explicit.disclosure, true)
  assert.equal(await semanticDisclosureEnabled(fakePage(null), explicit), true)

  const legacyClick = normalizeSemanticState({ ...base, disclosure: false })
  assert.equal(legacyClick.disclosure, false)
  assert.equal(await semanticDisclosureEnabled(fakePage('false'), legacyClick), false)

  assert.throws(
    () => normalizeSemanticState({ ...base, disclosure: 'yes' }),
    /disclosure must be a boolean/,
  )
})
