import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageInputs } from './web-entries.js'

test('pageInputs maps the root entry to main and nested dirs to dashed keys', () => {
  const root = join(tmpdir(), `web-entries-${Date.now()}-${process.pid}`)
  mkdirSync(join(root, 'about'), { recursive: true })
  mkdirSync(join(root, 'atlas', 'deep'), { recursive: true })
  mkdirSync(join(root, 'partials'), { recursive: true })
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<html></html>')
  writeFileSync(join(root, 'about', 'index.html'), '<html></html>')
  writeFileSync(join(root, 'atlas', 'deep', 'index.html'), '<html></html>')
  writeFileSync(join(root, 'partials', 'header.html'), '<header></header>')
  writeFileSync(join(root, 'node_modules', 'pkg', 'index.html'), '<html></html>')
  try {
    const inputs = pageInputs(root)
    assert.deepEqual(Object.keys(inputs).sort(), ['about', 'atlas-deep', 'main'])
    assert.equal(inputs.main, join(root, 'index.html'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('pageInputs skips hidden directories and tolerates a missing root entry', () => {
  const root = join(tmpdir(), `web-entries-hidden-${Date.now()}-${process.pid}`)
  mkdirSync(join(root, 'about'), { recursive: true })
  mkdirSync(join(root, '.vite'), { recursive: true })
  writeFileSync(join(root, 'about', 'index.html'), '<html></html>')
  writeFileSync(join(root, '.vite', 'index.html'), '<html></html>')
  try {
    const inputs = pageInputs(root)
    assert.deepEqual(Object.keys(inputs).sort(), ['about'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
