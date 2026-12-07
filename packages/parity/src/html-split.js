import { parse } from 'parse5'

// 只切真实顶层节点，保留原始源码切片和空白。
// 正则切 HTML 会在嵌套 section、inline 文本和格式化之间改变语义。

function tagName(node) {
  return String(node?.tagName ?? '').toLowerCase()
}

function attrsOf(node) {
  return Object.fromEntries((node.attrs ?? []).map((attr) => [attr.name, attr.value]))
}

function sourceRange(node) {
  const location = node.sourceCodeLocation
  if (!location) return null
  return { startOffset: location.startOffset, endOffset: location.endOffset }
}

function findFirst(node, wanted) {
  if (tagName(node) === wanted) return node
  for (const child of node.childNodes ?? []) {
    const found = findFirst(child, wanted)
    if (found) return found
  }
  return null
}

function pushBlock(node, tag, source, prefix, blocks) {
  const range = sourceRange(node)
  if (!range) return
  const index = blocks.length
  const attrs = attrsOf(node)
  const raw = source.slice(range.startOffset, range.endOffset)
  blocks.push({
    index,
    tag,
    include: `${prefix}-${tag}-${index}.html`,
    startOffset: range.startOffset,
    endOffset: range.endOffset,
    id: attrs.id ?? null,
    className: attrs.class ?? null,
    bytes: raw.length,
    source: raw,
  })
}

function collectDirect(parent, tags, source, prefix, blocks) {
  for (const child of parent?.childNodes ?? []) {
    const tag = tagName(child)
    if (!tags.has(tag)) continue
    pushBlock(child, tag, source, prefix, blocks)
  }
}

// section 可以包在 app root 的 div 里；只取最外层 section，嵌套 section 保留在父块。
function collectSections(parent, source, prefix, blocks) {
  const walk = (node, insideSection = false) => {
    for (const child of node?.childNodes ?? []) {
      const tag = tagName(child)
      if (tag === 'section') {
        if (!insideSection) pushBlock(child, tag, source, prefix, blocks)
        walk(child, true)
      } else {
        walk(child, insideSection)
      }
    }
  }
  walk(parent)
}

/**
 * 切分 header/footer 和 main 的直接 section 子节点。
 * 不递归切 section，避免嵌套节点被重复导出。
 */
export function splitHtmlBlocks(
  html,
  { tags = ['header', 'footer', 'section'], prefix = 'section' } = {},
) {
  const source = String(html ?? '')
  const selected = new Set(tags.map((tag) => String(tag).toLowerCase()))
  const document = parse(source, { sourceCodeLocationInfo: true })
  const blocks = []
  const body = findFirst(document, 'body')
  if (!body) return { html: source, blocks }

  const wantedBodyTags = new Set(['header', 'footer'].filter((tag) => selected.has(tag)))
  // 先取 body 直接子节点；Nuxt/Next 的 app root 会包裹 header/footer 时再取第一个后代。
  collectDirect(body, wantedBodyTags, source, prefix, blocks)
  for (const tag of wantedBodyTags) {
    if (blocks.some((block) => block.tag === tag)) continue
    const found = findFirst(body, tag)
    if (found) pushBlock(found, tag, source, prefix, blocks)
  }
  const main = findFirst(body, 'main')
  // section 可以包在 app root 的 div 里；只取最外层 section。
  if (selected.has('section')) collectSections(main ?? body, source, prefix, blocks)

  blocks.sort((left, right) => left.startOffset - right.startOffset)
  const unique = []
  const seen = new Set()
  for (const block of blocks) {
    if (seen.has(block.startOffset)) continue
    seen.add(block.startOffset)
    unique.push(block)
  }
  if (unique.length === 0) return { html: source, blocks: [] }
  unique.forEach((block, index) => {
    block.index = index
    block.include = `${prefix}-${block.tag}-${index}.html`
  })

  let output = source
  for (const block of [...unique].reverse()) {
    const comment = `<!-- include:partials/${block.include} -->`
    output = `${output.slice(0, block.startOffset)}${comment}${output.slice(block.endOffset)}`
  }
  return { html: output, blocks: unique }
}

export function blockFileName(prefix, block) {
  return `${prefix}-${block.tag}-${block.index}.html`
}
