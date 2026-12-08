import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import { parse } from 'parse5'

export const DEFAULT_LIMITS = {
  maxLines: 1200,
  maxBytes: 80_000,
  maxAverageLineLength: 240,
}

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git'])
// Vue/SFC 克隆同样需要行数与体量上限；soup 检查仍只对 html/css 生效。
const SOURCE_EXT = new Set(['.html', '.css', '.ts', '.js', '.vue'])
const SOUP_EXT = new Set(['.html', '.css'])
const SPA_SOURCE_EXT = new Set(['.vue', '.ts', '.js', '.mjs', '.tsx', '.jsx'])
// 附件/媒体不当站内文档路由；与发现器 ASSET_EXTENSION 对齐的常用子集。
const ASSET_HREF_EXT =
  /\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|7z|gz|tgz|png|jpe?g|gif|webp|svg|ico|mp4|webm|mp3|wav|woff2?|ttf|otf|css|js|map)(?:$|[?#])/i

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, acc)
    else acc.push(path)
  }
  return acc
}

function failure(kind, item) {
  return { kind, key: 'maintainability', item }
}

/**
 * 去掉 HTML 注释后返回原文（其余字节原样保留）。
 * 注释不是运行时行为——条件注释里的旧 IE shim、注释掉的 dev 引用都不该
 * 被判成 hotlink，否则修复者只能去删注释。用 parse5 定位，避免正则误吞
 * script 字符串里的 "<!--"。
 */
export function stripHtmlComments(source) {
  if (!source.includes('<!--')) return source
  const document = parse(source, { sourceCodeLocationInfo: true })
  const ranges = []
  const walk = (node) => {
    if (node.nodeName === '#comment' && node.sourceCodeLocation) {
      ranges.push([node.sourceCodeLocation.startOffset, node.sourceCodeLocation.endOffset])
    }
    for (const child of node.childNodes ?? []) walk(child)
  }
  walk(document)
  if (ranges.length === 0) return source
  let output = source
  for (const [start, end] of [...ranges].sort((a, b) => b[0] - a[0])) {
    output = output.slice(0, start) + output.slice(end)
  }
  return output
}

export function findHotlinks(rawSource) {
  // 注释先剥离：注释里的引用不是运行时行为（trap：条件注释里的旧 IE shim）。
  const source = stripHtmlComments(String(rawSource ?? ''))
  const found = []
  const patterns = [
    /<(?:img|source|video|audio|script)\b[^>]*?\s(?:src|poster)\s*=\s*["']([^"']+)["']/gi,
    /<link\b[^>]*?\shref\s*=\s*["']([^"']+)["']/gi,
    /\bsrcset\s*=\s*["']([^"']+)["']/gi,
    /url\(\s*['"]?([^'")\s]+)['"]?\s*\)/gi,
    /@import\s+['"]([^'"]+)['"]/gi,
  ]
  for (const pattern of patterns) {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(source))) {
      const chunks = match[1].split(',').map((part) => part.trim().split(/\s+/)[0])
      for (const url of chunks) {
        if (/^https?:\/\//i.test(url) || url.startsWith('//')) found.push(url)
      }
    }
  }
  return [...new Set(found)]
}

export function checkFileSoup(source, limits = DEFAULT_LIMITS) {
  const failures = []
  const lines = source.split(/\r?\n/)
  const bytes = Buffer.byteLength(source)
  if (lines.length > limits.maxLines) {
    failures.push(failure('source-too-long', `${lines.length} lines (limit ${limits.maxLines})`))
  }
  if (bytes > limits.maxBytes) {
    failures.push(failure('source-too-large', `${bytes} bytes (limit ${limits.maxBytes})`))
  }
  const nonempty = lines.filter((line) => line.trim().length > 0)
  const average =
    nonempty.reduce((sum, line) => sum + line.length, 0) / Math.max(nonempty.length, 1)
  if (average > limits.maxAverageLineLength) {
    failures.push(
      failure(
        'source-unreadable',
        `average line length ${Math.round(average)} (limit ${limits.maxAverageLineLength})`,
      ),
    )
  }
  return failures
}

export function tokenColorValues(tokens) {
  const values = []
  const visit = (value) => {
    if (typeof value === 'string' && /#(?:[0-9a-f]{3,8})\b/i.test(value)) values.push(value)
    else if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  visit(tokens)
  return [...new Set(values)]
}

/** 是否把本仓当作 Vue Router SPA 做内链卫生检查。 */
export function detectsVueRouter(root, options = {}) {
  const webRoot = resolve(root, options.webDir ?? 'apps/web')
  const pkgPath = join(webRoot, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      if (deps['vue-router']) return true
    } catch {
      // 包文件坏了就继续扫源码。
    }
  }
  const files = walk(webRoot).filter((file) => SPA_SOURCE_EXT.has(extname(file)))
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    if (/from\s+['"]vue-router['"]/.test(source) || /require\(\s*['"]vue-router['"]\s*\)/.test(source)) {
      return true
    }
  }
  return false
}

/**
 * 从 SFC 抽出 <template>…</template>；非 SFC 返回原文。
 * 只扫模板，避免 script 字符串里的示例 href 误报。
 */
export function vueTemplateSource(source) {
  const text = String(source ?? '')
  const match = text.match(/<template\b[^>]*>([\s\S]*?)<\/template>/i)
  return match ? match[1] : text
}

/** 站内文档型 href：应走 RouterLink/SiteLink，而不是裸 <a>。 */
export function isSpaInternalDocumentHref(href) {
  const raw = String(href ?? '').trim()
  if (!raw || raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('tel:')) return false
  if (raw.startsWith('sms:') || raw.startsWith('javascript:')) return false
  if (/^https?:\/\//i.test(raw) || raw.startsWith('//')) return false
  if (!raw.startsWith('/')) return false
  if (raw.startsWith('/media/') || raw.startsWith('/api/')) return false
  if (ASSET_HREF_EXT.test(raw)) return false
  return true
}

/**
 * 找出 Vue 模板里应改为 RouterLink/SiteLink 的裸站内 <a href>。
 * 同标签带 data-out-of-scope 的除外。
 */
export function findSpaRawInternalAnchors(source) {
  const template = vueTemplateSource(source)
  const found = []
  const tagRe = /<a\b([^>]*)>/gi
  let tagMatch
  while ((tagMatch = tagRe.exec(template))) {
    const attrs = tagMatch[1] ?? ''
    if (/\bdata-out-of-scope\b/i.test(attrs)) continue
    const hrefMatch = attrs.match(/\bhref\s*=\s*(["'])([^"']*)\1/i)
    if (!hrefMatch) continue
    const href = hrefMatch[2]
    if (!isSpaInternalDocumentHref(href)) continue
    found.push(href)
  }
  return found
}

/** 是否以 document 点击劫持作为站内主导航。 */
export function findSpaClickHijacks(source) {
  const text = String(source ?? '')
  const hits = []
  if (/\binstallLinkRouter\b/.test(text) || /\bfunction\s+installLinkRouter\b/.test(text)) {
    hits.push('installLinkRouter')
  }
  // document click → closest(a[href]) → router.push|replace 作为主导航的典型形状。
  if (
    /document\.addEventListener\(\s*['"]click['"]/.test(text) &&
    /closest\(\s*['"]a\[[^\]]*href/.test(text) &&
    /router\.(?:push|replace)\s*\(/.test(text)
  ) {
    hits.push('document-click-a-href-router')
  }
  return hits
}

export function checkSpaHygiene(root, options = {}) {
  const webRoot = resolve(root, options.webDir ?? 'apps/web')
  const failures = []
  if (!detectsVueRouter(root, options)) {
    return { enabled: false, failures }
  }
  const isVendor = (file) => {
    const rel = relative(root, file).split(sep).join('/')
    return /(?:^|\/)vendor\//.test(rel) || /\.min\.(?:css|js|mjs)$/i.test(rel)
  }
  const files = walk(webRoot)
    .filter((file) => SPA_SOURCE_EXT.has(extname(file)))
    .filter((file) => !isVendor(file))

  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    const rel = relative(root, file).split(sep).join('/')
    if (extname(file) === '.vue') {
      for (const href of findSpaRawInternalAnchors(source)) {
        failures.push(
          failure(
            'spa-raw-internal-anchor',
            `${rel}: <a href="${href}"> — use SiteLink/RouterLink with a clean path; do not keep target-site <a href> as primary in-app navigation`,
          ),
        )
      }
    }
    for (const hit of findSpaClickHijacks(source)) {
      failures.push(
        failure(
          'spa-click-hijack-primary',
          `${rel}: ${hit} — replace in-scope anchors with SiteLink/RouterLink, then remove document click interception as the primary navigation path`,
        ),
      )
    }
  }

  return { enabled: true, failures }
}

export function checkMaintainability(root, options = {}) {
  const webRoot = resolve(root, options.webDir ?? 'apps/web')
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const failures = []
  // 捕获/引入的第三方样式与脚本（vendor 目录、*.min.*）按原样保存，
  // 不参与可维护性检查——它们不是手写源码。
  const isVendor = (file) => {
    const rel = relative(root, file).split(sep).join('/')
    return /(?:^|\/)vendor\//.test(rel) || /\.min\.(?:css|js|mjs)$/i.test(rel)
  }
  const allFiles = walk(webRoot).filter((file) => SOURCE_EXT.has(extname(file)))
  const files = allFiles.filter((file) => !isVendor(file))

  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    const rel = relative(root, file)
    const ext = extname(file)
    if (SOUP_EXT.has(ext)) {
      for (const item of checkFileSoup(source, limits)) {
        failures.push({ ...item, item: `${rel}: ${item.item}` })
      }
    } else if (ext === '.vue') {
      // SFC 只查体量与行数：模板里的长标记行不代表生成式汤，平均行长不适用。
      for (const item of checkFileSoup(source, {
        ...limits,
        maxAverageLineLength: Number.POSITIVE_INFINITY,
      })) {
        failures.push({ ...item, item: `${rel}: ${item.item}` })
      }
    }
    for (const url of findHotlinks(source)) {
      failures.push(failure('hotlink', `${rel}: ${url}`))
    }
  }

  if (options.tokens) {
    const colors = tokenColorValues(options.tokens)
    // token 使用检查包含 vendor 样式：捕获的目标站样式表正是 token 的出处。
    const css = allFiles
      .filter((file) => extname(file) === '.css')
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n')
    if (
      colors.length > 0 &&
      !colors.some((color) => css.toLowerCase().includes(color.toLowerCase()))
    ) {
      failures.push(
        failure(
          'tokens-unused',
          'apps/web styles do not reuse any color from analysis/tokens.json. Share tokens instead of inventing a second palette.',
        ),
      )
    }
  }

  if (options.spaHygiene !== false) {
    for (const item of checkSpaHygiene(root, options).failures) {
      failures.push(item)
    }
  }

  return { phase: 'maintainability', pass: failures.length === 0, failures }
}
