import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compareAnimationStateSnapshots,
  normalizeAnimationStates,
  resolveScrollTarget,
} from './animation-state.js'

test('normalizeAnimationStates validates names and defaults', () => {
  const states = normalizeAnimationStates([
    { name: 'initial' },
    { name: 'revealed', scrollY: 'sweep', wait: 800, selectors: ['.load-hidden'] },
    { name: 'mid', time: 500, scrollY: 1200 },
  ])
  assert.deepEqual(states, [
    { name: 'initial', time: null, scrollY: 0, scrollStops: null, wait: 0, selectors: null },
    {
      name: 'revealed',
      time: null,
      scrollY: 'sweep',
      scrollStops: null,
      wait: 800,
      selectors: ['.load-hidden'],
    },
    { name: 'mid', time: 500, scrollY: 1200, scrollStops: null, wait: 0, selectors: null },
  ])
})

test('normalizeAnimationStates rejects duplicates and impossible values', () => {
  assert.throws(() => normalizeAnimationStates([{ name: 'a' }, { name: 'a' }]), /Duplicate/)
  assert.throws(() => normalizeAnimationStates([{ name: 'a', time: -1 }]), /time/)
  assert.throws(() => normalizeAnimationStates([{ name: 'a', scrollY: 'middle' }]), /scrollY/)
  assert.throws(() => normalizeAnimationStates([{ name: 'a', wait: 6000 }]), /wait/)
  assert.throws(() => normalizeAnimationStates([{ name: 'a', selectors: [1] }]), /selectors/)
  assert.throws(() => normalizeAnimationStates([{ name: 'a', scrollStops: [] }]), /scrollStops/)
})

test('resolveScrollTarget handles top/bottom/number', () => {
  assert.equal(resolveScrollTarget('top', { pageHeight: 1000, viewportHeight: 200 }), 0)
  assert.equal(resolveScrollTarget('bottom', { pageHeight: 1000, viewportHeight: 200 }), 800)
  assert.equal(resolveScrollTarget(120, { pageHeight: 1000, viewportHeight: 200 }), 120)
  assert.equal(resolveScrollTarget(-10, {}), 0)
})

test('compareAnimationStateSnapshots catches visibility and opacity drift', () => {
  const expected = {
    states: [
      {
        name: 'revealed',
        snapshot: {
          elements: [
            {
              selector: '.load-hidden',
              tag: 'div',
              className: 'x',
              visibility: 'visible',
              opacity: '1',
            },
          ],
        },
      },
    ],
  }
  const actual = {
    states: [
      {
        name: 'revealed',
        snapshot: {
          elements: [
            {
              selector: '.load-hidden',
              tag: 'div',
              className: 'x',
              visibility: 'hidden',
              opacity: '0',
            },
          ],
        },
      },
    ],
  }
  const result = compareAnimationStateSnapshots(expected, actual)
  assert.equal(result.ok, false)
  assert.equal(
    result.failures.some((item) => item.kind === 'animation-visibility'),
    true,
  )
  assert.equal(
    result.failures.some((item) => item.kind === 'animation-opacity'),
    true,
  )
})
