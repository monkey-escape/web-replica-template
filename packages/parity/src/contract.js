// 目标与克隆的双跑 HTTP 合约：同路径、同查询，比较状态、最终路径和响应类型。
// 这是页面视觉之前的便宜门禁，不替代 Oracle。
import { applyTrailingSlash, joinBasePath } from './paths.js'

const DEFAULT_MAX_REDIRECTS = 5

function contentTypeFamily(value) {
  const type = String(value ?? '').toLowerCase()
  if (type.includes('html')) return 'html'
  if (type.includes('json')) return 'json'
  if (type.includes('xml')) return 'xml'
  if (type.includes('text/plain')) return 'text'
  return 'other'
}

async function follow(url, fetchImpl, maxRedirects = DEFAULT_MAX_REDIRECTS) {
  let current = url
  const chain = []
  for (let index = 0; index <= maxRedirects; index += 1) {
    let response
    try {
      response = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: 'text/html,application/json;q=0.9,*/*;q=0.5' },
      })
    } catch (error) {
      return { ok: false, status: null, finalUrl: current, chain, error: error.message }
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) {
        return {
          ok: false,
          status: response.status,
          finalUrl: current,
          chain,
          error: 'redirect without Location',
        }
      }
      let next
      try {
        next = new URL(location, current).toString()
      } catch (error) {
        return {
          ok: false,
          status: response.status,
          finalUrl: current,
          chain,
          error: error.message,
        }
      }
      chain.push({ status: response.status, from: current, to: next })
      current = next
      continue
    }
    let contentType = ''
    try {
      contentType = response.headers.get('content-type') ?? ''
    } catch {
      // response-like test doubles may not expose headers
    }
    let title = null
    const family = contentTypeFamily(contentType)
    if (family === 'html') {
      try {
        const text = await response.text()
        const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(text)
        title = match ? match[1].replace(/\s+/g, ' ').trim() : ''
      } catch {
        title = null
      }
    }
    return {
      ok: response.ok,
      status: response.status,
      finalUrl: current,
      contentType,
      family,
      title,
      chain,
    }
  }
  return { ok: false, status: null, finalUrl: current, chain, error: 'too many redirects' }
}

// 部署前缀不是路由身份：比较前剥掉各自的 base path。
// 目标 / 与克隆 /sr/（cloneBasePath=/sr）应当视为同一文档。
function stripBasePath(pathname, basePath) {
  const prefix = String(basePath ?? '').replace(/\/+$/, '')
  if (!prefix || prefix === '/') return pathname
  if (pathname === prefix) return '/'
  if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length)
  return pathname
}

function finalPath(url, basePath) {
  try {
    const parsed = new URL(url)
    return `${stripBasePath(parsed.pathname, basePath)}${parsed.search}`
  } catch {
    return url
  }
}

/**
 * 对每条 profile 路由同时请求目标与克隆，比较：
 * 状态码、最终 path+query、content-type 家族。返回逐路由差异。
 */
export async function checkContract({
  routes,
  targetOrigin,
  cloneOrigin,
  fetchImpl = globalThis.fetch,
  maxRedirects = DEFAULT_MAX_REDIRECTS,
  targetBasePath = '',
  cloneBasePath = '',
  targetTrailingSlash = 'preserve',
  cloneTrailingSlash = 'preserve',
  cloneTitle = null,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl must be a function.')
  if (!Array.isArray(routes)) throw new Error('routes must be an array.')
  const results = []
  for (const route of routes) {
    const path = String(route?.path ?? '/')
    const targetUrl = new URL(
      applyTrailingSlash(joinBasePath(targetBasePath, path), targetTrailingSlash),
      `${targetOrigin}/`,
    ).toString()
    const cloneUrl = new URL(
      applyTrailingSlash(joinBasePath(cloneBasePath, path), cloneTrailingSlash),
      `${cloneOrigin}/`,
    ).toString()
    const [target, clone] = await Promise.all([
      follow(targetUrl, fetchImpl, maxRedirects),
      follow(cloneUrl, fetchImpl, maxRedirects),
    ])
    const errors = []
    if (target.status !== clone.status) {
      errors.push(`status ${target.status} vs ${clone.status}`)
    }
    const targetPath = finalPath(target.finalUrl, targetBasePath)
    const clonePath = finalPath(clone.finalUrl, cloneBasePath)
    if (targetPath !== clonePath) {
      errors.push(`final path ${targetPath} vs ${clonePath}`)
    }
    if (target.family !== clone.family) {
      errors.push(`content-type ${target.family} vs ${clone.family}`)
    }
    if (target.family === 'html') {
      // SPA 克隆的 HTML 外壳标题是静态的，真实标题由路由在客户端设置。
      // profile.contract.titleMode = "runtime" 时由调用方注入浏览器标题读取。
      let cloneTitleValue = clone.title
      if (typeof cloneTitle === 'function') {
        const resolved = await cloneTitle(clone.finalUrl ?? cloneUrl).catch(() => null)
        if (resolved != null) cloneTitleValue = resolved
      }
      if (target.title !== cloneTitleValue) {
        errors.push(`title "${target.title ?? ''}" vs "${cloneTitleValue ?? ''}"`)
      }
    }
    if (target.error) errors.push(`target: ${target.error}`)
    if (clone.error) errors.push(`clone: ${clone.error}`)
    results.push({
      name: route?.name ?? path,
      path,
      pass: errors.length === 0,
      errors,
      target,
      clone,
    })
  }
  const failures = results.filter((result) => !result.pass)
  return { ok: failures.length === 0, results, failures }
}
