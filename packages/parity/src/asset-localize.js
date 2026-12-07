import { parse } from 'parse5'

// 把采集到的目标站资源 URL 改写成 /media/<site-id>/<key>。
// 用 parse5 定位属性，只替换命中的属性值，不重新序列化整页，
// 因此文本节点、script 内容和空白都保持原样。

const SKIP_SCHEMES = /^(?:data|blob|mailto|javascript|tel|about|file):/i

// 资源语境的引用才参与 missing/unmapped/external 分类；页面链接和 iframe
// 只在恰好命中映射时改写，不制造噪音。
const ASSET_CONTEXT = new Set([
  'img:src',
  'img:srcset',
  'source:src',
  'source:srcset',
  'audio:src',
  'video:src',
  'video:srcset',
  'video:poster',
  'track:src',
  'embed:src',
  'input:src',
  'link:href',
])

const REWRITE_ONLY_CONTEXT = new Set([
  'a:href',
  'area:href',
  'iframe:src',
  'object:data',
  'script:src',
])

const URL_ATTRS = new Set(['src', 'href', 'srcset', 'poster', 'data'])

// og:image / twitter:image 是可下载资源；runtime closure 会把目标 host 的
// meta 图片引用记为热链，所以采集 shell 也要本地化它们。
const META_ASSET_PROPS = new Set(['og:image', 'twitter:image', 'twitter:image:src'])

function tagName(node) {
  return String(node?.tagName ?? '').toLowerCase()
}

/**
 * 从 assets/manifest.json 的 items 建 URL -> key 索引。
 * 有 url 字段的条目才参与；无 url 的（from/local）无法映射。
 */
export function buildAssetUrlIndex(items) {
  const exact = new Map()
  const noQuery = new Map()
  for (const item of Array.isArray(items) ? items : []) {
    if (typeof item?.url !== 'string' || typeof item?.key !== 'string') continue
    let parsed
    try {
      parsed = new URL(item.url)
    } catch {
      continue
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue
    parsed.hash = ''
    const full = parsed.toString()
    const stripped = `${parsed.origin}${parsed.pathname}`
    if (!exact.has(full)) exact.set(full, item.key)
    const bucket = noQuery.get(stripped) ?? { keys: new Set() }
    bucket.keys.add(item.key)
    noQuery.set(stripped, bucket)
  }
  return { exact, noQuery }
}

function resolveRef(raw, baseUrl) {
  const value = String(raw ?? '').trim()
  // %23 是编码后的 #：data URI 内嵌 SVG 的 fill='url(%23a)' 片段引用不是资源。
  if (
    !value ||
    value.startsWith('#') ||
    value.startsWith('%23') ||
    SKIP_SCHEMES.test(value)
  ) {
    return null
  }
  try {
    const resolved = new URL(value, baseUrl || undefined)
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null
    resolved.hash = ''
    return resolved
  } catch {
    return null
  }
}

export function matchAssetUrl(raw, baseUrl, index) {
  if (!index) return { status: 'skip' }
  const resolved = resolveRef(raw, baseUrl)
  if (!resolved) return { status: 'skip' }
  const full = resolved.toString()
  const exactKey = index.exact.get(full)
  if (exactKey) return { status: 'mapped', key: exactKey, url: full }
  const stripped = `${resolved.origin}${resolved.pathname}`
  const bucket = index.noQuery.get(stripped)
  if (bucket && bucket.keys.size === 1) {
    return { status: 'mapped', key: [...bucket.keys][0], url: full }
  }
  if (bucket) return { status: 'ambiguous', url: full }
  return { status: 'pending', url: full }
}

function classify(match, baseUrl) {
  if (match.status === 'mapped' || match.status === 'skip') return match
  // pending/ambiguous 只说明没唯一命中映射；再用 origin 区分目标资源与第三方资源。
  let origin = null
  try {
    origin = new URL(match.url).origin
  } catch {
    return { status: 'skip' }
  }
  let targetOrigin = null
  try {
    targetOrigin = baseUrl ? new URL(baseUrl).origin : null
  } catch {
    targetOrigin = null
  }
  if (targetOrigin && origin === targetOrigin) return { ...match, status: 'unmapped' }
  return { ...match, status: 'external' }
}

// CSS 与 srcset 的逐 token 改写；这些语境必然是资源引用，直接计数。
function replaceToken(value, baseUrl, index, mediaPrefix, fileExists, counts) {
  const match = classify(matchAssetUrl(value, baseUrl, index), baseUrl)
  if (match.status === 'mapped') {
    if (fileExists(match.key)) {
      counts.rewritten += 1
      return `${mediaPrefix}/${match.key}`
    }
    counts.missing += 1
    counts.details.missing.add(match.url)
    return value
  }
  if (match.status === 'unmapped') {
    counts.unmapped += 1
    counts.details.unmapped.add(match.url)
  } else if (match.status === 'external') {
    counts.external += 1
    counts.details.external.add(match.url)
  }
  return value
}

function rewriteSrcset(value, baseUrl, index, mediaPrefix, fileExists, counts) {
  // srcset 的 URL 不含逗号（data: 已被跳过），按逗号分段处理。
  return value
    .split(',')
    .map((part) => {
      const trimmed = part.trim()
      if (!trimmed) return part
      const urlToken = trimmed.split(/\s+/)[0]
      const rest = trimmed.slice(urlToken.length)
      const replaced = replaceToken(urlToken, baseUrl, index, mediaPrefix, fileExists, counts)
      const at = part.indexOf(trimmed)
      return `${part.slice(0, at)}${replaced}${rest}`
    })
    .join(',')
}

const CSS_URL_PATTERN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g
const CSS_IMPORT_PATTERN = /@import\s+(['"])([^'"]+)\1/g

function rewriteCss(text, baseUrl, index, mediaPrefix, fileExists, counts) {
  return text
    .replace(CSS_URL_PATTERN, (whole, quote, raw) => {
      const replaced = replaceToken(raw, baseUrl, index, mediaPrefix, fileExists, counts)
      return replaced === raw ? whole : `url(${quote}${replaced}${quote})`
    })
    .replace(CSS_IMPORT_PATTERN, (whole, quote, raw) => {
      const replaced = replaceToken(raw, baseUrl, index, mediaPrefix, fileExists, counts)
      return replaced === raw ? whole : `@import ${quote}${replaced}${quote}`
    })
}

/**
 * 解析属性 token（name="value" / name='value' / name=value）。
 * head 含到开头引号前的所有字符；valueSpan 只覆盖裸值。
 */
function parseAttrParts(text) {
  const eq = text.indexOf('=')
  if (eq === -1) return null
  const rest = text.slice(eq + 1)
  const match = rest.match(/^\s*("([^"]*)"|'([^']*)'|([^\s"'<>]*))/)
  if (!match) return null
  const quote = match[2] != null ? '"' : match[3] != null ? "'" : ''
  const raw = match[2] ?? match[3] ?? match[4] ?? ''
  const headLength = eq + 1 + match[0].length - raw.length - (quote ? 2 : 0)
  const valueStart = headLength + (quote ? 1 : 0)
  return {
    headLength,
    quote,
    raw,
    valueStart,
    valueEnd: valueStart + raw.length,
    attrValueEnd: valueStart + raw.length + (quote ? 1 : 0),
  }
}

function walk(node, visit) {
  visit(node)
  for (const child of node.childNodes ?? []) walk(child, visit)
}

function collectEdits(source, baseUrl, index, mediaPrefix, fileExists, counts) {
  const edits = []
  const document = parse(source, { sourceCodeLocationInfo: true })
  walk(document, (node) => {
    if (!node.tagName) return
    const tag = tagName(node)
    // meta 只有在声明 og:image / twitter:image 时才把 content 当资源引用。
    const isMetaImage =
      tag === 'meta' &&
      (node.attrs ?? []).some(
        (attr) =>
          (attr.name === 'property' || attr.name === 'name') &&
          META_ASSET_PROPS.has(String(attr.value).toLowerCase()),
      )
    const attrs = node.sourceCodeLocation?.attrs ?? {}
    for (const [name, loc] of Object.entries(attrs)) {
      const attr = String(name).toLowerCase()
      const isAssetAttr = URL_ATTRS.has(attr) || (isMetaImage && attr === 'content')
      if (!isAssetAttr && attr !== 'style') continue
      const text = source.slice(loc.startOffset, loc.endOffset)
      const parts = parseAttrParts(text)
      if (!parts) continue
      const base = loc.startOffset

      if (attr === 'style') {
        const replaced = rewriteCss(parts.raw, baseUrl, index, mediaPrefix, fileExists, counts)
        if (replaced !== parts.raw) {
          edits.push({
            start: base + parts.valueStart,
            end: base + parts.valueEnd,
            text: replaced,
          })
        }
        continue
      }

      const context = `${tag}:${attr}`
      const isAsset = isMetaImage ? true : ASSET_CONTEXT.has(context)
      const rewriteOnly = REWRITE_ONLY_CONTEXT.has(context)
      if (!isAsset && !rewriteOnly) continue

      if (attr === 'srcset') {
        const replaced = rewriteSrcset(parts.raw, baseUrl, index, mediaPrefix, fileExists, counts)
        if (replaced !== parts.raw) {
          // head 已含开头引号，这里补裸值加结尾引号。
          edits.push({
            start: base + parts.valueStart,
            end: base + parts.attrValueEnd,
            text: `${replaced}${parts.quote}`,
          })
        }
        continue
      }

      const match = classify(matchAssetUrl(parts.raw, baseUrl, index), baseUrl)
      if (match.status === 'mapped') {
        if (!fileExists(match.key)) {
          if (isAsset) {
            counts.missing += 1
            counts.details.missing.add(match.url)
          }
          continue
        }
        counts.rewritten += 1
        edits.push({
          start: base + parts.valueStart,
          end: base + parts.attrValueEnd,
          text: `${mediaPrefix}/${match.key}${parts.quote}`,
        })
        continue
      }
      if (!isAsset) continue
      if (match.status === 'unmapped') {
        counts.unmapped += 1
        counts.details.unmapped.add(match.url)
      } else if (match.status === 'external') {
        counts.external += 1
        counts.details.external.add(match.url)
      }
    }

    // <style> 块内的 url()/@import。
    if (tag === 'style') {
      for (const child of node.childNodes ?? []) {
        const location = child?.sourceCodeLocation
        const value = typeof child?.value === 'string' ? child.value : ''
        if (!location || !value) continue
        const replaced = rewriteCss(value, baseUrl, index, mediaPrefix, fileExists, counts)
        if (replaced !== value) {
          edits.push({ start: location.startOffset, end: location.endOffset, text: replaced })
        }
      }
    }
  })
  return edits
}

/**
 * 改写 HTML 里的目标站资源 URL。返回新 HTML 与分类计数。
 * fileExists(key) 用来确认本地资源已落盘；没有落盘的引用保持原样并计入 missing。
 */
export function localizeAssetUrls(
  html,
  { index, baseUrl, mediaPrefix = '/media', fileExists = () => true } = {},
) {
  const source = String(html ?? '')
  const counts = {
    rewritten: 0,
    missing: 0,
    unmapped: 0,
    external: 0,
    details: { missing: new Set(), unmapped: new Set(), external: new Set() },
  }
  if (!source) return { html: source, counts: summaryOf(counts) }
  // 没有 manifest 也要分类：首轮采集的目的就是把待收录资源暴露出来。
  const effectiveIndex = index ?? { exact: new Map(), noQuery: new Map() }
  const edits = collectEdits(source, baseUrl, effectiveIndex, mediaPrefix, fileExists, counts)
  let output = source
  for (const edit of [...edits].sort((left, right) => right.start - left.start)) {
    output = `${output.slice(0, edit.start)}${edit.text}${output.slice(edit.end)}`
  }
  return { html: output, counts: summaryOf(counts) }
}

function summaryOf(counts) {
  return {
    rewritten: counts.rewritten,
    missing: counts.missing,
    unmapped: counts.unmapped,
    external: counts.external,
    details: {
      missing: [...counts.details.missing].sort(),
      unmapped: [...counts.details.unmapped].sort(),
      external: [...counts.details.external].sort(),
    },
  }
}

/**
 * 改写 CSS 文本里的资源引用（url() 与 @import）。baseUrl 用该 CSS 的来源 URL，
 * 相对引用才能解析正确。data: URI 由 resolveRef 跳过。
 */
export function localizeCssUrls(
  css,
  { index, baseUrl, mediaPrefix = '/media', fileExists = () => true } = {},
) {
  const source = String(css ?? '')
  const counts = {
    rewritten: 0,
    missing: 0,
    unmapped: 0,
    external: 0,
    details: { missing: new Set(), unmapped: new Set(), external: new Set() },
  }
  if (!source) return { css: source, counts: summaryOf(counts) }
  // 没有 manifest 也要分类：下载的 CSS 内部引用同样要暴露给操作者。
  const effectiveIndex = index ?? { exact: new Map(), noQuery: new Map() }
  const output = rewriteCss(source, baseUrl, effectiveIndex, mediaPrefix, fileExists, counts)
  return { css: output, counts: summaryOf(counts) }
}
