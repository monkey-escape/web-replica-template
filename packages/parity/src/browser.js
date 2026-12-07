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

const LOAD_FALLBACK_TIMEOUT_MS = 90_000

/**
 * 导航并等待页面稳定。正常站点仍按 load 事件等待；重资源站点
 * （大图/慢 CDN）load 可能远超超时，此时回落到 DOM 就绪 + 显式
 * 等图片 complete + decode，最多再等 fallback 预算。回落路径返回
 * null（调用方不应把 response 当非空）。
 */
export async function navigateWithFallback(page, url, { timeout = 15000 } = {}) {
  try {
    return await page.goto(url, { waitUntil: 'load', timeout })
  } catch {
    const response = await page
      .goto(url, { waitUntil: 'domcontentloaded', timeout })
      .catch(() => null)
    await page.waitForLoadState('load', { timeout: LOAD_FALLBACK_TIMEOUT_MS }).catch(() => {})
    await waitForImages(page, LOAD_FALLBACK_TIMEOUT_MS)
    // load 事件不保证 CSS 背景图已解码：重资源站点上整页截图可能拍到
    // 半解码的背景（chimoph 的 11.5MB PNG 实测）。预热解码后再交给截图。
    await warmBackgroundImages(page, LOAD_FALLBACK_TIMEOUT_MS)
    return response
  }
}

/**
 * 预热解码 CSS 背景图：对计算样式里出现的 url() 用 Image#decode() 触发解码，
 * 让后续整页截图拿到完整背景。best-effort：单图 3 秒、总预算封顶。
 */
export async function warmBackgroundImages(page, timeout = 30000) {
  await page
    .evaluate(async (budget) => {
      const deadline = Date.now() + budget
      const urls = new Set()
      for (const element of document.querySelectorAll('*')) {
        const background = getComputedStyle(element).backgroundImage
        if (!background || background === 'none') continue
        for (const match of background.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
          urls.add(match[1])
        }
      }
      await Promise.all(
        [...urls].map(async (url) => {
          if (Date.now() > deadline) return
          try {
            const image = new Image()
            image.src = url
            await Promise.race([
              image.decode(),
              new Promise((resolve) => setTimeout(resolve, 3000)),
            ])
          } catch {
            // 404 或不可解码的背景保持原样，交给像素残差暴露。
          }
        }),
      )
    }, timeout)
    .catch(() => {})
}

/**
 * 等非 lazy 图片 complete 并 decode。best-effort：超预算返回，不抛错。
 * lazy 图片不阻塞等待——它们通常要滚动后才开始加载。
 */
export async function waitForImages(page, timeout = 30000) {
  await page
    .evaluate(async (budget) => {
      const deadline = Date.now() + budget
      const pending = () =>
        [...document.images].filter((image) => image.loading !== 'lazy' && image.complete === false)
      while (pending().length > 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      await Promise.all(
        [...document.images]
          .filter((image) => image.complete && image.naturalWidth > 0 && image.decode)
          .map((image) => image.decode().catch(() => {})),
      )
    }, timeout)
    .catch(() => {})
}

export async function preparePage(page, url, { reveal = false } = {}) {
  const response = await navigateWithFallback(page, url, { timeout: 15000 })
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
