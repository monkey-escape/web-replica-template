// 路由身份的单一来源：pathname、显著 query 与哈希路由 fragment。
// query 里的跟踪参数不参与身份；页内锚点也不是路由。

/** 哈希路由：fragment 以 #/、#!/ 开头。页内锚点（#team）不算。 */
const HASH_ROUTE = /^#!?\//

/** 常见跟踪参数，不改变页面身份。 */
const TRACKING_PARAMS = new Set([
  '_ga',
  '_gl',
  'campaign',
  'fbclid',
  'gclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'msclkid',
  'ref',
  'referrer',
  'si',
  'source',
  'spm',
  'yclid',
])

const TRACKING_PREFIXES = ['utm_', 'pk_', 'mtm_']

const UNRESERVED = /[A-Za-z0-9\-._~]/

export function isHashRouteFragment(fragment) {
  return HASH_ROUTE.test(fragment ?? '')
}

export function isTrackingParam(name) {
  const key = String(name ?? '').toLowerCase()
  if (TRACKING_PARAMS.has(key)) return true
  return TRACKING_PREFIXES.some((prefix) => key.startsWith(prefix))
}

/**
 * 解码 unreserved 的百分号转义，保留 %2F 等有语义的编码。
 * 大小写十六进制统一成大写，避免 /%7e 与 /~ 被当成两个路由。
 */
export function normalizePercentEncoding(pathname) {
  return String(pathname ?? '/').replace(/%([0-9a-f]{2})/gi, (match, hex) => {
    const char = String.fromCharCode(Number.parseInt(hex, 16))
    if (UNRESERVED.test(char)) return char
    return `%${hex.toUpperCase()}`
  })
}

/** 返回排序后的显著 query，不含 '?'；没有显著参数时返回空串。 */
export function normalizeSignificantQuery(search) {
  const params = new URLSearchParams(search ?? '')
  const kept = [...params].filter(([name]) => !isTrackingParam(name))
  if (kept.length === 0) return ''
  // 按名称再按值排序，保证 ?a=1&b=2 与 ?b=2&a=1 同一身份。
  kept.sort((left, right) => {
    const byName = left[0].localeCompare(right[0])
    return byName !== 0 ? byName : left[1].localeCompare(right[1])
  })
  const out = new URLSearchParams()
  for (const [name, value] of kept) out.append(name, value)
  return out.toString()
}

/**
 * 路由键 = 归一化 pathname + 显著 query + 哈希路由 fragment。
 * 旧接口 normalizeRoutePath 默认不带 query 语义，见 routes.js。
 */
export function routeKeyFromUrl(url) {
  const pathname = normalizePercentEncoding(url.pathname || '/')
  const query = normalizeSignificantQuery(url.search)
  const fragment = isHashRouteFragment(url.hash) ? url.hash : ''
  return `${pathname}${query ? `?${query}` : ''}${fragment}`
}

export function normalizeRouteKey(value, base = 'http://route-inventory.invalid') {
  const url = new URL(value == null || value === '' ? '/' : String(value), base)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Route key "${value}" must be an http(s) URL or same-origin path.`)
  }
  return routeKeyFromUrl(url)
}

/** 文档键：哈希路由共享同一份文档，抓取和内容比较按它去重。 */
export function documentKeyForRouteKey(key) {
  const index = key.indexOf('#')
  return index === -1 ? key : key.slice(0, index)
}

/** 拆分路由键，供报告和来源证据使用。 */
export function splitRouteKey(key) {
  const hashIndex = key.indexOf('#')
  const fragment = hashIndex === -1 ? '' : key.slice(hashIndex)
  const withoutHash = hashIndex === -1 ? key : key.slice(0, hashIndex)
  const queryIndex = withoutHash.indexOf('?')
  return {
    pathname: queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex),
    query: queryIndex === -1 ? '' : withoutHash.slice(queryIndex + 1),
    fragment,
    documentKey: withoutHash,
  }
}

/** 尾斜杠和跟踪参数不同、其余一致的键，可能是同一页。 */
export function samePageFamily(left, right) {
  const a = splitRouteKey(left)
  const b = splitRouteKey(right)
  if (a.fragment !== b.fragment) return false
  const strip = (value) => (value.length > 1 && value.endsWith('/') ? value.slice(0, -1) : value)
  return strip(a.pathname) === strip(b.pathname) && a.query === b.query
}

/**
 * 把站点前缀下的路由路径 re面成 profile 相对路径。
 * 例如 /aos/about -> /about；不在此前缀下的路由丢弃。
 */
export function rebasePathUnderBase(pathValue, basePath) {
  const base = String(basePath ?? '').replace(/\/+$/, '')
  if (!base || base === '/') return String(pathValue ?? '/')
  const value = String(pathValue ?? '/')
  const hashIndex = value.indexOf('#')
  const fragment = hashIndex === -1 ? '' : value.slice(hashIndex)
  const withoutHash = hashIndex === -1 ? value : value.slice(0, hashIndex)
  const queryIndex = withoutHash.indexOf('?')
  const query = queryIndex === -1 ? '' : withoutHash.slice(queryIndex)
  const pathname = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex)
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return null
  const relative = pathname === base ? '/' : pathname.slice(base.length)
  return `${relative || '/'}${query}${fragment}`
}

export function rebaseInventoryPaths(inventory, basePath) {
  if (!inventory || !basePath || basePath === '/') return inventory
  const routes = []
  const seen = new Set()
  for (const route of inventory.routes ?? []) {
    const path = rebasePathUnderBase(route.path, basePath)
    if (path == null || seen.has(path)) continue
    seen.add(path)
    routes.push({ ...route, path })
  }
  return { ...inventory, basePath, routes }
}
