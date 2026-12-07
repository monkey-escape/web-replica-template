import { parse } from 'parse5'

// 空白安全的 HTML 重排：只在块级兄弟边界插入换行与缩进，文本节点逐字保留。
// 采集产物常是压缩过的单行 HTML（ScrollReveal 首页 37 行 / 29.8KB），
// 直接当克隆起点会挂 maintainability 的平均行长门禁；整页重新序列化
// 又会动属性引号和自闭合写法。这里只做一件事：在块级兄弟之间断行。

const BLOCK_TAGS = new Set([
  'html',
  'head',
  'body',
  'div',
  'section',
  'header',
  'footer',
  'nav',
  'main',
  'aside',
  'article',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'form',
  'fieldset',
  'blockquote',
  'figure',
  'figcaption',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'hr',
  'pre',
])

// pre/textarea 的文本是渲染内容，绝对不能重排；script/style 是 raw text，
// 它们的子节点不是元素，块级规则天然不命中。
const VERBATIM_SUBTREE = new Set(['pre', 'textarea'])

function tagName(node) {
  return String(node?.tagName ?? '').toLowerCase()
}

function isBlockElement(node) {
  return node?.tagName && BLOCK_TAGS.has(tagName(node))
}

function walk(node, visit, depth = 0) {
  visit(node, depth)
  const stop = VERBATIM_SUBTREE.has(tagName(node))
  if (stop) return
  for (const child of node.childNodes ?? []) walk(child, visit, depth + 1)
}

function collectBreaks(source) {
  const edits = []
  const document = parse(source, { sourceCodeLocationInfo: true })
  walk(document, (node, depth) => {
    if (!isBlockElement(node) || !node.sourceCodeLocation) return
    const children = (node.childNodes ?? []).filter(
      (child) => child.tagName || (child.nodeName === '#text' && String(child.value).trim()),
    )
    // 兄弟边界：两个块级元素相邻时断行。
    for (let index = 1; index < children.length; index += 1) {
      const prev = children[index - 1]
      const current = children[index]
      if (!isBlockElement(prev) || !isBlockElement(current)) continue
      if (!current.sourceCodeLocation) continue
      // 插入点在子元素 start 之前；缩进取子元素层级（父深度 + 1）。
      edits.push({ start: current.sourceCodeLocation.startOffset, depth: depth + 1 })
    }
    // 父子边界：首/末个有意义子节点是块级元素时也断行，
    // 否则单子链（div>div>div…）永远不会触发兄弟规则。
    const first = children[0]
    if (first && isBlockElement(first) && first.sourceCodeLocation) {
      edits.push({ start: first.sourceCodeLocation.startOffset, depth: depth + 1 })
    }
    const last = children[children.length - 1]
    const endTag = node.sourceCodeLocation.endTag
    if (last && isBlockElement(last) && endTag) {
      edits.push({ start: endTag.startOffset, depth })
    }
  })
  return edits
}

/**
 * 在块级兄弟边界插入换行与缩进。返回 { html, breaks }。
 * 断言安全边界：插入的只有 "\n" 与 "  "（缩进），删除任何空白后必须与原文一致。
 */
export function reformatHtml(html) {
  const source = String(html ?? '')
  const edits = collectBreaks(source)
  // 同一位置只插一次；按 depth 排序后从后往前插入，避免偏移失效。
  const seen = new Map()
  for (const edit of edits) {
    if (!seen.has(edit.start)) seen.set(edit.start, edit)
  }
  const ordered = [...seen.values()].sort((a, b) => b.start - a.start)
  let output = source
  for (const edit of ordered) {
    const indent = '  '.repeat(Math.max(0, edit.depth))
    output = `${output.slice(0, edit.start)}\n${indent}${output.slice(edit.start)}`
  }
  return { html: output, breaks: ordered.length }
}
