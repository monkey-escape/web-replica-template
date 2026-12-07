import assert from 'node:assert/strict'
import test from 'node:test'
import { splitHtmlBlocks } from './html-split.js'

test('splitHtmlBlocks keeps source whitespace and only splits top-level sections', () => {
  const html =
    '<!doctype html><html><body><header id="top"> <b>H</b> </header><main><section class="a"><h2>.desktop</h2><pre>.mobile</pre><section data-nested="yes"><p>nested</p></section></section><div>middle</div><section class="b">B</section></main><footer>F</footer></body></html>'
  const result = splitHtmlBlocks(html, { prefix: 'home' })
  assert.equal(result.blocks.length, 4)
  assert.deepEqual(
    result.blocks.map((block) => block.tag),
    ['header', 'section', 'section', 'footer'],
  )
  assert.equal(result.blocks[1].source.includes('<section data-nested="yes">'), true)
  assert.equal(
    result.blocks[1].source.includes('</pre>') && result.blocks[1].source.includes('.mobile'),
    true,
  )
  assert.match(result.html, /include:partials\/home-header-0\.html/)
  assert.match(result.html, /include:partials\/home-section-1\.html/)
  assert.match(result.html, /<div>middle<\/div>/)
  assert.equal(result.html.includes('<section data-nested="yes">'), false)
})

test('splitHtmlBlocks returns unchanged source when no matching block exists', () => {
  const html = '<html><body><div>only</div></body></html>'
  const result = splitHtmlBlocks(html, { prefix: 'x' })
  assert.equal(result.html, html)
  assert.deepEqual(result.blocks, [])
})
