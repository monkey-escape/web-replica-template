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
    // 半解码的背景（chimoph 的 11.5MB PNG 实测）。等绘制稳定再交给截图。
    await waitForPaintSettle(page)
    return response
  }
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

/**
 * 等页面可绘制稳定：load 事件只保证资源下载完成，不保证大图解码/合成完成。
 * chimoph 实测 11.5MB 背景图在 load 后 3 秒内仍有未绘制区域。这里用双 rAF
 * 让出一帧再 fixed settle，给解码器与合成器时间；不发起新请求，避免与
 * 页面自身缓存竞争。
 */
export async function waitForPaintSettle(page, { settleMs = 2000 } = {}) {
  await page
    .evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        }),
    )
    .catch(() => {})
  if (settleMs > 0) await page.waitForTimeout(settleMs)
}

/**
 * 把 lazy 图片改成 eager 并立即开始加载。截图前必须让所有图片进入布局稳定态：
 * 目标站走慢站回落路径会顺带等它们，快站 happy path 不会，两侧截图高度就会不同
 * （chimoph 首页实测 4088 vs 3952）。不滚动页面，避免触发滚动动画。
 */
export async function eagerLoadImages(page) {
  await page
    .evaluate(() => {
      for (const image of document.images) {
        if (image.loading === 'lazy') image.loading = 'eager'
      }
    })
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
  await eagerLoadImages(page)
  await waitForImages(page, 30000)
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
