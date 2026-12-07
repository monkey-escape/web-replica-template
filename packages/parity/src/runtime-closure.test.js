import assert from 'node:assert/strict'
import test from 'node:test'
import { auditRuntimeClosure } from './runtime-closure.js'

test('auditRuntimeClosure catches target assets in HTML and CSS', () => {
  const result = auditRuntimeClosure({
    targetOrigin: 'https://target.example',
    files: [
      {
        file: 'index.html',
        kind: 'html',
        content:
          '<link rel="canonical" href="https://target.example/page"><img srcset="https://target.example/a.png 1x, /media/a.png 2x">',
      },
      {
        file: 'style.css',
        kind: 'css',
        content: '@font-face { src: url("https://target.example/font.woff2") }',
      },
    ],
  })
  assert.equal(result.ok, false)
  assert.equal(result.findings.length >= 3, true)
  assert.equal(
    result.findings.some((item) => item.file === 'style.css'),
    true,
  )
})

test('auditRuntimeClosure allows local /media and third-party URLs', () => {
  const result = auditRuntimeClosure({
    targetOrigin: 'https://target.example',
    files: [
      {
        file: 'index.html',
        kind: 'html',
        content: '<img src="/media/site/a.png"><a href="https://external.example/">external</a>',
      },
    ],
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.findings, [])
})
