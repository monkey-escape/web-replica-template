const RESOURCE_ATTR = /\b(?:src|href|action|poster|data-src|srcset)\s*=\s*["']([^"']+)["']/gi
const CSS_URL = /url\(\s*["']?([^"')]+)["']?\s*\)/gi
const ABSOLUTE_URL = /(?:https?:)?\/\/[^\s"'<>()]+/gi

function hostOf(value, base) {
  try {
    return new URL(value, base).host
  } catch {
    return null
  }
}

function normalizeTarget(targetOrigin) {
  try {
    const target = new URL(targetOrigin)
    return { origin: target.origin, host: target.host }
  } catch {
    throw new Error(`Invalid target origin "${targetOrigin}".`)
  }
}

function urlsIn(content, kind) {
  const urls = []
  if (kind === 'html') {
    for (const match of content.matchAll(RESOURCE_ATTR)) urls.push(match[1])
    for (const match of content.matchAll(CSS_URL)) urls.push(match[1])
  } else if (kind === 'css') {
    for (const match of content.matchAll(CSS_URL)) urls.push(match[1])
    for (const match of content.matchAll(/@import\s+["']([^"']+)["']/gi)) urls.push(match[1])
  }
  for (const match of content.matchAll(ABSOLUTE_URL)) urls.push(match[0])
  return urls
}

function lineOf(content, offset) {
  return content.slice(0, offset).split('\n').length
}

/**
 * 扫描运行时文件中的目标站 URL。目标是“资源不热链”，不是禁止普通外链文本；
 * canonical/og/preconnect 也会被当作运行时引用，避免假完成。
 */
export function auditRuntimeClosure({
  files = [],
  targetOrigin,
  base = 'http://127.0.0.1:5173',
} = {}) {
  const target = normalizeTarget(targetOrigin)
  const findings = []
  const seen = new Set()
  for (const file of files) {
    const content = String(file.content ?? '')
    const kind = file.kind ?? 'html'
    for (const raw of urlsIn(content, kind)) {
      const value = String(raw).trim()
      if (!value || value.startsWith('#') || value.startsWith('data:') || value.startsWith('blob:'))
        continue
      if (hostOf(value, base) !== target.host) continue
      const key = `${file.file}|${value}`
      if (seen.has(key)) continue
      seen.add(key)
      const offset = content.indexOf(value)
      findings.push({
        file: file.file,
        kind,
        url: value,
        line: offset >= 0 ? lineOf(content, offset) : null,
      })
    }
  }
  return {
    targetOrigin: target.origin,
    ok: findings.length === 0,
    findings,
    counts: { files: files.length, findings: findings.length },
  }
}
