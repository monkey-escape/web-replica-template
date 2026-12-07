import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reformatHtml } from './html-reformat.js'

function compact(html) {
  return html.replace(/\s+/g, '')
}

test('reformatHtml breaks only between block siblings and keeps inline runs attached', () => {
  const html =
    '<html><body><div class="a"><span>x</span><span>y</span><div class="b"><p>t</p><ul><li>1</li><li>2</li></ul></div></div></body></html>'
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
  // 压缩产物的形态：所有块挤在一行。用生成器构造，不依赖 gitignored 的 temp 产物，
  // 保证测试在 fresh clone 上也能跑（提交态必须自洽）。
  const columns = Array.from(
    { length: 12 },
    (_, index) =>
      `<div class="demo__column"><div class="demo__bar demo__bar-${index}"><span>bar ${index}</span></div></div>`,
  ).join('')
  const source = `<!DOCTYPE html><html><head><style>.demo{display:flex}</style></head><body><div class="demo">${columns}<div class="signature"><span>Made with</span><span>love</span></div></div></body></html>`
  const sourceLines = source.split('\n').filter((line) => line.trim().length > 0)
  const sourceAverage = sourceLines.reduce((sum, line) => sum + line.length, 0) / sourceLines.length
  assert.ok(sourceAverage > 240, 'fixture must start as a long minified line')
  const result = reformatHtml(source)
  const lines = result.html.split('\n').filter((line) => line.trim().length > 0)
  const average = lines.reduce((sum, line) => sum + line.length, 0) / lines.length
  assert.ok(result.breaks > 20, `expected many breaks, got ${result.breaks}`)
  assert.ok(average < 240, `expected average line length below 240, got ${Math.round(average)}`)
  assert.equal(compact(result.html), compact(source))
})
