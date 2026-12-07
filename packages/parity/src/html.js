import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { parseFragment } from 'parse5'

const INCLUDE_DIRECTIVE = /^include\s*:\s*([^\s]+)\s*$/
const INCLUDE_PREFIX = /^include\b/i
const INCLUDE_COLON = /^include\s*:/i

function toPosix(value) {
  return value.split(sep).join('/')
}

export function repoRelative(root, file) {
  for (const candidate of [root, safeRealpath(root)]) {
    if (!candidate) continue
    const rel = relative(candidate, file)
    if (rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
      return toPosix(rel)
    }
  }
  return toPosix(relative(root, file))
}

function safeRealpath(file) {
  try {
    return realpathSync(file)
  } catch {
    return null
  }
}

export function isInside(parent, child) {
  const rel = relative(parent, child)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

function locationLabel(location) {
  if (!location) return ''
  return `${location.startLine}:${location.startCol}`
}

function fileLocation(root, file, location) {
  const at = locationLabel(location)
  return at ? `${repoRelative(root, file)}:${at}` : repoRelative(root, file)
}

function isUrlLike(value) {
  return /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')
}

function pushFacts(node, text, facts) {
  // template 内容未激活，不能作为组件引用或 include 的证据。
  if (node.tagName === 'template' || node.nodeName === 'template') return
  if (node.nodeName === '#comment') {
    const body = String(node.data ?? '').trim()
    const location = node.sourceCodeLocation
    if (INCLUDE_DIRECTIVE.test(body)) {
      const include = INCLUDE_DIRECTIVE.exec(body)[1]
      facts.includes.push({
        path: include,
        raw: location ? text.slice(location.startOffset, location.endOffset) : body,
        startOffset: location?.startOffset ?? null,
        endOffset: location?.endOffset ?? null,
        startLine: location?.startLine ?? null,
        startCol: location?.startCol ?? null,
      })
    } else if (INCLUDE_PREFIX.test(body) && !INCLUDE_COLON.test(body)) {
      facts.unsupported.push({
        body,
        raw: location ? text.slice(location.startOffset, location.endOffset) : body,
        startLine: location?.startLine ?? null,
        startCol: location?.startCol ?? null,
      })
    }
    return
  }
  if (Array.isArray(node.attrs)) {
    for (const attr of node.attrs) {
      if (String(attr.name).toLowerCase() !== 'data-component') continue
      const location = node.sourceCodeLocation?.attrs?.[attr.name] ?? node.sourceCodeLocation
      facts.markers.push({
        id: attr.value,
        tagName: node.tagName ?? node.nodeName,
        startLine: location?.startLine ?? null,
        startCol: location?.startCol ?? null,
      })
    }
  }
  for (const child of node.childNodes ?? []) pushFacts(child, text, facts)
}

/**
 * 用 parse5 读取真实注释和真实元素属性。脚本里的文本、普通注释里的说明文字、
 * 属性值里的伪指令以及未激活的 template 内容都不会进入 facts。
 */
export function parseHtmlFacts(text) {
  const source = String(text ?? '')
  const document = parseFragment(source, { sourceCodeLocationInfo: true })
  const facts = { includes: [], markers: [], unsupported: [] }
  for (const child of document.childNodes ?? []) pushFacts(child, source, facts)
  facts.includes.sort((left, right) => (left.startOffset ?? 0) - (right.startOffset ?? 0))
  return facts
}

/** 实现文件只认真实元素上的 data-component，注释或脚本里的同名文字不算。 */
export function hasComponentMarker(text, id) {
  return parseHtmlFacts(text).markers.some((marker) => marker.id === id)
}

/**
 * include 路径一律相对 apps/web。返回实际文件与 realpath，后续遍历再用 realpath
 * 判断同一份 partial、循环和越界。
 */
export function resolveIncludeTarget({ include, webRoot, root = webRoot }) {
  if (isAbsolute(include) || include.startsWith('\\') || isUrlLike(include)) {
    return {
      include,
      error: `includes "${include}", but include paths must be relative to apps/web.`,
    }
  }
  const target = resolve(webRoot, include)
  if (!isInside(webRoot, target)) {
    return { include, error: `includes "${include}", which escapes apps/web.` }
  }
  const targetLabel = repoRelative(root, target)
  if (!existsSync(target)) {
    return {
      include,
      target,
      targetLabel,
      missing: true,
      error: `includes "${include}", but ${targetLabel} does not exist.`,
    }
  }
  let stat
  try {
    stat = statSync(target)
  } catch (error) {
    return {
      include,
      target,
      targetLabel,
      error: `includes "${include}", but ${targetLabel} is not readable: ${error.message}.`,
    }
  }
  if (!stat.isFile()) {
    return {
      include,
      target,
      targetLabel,
      error: `includes "${include}", but ${targetLabel} is not a file.`,
    }
  }
  let real
  let webRootReal
  try {
    real = realpathSync(target)
    webRootReal = realpathSync(webRoot)
  } catch (error) {
    return {
      include,
      target,
      targetLabel,
      error: `includes "${include}" but cannot resolve it: ${error.message}.`,
    }
  }
  if (!isInside(webRootReal, real)) {
    return {
      include,
      target,
      targetLabel,
      real,
      error: `includes "${include}", which resolves outside apps/web.`,
    }
  }
  return { include, target, targetLabel, real }
}

/**
 * 从路由入口跟随真实注释里的 <!-- include:相对 apps/web 的路径 -->。
 * 同一 realpath 才算同一份 partial，复制文件不会合并。
 */
export function readIncludeGraph(entryFile, webRoot, root, { allowMissing = false } = {}) {
  const errors = []
  const unverified = []
  const references = new Map()
  const visited = new Set()
  let webRootReal
  try {
    webRootReal = realpathSync(webRoot)
  } catch (error) {
    errors.push(`apps/web is not readable: ${error.message}`)
    return { ok: false, errors, unverified, references }
  }

  const walk = (file, chain, stack) => {
    let real
    try {
      real = realpathSync(file)
    } catch (error) {
      if (allowMissing) {
        unverified.push({
          file: chain.at(-1),
          reason: `${chain.at(-1)} is not readable: ${error.message}`,
        })
        return
      }
      errors.push(`${chain.at(-1)} is not a readable file: ${error.message}`)
      return
    }
    if (!isInside(webRootReal, real)) {
      errors.push(`${chain.at(-1)} resolves outside apps/web.`)
      return
    }
    if (stack.includes(real)) {
      errors.push(
        `Include cycle: ${[...chain, repoRelative(root, real)].join(' -> ')}. ` +
          'A partial cannot include itself directly or through another partial.',
      )
      return
    }
    if (visited.has(real)) return
    visited.add(real)
    references.set(real, { file: repoRelative(root, real), chain: [...chain] })

    let text
    try {
      text = readFileSync(real, 'utf8')
    } catch (error) {
      errors.push(`${repoRelative(root, real)} is not readable: ${error.message}`)
      return
    }

    const facts = parseHtmlFacts(text)
    const fileLabel = repoRelative(root, real)
    for (const unsupported of facts.unsupported) {
      const at = fileLocation(root, real, unsupported)
      errors.push(
        `${at} has an unsupported include directive "${unsupported.raw.trim()}". Use <!-- include:relative/path.html --> so the gate can follow it.`,
      )
    }

    for (const fact of facts.includes) {
      const target = resolveIncludeTarget({ include: fact.path, webRoot, root })
      const at = fileLocation(root, real, fact)
      if (target.error) {
        if (allowMissing && target.missing) {
          unverified.push({
            file: fileLabel,
            include: fact.path,
            target: target.targetLabel,
            reason: `${at} includes "${fact.path}", but ${target.targetLabel} does not exist yet.`,
          })
          continue
        }
        errors.push(`${at} ${target.error}`)
        continue
      }
      if (stack.includes(target.real)) {
        errors.push(
          `Include cycle: ${[...chain, target.targetLabel].join(' -> ')}. ` +
            'A partial cannot include itself directly or through another partial.',
        )
        continue
      }
      walk(target.target, [...chain, target.targetLabel], [...stack, real])
    }
  }

  walk(entryFile, [repoRelative(root, entryFile)], [])
  return { ok: errors.length === 0, errors, unverified, references }
}

/**
 * 只替换真实 include 注释的源区间，其余文本原样保留，不重序列化整页 AST。
 * Vite 的 pre transform 和测试都走这里，路径规则与组件门禁共用。
 */
export function expandHtmlIncludes(
  text,
  { file = null, webRoot, root = webRoot, stack = [] } = {},
) {
  const source = String(text ?? '')
  if (!webRoot) throw new Error('expandHtmlIncludes needs a webRoot.')
  const webRootReal = realpathSync(webRoot)
  let currentReal = null
  if (file) {
    try {
      currentReal = realpathSync(file)
    } catch (error) {
      throw new Error(`${file} is not readable: ${error.message}`)
    }
    if (!isInside(webRootReal, currentReal)) {
      throw new Error(`${file} resolves outside apps/web.`)
    }
  }
  const chain = currentReal ? [...stack, currentReal] : stack
  const label = file ? repoRelative(root, file) : 'HTML entry'
  const facts = parseHtmlFacts(source)

  // 非指令形态的 include 注释保持原样；组件门禁会诊断它们，Vite 不因普通注释拒绝构建。
  let output = ''
  let cursor = 0
  for (const fact of facts.includes) {
    output += source.slice(cursor, fact.startOffset)
    const at = file ? fileLocation(root, file, fact) : label
    const target = resolveIncludeTarget({ include: fact.path, webRoot, root })
    if (target.error) throw new Error(`${at} ${target.error}`)
    if (chain.includes(target.real)) {
      throw new Error(
        `Include cycle: ${[...chain, target.real]
          .map((item) => repoRelative(root, item))
          .join(' -> ')}. A partial cannot include itself directly or through another partial.`,
      )
    }
    let partial
    try {
      partial = readFileSync(target.real, 'utf8')
    } catch (error) {
      throw new Error(`${at} includes "${fact.path}", but it is not readable: ${error.message}`)
    }
    output += expandHtmlIncludes(partial, {
      file: target.real,
      webRoot,
      root,
      stack: chain,
    })
    cursor = fact.endOffset
  }
  output += source.slice(cursor)
  return output
}

/**
 * 小型 Vite pre HTML transform。只接入这个插件；include 识别、路径隔离和
 * realpath 规则和组件门禁共用同一套实现。
 */
export function htmlIncludes({ webRoot, root = webRoot } = {}) {
  if (!webRoot) throw new Error('htmlIncludes needs a webRoot.')
  const resolvedWebRoot = resolve(webRoot)
  const resolvedRoot = resolve(root)
  return {
    name: 'replica-html-includes',
    enforce: 'pre',
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        return expandHtmlIncludes(html, {
          file: context?.filename ? resolve(context.filename) : null,
          webRoot: resolvedWebRoot,
          root: resolvedRoot,
        })
      },
    },
  }
}
