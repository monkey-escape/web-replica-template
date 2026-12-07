import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { repoRoot } from './paths.js'

export const DEFAULT_SEMANTIC_STATE = 'default'
export const SEMANTIC_STATE_ACTION = 'click'

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const COMPOSITION_STAGE = 'composition'

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textHash(value) {
  return createHash('sha256')
    .update(String(value ?? ''))
    .digest('hex')
}

function trimText(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

function assertSlug(value, label) {
  if (typeof value !== 'string' || !SLUG.test(value)) {
    throw new Error(`${label} must be a lowercase slug (letters, digits, single hyphens).`)
  }
  return value
}

function normalizeViewports(value) {
  if (value == null) return undefined
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !SLUG.test(item))) {
    throw new Error('semanticState.viewports must be an array of lowercase viewport slugs.')
  }
  return [...new Set(value)]
}

function normalizeExpect(value, label) {
  if (typeof value === 'string' && value.trim()) return { selector: value.trim(), visible: true }
  if (!isObject(value) || typeof value.selector !== 'string' || !value.selector.trim()) {
    throw new Error(`${label}.expect needs a non-empty selector.`)
  }
  const expect = { selector: value.selector.trim(), visible: value.visible !== false }
  if (value.includes != null) {
    if (typeof value.includes !== 'string')
      throw new Error(`${label}.expect.includes must be a string.`)
    expect.includes = value.includes
  }
  return expect
}

function normalizeSide(value, label) {
  if (!isObject(value)) throw new Error(`${label} needs a selector and an expect condition.`)
  const selector = typeof value.selector === 'string' ? value.selector.trim() : ''
  if (!selector) throw new Error(`${label}.selector must be a non-empty string.`)
  const expect = normalizeExpect(value.expect ?? value.expectSelector, label)
  return { selector, expect }
}

export function normalizeSemanticState(value) {
  if (value == null) return null
  if (!isObject(value)) throw new Error('route.semanticState must be an object.')
  const name = assertSlug(value.name, 'semanticState.name')
  if (name === DEFAULT_SEMANTIC_STATE) {
    throw new Error('semanticState.name "default" is reserved for the pre-interaction evidence.')
  }
  const action = value.action ?? SEMANTIC_STATE_ACTION
  if (action !== SEMANTIC_STATE_ACTION) {
    throw new Error(`semanticState.action "${action}" is unsupported; only "click" is supported.`)
  }
  if (value.disclosure != null && typeof value.disclosure !== 'boolean') {
    throw new Error('semanticState.disclosure must be a boolean when provided.')
  }
  return {
    name,
    action,
    viewports: normalizeViewports(value.viewports),
    ...(typeof value.disclosure === 'boolean' ? { disclosure: value.disclosure } : {}),
    target: normalizeSide(value.target, 'semanticState.target'),
    local: normalizeSide(value.local, 'semanticState.local'),
  }
}

export function semanticDomEnabled(profile, route) {
  const config = profile?.semanticDom
  const enabled = config === true || (isObject(config) && config.enabled === true)
  if (!enabled) return false
  if (isObject(config) && Array.isArray(config.routes) && !config.routes.includes(route?.name)) {
    return false
  }
  if (route?.semanticDom === false) return false
  return true
}

export function semanticStatesForRoute(profile, route) {
  if (!semanticDomEnabled(profile, route)) return []
  const state = normalizeSemanticState(route?.semanticState)
  const states = [
    { name: DEFAULT_SEMANTIC_STATE, action: null, viewports: undefined, target: null, local: null },
  ]
  if (state) states.push(state)
  return states
}

export function semanticStateApplies(state, viewportName) {
  return !state?.viewports || state.viewports.length === 0 || state.viewports.includes(viewportName)
}

export function semanticStatesForViewport(profile, route, viewportName) {
  return semanticStatesForRoute(profile, route).filter((state) =>
    semanticStateApplies(state, viewportName),
  )
}

export function semanticsPath(siteId, routeName, viewportName, stateName, root = repoRoot) {
  assertSlug(siteId, 'site id')
  assertSlug(routeName, 'route name')
  assertSlug(viewportName, 'viewport name')
  assertSlug(stateName, 'semantic state')
  return resolve(
    root,
    'fixtures/sites',
    siteId,
    'semantics',
    `${routeName}.${viewportName}.${stateName}.json`,
  )
}

export function loadSemanticsFixture(siteId, routeName, viewportName, stateName, root = repoRoot) {
  const file = semanticsPath(siteId, routeName, viewportName, stateName, root)
  if (!existsSync(file)) return { file, found: false, fixture: null, error: null }
  try {
    return { file, found: true, fixture: JSON.parse(readFileSync(file, 'utf8')), error: null }
  } catch (error) {
    return { file, found: true, fixture: null, error: error.message }
  }
}

export function semanticSelectors(section, viewportName) {
  const explicitMap = section?.targetSelectors
  const explicit =
    isObject(explicitMap) && typeof explicitMap[viewportName] === 'string'
      ? explicitMap[viewportName].trim()
      : null
  const target =
    explicit || (typeof section?.targetSelector === 'string' ? section.targetSelector.trim() : '')
  const local = typeof section?.selector === 'string' ? section.selector.trim() : ''
  return {
    target: target || local,
    local,
    targetSource: explicit ? 'targetSelectors' : target ? 'targetSelector' : 'clone-selector',
  }
}

function readQuoted(text) {
  if (!text.startsWith('"')) return { value: text, rest: '' }
  let escaped = false
  for (let index = 1; index < text.length; index += 1) {
    const character = text[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (character === '\\') {
      escaped = true
      continue
    }
    if (character === '"') {
      const literal = text.slice(0, index + 1)
      let value = literal.slice(1, -1)
      try {
        value = JSON.parse(literal)
      } catch {
        // 保留去掉引号后的原文。
      }
      return { value, rest: text.slice(index + 1) }
    }
  }
  return { value: text.slice(1), rest: '' }
}

function readStates(text) {
  let rest = text.trimStart()
  const states = []
  // Playwright 会把多个可访问状态写成连续的方括号分组，例如
  // `[disabled] [expanded] [pressed]`；逐组读取，避免只保留第一个。
  while (rest.startsWith('[')) {
    const end = rest.indexOf(']')
    if (end === -1) break
    states.push(
      ...rest
        .slice(1, end)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    )
    rest = rest.slice(end + 1).trimStart()
  }
  return { states, rest }
}

function parseNodeLine(body) {
  // Playwright ARIA 快照里的属性行（例如 /url）不是语义节点。
  if (body.startsWith('/')) return null
  const match = /^([a-z][a-z0-9-]*)/.exec(body)
  if (!match) return null
  const role = match[1]
  let rest = body.slice(role.length).trimStart()
  let name = null
  if (rest.startsWith('"')) {
    const quoted = readQuoted(rest)
    name = quoted.value
    rest = quoted.rest.trimStart()
  }
  const stateRead = readStates(rest)
  const states = [...new Set(stateRead.states)].sort()
  rest = stateRead.rest.trimStart()
  let value = null
  if (rest.startsWith(':')) {
    rest = rest.slice(1).trimStart()
    if (rest) value = rest.startsWith('"') ? readQuoted(rest).value : rest
  }
  return { role, name, states, text: value, children: [] }
}

export function parseAriaSnapshot(snapshot) {
  const roots = []
  const stack = []
  for (const line of String(snapshot ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    const indent = /^\s*/.exec(line)?.[0].length ?? 0
    const body = line.slice(indent).replace(/^-\s?/, '')
    const node = parseNodeLine(body)
    if (!node) continue
    const depth = Math.floor(indent / 2)
    while (stack.length > 0 && stack[stack.length - 1].depth >= depth) stack.pop()
    if (stack.length > 0) stack[stack.length - 1].node.children.push(node)
    else roots.push(node)
    stack.push({ depth, node })
  }
  return normalizeSemanticNodes(roots)
}

function normalizeSemanticNodes(nodes) {
  const out = []
  for (const node of nodes) {
    const normalized = {
      role: node.role,
      name: node.name == null ? null : trimText(node.name),
      states: [
        ...new Set((node.states ?? []).map((item) => trimText(item)).filter(Boolean)),
      ].sort(),
      text: node.text == null ? null : trimText(node.text),
      children: normalizeSemanticNodes(node.children ?? []),
    }
    if (normalized.text != null && normalized.role !== 'text') {
      // 把 role 行上的内联文本投影成子文本节点。这样按钮降级成 span 时，
      // 比较会在同一层看到 button -> text，而不是父容器文本变化。
      normalized.children.unshift({
        role: 'text',
        name: null,
        states: [],
        text: normalized.text,
        children: [],
      })
      normalized.text = null
    }
    const previous = out[out.length - 1]
    if (
      normalized.role === 'text' &&
      !normalized.name &&
      previous?.role === 'text' &&
      !previous.name
    ) {
      // 纯文本被无语义 wrapper 拆成多段时合并，避免包装层造成假差异。
      previous.text = trimText(`${previous.text ?? ''} ${normalized.text ?? ''}`)
      continue
    }
    out.push(normalized)
  }
  return out
}

export function flattenSemanticNodes(nodes, depth = 0, parentPath = []) {
  const flat = []
  ;(nodes ?? []).forEach((node, index) => {
    const path = [...parentPath, index]
    flat.push({
      role: node.role,
      name: node.name ?? null,
      text: node.text ?? null,
      states: [...(node.states ?? [])].sort(),
      depth,
      path: path.join('.'),
    })
    flat.push(...flattenSemanticNodes(node.children ?? [], depth + 1, path))
  })
  return flat
}

function semanticLabel(node) {
  const value = node.name ?? node.text ?? ''
  const states = node.states?.length ? ` [${node.states.join(',')}]` : ''
  return value ? `${node.role} "${value}"${states}` : `${node.role}${states}`
}

function sameStates(left, right) {
  const a = [...(left ?? [])].sort().join(',')
  const b = [...(right ?? [])].sort().join(',')
  return a === b
}

function sameSemantic(left, right) {
  return (
    left.role === right.role &&
    (left.name ?? '') === (right.name ?? '') &&
    (left.text ?? '') === (right.text ?? '') &&
    sameStates(left.states, right.states)
  )
}

function stateLevel(states) {
  return (states ?? []).find((item) => item.startsWith('level=')) ?? null
}

function findAhead(list, start, wanted, limit = 3) {
  const end = Math.min(list.length, start + limit)
  for (let index = start; index < end; index += 1) {
    if (sameSemantic(list[index], wanted)) return index
  }
  return -1
}

export function diffSemanticNodes(targetNodes, localNodes, options = {}) {
  const section = options.section ?? null
  const state = options.state ?? DEFAULT_SEMANTIC_STATE
  const stage = options.stage ?? COMPOSITION_STAGE
  const failures = []
  const push = (kind, item, extra = {}) => {
    if (failures.length >= 20) return
    failures.push({
      kind,
      key: 'semantics',
      section,
      state,
      stage,
      item,
      ...extra,
    })
  }
  const target = flattenSemanticNodes(targetNodes)
  const local = flattenSemanticNodes(localNodes)
  let targetIndex = 0
  let localIndex = 0

  while (targetIndex < target.length || localIndex < local.length) {
    if (targetIndex >= target.length) {
      const node = local[localIndex]
      push('semantic-node-extra', `unexpected ${semanticLabel(node)} at node ${node.path}`, {
        node,
      })
      localIndex += 1
      continue
    }
    if (localIndex >= local.length) {
      const node = target[targetIndex]
      push('semantic-node-missing', `missing ${semanticLabel(node)} at node ${node.path}`, { node })
      targetIndex += 1
      continue
    }
    const expected = target[targetIndex]
    const actual = local[localIndex]
    if (sameSemantic(expected, actual) && expected.depth === actual.depth) {
      targetIndex += 1
      localIndex += 1
      continue
    }
    if (sameSemantic(expected, actual) && expected.depth !== actual.depth) {
      push(
        'semantic-order',
        `${semanticLabel(expected)} at node ${expected.path} expected depth ${expected.depth}, got ${actual.depth}`,
        { node: expected, expected: expected.depth, got: actual.depth },
      )
      targetIndex += 1
      localIndex += 1
      continue
    }

    const localMatch = findAhead(local, localIndex + 1, expected)
    const targetMatch = findAhead(target, targetIndex + 1, actual)
    if (
      localMatch !== -1 &&
      (targetMatch === -1 || localMatch - localIndex <= targetMatch - targetIndex)
    ) {
      for (let index = localIndex; index < localMatch; index += 1) {
        const node = local[index]
        push('semantic-node-extra', `unexpected ${semanticLabel(node)} at node ${node.path}`, {
          node,
        })
      }
      localIndex = localMatch
      continue
    }
    if (targetMatch !== -1) {
      for (let index = targetIndex; index < targetMatch; index += 1) {
        const node = target[index]
        push('semantic-node-missing', `missing ${semanticLabel(node)} at node ${node.path}`, {
          node,
        })
      }
      targetIndex = targetMatch
      continue
    }

    if (expected.role !== actual.role) {
      push(
        'semantic-role',
        `node ${expected.path} expected ${semanticLabel(expected)}, got ${semanticLabel(actual)}`,
        { node: expected, expected: semanticLabel(expected), got: semanticLabel(actual) },
      )
    } else if ((expected.name ?? '') !== (actual.name ?? '')) {
      push(
        'semantic-name',
        `node ${expected.path} ${expected.role} expected name "${expected.name ?? ''}", got "${actual.name ?? ''}"`,
        { node: expected, expected: expected.name, got: actual.name },
      )
    } else if ((expected.text ?? '') !== (actual.text ?? '')) {
      push(
        'semantic-text',
        `node ${expected.path} expected text "${expected.text ?? ''}", got "${actual.text ?? ''}"`,
        { node: expected, expected: expected.text, got: actual.text },
      )
    } else {
      const expectedLevel = stateLevel(expected.states)
      const actualLevel = stateLevel(actual.states)
      if (expectedLevel !== actualLevel) {
        push(
          'semantic-level',
          `node ${expected.path} ${semanticLabel(expected)} expected ${expectedLevel ?? 'no heading level'}, got ${actualLevel ?? 'no heading level'}`,
          { node: expected, expected: expectedLevel, got: actualLevel },
        )
      } else {
        push(
          'semantic-state',
          `node ${expected.path} ${semanticLabel(expected)} expected states [${expected.states.join(',')}], got [${actual.states.join(',')}]`,
          { node: expected, expected: expected.states, got: actual.states },
        )
      }
    }
    targetIndex += 1
    localIndex += 1
  }
  return failures
}

export async function captureSectionSemantics(page, section, viewportName, side = 'local') {
  const selectors = semanticSelectors(section, viewportName)
  const selector = side === 'target' ? selectors.target : selectors.local
  const base = {
    id: section?.id ?? null,
    selector: section?.selector ?? null,
    sourceSelector: selector || null,
    strategy: side === 'target' ? selectors.targetSource : 'clone-selector',
    status: 'missing',
    count: 0,
    visible: false,
  }
  if (!section?.id || !selector) {
    return { ...base, status: 'error', error: 'section has no usable semantic selector' }
  }
  let locator
  try {
    locator = page.locator(selector)
  } catch (error) {
    return { ...base, status: 'error', error: error.message }
  }
  let count
  try {
    count = await locator.count()
  } catch (error) {
    return { ...base, status: 'error', error: error.message }
  }
  if (count === 0) return { ...base, count, status: 'missing' }
  if (count > 1) return { ...base, count, status: 'ambiguous' }
  let visible
  try {
    visible = await locator.isVisible()
  } catch (error) {
    return { ...base, count, status: 'error', error: error.message }
  }
  if (!visible) return { ...base, count, status: 'hidden' }
  let snapshot
  try {
    snapshot = await locator.ariaSnapshot()
  } catch (error) {
    return { ...base, count, status: 'error', visible, error: error.message }
  }
  return {
    ...base,
    count,
    status: 'visible',
    visible: true,
    snapshot,
    snapshotHash: textHash(snapshot),
    nodes: parseAriaSnapshot(snapshot),
  }
}

export async function captureSemanticSections(page, planned, viewportName, side = 'local') {
  const sections = {}
  for (const section of planned ?? []) {
    sections[section.id] = await captureSectionSemantics(page, section, viewportName, side)
  }
  return sections
}

function normalizeUrl(value) {
  const url = new URL(value)
  url.hash = ''
  return url.toString()
}

function urlChanged(beforeUrl, afterUrl) {
  try {
    return normalizeUrl(beforeUrl) !== normalizeUrl(afterUrl)
  } catch {
    return beforeUrl !== afterUrl
  }
}

async function readSemanticExpect(page, expect) {
  let count
  try {
    count = await page.locator(expect.selector).count()
  } catch (error) {
    return { ok: false, reason: 'invalid-expect', message: error.message }
  }
  if (count > 1) return { ok: false, reason: 'ambiguous-expect', count }
  if (count === 0) return { ok: false, reason: 'expect-missing', count }
  const locator = page.locator(expect.selector)
  const visible = await locator.isVisible()
  const wantVisible = expect.visible !== false
  if (wantVisible !== visible) {
    return { ok: false, reason: visible ? 'unexpectedly-visible' : 'not-visible', count, visible }
  }
  if (expect.includes != null) {
    const text = trimText(await locator.innerText().catch(() => ''))
    if (!text.includes(expect.includes)) {
      return { ok: false, reason: 'text-mismatch', count, visible, text }
    }
  }
  return { ok: true, count, visible }
}

async function waitForSemanticExpect(page, expect, timeout) {
  const deadline = Date.now() + timeout
  let last = { ok: false, reason: 'timeout', count: 0 }
  while (Date.now() <= deadline) {
    const read = await readSemanticExpect(page, expect)
    if (read.ok || read.reason === 'ambiguous-expect' || read.reason === 'invalid-expect') {
      return read
    }
    last = read
    await page.waitForTimeout(100)
  }
  return last
}

async function installReadOnlyGuard(page) {
  const blocked = []
  // 纯客户端约定：动作期间该 context 的任何网络请求都算越界，GET 与导航也不例外。
  const handler = async (route) => {
    const request = route.request()
    blocked.push({
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
      navigation: request.isNavigationRequest(),
    })
    await route.abort('blockedbyclient')
  }
  await page.context().route('**/*', handler)
  return {
    blocked,
    dispose: () => page.context().unroute('**/*', handler),
  }
}

async function readAriaExpanded(page, selector) {
  let count
  try {
    count = await page.locator(selector).count()
  } catch (error) {
    return {
      ok: false,
      reason: 'invalid-control',
      count: 0,
      actual: null,
      present: false,
      message: error.message,
    }
  }
  if (count === 0)
    return { ok: false, reason: 'control-missing', count, actual: null, present: false }
  if (count > 1)
    return { ok: false, reason: 'control-ambiguous', count, actual: null, present: false }
  let raw
  try {
    raw = await page.locator(selector).getAttribute('aria-expanded')
  } catch (error) {
    return {
      ok: false,
      reason: 'invalid-control',
      count,
      actual: null,
      present: false,
      message: error.message,
    }
  }
  return {
    ok: true,
    count,
    actual: raw == null ? null : raw.trim().toLowerCase(),
    present: raw != null,
  }
}

async function readPanelClosed(page, selector) {
  let count
  try {
    count = await page.locator(selector).count()
  } catch (error) {
    return { ok: false, reason: 'panel-error', count: 0, visible: false, message: error.message }
  }
  if (count > 1) return { ok: false, reason: 'ambiguous-expect', count, visible: false }
  if (count === 0) return { ok: true, count, visible: false, removed: true }
  let visible
  try {
    visible = await page.locator(selector).isVisible()
  } catch (error) {
    return { ok: false, reason: 'panel-error', count, visible: false, message: error.message }
  }
  if (visible) return { ok: false, reason: 'still-visible', count, visible: true }
  return { ok: true, count, visible: false, removed: false }
}

// 打开和收起共享同一个等待窗口：每轮先读 ARIA，再读面板，只有同一轮里两个条件都满足才算通过。
// 面板条件最后采样，避免“面板先变化、ARIA 稍后才变”的错时动画被误判为同时满足。
async function waitForDisclosureState(page, side, expectedAria, timeout, options = {}) {
  const deadline = Date.now() + timeout
  let last = { ok: false, reason: 'timeout', panel: null, aria: null, expected: expectedAria }
  while (Date.now() <= deadline) {
    const aria = await readAriaExpanded(page, side.selector)
    if (aria.reason === 'control-ambiguous' || aria.reason === 'invalid-control') {
      return { ...last, ok: false, reason: aria.reason, aria, expected: expectedAria }
    }
    const panel = options.text
      ? await readSemanticExpect(page, side.expect)
      : await readPanelClosed(page, side.expect.selector)
    if (
      panel.reason === 'ambiguous-expect' ||
      panel.reason === 'invalid-expect' ||
      panel.reason === 'panel-error'
    ) {
      return { ...last, ok: false, reason: panel.reason, panel, aria, expected: expectedAria }
    }
    if (panel.ok && aria.ok && aria.present && aria.actual === expectedAria) {
      return { ok: true, panel, aria, expected: expectedAria }
    }
    last = {
      ok: false,
      reason: panel.ok
        ? aria.present
          ? 'aria-expanded-mismatch'
          : 'aria-expanded-missing'
        : panel.reason,
      panel,
      aria,
      expected: expectedAria,
    }
    await page.waitForTimeout(100)
  }
  return last
}

async function clickSemanticControl(page, selector, timeout) {
  try {
    const locator = page.locator(selector)
    const count = await locator.count()
    if (count === 0) return { ok: false, reason: 'click-missing', count }
    if (count > 1) return { ok: false, reason: 'click-ambiguous', count }
    await locator.click({ timeout })
    return { ok: true, count }
  } catch (error) {
    return { ok: false, reason: 'click-failed', message: error.message }
  }
}

function expectedPanelText(expect, visible) {
  const base = visible
    ? `panel "${expect.selector}" visible`
    : `panel "${expect.selector}" hidden or removed`
  return visible && expect.includes != null ? `${base} containing "${expect.includes}"` : base
}

function expectedTriggerText(selector, value) {
  return `controller "${selector}" aria-expanded="${value}"`
}

function panelActualText(result) {
  if (result?.message) return result.message
  if (!result) return 'no panel observation'
  if (result.removed) return 'panel removed (0 nodes)'
  if (result.count > 1) return `panel selector matched ${result.count} nodes`
  if (result.count === 0) return 'panel missing (0 nodes)'
  const text = result.text == null ? '' : ` with text "${result.text}"`
  return `panel ${result.visible ? 'visible' : 'hidden'}${text}`
}

function triggerActualText(result) {
  if (result?.message) return result.message
  if (!result) return 'no aria observation'
  if (result.count > 1) return `controller selector matched ${result.count} nodes`
  if (result.count === 0) return 'controller missing (0 nodes)'
  return result.present === false || result.actual == null
    ? 'controller aria-expanded missing'
    : `controller aria-expanded="${result.actual}"`
}

function disclosureFailure(phase, reason, expected, actual, extra = {}) {
  return {
    ok: false,
    phase,
    reason,
    expected,
    actual,
    message: `${reason}; expected ${expected}; got ${actual}`,
    ...extra,
  }
}

function blockedText(blocked) {
  return blocked.map((item) => `${item.method} ${item.url}`).join(', ')
}

export async function performSemanticClick(page, side, options = {}) {
  const timeout = options.timeout ?? 4000
  const readOnly = options.readOnly === true
  if (!side?.selector || !side?.expect?.selector) {
    return { ok: false, reason: 'missing-selector', blocked: [] }
  }
  const beforeUrl = page.url()
  let guard = null
  if (readOnly) guard = await installReadOnlyGuard(page)
  const blocked = guard?.blocked ?? []
  try {
    const clickLocator = page.locator(side.selector)
    const clickCount = await clickLocator.count()
    if (clickCount === 0) {
      return {
        ok: false,
        reason: 'click-missing',
        beforeUrl,
        afterUrl: page.url(),
        blocked: [...blocked],
      }
    }
    if (clickCount > 1) {
      return {
        ok: false,
        reason: 'click-ambiguous',
        count: clickCount,
        beforeUrl,
        afterUrl: page.url(),
        blocked: [...blocked],
      }
    }
    await clickLocator.click({ timeout })
    const expected = await waitForSemanticExpect(page, side.expect, timeout)
    if (readOnly) {
      // 拦截回调可能比点击晚一拍，给已经发出的请求一个被记录的机会。
      await page.waitForTimeout(100)
    }
    const afterUrl = page.url()
    const navigated = urlChanged(beforeUrl, afterUrl)
    if (!expected.ok) {
      return {
        ok: false,
        reason: expected.reason,
        expected,
        beforeUrl,
        afterUrl,
        navigated,
        blocked: [...blocked],
      }
    }
    if (navigated) {
      return { ok: false, reason: 'navigation', beforeUrl, afterUrl, blocked: [...blocked] }
    }
    if (blocked.length > 0) {
      return { ok: false, reason: 'blocked-request', beforeUrl, afterUrl, blocked: [...blocked] }
    }
    return { ok: true, beforeUrl, afterUrl, navigated: false, blocked: [] }
  } catch (error) {
    return {
      ok: false,
      reason: 'click-failed',
      message: error.message,
      beforeUrl,
      afterUrl: page.url(),
      blocked: [...blocked],
    }
  } finally {
    if (guard) await guard.dispose()
  }
}

export async function semanticDisclosureEnabled(page, state) {
  if (!state || state.name === DEFAULT_SEMANTIC_STATE) return false
  if (typeof state.disclosure === 'boolean') return state.disclosure
  if (state.local?.expect?.visible === false) return false
  if (!state.local?.selector) return false
  // 旧 profile 没有声明 disclosure 时，只有本地触发器一开始就写了该属性才升级为往返验收。
  const trigger = await readAriaExpanded(page, state.local.selector)
  return trigger.ok && trigger.present
}

export async function performSemanticDisclosure(page, side, options = {}) {
  const timeout = options.timeout ?? 4000
  const readOnly = options.readOnly === true
  if (!side?.selector || !side?.expect?.selector) {
    return disclosureFailure('open', 'missing-selector', 'a trigger and panel selector', 'none', {
      blocked: [],
    })
  }
  const beforeUrl = page.url()
  let guard = null
  let phase = 'open'
  let opened = null
  try {
    if (readOnly) guard = await installReadOnlyGuard(page)
    const blocked = guard?.blocked ?? []
    const openExpected = `${expectedPanelText(side.expect, true)} and ${expectedTriggerText(side.selector, 'true')}`
    const closeExpected = `${expectedPanelText(side.expect, false)} and ${expectedTriggerText(side.selector, 'false')}`

    // 往返验收从关闭态开始；歧义面板直接失败，不能挑第一个。
    const initial = await readPanelClosed(page, side.expect.selector)
    if (!initial.ok) {
      const reason =
        initial.reason === 'ambiguous-expect'
          ? 'panel-initially-ambiguous'
          : initial.reason === 'panel-error'
            ? 'panel-initially-error'
            : 'panel-initially-open'
      return disclosureFailure(
        'open',
        reason,
        expectedPanelText(side.expect, false),
        panelActualText(initial),
        { beforeUrl, afterUrl: page.url(), blocked: [...blocked], expectedState: initial },
      )
    }

    const openClick = await clickSemanticControl(page, side.selector, timeout)
    if (!openClick.ok) {
      return disclosureFailure(
        'open',
        openClick.reason,
        openExpected,
        triggerActualText(openClick),
        {
          beforeUrl,
          afterUrl: page.url(),
          blocked: [...blocked],
        },
      )
    }
    const openState = await waitForDisclosureState(page, side, 'true', timeout, { text: true })
    if (!openState.ok) {
      return disclosureFailure(
        'open',
        openState.reason,
        openExpected,
        `${panelActualText(openState.panel)}; ${triggerActualText(openState.aria)}`,
        { beforeUrl, afterUrl: page.url(), blocked: [...blocked], actualState: openState },
      )
    }
    const openAria = openState.aria
    if (readOnly) {
      // 拦截回调可能比点击晚一拍，给已经发出的请求一个被记录的机会。
      await page.waitForTimeout(100)
    }
    const openUrl = page.url()
    if (urlChanged(beforeUrl, openUrl)) {
      return disclosureFailure(
        'open',
        'navigation',
        openExpected,
        `navigated from ${beforeUrl} to ${openUrl}`,
        { beforeUrl, afterUrl: openUrl, navigated: true, blocked: [...blocked] },
      )
    }
    const openBlocked = [...blocked]
    if (openBlocked.length > 0) {
      return disclosureFailure(
        'open',
        'blocked-request',
        openExpected,
        `blocked ${blockedText(openBlocked)}`,
        { beforeUrl, afterUrl: openUrl, blocked: openBlocked },
      )
    }

    // 打开态证据必须在第二次点击前采集；收起失败时原样带回。
    let evidence = null
    try {
      evidence = options.onOpened ? await options.onOpened() : null
    } catch (error) {
      return disclosureFailure('open', 'evidence-failed', openExpected, error.message, {
        beforeUrl,
        afterUrl: openUrl,
        blocked: openBlocked,
      })
    }
    opened = {
      phase: 'open',
      url: openUrl,
      ariaExpanded: openAria.actual,
      blockedRequests: openBlocked,
      evidence,
    }

    phase = 'collapse'
    const beforeCloseUrl = openUrl
    const closeClick = await clickSemanticControl(page, side.selector, timeout)
    if (!closeClick.ok) {
      return disclosureFailure(
        'collapse',
        closeClick.reason,
        closeExpected,
        triggerActualText(closeClick),
        { beforeUrl, afterUrl: page.url(), blocked: [...blocked], open: opened },
      )
    }
    const closeState = await waitForDisclosureState(page, side, 'false', timeout)
    if (!closeState.ok) {
      return disclosureFailure(
        'collapse',
        closeState.reason,
        closeExpected,
        `${panelActualText(closeState.panel)}; ${triggerActualText(closeState.aria)}`,
        {
          beforeUrl,
          afterUrl: page.url(),
          blocked: [...blocked],
          actualState: closeState,
          open: opened,
        },
      )
    }
    if (readOnly) await page.waitForTimeout(100)
    const afterUrl = page.url()
    if (urlChanged(beforeCloseUrl, afterUrl)) {
      return disclosureFailure(
        'collapse',
        'navigation',
        closeExpected,
        `navigated from ${beforeCloseUrl} to ${afterUrl}`,
        { beforeUrl, afterUrl, navigated: true, blocked: [...blocked], open: opened },
      )
    }
    const closeBlocked = blocked.slice(openBlocked.length)
    if (closeBlocked.length > 0) {
      return disclosureFailure(
        'collapse',
        'blocked-request',
        closeExpected,
        `blocked ${blockedText(closeBlocked)}`,
        { beforeUrl, afterUrl, blocked: [...blocked], open: opened },
      )
    }
    return {
      ok: true,
      phase: 'complete',
      beforeUrl,
      afterUrl,
      navigated: false,
      blocked: [...blocked],
      open: opened,
    }
  } catch (error) {
    return disclosureFailure(
      phase,
      'click-failed',
      'the disclosure sequence to finish',
      error.message,
      {
        beforeUrl,
        afterUrl: page.url(),
        blocked: [...(guard?.blocked ?? [])],
        ...(opened ? { open: opened } : {}),
      },
    )
  } finally {
    if (guard) await guard.dispose()
  }
}

function evidenceLists(sections) {
  const missing = []
  const ambiguous = []
  const hidden = []
  const errors = []
  for (const [id, entry] of Object.entries(sections)) {
    if (entry.status === 'missing') missing.push(id)
    else if (entry.status === 'ambiguous') ambiguous.push(id)
    else if (entry.status === 'hidden') hidden.push(id)
    else if (entry.status === 'error') errors.push({ id, message: entry.error ?? 'unknown' })
  }
  return { missing, ambiguous, hidden, errors }
}

export function buildSemanticsFixture({
  siteId,
  origin,
  route,
  viewport,
  state,
  sections,
  action = null,
  capturedAt = new Date().toISOString(),
}) {
  const lists = evidenceLists(sections)
  const sectionsHash = textHash(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(sections).map(([id, entry]) => [
          id,
          { status: entry.status, snapshotHash: entry.snapshotHash ?? null },
        ]),
      ),
    ),
  )
  return {
    version: 1,
    source: 'target',
    siteId,
    origin,
    route,
    viewport: viewport
      ? { name: viewport.name, width: viewport.width, height: viewport.height }
      : null,
    state: state?.name ?? DEFAULT_SEMANTIC_STATE,
    beforeState:
      state?.name && state.name !== DEFAULT_SEMANTIC_STATE ? DEFAULT_SEMANTIC_STATE : null,
    action,
    capturedAt,
    sectionsHash,
    sections,
    ...lists,
  }
}

export async function captureTargetSemantics(page, options) {
  const { siteId, origin, route, viewport, sections, state } = options
  let action = null
  if (state.name !== DEFAULT_SEMANTIC_STATE) {
    const result = await performSemanticClick(page, state.target, { readOnly: true })
    if (!result.ok) {
      const error = new Error(
        `semantic state "${state.name}" could not open on the target: ${result.reason}${result.message ? ` (${result.message})` : ''}`,
      )
      error.semanticAction = result
      throw error
    }
    action = {
      kind: SEMANTIC_STATE_ACTION,
      side: 'target',
      selector: state.target.selector,
      expect: state.target.expect,
      beforeUrl: result.beforeUrl,
      afterUrl: result.afterUrl,
      blockedRequests: result.blocked,
    }
  }
  const captured = await captureSemanticSections(page, sections, viewport.name, 'target')
  return buildSemanticsFixture({
    siteId,
    origin,
    route,
    viewport,
    state,
    sections: captured,
    action,
  })
}

export function compareSemanticFixture({
  fixture,
  planned,
  local,
  siteId,
  route,
  viewport,
  state,
  stage,
}) {
  const failures = []
  const sections = []
  const stateName = state ?? DEFAULT_SEMANTIC_STATE
  const sectionStage = stage ?? COMPOSITION_STAGE
  const push = (kind, item, extra = {}) => {
    failures.push({
      kind,
      key: 'semantics',
      state: stateName,
      stage: sectionStage,
      item,
      ...extra,
    })
  }
  if (!fixture) {
    push('semantic-evidence-missing', `no target semantic evidence for state "${stateName}"`)
    return { failures, sections }
  }
  if (fixture.source !== 'target') {
    push(
      'semantic-evidence-source',
      `semantic evidence is "${fixture.source ?? 'unknown'}", not target`,
    )
  }
  if (fixture.state !== stateName) {
    push(
      'semantic-evidence-state',
      `semantic evidence is for state "${fixture.state ?? 'unknown'}", not "${stateName}"`,
    )
  }
  if (fixture.siteId != null && fixture.siteId !== siteId) {
    push(
      'semantic-evidence-site',
      `semantic evidence is for site "${fixture.siteId}", not "${siteId ?? 'unknown'}"`,
    )
  }
  if (fixture.route != null && fixture.route !== route) {
    push(
      'semantic-evidence-route',
      `semantic evidence is for route "${fixture.route}", not "${route ?? 'unknown'}"`,
    )
  }
  if (fixture.viewport?.name != null && fixture.viewport.name !== viewport) {
    push(
      'semantic-evidence-viewport',
      `semantic evidence is for viewport "${fixture.viewport.name}", not "${viewport ?? 'unknown'}"`,
    )
  }
  for (const section of planned ?? []) {
    const id = section.id
    const expected = fixture.sections?.[id]
    if (!expected) {
      push('semantic-evidence-missing', `no target semantic evidence for section "${id}"`, {
        section: id,
      })
      sections.push({
        id,
        pass: false,
        score: 0,
        reason: 'semantic-evidence-missing',
        stage: sectionStage,
        state: stateName,
        failures: failures.filter((item) => item.section === id),
      })
      continue
    }
    if (expected.status === 'hidden') {
      // 只检查目标上可见的既有区块；目标隐藏时没有可对比的语义。
      continue
    }
    if (expected.status !== 'visible') {
      const kind =
        expected.status === 'ambiguous'
          ? 'semantic-target-ambiguous'
          : expected.status === 'error'
            ? 'semantic-target-error'
            : 'semantic-target-missing'
      const detail =
        expected.status === 'ambiguous'
          ? `target selector "${expected.sourceSelector}" matched ${expected.count} nodes`
          : expected.status === 'error'
            ? `target selector "${expected.sourceSelector}" failed: ${expected.error}`
            : `target selector "${expected.sourceSelector}" matched no nodes`
      push(kind, `section "${id}": ${detail}`, { section: id })
      sections.push({
        id,
        pass: false,
        score: 0,
        reason: kind,
        stage: sectionStage,
        state: stateName,
        failures: failures.filter((item) => item.section === id),
      })
      continue
    }
    const actual = local?.[id]
    if (!actual) {
      push('semantic-local-missing', `section "${id}" was not captured from the local page`, {
        section: id,
      })
    } else if (actual.status === 'missing') {
      push(
        'semantic-missing',
        `section "${id}": local selector "${actual.sourceSelector}" matched no nodes`,
        { section: id },
      )
    } else if (actual.status === 'ambiguous') {
      push(
        'semantic-ambiguous',
        `section "${id}": local selector "${actual.sourceSelector}" matched ${actual.count} nodes`,
        { section: id },
      )
    } else if (actual.status === 'error') {
      push(
        'semantic-error',
        `section "${id}": local selector "${actual.sourceSelector}" failed: ${actual.error}`,
        { section: id },
      )
    } else if (actual.status === 'hidden') {
      push(
        'semantic-hidden',
        `section "${id}": target is visible but local selector "${actual.sourceSelector}" is hidden`,
        { section: id },
      )
    } else {
      const expectedNodes = Array.isArray(expected.nodes)
        ? expected.nodes
        : parseAriaSnapshot(expected.snapshot ?? '')
      const actualNodes = Array.isArray(actual.nodes)
        ? actual.nodes
        : parseAriaSnapshot(actual.snapshot ?? '')
      const diff = diffSemanticNodes(expectedNodes, actualNodes, {
        section: id,
        state: stateName,
        stage: sectionStage,
      })
      failures.push(...diff)
    }
    const sectionFailures = failures.filter((item) => item.section === id)
    sections.push({
      id,
      pass: sectionFailures.length === 0,
      score: sectionFailures.length === 0 ? 1 : 0,
      reason: sectionFailures.length === 0 ? 'match' : sectionFailures[0].kind,
      stage: sectionStage,
      state: stateName,
      failures: sectionFailures,
    })
  }
  return { failures, sections }
}
