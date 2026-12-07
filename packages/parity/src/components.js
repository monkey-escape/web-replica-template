import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { hasComponentMarker, readIncludeGraph } from './html.js'
import { assertSiteId, repoRoot } from './paths.js'
import { structureKeyFor } from './profile.js'

const COMPONENT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function toPosix(value) {
  return value.split(sep).join('/')
}

function repoRelative(root, file) {
  return toPosix(relative(root, file))
}

function isInside(parent, child) {
  const rel = relative(parent, child)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/** 组件清单和 routes.json 一样，是站点 fixture 的一部分，不写进 apps/web。 */
export function componentInventoryPath(siteId, root = repoRoot) {
  return resolve(root, 'fixtures/sites', siteId, 'components.json')
}

export function readComponentInventory(siteId, root = repoRoot) {
  assertSiteId(siteId)
  const file = componentInventoryPath(siteId, root)
  if (!existsSync(file)) return { found: false, file }
  try {
    return { found: true, file, value: JSON.parse(readFileSync(file, 'utf8')) }
  } catch (error) {
    return { found: true, file, error: error.message }
  }
}

/**
 * 消费者集合来自现有 structure.json：每条验收路由先取视口专属键，再回退到基础键，
 * 把所有视口里实际出现的 data-component 并起来。这里不读实现文件，也不猜框架。
 */
export function structureConsumers(document, profile) {
  const errors = []
  const byComponent = new Map()
  const byRoute = new Map()
  const doc = isObject(document) ? document : null
  if (!doc) {
    errors.push('structure.json must be a JSON object before component consumers can be checked.')
    return { ok: false, errors, byComponent: {}, byRoute: {} }
  }

  for (const route of profile?.routes ?? []) {
    if (!isObject(route) || typeof route.name !== 'string') continue
    const ids = new Set()
    let matched = false
    for (const viewport of profile?.viewports ?? []) {
      const key = structureKeyFor(route, viewport, doc)
      const entry = doc[key]
      if (!isObject(entry)) continue
      matched = true
      if (!Array.isArray(entry.components)) {
        errors.push(
          `structure.json entry "${key}" for route "${route.name}" needs a components array.`,
        )
        continue
      }
      for (const id of entry.components) {
        if (typeof id === 'string' && id.trim().length > 0) ids.add(id)
      }
    }
    if (!matched) {
      errors.push(
        `Route "${route.name}" (${route.path}) has no structure entry in structure.json; its component consumers cannot be verified.`,
      )
      continue
    }
    byRoute.set(route.name, [...ids].sort())
    for (const id of ids) {
      if (!byComponent.has(id)) byComponent.set(id, [])
      byComponent.get(id).push(route.name)
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    byComponent: Object.fromEntries(
      [...byComponent].sort(([left], [right]) => left.localeCompare(right)),
    ),
    byRoute: Object.fromEntries(byRoute),
  }
}

/**
 * 路由按多页目录约定映射到 apps/web 下的 HTML 入口：
 * "/" -> apps/web/index.html，"/atlas/" -> apps/web/atlas/index.html。
 * 带扩展名等超出支持范围的路径显式给诊断，不猜框架路由。
 */
export function routeEntryFile(routePath, webRoot) {
  if (typeof routePath !== 'string' || !routePath.startsWith('/')) {
    return { error: `Route path "${routePath}" must begin with "/".` }
  }
  let pathname
  try {
    pathname = new URL(routePath, 'http://route-entry.invalid').pathname
  } catch (error) {
    return { error: `Route path "${routePath}" is not a valid path: ${error.message}` }
  }
  const segments = []
  for (const raw of pathname.split('/').filter(Boolean)) {
    let segment
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return { error: `Route path "${routePath}" has invalid percent-encoding.` }
    }
    if (segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\')) {
      return { error: `Route path "${routePath}" contains an unsupported path segment.` }
    }
    segments.push(segment)
  }
  const last = segments.at(-1)
  if (last && last.includes('.')) {
    // CMS 形态的克隆常以 /section/page.html 结尾。只接受 .html 入口文件，
    // 其余扩展名不猜（可能是资源或框架私有路由）。
    if (!/\.html$/i.test(last)) {
      return {
        error: `Route path "${routePath}" ends with a non-HTML extension; entries must be .html files or route directories.`,
      }
    }
    return { file: resolve(webRoot, ...segments) }
  }
  return { file: resolve(webRoot, ...segments, 'index.html') }
}

function validateImplementation({ raw, id, root, webRoot, routeEntryReals, analysisOnly = false }) {
  const errors = []
  const implementation = raw.implementation
  if (typeof implementation !== 'string' || implementation.trim().length === 0) {
    errors.push(`Shared component "${id}" needs a non-empty implementation path.`)
    return { errors }
  }
  if (isAbsolute(implementation) || implementation.startsWith('\\')) {
    errors.push(
      `Shared component "${id}" implementation must be a repo-relative path under apps/web.`,
    )
    return { errors }
  }
  const file = resolve(root, implementation)
  if (!isInside(root, file)) {
    errors.push(
      `Shared component "${id}" implementation "${implementation}" escapes the repository.`,
    )
    return { errors }
  }
  if (!isInside(webRoot, file)) {
    errors.push(
      `Shared component "${id}" implementation "${implementation}" must live under apps/web.`,
    )
    return { errors }
  }
  if (!existsSync(file)) {
    if (analysisOnly) return { errors, file, missing: true }
    errors.push(`Shared component "${id}" implementation "${implementation}" does not exist.`)
    return { errors }
  }
  let real
  try {
    real = realpathSync(file)
    if (!statSync(real).isFile()) {
      errors.push(`Shared component "${id}" implementation "${implementation}" is not a file.`)
      return { errors }
    }
  } catch (error) {
    errors.push(
      `Shared component "${id}" implementation "${implementation}" is not readable: ${error.message}`,
    )
    return { errors }
  }
  if (!isInside(realpathSync(webRoot), real)) {
    errors.push(
      `Shared component "${id}" implementation "${implementation}" resolves outside apps/web.`,
    )
    return { errors }
  }
  if (routeEntryReals.has(real)) {
    errors.push(
      `Shared component "${id}" implementation "${implementation}" is a route entry, not a reusable partial. Inline markup on a page does not prove shared reuse.`,
    )
    return { errors, real, file, isRouteEntry: true }
  }
  let text
  try {
    text = readFileSync(real, 'utf8')
  } catch (error) {
    errors.push(
      `Shared component "${id}" implementation "${implementation}" is not readable: ${error.message}`,
    )
    return { errors }
  }
  if (!hasComponentMarker(text, id)) {
    errors.push(
      `Shared component "${id}" implementation "${implementation}" must contain the marker data-component="${id}".`,
    )
  }
  return { errors, real, file, isRouteEntry: false, missing: false }
}

/**
 * 校验 components.json：声明集合与 structure.json 的实际消费者一致，
 * 每个声明消费者都从自己的页面入口直接或经共用外壳引用同一份 partial。
 */
export function evaluateComponentInventory({
  siteId,
  root = repoRoot,
  profile,
  inventory,
  inventoryFile = null,
  analysisOnly = false,
} = {}) {
  const errors = []
  const required = profile?.componentInventory === 'required'
  const components = {
    status: 'invalid',
    required,
    applies: true,
    analysisOnly,
    referencesVerified: false,
    inventory: inventoryFile,
    structure: null,
    shared: [],
    crossPage: [],
    unregistered: [],
    unverified: [],
    errors,
  }

  if (!isObject(inventory)) {
    errors.push(
      inventory == null
        ? `Component inventory is required for site "${siteId}" (profile.componentInventory is "required") but ${inventoryFile ?? `fixtures/sites/${siteId}/components.json`} is missing. Record shared components with their partial implementation and consumer routes, or write "shared": [].`
        : `${inventoryFile ?? 'components.json'} must be a JSON object.`,
    )
    components.status = inventory == null ? 'missing' : 'invalid'
    return { ok: false, errors, components }
  }
  if (!Array.isArray(inventory.shared)) {
    errors.push(
      `${inventoryFile ?? 'components.json'} needs a shared array, even when it is empty.`,
    )
    return { ok: false, errors, components }
  }

  const structureRelative =
    typeof profile?.structure === 'string'
      ? profile.structure
      : `fixtures/sites/${siteId}/structure.json`
  let document
  try {
    document = JSON.parse(readFileSync(resolve(root, structureRelative), 'utf8'))
  } catch (error) {
    errors.push(`Component inventory needs a readable ${structureRelative}: ${error.message}`)
    return { ok: false, errors, components }
  }
  components.structure = structureRelative

  const consumerResult = structureConsumers(document, profile)
  errors.push(...consumerResult.errors)

  const crossPage = Object.entries(consumerResult.byComponent)
    .filter(([, routes]) => routes.length >= 2)
    .map(([id, routes]) => ({ id, consumers: [...routes] }))
  components.crossPage = crossPage

  const seenIds = new Set()
  for (const raw of inventory.shared) {
    if (!isObject(raw)) {
      errors.push('Every entry in components.json shared must be an object.')
      continue
    }
    if (typeof raw.id !== 'string' || !COMPONENT_ID.test(raw.id)) {
      errors.push(
        `components.json has a shared entry with invalid id ${JSON.stringify(raw.id)}; use a lowercase kebab-case component id.`,
      )
      continue
    }
    if (seenIds.has(raw.id)) {
      errors.push(`components.json repeats shared component "${raw.id}".`)
      continue
    }
    seenIds.add(raw.id)
  }

  components.unregistered = crossPage.filter((item) => !seenIds.has(item.id))
  if (inventory.shared.length === 0 && crossPage.length > 0) {
    errors.push(
      `components.json has "shared": [] but structure.json shows components on two or more routes: ${crossPage
        .map((item) => `"${item.id}" (${item.consumers.join(', ')})`)
        .join('; ')}. Register them or correct the structure archive.`,
    )
  } else {
    for (const item of components.unregistered) {
      errors.push(
        `Component "${item.id}" appears on routes ${item.consumers.join(', ')} in structure.json but is not registered in components.json. Add it to shared with its implementation and consumers.`,
      )
    }
  }

  const webRoot = resolve(root, 'apps/web')
  const routeByName = new Map()
  for (const route of profile?.routes ?? []) {
    if (isObject(route) && typeof route.name === 'string') routeByName.set(route.name, route)
  }

  const routeEntries = new Map()
  const routeEntryReals = new Set()
  for (const [name, route] of routeByName) {
    const resolved = routeEntryFile(route.path, webRoot)
    if (resolved.error) {
      routeEntries.set(name, { error: resolved.error })
      continue
    }
    const info = {
      file: resolved.file,
      relative: repoRelative(root, resolved.file),
    }
    if (existsSync(resolved.file)) {
      try {
        const real = realpathSync(resolved.file)
        if (isInside(realpathSync(webRoot), real) && statSync(real).isFile()) {
          info.real = real
          routeEntryReals.add(real)
        } else {
          info.error = `${info.relative} is not a file under apps/web.`
        }
      } catch (error) {
        info.error = `${info.relative} is not readable: ${error.message}`
      }
    } else {
      info.error = `${info.relative} does not exist.`
    }
    routeEntries.set(name, info)
  }

  const graphCache = new Map()
  const reportedGraphErrors = new Set()
  const graphFor = (name) => {
    const cacheKey = `${name}|${analysisOnly}`
    if (graphCache.has(cacheKey)) return graphCache.get(cacheKey)
    const entry = routeEntries.get(name)
    if (!entry || entry.error || !entry.file) {
      const reason = entry?.error ?? `Route "${name}" has no entry.`
      const missing = {
        ok: false,
        errors: analysisOnly ? [] : [reason],
        unverified: [{ file: entry?.relative ?? null, reason }],
        references: new Map(),
      }
      graphCache.set(cacheKey, missing)
      for (const error of missing.errors) {
        const errorKey = `${name}|${error}`
        if (reportedGraphErrors.has(errorKey)) continue
        reportedGraphErrors.add(errorKey)
        errors.push(error)
      }
      return missing
    }
    const graph = readIncludeGraph(entry.file, webRoot, root, { allowMissing: analysisOnly })
    graphCache.set(cacheKey, graph)
    for (const error of graph.errors) {
      const errorKey = `${name}|${error}`
      if (reportedGraphErrors.has(errorKey)) continue
      reportedGraphErrors.add(errorKey)
      errors.push(error)
    }
    return graph
  }

  const processedIds = new Set()
  for (const raw of inventory.shared) {
    if (!isObject(raw) || typeof raw.id !== 'string' || !COMPONENT_ID.test(raw.id)) continue
    if (!seenIds.has(raw.id) || processedIds.has(raw.id)) continue
    processedIds.add(raw.id)
    const id = raw.id
    const actualConsumers = consumerResult.byComponent[id] ?? []
    const record = {
      id,
      implementation: typeof raw.implementation === 'string' ? raw.implementation : null,
      consumers: [],
      actualConsumers: [...actualConsumers],
      references: [],
      referencesVerified: false,
      unverified: [],
      ok: false,
      problems: [],
    }
    const problems = record.problems

    const declared = []
    const seenConsumers = new Set()
    if (!Array.isArray(raw.consumers)) {
      problems.push(`Shared component "${id}" needs a consumers array of profile route names.`)
    } else {
      for (const name of raw.consumers) {
        if (typeof name !== 'string' || name.trim().length === 0) {
          problems.push(`Shared component "${id}" has an invalid consumer route name.`)
          continue
        }
        if (seenConsumers.has(name)) {
          problems.push(`Shared component "${id}" repeats consumer route "${name}".`)
          continue
        }
        seenConsumers.add(name)
        declared.push(name)
      }
    }
    record.consumers = [...declared]

    if (declared.length === 0) {
      problems.push(`Shared component "${id}" must list at least two consumer routes.`)
    } else if (declared.length === 1 && actualConsumers.length <= 1) {
      problems.push(
        `Shared component "${id}" is declared under shared but structure.json lists it on only one route ("${declared[0]}"). Page-specific components do not belong in shared.`,
      )
    }

    for (const name of declared) {
      if (!routeByName.has(name)) {
        problems.push(
          `Shared component "${id}" names consumer "${name}", but tests/parity/profiles/${siteId}.json has no route with that name.`,
        )
      }
    }
    for (const name of actualConsumers) {
      if (!seenConsumers.has(name)) {
        const route = routeByName.get(name)
        problems.push(
          `Shared component "${id}" appears on route "${name}" (${route?.path ?? 'unknown path'}) in structure.json but components.json omits it from consumers.`,
        )
      }
    }
    for (const name of declared) {
      const route = routeByName.get(name)
      if (!route) continue
      if (!actualConsumers.includes(name)) {
        problems.push(
          `Shared component "${id}" declares consumer "${name}" (${route.path}), but structure.json does not list "${id}" on that route.`,
        )
      }
    }

    const implementation = validateImplementation({
      raw,
      id,
      root,
      webRoot,
      routeEntryReals,
      analysisOnly,
    })
    problems.push(...implementation.errors)

    let hardError = implementation.errors.length > 0
    let referencesVerified = !hardError && !implementation.missing
    if (implementation.missing) {
      for (const name of declared) {
        if (!routeByName.has(name)) continue
        record.unverified.push({
          route: name,
          reason: `Shared component "${id}" implementation ${raw.implementation} does not exist yet.`,
        })
      }
      referencesVerified = false
    } else if (implementation.file && implementation.real && !implementation.isRouteEntry) {
      for (const name of declared) {
        if (!routeByName.has(name)) continue
        const route = routeByName.get(name)
        const graph = graphFor(name)
        for (const item of graph.unverified ?? []) {
          record.unverified.push({ route: name, reason: item.reason })
          referencesVerified = false
        }
        if (graph.errors.length > 0) {
          record.unverified.push({ route: name, reason: graph.errors.join('; ') })
          hardError = true
          referencesVerified = false
          continue
        }
        const reference = graph.references.get(implementation.real)
        if (!reference) {
          const reason = `Shared component "${id}" is declared for route "${name}" (${route.path}) but ${routeEntries.get(name)?.relative ?? 'its entry'} does not include ${repoRelative(root, implementation.real)}, directly or through a shared shell. Inline copies and separate look-alike files do not count as reuse.`
          record.unverified.push({ route: name, reason })
          if (!analysisOnly) problems.push(reason)
          referencesVerified = false
          continue
        }
        record.references.push({
          route: name,
          path: route.path,
          entry: routeEntries.get(name)?.relative ?? null,
          chain: reference.chain,
        })
      }
    }

    record.referencesVerified = referencesVerified
    record.ok = problems.length === 0 && !hardError && (analysisOnly || referencesVerified)
    errors.push(...problems)
    components.shared.push(record)
  }

  components.referencesVerified = components.shared.every((item) => item.referencesVerified)
  components.unverified = components.shared.flatMap((item) =>
    item.unverified.map((entry) => ({ id: item.id, ...entry })),
  )
  components.status = errors.length === 0 ? 'ok' : 'failed'
  return { ok: errors.length === 0, errors, components }
}

export function notRequiredComponentInventory(analysisOnly = false) {
  return {
    status: 'not-required',
    required: false,
    applies: false,
    analysisOnly,
    referencesVerified: true,
    inventory: null,
    structure: null,
    shared: [],
    crossPage: [],
    unregistered: [],
    unverified: [],
    errors: [],
  }
}
