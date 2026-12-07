import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { assertTargetOrigin, isBlockedTargetPath } from './target.js'
import { applyTrailingSlash, assertSiteId, joinBasePath, repoRoot } from './paths.js'
import {
  documentKeyForRouteKey,
  isHashRouteFragment,
  normalizePercentEncoding,
  normalizeRouteKey,
  routeKeyFromUrl,
  samePageFamily,
  splitRouteKey,
} from './route-identity.js'
import {
  extractAnchors,
  extractBaseHref,
  extractBundleRoutes,
  extractCanonicalUrl,
  extractHtmlLinks,
  extractScriptUrls,
  nextBuildId,
  ASSET_EXTENSION,
} from './route-sources.js'
import { isGzipBuffer, parseRobots, parseSitemap, robotsRuleFor } from './sitemaps.js'

export const ROUTE_INVENTORY_VERSION = 3
export const DEFAULT_MAX_PAGES = 500
export const DEFAULT_MAX_DEPTH = 10
export const DEFAULT_MAX_QUERY_VARIANTS = 100
export const SITEMAP_PATH = '/sitemap.xml'

const FETCH_TIMEOUT_MS = 15000
const MAX_REDIRECTS = 5
const MAX_TEXT_BYTES = 16_000_000
const MAX_ROBOTS_BYTES = 512_000
const MAX_BUNDLE_FILES = 100
const MAX_BUNDLE_BYTES = 10_000_000
const MAX_BUNDLE_TOTAL_BYTES = 64_000_000
const MAX_SOURCE_MAPS = 25
const MAX_SITEMAP_FILES = 100
const MAX_SITEMAP_LOCATIONS = 50000
const MAX_SITEMAP_BYTES = 20_000_000
const MAX_BROWSER_ROUNDS = 50
const MAX_SITEMAP_DEPTH = 2
const SITEMAP_CANDIDATES = [
  SITEMAP_PATH,
  '/sitemap_index.xml',
  '/sitemap-index.xml',
  '/wp-sitemap.xml',
  '/sitemap.xml.gz',
]

const HTML_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,text/xml;q=0.9,*/*;q=0.8'

// 浏览器轮必须覆盖 profile 声明的每个视口；旧版固定 1440 的结果不再算完整证据。
function browserViewportList(profile, siteId) {
  const list = profile?.viewports
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error(`Profile ${siteId} needs viewports before the browser pass can run.`)
  }
  const seen = new Set()
  return list.map((viewport) => {
    if (
      !isObject(viewport) ||
      typeof viewport.name !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(viewport.name)
    ) {
      throw new Error(`Profile ${siteId} has a viewport without a lowercase slug name.`)
    }
    if (!Number.isInteger(viewport.width) || viewport.width < 1) {
      throw new Error(`Viewport "${viewport.name}" needs a positive integer width.`)
    }
    if (!Number.isInteger(viewport.height) || viewport.height < 1) {
      throw new Error(`Viewport "${viewport.name}" needs a positive integer height.`)
    }
    if (seen.has(viewport.name)) {
      throw new Error(`Profile ${siteId} repeats viewport "${viewport.name}".`)
    }
    seen.add(viewport.name)
    return { name: viewport.name, width: viewport.width, height: viewport.height }
  })
}

function emptyBrowserViewport(viewport) {
  return {
    name: viewport.name,
    width: viewport.width,
    height: viewport.height,
    status: 'not-run',
    requested: 0,
    collected: 0,
    omitted: 0,
    completed: false,
    error: null,
  }
}

function mergeBrowserViewport(current, incoming) {
  current.requested += incoming.requested ?? 0
  current.collected += incoming.collected ?? 0
  current.omitted += incoming.omitted ?? 0
  if (incoming.status === 'failed') {
    current.status = 'failed'
    current.error = incoming.error ?? 'viewport failed'
  } else if (incoming.status === 'omitted' && current.status !== 'failed') {
    current.status = 'omitted'
  } else if (
    incoming.status === 'partial' &&
    current.status !== 'failed' &&
    current.status !== 'omitted'
  ) {
    current.status = 'partial'
  } else if (incoming.status === 'completed' && current.status === 'not-run') {
    current.status = 'completed'
  }
  current.completed = current.status === 'completed'
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export function routeInventoryPath(siteId, root = repoRoot) {
  assertSiteId(siteId)
  return resolve(root, 'fixtures/sites', siteId, 'routes.json')
}

/**
 * 兼容旧接口：返回路由的 path 身份（pathname + 哈希路由 fragment），
 * 不含显著 query。覆盖门禁用 normalizeRouteKey。
 */
export function normalizeRoutePath(value, base = 'http://route-inventory.invalid') {
  const url = new URL(value == null || value === '' ? '/' : String(value), base)
  const pathname = normalizePercentEncoding(url.pathname || '/')
  return `${pathname}${isHashRouteFragment(url.hash) ? url.hash : ''}`
}

export { normalizeRouteKey }
export { extractAnchors, parseSitemap }

export function readRouteInventory(siteId, root = repoRoot) {
  assertSiteId(siteId)
  const file = routeInventoryPath(siteId, root)
  if (!existsSync(file)) return { found: false, file }
  try {
    return { found: true, file, value: JSON.parse(readFileSync(file, 'utf8')) }
  } catch (error) {
    return { found: true, file, error: error.message }
  }
}

/**
 * 人工排除只允许写在 profile 里，且不能和验收路由重叠。
 * 键和验收路由使用同一套完整身份（含显著 query 与哈希路由）。
 */
export function validateRouteExclusions(profile) {
  const errors = []
  const overlaps = []
  const entries = []
  const byPath = new Map()
  const value = profile?.routeExclusions
  if (value === undefined) return { ok: true, errors, overlaps, entries, byPath }
  if (!isObject(value)) {
    return {
      ok: false,
      errors: ['Profile routeExclusions must be an object of path -> non-empty reason.'],
      overlaps,
      entries,
      byPath,
    }
  }

  const accepted = new Map()
  for (const route of profile?.routes ?? []) {
    if (typeof route?.path !== 'string') continue
    try {
      accepted.set(normalizeRouteKey(route.path), route.name)
    } catch {
      accepted.set(normalizeRoutePath(route.path), route.name)
    }
  }

  for (const [key, reason] of Object.entries(value)) {
    if (!key.startsWith('/') || key.startsWith('//')) {
      errors.push(`Route exclusion "${key}" must be a same-origin path beginning with "/".`)
      continue
    }
    let routeKey
    try {
      routeKey = normalizeRouteKey(key)
    } catch (error) {
      errors.push(`Route exclusion "${key}" is not a valid route key: ${error.message}`)
      continue
    }
    if (byPath.has(routeKey)) {
      errors.push(`Profile routeExclusions repeats path "${routeKey}".`)
      continue
    }
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      errors.push(`Profile routeExclusions["${key}"] needs a non-empty reason.`)
      continue
    }
    if (accepted.has(routeKey)) {
      overlaps.push(routeKey)
      errors.push(
        `Route "${routeKey}" is in the acceptance profile and cannot also be manually excluded.`,
      )
    }
    const entry = { path: routeKey, key, reason: reason.trim() }
    entries.push(entry)
    byPath.set(routeKey, entry.reason)
  }

  return { ok: errors.length === 0, errors, overlaps, entries, byPath }
}

function headerValue(headers, name) {
  if (!headers) return null
  if (typeof headers.get === 'function') return headers.get(name)
  return headers[name] ?? headers[name.toLowerCase()] ?? null
}

function looksLikeHtml(result) {
  if (/html|xhtml/i.test(result.contentType ?? '')) return true
  return /^\s*(?:<!doctype\s+html|<html\b)/i.test(result.text ?? '')
}

/** 空挂载点 + 脚本：很可能是只在客户端渲染的 SPA 外壳，锚点可能在挂载点外。 */
function hasEmptyClientMount(html) {
  const text = String(html ?? '')
  const mount =
    /<(?:div|main|section)\b[^>]*\bid\s*=\s*["'](?:root|app|__next|__nuxt)["'][^>]*>([\s\S]*?)<\/(?:div|main|section)>/i.exec(
      text,
    )
  if (!mount) return false
  const inner = mount[1].replace(/<!--[\s\S]*?-->/g, '').trim()
  if (inner) return false
  return /<script\b/i.test(text)
}

function looksLikeJavaScript(result, url) {
  if (/javascript|ecmascript/i.test(result.contentType ?? '')) return true
  return /\.m?js(?:$|\?)/i.test(url)
}

/**
 * 读一个公开资源，手动处理同源重定向。保留原始字节以支持 .xml.gz 和内容哈希。
 */
async function requestResourceOnce(
  startUrl,
  { fetchImpl, targetOrigin, accept = HTML_ACCEPT, maxBytes = MAX_TEXT_BYTES } = {},
) {
  let start
  try {
    start = new URL(startUrl)
  } catch {
    return { ok: false, status: null, url: startUrl, redirects: [], error: 'invalid URL' }
  }
  // 入口本身也必须过受限路径检查：robots/sitemap 可以声明任意同源地址。
  if (isBlockedTargetPath(start.pathname)) {
    return {
      ok: false,
      status: null,
      url: startUrl,
      redirects: [],
      restricted: true,
      error: `restricted path ${start.pathname}`,
    }
  }
  let current = startUrl
  const redirects = []
  for (let count = 0; count <= MAX_REDIRECTS; count += 1) {
    let response
    try {
      const init = {
        method: 'GET',
        redirect: 'manual',
        headers: {
          accept,
          'user-agent': 'web-replica-route-discovery/2.0',
        },
      }
      if (typeof AbortSignal?.timeout === 'function') {
        init.signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
      }
      response = await fetchImpl(current, init)
    } catch (error) {
      return { ok: false, status: null, url: current, redirects, error: error.message }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = headerValue(response.headers, 'location')
      if (!location) {
        return {
          ok: false,
          status: response.status,
          url: current,
          redirects,
          error: 'redirect without Location',
        }
      }
      let next
      try {
        next = new URL(location, current)
      } catch (error) {
        return {
          ok: false,
          status: response.status,
          url: current,
          redirects,
          error: `invalid redirect Location: ${error.message}`,
        }
      }
      if (next.username || next.password) {
        return {
          ok: false,
          status: response.status,
          url: current,
          redirects,
          error: 'redirect Location includes credentials',
        }
      }
      if (next.origin !== targetOrigin) {
        // 同一主机在 http/https 之间重定向很常见；跟随并记录 scheme 变化，
        // 其他 origin 仍然拒绝。只影响公开只读发现。
        let targetHost
        try {
          targetHost = new URL(targetOrigin).hostname
        } catch {
          targetHost = ''
        }
        const sameHostScheme =
          (next.protocol === 'http:' || next.protocol === 'https:') && next.hostname === targetHost
        if (!sameHostScheme) {
          return {
            ok: false,
            status: response.status,
            url: current,
            redirects,
            redirectExternal: next.toString(),
          }
        }
      }
      if (isBlockedTargetPath(next.pathname)) {
        return {
          ok: false,
          status: response.status,
          url: current,
          redirects,
          redirectBlocked: next.pathname,
        }
      }
      redirects.push({ from: current, status: response.status, to: next.toString() })
      current = next.toString()
      continue
    }

    let bytes
    try {
      bytes = new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      return {
        ok: false,
        status: response.status,
        url: current,
        redirects,
        error: error.message,
      }
    }
    if (bytes.length > maxBytes) {
      return {
        ok: false,
        status: response.status,
        url: current,
        redirects,
        tooLarge: bytes.length,
        error: `response is ${bytes.length} bytes, over the ${maxBytes} byte limit`,
      }
    }
    const contentType = headerValue(response.headers, 'content-type') ?? ''
    return {
      ok: response.ok,
      status: response.status,
      finalUrl: response.url || current,
      url: current,
      redirects,
      bytes,
      contentHash: sha256(bytes),
      contentType,
      retryAfter: headerValue(response.headers, 'retry-after'),
      text: new TextDecoder('utf-8').decode(bytes),
    }
  }
  return {
    ok: false,
    status: null,
    url: current,
    redirects,
    error: `more than ${MAX_REDIRECTS} same-origin redirects`,
  }
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504])
const MAX_REQUEST_ATTEMPTS = 3

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 对 429/5xx 做有界重试；403 等策略性拒绝不重试。 */
async function requestResource(startUrl, options = {}) {
  let result
  for (let attempt = 1; attempt <= MAX_REQUEST_ATTEMPTS; attempt += 1) {
    result = await requestResourceOnce(startUrl, options)
    result.attempts = attempt
    if (result.ok || !RETRYABLE_STATUS.has(result.status)) return result
    if (attempt === MAX_REQUEST_ATTEMPTS) return result
    const seconds = Number(result.retryAfter)
    const delay =
      Number.isFinite(seconds) && seconds > 0
        ? Math.min(seconds * 1000, 5000)
        : Math.min(250 * 2 ** (attempt - 1), 2000)
    await sleep(delay)
  }
  return result
}

function addSource(target, source) {
  const serialized = JSON.stringify(source)
  if (!target.sources.some((item) => JSON.stringify(item) === serialized)) {
    target.sources.push(source)
  }
}

function addVariant(target, url, source) {
  if (!url.search && !(url.hash && !isHashRouteFragment(url.hash))) return
  const serialized = url.toString()
  if (target.variants.some((item) => item.url === serialized)) return
  target.variants.push({
    url: serialized,
    query: url.search,
    fragment: isHashRouteFragment(url.hash) ? '' : url.hash,
    source,
  })
  if (url.search && !target.merged.query.includes(url.search)) target.merged.query.push(url.search)
  const fragment = isHashRouteFragment(url.hash) ? '' : url.hash
  if (fragment && !target.merged.fragment.includes(fragment)) target.merged.fragment.push(fragment)
}

function addQueryVariantToBase(routes, routeFor, key, url, source) {
  const parts = splitRouteKey(key)
  if (!parts.query) return
  const base = routeFor(parts.pathname)
  if (base) addVariant(base, url, source)
}

function describeIncomplete(item) {
  if (!item || typeof item !== 'object') return String(item)
  const parts = [item.kind ?? item.reason ?? 'incomplete']
  if (item.path) parts.push(item.path)
  if (item.status) parts.push(`HTTP ${item.status}`)
  if (item.message) parts.push(item.message)
  return parts.join(' ')
}

function decodeSitemapBody(result) {
  const magic = isGzipBuffer(result.bytes)
  const namedGzip = result.url?.endsWith('.gz')
  if (!magic && !namedGzip) return { text: result.text }
  if (!magic) {
    // fetch 可能已按 Content-Encoding 解压；此时 .gz 后缀只是名字。
    return { text: result.text }
  }
  try {
    return {
      text: new TextDecoder('utf-8').decode(
        gunzipSync(Buffer.from(result.bytes), { maxOutputLength: MAX_SITEMAP_BYTES }),
      ),
    }
  } catch (error) {
    return { error: `gzip decode failed: ${error.message}` }
  }
}

/**
 * 从授权同源入口开始，公开只读地建立路由清单。
 *
 * 来源：入口、profile、robots.txt 声明的 Sitemap、sitemap urlset / index、
 * 页面锚点与 link/iframe/form/meta refresh、同源 JS 路由表与 Next 构建清单，
 * 以及可选的浏览器执行轮（默认由 CLI 打开，API 默认关闭）。
 *
 * 不跟随外域重定向，不访问受限路径，不提交表单，不点击导航。
 */
export async function discoverRouteInventory({
  siteId,
  profile,
  origin,
  fetchImpl = globalThis.fetch,
  maxPages = DEFAULT_MAX_PAGES,
  maxDepth = DEFAULT_MAX_DEPTH,
  maxQueryVariants = DEFAULT_MAX_QUERY_VARIANTS,
  browser = false,
  browserTimeoutMs,
  browserConcurrency = 4,
  browserSettleMs = 500,
  browserScroll = true,
  httpConcurrency = 4,
  browserPolicy = 'all',
  adaptiveMinAnchors = 20,
  maxBrowserPages = null,
  onProgress = null,
  now = () => new Date().toISOString(),
} = {}) {
  assertSiteId(siteId)
  if (!isObject(profile)) throw new Error('discoverRouteInventory needs a profile.')
  const rawOrigin = origin ?? profile.targetBaseUrl
  if (!rawOrigin) {
    throw new Error(`Profile ${siteId} has no targetBaseUrl. Pass --target <origin>.`)
  }
  const targetOrigin = assertTargetOrigin(rawOrigin, 'target URL')
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl must be a function.')
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new Error('maxPages must be a positive integer.')
  }
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new Error('maxDepth must be a non-negative integer.')
  }
  if (!Number.isInteger(maxQueryVariants) || maxQueryVariants < 0) {
    throw new Error('maxQueryVariants must be a non-negative integer.')
  }
  if (!Number.isInteger(browserConcurrency) || browserConcurrency < 1) {
    throw new Error('browserConcurrency must be a positive integer.')
  }
  if (!Number.isInteger(browserSettleMs) || browserSettleMs < 0) {
    throw new Error('browserSettleMs must be a non-negative integer.')
  }
  if (!Number.isInteger(httpConcurrency) || httpConcurrency < 1) {
    throw new Error('httpConcurrency must be a positive integer.')
  }
  if (browserPolicy !== 'adaptive' && browserPolicy !== 'all') {
    throw new Error('browserPolicy must be "adaptive" or "all".')
  }
  if (!Number.isInteger(adaptiveMinAnchors) || adaptiveMinAnchors < 0) {
    throw new Error('adaptiveMinAnchors must be a non-negative integer.')
  }
  if (maxBrowserPages !== null && (!Number.isInteger(maxBrowserPages) || maxBrowserPages < 1)) {
    throw new Error('maxBrowserPages must be a positive integer or null.')
  }
  const exclusionCheck = validateRouteExclusions(profile)
  if (!exclusionCheck.ok) {
    throw new Error(
      `Profile ${siteId} routeExclusions are invalid:\n- ${exclusionCheck.errors.join('\n- ')}`,
    )
  }
  const manualExclusions = new Map(exclusionCheck.entries.map((item) => [item.path, item.reason]))

  const routes = new Map()
  const aliasOf = new Map()
  const aliasEvidence = new Map()
  const queue = []
  const queued = new Set()
  const externalExcluded = new Map()
  const incomplete = []
  const unchecked = []
  const uncheckedKeys = new Set()
  const dropped = []
  const docs = new Map()
  const routeTemplates = new Map()
  const bundleStats = {
    filesFetched: 0,
    bytes: 0,
    routeLiterals: 0,
    templates: 0,
    sourceMaps: 0,
    limitHit: false,
    errors: [],
  }
  let pagesFetched = 0
  const seenScripts = new Set()
  let sourceMapsFetched = 0
  let queryLimitHit = false
  const queryCountByPathname = new Map()

  const canonicalKey = (key) => {
    let current = key
    const seen = new Set()
    while (aliasOf.has(current) && !seen.has(current)) {
      seen.add(current)
      current = aliasOf.get(current)
    }
    return current
  }
  const routeFor = (key) => routes.get(canonicalKey(key))

  const addExternalExclusion = (url, reason, source, detail = null) => {
    const key = `${reason}|${url}`
    let entry = externalExcluded.get(key)
    if (!entry) {
      entry = { url, path: null, external: true, reason, detail, sources: [] }
      externalExcluded.set(key, entry)
    }
    if (source) addSource(entry, source)
    return entry
  }

  const addUnchecked = (item, reason) => {
    const key = `${reason}|${item.key ?? item.path}`
    if (uncheckedKeys.has(key)) return
    uncheckedKeys.add(key)
    unchecked.push({
      reason,
      path: item.key ?? item.path,
      url: item.url,
      depth: routes.get(canonicalKey(item.key ?? item.path))?.depth ?? item.depth,
    })
  }

  const addAlias = (aliasKey, canonical, reason, source, detail = null) => {
    if (!aliasKey || !canonical || aliasKey === canonical) return
    if (canonicalKey(aliasKey) === canonicalKey(canonical)) return
    aliasOf.set(aliasKey, canonical)
    const previous = aliasEvidence.get(aliasKey) ?? { reason, detail, sources: [] }
    previous.reason = previous.reason ?? reason
    previous.detail = previous.detail ?? detail
    if (source) addSource(previous, source)
    aliasEvidence.set(aliasKey, previous)
  }

  const createRoute = (key, url, depth, required) => {
    const parts = splitRouteKey(key)
    // 抓取沿用首次发现的原始 query 顺序与转义；身份键仍是排序后的规范键。
    const documentUrl = new URL(url.toString())
    documentUrl.hash = ''
    const route = {
      path: key,
      url: url.toString(),
      routeKind: parts.fragment ? 'hash' : 'path',
      documentPath: parts.documentKey,
      documentUrl: documentUrl.toString(),
      query: parts.query,
      depth,
      required: required === true,
      sources: [],
      aliases: [],
      variants: [],
      merged: { query: [], fragment: [] },
      excluded: null,
      fetched: false,
    }
    routes.set(key, route)
    return route
  }

  const ensureRoute = (url, source, depth, { required = false } = {}) => {
    if (!url) return null
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      addExternalExclusion(url.toString(), 'non-http', source)
      return null
    }
    // 附件/资源不是页面：不注册为路由，也不进浏览器轮（对附件 goto 会触发
    // 下载并报错，拖垮视口置信度）。HTTP 与浏览器 DOM 两种来源统一在这里挡。
    if (ASSET_EXTENSION.test(url.pathname)) return null
    if (url.origin !== targetOrigin) {
      addExternalExclusion(url.toString(), 'external-origin', source)
      return null
    }
    if (url.username || url.password) {
      const redacted = new URL(url.toString())
      redacted.username = ''
      redacted.password = ''
      addExternalExclusion(redacted.toString(), 'credentials-in-url', source)
      return null
    }

    const key = routeKeyFromUrl(url)
    const existing = routeFor(key)
    if (existing) {
      if (source) {
        addSource(existing, source)
        if (source.kind === 'alias') existing.aliases.push(source)
      }
      addVariant(existing, url, source)
      if (source) addQueryVariantToBase(routes, routeFor, key, url, source)
      if (depth < existing.depth) existing.depth = depth
      if (required) existing.required = true
      if (!existing.excluded && !queued.has(canonicalKey(key))) {
        queued.add(canonicalKey(key))
        queue.push({ key, depth: existing.depth, required: existing.required })
      }
      return existing
    }

    const route = createRoute(key, url, depth, required)
    if (source) addSource(route, source)
    addVariant(route, url, source)
    if (source) addQueryVariantToBase(routes, routeFor, key, url, source)

    const parts = splitRouteKey(key)
    if (isBlockedTargetPath(parts.pathname)) {
      route.excluded = { reason: 'restricted-path', detail: `blocked path ${parts.pathname}` }
      return route
    }
    if (manualExclusions.has(key)) {
      route.excluded = { reason: 'manual-exclusion', detail: manualExclusions.get(key) }
      return route
    }
    const robotsRule = robotsRuleFor(parts.pathname, robots.rules)
    if (robotsRule) {
      route.excluded = {
        reason: 'robots-disallow',
        detail: `robots.txt Disallow: ${robotsRule.pattern}`,
      }
      return route
    }

    // 同一 pathname 下显著 query 变体上限，避免日历/筛选页无限扩张。
    if (parts.query) {
      const count = queryCountByPathname.get(parts.pathname) ?? 0
      if (count >= maxQueryVariants) {
        queryLimitHit = true
        addUnchecked({ key, depth }, 'query-variant-limit')
        return route
      }
      queryCountByPathname.set(parts.pathname, count + 1)
    }

    queued.add(key)
    queue.push({ key, depth, required: route.required })
    return route
  }

  const dropRoute = (key, reason, status, detail = null) => {
    const route = routes.get(key)
    if (!route) return
    routes.delete(key)
    queued.delete(key)
    dropped.push({
      path: key,
      reason,
      status,
      detail,
      sources: route.sources,
    })
    const parts = splitRouteKey(key)
    if (parts.query) {
      const base = routes.get(parts.pathname)
      if (base) addVariant(base, new URL(key, `${targetOrigin}/`), { kind: 'query-probe', status })
    }
  }

  const robots = {
    url: new URL('/robots.txt', `${targetOrigin}/`).toString(),
    status: 'not-checked',
    reason: null,
    sitemaps: [],
    rules: [],
  }
  const robotsResult = await requestResource(robots.url, {
    fetchImpl,
    targetOrigin,
    accept: 'text/plain,*/*;q=0.5',
    maxBytes: MAX_ROBOTS_BYTES,
  })
  if (robotsResult.redirectExternal) {
    robots.status = 'error'
    robots.reason = `redirected off-origin to ${robotsResult.redirectExternal}`
  } else if (robotsResult.redirectBlocked) {
    robots.status = 'error'
    robots.reason = `redirected to restricted path ${robotsResult.redirectBlocked}`
  } else if (robotsResult.error) {
    robots.status = 'error'
    robots.reason = robotsResult.error
  } else if (robotsResult.status === 404 || robotsResult.status === 410) {
    robots.status = 'missing'
    robots.reason = `HTTP ${robotsResult.status}`
  } else if (!robotsResult.ok) {
    robots.status = 'error'
    robots.reason = `HTTP ${robotsResult.status}`
  } else {
    const parsed = parseRobots(robotsResult.text)
    robots.status = 'read'
    robots.sitemaps = parsed.sitemaps
    robots.rules = parsed.rules
  }

  const inventoryBasePath = profile.targetBasePath ?? ''
  const entryPath = applyTrailingSlash(
    joinBasePath(inventoryBasePath, '/'),
    profile.trailingSlash ?? 'preserve',
  )
  ensureRoute(new URL(entryPath, `${targetOrigin}/`), { kind: 'entry', path: entryPath }, 0, {
    required: true,
  })
  for (const route of profile.routes ?? []) {
    if (typeof route?.path !== 'string') continue
    let url
    try {
      url = new URL(
        applyTrailingSlash(
          joinBasePath(inventoryBasePath, route.path),
          profile.trailingSlash ?? 'preserve',
        ),
        `${targetOrigin}/`,
      )
    } catch {
      continue
    }
    ensureRoute(url, { kind: 'profile', name: route.name, path: route.path }, 0, {
      required: true,
    })
  }

  const sitemap = {
    url: new URL(SITEMAP_PATH, `${targetOrigin}/`).toString(),
    status: 'not-checked',
    format: null,
    paths: [],
    reason: null,
    files: [],
    notes: [],
  }
  const sitemapSeen = new Set()
  const sitemapPathSet = new Set()

  const readSitemapFile = async (url, depth, strict = false) => {
    if (sitemapSeen.has(url)) return
    if (sitemapSeen.size >= MAX_SITEMAP_FILES) {
      sitemap.notes.push(`sitemap file limit (${MAX_SITEMAP_FILES}) reached at ${url}`)
      if (strict) incomplete.push({ kind: 'sitemap-limit', url })
      return
    }
    sitemapSeen.add(url)
    const result = await requestResource(url, {
      fetchImpl,
      targetOrigin,
      accept: 'application/xml,text/xml,application/gzip,*/*;q=0.5',
    })
    const file = { url, status: 'error', format: null, count: 0, error: null, strict }
    sitemap.files.push(file)

    if (result.redirectExternal) {
      file.error = `redirected off-origin to ${result.redirectExternal}`
      addExternalExclusion(result.redirectExternal, 'external-origin', {
        kind: 'sitemap',
        sitemap: url,
      })
      if (strict)
        incomplete.push({ kind: 'sitemap-redirect-external', url, target: result.redirectExternal })
      return
    }
    if (result.redirectBlocked) {
      file.error = `redirected to restricted path ${result.redirectBlocked}`
      if (strict)
        incomplete.push({ kind: 'sitemap-redirect-blocked', url, path: result.redirectBlocked })
      return
    }
    if (result.error) {
      file.error = result.error
      if (result.status === 404 || result.status === 410) {
        file.status = 'missing'
      } else {
        if (strict) incomplete.push({ kind: 'sitemap-error', url, message: result.error })
      }
      return
    }
    if (!result.ok) {
      file.status = result.status === 404 || result.status === 410 ? 'missing' : 'error'
      file.error = `HTTP ${result.status}`
      if (file.status === 'error') {
        if (strict) incomplete.push({ kind: 'sitemap-error', url, status: result.status })
      }
      return
    }

    const decoded = decodeSitemapBody(result)
    if (decoded.error) {
      file.error = decoded.error
      if (strict) incomplete.push({ kind: 'sitemap-error', url, message: decoded.error })
      return
    }
    const parsed = parseSitemap(decoded.text)
    file.format = parsed.format
    file.count = parsed.locations.length
    if (!parsed.supported) {
      file.status = 'unsupported'
      file.error = 'response is not a plain XML urlset or sitemapindex'
      if (strict) incomplete.push({ kind: 'sitemap-unsupported', url, format: parsed.format })
      return
    }
    file.status = 'read'
    const base = result.finalUrl ?? url

    if (parsed.format === 'sitemapindex') {
      if (depth >= MAX_SITEMAP_DEPTH) {
        sitemap.notes.push(`sitemapindex depth limit (${MAX_SITEMAP_DEPTH}) reached at ${url}`)
        if (strict) incomplete.push({ kind: 'sitemapindex-depth', url })
        return
      }
      for (const location of parsed.locations) {
        let child
        try {
          child = new URL(location, base)
        } catch {
          if (strict) incomplete.push({ kind: 'sitemap-invalid-loc', url, loc: location })
          continue
        }
        if (child.origin !== targetOrigin) {
          addExternalExclusion(child.toString(), 'external-origin', {
            kind: 'sitemap',
            sitemap: url,
            loc: location,
          })
          continue
        }
        await readSitemapFile(child.toString(), depth + 1, true)
      }
      return
    }

    let added = 0
    for (const location of parsed.locations) {
      if (added >= MAX_SITEMAP_LOCATIONS) {
        sitemap.notes.push(`sitemap location limit (${MAX_SITEMAP_LOCATIONS}) reached at ${url}`)
        if (strict) incomplete.push({ kind: 'sitemap-location-limit', url })
        break
      }
      let target
      try {
        target = new URL(location, base)
      } catch {
        if (strict) incomplete.push({ kind: 'sitemap-invalid-loc', url, loc: location })
        continue
      }
      added += 1
      const route = ensureRoute(target, { kind: 'sitemap', sitemap: url, loc: location }, 0, {
        required: true,
      })
      if (route && !route.excluded && !sitemapPathSet.has(route.path)) {
        sitemapPathSet.add(route.path)
        sitemap.paths.push(route.path)
      }
    }
  }

  const sitemapUrls = [sitemap.url]
  for (const declared of robots.sitemaps) {
    try {
      const resolved = new URL(declared, `${targetOrigin}/`)
      if (resolved.origin !== targetOrigin) {
        addExternalExclusion(resolved.toString(), 'external-origin', {
          kind: 'robots-sitemap',
          robots: robots.url,
        })
        continue
      }
      if (!sitemapUrls.includes(resolved.toString())) sitemapUrls.push(resolved.toString())
    } catch {
      sitemap.notes.push(`robots.txt declares an invalid Sitemap: ${declared}`)
    }
  }
  for (const candidate of SITEMAP_CANDIDATES) {
    const resolved = new URL(candidate, `${targetOrigin}/`).toString()
    if (!sitemapUrls.includes(resolved)) sitemapUrls.push(resolved)
  }

  const declaredSitemapUrls = new Set(
    robots.sitemaps
      .map((value) => {
        try {
          return new URL(value, `${targetOrigin}/`).toString()
        } catch {
          return null
        }
      })
      .filter(Boolean),
  )
  const strictFor = (url) => url === sitemap.url || declaredSitemapUrls.has(url)

  await readSitemapFile(sitemapUrls[0], 0, true)
  // robots.txt 明确声明的 sitemap 与主 sitemap 并存，全部读取。
  for (const declared of sitemapUrls.slice(1)) {
    if (!declaredSitemapUrls.has(declared)) continue
    await readSitemapFile(declared, 0, true)
  }
  // 标准候选只在还没读到任何 sitemap 时兜底，避免对 404 路径刷请求。
  if (!sitemap.files.some((file) => file.status === 'read')) {
    for (const alternate of sitemapUrls.slice(1)) {
      if (declaredSitemapUrls.has(alternate)) continue
      await readSitemapFile(alternate, 0, strictFor(alternate))
      if (sitemap.files.some((file) => file.status === 'read')) break
    }
  }

  const readFiles = sitemap.files.filter((file) => file.status === 'read')
  if (readFiles.length > 0) {
    sitemap.status = 'read'
    sitemap.format = readFiles[0].format
    const usedAlternate = !readFiles.some((file) => file.url === sitemap.url)
    if (usedAlternate) {
      sitemap.notes.push(`/sitemap.xml was not readable; used ${readFiles[0].url} instead`)
      sitemap.url = readFiles[0].url
    }
  } else {
    const strictFiles = sitemap.files.filter((file) => file.strict)
    const primary = strictFiles.find((file) => file.url === sitemap.url)
    const primaryMissing = !primary || primary.status === 'missing'
    const severe = strictFiles.find((file) => file.status === 'error')
    if (primaryMissing && !severe) {
      sitemap.status = 'missing'
      sitemap.reason = 'no sitemap candidate returned a urlset or sitemapindex'
    } else if (strictFiles.some((file) => file.status === 'unsupported')) {
      sitemap.status = 'unsupported'
      sitemap.reason = 'sitemap files were present but not a plain XML urlset or sitemapindex'
    } else {
      sitemap.status = 'error'
      sitemap.reason = severe?.error ?? 'sitemap could not be read'
    }
  }

  let browserReport = {
    requested: browser === true,
    status: browser === true ? 'not-run' : 'skipped',
    error: null,
    pages: 0,
    externalRequests: 0,
    blockedRestricted: [],
    blockedRestrictedNavigations: [],
    blockedSchemes: [],
    blockedNavigations: [],
    blockedMethods: [],
    blockedTrackers: [],
    blockedPrivate: [],
    schemeChanges: [],
    challenges: [],
    errors: [],
    concurrency: browserConcurrency,
    settleMs: browserSettleMs,
    scroll: browserScroll,
    policy: browserPolicy,
    skippedStatic: 0,
    budget: maxBrowserPages ?? Math.max(maxPages * 10, 100),
    attempts: 0,
    requiredViewports: Array.isArray(profile.viewports)
      ? profile.viewports.map((viewport) => viewport.name)
      : [],
    viewports: {},
    incompleteViewports: [],
    limitHit: false,
    rounds: 0,
  }
  let jsExecuted = false
  let renderedEvidence = false
  let browserHashAnchors = 0
  let clientRendered = false
  let soft404 = { status: 'not-checked', httpStatus: null, spaCatchAll: false }

  const collectBundles = async (doc, depth) => {
    if (doc.bundlesCollected) return
    doc.bundlesCollected = true
    const scripts = extractScriptUrls(
      doc.text,
      extractBaseHref(doc.text, doc.finalUrl) ?? doc.finalUrl,
    )
    const buildId = nextBuildId(doc.text)
    if (buildId) {
      scripts.push(new URL(`/_next/static/${buildId}/_buildManifest.js`, `${targetOrigin}/`))
    }
    for (const script of scripts) {
      const scriptUrl = script.toString()
      if (seenScripts.has(scriptUrl)) continue
      seenScripts.add(scriptUrl)
      if (script.origin !== targetOrigin) {
        bundleStats.errors.push({ url: scriptUrl, reason: 'external-origin' })
        continue
      }
      if (isBlockedTargetPath(script.pathname)) {
        bundleStats.errors.push({ url: scriptUrl, reason: 'restricted-path' })
        continue
      }
      if (
        !/\.m?js(?:$|\?)/i.test(script.pathname) &&
        !/_buildManifest\.js$/.test(script.pathname)
      ) {
        continue
      }
      if (bundleStats.filesFetched >= MAX_BUNDLE_FILES) {
        bundleStats.limitHit = true
        break
      }
      if (bundleStats.bytes >= MAX_BUNDLE_TOTAL_BYTES) {
        bundleStats.limitHit = true
        break
      }
      const result = await requestResource(scriptUrl, {
        fetchImpl,
        targetOrigin,
        accept: 'application/javascript,text/javascript,*/*;q=0.5',
        maxBytes: MAX_BUNDLE_BYTES,
      })
      if (!result.ok || !looksLikeJavaScript(result, scriptUrl)) {
        bundleStats.errors.push({
          url: scriptUrl,
          reason: result.error ?? `HTTP ${result.status}`,
        })
        continue
      }
      bundleStats.filesFetched += 1
      bundleStats.bytes += result.bytes.length
      const manifest = /_buildManifest\.js$/.test(script.pathname)
      const parsed = extractBundleRoutes(result.text, { manifest })
      bundleStats.routeLiterals += parsed.literals.length
      for (const template of parsed.templates) {
        routeTemplates.set(`${scriptUrl}|${template}`, { template, script: scriptUrl })
      }
      bundleStats.templates = routeTemplates.size
      for (const literal of parsed.literals) {
        let url
        try {
          url = new URL(literal, `${targetOrigin}/`)
        } catch {
          continue
        }
        ensureRoute(url, { kind: 'bundle', script: scriptUrl, literal }, depth, { required: false })
      }

      if (sourceMapsFetched >= MAX_SOURCE_MAPS) continue
      const mapMatch = /[#@]\s*sourceMappingURL=([^\s*]+)/.exec(result.text.slice(-2048))
      if (!mapMatch) continue
      let mapUrl
      try {
        mapUrl = new URL(mapMatch[1], scriptUrl)
      } catch {
        continue
      }
      if (mapUrl.origin !== targetOrigin || isBlockedTargetPath(mapUrl.pathname)) continue
      sourceMapsFetched += 1
      const mapResult = await requestResource(mapUrl.toString(), {
        fetchImpl,
        targetOrigin,
        accept: 'application/json,*/*;q=0.5',
        maxBytes: MAX_BUNDLE_BYTES,
      })
      if (!mapResult.ok) continue
      bundleStats.bytes += mapResult.bytes.length
      bundleStats.sourceMaps += 1
      if (bundleStats.bytes >= MAX_BUNDLE_TOTAL_BYTES) bundleStats.limitHit = true
      try {
        const map = JSON.parse(mapResult.text)
        for (const source of map.sourcesContent ?? []) {
          const parsedSource = extractBundleRoutes(source)
          bundleStats.routeLiterals += parsedSource.literals.length
          for (const template of parsedSource.templates) {
            routeTemplates.set(`${mapUrl}|${template}`, { template, script: mapUrl.toString() })
          }
          for (const literal of parsedSource.literals) {
            try {
              ensureRoute(
                new URL(literal, `${targetOrigin}/`),
                { kind: 'sourcemap', script: mapUrl.toString(), literal },
                depth,
                { required: false },
              )
            } catch {
              // 单个非法字面量不影响其他路由。
            }
          }
        }
      } catch {
        // sourcemap 不是合法 JSON 时只记录在 bundleStats。
      }
    }
    bundleStats.templates = routeTemplates.size
  }

  const processDocumentLinks = async (doc, fromRoute, depth) => {
    if (doc.linksProcessed) return
    doc.linksProcessed = true
    if (!looksLikeHtml(doc)) return
    const linkBase = extractBaseHref(doc.text, doc.finalUrl) ?? doc.finalUrl
    const links = extractHtmlLinks(doc.text, linkBase)
    doc.anchorCount = extractAnchors(doc.text).length
    for (const link of links) {
      ensureRoute(
        link.url,
        {
          kind: link.kind,
          from: fromRoute.path,
          pageUrl: doc.finalUrl,
          href: link.href,
          ...(link.rel ? { rel: link.rel } : {}),
        },
        depth,
        { required: false },
      )
    }
    const canonicalUrl = extractCanonicalUrl(doc.text, linkBase)
    if (
      canonicalUrl &&
      canonicalUrl.origin === targetOrigin &&
      !isBlockedTargetPath(canonicalUrl.pathname)
    ) {
      const canonical = routeKeyFromUrl(canonicalUrl)
      const documentRoute = routeFor(fromRoute.documentPath)
      if (documentRoute && canonical !== canonicalKey(documentRoute.path)) {
        ensureRoute(canonicalUrl, { kind: 'canonical', from: documentRoute.path }, 0, {
          required: false,
        })
        addAlias(documentRoute.path, canonical, 'canonical', {
          kind: 'canonical',
          from: documentRoute.path,
          href: canonicalUrl.toString(),
        })
      }
    }
    await collectBundles(doc, depth)
  }

  const inheritDocument = (route, doc, item) => {
    route.fetched = true
    route.httpStatus = doc.status
    route.finalUrl = doc.finalUrl
    route.contentHash = doc.contentHash
    if (item.depth === undefined || item.depth < route.depth) route.depth = item.depth
  }

  const applyResult = async (entry, result) => {
    const { docKey, requesters } = entry
    const first = requesters[0]
    const route = first.route

    if (result.redirectExternal) {
      addExternalExclusion(result.redirectExternal, 'external-origin', {
        kind: 'redirect',
        from: route.path,
      })
      incomplete.push({
        kind: 'external-redirect',
        path: route.path,
        url: route.documentUrl,
        target: result.redirectExternal,
      })
      docs.set(docKey, { error: true, status: result.status })
      return
    }
    if (result.redirectBlocked) {
      incomplete.push({
        kind: 'redirect-blocked',
        path: route.path,
        url: route.documentUrl,
        target: result.redirectBlocked,
      })
      docs.set(docKey, { error: true, status: result.status })
      return
    }
    if (!result.ok) {
      for (const requester of requesters) {
        requester.route.httpError = {
          status: result.status ?? null,
          message: result.error ?? `HTTP ${result.status}`,
        }
      }
      const optional = requesters.every((requester) => requester.route.required !== true)
      const status = result.status
      if (optional && (status === 400 || status === 404 || status === 410)) {
        for (const requester of requesters) {
          dropRoute(
            requester.route.path,
            'http-404',
            status,
            result.error ?? 'route candidate is not a page',
          )
        }
        docs.set(docKey, { error: true, status })
        return
      }
      incomplete.push({
        kind: 'fetch-error',
        path: route.path,
        url: route.documentUrl,
        status: result.status,
        message: result.error ?? `HTTP ${result.status}`,
      })
      docs.set(docKey, { error: true, status: result.status })
      return
    }

    const doc = {
      url: route.documentUrl,
      finalUrl: result.finalUrl || route.documentUrl,
      status: result.status,
      contentType: result.contentType,
      text: result.text,
      bytes: result.bytes,
      contentHash: result.contentHash,
      redirects: result.redirects,
      processed: false,
      bundlesCollected: false,
    }
    docs.set(docKey, doc)

    const finalKey = routeKeyFromUrl(new URL(doc.finalUrl))
    const finalParts = splitRouteKey(finalKey)
    if (isBlockedTargetPath(finalParts.pathname)) {
      incomplete.push({
        kind: 'redirect-blocked',
        path: route.path,
        url: route.documentUrl,
        target: finalParts.pathname,
      })
      return
    }
    if (finalKey !== docKey) {
      const finalUrl = new URL(finalKey, `${targetOrigin}/`)
      ensureRoute(finalUrl, { kind: 'redirect', from: route.path }, route.depth, {
        required: requesters.some((requester) => requester.route.required === true),
      })
      addAlias(docKey, finalKey, 'redirect', {
        kind: 'redirect',
        from: docKey,
        to: finalKey,
      })
      for (const other of [...routes.values()]) {
        if (other.routeKind !== 'hash' || other.documentPath !== docKey) continue
        const fragment = splitRouteKey(other.path).fragment
        if (!fragment) continue
        const targetKey = `${finalKey}${fragment}`
        ensureRoute(
          new URL(targetKey, `${targetOrigin}/`),
          { kind: 'redirect', from: other.path },
          other.depth,
          { required: other.required === true },
        )
        addAlias(other.path, targetKey, 'redirect', {
          kind: 'redirect',
          from: other.path,
          to: targetKey,
        })
      }
      docs.set(documentKeyForRouteKey(finalKey), doc)
    }

    for (const requester of requesters) {
      let current = routeFor(requester.route.path) ?? requester.route
      inheritDocument(current, doc, requester.item)
      const canonicalRoute = routes.get(canonicalKey(requester.route.path))
      if (canonicalRoute) {
        inheritDocument(canonicalRoute, doc, requester.item)
        current = canonicalRoute
      }
      await processDocumentLinks(doc, current, current.depth + 1)
    }
  }

  const drain = async () => {
    const inflight = new Map()
    let ready = []

    const fill = () => {
      while (queue.length > 0) {
        if (inflight.size + ready.length >= httpConcurrency) break
        const item = queue.shift()
        const key = canonicalKey(item.key)
        const route = routes.get(key) ?? routes.get(item.key)
        if (!route || route.excluded) continue
        const routeDepth = route.depth ?? item.depth
        if (routeDepth > maxDepth) {
          addUnchecked({ ...item, key }, 'depth-limit')
          continue
        }
        if (route.fetched) continue

        const docKey = route.documentPath
        const cached = docs.get(docKey) ?? docs.get(route.path)
        if (cached) {
          ready.push({ doc: cached, requesters: [{ route, item }] })
          continue
        }
        const pending = inflight.get(docKey)
        if (pending) {
          pending.requesters.push({ route, item })
          continue
        }
        if (pagesFetched >= maxPages) {
          addUnchecked({ ...item, key }, 'page-limit')
          continue
        }
        pagesFetched += 1
        if (onProgress) {
          onProgress({
            kind: 'http',
            url: route.documentUrl,
            fetched: pagesFetched,
            discovered: routes.size,
          })
        }
        const promise = requestResource(route.documentUrl, {
          fetchImpl,
          targetOrigin,
        })
        inflight.set(docKey, { promise, requesters: [{ route, item }], docKey })
      }
    }

    while (true) {
      fill()
      if (inflight.size > 0) {
        const entries = [...inflight.values()]
        inflight.clear()
        const results = await Promise.all(entries.map((entry) => entry.promise))
        for (let index = 0; index < entries.length; index += 1) {
          await applyResult(entries[index], results[index])
        }
        continue
      }
      if (ready.length > 0) {
        const batch = ready
        ready = []
        for (const cachedEntry of batch) {
          if (cachedEntry.doc.error) continue
          for (const requester of cachedEntry.requesters) {
            let current = routeFor(requester.route.path) ?? requester.route
            inheritDocument(current, cachedEntry.doc, requester.item)
            const canonicalRoute = routes.get(canonicalKey(requester.route.path))
            if (canonicalRoute) {
              inheritDocument(canonicalRoute, cachedEntry.doc, requester.item)
              current = canonicalRoute
            }
            await processDocumentLinks(cachedEntry.doc, current, current.depth + 1)
          }
        }
        continue
      }
      break
    }
  }

  await drain()

  // soft-404 / SPA catch-all：两次随机路径互相比对，再和入口比对。
  const probes = []
  try {
    for (let index = 0; index < 2; index += 1) {
      const probePath = `/__replica_probe_${randomBytes(8).toString('hex')}`
      const probe = await requestResource(new URL(probePath, `${targetOrigin}/`).toString(), {
        fetchImpl,
        targetOrigin,
      })
      probes.push({
        status: probe.status ?? null,
        html: Boolean(probe.ok && looksLikeHtml(probe)),
        contentHash: probe.contentHash ?? null,
        error: probe.error ?? null,
      })
    }
    const htmlProbes = probes.filter((probe) => probe.html)
    const entryDoc = docs.get('/')
    const identicalProbes =
      htmlProbes.length === 2 && htmlProbes[0].contentHash === htmlProbes[1].contentHash
    soft404 = {
      status:
        htmlProbes.length > 0
          ? 'html'
          : probes.every((probe) => probe.status === 404 || probe.status === 410)
            ? 'not-found'
            : 'other',
      httpStatus: probes[0]?.status ?? null,
      spaCatchAll: htmlProbes.some(
        (probe) => entryDoc && probe.contentHash === entryDoc.contentHash,
      ),
      identicalProbes,
      probes,
    }
  } catch (error) {
    soft404 = {
      status: 'error',
      httpStatus: null,
      spaCatchAll: false,
      identicalProbes: false,
      probes,
      error: error.message,
    }
  }

  // 浏览器轮：执行公开页面脚本，枚举渲染后的 DOM 链接与框架信号。
  if (browser === true) {
    const { collectBrowserDiscovery } = await import('./route-browser.js')
    const viewports = browserViewportList(profile, siteId)
    const browsed = new Set()
    let adaptiveSkipped = 0
    browserReport = {
      requested: true,
      status: 'not-run',
      error: null,
      pages: 0,
      externalRequests: 0,
      blockedRestricted: [],
      blockedRestrictedNavigations: [],
      blockedSchemes: [],
      blockedNavigations: [],
      blockedMethods: [],
      blockedTrackers: [],
      blockedPrivate: [],
      schemeChanges: [],
      challenges: [],
      errors: [],
      concurrency: browserConcurrency,
      settleMs: browserSettleMs,
      scroll: browserScroll,
      policy: browserPolicy,
      skippedStatic: 0,
      budget: maxBrowserPages ?? Math.max(maxPages * 10, 100),
      attempts: 0,
      requiredViewports: viewports.map((viewport) => viewport.name),
      viewports: Object.fromEntries(
        viewports.map((viewport) => [viewport.name, emptyBrowserViewport(viewport)]),
      ),
      incompleteViewports: [],
      limitHit: false,
      rounds: 0,
    }
    // 后续轮处理上一轮 DOM 才暴露的页面；路线×视口逐项完成，停在新链接耗尽或预算用完。
    for (let round = 0; round < MAX_BROWSER_ROUNDS; round += 1) {
      browserReport.rounds = round + 1
      const documents = []
      for (const route of [...routes.values()].sort((left, right) =>
        left.path.localeCompare(right.path),
      )) {
        if (route.excluded) continue
        // 只给 HTTP 真正失败的必需路由一次浏览器机会；页数上限截断的不算。
        if (!route.fetched && !route.httpError) continue
        const missingViewports = viewports.filter(
          (viewport) => !browsed.has(`${route.url}|${viewport.name}`),
        )
        if (missingViewports.length === 0) continue
        let needsBrowser = browserPolicy === 'all'
        if (!needsBrowser) {
          if (!route.fetched || route.routeKind === 'hash') {
            needsBrowser = true
          } else if (
            route.sources.some((source) => source.kind === 'entry' || source.kind === 'profile')
          ) {
            needsBrowser = true
          } else if (soft404.spaCatchAll) {
            needsBrowser = true
          } else {
            const doc = docs.get(route.documentPath)
            if (!doc || doc.error) needsBrowser = true
            else if (hasEmptyClientMount(doc.text)) needsBrowser = true
            else {
              const anchors = extractAnchors(doc.text)
              needsBrowser =
                anchors.length < adaptiveMinAnchors || anchors.some((href) => /^#!?\//.test(href))
            }
          }
        }
        if (!needsBrowser) {
          adaptiveSkipped += missingViewports.length
          route.browserEvidence = route.browserEvidence ?? {}
          for (const viewport of missingViewports) {
            browsed.add(`${route.url}|${viewport.name}`)
            route.browserEvidence[viewport.name] = {
              status: 'skipped',
              reason: 'adaptive-policy',
              requestUrl: route.url,
              finalUrl: null,
            }
          }
          continue
        }
        for (const viewport of missingViewports) browsed.add(`${route.url}|${viewport.name}`)
        documents.push({
          url: route.url,
          viewports: missingViewports.map((viewport) => viewport.name),
        })
      }
      if (documents.length === 0) break
      let collected
      try {
        collected = await collectBrowserDiscovery({
          targetOrigin,
          documents,
          viewports,
          maxPages: Math.max(0, browserReport.budget - browserReport.attempts),
          ...(browserTimeoutMs ? { timeoutMs: browserTimeoutMs } : {}),
          concurrency: browserConcurrency,
          settleMs: browserSettleMs,
          scroll: browserScroll,
          onProgress: onProgress ? (event) => onProgress({ kind: 'browser', ...event }) : null,
        })
      } catch (error) {
        browserReport.status = 'unavailable'
        browserReport.error = error.message
        browserReport.errors.push({ url: null, error: error.message })
        break
      }
      browserReport.status = 'ran'
      browserReport.attempts += collected.attempts
      for (const incoming of collected.viewports ?? []) {
        const current = browserReport.viewports[incoming.name]
        if (current) mergeBrowserViewport(current, incoming)
      }
      browserReport.pages += collected.results.filter(
        (result) => !result.error && !result.flags?.challenge,
      ).length
      browserReport.externalRequests += collected.summary.externalRequests
      for (const item of collected.summary.blockedRestricted) {
        if (!browserReport.blockedRestricted.includes(item))
          browserReport.blockedRestricted.push(item)
      }
      for (const item of collected.summary.blockedRestrictedNavigations ?? []) {
        if (!browserReport.blockedRestrictedNavigations.includes(item)) {
          browserReport.blockedRestrictedNavigations.push(item)
        }
      }
      for (const item of collected.summary.blockedSchemes) {
        if (!browserReport.blockedSchemes.includes(item)) browserReport.blockedSchemes.push(item)
      }
      for (const item of collected.summary.blockedNavigations ?? []) {
        if (!browserReport.blockedNavigations.includes(item)) {
          browserReport.blockedNavigations.push(item)
        }
      }
      browserReport.errors.push(...collected.summary.errors)
      for (const item of collected.summary.blockedTrackers ?? []) {
        if (!browserReport.blockedTrackers.includes(item)) browserReport.blockedTrackers.push(item)
      }
      for (const item of collected.summary.blockedPrivate ?? []) {
        if (!browserReport.blockedPrivate.includes(item)) browserReport.blockedPrivate.push(item)
      }
      for (const item of collected.summary.schemeChanges ?? []) {
        if (!browserReport.schemeChanges.includes(item)) browserReport.schemeChanges.push(item)
      }
      for (const item of collected.summary.blockedMethods ?? []) {
        const key = `${item.method}|${item.url}`
        if (!browserReport.blockedMethods.some((entry) => `${entry.method}|${entry.url}` === key)) {
          browserReport.blockedMethods.push(item)
        }
      }
      if (collected.results.some((result) => !result.error)) jsExecuted = true
      for (const result of collected.results) {
        const requestKey = routeKeyFromUrl(new URL(result.requestUrl))
        const route = routeFor(requestKey)
        const viewportName = result.viewport
        if (result.error) {
          if (route && viewportName) {
            route.browserEvidence = route.browserEvidence ?? {}
            route.browserEvidence[viewportName] = {
              status: 'error',
              requestUrl: result.requestUrl,
              finalUrl: null,
              error: result.error,
            }
          }
          continue
        }
        if (result.flags?.challenge) {
          if (!browserReport.challenges.includes(result.requestUrl)) {
            browserReport.challenges.push(result.requestUrl)
          }
          if (route && viewportName) {
            route.browserEvidence = route.browserEvidence ?? {}
            route.browserEvidence[viewportName] = {
              status: 'challenge',
              requestUrl: result.requestUrl,
              finalUrl: result.finalUrl,
            }
          }
          continue
        }
        if (route) {
          route.browserVerified = true
          route.browserFinalUrl = result.finalUrl
          if (viewportName) {
            route.browserEvidence = route.browserEvidence ?? {}
            route.browserEvidence[viewportName] = {
              status: 'ok',
              requestUrl: result.requestUrl,
              finalUrl: result.finalUrl,
              links: result.items.length,
              hashAnchors: result.flags?.hashAnchors ?? 0,
            }
          }
          if (!route.fetched) {
            route.fetched = true
            route.fetchedVia = 'browser'
            for (let index = incomplete.length - 1; index >= 0; index -= 1) {
              const item = incomplete[index]
              if (item.kind === 'fetch-error' && item.path === route.path) {
                incomplete.splice(index, 1)
              }
            }
          }
        }
        if (result.flags) {
          browserHashAnchors += result.flags.hashAnchors
          const doc = docs.get(route?.documentPath ?? requestKey)
          const grew = Boolean(
            doc &&
            typeof doc.anchorCount === 'number' &&
            result.flags.anchorCount > doc.anchorCount,
          )
          if (grew || result.flags.reactMountChildren > 0) clientRendered = true
          if (
            grew ||
            result.flags.reactMountChildren > 0 ||
            result.flags.hashAnchors > 0 ||
            result.flags.nextData ||
            result.flags.nuxt ||
            result.flags.vue
          ) {
            renderedEvidence = true
          }
        }
        for (const item of result.items) {
          const source = {
            kind: item.kind === 'page-link' ? 'browser-link' : `browser-${item.kind}`,
            from: route?.path ?? requestKey,
            pageUrl: result.finalUrl ?? result.requestUrl,
            href: item.href,
            viewport: viewportName,
            ...(item.rel ? { rel: item.rel } : {}),
          }
          const target = new URL(item.url)
          ensureRoute(target, source, (route?.depth ?? 0) + 1, {
            required: false,
          })
        }
      }
      await drain()
      if (collected.budgetExhausted) {
        browserReport.limitHit = true
        break
      }
    }
    browserReport.skippedStatic = adaptiveSkipped
    browserReport.incompleteViewports = viewports
      .map((viewport) => browserReport.viewports[viewport.name])
      .filter((viewport) => viewport && !viewport.completed)
      .map((viewport) => ({
        name: viewport.name,
        status: viewport.status,
        omitted: viewport.omitted,
        error: viewport.error,
      }))
  }

  // 合并重定向、canonical 和内容相同的尾斜杠 / query 变体。
  const collapseAliases = () => {
    const byHash = new Map()
    for (const route of routes.values()) {
      if (!route.fetched || route.excluded || !route.contentHash) continue
      const group = byHash.get(route.contentHash)
      if (group) group.push(route)
      else byHash.set(route.contentHash, [route])
    }
    const candidates = [...byHash.values()].filter((group) => group.length > 1)
    for (const group of candidates) {
      for (const route of group) {
        if (!routes.has(route.path)) continue
        for (const other of group) {
          if (other === route || !routes.has(other.path)) continue
          const left = splitRouteKey(route.path)
          const right = splitRouteKey(other.path)
          const sameName =
            samePageFamily(route.path, other.path) ||
            (left.fragment === right.fragment &&
              left.pathname === right.pathname &&
              (route.query === '' || other.query === ''))
          if (!sameName) continue
          const prefer =
            route.sources.some((source) => source.kind === 'profile') ||
            other.sources.some((source) => source.kind === 'profile')
          const canonical = prefer
            ? route.sources.some((source) => source.kind === 'profile')
              ? route
              : other
            : route.path.length <= other.path.length
              ? route
              : other
          const alias = canonical === route ? other : route
          addAlias(alias.path, canonical.path, 'same-content', {
            kind: 'same-content',
            from: alias.path,
            to: canonical.path,
          })
        }
      }
    }
  }
  collapseAliases()

  const finalizeAliases = () => {
    for (const [aliasKey, rawCanonical] of [...aliasOf.entries()]) {
      const canonical = canonicalKey(rawCanonical)
      if (aliasKey === canonical) {
        aliasOf.delete(aliasKey)
        continue
      }
      const target = routes.get(canonical)
      const alias = routes.get(aliasKey)
      const evidence = aliasEvidence.get(aliasKey) ?? { reason: 'alias', sources: [] }
      if (!target) {
        if (alias) {
          routes.delete(aliasKey)
          const moved = {
            ...alias,
            path: canonical,
            url: new URL(canonical, `${targetOrigin}/`).toString(),
            aliases: [...(alias.aliases ?? []), { path: aliasKey, ...evidence }],
          }
          routes.set(canonical, moved)
        }
        continue
      }
      if (alias) {
        for (const source of alias.sources) addSource(target, source)
        target.depth = Math.min(target.depth, alias.depth)
        target.fetched = target.fetched || alias.fetched
        target.httpStatus ??= alias.httpStatus
        target.finalUrl ??= alias.finalUrl
        target.contentHash ??= alias.contentHash
        for (const item of alias.variants) {
          if (!target.variants.some((existing) => existing.url === item.url))
            target.variants.push(item)
        }
        for (const query of alias.merged.query) {
          if (!target.merged.query.includes(query)) target.merged.query.push(query)
        }
        for (const fragment of alias.merged.fragment) {
          if (!target.merged.fragment.includes(fragment)) target.merged.fragment.push(fragment)
        }
        routes.delete(aliasKey)
      }
      target.aliases.push({ path: aliasKey, ...evidence })
    }
  }
  finalizeAliases()

  const hashRouteCount = [...routes.values()].filter(
    (route) => route.routeKind === 'hash' && !route.excluded,
  ).length
  const hashRoutingSuspected = hashRouteCount > 0 || browserHashAnchors > 0
  const clientShellSuspected = [...docs.values()].some(
    (doc) =>
      doc &&
      !doc.error &&
      typeof doc.text === 'string' &&
      looksLikeHtml(doc) &&
      hasEmptyClientMount(doc.text),
  )
  const confidenceReasons = []
  const addConfidenceReason = (code, detail) => {
    if (!confidenceReasons.some((item) => item.code === code)) {
      confidenceReasons.push({ code, detail })
    }
  }
  if (hashRoutingSuspected && !renderedEvidence) {
    addConfidenceReason(
      'hash-router-without-js',
      'hash routes were found but no browser render evidence proved client-side links were enumerated',
    )
  }
  if (soft404.spaCatchAll && !renderedEvidence) {
    addConfidenceReason(
      'spa-catch-all-without-js',
      'unknown paths return the entry HTML and no browser render evidence proved the app shell rendered',
    )
  }
  if (soft404.identicalProbes && !renderedEvidence) {
    addConfidenceReason(
      'soft-404-identical-probes',
      'two random paths returned identical HTML; HTTP 200 cannot prove a page exists without browser render evidence',
    )
  }
  if (browser === true && !jsExecuted) {
    addConfidenceReason(
      'browser-unavailable',
      browserReport.error ?? 'the browser pass did not complete',
    )
  }
  if (clientShellSuspected && !renderedEvidence) {
    addConfidenceReason(
      'client-rendered-without-js',
      'the HTML contains an empty app mount and the browser pass produced no render evidence',
    )
  }
  const browserOnlyRoutes = [...routes.values()].filter(
    (route) => route.fetchedVia === 'browser' && route.httpError && !route.excluded,
  ).length
  if (browserOnlyRoutes > 0) {
    addConfidenceReason(
      'http-fetch-blocked',
      `${browserOnlyRoutes} route(s) could only be fetched by the browser; HTTP HTML evidence is missing`,
    )
  }
  if (browserReport.limitHit) {
    addConfidenceReason(
      'browser-page-limit',
      `browser pass stopped at its ${browserReport.budget} page budget; raise --max-browser-pages to continue`,
    )
  }
  if (browserReport.challenges.length > 0) {
    addConfidenceReason(
      'bot-challenge',
      `${browserReport.challenges.length} page(s) returned a bot challenge instead of content`,
    )
  }
  if (browserReport.status === 'ran' && browserReport.errors.length > 0) {
    addConfidenceReason(
      'browser-page-errors',
      `${browserReport.errors.length} page(s) failed during the browser pass; their links may be missing`,
    )
  }
  if (browserReport.blockedRestrictedNavigations.length > 0) {
    addConfidenceReason(
      'restricted-navigation-blocked',
      `navigation to ${browserReport.blockedRestrictedNavigations.join(', ')} was blocked by policy`,
    )
  }
  if (queryLimitHit) {
    addConfidenceReason(
      'query-variant-limit',
      `more than ${maxQueryVariants} significant query variants were found on one pathname`,
    )
  }
  if (bundleStats.limitHit) {
    addConfidenceReason('bundle-limit', 'script or byte limits stopped route-table extraction')
  }
  if (routeTemplates.size > 0 && bundleStats.routeLiterals === 0 && !jsExecuted) {
    addConfidenceReason(
      'route-template-unexpanded',
      'only dynamic route templates were found; no literal client route could be expanded',
    )
  }
  const requiredViewportNames =
    browser === true && Array.isArray(browserReport.requiredViewports)
      ? browserReport.requiredViewports
      : []
  const missingViewportEvidence = []
  if (browser === true) {
    for (const route of [...routes.values()].sort((left, right) =>
      left.path.localeCompare(right.path),
    )) {
      if (!route.required || route.excluded) continue
      for (const name of requiredViewportNames) {
        const evidence = route.browserEvidence?.[name]
        if (evidence?.status === 'ok') continue
        missingViewportEvidence.push({
          route: route.path,
          viewport: name,
          status: evidence?.status ?? 'missing',
        })
      }
    }
  }
  const viewportReports = requiredViewportNames
    .map((name) => browserReport.viewports?.[name])
    .filter(Boolean)
  const incompleteViewportReports = viewportReports
    .filter((viewport) => !viewport.completed)
    .map((viewport) => ({
      name: viewport.name,
      status: viewport.status,
      omitted: viewport.omitted,
      error: viewport.error ?? null,
    }))
  if (incompleteViewportReports.length > 0) {
    addConfidenceReason(
      'browser-viewport-incomplete',
      `required viewports did not finish: ${incompleteViewportReports
        .map((viewport) => `${viewport.name}=${viewport.status}`)
        .join(', ')}`,
    )
  }
  if (missingViewportEvidence.length > 0) {
    addConfidenceReason(
      'browser-route-viewport-incomplete',
      `${missingViewportEvidence.length} required route@viewport pair(s) lack browser evidence: ${missingViewportEvidence
        .slice(0, 8)
        .map((item) => `${item.route}@${item.viewport} (${item.status})`)
        .join(', ')}`,
    )
  }

  const confidence = {
    status: confidenceReasons.length === 0 ? 'verified' : 'limited',
    reasons: confidenceReasons,
    jsExecuted,
    renderVerified: renderedEvidence,
    browserPolicy,
    skippedStaticPages: browserReport.skippedStatic ?? 0,
    viewports: {
      required: requiredViewportNames,
      completed: viewportReports
        .filter((viewport) => viewport.completed)
        .map((viewport) => viewport.name),
      incomplete: incompleteViewportReports,
      missingEvidence: missingViewportEvidence,
    },
    hashRoutingSuspected,
    clientRendered,
    clientRenderedSuspected: clientShellSuspected,
    spaCatchAll: soft404.spaCatchAll,
    browser: browserReport.status,
    sitemap: sitemap.status,
    bundleRoutes: bundleStats.routeLiterals,
    routeTemplates: routeTemplates.size,
  }

  const sameOriginExcluded = [...routes.values()]
    .filter((route) => route.excluded)
    .map((route) => ({
      url: route.url,
      path: route.path,
      external: false,
      reason: route.excluded.reason,
      detail: route.excluded.detail,
      sources: route.sources,
    }))
  const excluded = [...externalExcluded.values(), ...sameOriginExcluded].sort((left, right) => {
    const leftKey = left.path ?? left.url
    const rightKey = right.path ?? right.url
    return leftKey.localeCompare(rightKey)
  })

  const serializedRoutes = [...routes.values()]
    .sort((left, right) => left.path.localeCompare(right.path))
    .map((route) => ({
      path: route.path,
      url: route.url,
      routeKind: route.routeKind,
      documentPath: route.documentPath,
      depth: route.depth,
      sources: route.sources,
      aliases: route.aliases,
      variants: route.variants,
      merged: route.merged,
      required: route.required === true,
      fetched: route.fetched === true,
      ...(route.fetchedVia ? { fetchedVia: route.fetchedVia } : {}),
      ...(route.browserVerified ? { browserVerified: true } : {}),
      ...(route.browserEvidence && Object.keys(route.browserEvidence).length > 0
        ? {
            browserViewports: Object.keys(route.browserEvidence).sort(),
            browserEvidence: route.browserEvidence,
          }
        : {}),
      ...(route.excluded ? { excluded: route.excluded } : {}),
      ...(route.finalUrl ? { finalUrl: route.finalUrl } : {}),
      ...(route.httpStatus ? { httpStatus: route.httpStatus } : {}),
      ...(route.httpError ? { httpError: route.httpError } : {}),
      ...(route.contentHash ? { contentHash: route.contentHash } : {}),
    }))

  const sourceCounts = {}
  const countSources = (sources) => {
    for (const source of sources ?? []) {
      const kind = source?.kind ?? 'unknown'
      sourceCounts[kind] = (sourceCounts[kind] ?? 0) + 1
    }
  }
  for (const route of serializedRoutes) {
    countSources(route.sources)
    for (const alias of route.aliases ?? []) countSources(alias.sources)
  }
  for (const entry of excluded) countSources(entry.sources)

  const complete = incomplete.length === 0 && unchecked.length === 0
  const notes = []
  if (sitemap.status === 'missing') {
    notes.push(
      'No sitemap was available; discovery covered the entry, profile paths, robots.txt, script route tables, and page links only.',
    )
  }
  if (sitemap.status === 'unsupported') {
    notes.push(
      'Sitemap files were present but could not be read as a plain XML urlset or sitemapindex.',
    )
  }
  if (confidence.status === 'limited') {
    notes.push(
      `Discovery confidence is limited: ${confidence.reasons.map((item) => item.code).join(', ')}.`,
    )
  }
  if (!complete)
    notes.push('The inventory is incomplete; see incomplete and unchecked before using it.')

  const declaredExclusions = exclusionCheck.entries.map((entry) => ({
    path: entry.path,
    reason: entry.reason,
    discovered: routes.has(entry.path) || aliasOf.has(entry.path),
    applied: Boolean(
      routes.get(entry.path)?.excluded?.reason === 'manual-exclusion' || aliasOf.has(entry.path),
    ),
  }))
  const scopeParts = ['entry', 'profile paths', 'robots.txt']
  if (sitemap.status === 'read') scopeParts.push('sitemap urlset and sitemapindex')
  scopeParts.push('page links, link/iframe/form/meta refresh, and same-origin script route tables')
  if (browser === true) scopeParts.push('a browser pass over rendered DOM links')
  if (hashRouteCount > 0) scopeParts.push('hash routes as separate identities')
  const scope =
    sitemap.status === 'read'
      ? `${scopeParts.join(', ')}`
      : `${scopeParts.join(', ')}; the sitemap was not read as a plain urlset`

  return {
    version: ROUTE_INVENTORY_VERSION,
    siteId,
    target: targetOrigin,
    origin: targetOrigin,
    generatedAt: now(),
    complete,
    scope,
    limits: {
      maxPages,
      maxDepth,
      maxQueryVariants,
      pagesFetched,
      pagesDiscovered: serializedRoutes.length,
    },
    sitemap,
    robots,
    sourceCounts,
    routes: serializedRoutes,
    discovered: serializedRoutes.map((route) => route.path),
    aliases: serializedRoutes.flatMap((route) =>
      (route.aliases ?? []).map((alias) => ({
        path: alias.path,
        of: route.path,
        reason: alias.reason,
      })),
    ),
    excluded,
    declaredExclusions,
    incomplete,
    unchecked,
    dropped,
    confidence,
    browser: browserReport,
    soft404,
    bundles: {
      ...bundleStats,
      routeTemplates: [...routeTemplates.values()],
    },
    notes,
  }
}

function formatInventoryReasons(inventory) {
  const reasons = []
  for (const item of inventory?.incomplete ?? []) reasons.push(describeIncomplete(item))
  for (const item of inventory?.unchecked ?? []) {
    reasons.push(`${item?.reason ?? 'unchecked'} ${item?.path ?? item?.url ?? ''}`.trim())
  }
  return reasons.slice(0, 5)
}

/**
 * 用当前 profile 复算 routes.json 的覆盖。
 * 人工排除也在这里按当前 profile 重新判定，不信任旧清单里的手工结论。
 */
export function evaluateRouteCoverage({ profile, inventory, inventoryFile = null } = {}) {
  const errors = []
  const required = profile?.routeInventory === 'required'
  const exclusionCheck = validateRouteExclusions(profile ?? {})
  errors.push(...exclusionCheck.errors)

  const coverage = {
    status: 'not-required',
    required,
    applies: false,
    inventory: inventoryFile,
    target: null,
    complete: null,
    confidence: null,
    staleInventory: false,
    discovered: [],
    aliases: [],
    accepted: [],
    uncovered: [],
    missing: [],
    unverified: [],
    profileUnverified: [],
    notFetched: [],
    excludedNotFetched: [],
    excluded: [],
    illegalExclusions: [...exclusionCheck.overlaps],
    exclusionErrors: [...exclusionCheck.errors],
    incomplete: [],
    unchecked: [],
    sitemap: null,
    targetMismatch: null,
  }

  if (!inventory) {
    coverage.applies = required
    if (required) {
      coverage.status = 'missing'
      errors.push(
        `Route inventory is required for site "${profile?.siteId ?? 'unknown'}" (profile.routeInventory is "required") but ${
          inventoryFile ?? 'fixtures/sites/<site-id>/routes.json'
        } is missing. Run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'}.`,
      )
    } else {
      coverage.status = exclusionCheck.errors.length > 0 ? 'invalid-exclusions' : 'not-required'
    }
    return { ok: errors.length === 0, errors, coverage }
  }

  coverage.applies = true
  if (!isObject(inventory)) {
    coverage.status = 'invalid'
    errors.push(`Route inventory ${inventoryFile ?? ''} must be a JSON object.`)
    return { ok: false, errors, coverage }
  }

  coverage.target =
    typeof inventory.target === 'string'
      ? inventory.target
      : typeof inventory.origin === 'string'
        ? inventory.origin
        : null
  coverage.complete = inventory.complete === true
  coverage.confidence = inventory.confidence ?? null
  coverage.incomplete = Array.isArray(inventory.incomplete) ? inventory.incomplete : []
  coverage.unchecked = Array.isArray(inventory.unchecked) ? inventory.unchecked : []
  coverage.sitemap = inventory.sitemap ?? null

  if (inventory.version !== ROUTE_INVENTORY_VERSION) {
    coverage.staleInventory = true
    errors.push(
      `Route inventory ${inventoryFile ?? ''} was written by route discovery version ${inventory.version ?? 'unknown'}, but this gate requires version ${ROUTE_INVENTORY_VERSION}. Re-run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} instead of trusting the old inventory.`,
    )
  }
  if (inventory.siteId && inventory.siteId !== profile?.siteId) {
    errors.push(
      `Route inventory ${inventoryFile ?? ''} belongs to "${inventory.siteId}", not "${profile?.siteId}".`,
    )
  }
  if (inventory.complete !== true) {
    const reasons = formatInventoryReasons(inventory)
    errors.push(
      `Route inventory ${inventoryFile ?? ''} is incomplete${
        reasons.length > 0 ? `: ${reasons.join('; ')}` : ''
      }. Run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} again after fixing the listed errors or limits.`,
    )
  } else if (coverage.incomplete.length > 0 || coverage.unchecked.length > 0) {
    errors.push(
      `Route inventory ${inventoryFile ?? ''} says complete: true but still lists incomplete or unchecked work. Re-run discover-routes instead of trusting the flag.`,
    )
  }
  if (!Array.isArray(inventory.routes)) {
    coverage.status = 'invalid'
    errors.push(`Route inventory ${inventoryFile ?? ''} needs a routes array.`)
  }

  if ((coverage.confidence?.skippedStaticPages ?? 0) > 0) {
    errors.push(
      `Route inventory ${inventoryFile ?? ''} skipped ${coverage.confidence.skippedStaticPages} server-rendered page(s) in the browser (adaptive policy). Re-run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} --browser-policy all before certifying coverage.`,
    )
  }
  if (coverage.confidence && coverage.confidence.status === 'limited') {
    const reasons = coverage.confidence.reasons ?? []
    const browserOnlyOverride =
      profile?.allowBrowserOnly === true &&
      reasons.length > 0 &&
      reasons.every((item) => item.code === 'http-fetch-blocked') &&
      (coverage.confidence.skippedStaticPages ?? 0) === 0 &&
      (coverage.confidence.viewports?.incomplete?.length ?? 0) === 0
    coverage.confidence.overriddenByBrowserOnly = browserOnlyOverride
    if (!browserOnlyOverride) {
      const text = reasons
        .map((item) => `${item.code}${item.detail ? `: ${item.detail}` : ''}`)
        .join('; ')
      errors.push(
        `Route discovery is limited and cannot certify coverage: ${text}. Re-run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} with the browser pass available, fix the listed discovery limits, or set profile.allowBrowserOnly: true when every route is browser-verified and only HTTP HTML is blocked.`,
      )
    }
  }

  const viewportEvidence = coverage.confidence?.viewports
  if (inventory.browser?.status === 'ran' && !viewportEvidence) {
    errors.push(
      `Route inventory ${inventoryFile ?? ''} recorded a browser pass without per-viewport evidence. Re-run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} so every profile viewport is captured instead of trusting the old 1440-only result.`,
    )
  } else if (viewportEvidence) {
    if (Array.isArray(viewportEvidence.incomplete) && viewportEvidence.incomplete.length > 0) {
      errors.push(
        `Route inventory ${inventoryFile ?? ''} did not finish required viewport(s): ${viewportEvidence.incomplete
          .map((item) => `${item.name}=${item.status}`)
          .join(
            ', ',
          )}. Re-run discover-routes so each profile viewport completes before certifying coverage.`,
      )
    }
    if (
      Array.isArray(viewportEvidence.missingEvidence) &&
      viewportEvidence.missingEvidence.length > 0
    ) {
      const sample = viewportEvidence.missingEvidence
        .slice(0, 8)
        .map((item) => `${item.route}@${item.viewport}`)
        .join(', ')
      errors.push(
        `Route inventory ${inventoryFile ?? ''} lacks browser evidence for ${viewportEvidence.missingEvidence.length} required route@viewport pair(s): ${sample}. Re-run discover-routes with the complete browser pass.`,
      )
    }
  }

  const profileTarget = profile?.targetBaseUrl
  if (profileTarget && coverage.target && profileTarget !== coverage.target) {
    coverage.targetMismatch = { profile: profileTarget, inventory: coverage.target }
    errors.push(
      `Route inventory target ${coverage.target} differs from profile.targetBaseUrl ${profileTarget}. Align the profile or re-run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} --target ${profileTarget}.`,
    )
  }

  const acceptedByPath = new Map()
  for (const route of profile?.routes ?? []) {
    if (typeof route?.path !== 'string') continue
    acceptedByPath.set(normalizeRouteKey(route.path), route)
  }

  const discovered = new Map()
  const aliasPaths = new Set()
  for (const item of inventory.routes ?? []) {
    if (!isObject(item) || typeof item.path !== 'string') {
      errors.push(`Route inventory ${inventoryFile ?? ''} has a route without a string path.`)
      continue
    }
    let path
    try {
      path = normalizeRouteKey(item.path)
    } catch {
      errors.push(`Route inventory ${inventoryFile ?? ''} has invalid path "${item.path}".`)
      continue
    }
    if (discovered.has(path)) continue
    discovered.set(path, item)
    for (const alias of item.aliases ?? []) {
      if (!isObject(alias) || typeof alias.path !== 'string') continue
      let aliasPath
      try {
        aliasPath = normalizeRouteKey(alias.path)
      } catch {
        continue
      }
      if (aliasPath === path || discovered.has(aliasPath)) continue
      aliasPaths.add(aliasPath)
      discovered.set(aliasPath, { ...item, aliasOf: path })
    }
  }
  coverage.aliases = [...aliasPaths].sort()

  for (const [path, item] of discovered) {
    const isAlias = aliasPaths.has(path)
    const canonicalPath = item.aliasOf ?? path
    if (acceptedByPath.has(path)) {
      const wasExcluded = Boolean(item.excluded)
      const wasFetched = item.fetched === true || (item.fetched === undefined && !wasExcluded)
      if (!wasFetched) {
        coverage.notFetched.push(path)
        if (wasExcluded) coverage.excludedNotFetched.push(path)
        errors.push(
          wasExcluded
            ? `Profile now accepts "${path}", but the route inventory recorded it as excluded and never fetched it. Re-run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} before accepting that route.`
            : `Profile accepts "${path}", but the route inventory records it as not fetched. Re-run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} before accepting that route.`,
        )
        continue
      }
      coverage.accepted.push(path)
      continue
    }
    if (isAlias) continue

    // profile 写的是 alias（例如带尾斜杠），其规范键也算已验收。
    const acceptedAlias = (item.aliases ?? []).find((alias) => {
      if (!isObject(alias) || typeof alias.path !== 'string') return false
      try {
        return acceptedByPath.has(normalizeRouteKey(alias.path))
      } catch {
        return false
      }
    })
    if (acceptedAlias) {
      coverage.accepted.push(path)
      continue
    }

    const manualReason = exclusionCheck.byPath.get(path) ?? exclusionCheck.byPath.get(canonicalPath)
    if (manualReason) {
      coverage.excluded.push({
        path,
        reason: 'manual-exclusion',
        detail: manualReason,
        source: 'profile',
      })
      continue
    }
    if (isBlockedTargetPath(path)) {
      coverage.excluded.push({
        path,
        reason: 'restricted-path',
        source: 'inventory',
      })
      continue
    }
    if (item.excluded && item.excluded.reason === 'robots-disallow') {
      coverage.excluded.push({
        path,
        reason: 'robots-disallow',
        detail: item.excluded.detail ?? null,
        source: 'inventory',
      })
      continue
    }
    // 只信任 robots 和受限路径这类可复算的排除；旧的手工排除必须由当前 profile 重新声明。
    coverage.uncovered.push(path)
    coverage.missing.push({ path, sources: item.sources ?? [] })
  }

  for (const entry of exclusionCheck.entries) {
    if (discovered.has(entry.path)) continue
    coverage.excluded.push({
      path: entry.path,
      reason: 'manual-exclusion',
      detail: entry.reason,
      source: 'profile',
      discovered: false,
    })
  }

  for (const [path, route] of acceptedByPath) {
    if (discovered.has(path)) continue
    coverage.unverified.push({ name: route.name, path })
    errors.push(
      `Profile route "${path}" is not in the route inventory. Run node scripts/discover-routes.mjs --site ${profile?.siteId ?? '<site-id>'} after checking that the path is public, or remove it from the acceptance profile.`,
    )
  }
  coverage.profileUnverified = coverage.unverified.map((item) => item.path)

  for (const item of inventory.excluded ?? []) {
    if (!isObject(item)) continue
    let path = null
    if (typeof item.path === 'string') {
      try {
        path = normalizeRouteKey(item.path)
      } catch {
        path = item.path
      }
    }
    const key = `${path ?? item.url ?? ''}|${item.reason ?? ''}`
    if (
      coverage.excluded.some(
        (existing) => `${existing.path ?? existing.url ?? ''}|${existing.reason ?? ''}` === key,
      )
    ) {
      continue
    }
    coverage.excluded.push({
      path,
      url: item.url ?? null,
      reason: item.reason ?? 'excluded',
      detail: item.detail ?? item.message ?? null,
      source: 'inventory',
    })
  }

  for (const path of coverage.uncovered) {
    errors.push(
      `Route inventory discovered public path "${path}" but the acceptance profile neither lists nor excludes it. Add it to routes in tests/parity/profiles/${profile?.siteId}.json or declare routeExclusions.`,
    )
  }

  coverage.discovered = [...discovered.keys()].sort()
  coverage.accepted = [...new Set(coverage.accepted)].sort()
  coverage.uncovered.sort()
  coverage.excluded.sort((left, right) =>
    String(left.path ?? left.url ?? '').localeCompare(String(right.path ?? right.url ?? '')),
  )
  coverage.status = errors.length === 0 ? 'ok' : 'failed'
  return { ok: errors.length === 0, errors, coverage }
}
