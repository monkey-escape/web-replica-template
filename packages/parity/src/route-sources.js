// 从公开 HTML 与同源脚本里提取候选路由。只做字符串与 DOM 文本解析。

import { decodeEntities } from './sitemaps.js'

function attr(attrs, name) {
  // 属性名前必须是空白或开头，避免把 data-href 当成 href。
  const pattern = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`,
    'i',
  )
  const match = pattern.exec(attrs)
  if (!match) return null
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? '').trim()
}

function resolveHref(href, baseUrl) {
  if (!href) return null
  try {
    return new URL(href, baseUrl)
  } catch {
    return null
  }
}

export function extractAnchors(html) {
  const anchors = []
  const seen = new Set()
  const pattern = /<(?:a|area)\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi
  for (const match of String(html ?? '').matchAll(pattern)) {
    const raw = decodeEntities(match[1] ?? match[2] ?? match[3] ?? '').trim()
    if (!raw || seen.has(raw)) continue
    seen.add(raw)
    anchors.push(raw)
  }
  return anchors
}

const LINK_RELS = new Set(['canonical', 'alternate', 'next', 'prev', 'prefetch', 'prerender'])

/**
 * 返回所有可枚举的页面链接，带来源种类。
 * 表单只取 GET 的 action，不枚举字段，也不提交。
 */
export function extractHtmlLinks(html, baseUrl) {
  const links = []
  const seen = new Set()
  const add = (url, kind, extra = {}) => {
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return
    // 附件/资源不是页面：PDF、压缩包、Office 文档、图片、音视频不进入路由清单，
    // 也不进浏览器轮（对附件 goto 会触发下载并报错）。
    if (ASSET_EXTENSION.test(url.pathname)) return
    const key = `${kind}|${url.toString()}`
    if (seen.has(key)) return
    seen.add(key)
    links.push({ url, kind, ...extra })
  }

  const text = String(html ?? '')
  for (const match of text.matchAll(/<(a|area)\b([^>]*)>/gi)) {
    const href = attr(match[2], 'href') ?? attr(match[2], 'xlink:href')
    add(resolveHref(href, baseUrl), 'page-link', { href })
  }
  for (const match of text.matchAll(/<link\b([^>]*)>/gi)) {
    const rel = (attr(match[1], 'rel') ?? '').toLowerCase().split(/\s+/)
    if (!rel.some((item) => LINK_RELS.has(item))) continue
    // alternate 只取 HTML（hreflang 等）；RSS、oEmbed、JSON 不是页面。
    if (rel.includes('alternate')) {
      const type = (attr(match[1], 'type') ?? '').toLowerCase()
      if (type && !/^(?:text\/html|application\/xhtml\+xml)\b/.test(type)) continue
    }
    // prefetch / prerender 只取文档型，避免把图片或 JSON 预取当页面。
    const as = (attr(match[1], 'as') ?? '').toLowerCase()
    if ((rel.includes('prefetch') || rel.includes('prerender')) && as && as !== 'document') {
      continue
    }
    const href = attr(match[1], 'href')
    add(resolveHref(href, baseUrl), 'link-rel', { href, rel: rel.join(' ') })
  }
  for (const match of text.matchAll(/<iframe\b([^>]*)>/gi)) {
    const src = attr(match[1], 'src')
    add(resolveHref(src, baseUrl), 'iframe', { href: src })
  }
  for (const match of text.matchAll(/<form\b([^>]*)>/gi)) {
    const method = (attr(match[1], 'method') ?? 'get').toLowerCase()
    if (method !== 'get') continue
    const action = attr(match[1], 'action')
    if (!action || action === '#') continue
    add(resolveHref(action, baseUrl), 'form-action', { href: action })
  }
  for (const match of text.matchAll(/<meta\b([^>]*)>/gi)) {
    const equiv = (attr(match[1], 'http-equiv') ?? '').toLowerCase()
    if (equiv !== 'refresh') continue
    const content = attr(match[1], 'content') ?? ''
    const url = /url\s*=\s*(.+)$/i
      .exec(content)?.[1]
      ?.trim()
      .replace(/^['"]|['"]$/g, '')
    add(resolveHref(url, baseUrl), 'meta-refresh', { href: url })
  }
  return links
}

/** HTML <base href> 改变相对地址解析，必须在提取链接前应用。 */
export function extractBaseHref(html, pageUrl) {
  for (const match of String(html ?? '').matchAll(/<base\b([^>]*)>/gi)) {
    const href = attr(match[1], 'href')
    const resolved = resolveHref(href, pageUrl)
    if (resolved) return resolved
  }
  return null
}

/** 页面声明的 canonical 地址；用于把 /a 与 /a/ 合并到规范键。 */
export function extractCanonicalUrl(html, baseUrl) {
  for (const match of String(html ?? '').matchAll(/<link\b([^>]*)>/gi)) {
    const rel = (attr(match[1], 'rel') ?? '').toLowerCase().split(/\s+/)
    if (!rel.includes('canonical')) continue
    return resolveHref(attr(match[1], 'href'), baseUrl)
  }
  return null
}

/** 入口脚本、模块预加载和样式表之外的 JS。用于路由表与 sourcemap 发现。 */
export function extractScriptUrls(html, baseUrl) {
  const urls = []
  const seen = new Set()
  const add = (value) => {
    const url = resolveHref(value, baseUrl)
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return
    const key = url.toString()
    if (seen.has(key)) return
    seen.add(key)
    urls.push(url)
  }
  const text = String(html ?? '')
  for (const match of text.matchAll(/<script\b([^>]*)>/gi)) {
    add(attr(match[1], 'src'))
  }
  for (const match of text.matchAll(/<link\b([^>]*)>/gi)) {
    const rel = (attr(match[1], 'rel') ?? '').toLowerCase().split(/\s+/)
    if (!rel.includes('modulepreload') && !rel.includes('preload')) continue
    const as = (attr(match[1], 'as') ?? '').toLowerCase()
    if (as && as !== 'script') continue
    add(attr(match[1], 'href'))
  }
  return urls
}

/** Next.js buildId，用于拼 _buildManifest.js 地址。 */
export function nextBuildId(html) {
  const text = String(html ?? '')
  return (
    /"buildId"\s*:\s*"([^"]+)"/.exec(text)?.[1] ??
    /__NEXT_DATA__[^>]*>\s*\{[^}]*"buildId"\s*:\s*"([^"]+)"/.exec(text)?.[1] ??
    null
  )
}

export const ASSET_EXTENSION =
  /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|pdf|zip|gz|rar|7z|docx?|xlsx?|pptx?|json|xml|txt)$/i
const INTERNAL_PAGES = new Set(['/_app', '/_document', '/_error'])

function isRouteLiteral(value) {
  if (typeof value !== 'string') return false
  if (!value.startsWith('/') || value.startsWith('//')) return false
  if (value.length > 200) return false
  if (ASSET_EXTENSION.test(value)) return false
  if (/[\\\s<>]/.test(value)) return false
  return true
}

function isRouteTemplate(value) {
  if (typeof value !== 'string') return false
  if (!isRouteLiteral(value)) return false
  return /[:*]|\[[^\]]+\]/.test(value)
}

/**
 * 从同源 JS 提取字面量路由、动态路由模板和 Next 构建清单键。
 * 输入是脚本文本；调用方负责大小上限和同源过滤。
 */
export function extractBundleRoutes(text, { manifest = false } = {}) {
  const literals = new Set()
  const templates = new Set()
  const source = String(text ?? '')

  const consider = (value) => {
    if (!isRouteLiteral(value)) return
    if (INTERNAL_PAGES.has(value)) return
    if (isRouteTemplate(value)) templates.add(value)
    else literals.add(value)
  }

  for (const match of source.matchAll(/\bpath\s*:\s*["'`]([^"'`]+)["'`]/g)) consider(match[1])
  for (const match of source.matchAll(/\bto\s*:\s*["'`]([^"'`]+)["'`]/g)) consider(match[1])
  for (const match of source.matchAll(/\bhref\s*:\s*["'`]([^"'`]+)["'`]/g)) consider(match[1])
  for (const match of source.matchAll(
    /\b(?:navigate|redirect|push|replace)\s*\(\s*["'`]([^"'`]+)["'`]/g,
  )) {
    consider(match[1])
  }
  for (const match of source.matchAll(/\blocation(?:\.href)?\s*=\s*["'`]([^"'`]+)["'`]/g)) {
    consider(match[1])
  }
  for (const match of source.matchAll(
    /\b(?:pushState|replaceState)\([^)]*?,\s*["'`]([^"'`]+)["'`]/g,
  )) {
    consider(match[1])
  }
  for (const match of source.matchAll(
    /\blocation(?:\.(?:pathname|hash))?\s*===?\s*["'`]([^"'`]+)["'`]/g,
  )) {
    consider(match[1])
  }
  for (const match of source.matchAll(/["'`](\/[^"'`]*)["'`]\s*===?\s*(?:window\.)?location/g)) {
    consider(match[1])
  }
  // 仅对 Next 构建清单使用对象键语法，避免把普通对象键当路由。
  if (manifest) {
    for (const match of source.matchAll(/["'](\/[^"']*)["']\s*:\s*\[/g)) consider(match[1])
  }

  return { literals: [...literals], templates: [...templates] }
}
