import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reformatHtml } from './html-reformat.js'

function compact(html) {
  return html.replace(/\s+/g, '')
}

test('reformatHtml breaks only between block siblings and keeps inline runs attached', () => {
  const html = '<html><body><div class="a"><span>x</span><span>y</span><div class="b"><p>t</p><ul><li>1</li><li>2</li></ul></div></div></body></html>'
  const result = reformatHtml(html)
  // inline span 兄弟之间不断行。
  assert.ok(result.html.includes('<span>x</span><span>y</span>'))
  // 块级兄弟之间断行并缩进。
  assert.ok(result.html.includes('<p>t</p>\n'))
  assert.ok(result.breaks > 0)
  // 删除空白后与原文一致：只新增了 "\n" 和缩进。
  assert.equal(compact(result.html), compact(html))
})

test('reformatHtml never touches pre/textarea content', () => {
  const html = '<body><div><pre>a  b\n   c</pre><div><div>after</div></div></div></body>'
  const result = reformatHtml(html)
  assert.ok(result.html.includes('<pre>a  b\n   c</pre>'))
  assert.ok(result.html.includes('<div>after</div>'))
  assert.equal(compact(result.html), compact(html))
})

test('reformatHtml drops the average line length of minified shells', () => {
  const source = readFileSync('temp/sample-clone/scrollreveal/index.html', 'utf8')
  const result = reformatHtml(source)
  const lines = result.html.split('\n').filter((line) => line.trim().length > 0)
  const average = lines.reduce((sum, line) => sum + line.length, 0) / lines.length
  assert.ok(result.breaks > 50, `expected many breaks, got ${result.breaks}`)
  assert.ok(average < 240, `expected average line length below 240, got ${Math.round(average)}`)
  assert.equal(compact(result.html), compact(source))
})
