// 从目标页的 CSSOM 和 Web Animations 中收集动画清单。
// 只读取已公开加载的样式；跨域 stylesheet 读不到 cssRules 时记为 external。

export const ANIMATION_INVENTORY_VERSION = 1

function collectInPage() {
  const items = []
  const keyframes = []
  const externalSheets = []
  const seenRules = new Set()

  const classesOf = (selector) =>
    [...String(selector ?? '').matchAll(/\.([A-Za-z_][\w-]*)/g)].map((match) => match[1])

  const addRule = (rule, media) => {
    const selector = rule.selectorText ?? ''
    const style = rule.style
    if (!style) return
    const declarations = []
    for (let index = 0; index < style.length; index += 1) {
      const property = style[index]
      if (
        property === 'animation' ||
        property.startsWith('animation-') ||
        property === 'transition' ||
        property.startsWith('transition-')
      ) {
        const value = style.getPropertyValue(property)
        if (value.trim()) declarations.push({ property, value })
      }
    }
    if (declarations.length === 0) return
    const key = `${media ?? ''}|${selector}|${declarations.map((item) => `${item.property}:${item.value}`).join(';')}`
    if (seenRules.has(key)) return
    seenRules.add(key)
    items.push({
      selector: selector
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean),
      classes: [...new Set(classesOf(selector))],
      media: media ?? null,
      declarations,
    })
  }

  const walkRules = (rules, media = null) => {
    let list
    try {
      list = rules
    } catch {
      return
    }
    for (const rule of list ?? []) {
      if (rule.type === CSSRule.KEYFRAMES_RULE) {
        keyframes.push({
          name: rule.name,
          text: rule.cssText.slice(0, 4000),
          frames: [...rule.cssRules].map((frame) => ({
            keyText: frame.keyText,
            style: frame.style?.cssText ?? '',
          })),
        })
      } else if (rule.type === CSSRule.MEDIA_RULE) {
        walkRules(rule.cssRules, rule.conditionText)
      } else if (rule.type === CSSRule.SUPPORTS_RULE) {
        walkRules(
          rule.cssRules,
          media ? `${media} and ${rule.conditionText}` : `@supports ${rule.conditionText}`,
        )
      } else if (rule.type === CSSRule.STYLE_RULE) {
        addRule(rule, media)
      }
    }
  }

  for (const sheet of document.styleSheets) {
    try {
      walkRules(sheet.cssRules)
    } catch {
      if (sheet.href) externalSheets.push(sheet.href)
    }
  }

  const running = []
  for (const animation of document.getAnimations?.() ?? []) {
    try {
      const timing = animation.effect?.getComputedTiming?.() ?? {}
      running.push({
        name: animation.animationName ?? animation.id ?? null,
        currentTime: animation.currentTime,
        duration: timing.duration ?? null,
        delay: timing.delay ?? null,
        iterations: timing.iterations ?? null,
        playState: animation.playState,
        className: animation.effect?.target?.className ?? null,
        selector: animation.effect?.target?.tagName?.toLowerCase() ?? null,
      })
    } catch {
      // 个别动画不可读时跳过。
    }
  }

  return {
    url: location.href,
    title: document.title,
    keyframes,
    rules: items,
    running,
    externalSheets,
  }
}

export async function captureAnimations(page) {
  const result = await page.evaluate(collectInPage)
  return {
    version: ANIMATION_INVENTORY_VERSION,
    capturedAt: new Date().toISOString(),
    ...result,
  }
}

export function summarizeAnimations(inventory) {
  return {
    keyframes: inventory.keyframes?.length ?? 0,
    rules: inventory.rules?.length ?? 0,
    running: inventory.running?.length ?? 0,
    externalSheets: inventory.externalSheets?.length ?? 0,
  }
}
