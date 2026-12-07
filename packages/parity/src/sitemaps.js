// sitemap / robots.txt 解析。只做纯文本解析，网络与安全边界由 routes.js 负责。

export function decodeEntities(value) {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
      const name = entity.toLowerCase()
      if (name === 'amp') return '&'
      if (name === 'lt') return '<'
      if (name === 'gt') return '>'
      if (name === 'quot') return '"'
      if (name === 'apos') return "'"
      const codePoint = name.startsWith('#x')
        ? Number.parseInt(name.slice(2), 16)
        : Number.parseInt(name.slice(1), 10)
      if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return match
      try {
        return String.fromCodePoint(codePoint)
      } catch {
        return match
      }
    })
}

/**
 * 解析 sitemap urlset 或 sitemapindex。
 * index 的 locations 是子 sitemap；urlset 的 locations 是页面。
 */
export function parseSitemap(xml) {
  const text = String(xml ?? '')
  if (/<sitemapindex\b/i.test(text)) {
    const locations = []
    for (const match of text.matchAll(/<loc(?:\s[^>]*)?>([\s\S]*?)<\/loc>/gi)) {
      const location = decodeEntities(match[1]).trim()
      if (location) locations.push(location)
    }
    return { format: 'sitemapindex', supported: true, locations }
  }
  if (!/<urlset\b/i.test(text)) {
    return { format: 'unknown', supported: false, locations: [] }
  }
  const locations = []
  for (const match of text.matchAll(/<loc(?:\s[^>]*)?>([\s\S]*?)<\/loc>/gi)) {
    const location = decodeEntities(match[1]).trim()
    if (location) locations.push(location)
  }
  return { format: 'urlset', supported: true, locations }
}

/** gzip 魔数检测，用于 .xml.gz 或没有正确 content-type 的压缩 sitemap。 */
export function isGzipBuffer(buffer) {
  return (
    buffer instanceof Uint8Array && buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
  )
}

/**
 * robots.txt：收集 Sitemap 声明，并按分组和最长匹配判断 Disallow / Allow。
 * 一个分组可含多个 User-agent；只要其中有 * 就对本工具生效。
 */
export function parseRobots(text) {
  const sitemaps = []
  const rules = []
  let agents = []
  let groupRules = []

  const flush = () => {
    if (agents.includes('*')) rules.push(...groupRules)
    agents = []
    groupRules = []
  }

  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const match = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line)
    if (!match) continue
    const field = match[1].toLowerCase()
    const value = match[2].trim()
    if (field === 'sitemap') {
      if (value) sitemaps.push(value)
      continue
    }
    if (field === 'user-agent') {
      // 规则之后出现 User-agent 表示新分组。
      if (groupRules.length > 0) flush()
      agents.push(value.toLowerCase())
      continue
    }
    if (field === 'disallow' || field === 'allow') {
      if (!agents.length || !value) continue
      groupRules.push({ allow: field === 'allow', pattern: value })
    }
  }
  flush()
  return { sitemaps, rules }
}

function robotsPatternMatches(pattern, pathname) {
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const escaped = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  const re = new RegExp(`^${escaped}${anchored ? '$' : ''}`)
  return re.test(pathname)
}

/** 返回阻止该 pathname 的 robots 规则；Allow 更长或同长时放行。 */
export function robotsRuleFor(pathname, rules = []) {
  let best = null
  for (const rule of rules) {
    if (!robotsPatternMatches(rule.pattern, pathname)) continue
    const length = rule.pattern.length
    if (!best || length > best.length || (length === best.length && rule.allow)) {
      best = { ...rule, length }
    }
  }
  if (!best || best.allow) return null
  return { pattern: best.pattern, rule: 'disallow' }
}
