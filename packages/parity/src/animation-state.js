export const ANIMATION_STATE_VERSION = 1

const MAX_WAIT_MS = 5000
const DEFAULT_SELECTORS = ['.load-hidden', '[data-aos]', '[data-animate]', '[data-sr]']
const MAX_ELEMENTS = 200

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function slug(value) {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

/**
 * 只接受可复现的状态：name 唯一，time 非负，scrollY 是数字或 top/bottom。
 */
export function normalizeAnimationStates(states) {
  if (states == null) return []
  if (!Array.isArray(states)) throw new Error('animationStates must be an array.')
  const seen = new Set()
  return states.map((state, index) => {
    if (!isObject(state)) throw new Error(`animationStates[${index}] must be an object.`)
    if (!slug(state.name)) throw new Error(`animationStates[${index}].name must be a slug.`)
    if (seen.has(state.name)) throw new Error(`Duplicate animation state "${state.name}".`)
    seen.add(state.name)
    const time = state.time ?? null
    if (time != null && (!Number.isFinite(time) || time < 0)) {
      throw new Error(`animationStates[${index}].time must be a non-negative number.`)
    }
    const scrollY = state.scrollY ?? 0
    if (
      !(
        scrollY === 'top' ||
        scrollY === 'bottom' ||
        scrollY === 'sweep' ||
        (Number.isFinite(scrollY) && scrollY >= 0)
      )
    ) {
      throw new Error(`animationStates[${index}].scrollY must be top, bottom, sweep, or >= 0.`)
    }
    const scrollStops = state.scrollStops ?? null
    if (scrollStops != null) {
      if (
        !Array.isArray(scrollStops) ||
        scrollStops.length === 0 ||
        !scrollStops.every((stop) => stop === 'bottom' || (Number.isFinite(stop) && stop >= 0))
      ) {
        throw new Error(`animationStates[${index}].scrollStops must be a non-empty numeric array.`)
      }
    }
    const wait = state.wait ?? 0
    if (!Number.isFinite(wait) || wait < 0 || wait > MAX_WAIT_MS) {
      throw new Error(`animationStates[${index}].wait must be 0..${MAX_WAIT_MS} ms.`)
    }
    const selectors =
      state.selectors == null
        ? null
        : Array.isArray(state.selectors) &&
            state.selectors.every((item) => typeof item === 'string')
          ? state.selectors
          : (() => {
              throw new Error(`animationStates[${index}].selectors must be an array of strings.`)
            })()
    return {
      name: state.name,
      time,
      scrollY,
      scrollStops,
      wait,
      selectors,
    }
  })
}

export function resolveScrollTarget(scrollY, { pageHeight = 0, viewportHeight = 0 } = {}) {
  if (scrollY === 'top') return 0
  if (scrollY === 'bottom') return Math.max(0, pageHeight - viewportHeight)
  return Math.max(0, Number(scrollY) || 0)
}

export async function applyAnimationState(page, state) {
  const metrics = await page.evaluate(() => ({
    pageHeight: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
    viewportHeight: window.innerHeight,
  }))
  let scrollTop = resolveScrollTarget(state.scrollY, metrics)
  if (state.scrollStops?.length) {
    for (const stop of state.scrollStops) {
      const target = resolveScrollTarget(stop, metrics)
      await page.evaluate((top) => window.scrollTo(0, top), target)
      await new Promise((resolve) => setTimeout(resolve, 80))
      scrollTop = target
    }
    await page.evaluate((top) => window.scrollTo(0, top), scrollTop)
  } else if (state.scrollY === 'sweep') {
    await page.evaluate(
      async (step) => {
        const height = Math.max(
          document.documentElement.scrollHeight,
          document.body?.scrollHeight ?? 0,
        )
        for (let top = 0; top < height; top += step) {
          window.scrollTo(0, top)
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          )
        }
        window.scrollTo(0, Math.max(0, height - window.innerHeight))
        await new Promise((resolve) => setTimeout(resolve, 150))
      },
      Math.max(240, Math.floor(metrics.viewportHeight * 0.8)),
    )
    scrollTop = Math.max(0, metrics.pageHeight - metrics.viewportHeight)
  } else {
    await page.evaluate((top) => window.scrollTo(0, top), scrollTop)
  }
  if (state.time != null) {
    await page.evaluate((time) => {
      for (const animation of document.getAnimations?.() ?? []) {
        try {
          animation.pause()
          animation.currentTime = time
        } catch {
          // 不支持的动画只记录，不阻断其他状态。
        }
      }
      try {
        for (const animation of window.anime?.running ?? []) {
          animation.pause?.()
          if ('currentTime' in animation) animation.currentTime = time
          else animation.seek?.(time)
        }
      } catch {
        // 库 API 不存在时忽略。
      }
      try {
        window.gsap?.globalTimeline?.pause()
        window.gsap?.globalTimeline?.time(time / 1000)
      } catch {
        // 库 API 不存在时忽略。
      }
    }, state.time)
  }
  if (state.wait > 0) await page.waitForTimeout(state.wait)
  return { ...metrics, scrollTop }
}

export async function snapshotAnimationState(page, { selectors = DEFAULT_SELECTORS } = {}) {
  return page.evaluate(
    ({ selectors, maxElements }) => {
      const animations = []
      for (const animation of document.getAnimations?.() ?? []) {
        try {
          const timing = animation.effect?.getComputedTiming?.() ?? {}
          animations.push({
            name: animation.animationName ?? animation.id ?? null,
            currentTime: animation.currentTime,
            duration: timing.duration ?? null,
            delay: timing.delay ?? null,
            iterations: timing.iterations ?? null,
            playState: animation.playState,
          })
        } catch {
          // 单个动画不可读时跳过。
        }
      }
      const elements = []
      const seen = new Set()
      for (const selector of selectors) {
        let matches
        try {
          matches = [...document.querySelectorAll(selector)]
        } catch {
          continue
        }
        for (const element of matches) {
          if (seen.has(element) || elements.length >= maxElements) continue
          seen.add(element)
          const style = getComputedStyle(element)
          elements.push({
            selector,
            tag: element.tagName?.toLowerCase() ?? null,
            className: element.className ?? null,
            opacity: style.opacity,
            visibility: style.visibility,
            transform: style.transform,
            animationName: style.animationName,
            animationPlayState: style.animationPlayState,
            rect: element.getBoundingClientRect().toJSON(),
          })
        }
      }
      return {
        url: location.href,
        scrollY: window.scrollY,
        animations,
        elements,
      }
    },
    { selectors, maxElements: MAX_ELEMENTS },
  )
}

export async function captureAnimationStates(page, { states, selectors } = {}) {
  const normalized = normalizeAnimationStates(states)
  const results = []
  for (const state of normalized) {
    const applied = await applyAnimationState(page, state)
    const snapshot = await snapshotAnimationState(page, {
      selectors: state.selectors ?? selectors ?? DEFAULT_SELECTORS,
    })
    results.push({
      name: state.name,
      time: state.time,
      requestedScrollY: state.scrollY,
      appliedScrollY: applied.scrollTop,
      wait: state.wait,
      snapshot,
    })
  }
  return {
    version: ANIMATION_STATE_VERSION,
    capturedAt: new Date().toISOString(),
    states: results,
  }
}

function elementKey(element) {
  return `${element.selector ?? ''}|${element.tag ?? ''}|${element.className ?? ''}`
}

/**
 * 比较同一 route/viewport 下的目标状态快照与克隆状态快照。
 * 先比较元素数量/可见性/opacity；transform 只记录，不作为默认硬失败。
 */
export function compareAnimationStateSnapshots(expected, actual, { opacityTolerance = 0.05 } = {}) {
  const failures = []
  const expectedStates = expected?.states ?? []
  const actualStates = actual?.states ?? []
  for (const expectedState of expectedStates) {
    const actualState = actualStates.find((state) => state.name === expectedState.name)
    if (!actualState) {
      failures.push({ kind: 'animation-state-missing', item: expectedState.name })
      continue
    }
    const expectedElements = expectedState.snapshot?.elements ?? []
    const actualElements = actualState.snapshot?.elements ?? []
    if (expectedElements.length !== actualElements.length) {
      failures.push({
        kind: 'animation-element-count',
        item: `${expectedState.name}: ${expectedElements.length} vs ${actualElements.length}`,
      })
    }
    const remaining = new Map()
    for (const element of actualElements) {
      const key = elementKey(element)
      if (!remaining.has(key)) remaining.set(key, [])
      remaining.get(key).push(element)
    }
    for (const expectedElement of expectedElements) {
      const bucket = remaining.get(elementKey(expectedElement)) ?? []
      const actualElement = bucket.shift()
      if (!actualElement) {
        failures.push({
          kind: 'animation-element-missing',
          item: `${expectedState.name}: ${expectedElement.selector} ${expectedElement.className ?? ''}`.trim(),
        })
        continue
      }
      if (expectedElement.visibility !== actualElement.visibility) {
        failures.push({
          kind: 'animation-visibility',
          item: `${expectedState.name}: ${expectedElement.selector} ${expectedElement.visibility} vs ${actualElement.visibility}`,
        })
      }
      const expectedOpacity = Number(expectedElement.opacity)
      const actualOpacity = Number(actualElement.opacity)
      if (Number.isFinite(expectedOpacity) && Number.isFinite(actualOpacity)) {
        if (Math.abs(expectedOpacity - actualOpacity) > opacityTolerance) {
          failures.push({
            kind: 'animation-opacity',
            item: `${expectedState.name}: ${expectedElement.selector} ${expectedOpacity} vs ${actualOpacity}`,
          })
        }
      }
    }
  }
  return { ok: failures.length === 0, failures }
}
