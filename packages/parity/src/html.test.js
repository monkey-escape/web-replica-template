import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  expandHtmlIncludes,
  hasComponentMarker,
  htmlIncludes,
  parseHtmlFacts,
  readIncludeGraph,
} from './html.js'

function createWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'html-includes-'))
  const webRoot = resolve(root, 'apps/web')
  mkdirSync(resolve(webRoot, 'partials'), { recursive: true })
  return { root, webRoot }
}

function writeFile(webRoot, relative, contents) {
  const file = resolve(webRoot, relative)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, contents)
  return file
}

function cleanup(root) {
  rmSync(root, { recursive: true, force: true })
}

test('parseHtmlFacts reads only real comments and real element attributes', () => {
  const html = `<!doctype html>
<html>
  <body>
    <!-- include:partials/header.html -->
    <header data-component="site-header">Header</header>
    <script>const fake = '<!-- include:partials/script.html -->'</script>
    <div data-note="<!-- include:partials/attribute.html -->"></div>
    <!-- this note mentions include:partials/note.html but is ordinary prose -->
    <template>
      <!-- include:partials/template.html -->
      <span data-component="template-only"></span>
    </template>
  </body>
</html>
`
  const facts = parseHtmlFacts(html)
  assert.deepEqual(
    facts.includes.map((item) => item.path),
    ['partials/header.html'],
  )
  assert.equal(facts.includes[0].startLine, 4)
  assert.equal(facts.includes[0].startCol, 5)
  assert.deepEqual(
    facts.markers.map((item) => item.id),
    ['site-header'],
  )
  assert.equal(facts.markers[0].startLine, 5)
  assert.equal(facts.unsupported.length, 0)

  assert.equal(hasComponentMarker(html, 'site-header'), true)
  assert.equal(hasComponentMarker(html, 'template-only'), false)
  assert.equal(
    hasComponentMarker(
      '<script>const x = \'<header data-component="site-header">\'</script>',
      'site-header',
    ),
    false,
  )
  assert.equal(
    hasComponentMarker('<!-- <header data-component="site-header"> -->', 'site-header'),
    false,
  )
})

test('parseHtmlFacts keeps table fragments and reports malformed include comments', () => {
  const html = `<tr data-component="row"><td><!-- include:partials/cell.html --></td></tr>
<!-- include partials/header.html -->`
  const facts = parseHtmlFacts(html)
  assert.deepEqual(
    facts.markers.map((item) => item.id),
    ['row'],
  )
  assert.deepEqual(
    facts.includes.map((item) => item.path),
    ['partials/cell.html'],
  )
  assert.equal(facts.unsupported.length, 1)
  assert.match(facts.unsupported[0].raw, /include partials\/header\.html/)
  assert.equal(facts.unsupported[0].startLine, 2)
  assert.equal(facts.unsupported[0].startCol, 1)
})

test('readIncludeGraph keeps realpath identity and reports source positions', () => {
  const { root, webRoot } = createWorkspace()
  try {
    const entry = writeFile(webRoot, 'index.html', '<main data-component="page"></main>')
    writeFile(webRoot, 'partials/shell.html', '<!-- include:partials/header.html -->')
    writeFile(webRoot, 'partials/header.html', '<header data-component="site-header"></header>')
    writeFile(
      webRoot,
      'partials/header-copy.html',
      '<header data-component="site-header"></header>',
    )
    writeFile(
      webRoot,
      'index.html',
      '<!-- include:partials/shell.html -->\n<!-- include:partials/header-copy.html -->',
    )
    const graph = readIncludeGraph(entry, webRoot, root)
    assert.equal(graph.ok, true, graph.errors.join('\n'))
    const header = [...graph.references.values()].find((item) =>
      item.file.endsWith('partials/header.html'),
    )
    assert.ok(header)
    assert.deepEqual(header.chain, [
      'apps/web/index.html',
      'apps/web/partials/shell.html',
      'apps/web/partials/header.html',
    ])
    const copy = [...graph.references.values()].find((item) =>
      item.file.endsWith('partials/header-copy.html'),
    )
    assert.notEqual(copy.file, header.file)

    writeFile(webRoot, 'index.html', '<!-- include:partials/missing.html -->')
    const missing = readIncludeGraph(entry, webRoot, root)
    assert.equal(missing.ok, false)
    assert.match(missing.errors.join('\n'), /apps\/web\/index\.html:1:1 includes/)
  } finally {
    cleanup(root)
  }
})

test('expandHtmlIncludes replaces only directives and preserves other bytes', () => {
  const { root, webRoot } = createWorkspace()
  try {
    writeFile(webRoot, 'partials/header.html', '<header data-component="site-header">H</header>\n')
    writeFile(
      webRoot,
      'partials/shell.html',
      '<div class="shell">\n  <!-- include:partials/header.html -->\n</div>\n',
    )
    const source = `<!doctype html>
<html>
  <body>
    <!-- include:partials/shell.html -->
    <!-- keep this comment -->
    <!-- include partials/not-a-directive.html -->
    <script>const fake = '<!-- include:partials/script.html -->'</script>
    <div data-note="<!-- include:partials/attribute.html -->">keep</div>
    <template><!-- include:partials/template.html --></template>
  </body>
</html>
`
    const output = expandHtmlIncludes(source, {
      file: writeFile(webRoot, 'index.html', source),
      webRoot,
      root,
    })
    const expected = `<!doctype html>
<html>
  <body>
    <div class="shell">
  <header data-component="site-header">H</header>

</div>

    <!-- keep this comment -->
    <!-- include partials/not-a-directive.html -->
    <script>const fake = '<!-- include:partials/script.html -->'</script>
    <div data-note="<!-- include:partials/attribute.html -->">keep</div>
    <template><!-- include:partials/template.html --></template>
  </body>
</html>
`
    assert.equal(output, expected)
    assert.doesNotMatch(output, /include:partials\/shell\.html/)
  } finally {
    cleanup(root)
  }
})

test('expandHtmlIncludes is a byte-preserving no-op without include directives', () => {
  const { root, webRoot } = createWorkspace()
  try {
    const source = `<!doctype html>
<html>
  <body>
    <!-- an ordinary comment with include:partials/not-a-directive -->
    <main data-component="page">keep   exact   spacing</main>
  </body>
</html>
`
    const file = writeFile(webRoot, 'index.html', source)
    assert.equal(expandHtmlIncludes(source, { file, webRoot, root }), source)
  } finally {
    cleanup(root)
  }
})

test('expandHtmlIncludes rejects missing, escaping, cyclic, and symlinked includes', () => {
  const { root, webRoot } = createWorkspace()
  try {
    const page = writeFile(webRoot, 'index.html', '')
    assert.throws(
      () =>
        expandHtmlIncludes('<!-- include:partials/missing.html -->', { file: page, webRoot, root }),
      /does not exist/,
    )
    assert.throws(
      () => expandHtmlIncludes('<!-- include:../outside.html -->', { file: page, webRoot, root }),
      /escapes apps\/web/,
    )
    assert.throws(
      () => expandHtmlIncludes('<!-- include:/absolute.html -->', { file: page, webRoot, root }),
      /must be relative to apps\/web/,
    )
    assert.throws(
      () =>
        expandHtmlIncludes('<!-- include:https://example.com/a.html -->', {
          file: page,
          webRoot,
          root,
        }),
      /must be relative to apps\/web/,
    )

    writeFile(webRoot, 'partials/a.html', '<!-- include:partials/b.html -->')
    writeFile(webRoot, 'partials/b.html', '<!-- include:partials/a.html -->')
    assert.throws(
      () => expandHtmlIncludes('<!-- include:partials/a.html -->', { file: page, webRoot, root }),
      /Include cycle/,
    )

    const outside = resolve(root, 'outside.html')
    writeFileSync(outside, '<header data-component="outside"></header>')
    symlinkSync(outside, resolve(webRoot, 'partials/link.html'))
    assert.throws(
      () =>
        expandHtmlIncludes('<!-- include:partials/link.html -->', { file: page, webRoot, root }),
      /resolves outside apps\/web/,
    )
  } finally {
    cleanup(root)
  }
})

test('htmlIncludes exposes a pre transform for Vite HTML entries', () => {
  const { root, webRoot } = createWorkspace()
  try {
    writeFile(webRoot, 'partials/header.html', '<header data-component="site-header">H</header>')
    const plugin = htmlIncludes({ webRoot, root })
    assert.equal(plugin.name, 'replica-html-includes')
    assert.equal(plugin.transformIndexHtml.order, 'pre')
    const entry = writeFile(webRoot, 'index.html', '')
    const output = plugin.transformIndexHtml.handler(
      '<body><!-- include:partials/header.html --></body>',
      { filename: entry },
    )
    assert.equal(output, '<body><header data-component="site-header">H</header></body>')
  } finally {
    cleanup(root)
  }
})
