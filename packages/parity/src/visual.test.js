import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { baselinePath, comparePng, maxDiffRatioFor } from './visual.js'

function solid(width, height, rgba) {
  const image = new PNG({ width, height })
  for (let index = 0; index < width * height; index += 1) image.data.set(rgba, index * 4)
  return image
}

test('identical pixels pass a strict ratio of zero', () => {
  const image = solid(2, 2, [10, 20, 30, 255])
  const result = comparePng(image, solid(2, 2, [10, 20, 30, 255]), { maxDiffRatio: 0 })
  assert.equal(result.pass, true)
  assert.equal(result.mismatched, 0)
})

test('one different pixel fails strict and can fit an adapt ratio', () => {
  const expected = solid(2, 2, [10, 20, 30, 255])
  const actual = solid(2, 2, [10, 20, 30, 255])
  actual.data.set([255, 0, 0, 255], 0)
  const strict = comparePng(actual, expected, { maxDiffRatio: 0 })
  const adapt = comparePng(actual, expected, { maxDiffRatio: 0.25 })
  assert.equal(strict.pass, false)
  assert.equal(adapt.pass, true)
})

test('different sizes fail closed', () => {
  const result = comparePng(solid(2, 2, [0, 0, 0, 255]), solid(3, 2, [0, 0, 0, 255]), {
    maxDiffRatio: 1,
  })
  assert.equal(result.pass, false)
  assert.equal(result.reason, 'size-mismatch')
})

test('a perceptually passing compare still records an exact-pixel residual', () => {
  const expected = solid(2, 2, [10, 20, 30, 255])
  const actual = solid(2, 2, [14, 20, 30, 255])
  const result = comparePng(actual, expected, { pixelThreshold: 0.1, maxDiffRatio: 0 })
  assert.equal(result.pass, true)
  assert.equal(result.mismatched, 0)
  assert.ok(result.exactMismatched > 0)
  assert.ok(result.exactRatio > 0)
})

test('size mismatch also reports an exact residual of 1', () => {
  const result = comparePng(solid(2, 2, [0, 0, 0, 255]), solid(3, 2, [0, 0, 0, 255]), {
    maxDiffRatio: 1,
  })
  assert.equal(result.exactMismatched, null)
  assert.equal(result.exactRatio, 1)
})

test('baselinePath adds an animation state suffix without changing the default', () => {
  const profile = { siteId: 'demo', baselines: 'fixtures/sites/demo/baselines' }
  assert.equal(
    baselinePath(profile, { name: 'home' }, { name: 'desktop' }, '/root', 'revealed'),
    '/root/fixtures/sites/demo/baselines/home.desktop.revealed.png',
  )
  assert.equal(
    baselinePath(profile, { name: 'home' }, { name: 'desktop' }, '/root'),
    '/root/fixtures/sites/demo/baselines/home.desktop.png',
  )
})

test('stateMaxDiffRatio overrides the route budget per animation state', () => {
  const profile = {
    siteId: 'demo',
    visual: { strictMaxDiffRatio: 0, stateMaxDiffRatio: { sweeping: 0.02 } },
  }
  const route = { mode: 'strict' }
  assert.equal(maxDiffRatioFor(route, profile), 0)
  assert.equal(maxDiffRatioFor(route, profile, 'sweeping'), 0.02)
  // 路由级状态预算覆盖 profile。
  const routeOverride = { mode: 'strict', visual: { stateMaxDiffRatio: { sweeping: 0.05 } } }
  assert.equal(maxDiffRatioFor(routeOverride, profile, 'sweeping'), 0.05)
  // 未声明的状态回退到默认预算。
  assert.equal(maxDiffRatioFor(route, profile, 'revealed'), 0)
})

test('stateMaxDiffRatio rejects invalid values', () => {
  const profile = { siteId: 'demo', visual: { stateMaxDiffRatio: { bad: 1.5 } } }
  assert.throws(() => maxDiffRatioFor({ mode: 'strict' }, profile, 'bad'), /between 0 and 1/)
})
