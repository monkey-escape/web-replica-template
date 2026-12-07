import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { readApiMocksDecision } from './api-capture.js'
import {
  evaluateComponentInventory,
  notRequiredComponentInventory,
  readComponentInventory,
} from './components.js'
import { assertSiteId, repoRoot } from './paths.js'
import { loadProfile } from './profile.js'
import { evaluateRouteCoverage, readRouteInventory } from './routes.js'
import { auditRuntimeClosure } from './runtime-closure.js'

const ANALYSIS_FILES = [
  'analysis/overview.md',
  'analysis/tokens.json',
  'analysis/components.md',
  'analysis/interactions.md',
  'analysis/screenshots/README.md',
  'assets/README.md',
]

const OVERVIEW_MARKERS = ['screenshot', 'structure', 'component', 'interaction', 'token']

function trapSection(markdown) {
  const marker = /^## Active traps\s*$/m
  const match = marker.exec(markdown)
  if (!match) return markdown
  return markdown.slice(match.index + match[0].length)
}

export function activeTrapIds(markdown) {
  const section = trapSection(markdown)
  const ids = []
  const seen = new Set()

  const add = (id, status) => {
    if (id && status === 'active' && !seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }

  for (const block of section.matchAll(/```ya?ml\n([\s\S]*?)```/g)) {
    const body = block[1]
    add(body.match(/^id:\s*(\S+)\s*$/m)?.[1], body.match(/^status:\s*(\S+)\s*$/m)?.[1])
  }

  // promote-experience writes unfenced id: blocks under Active traps.
  for (const part of section.trim().split(/^(?=id:\s*trap-\d+)/m)) {
    const text = part.trim()
    add(text.match(/^id:\s*(trap-\d+)/)?.[1], text.match(/^status:\s*(\S+)\s*$/m)?.[1])
  }

  return ids
}

export function nextTrapId(markdown) {
  const numbers = [...markdown.matchAll(/^id:\s*trap-(\d+)\s*$/gm)].map((match) => Number(match[1]))
  const next = numbers.length === 0 ? 1 : Math.max(...numbers) + 1
  return `trap-${String(next).padStart(4, '0')}`
}

function nonEmpty(file) {
  if (!existsSync(file)) return false
  return statSync(file).size > 0
}

const SHARED_NONE = /shared-components:\s*none\b/i
const SHARED_PENDING = /shared-components:\s*pending\b/i
const SHARED_HEADING = /^#{1,3}\s*(shared(?:\s+components?)?|共用(?:组件)?|共享(?:组件)?)\s*$/im
const COMPONENT_TOKEN = /data-component|`[a-z0-9]+(?:-[a-z0-9]+)+`/i
const ROUTE_TOKEN = /`\/[^`]*`|routes?\s*:|出现在|全站|\/about|\/catalog|\s\/(?:\s|$)/i

function sectionAfterHeading(markdown, heading) {
  const match = heading.exec(markdown)
  if (!match) return ''
  const start = match.index + match[0].length
  const rest = markdown.slice(start)
  const next = rest.search(/^#{1,3}\s+/m)
  return next === -1 ? rest : rest.slice(0, next)
}

export function checkComponentsDocument(markdown) {
  const errors = []
  const text = String(markdown ?? '').trim()
  if (text.length < 80) {
    errors.push(
      'analysis/components.md is a shell. Record shared vs page-specific components, or write "shared-components: none".',
    )
    return errors
  }
  if (SHARED_PENDING.test(text)) {
    errors.push(
      'analysis/components.md still says shared-component analysis is pending. Identify shared components and the routes they appear on before implementing pages.',
    )
    return errors
  }
  if (SHARED_NONE.test(text)) return errors
  const shared = sectionAfterHeading(text, SHARED_HEADING)
  const hasSharedList = /shared-components\s*:/i.test(text) && !SHARED_NONE.test(text)
  if (!shared && !hasSharedList) {
    errors.push(
      'analysis/components.md must have a Shared / 共用 section (or "shared-components: none"). Identify shared components before implementing route pages.',
    )
    return errors
  }
  const body = shared || text
  if (!COMPONENT_TOKEN.test(body)) {
    errors.push(
      'The Shared section must name at least one component (a data-component or kebab-case id).',
    )
  }
  if (!ROUTE_TOKEN.test(body) && !/routes?/i.test(body)) {
    errors.push('Shared components must record the routes they appear on.')
  }
  return errors
}

function uniqueIds(ids) {
  const seen = new Set()
  const result = []
  for (const id of ids) {
    if (!id || seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

/** 从 components.md 读出共用组件 id，供组件级门禁使用。 */
export function parseSharedComponentIds(markdown) {
  const text = String(markdown ?? '')
  if (SHARED_NONE.test(text)) return []
  const list = text.match(/shared-components:\s*(.+)\s*$/im)
  if (list) {
    const value = list[1].trim()
    if (!/^(none|pending)$/i.test(value)) {
      return uniqueIds(
        value
          .split(/[,，]/)
          .map((item) => item.trim().replace(/^[`'"]+|[`'"]+$/g, ''))
          .filter(Boolean),
      )
    }
  }
  const shared = sectionAfterHeading(text, SHARED_HEADING)
  if (!shared) return []
  const ids = []
  for (const match of shared.matchAll(/`([a-z0-9]+(?:-[a-z0-9]+)+)`/gi)) ids.push(match[1])
  return uniqueIds(ids)
}

export function checkApiMocksDocument(siteId, siteRoot) {
  const errors = []
  const manifestFile = resolve(siteRoot, 'api/manifest.json')
  if (!nonEmpty(manifestFile)) {
    errors.push(
      `Missing fixtures/sites/${siteId}/api/manifest.json. Capture public API responses with node scripts/capture-api.mjs --site ${siteId}, or record apiMocks: "none" if the public site has no data APIs.`,
    )
    return errors
  }
  try {
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
    const decision = readApiMocksDecision(manifest)
    if (decision.ok) return errors
    if (decision.reason === 'pending') {
      errors.push(
        `fixtures/sites/${siteId}/api/manifest.json still has apiMocks: "pending". Capture public JSON into api/ or set apiMocks: "none" if there are no public data APIs.`,
      )
    } else {
      errors.push(
        `fixtures/sites/${siteId}/api/manifest.json must list captured items or set apiMocks: "none".`,
      )
    }
  } catch (error) {
    errors.push(`fixtures/sites/${siteId}/api/manifest.json is not valid JSON. ${error.message}`)
  }
  return errors
}

function readJsonIfPresent(file) {
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function notRequiredCoverage() {
  return {
    status: 'not-required',
    required: false,
    applies: false,
    inventory: null,
    target: null,
    complete: null,
    discovered: [],
    accepted: [],
    uncovered: [],
    missing: [],
    unverified: [],
    profileUnverified: [],
    notFetched: [],
    excludedNotFetched: [],
    excluded: [],
    illegalExclusions: [],
    exclusionErrors: [],
    incomplete: [],
    unchecked: [],
    sitemap: null,
    targetMismatch: null,
  }
}

/**
 * 旧站点没有 routes.json 时保持兼容；一旦 profile 要求或清单已存在，
 * 就用当前 profile 复算覆盖，并和 check-gates / clone-loop 共用同一份裁定。
 */
function routeCoverageGate(siteId, root, errors) {
  const inventory = readRouteInventory(siteId, root)
  const profileFile = resolve(root, 'tests/parity/profiles', `${siteId}.json`)
  const rawProfile = readJsonIfPresent(profileFile)
  const required = rawProfile?.routeInventory === 'required'
  if (!inventory.found && !required) return notRequiredCoverage()

  const inventoryRelative = `fixtures/sites/${siteId}/routes.json`
  if (inventory.error) {
    errors.push(`Route inventory ${inventoryRelative} is not valid JSON. ${inventory.error}`)
    return {
      ...notRequiredCoverage(),
      status: 'invalid',
      required,
      applies: true,
      inventory: inventoryRelative,
    }
  }

  let profile
  try {
    profile = loadProfile(siteId, root)
  } catch (error) {
    errors.push(`Route coverage needs a valid parity profile. ${error.message}`)
    return {
      ...notRequiredCoverage(),
      status: 'invalid',
      required,
      applies: true,
      inventory: inventory.found ? inventoryRelative : null,
    }
  }

  const result = evaluateRouteCoverage({
    profile,
    inventory: inventory.found ? inventory.value : null,
    inventoryFile: inventoryRelative,
  })
  errors.push(...result.errors)
  return result.coverage
}

/**
 * 清单存在或 profile 要求 componentInventory 时，用当前 structure.json 复算消费者，
 * 并从路由入口跟随 include，确认声明的消费者真的引用同一份 partial。
 */
function componentInventoryGate(siteId, root, errors, { analysisOnly = false } = {}) {
  const inventory = readComponentInventory(siteId, root)
  const profileFile = resolve(root, 'tests/parity/profiles', `${siteId}.json`)
  const rawProfile = readJsonIfPresent(profileFile)
  const required = rawProfile?.componentInventory === 'required'
  if (!inventory.found && !required) return notRequiredComponentInventory(analysisOnly)

  const inventoryRelative = `fixtures/sites/${siteId}/components.json`
  if (inventory.error) {
    errors.push(`Component inventory ${inventoryRelative} is not valid JSON. ${inventory.error}`)
    return {
      ...notRequiredComponentInventory(analysisOnly),
      status: 'invalid',
      required,
      applies: true,
      inventory: inventoryRelative,
    }
  }

  let profile
  try {
    profile = loadProfile(siteId, root)
  } catch (error) {
    errors.push(`Component inventory needs a valid parity profile. ${error.message}`)
    return {
      ...notRequiredComponentInventory(analysisOnly),
      status: 'invalid',
      required,
      applies: true,
      inventory: inventory.found ? inventoryRelative : null,
    }
  }

  const result = evaluateComponentInventory({
    siteId,
    root,
    profile,
    inventory: inventory.found ? inventory.value : null,
    inventoryFile: inventory.found ? inventoryRelative : null,
    analysisOnly,
  })
  errors.push(...result.errors)
  return result.components
}

function hydrationGate(profile, siteRoot, errors) {
  if (!profile?.targetBaseUrl) return null
  if (profile.hydrationPolicy === 'off') return { status: 'off' }
  const file = resolve(siteRoot, 'hydration.json')
  if (!nonEmpty(file)) {
    errors.push(
      `Hydration evidence is required: fixtures/sites/${profile.siteId}/hydration.json is missing. Run node scripts/check-hydration.mjs --site ${profile.siteId}.`,
    )
    return { status: 'missing' }
  }
  try {
    const evidence = JSON.parse(readFileSync(file, 'utf8'))
    const required = (evidence.routes ?? []).filter((route) => route.required === true)
    const strictRequired = required.filter((route) => {
      const configured = profile.routes.find((item) => item.name === route.route)
      return configured?.mode !== 'adapt'
    })
    if (strictRequired.length > 0) {
      errors.push(
        `Hydration is required for strict route(s): ${strictRequired.map((route) => route.route).join(', ')}. Keep the framework runtime or mark the route adapt; static DOM cannot pass strict.`,
      )
    }
    return {
      status: required.length ? 'required' : 'static',
      required: required.map((route) => route.route),
      strictRequired: strictRequired.map((route) => route.route),
    }
  } catch (error) {
    errors.push(`hydration.json is not valid JSON. ${error.message}`)
    return { status: 'invalid' }
  }
}

function runtimeClosureGate(profile, root, errors) {
  if (!profile?.targetBaseUrl) return null
  const webRoot = resolve(root, 'apps/web')
  if (!existsSync(webRoot)) return { status: 'skipped', reason: 'apps/web is absent' }
  const files = []
  const skip = new Set(['node_modules', 'dist', '.git', 'temp'])
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue
      const file = resolve(dir, name)
      const stat = statSync(file)
      if (stat.isDirectory()) {
        walk(file)
        continue
      }
      const kind = name.endsWith('.html')
        ? 'html'
        : name.endsWith('.css')
          ? 'css'
          : name.endsWith('.js')
            ? 'js'
            : null
      if (kind) files.push({ file, kind, content: readFileSync(file, 'utf8') })
    }
  }
  walk(webRoot)
  const result = auditRuntimeClosure({
    files,
    targetOrigin: profile.targetBaseUrl,
    base: profile.baseUrl,
  })
  if (!result.ok) {
    errors.push(
      `Runtime closure has ${result.findings.length} target hotlink(s): ${result.findings
        .slice(0, 5)
        .map((item) => item.url)
        .join(', ')}`,
    )
  }
  return result
}

export function checkGates(siteId, root = repoRoot, { analysisOnly = false } = {}) {
  assertSiteId(siteId)
  const errors = []
  const siteRoot = resolve(root, 'fixtures/sites', siteId)

  for (const relative of ANALYSIS_FILES) {
    const file = resolve(siteRoot, relative)
    if (!nonEmpty(file)) errors.push(`Missing analysis file: fixtures/sites/${siteId}/${relative}`)
  }

  const overviewPath = resolve(siteRoot, 'analysis/overview.md')
  if (nonEmpty(overviewPath)) {
    const overview = readFileSync(overviewPath, 'utf8').toLowerCase()
    for (const marker of OVERVIEW_MARKERS) {
      if (!overview.includes(marker))
        errors.push(`Analysis overview must mention "${marker}" before implementation starts.`)
    }
  }

  const tokensPath = resolve(siteRoot, 'analysis/tokens.json')
  if (nonEmpty(tokensPath)) {
    try {
      const tokens = JSON.parse(readFileSync(tokensPath, 'utf8'))
      if (tokens === null || typeof tokens !== 'object' || Array.isArray(tokens))
        errors.push('analysis/tokens.json must be a JSON object.')
    } catch (error) {
      errors.push(`analysis/tokens.json is not valid JSON. ${error.message}`)
    }
  }

  const componentsPath = resolve(siteRoot, 'analysis/components.md')
  if (nonEmpty(componentsPath)) {
    errors.push(...checkComponentsDocument(readFileSync(componentsPath, 'utf8')))
  }

  errors.push(...checkApiMocksDocument(siteId, siteRoot))

  const coverage = routeCoverageGate(siteId, root, errors)
  const components = componentInventoryGate(siteId, root, errors, { analysisOnly })
  let profile = null
  if (siteRoot) {
    try {
      profile = loadProfile(siteId, root)
    } catch {
      profile = null
    }
  }
  const hydration = hydrationGate(profile, siteRoot, errors)
  const runtimeClosure = runtimeClosureGate(profile, root, errors)

  const trapsFile = resolve(root, 'docs/experience/traps.md')
  if (!nonEmpty(trapsFile)) errors.push('Missing docs/experience/traps.md.')

  const lessonsReadme = resolve(root, 'docs/experience/lessons/README.md')
  if (!nonEmpty(lessonsReadme)) errors.push('Missing docs/experience/lessons/README.md.')

  const checkedFile = resolve(siteRoot, 'traps-checked.md')
  if (!nonEmpty(checkedFile)) {
    errors.push(
      `Missing fixtures/sites/${siteId}/traps-checked.md. Read the trap store and record that check before coding.`,
    )
  } else if (nonEmpty(trapsFile)) {
    const active = activeTrapIds(readFileSync(trapsFile, 'utf8'))
    const checked = readFileSync(checkedFile, 'utf8')
    if (active.length === 0) {
      if (!checked.includes('active-traps: none'))
        errors.push(
          'traps-checked.md must contain "active-traps: none" while the trap store has no active entries.',
        )
    } else {
      if (checked.includes('active-traps: none'))
        errors.push(
          'traps-checked.md says there are no active traps, but the store has active entries.',
        )
      for (const id of active) {
        if (!checked.includes(id))
          errors.push(`traps-checked.md does not mention active trap ${id}.`)
      }
    }
  }

  return { ok: errors.length === 0, errors, coverage, components, hydration, runtimeClosure }
}
