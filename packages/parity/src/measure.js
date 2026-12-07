import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { newPage, preparePage, withBrowser } from './browser.js'
import {
  applyAnimationState,
  compareAnimationStateSnapshots,
  normalizeAnimationStates,
  snapshotAnimationState,
} from './animation-state.js'
import { parseSharedComponentIds } from './gates.js'
import { loadProfile, structureDocument, structureKeyFor } from './profile.js'
import { repoRoot, routeUrl } from './paths.js'
import { loadSectionsDocument, sectionsFor } from './sections.js'
import { sectionsFromStructureFailures, stageForFailure, STAGES } from './schedule.js'
import { compareStructure, readStructure } from './structure.js'
import {
  DEFAULT_SEMANTIC_STATE,
  captureSemanticSections,
  compareSemanticFixture,
  loadSemanticsFixture,
  performSemanticClick,
  performSemanticDisclosure,
  semanticDisclosureEnabled,
  semanticStatesForViewport,
} from './semantics.js'
import {
  diffComputedStyles,
  diffStyleProbes,
  loadExpectedProbes,
  loadExpectedStyles,
  readSectionStyles,
  styleSectionResults,
} from './styles.js'

function loadAnimationStateFixture(siteId, root) {
  const file = resolve(root, 'fixtures/sites', siteId, 'animation-states.json')
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

async function animationStateFailures({ page, url, profile, route, viewport, siteId, root }) {
  const states = normalizeAnimationStates(profile.animationStates)
  if (states.length === 0) return []
  const fixture = loadAnimationStateFixture(siteId, root)
  if (!fixture) {
    return [
      {
        kind: 'animation-state-fixture',
        key: 'animation',
        stage: STAGES.visual,
        item: 'animation-states.json is missing; run scripts/capture-animation-states.mjs',
      },
    ]
  }
  const expected = (fixture.routes ?? []).find(
    (item) => item.route === route.name && item.viewport === viewport.name,
  )
  if (!expected) {
    return [
      {
        kind: 'animation-state-fixture',
        key: 'animation',
        stage: STAGES.visual,
        item: `${route.name}@${viewport.name} has no target state evidence`,
      },
    ]
  }
  const actualStates = []
  for (const state of states) {
    await preparePage(page, url, { reveal: profile.revealOnCapture === true })
    await applyAnimationState(page, state)
    const expectedState = expected.states?.find((item) => item.name === state.name)
    const snapshot = await snapshotAnimationState(page, {
      selectors:
        state.selectors ?? expectedState?.snapshot?.elements?.map((item) => item.selector) ?? [],
    })
    actualStates.push({ name: state.name, snapshot })
  }
  const compared = compareAnimationStateSnapshots(expected, { states: actualStates })
  return compared.failures.map((failure) => ({
    kind: failure.kind,
    key: 'animation',
    stage: STAGES.visual,
    item: `${route.name}@${viewport.name}: ${failure.item}`,
  }))
}

function loadSharedIds(siteId, root) {
  const file = resolve(root, 'fixtures/sites', siteId, 'analysis/components.md')
  if (!existsSync(file)) return []
  return parseSharedComponentIds(readFileSync(file, 'utf8'))
}

function structureBlocksLaterStages(failures, sharedIds) {
  return (failures ?? []).some((failure) => {
    const stage = stageForFailure(failure, sharedIds)
    return stage === STAGES.component || stage === STAGES.composition
  })
}

function styleBlocksInteractive(failures, sharedIds) {
  return (failures ?? []).some(
    (failure) => stageForFailure(failure, sharedIds) === STAGES.layout_style,
  )
}

function combineSectionResults(...groups) {
  const byId = new Map()
  for (const group of groups) {
    for (const item of group ?? []) {
      const current = byId.get(item.id)
      if (!current || (current.pass && !item.pass)) byId.set(item.id, item)
    }
  }
  return [...byId.values()]
}

function interactionFailure(item, extra = {}) {
  return {
    kind: 'interaction',
    key: 'semantics',
    phase: STAGES.interactive,
    item,
    ...extra,
  }
}

function disclosureFailureItem(state, action) {
  const phase = action.phase === 'collapse' ? 'collapse' : 'open'
  const blocked = action.blocked?.length
    ? `; blocked ${action.blocked.map((item) => `${item.method} ${item.url}`).join(', ')}`
    : ''
  return interactionFailure(
    `semantic state "${state.name}" (${phase}): ${action.message}${blocked}`,
    {
      state: state.name,
      disclosure: phase,
      expected: action.expected ?? null,
      actual: action.actual ?? null,
      ...(action.blocked?.length ? { blockedRequests: action.blocked } : {}),
      // 收起失败时保留第一击已经采集到的打开态证据。
      ...(action.open ? { open: action.open } : {}),
    },
  )
}

async function checkSemanticState({ page, siteId, route, viewport, state, planned, root }) {
  const loaded = loadSemanticsFixture(siteId, route.name, viewport.name, state.name, root)
  if (!loaded.fixture) {
    const why = loaded.error
      ? `unreadable target semantic evidence: ${loaded.error}`
      : 'no target semantic evidence was collected'
    return {
      failures: [
        {
          kind: state.name === DEFAULT_SEMANTIC_STATE ? 'semantic-evidence-missing' : 'interaction',
          key: 'semantics',
          phase: state.name === DEFAULT_SEMANTIC_STATE ? undefined : STAGES.interactive,
          stage: state.name === DEFAULT_SEMANTIC_STATE ? STAGES.composition : STAGES.interactive,
          item: `section semantics for ${route.name}@${viewport.name} state "${state.name}": ${why} (${loaded.file})`,
        },
      ],
      sections: [],
    }
  }
  let localSections = null
  let disclosure = null
  if (state.name !== DEFAULT_SEMANTIC_STATE) {
    if (await semanticDisclosureEnabled(page, state)) {
      disclosure = await performSemanticDisclosure(page, state.local, {
        readOnly: true,
        onOpened: () => captureSemanticSections(page, planned, viewport.name, 'local'),
      })
      if (!disclosure.ok && disclosure.phase !== 'collapse') {
        return { failures: [disclosureFailureItem(state, disclosure)], sections: [] }
      }
      localSections = disclosure.open?.evidence ?? null
      if (!localSections) {
        return {
          failures: [
            disclosureFailureItem(state, {
              ok: false,
              phase: disclosure.phase ?? 'open',
              message: 'open semantic evidence was not captured',
              expected: 'an open-state semantic snapshot',
              actual: 'none',
            }),
          ],
          sections: [],
        }
      }
    } else {
      const action = await performSemanticClick(page, state.local, { readOnly: true })
      if (!action.ok) {
        const blocked = action.blocked?.length
          ? `; blocked ${action.blocked.map((item) => `${item.method} ${item.url}`).join(', ')}`
          : ''
        return {
          failures: [
            interactionFailure(
              `semantic state "${state.name}": ${action.reason}${action.message ? ` (${action.message})` : ''}${blocked}`,
              { state: state.name },
            ),
          ],
          sections: [],
        }
      }
    }
  }
  if (!localSections) {
    localSections = await captureSemanticSections(page, planned, viewport.name, 'local')
  }
  const compared = compareSemanticFixture({
    fixture: loaded.fixture,
    planned,
    local: localSections,
    siteId,
    route: route.name,
    viewport: viewport.name,
    state: state.name,
    stage: state.name === DEFAULT_SEMANTIC_STATE ? STAGES.composition : STAGES.interactive,
  })
  const failures = compared.failures.map((failure) =>
    state.name === DEFAULT_SEMANTIC_STATE
      ? failure
      : { ...failure, phase: STAGES.interactive, stage: STAGES.interactive },
  )
  if (disclosure && !disclosure.ok) failures.push(disclosureFailureItem(state, disclosure))
  const sections = compared.sections.map((section) =>
    state.name === DEFAULT_SEMANTIC_STATE
      ? section
      : { ...section, phase: STAGES.interactive, stage: STAGES.interactive },
  )
  return { failures, sections }
}

function checksFor(route, viewport) {
  const checks = route.checks ?? []
  return checks.filter((check) => {
    if (!Array.isArray(check.viewports) || check.viewports.length === 0) return true
    return check.viewports.includes(viewport.name)
  })
}

async function runChecks(page, checks) {
  const failures = []
  for (const check of checks ?? []) {
    if (check.action !== 'click' && check.action !== 'type' && check.action !== 'fill') {
      failures.push({
        kind: 'interaction',
        key: 'interactions',
        item: `${check.name}: unsupported action`,
      })
      continue
    }
    try {
      if (check.action === 'type' || check.action === 'fill') {
        await page.locator(check.selector).fill(String(check.value ?? ''))
      } else {
        await page.locator(check.selector).click()
      }
      if (check.expectText) {
        const status = page.locator(check.expectText.selector)
        // 点击后的请求是异步的，先等到期望文本出现，再读最终内容。
        await status.filter({ hasText: check.expectText.includes }).waitFor({ timeout: 5000 })
        const text = (await status.innerText()).replace(/\s+/g, ' ').trim()
        if (!text.includes(check.expectText.includes)) {
          failures.push({
            kind: 'interaction',
            key: 'interactions',
            item: `${check.name}: expected "${check.expectText.includes}", got "${text}"`,
          })
        }
      }
      if (check.expectCount) {
        const selector = check.expectCount.selector
        const expected = Number(check.expectCount.count)
        if (!selector || !Number.isInteger(expected) || expected < 0) {
          failures.push({
            kind: 'interaction',
            key: 'interactions',
            item: `${check.name}: expectCount needs a selector and a non-negative integer count`,
          })
        } else {
          await page
            .waitForFunction(
              ({ selector: target, count }) => document.querySelectorAll(target).length === count,
              { selector, count: expected },
              { timeout: 5000 },
            )
            .catch(() => {})
          const actual = await page.locator(selector).count()
          if (actual !== expected) {
            failures.push({
              kind: 'interaction',
              key: 'interactions',
              item: `${check.name}: expected ${expected} element(s) for "${selector}", got ${actual}`,
            })
          }
        }
      }
    } catch (error) {
      failures.push({
        kind: 'interaction',
        key: 'interactions',
        item: `${check.name}: ${error.message}`,
      })
    }
  }
  return failures
}

async function assertReachable(url) {
  try {
    const response = await fetch(url, { redirect: 'manual' })
    if (response.status >= 500) throw new Error(`status ${response.status}`)
  } catch (error) {
    throw new Error(
      `Web server is not reachable at ${url}. Start it with pnpm dev:web. ${error.message}`,
    )
  }
}

export async function measureSite(siteId, root = repoRoot) {
  const profile = loadProfile(siteId, root)
  const { document } = structureDocument(profile, root)
  const { document: sectionDocument } = loadSectionsDocument(siteId, root)
  const sharedIds = loadSharedIds(siteId, root)
  await assertReachable(profile.baseUrl)

  const results = await withBrowser(async (browser) => {
    const collected = []
    for (const viewport of profile.viewports) {
      const page = await newPage(browser, viewport)
      try {
        for (const route of profile.routes) {
          const key = structureKeyFor(route, viewport, document)
          const expected = document[key]
          const failures = []
          if (!expected) {
            failures.push({ kind: 'missing', key: 'structure', item: key })
          }

          const url = routeUrl(
            profile.baseUrl,
            route.path,
            profile.cloneBasePath ?? '',
            profile.trailingSlash ?? 'preserve',
          )
          let styleSections = []
          let semanticSections = []
          try {
            await preparePage(page, url, { reveal: profile.revealOnCapture === true })
            if (expected) {
              const actual = await readStructure(page)
              failures.push(...compareStructure(actual, expected, route.accepted ?? []))
            }
            if (structureBlocksLaterStages(failures, sharedIds)) {
              styleSections = sectionsFromStructureFailures(failures, sharedIds)
            } else {
              const planned = sectionsFor(sectionDocument, route.name, viewport.name)
              let semanticStates = []
              try {
                semanticStates = semanticStatesForViewport(profile, route, viewport.name)
              } catch (error) {
                failures.push({
                  kind: 'semantic-config',
                  key: 'semantics',
                  stage: STAGES.composition,
                  item: `${route.name}@${viewport.name}: ${error.message}`,
                })
              }
              if (planned.length > 0 && semanticStates.length > 0) {
                const defaultState = semanticStates.find(
                  (state) => state.name === DEFAULT_SEMANTIC_STATE,
                )
                if (defaultState) {
                  const checked = await checkSemanticState({
                    page,
                    siteId,
                    route,
                    viewport,
                    state: defaultState,
                    planned,
                    root,
                  })
                  failures.push(...checked.failures)
                  semanticSections.push(...checked.sections)
                }
              }
              const expectedStyles = loadExpectedStyles(siteId, route.name, viewport.name, root)
              const expectedProbes = loadExpectedProbes(siteId, route.name, viewport.name, root)
              if (expectedStyles || expectedProbes) {
                let stylePlanned = planned
                if (stylePlanned.length === 0) {
                  const ids = new Set([
                    ...Object.keys(expectedStyles ?? {}),
                    ...Object.keys(expectedProbes ?? {}),
                  ])
                  stylePlanned = [...ids].map((id) => ({
                    id,
                    selector: `[data-component="${id}"]`,
                  }))
                }
                const tree = await readSectionStyles(page, stylePlanned)
                const actualStyles = Object.fromEntries(
                  Object.entries(tree).map(([id, entry]) => [id, entry.styles]),
                )
                const actualProbes = Object.fromEntries(
                  Object.entries(tree).map(([id, entry]) => [id, entry.probes]),
                )
                const styleFailures = [
                  ...diffComputedStyles(actualStyles, expectedStyles),
                  ...diffStyleProbes(actualProbes, expectedProbes),
                ]
                failures.push(...styleFailures)
                styleSections = styleSectionResults(
                  actualStyles,
                  expectedStyles,
                  styleFailures,
                  actualProbes,
                  expectedProbes,
                )
              }
              if (!styleBlocksInteractive(failures, sharedIds)) {
                failures.push(...(await runChecks(page, checksFor(route, viewport))))
                for (const state of semanticStates.filter(
                  (item) => item.name !== DEFAULT_SEMANTIC_STATE,
                )) {
                  try {
                    await preparePage(page, url, { reveal: profile.revealOnCapture === true })
                  } catch (error) {
                    failures.push(
                      interactionFailure(
                        `semantic state "${state.name}": could not reset ${url}: ${error.message}`,
                        { state: state.name },
                      ),
                    )
                    continue
                  }
                  const checked = await checkSemanticState({
                    page,
                    siteId,
                    route,
                    viewport,
                    state,
                    planned,
                    root,
                  })
                  failures.push(...checked.failures)
                  semanticSections.push(...checked.sections)
                }
              }
              if (profile.animationStates?.length) {
                try {
                  failures.push(
                    ...(await animationStateFailures({
                      page,
                      url,
                      profile,
                      route,
                      viewport,
                      siteId,
                      root,
                    })),
                  )
                } catch (error) {
                  failures.push({
                    kind: 'animation-state-error',
                    key: 'animation',
                    stage: STAGES.visual,
                    item: error.message,
                  })
                }
              }
            }
          } catch (error) {
            failures.push({ kind: 'navigation', key: 'route', item: error.message })
            if (styleSections.length === 0) {
              styleSections = sectionsFromStructureFailures(failures, sharedIds)
            }
          }

          const sectionResults = combineSectionResults(styleSections, semanticSections)
          collected.push({
            route: route.name,
            viewport: viewport.name,
            mode: route.mode,
            path: route.path,
            pass: failures.length === 0,
            failures,
            ...(sectionResults.length ? { sections: sectionResults } : {}),
          })
        }
      } finally {
        await page.close()
      }
    }
    return collected
  })

  return {
    phase: 'measure',
    siteId,
    complete: true,
    results,
  }
}
