import { applyTrailingSlash } from './paths.js'

const BLOCKED_PATH =
  /^(?:\/api(?:\/|$)|\/requisition(?:\/|$)|\/(?:login|signin|sign-in|signup|sign-up|register|checkout|cart)(?:\/|$))/i

export function assertTargetOrigin(value, label = 'target URL') {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${label} must be an absolute http(s) URL.`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${label} must be http or https.`)
  }
  if (url.username || url.password) {
    throw new Error(`${label} must not include credentials.`)
  }
  return url.origin
}

export function targetRouteUrl(origin, path, basePath = '', trailingSlash = 'preserve') {
  const base = assertTargetOrigin(origin)
  const prefix = String(basePath ?? '').replace(/\/+$/, '')
  const child = String(path || '/')
  const joined =
    !prefix || prefix === '/' ? child : `${prefix}${child.startsWith('/') ? child : `/${child}`}`
  const url = new URL(applyTrailingSlash(joined, trailingSlash), `${base}/`)
  if (isBlockedTargetPath(url.pathname)) {
    throw new Error(`Refusing to open blocked target path: ${url.pathname}`)
  }
  return url.toString()
}

/** 反复解码，防止 /api%2F、%252F 绕过前缀拦截。 */
function decodeBlockedPath(value) {
  let current = String(value ?? '')
  for (let round = 0; round < 3; round += 1) {
    let next
    try {
      next = decodeURIComponent(current)
    } catch {
      break
    }
    if (next === current) break
    current = next
  }
  return current
}

export function isBlockedTargetPath(pathOrUrl) {
  let pathname = pathOrUrl
  try {
    pathname = new URL(pathOrUrl, 'https://example.invalid').pathname
  } catch {
    pathname = pathOrUrl
  }
  return BLOCKED_PATH.test(String(pathname)) || BLOCKED_PATH.test(decodeBlockedPath(pathname))
}
