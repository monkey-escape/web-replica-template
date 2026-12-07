// 浏览器轮发现：执行目标站公开页面脚本后枚举 DOM 里的链接。
// 只做 GET 导航；拦截受限路径、非 GET/HEAD、私网地址和外域导航。

import { lookup } from 'node:dns/promises'
import { isBlockedTargetPath } from './target.js'

const DEFAULT_TIMEOUT_MS = 30000
const DEFAULT_CONCURRENCY = 4
const DEFAULT_SETTLE_MS = 500
const LOAD_STATE_MS = 3000
const SCROLL_ROUNDS = 4
const SCROLL_STEP_MS = 200

// 常见第三方追踪器：只影响发现速度与隐私，不承载页面路由。
const TRACKER_HOSTS = [
  'google-analytics.com',
  'googletagmanager.com',
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'facebook.net',
  'connect.facebook.net',
  'hotjar.com',
  'hotjar.io',
  'clarity.ms',
  'segment.io',
  'segment.com',
  'mixpanel.com',
  'amplitude.com',
  'bat.bing.com',
  'ads.linkedin.com',
  'sc-static.net',
  'snapchat.com',
]

function isTrackerHost(hostname) {
  const host = String(hostname ?? '').toLowerCase()
  return TRACKER_HOSTS.some((item) => host === item || host.endsWith(`.${item}`))
}

function isPrivateIpv4(hostname) {
  const parts = hostname.split('.').map((part) => Number(part))
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false
  }
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

export function isPrivateHostname(hostname) {
  const host = String(hostname ?? '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  if (!host) return true
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.local') || host === 'metadata.google.internal') return true
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return isPrivateIpv4(host)
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return true
    if (/^fe[89ab][0-9a-f]:/.test(host)) return true
    if (host.startsWith('::ffff:')) return isPrivateIpv4(host.slice(7))
  }
  return false
}

async function isPrivateRemote(hostname, cache) {
  if (isPrivateHostname(hostname)) return true
  if (cache.has(hostname)) return cache.get(hostname)
  const pending = lookup(hostname, { all: false })
    .then(({ address }) => isPrivateHostname(address))
    .catch(() => false)
  cache.set(hostname, pending)
  return pending
}

async function collectFromPage(page) {
  return page.evaluate(() => {
    const items = []
    // 用 document.baseURI 解析，和浏览器实际导航一致（含 <base href>）。
    const absolute = (value) => {
      if (!value) return null
      try {
        const url = new URL(value, document.baseURI)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
        return url.href
      } catch {
        return null
      }
    }
    const add = (value, kind, extra = {}) => {
      const href = absolute(value)
      if (href) items.push({ href, kind, ...extra })
    }
    for (const element of document.querySelectorAll('a[href], area[href]')) {
      add(element.getAttribute('href'), 'page-link')
    }
    for (const element of document.querySelectorAll('[data-href], [data-to], [to]')) {
      add(
        element.getAttribute('data-href') ??
          element.getAttribute('data-to') ??
          element.getAttribute('to'),
        'router-attr',
      )
    }
    for (const element of document.querySelectorAll('iframe[src]')) {
      add(element.getAttribute('src'), 'iframe')
    }
    for (const element of document.querySelectorAll('link[rel][href]')) {
      const rel = (element.getAttribute('rel') ?? '').toLowerCase().split(/\s+/)
      const alternate = rel.includes('alternate')
      if (alternate) {
        const type = (element.getAttribute('type') ?? '').toLowerCase()
        if (type && !/^(?:text\/html|application\/xhtml\+xml)\b/.test(type)) continue
      }
      const documented =
        rel.includes('canonical') || alternate || rel.includes('next') || rel.includes('prev')
      const prefetch = rel.includes('prefetch') || rel.includes('prerender')
      if (!documented && !prefetch) continue
      const as = (element.getAttribute('as') ?? '').toLowerCase()
      if (prefetch && !documented && as && as !== 'document') continue
      add(element.getAttribute('href'), 'link-rel', { rel: rel.join(' ') })
    }
    for (const element of document.querySelectorAll('meta[http-equiv]')) {
      if ((element.getAttribute('http-equiv') ?? '').toLowerCase() !== 'refresh') continue
      const content = element.getAttribute('content') ?? ''
      const match = /url\s*=\s*(.+)$/i.exec(content)
      if (match) add(match[1].trim().replace(/^['"]|['"]$/g, ''), 'meta-refresh')
    }
    for (const element of document.querySelectorAll('form')) {
      const method = (element.getAttribute('method') ?? 'get').toLowerCase()
      const action = element.getAttribute('action')
      if (method === 'get' && action && action !== '#') add(action, 'form-action')
    }

    const hashAnchors = [...document.querySelectorAll('a[href^="#"]')].filter((element) =>
      /^#!?\//.test(element.getAttribute('href') ?? ''),
    ).length
    const mount = document.querySelector('#root, #app, #__next, #__nuxt, [data-reactroot]')
    const challenge =
      /challenge-platform|sgcaptcha|__cf_chl/i.test(location.pathname + location.search) ||
      /just a moment|attention required|verify you are human|captcha/i.test(document.title ?? '')
    const flags = {
      challenge,
      anchorCount: document.querySelectorAll('a[href]').length,
      hashAnchors,
      nextData: Boolean(window.__NEXT_DATA__),
      nuxt: Boolean(window.__NUXT__),
      vue: Boolean(window.__VUE__ || window.Vue),
      reactMount: Boolean(mount),
      reactMountChildren: mount ? mount.children.length : 0,
      scriptCount: document.scripts.length,
    }
    return { items, flags }
  })
}

async function visitDocument(page, document, { timeoutMs, settleMs, scroll, collected }) {
  try {
    try {
      await page.goto(document.url, { waitUntil: 'commit', timeout: timeoutMs })
    } catch (commitError) {
      // commit 都失败时再给一次 domcontentloaded；两次都失败才算页错误。
      await page
        .goto(document.url, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
        .catch(() => {
          throw commitError
        })
    }
    await page.waitForLoadState('domcontentloaded', { timeout: LOAD_STATE_MS }).catch(() => {})
    await page.waitForLoadState('load', { timeout: LOAD_STATE_MS }).catch(() => {})
    await page.waitForTimeout(settleMs)
    if (scroll) {
      let lastHeight = -1
      for (let round = 0; round < SCROLL_ROUNDS; round += 1) {
        const height = await page
          .evaluate(() => {
            window.scrollTo(0, document.body?.scrollHeight ?? 0)
            return document.body?.scrollHeight ?? 0
          })
          .catch(() => lastHeight)
        await page.waitForTimeout(SCROLL_STEP_MS)
        if (height === lastHeight) break
        lastHeight = height
      }
    }
    const finalUrl = page.url()
    const result = await collectFromPage(page)
    return {
      ...collected,
      finalUrl,
      items: result.items.map((item) => ({ ...item, url: item.href })),
      flags: result.flags,
    }
  } catch (error) {
    return { ...collected, error: error.message }
  }
}

function emptySummary() {
  return {
    blockedRestricted: [],
    blockedRestrictedNavigations: [],
    blockedSchemes: [],
    blockedNavigations: [],
    blockedMethods: [],
    blockedTrackers: [],
    blockedPrivate: [],
    schemeChanges: [],
    externalRequests: 0,
    errors: [],
  }
}

const DEFAULT_VIEWPORTS = [{ name: 'desktop', width: 1440, height: 900 }]

function normalizeViewports(viewports) {
  const list = Array.isArray(viewports) && viewports.length > 0 ? viewports : DEFAULT_VIEWPORTS
  const seen = new Set()
  return list.map((viewport, index) => {
    const name =
      typeof viewport?.name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(viewport.name)
        ? viewport.name
        : `viewport-${index + 1}`
    if (seen.has(name)) throw new Error(`collectBrowserDiscovery repeats viewport "${name}".`)
    seen.add(name)
    return {
      name,
      width: Number.isInteger(viewport?.width) ? viewport.width : 1440,
      height: Number.isInteger(viewport?.height) ? viewport.height : 900,
    }
  })
}

function normalizeDocuments(documents, viewports) {
  const names = viewports.map((viewport) => viewport.name)
  const list = Array.isArray(documents) ? documents : []
  return list
    .map((document) => {
      const url = typeof document === 'string' ? document : document?.url
      if (!url) return null
      const requested = Array.isArray(document?.viewports)
        ? document.viewports.filter((name) => names.includes(name))
        : names
      return { url, viewports: [...new Set(requested)] }
    })
    .filter(Boolean)
}

function installRequestGuard(context, { targetOrigin, summary, record, dnsCache }) {
  return context.route('**/*', async (route) => {
    const request = route.request()
    const raw = request.url()
    const method = request.method()
    if (method !== 'GET' && method !== 'HEAD') {
      // 不提交表单，也不让页面脚本写目标站。
      summary.blockedMethods.push({ method, url: raw })
      await route.abort()
      return
    }
    const resourceType = request.resourceType()
    if (resourceType === 'image' || resourceType === 'media' || resourceType === 'font') {
      // 发现路由不需要像素资源；跳过可显著降低 SPA 页面超时率。
      await route.abort()
      return
    }
    let url
    try {
      url = new URL(raw)
    } catch {
      await route.abort()
      return
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      // data: / blob: 子资源允许加载；只阻断非 http(s) 导航。
      if (!request.isNavigationRequest()) {
        await route.continue()
        return
      }
      summary.blockedSchemes.push(raw)
      await route.abort()
      return
    }
    if (isBlockedTargetPath(url.pathname)) {
      const bucket = request.isNavigationRequest()
        ? summary.blockedRestrictedNavigations
        : summary.blockedRestricted
      record(bucket, url.pathname)
      await route.abort()
      return
    }
    if (isTrackerHost(url.hostname)) {
      record(summary.blockedTrackers, url.hostname)
      await route.abort()
      return
    }
    if (url.origin !== targetOrigin) {
      let targetHost
      try {
        targetHost = new URL(targetOrigin).hostname
      } catch {
        targetHost = ''
      }
      const sameHostScheme =
        (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname === targetHost
      if (sameHostScheme) {
        record(summary.schemeChanges, `${url.origin} -> ${targetOrigin}`)
        await route.continue()
        return
      }
      if (await isPrivateRemote(url.hostname, dnsCache)) {
        record(summary.blockedPrivate, url.hostname)
        await route.abort()
        return
      }
      if (request.isNavigationRequest()) {
        record(summary.blockedNavigations, raw)
        await route.abort()
        return
      }
      summary.externalRequests += 1
    }
    await route.continue()
  })
}

async function collectViewport(context, documents, options) {
  const { timeoutMs, settleMs, scroll, concurrency, onProgress, summary, viewport } = options
  const results = new Array(documents.length)
  let nextIndex = 0
  const workerCount = Math.max(1, Math.min(concurrency, documents.length))
  const workers = Array.from({ length: workerCount }, async () => {
    let page = await context.newPage()
    const collectedFor = (document) => ({
      requestUrl: document.url,
      finalUrl: null,
      items: [],
      flags: null,
      error: null,
    })
    try {
      while (true) {
        const index = nextIndex
        nextIndex += 1
        if (index >= documents.length) break
        const document = documents[index]
        let result = await visitDocument(page, document, {
          timeoutMs,
          settleMs,
          scroll,
          collected: collectedFor(document),
        })
        if (result.error) {
          // 超时/被中断的 page 仍可能有挂起导航；换新 page 再试一次，避免
          // 下一次 goto 被上一轮导航打断。
          await page.close().catch(() => {})
          page = await context.newPage()
          result = await visitDocument(page, document, {
            timeoutMs,
            settleMs,
            scroll,
            collected: collectedFor(document),
          })
        }
        results[index] = { ...result, viewport: viewport.name }
        if (result.error) {
          summary.errors.push({ url: document.url, viewport: viewport.name, error: result.error })
          await page.close().catch(() => {})
          page = await context.newPage()
        } else if (result.finalUrl && result.finalUrl !== document.url) {
          // 站点重定向到挑战页或错误页时，保持 page 可用即可。
        }
        if (onProgress) {
          onProgress({
            url: document.url,
            viewport: viewport.name,
            index: index + 1,
            total: documents.length,
            error: result.error,
          })
        }
      }
    } finally {
      await page.close().catch(() => {})
    }
  })
  await Promise.all(workers)
  return results.filter(Boolean)
}

/**
 * 按 profile 声明的视口并发打开文档（含哈希路由地址），执行脚本后返回链接与框架信号。
 * 预算按实际文档×视口采集计数；某个视口跑不完时保留已得结果并明确标成未完成。
 * 浏览器不可用时抛错，由调用方降级成 confidence 证据。
 */
export async function collectBrowserDiscovery({
  targetOrigin,
  documents,
  viewports = DEFAULT_VIEWPORTS,
  maxPages = 50,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  concurrency = DEFAULT_CONCURRENCY,
  settleMs = DEFAULT_SETTLE_MS,
  scroll = true,
  onProgress = null,
} = {}) {
  const { withBrowser } = await import('./browser.js')
  const requestedViewports = normalizeViewports(viewports)
  const plannedDocuments = normalizeDocuments(documents, requestedViewports)
  if (plannedDocuments.length === 0) {
    return {
      results: [],
      summary: emptySummary(),
      viewports: requestedViewports.map((viewport) => ({
        name: viewport.name,
        width: viewport.width,
        height: viewport.height,
        status: 'completed',
        requested: 0,
        collected: 0,
        omitted: 0,
        completed: true,
        error: null,
      })),
      attempts: 0,
      budget: maxPages,
      budgetExhausted: false,
    }
  }
  return withBrowser(async (browser) => {
    const summary = emptySummary()
    const dnsCache = new Map()
    const record = (list, value) => {
      if (value && !list.includes(value)) list.push(value)
    }
    const results = []
    const viewportReports = []
    let remaining = maxPages
    let attempts = 0

    for (const viewport of requestedViewports) {
      const documentsForViewport = plannedDocuments.filter((document) =>
        document.viewports.includes(viewport.name),
      )
      const report = {
        name: viewport.name,
        width: viewport.width,
        height: viewport.height,
        status: 'completed',
        requested: documentsForViewport.length,
        collected: 0,
        omitted: 0,
        completed: true,
        error: null,
      }
      if (documentsForViewport.length === 0) {
        viewportReports.push(report)
        continue
      }
      const allowed = documentsForViewport.slice(0, Math.max(0, remaining))
      if (allowed.length === 0) {
        report.status = 'omitted'
        report.completed = false
        report.omitted = documentsForViewport.length
        viewportReports.push(report)
        continue
      }
      let context
      try {
        context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: 1,
          colorScheme: 'light',
        })
        await installRequestGuard(context, { targetOrigin, summary, record, dnsCache })
        const collected = await collectViewport(context, allowed, {
          timeoutMs,
          settleMs,
          scroll,
          concurrency,
          onProgress,
          summary,
          viewport,
        })
        results.push(...collected)
        attempts += collected.length
        remaining -= collected.length
        report.collected = collected.length
        report.omitted = documentsForViewport.length - allowed.length
        const allOk = collected.length === allowed.length && collected.every((item) => !item.error)
        report.completed = allOk && report.omitted === 0
        report.status = report.completed ? 'completed' : 'partial'
      } catch (error) {
        report.status = 'failed'
        report.completed = false
        report.error = error.message
        summary.errors.push({ url: null, viewport: viewport.name, error: error.message })
      } finally {
        await context?.close().catch(() => {})
      }
      viewportReports.push(report)
    }

    const budgetExhausted = viewportReports.some((report) => report.omitted > 0)
    return {
      results,
      summary,
      viewports: viewportReports,
      attempts,
      budget: maxPages,
      budgetExhausted,
    }
  })
}
