import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// packages/parity/src -> 仓库根
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

// 实现仓库会把 apps/web 换成目标站点，模板示例 fixture 不再可构建。
// 依赖示例站点的自检在这种情况下应跳过，避免把“示例被替换”误报成站点档案错误。
export function hasTemplateExampleApp(root = repoRoot) {
  return (
    existsSync(resolve(root, 'apps/web/partials/header.html')) &&
    existsSync(resolve(root, 'apps/web/about/index.html'))
  )
}

export function assertSiteId(siteId) {
  if (typeof siteId !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(siteId))
    throw new Error(
      `Invalid site id "${siteId}". Use lowercase letters, digits, and single hyphens.`,
    )
  return siteId
}

export function joinBasePath(basePath, path) {
  const base = String(basePath ?? '').replace(/\/+$/, '')
  const child = String(path || '/')
  if (!base || base === '/') return child.startsWith('/') ? child : `/${child}`
  return `${base}${child.startsWith('/') ? child : `/${child}`}`
}

export function applyTrailingSlash(path, policy = 'preserve') {
  if (policy === 'preserve') return String(path ?? '/')
  const value = String(path ?? '/')
  const hashIndex = value.indexOf('#')
  const fragment = hashIndex === -1 ? '' : value.slice(hashIndex)
  const withoutHash = hashIndex === -1 ? value : value.slice(0, hashIndex)
  const queryIndex = withoutHash.indexOf('?')
  const query = queryIndex === -1 ? '' : withoutHash.slice(queryIndex)
  let pathname = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex)
  if (pathname === '/' || pathname === '') pathname = '/'
  else if (policy === 'strip') pathname = pathname.replace(/\/+$/, '')
  else if (policy === 'add') pathname = `${pathname.replace(/\/+$/, '')}/`
  return `${pathname}${query}${fragment}`
}

export function routeUrl(baseUrl, path, basePath = '', trailingSlash = 'preserve') {
  // 不要用 url.pathname = path：'#/about' 会被编码成 %23，哈希路由丢失。
  // 用 URL 解析保留 path 自带的 query 和哈希路由 fragment。
  const url = new URL(
    applyTrailingSlash(joinBasePath(basePath, path), trailingSlash),
    new URL(baseUrl).toString(),
  )
  if (!String(path ?? '').includes('?')) url.search = ''
  if (!String(path ?? '').includes('#')) url.hash = ''
  return url.toString()
}
