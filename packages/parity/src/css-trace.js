import { createHash } from 'node:crypto'
import {
  assertTargetOrigin,
  documentResponseFailure,
  isBlockedTargetPath,
  prepareTargetPage,
  targetRouteUrl,
} from './capture.js'
import { preparePage, withBrowser } from './browser.js'
import { repoRoot, routeUrl } from './paths.js'
import { loadProfile } from './profile.js'
import { loadSectionsDocument, sectionsFor, styleProbesFor } from './sections.js'
import { performSemanticClick, semanticStatesForViewport } from './semantics.js'

export const CSS_TRACE_VERSION = 1
export const MAX_CANDIDATES = 20
export const MAX_VARIABLES = 12
export const MAX_DIAGNOSTICS = 20
export const MAX_SNIPPET_CHARS = 240

const SIDES = new Set(['target', 'clone'])
const PROPERTY_NAME = /^(?:--[A-Za-z0-9_-]+|-?[A-Za-z][A-Za-z0-9-]*)$/
const PSEUDO_TYPES = new Map([
  ['before', 'before'],
  ['after', 'after'],
  ['marker', 'marker'],
  ['selection', 'selection'],
  ['placeholder', 'placeholder'],
  ['first-line', 'first-line'],
  ['first-letter', 'first-letter'],
  ['backdrop', 'backdrop'],
  ['file-selector-button', 'file-selector-button'],
])

export class CssTraceError extends Error {
  constructor(code, message, details = null) {
    super(message)
    this.name = 'CssTraceError'
    this.code = code
    this.details = details
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textHash(value) {
  return createHash('sha256')
    .update(String(value ?? ''))
    .digest('hex')
}

function clip(value, max = MAX_SNIPPET_CHARS) {
  const text = String(value ?? '')
  if (text.length <= max) return text
  return `${text.slice(0, max)}…`
}

function normalizeValue(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

function displayRange(range) {
  if (!range) return null
  return {
    startLine: range.startLine + 1,
    startColumn: range.startColumn + 1,
    endLine: range.endLine + 1,
    endColumn: range.endColumn + 1,
  }
}

export function normalizeProperty(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) {
    throw new CssTraceError('property-required', '--property needs a CSS property name.')
  }
  if (!PROPERTY_NAME.test(text)) {
    throw new CssTraceError(
      'property-invalid',
      `"${text}" is not a supported CSS property name for this trace.`,
    )
  }
  return text.startsWith('--') ? text : text.toLowerCase()
}

export function normalizePseudo(value) {
  if (value == null || value === true || value === '') return null
  const text = String(value).trim().toLowerCase()
  if (!text) return null
  const name = text.replace(/^:+/, '')
  const cdpType = PSEUDO_TYPES.get(name)
  if (!cdpType) {
    throw new CssTraceError(
      'pseudo-unsupported',
      `Pseudo-element "${value}" is not in the supported Chromium trace list (${[...PSEUDO_TYPES.keys()].join(', ')}).`,
    )
  }
  return {
    name,
    selector: `::${name}`,
    cdpType,
    legacy: text.startsWith(':') && !text.startsWith('::'),
  }
}

// 只解析调用方给出的声明片段。它不实现选择器、at-rule 或全站层叠，
// 目的是保留 var() 原文和源码位置，而不是替代浏览器。
function stripCssComments(value) {
  const source = String(value ?? '')
  let result = ''
  let quote = null
  let escaped = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    const next = source[index + 1]
    if (quote) {
      result += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      result += char
      continue
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2)
      if (end === -1) break
      index = end + 1
      continue
    }
    result += char
  }
  return result
}

export function parseDeclarationSnippet(value) {
  const source = stripCssComments(value)
  const declarations = []
  let start = 0
  let depth = 0
  let quote = null
  let escaped = false
  let braces = false

  const push = (segment) => {
    const text = segment.trim()
    if (!text) return
    let colon = -1
    let innerDepth = 0
    let innerQuote = null
    let innerEscaped = false
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index]
      if (innerQuote) {
        if (innerEscaped) innerEscaped = false
        else if (char === '\\') innerEscaped = true
        else if (char === innerQuote) innerQuote = null
        continue
      }
      if (char === '"' || char === "'") {
        innerQuote = char
        continue
      }
      if (char === '(' || char === '[') innerDepth += 1
      else if (char === ')' || char === ']') innerDepth = Math.max(0, innerDepth - 1)
      else if (char === ':' && innerDepth === 0) {
        colon = index
        break
      }
    }
    if (colon < 0) return
    const rawName = text.slice(0, colon).trim()
    if (!rawName) return
    const name = rawName.startsWith('--') ? rawName : rawName.toLowerCase()
    let rawValue = text.slice(colon + 1).trim()
    let important = false
    if (/!\s*important\s*$/i.test(rawValue)) {
      important = true
      rawValue = rawValue.replace(/!\s*important\s*$/i, '').trim()
    }
    declarations.push({ name, value: rawValue, important })
  }

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quote) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '{' || char === '}') braces = true
    else if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1)
    else if (char === ';' && depth === 0) {
      push(source.slice(start, index))
      start = index + 1
    }
  }
  push(source.slice(start))
  return { supported: !braces, declarations: braces ? [] : declarations }
}

export function extractVarNames(value) {
  const names = []
  const text = String(value ?? '')
  const pattern = /var\(\s*(--[A-Za-z0-9_-]+)/g
  for (const match of text.matchAll(pattern)) {
    if (!names.includes(match[1])) names.push(match[1])
  }
  return names
}

function rangeSnippet(text, range) {
  if (!text || !range) return null
  const lines = String(text).split('\n')
  if (range.startLine < 0 || range.startLine >= lines.length) return null
  if (range.endLine < range.startLine || range.endLine >= lines.length) return null
  if (range.startLine === range.endLine) {
    return lines[range.startLine].slice(range.startColumn, range.endColumn)
  }
  const parts = [lines[range.startLine].slice(range.startColumn)]
  parts.push(...lines.slice(range.startLine + 1, range.endLine))
  parts.push(lines[range.endLine].slice(0, range.endColumn))
  return parts.join('\n')
}

function headerSummary(header, text) {
  const sourceURL = header?.sourceURL || null
  return {
    id: header?.styleSheetId ?? null,
    sourceURL,
    sourceKind: !header ? 'unknown' : header.isInline || !sourceURL ? 'inline-document' : 'url',
    origin: header?.origin ?? null,
    ownerNode: header?.ownerNode ?? null,
    isInline: header?.isInline === true,
    startLine: header?.startLine ?? null,
    startColumn: header?.startColumn ?? null,
    rangeScope: header ? 'stylesheet-text' : null,
    length: header?.length ?? null,
    contentHash: text ? textHash(text) : null,
  }
}

function conditionList(list, limit = 4) {
  if (!Array.isArray(list)) return []
  return list.slice(0, limit).map((item) => ({
    text: item?.text ?? null,
    ...(item?.source ? { source: item.source } : {}),
    ...(item?.sourceURL ? { sourceURL: item.sourceURL } : {}),
    ...(item?.range ? { range: displayRange(item.range) } : {}),
    ...(Array.isArray(item?.mediaList)
      ? { active: item.mediaList.some((entry) => entry?.active === true) }
      : {}),
  }))
}

function sourceProperties(style) {
  const all = Array.isArray(style?.cssProperties) ? style.cssProperties : []
  const primary = all.filter(
    (property) =>
      property?.range ||
      property?.text ||
      property?.implicit === false ||
      property?.disabled === true,
  )
  return primary.length > 0 ? primary : all
}

function matchingDeclarations(style, property) {
  const declarations = []
  for (const entry of sourceProperties(style)) {
    if (!entry?.name) continue
    if (entry.name === property) {
      declarations.push({ property: entry, matchedAs: property })
      continue
    }
    const longhand = Array.isArray(entry.longhandProperties)
      ? entry.longhandProperties.find((item) => item?.name === property)
      : null
    if (longhand) declarations.push({ property: entry, matchedAs: property })
  }
  return declarations
}

function selectorEvidence(rule, matchingSelectors) {
  const selectors = Array.isArray(rule?.selectorList?.selectors) ? rule.selectorList.selectors : []
  const indexes = Array.isArray(matchingSelectors) ? matchingSelectors : []
  const chosen =
    indexes.length > 0
      ? indexes.map((index) => selectors[index]).filter(Boolean)
      : selectors.slice(0, 1)
  return chosen.slice(0, 4).map((selector) => ({
    text: clip(selector?.text ?? ''),
    ...(selector?.range ? { range: displayRange(selector.range) } : {}),
    ...(selector?.specificity
      ? {
          specificity: {
            a: selector.specificity.a,
            b: selector.specificity.b,
            c: selector.specificity.c,
          },
        }
      : {}),
  }))
}

function ruleConditions(rule) {
  return {
    media: conditionList(rule?.media),
    containerQueries: conditionList(rule?.containerQueries),
    supports: conditionList(rule?.supports),
    layers: conditionList(rule?.layers),
    scopes: conditionList(rule?.scopes),
  }
}

function declarationEvidence(property, matchedAs, sourceText, diagnostics) {
  const source = rangeSnippet(sourceText, property.range)
  const raw =
    source ??
    property.text ??
    `${property.name}: ${property.value}${property.important ? ' !important' : ''};`
  const parsed = parseDeclarationSnippet(raw)
  const first = parsed.declarations[0] ?? null
  if (!source && property.range) {
    diagnostics.push({
      code: 'source-range-unavailable',
      severity: 'warning',
      message: `Could not read the source range for ${property.name}.`,
    })
  }
  return {
    name: property.name,
    matchedAs,
    value: property.value,
    important: property.important === true || first?.important === true,
    raw: clip(raw),
    rawSource: source ? 'stylesheet-range' : 'cdp-declaration',
    ...(property.range ? { range: displayRange(property.range) } : {}),
    ...(first
      ? {
          parsed: {
            name: first.name,
            value: clip(first.value),
            important: first.important,
          },
        }
      : {}),
    varRefs: extractVarNames(first?.value ?? property.value),
  }
}

async function buildCandidate({
  cdp,
  cdpContext,
  rule,
  matchingSelectors,
  sourceKind,
  inheritedDepth,
  pseudoType,
  property,
  sheetHeaders,
  sheetTexts,
  sheetHashes,
  diagnostics,
}) {
  const matched = matchingDeclarations(rule?.style, property)
  if (matched.length === 0) return null
  const styleSheetId = rule?.styleSheetId ?? null
  const header = styleSheetId ? (sheetHeaders.get(styleSheetId) ?? null) : null
  let sourceText = null
  if (styleSheetId && cdp) {
    if (!sheetTexts.has(styleSheetId)) {
      const promise = cdp
        .send('CSS.getStyleSheetText', { styleSheetId })
        .then((payload) => payload?.text ?? null)
        .catch((error) => {
          diagnostics.push({
            code: 'stylesheet-text-unavailable',
            severity: 'warning',
            message: `Could not read stylesheet ${styleSheetId}: ${error.message}`,
          })
          return null
        })
      sheetTexts.set(styleSheetId, promise)
    }
    sourceText = await sheetTexts.get(styleSheetId)
    if (sourceText && !sheetHashes.has(styleSheetId)) {
      sheetHashes.set(styleSheetId, textHash(sourceText))
    }
  }
  if (styleSheetId && !header) {
    diagnostics.push({
      code: 'stylesheet-identity-missing',
      severity: 'warning',
      message: `No stylesheet header was announced for ${styleSheetId}.`,
    })
  }
  const declarations = matched.map(({ property: entry, matchedAs }) =>
    declarationEvidence(entry, matchedAs, sourceText ?? rule?.style?.cssText ?? '', diagnostics),
  )
  const varRefs = [...new Set(declarations.flatMap((item) => item.varRefs))].slice(0, MAX_VARIABLES)
  return {
    evidence: 'candidate',
    sourceKind,
    origin: rule?.origin ?? null,
    ...(inheritedDepth != null ? { inheritedDepth } : {}),
    ...(pseudoType ? { pseudoType } : {}),
    selectors: selectorEvidence(rule, matchingSelectors),
    conditions: ruleConditions(rule),
    styleSheet:
      sourceKind === 'inline'
        ? { id: styleSheetId, sourceKind: 'inline-attribute', contentHash: null }
        : sourceKind === 'attribute'
          ? { id: null, sourceKind: 'presentation-attribute', contentHash: null }
          : styleSheetId
            ? {
                ...headerSummary(header, sourceText),
                contentHash: header ? (sheetHashes.get(styleSheetId) ?? null) : null,
              }
            : { id: null, sourceKind: 'user-agent', contentHash: null },
    declarations,
    varRefs,
    ...(cdpContext ? { cdpContext } : {}),
  }
}

function collectMatches(matchedStyles, pseudo) {
  const items = []
  if (!matchedStyles) return items
  if (pseudo) {
    for (const entry of matchedStyles.pseudoElements ?? []) {
      if (entry?.pseudoType !== pseudo.cdpType) continue
      for (const match of entry.matches ?? []) {
        items.push({
          rule: match.rule,
          matchingSelectors: match.matchingSelectors,
          sourceKind: 'pseudo',
          pseudoType: entry.pseudoType,
        })
      }
    }
    return items
  }
  if (matchedStyles.inlineStyle?.cssProperties?.length) {
    items.push({
      rule: { style: matchedStyles.inlineStyle, origin: 'regular' },
      matchingSelectors: [],
      sourceKind: 'inline',
    })
  }
  if (matchedStyles.attributesStyle?.cssProperties?.length) {
    items.push({
      rule: { style: matchedStyles.attributesStyle, origin: 'regular' },
      matchingSelectors: [],
      sourceKind: 'attribute',
    })
  }
  for (const match of matchedStyles.matchedCSSRules ?? []) {
    items.push({
      rule: match.rule,
      matchingSelectors: match.matchingSelectors,
      sourceKind: match.rule?.origin === 'user-agent' ? 'user-agent' : 'rule',
    })
  }
  for (const [index, entry] of (matchedStyles.inherited ?? []).entries()) {
    if (entry.inlineStyle?.cssProperties?.length) {
      items.push({
        rule: { style: entry.inlineStyle, origin: 'regular' },
        matchingSelectors: [],
        sourceKind: 'inherited',
        inheritedDepth: index,
      })
    }
    for (const match of entry.matchedCSSRules ?? []) {
      items.push({
        rule: match.rule,
        matchingSelectors: match.matchingSelectors,
        sourceKind: 'inherited',
        inheritedDepth: index,
      })
    }
  }
  return items
}

function sameValueGroups(candidates) {
  const groups = new Map()
  for (const [index, candidate] of candidates.entries()) {
    const value = candidate.declarations?.[0]?.value
    if (!value) continue
    const key = normalizeValue(value)
    const list = groups.get(key) ?? []
    list.push(index)
    groups.set(key, list)
  }
  return [...groups.entries()]
    .filter(([, indexes]) => indexes.length > 1)
    .map(([value, indexes]) => ({ value, candidates: indexes }))
}

function selectionEvidence(candidates) {
  const groups = sameValueGroups(candidates)
  if (candidates.length === 0) {
    return {
      winner: null,
      reason: 'no-candidate',
      ambiguous: false,
      sameValueSources: false,
      sameValueGroups: [],
    }
  }
  return {
    winner: null,
    reason: 'candidates-only',
    ambiguous: candidates.length > 1,
    sameValueSources: groups.length > 0,
    sameValueGroups: groups,
  }
}

async function resolveNode(page, cdp, { selector, probeSelector }) {
  const info = await page.evaluate(
    ({ rootSelector, probe }) => {
      const describe = (element) => {
        if (!element) return null
        const rect = element.getBoundingClientRect()
        const path = []
        let node = element
        while (node && node.nodeType === 1 && path.length < 6) {
          let part = node.tagName.toLowerCase()
          if (node.id) {
            part += `#${node.id}`
            path.unshift(part)
            break
          }
          const classes = [...node.classList]
            .filter((name) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(name))
            .slice(0, 3)
          if (classes.length > 0) part += `.${classes.join('.')}`
          const parent = node.parentElement
          if (parent) {
            const same = [...parent.children].filter((child) => child.tagName === node.tagName)
            if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`
          }
          path.unshift(part)
          node = parent
        }
        return {
          tag: element.tagName.toLowerCase(),
          id: element.id || null,
          classes: [...element.classList].slice(0, 8),
          dataComponent: element.getAttribute('data-component'),
          role: element.getAttribute('role'),
          text: (element.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120),
          domPath: path.join(' > ').slice(0, 300),
          outerHTML: element.outerHTML.slice(0, 240),
          box: {
            x: rect.x + window.scrollX,
            y: rect.y + window.scrollY,
            width: rect.width,
            height: rect.height,
          },
        }
      }
      const roots = [...document.querySelectorAll(rootSelector)]
      const root = roots.length === 1 ? roots[0] : null
      let probeCount = null
      let node = root
      if (root && probe) {
        const probes = [...root.querySelectorAll(probe)]
        probeCount = probes.length
        node = probes.length === 1 ? probes[0] : null
      }
      return {
        rootCount: roots.length,
        probeCount,
        root: describe(root),
        node: describe(node),
      }
    },
    { rootSelector: selector, probe: probeSelector || null },
  )

  if (info.rootCount !== 1) {
    throw new CssTraceError(
      info.rootCount === 0 ? 'node-missing' : 'node-ambiguous',
      `Section selector "${selector}" matched ${info.rootCount} nodes; the trace needs exactly one.`,
      { selector, count: info.rootCount },
    )
  }
  if (probeSelector && info.probeCount !== 1) {
    throw new CssTraceError(
      info.probeCount === 0 ? 'probe-missing' : 'probe-ambiguous',
      `Probe selector "${probeSelector}" matched ${info.probeCount} nodes inside the section; the trace needs exactly one.`,
      { selector: probeSelector, count: info.probeCount },
    )
  }
  if (!cdp || info.node == null) return { ...info, nodeId: null, objectId: null }

  try {
    // CSS 域需要先拿到当前 DOM document，否则 DOM.requestNode 返回的 nodeId
    // 在 CSS.getMatchedStylesForNode 里会被当成未知节点。
    await cdp.send('DOM.getDocument', { depth: -1, pierce: false })
  } catch (error) {
    throw new CssTraceError(
      'node-handle-failed',
      `Could not read the DOM document: ${error.message}`,
    )
  }
  const expression = probeSelector
    ? `document.querySelectorAll(${JSON.stringify(selector)})[0].querySelectorAll(${JSON.stringify(probeSelector)})[0]`
    : `document.querySelectorAll(${JSON.stringify(selector)})[0]`
  let result
  try {
    ;({ result } = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: false,
      objectGroup: 'css-trace',
    }))
  } catch (error) {
    throw new CssTraceError(
      'node-handle-failed',
      `Could not resolve a CDP node handle: ${error.message}`,
    )
  }
  if (!result?.objectId) {
    throw new CssTraceError(
      'node-handle-failed',
      'CDP returned no object handle for the traced node.',
    )
  }
  let nodeId
  try {
    ;({ nodeId } = await cdp.send('DOM.requestNode', { objectId: result.objectId }))
  } catch (error) {
    throw new CssTraceError('node-handle-failed', `Could not map the DOM node: ${error.message}`)
  }
  return { ...info, nodeId, objectId: result.objectId }
}

async function readComputed(page, { selector, probeSelector, property, pseudo }) {
  return page.evaluate(
    ({ rootSelector, probe, propertyName, pseudoSelector }) => {
      const root = document.querySelectorAll(rootSelector)[0]
      const node = probe ? root?.querySelectorAll(probe)[0] : root
      if (!node) return null
      const style = pseudoSelector ? getComputedStyle(node, pseudoSelector) : getComputedStyle(node)
      return {
        value: style.getPropertyValue(propertyName).trim(),
        priority: style.getPropertyPriority(propertyName),
        ...(pseudoSelector ? { content: style.getPropertyValue('content').trim() } : {}),
      }
    },
    {
      rootSelector: selector,
      probe: probeSelector || null,
      propertyName: property,
      pseudoSelector: pseudo?.selector ?? null,
    },
  )
}

async function readVariables(page, { selector, probeSelector, pseudo, names }) {
  if (!names.length) return []
  return page.evaluate(
    ({ rootSelector, probe, pseudoSelector, properties }) => {
      const root = document.querySelectorAll(rootSelector)[0]
      const node = probe ? root?.querySelectorAll(probe)[0] : root
      if (!node) return []
      const style = pseudoSelector ? getComputedStyle(node, pseudoSelector) : getComputedStyle(node)
      return properties.map((name) => {
        const value = style.getPropertyValue(name).trim()
        return { name, value, resolved: value.length > 0 }
      })
    },
    {
      rootSelector: selector,
      probe: probeSelector || null,
      pseudoSelector: pseudo?.selector ?? null,
      properties: names,
    },
  )
}

function normalizeTraceOptions(options) {
  const siteId = options.siteId
  const routeName = options.route
  const viewportName = options.viewport
  const sectionId = options.section
  const side = options.side ?? 'clone'
  const stateName = options.state ?? 'default'
  if (!SIDES.has(side)) {
    throw new CssTraceError('side-invalid', '--side must be "target" or "clone".')
  }
  for (const [label, value] of [
    ['site', siteId],
    ['route', routeName],
    ['viewport', viewportName],
    ['section', sectionId],
  ]) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new CssTraceError(`${label}-required`, `--${label} needs a value.`)
    }
  }
  if (typeof stateName !== 'string' || !stateName.trim()) {
    throw new CssTraceError('state-invalid', '--state needs a name or "default".')
  }
  return {
    siteId: siteId.trim(),
    routeName: routeName.trim(),
    viewportName: viewportName.trim(),
    sectionId: sectionId.trim(),
    side,
    stateName: stateName.trim(),
    property: normalizeProperty(options.property),
    probe: typeof options.probe === 'string' && options.probe.trim() ? options.probe.trim() : null,
    pseudo: normalizePseudo(options.pseudo),
    root: options.root ?? repoRoot,
    targetOrigin: options.targetOrigin ?? null,
  }
}

export async function traceCss(options) {
  return withBrowser((browser) => traceCssWithBrowser(browser, options))
}

export async function traceCssWithBrowser(browser, rawOptions) {
  const options = normalizeTraceOptions(rawOptions)
  const { siteId, routeName, viewportName, sectionId, side, stateName, property, root } = options
  const profile = loadProfile(siteId, root)
  const viewport = profile.viewports.find((item) => item.name === viewportName)
  if (!viewport) {
    throw new CssTraceError(
      'viewport-missing',
      `Viewport "${viewportName}" is not configured for ${siteId}.`,
      { configured: profile.viewports.map((item) => item.name) },
    )
  }
  const route = profile.routes.find((item) => item.name === routeName)
  if (!route) {
    throw new CssTraceError(
      'route-missing',
      `Route "${routeName}" is not configured for ${siteId}.`,
      {
        configured: profile.routes.map((item) => item.name),
      },
    )
  }
  const { document } = loadSectionsDocument(siteId, root)
  if (!document) {
    throw new CssTraceError(
      'sections-missing',
      `fixtures/sites/${siteId}/sections.json is missing; trace needs the existing section map.`,
    )
  }
  const planned = sectionsFor(document, routeName, viewportName)
  const section = planned.find((item) => item.id === sectionId)
  if (!section) {
    throw new CssTraceError(
      'section-missing',
      `Section "${sectionId}" is not configured for ${routeName}@${viewportName}.`,
      { configured: planned.map((item) => item.id) },
    )
  }
  const sourceSelector =
    side === 'target' ? (section.targetSelector ?? section.selector) : section.selector
  if (typeof sourceSelector !== 'string' || !sourceSelector.trim()) {
    throw new CssTraceError(
      'section-selector-missing',
      `Section "${sectionId}" has no ${side === 'target' ? 'target' : 'clone'} selector.`,
    )
  }
  const probeDef = options.probe
    ? styleProbesFor(section, viewportName).find((item) => item.id === options.probe)
    : null
  if (options.probe && !probeDef) {
    throw new CssTraceError(
      'probe-missing',
      `Section "${sectionId}" has no style probe "${options.probe}" for ${viewportName}.`,
      { configured: styleProbesFor(section, viewportName).map((item) => item.id) },
    )
  }
  if (side === 'target' && isBlockedTargetPath(route.path)) {
    throw new CssTraceError(
      'blocked-target-path',
      `Target path "${route.path}" is blocked for public read-only capture.`,
    )
  }
  const origin =
    side === 'target'
      ? assertTargetOrigin(options.targetOrigin ?? profile.targetBaseUrl, 'target URL')
      : profile.baseUrl
  const url =
    side === 'target'
      ? targetRouteUrl(
          origin,
          route.path,
          profile.targetBasePath ?? '',
          profile.trailingSlash ?? 'preserve',
        )
      : routeUrl(
          origin,
          route.path,
          profile.cloneBasePath ?? '',
          profile.trailingSlash ?? 'preserve',
        )

  let state = null
  let clickSide = null
  if (stateName !== 'default') {
    const states = semanticStatesForViewport(profile, route, viewportName)
    state = states.find((item) => item.name === stateName) ?? null
    if (!state) {
      throw new CssTraceError(
        'state-missing',
        `State "${stateName}" is not enabled for ${routeName}@${viewportName}.`,
        { configured: states.map((item) => item.name) },
      )
    }
    clickSide = side === 'target' ? state.target : state.local
  }

  const page = await browser.newPage({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: 'light',
  })
  try {
    const diagnostics = []
    const evidenceMissing = []
    const sheetHeaders = new Map()
    const sheetTexts = new Map()
    const sheetHashes = new Map()
    let cdp = null
    try {
      cdp = await page.context().newCDPSession(page)
      cdp.on('CSS.styleSheetAdded', ({ header }) => {
        if (header?.styleSheetId) sheetHeaders.set(header.styleSheetId, header)
      })
      await cdp.send('DOM.enable')
      await cdp.send('CSS.enable')
    } catch (error) {
      cdp = null
      diagnostics.push({
        code: 'cdp-unavailable',
        severity: 'error',
        message: `Chromium CDP CSS tracing is unavailable: ${error.message}`,
      })
    }

    let response
    try {
      response =
        side === 'target' ? await prepareTargetPage(page, url) : await preparePage(page, url)
    } catch (error) {
      throw new CssTraceError('navigation-error', `Could not open ${url}: ${error.message}`, {
        url,
      })
    }
    const failure = documentResponseFailure({
      route: routeName,
      viewport: viewportName,
      response,
      requestUrl: url,
      finalUrl: page.url() || url,
    })
    if (failure) {
      throw new CssTraceError(
        'http-status',
        `${side} document ${url} returned ${failure.status ?? 'no status'}.`,
        failure,
      )
    }

    let action = null
    if (state) {
      const clicked = await performSemanticClick(page, clickSide, { readOnly: true })
      if (!clicked.ok) {
        throw new CssTraceError(
          'state-failed',
          `State "${stateName}" could not be applied on the ${side} page: ${clicked.reason}`,
          clicked,
        )
      }
      action = {
        kind: 'click',
        side,
        selector: clickSide.selector,
        expect: clickSide.expect,
        beforeUrl: clicked.beforeUrl,
        afterUrl: clicked.afterUrl,
        blockedRequests: clicked.blocked,
      }
      // 让显式状态切换后的布局和计算值稳定下来；仍保持只读。
      await page.waitForTimeout(50)
    }

    const node = await resolveNode(page, cdp, {
      selector: sourceSelector,
      probeSelector: probeDef?.selector ?? null,
    })
    const computed = await readComputed(page, {
      selector: sourceSelector,
      probeSelector: probeDef?.selector ?? null,
      property,
      pseudo: options.pseudo,
    })
    if (!computed) {
      throw new CssTraceError(
        'computed-missing',
        `Could not read the computed value for ${sourceSelector}.`,
      )
    }
    if (computed.value === '') {
      diagnostics.push({
        code: 'computed-empty',
        severity: 'warning',
        message: `The computed value for ${property} is empty.`,
      })
    }

    let matchedStyles = null
    if (cdp) {
      try {
        matchedStyles = await cdp.send('CSS.getMatchedStylesForNode', { nodeId: node.nodeId })
      } catch (error) {
        diagnostics.push({
          code: 'matched-styles-unavailable',
          severity: 'error',
          message: `CSS.getMatchedStylesForNode failed: ${error.message}`,
        })
      }
    }

    const candidates = []
    let omittedCandidates = 0
    if (matchedStyles) {
      const matches = collectMatches(matchedStyles, options.pseudo)
      if (options.pseudo && matches.length === 0) {
        evidenceMissing.push('pseudo-matched-rules')
        diagnostics.push({
          code: 'pseudo-matched-rules-missing',
          severity: 'warning',
          message: `Chromium returned no ${options.pseudo.selector} rules for this node.`,
        })
      }
      for (const match of matches) {
        const candidate = await buildCandidate({
          cdp,
          cdpContext: options.pseudo ? { pseudoType: options.pseudo.cdpType } : null,
          rule: match.rule,
          matchingSelectors: match.matchingSelectors,
          sourceKind: match.sourceKind,
          inheritedDepth: match.inheritedDepth,
          pseudoType: match.pseudoType,
          property,
          sheetHeaders,
          sheetTexts,
          sheetHashes,
          diagnostics,
        })
        if (!candidate) continue
        if (candidates.length >= MAX_CANDIDATES) {
          omittedCandidates += 1
          continue
        }
        candidates.push(candidate)
      }
    }

    if (candidates.length === 0) {
      evidenceMissing.push('declaration')
      diagnostics.push({
        code: 'declaration-missing',
        severity: 'info',
        message: `No matched rule in the snapshot declares ${property}. The computed value is still observed.`,
      })
    } else if (candidates.length > 1) {
      diagnostics.push({
        code: 'candidate-ambiguity',
        severity: 'info',
        message: `${candidates.length} candidates declare ${property}; this tool does not claim a unique winner.`,
      })
    }

    const selection = selectionEvidence(candidates)
    if (selection.sameValueSources) {
      diagnostics.push({
        code: 'same-value-sources',
        severity: 'info',
        message: `${selection.sameValueGroups.length} value group(s) have more than one candidate source.`,
      })
    }

    const variableNames = [...new Set(candidates.flatMap((item) => item.varRefs))].slice(
      0,
      MAX_VARIABLES,
    )
    const variables = await readVariables(page, {
      selector: sourceSelector,
      probeSelector: probeDef?.selector ?? null,
      pseudo: options.pseudo,
      names: variableNames,
    })
    for (const variable of variables) {
      if (!variable.resolved) {
        evidenceMissing.push('custom-property-value')
        diagnostics.push({
          code: 'custom-property-empty',
          severity: 'warning',
          message: `${variable.name} is referenced by a candidate but has no computed value here.`,
        })
      }
    }

    const stylesheets = []
    const seenSheets = new Set()
    for (const candidate of candidates) {
      const sheet = candidate.styleSheet
      const key = sheet?.id ?? `${sheet?.sourceKind}:${sheet?.contentHash ?? ''}`
      if (!key || seenSheets.has(key)) continue
      seenSheets.add(key)
      stylesheets.push(sheet)
    }

    const sourceMissing =
      diagnostics.some((item) => item.code === 'stylesheet-identity-missing') ||
      diagnostics.some((item) => item.code === 'stylesheet-text-unavailable') ||
      diagnostics.some((item) => item.code === 'source-range-unavailable')
    const status = !cdp || !matchedStyles ? 'unsupported' : sourceMissing ? 'partial' : 'ok'

    return {
      version: CSS_TRACE_VERSION,
      kind: 'css-trace',
      status,
      readOnly: true,
      generatedAt: new Date().toISOString(),
      browser: { name: 'chromium', version: browser.version() },
      siteId,
      side,
      origin,
      url,
      route: routeName,
      routePath: route.path,
      viewport: { name: viewport.name, width: viewport.width, height: viewport.height },
      state: stateName,
      action,
      section: {
        id: section.id,
        cloneSelector: section.selector ?? null,
        targetSelector: section.targetSelector ?? null,
        sourceSelector,
        selectorSource:
          side === 'target'
            ? section.targetSelector
              ? 'targetSelector'
              : 'clone-selector'
            : 'clone-selector',
        probe: probeDef ? { id: probeDef.id, selector: probeDef.selector } : null,
      },
      node: {
        kind: probeDef ? 'probe' : 'section',
        selector: sourceSelector,
        matched: 1,
        ...node.node,
      },
      pseudo: options.pseudo
        ? {
            name: options.pseudo.name,
            selector: options.pseudo.selector,
            cdpType: options.pseudo.cdpType,
            legacy: options.pseudo.legacy,
          }
        : null,
      property,
      computed: {
        property,
        value: computed.value,
        priority: computed.priority ?? '',
        ...(computed.content != null ? { content: computed.content } : {}),
      },
      variables,
      matched: {
        available: Boolean(matchedStyles),
        candidateCount: candidates.length,
        omittedCandidates,
        candidates,
        stylesheets,
        selection,
        evidenceMissing: [...new Set(evidenceMissing)],
      },
      diagnostics: diagnostics.slice(0, MAX_DIAGNOSTICS),
    }
  } finally {
    await page.close()
  }
}

export function buildTraceFailure({ error, options = null }) {
  const traceError =
    error instanceof CssTraceError
      ? error
      : new CssTraceError('trace-failed', error?.message ?? String(error))
  return {
    version: CSS_TRACE_VERSION,
    kind: 'css-trace',
    status: 'error',
    readOnly: true,
    generatedAt: new Date().toISOString(),
    ...(options
      ? {
          siteId: options.siteId ?? null,
          side: options.side ?? null,
          route: options.route ?? null,
          viewport: options.viewport ?? null,
          section: options.section ?? null,
          property: options.property ?? null,
        }
      : {}),
    diagnostics: [
      {
        code: traceError.code,
        severity: 'error',
        message: traceError.message,
        ...(isObject(traceError.details) ? { details: traceError.details } : {}),
      },
    ],
  }
}
