import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { checkGates } from './gates.js'
import { routeEntryFile, structureConsumers } from './components.js'

const siteId = 'demo'

function writeFixture(root, relative, contents) {
  const file = resolve(root, relative)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, contents)
}

const componentsDoc = `# Components

## Shared

- \`site-header\` — routes: \`/\`, \`/about/\`
- \`site-footer\` — routes: \`/\`, \`/about/\`

## Page-specific

- \`hero\` — \`/\`
- \`about-body\` — \`/about/\`
`

const defaultStructure = {
  home: { components: ['site-header', 'site-footer', 'hero'] },
  about: { components: ['site-header', 'site-footer', 'about-body'] },
}

const defaultComponents = {
  shared: [
    {
      id: 'site-header',
      implementation: 'apps/web/partials/header.html',
      consumers: ['home', 'about'],
    },
    {
      id: 'site-footer',
      implementation: 'apps/web/partials/footer.html',
      consumers: ['home', 'about'],
    },
  ],
}

const defaultPages = {
  'index.html': `<!doctype html><html><body>
    <!-- include:partials/shell.html -->
  </body></html>`,
  'about/index.html': `<!doctype html><html><body>
    <!-- include:partials/shell.html -->
  </body></html>`,
  'partials/shell.html': `<div class="shell">
    <!-- include:partials/header.html -->
    <main data-component="page"></main>
    <!-- include:partials/footer.html -->
  </div>`,
  'partials/header.html': '<header data-component="site-header">Shared header</header>',
  'partials/footer.html': '<footer data-component="site-footer">Shared footer</footer>',
}

function createSite({
  routes = [
    { name: 'home', path: '/', mode: 'strict' },
    { name: 'about', path: '/about/', mode: 'strict' },
  ],
  structure = defaultStructure,
  components = defaultComponents,
  pages = {},
  componentInventoryRequired = false,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'components-'))
  const site = resolve(root, 'fixtures/sites', siteId)
  mkdirSync(join(site, 'analysis/screenshots'), { recursive: true })
  mkdirSync(join(site, 'assets'), { recursive: true })
  mkdirSync(join(site, 'api'), { recursive: true })
  mkdirSync(join(root, 'tests/parity/profiles'), { recursive: true })
  mkdirSync(join(root, 'docs/experience/lessons'), { recursive: true })

  writeFixture(
    root,
    `fixtures/sites/${siteId}/analysis/overview.md`,
    'screenshot structure component interaction token\n',
  )
  writeFixture(root, `fixtures/sites/${siteId}/analysis/tokens.json`, '{}\n')
  writeFixture(root, `fixtures/sites/${siteId}/analysis/components.md`, componentsDoc)
  writeFixture(root, `fixtures/sites/${siteId}/analysis/interactions.md`, 'interactions\n')
  writeFixture(root, `fixtures/sites/${siteId}/analysis/screenshots/README.md`, 'shots\n')
  writeFixture(root, `fixtures/sites/${siteId}/assets/README.md`, 'assets\n')
  writeFixture(
    root,
    `fixtures/sites/${siteId}/api/manifest.json`,
    JSON.stringify({ siteId, apiMocks: 'none', items: [] }),
  )
  writeFixture(root, `fixtures/sites/${siteId}/traps-checked.md`, 'active-traps: none\n')
  writeFixture(root, 'docs/experience/traps.md', '# Traps\n')
  writeFixture(root, 'docs/experience/lessons/README.md', 'lessons\n')

  writeFixture(
    root,
    `tests/parity/profiles/${siteId}.json`,
    JSON.stringify({
      siteId,
      baseUrl: 'http://127.0.0.1:5173',
      ...(componentInventoryRequired ? { componentInventory: 'required' } : {}),
      routes,
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 390, height: 844 },
      ],
    }),
  )

  if (structure !== null) {
    writeFixture(root, `fixtures/sites/${siteId}/structure.json`, JSON.stringify(structure))
  }
  if (components !== null) {
    writeFixture(root, `fixtures/sites/${siteId}/components.json`, JSON.stringify(components))
  }
  const pageFiles = pages === null ? {} : { ...defaultPages, ...pages }
  for (const [relative, contents] of Object.entries(pageFiles)) {
    writeFixture(root, `apps/web/${relative}`, contents)
  }
  return { root, site }
}

function cleanup(root) {
  rmSync(root, { recursive: true, force: true })
}

test('an inventory passes when every consumer reaches the same partial through a shell', () => {
  const { root } = createSite()
  try {
    const result = checkGates(siteId, root)
    assert.equal(result.ok, true, result.errors.join('\n'))
    assert.equal(result.components.status, 'ok')
    assert.equal(result.coverage.status, 'not-required')

    const header = result.components.shared.find((item) => item.id === 'site-header')
    assert.deepEqual(header.consumers, ['home', 'about'])
    assert.deepEqual(header.actualConsumers, ['home', 'about'])
    assert.equal(header.references.length, 2)
    assert.equal(header.references[0].entry, 'apps/web/index.html')
    assert.deepEqual(header.references[0].chain, [
      'apps/web/index.html',
      'apps/web/partials/shell.html',
      'apps/web/partials/header.html',
    ])
  } finally {
    cleanup(root)
  }
})

test('an inline copy on one route fails with that component and route named', () => {
  const { root } = createSite({
    pages: {
      'about/index.html': `<header data-component="site-header">Copied inline</header>
        <!-- include:partials/footer.html -->`,
    },
  })
  try {
    const result = checkGates(siteId, root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /site-header/)
    assert.match(result.errors.join('\n'), /about/)
    assert.match(result.errors.join('\n'), /does not include/)

    const header = result.components.shared.find((item) => item.id === 'site-header')
    assert.deepEqual(
      header.references.map((item) => item.route),
      ['home'],
    )
    const footer = result.components.shared.find((item) => item.id === 'site-footer')
    assert.equal(footer.ok, true, footer.problems.join('\n'))
  } finally {
    cleanup(root)
  }
})

test('a separate look-alike partial does not count as reuse', () => {
  const { root } = createSite({
    pages: {
      'about/index.html': `<!-- include:partials/header-copy.html -->
        <!-- include:partials/footer.html -->`,
      'partials/header-copy.html': '<header data-component="site-header">Look-alike</header>',
    },
  })
  try {
    const result = checkGates(siteId, root)
    assert.equal(result.ok, false)
    const errors = result.errors.join('\n')
    assert.match(errors, /site-header/)
    assert.match(errors, /about/)
    assert.match(errors, /apps\/web\/partials\/header\.html/)
    assert.match(errors, /look-alike|does not include/)

    const header = result.components.shared.find((item) => item.id === 'site-header')
    assert.deepEqual(
      header.references.map((item) => item.route),
      ['home'],
    )
  } finally {
    cleanup(root)
  }
})

test('a required missing inventory fails, while an old site without one stays compatible', () => {
  const required = createSite({ components: null, componentInventoryRequired: true })
  try {
    const result = checkGates(siteId, required.root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /components\.json/)
    assert.equal(result.components.status, 'missing')
    assert.equal(result.components.required, true)
  } finally {
    cleanup(required.root)
  }

  const compatible = createSite({ components: null })
  try {
    const result = checkGates(siteId, compatible.root)
    assert.equal(result.ok, true, result.errors.join('\n'))
    assert.equal(result.components.status, 'not-required')
    assert.equal(result.components.applies, false)
  } finally {
    cleanup(compatible.root)
  }
})

test('analysis-only passes before source exists, default fails, and assembly clears the full gate', () => {
  const planned = createSite({ pages: null })
  try {
    const analysis = checkGates(siteId, planned.root, { analysisOnly: true })
    assert.equal(analysis.ok, true, analysis.errors.join('\n'))
    assert.equal(analysis.components.status, 'ok')
    assert.equal(analysis.components.analysisOnly, true)
    assert.equal(analysis.components.referencesVerified, false)
    assert.equal(analysis.components.unverified.length, 4)
    assert.equal(analysis.components.shared[0].referencesVerified, false)
    assert.equal(analysis.components.shared[0].ok, true)

    const beforeAssembly = checkGates(siteId, planned.root)
    assert.equal(beforeAssembly.ok, false)
    assert.match(beforeAssembly.errors.join('\n'), /does not exist/)

    for (const [relative, contents] of Object.entries(defaultPages)) {
      writeFixture(planned.root, `apps/web/${relative}`, contents)
    }
    const afterAssembly = checkGates(siteId, planned.root)
    assert.equal(afterAssembly.ok, true, afterAssembly.errors.join('\n'))
    assert.equal(afterAssembly.components.referencesVerified, true)
    assert.deepEqual(afterAssembly.components.unverified, [])
  } finally {
    cleanup(planned.root)
  }
})

test('declared consumers must match the structure archive', () => {
  const { root } = createSite({
    components: {
      shared: [
        {
          id: 'site-header',
          implementation: 'apps/web/partials/header.html',
          consumers: ['home'],
        },
        {
          id: 'site-footer',
          implementation: 'apps/web/partials/footer.html',
          consumers: ['home', 'about'],
        },
      ],
    },
  })
  try {
    const result = checkGates(siteId, root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /site-header/)
    assert.match(result.errors.join('\n'), /omits it from consumers/)
    assert.match(result.errors.join('\n'), /"about"/)
  } finally {
    cleanup(root)
  }
})

test('shared: [] fails when structure.json shows cross-route components', () => {
  const { root } = createSite({ components: { shared: [] } })
  try {
    const result = checkGates(siteId, root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /"shared": \[\]/)
    assert.deepEqual(
      result.components.unregistered.map((item) => item.id),
      ['site-footer', 'site-header'],
    )
  } finally {
    cleanup(root)
  }
})

test('shared: [] passes when structure.json has no cross-route component', () => {
  const { root } = createSite({
    structure: {
      home: { components: ['hero'] },
      about: { components: ['about-body'] },
    },
    components: { shared: [] },
  })
  try {
    const result = checkGates(siteId, root)
    assert.equal(result.ok, true, result.errors.join('\n'))
    assert.equal(result.components.status, 'ok')
    assert.deepEqual(result.components.crossPage, [])
  } finally {
    cleanup(root)
  }
})

test('viewport variants contribute to the consumer set', () => {
  const structure = {
    home: { components: ['hero'] },
    'home.mobile': { components: ['site-header', 'hero'] },
    about: { components: ['about-body'] },
    'about.desktop': { components: ['site-header', 'about-body'] },
  }
  const { root } = createSite({
    structure,
    components: {
      shared: [
        {
          id: 'site-header',
          implementation: 'apps/web/partials/header.html',
          consumers: ['home', 'about'],
        },
      ],
    },
  })
  try {
    const consumers = structureConsumers(structure, {
      routes: [
        { name: 'home', path: '/' },
        { name: 'about', path: '/about/' },
      ],
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 390, height: 844 },
      ],
    })
    assert.deepEqual(consumers.byComponent, {
      'about-body': ['about'],
      hero: ['home'],
      'site-header': ['home', 'about'],
    })
    assert.deepEqual(consumers.byRoute, {
      home: ['hero', 'site-header'],
      about: ['about-body', 'site-header'],
    })

    const result = checkGates(siteId, root)
    assert.equal(result.ok, true, result.errors.join('\n'))
  } finally {
    cleanup(root)
  }
})

test('missing markers, escaping includes, missing includes, and cycles are diagnosed', () => {
  const marker = createSite({
    pages: { 'partials/header.html': '<header>No marker</header>' },
  })
  try {
    const result = checkGates(siteId, marker.root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /data-component="site-header"/)
  } finally {
    cleanup(marker.root)
  }

  const escape = createSite({
    pages: { 'index.html': '<!-- include:../outside.html -->' },
  })
  try {
    const result = checkGates(siteId, escape.root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /escapes apps\/web/)
    const analysisOnly = checkGates(siteId, escape.root, { analysisOnly: true })
    assert.equal(analysisOnly.ok, false)
    assert.match(analysisOnly.errors.join('\n'), /escapes apps\/web/)
  } finally {
    cleanup(escape.root)
  }

  const missing = createSite({
    pages: { 'index.html': '<!-- include:partials/missing.html -->' },
  })
  try {
    const result = checkGates(siteId, missing.root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /does not exist/)
    const analysisOnly = checkGates(siteId, missing.root, { analysisOnly: true })
    assert.equal(analysisOnly.ok, true, analysisOnly.errors.join('\n'))
    assert.match(
      analysisOnly.components.unverified.map((item) => item.reason).join('\n'),
      /partials\/missing\.html does not exist yet/,
    )
  } finally {
    cleanup(missing.root)
  }

  const cycle = createSite({
    pages: {
      'partials/shell.html':
        '<!-- include:partials/header.html -->\n<!-- include:partials/shell.html -->',
    },
  })
  try {
    const result = checkGates(siteId, cycle.root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /Include cycle/)
    const analysisOnly = checkGates(siteId, cycle.root, { analysisOnly: true })
    assert.equal(analysisOnly.ok, false)
    assert.match(analysisOnly.errors.join('\n'), /Include cycle/)
  } finally {
    cleanup(cycle.root)
  }
})

test('a route entry cannot pose as the shared partial', () => {
  const { root } = createSite({
    components: {
      shared: [
        {
          id: 'site-header',
          implementation: 'apps/web/index.html',
          consumers: ['home', 'about'],
        },
      ],
    },
    pages: {
      'index.html': '<header data-component="site-header">Inline</header>',
    },
  })
  try {
    const result = checkGates(siteId, root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /route entry, not a reusable partial/)
  } finally {
    cleanup(root)
  }
})

test('route paths map to multi-page HTML entries', () => {
  const webRoot = '/tmp/example/apps/web'
  assert.equal(routeEntryFile('/', webRoot).file, '/tmp/example/apps/web/index.html')
  assert.equal(routeEntryFile('/atlas/', webRoot).file, '/tmp/example/apps/web/atlas/index.html')
  assert.equal(routeEntryFile('/atlas', webRoot).file, '/tmp/example/apps/web/atlas/index.html')
  assert.equal(routeEntryFile('/atlas.html', webRoot).file, '/tmp/example/apps/web/atlas.html')
})

test('fake includes in script, attributes, prose comments, and templates do not prove reuse', () => {
  const fakes = {
    script: `<script>const note = '<!-- include:partials/header.html -->'</script>
      <!-- include:partials/footer.html -->`,
    attribute: `<div data-note="<!-- include:partials/header.html -->"></div>
      <!-- include:partials/footer.html -->`,
    prose: `<!-- mention include:partials/header.html in this note -->
      <!-- include:partials/footer.html -->`,
    template: `<template><!-- include:partials/header.html --></template>
      <!-- include:partials/footer.html -->`,
  }
  for (const [name, markup] of Object.entries(fakes)) {
    const { root } = createSite({ pages: { 'about/index.html': markup } })
    try {
      const result = checkGates(siteId, root)
      assert.equal(result.ok, false, `${name} should not prove the reference`)
      assert.match(result.errors.join('\n'), /site-header/)
      assert.match(result.errors.join('\n'), /about/)
      assert.match(result.errors.join('\n'), /does not include/)
    } finally {
      cleanup(root)
    }
  }
})

test('component markers inside comments, scripts, or templates do not count', () => {
  const partials = {
    comment: '<header><!-- data-component="site-header" --></header>',
    script: '<script>const x = \'<header data-component="site-header">\'</script>',
    template: '<template><header data-component="site-header"></header></template>',
  }
  for (const [name, markup] of Object.entries(partials)) {
    const { root } = createSite({ pages: { 'partials/header.html': markup } })
    try {
      const result = checkGates(siteId, root)
      assert.equal(result.ok, false, `${name} marker should not count`)
      assert.match(result.errors.join('\n'), /data-component="site-header"/)
    } finally {
      cleanup(root)
    }
  }
})

test('missing include diagnostics keep the source position', () => {
  const { root } = createSite({
    pages: {
      'index.html': '<main data-component="page"></main>\n<!-- include:partials/missing.html -->',
    },
  })
  try {
    const result = checkGates(siteId, root)
    assert.equal(result.ok, false)
    assert.match(result.errors.join('\n'), /apps\/web\/index\.html:2:1 includes/)
  } finally {
    cleanup(root)
  }
})

test('routeEntryFile accepts .html route files and rejects other extensions', () => {
  const webRoot = '/repo/apps/web'
  assert.deepEqual(routeEntryFile('/hyyy/hyjj.html', webRoot), {
    file: '/repo/apps/web/hyyy/hyjj.html',
  })
  assert.deepEqual(routeEntryFile('/', webRoot), { file: '/repo/apps/web/index.html' })
  const bad = routeEntryFile('/files/catalog.pdf', webRoot)
  assert.match(bad.error ?? '', /non-HTML extension/)
})
