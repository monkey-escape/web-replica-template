import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export async function withBrowser(run) {
  let chromium
  try {
    ;({ chromium } = await import('playwright'))
  } catch (error) {
    throw new Error(
      `Playwright is not installed. Run pnpm install from the repo root. ${error.message}`,
    )
  }

  let browser
  try {
    browser = await chromium.launch({ headless: true })
  } catch (error) {
    throw new Error(`Could not launch Chromium. Install it with pnpm browsers.\n${error.message}`)
  }

  try {
    return await run(browser)
  } finally {
    await browser.close()
  }
}

export async function newPage(browser, viewport) {
  return browser.newPage({
    viewport: {
      width: viewport?.width ?? 1440,
      height: viewport?.height ?? 900,
    },
    deviceScaleFactor: 1,
    colorScheme: 'light',
  })
}

/**
 * 冻结 CSS 动画、过渡和脚本动画，保证目标参考与克隆截图在同一确定性相位。
 * 这是截图/测量辅助，不改变页面源码。
 */
export async function freezeMotion(page) {
  await page.addStyleTag({
    content:
      'html{scroll-behavior:auto !important}' +
      '*,*::before,*::after{animation-play-state:paused !important;transition:none !important;caret-color:transparent !important}',
  })
  await page
    .evaluate(() => {
      for (const animation of document.getAnimations?.() ?? []) {
        try {
          animation.pause()
          animation.currentTime = 0
        } catch {
          // 个别动画不可暂停时忽略。
        }
      }
      // 常见 JS 动画库：只暂停，不假设所有版本 API 一致。
      try {
        for (const animation of window.anime?.running ?? []) {
          animation.pause?.()
          if ('currentTime' in animation) animation.currentTime = 0
          else animation.seek?.(0)
        }
      } catch {
        // ignore library-specific API drift
      }
      try {
        if (window.gsap?.globalTimeline) {
          window.gsap.globalTimeline.pause()
          window.gsap.globalTimeline.time(0)
        }
      } catch {
        // ignore
      }
    })
    .catch(() => {})
}

export async function revealScroll(page) {
  await page
    .evaluate(async () => {
      const height = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)
      const step = Math.max(240, Math.floor(window.innerHeight * 0.8))
      for (let y = 0; y < height; y += step) {
        window.scrollTo(0, y)
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }
      window.scrollTo(0, height)
      await new Promise((resolve) => setTimeout(resolve, 1000))
      window.scrollTo(0, 0)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    .catch(() => {})
}

export async function preparePage(page, url, { reveal = false } = {}) {
  const response = await page.goto(url, { waitUntil: 'load', timeout: 15000 })
  // 隐藏滚动条，避免整页截图宽度变成 1457 而不是视口宽度。
  await page.addStyleTag({
    content:
      'html{scrollbar-width:none !important}body::-webkit-scrollbar,html::-webkit-scrollbar{display:none !important}',
  })
  await page.evaluate(async () => {
    await document.fonts?.ready
  })
  if (reveal) await revealScroll(page)
  await freezeMotion(page)
  return response
}

export function ensureParent(file) {
  mkdirSync(dirname(file), { recursive: true })
}

export async function screenshotFullPage(page, file, viewport) {
  const width = viewport?.width ?? page.viewportSize()?.width ?? 1440
  ensureParent(file)
  // 滚动条已由 preparePage 隐藏，fullPage 截图不会再把宽度撑破（trap-0005）。
  // 不要用"拉高视口再截"代替 fullPage：100vh / min-height:100vh 的页面布局
  // 随视口高度变化，拉高视口等于改变页面本身，截图不再代表真实布局
  // （aos-demo 实测 hero 900 -> 16755px，整页爆到 162k）。Chromium 的
  // captureBeyondViewport 不滚动页面、不触发 scroll 事件，状态保持不变。
  await page.screenshot({ path: file, fullPage: true, timeout: 30000 })
  return { width, path: file }
}
