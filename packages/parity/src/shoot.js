import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ensureParent, newPage, preparePage, screenshotFullPage, withBrowser } from './browser.js'
import { blamePixels } from './blame.js'
import { loadProfile } from './profile.js'
import { repoRoot, routeUrl } from './paths.js'
import { applyAnimationState, normalizeAnimationStates } from './animation-state.js'
import {
  discoverSections,
  loadSectionsDocument,
  readSectionBoxes,
  isVisualSection,
  scoreSection,
  sectionsFor,
} from './sections.js'
import { assertTargetOrigin, targetRouteUrl } from './target.js'
import {
  baselineExists,
  baselinePath,
  comparePngFiles,
  maxDiffRatioFor,
  readPng,
} from './visual.js'

function baselinesDir(profile, root) {
  return resolve(root, profile.baselines ?? `fixtures/sites/${profile.siteId}/baselines`)
}

function referenceSourcesPath(profile, root) {
  return resolve(baselinesDir(profile, root), 'sources.json')
}

export function readReferenceSources(profile, root = repoRoot) {
  const file = referenceSourcesPath(profile, root)
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeReferenceSources(profile, entries, root) {
  const file = referenceSourcesPath(profile, root)
  const all = readReferenceSources(profile, root)
  const capturedAt = new Date().toISOString()
  for (const entry of entries) {
    const image = `${entry.route.name}.${entry.viewport.name}${entry.state ? `.${entry.state}` : ''}.png`
    all[image] = {
      kind: entry.source.kind,
      route: entry.route.name,
      viewport: entry.viewport.name,
      ...(entry.state ? { state: entry.state } : {}),
      image,
      baseUrl: entry.source.baseUrl,
      requestUrl: entry.source.requestUrl,
      finalUrl: entry.source.finalUrl,
      capturedAt,
    }
  }
  mkdirSync(baselinesDir(profile, root), { recursive: true })
  writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`)
}

function isBoxOutsideImage(box, image) {
  if (!box || !image) return false
  return (
    box.x >= image.width ||
    box.y >= image.height ||
    box.x + box.width <= 0 ||
    box.y + box.height <= 0
  )
}

function resolveReferenceCapture(profile, options) {
  if (options.cloneSource === true) {
    if (options.target) {
      throw new Error('Use either --target or --clone-source for reference capture, not both.')
    }
    return { kind: 'clone-source', origin: assertTargetOrigin(profile.baseUrl, 'clone source') }
  }
  const raw = options.target ?? profile.targetBaseUrl
  if (!raw) {
    throw new Error(
      `Reference capture needs profile.targetBaseUrl for site "${profile.siteId}" or an explicit --target. Use --clone-source only to make a local reference from the template example.`,
    )
  }
  return { kind: 'target', origin: assertTargetOrigin(raw, 'target URL') }
}

function referenceSourceFor(profile, route, viewport, expectedPath, root, state = null) {
  const image = `${route.name}.${viewport.name}${state ? `.${state}` : ''}.png`
  const recorded = readReferenceSources(profile, root)[image]
  if (!recorded) {
    // 旧图没有来源记录时保持未知，不能推断成目标来源。
    return { kind: 'unknown', route: route.name, viewport: viewport.name, image: expectedPath }
  }
  return {
    kind: recorded.kind ?? 'unknown',
    route: route.name,
    viewport: viewport.name,
    image: expectedPath,
    baseUrl: recorded.baseUrl ?? null,
    requestUrl: recorded.requestUrl ?? null,
    finalUrl: recorded.finalUrl ?? null,
    capturedAt: recorded.capturedAt ?? null,
  }
}

export async function compareSite(siteId, options = {}) {
  const root = options.root ?? repoRoot
  const profile = loadProfile(siteId, root)
  const captureReference = options.captureReference === true
  const referenceCapture = captureReference ? resolveReferenceCapture(profile, options) : null
  const { document: sectionDocument } = loadSectionsDocument(siteId, root)
  const pendingCapture = []
  let captureBlocked = false
  const captureTempDir = captureReference
    ? mkdtempSync(join(tmpdir(), `replica-reference-capture-${siteId}-`))
    : null

  try {
    const results = await withBrowser(async (browser) => {
      const collected = []
      for (const viewport of profile.viewports) {
        const page = await newPage(browser, viewport)
        try {
          for (const route of profile.routes) {
            const animationStates = normalizeAnimationStates(profile.animationStates)
            const stateList = animationStates.length > 0 ? animationStates : [null]
            for (const animationState of stateList) {
              const stateSuffix = animationState ? `.${animationState.name}` : ''
              const failures = []
              let compared = null
              let sectionResults = []
              let actualSource = null
              let referenceSource = null
              const url = routeUrl(
                profile.baseUrl,
                route.path,
                profile.cloneBasePath ?? '',
                profile.trailingSlash ?? 'preserve',
              )
              const stem = `${route.name}.${viewport.name}${stateSuffix}`
              const actualPath = resolve(root, 'temp/clone-loop', siteId, 'actual', `${stem}.png`)
              const expectedPath = baselinePath(
                profile,
                route,
                viewport,
                root,
                animationState?.name,
              )
              const diffPath = resolve(root, 'temp/clone-loop', siteId, 'diff', `${stem}.png`)

              try {
                if (captureReference) {
                  if (route.mode === 'strict' && !options.allowStrictCapture) {
                    // 跳过 strict 不等于整轮采集失败：同批的 adapt 参考仍应正常提交。
                    collected.push({
                      route: route.name,
                      viewport: viewport.name,
                      mode: route.mode,
                      path: route.path,
                      pass: false,
                      actual: null,
                      reference: null,
                      failures: [
                        {
                          kind: 'baseline-locked',
                          key: 'visual',
                          item: `${stem} is strict. Capture its reference during analysis with --allow-strict-capture, not during the fix loop.`,
                        },
                      ],
                    })
                    continue
                  }
                  const captureUrl = targetRouteUrl(
                    referenceCapture.origin,
                    route.path,
                    profile.targetBasePath ?? '',
                    profile.trailingSlash ?? 'preserve',
                  )
                  const response = await preparePage(page, captureUrl, {
                    reveal: profile.revealOnCapture === true,
                  })
                  if (animationState) await applyAnimationState(page, animationState)
                  const status = response?.status?.() ?? 0
                  if (status < 200 || status >= 400) {
                    captureBlocked = true
                    collected.push({
                      route: route.name,
                      viewport: viewport.name,
                      mode: route.mode,
                      path: route.path,
                      pass: false,
                      captured: false,
                      actual: null,
                      reference: referenceSourceFor(
                        profile,
                        route,
                        viewport,
                        expectedPath,
                        root,
                        animationState?.name,
                      ),
                      failures: [
                        {
                          kind: 'reference-capture-failed',
                          key: 'visual',
                          item: `${referenceCapture.kind} source returned HTTP ${status}; kept the accepted baseline and its source record. ${captureUrl} -> ${page.url()}`,
                        },
                      ],
                    })
                    continue
                  }
                  const finalUrl = page.url()
                  // 每轮独占临时目录，避免同一站点并发 CLI 复用/交换截图。
                  const capturePath = resolve(captureTempDir, `${stem}.png`)
                  await screenshotFullPage(page, capturePath, viewport)
                  const source = {
                    kind: referenceCapture.kind,
                    route: route.name,
                    viewport: viewport.name,
                    ...(animationState ? { state: animationState.name } : {}),
                    baseUrl: referenceCapture.origin,
                    requestUrl: captureUrl,
                    finalUrl,
                    image: expectedPath,
                  }
                  // 先写临时图；整轮都成功后才替换已接受基线和来源记录。
                  pendingCapture.push({
                    route,
                    viewport,
                    state: animationState?.name ?? null,
                    expectedPath,
                    capturePath,
                    source,
                  })
                  collected.push({
                    route: route.name,
                    viewport: viewport.name,
                    mode: route.mode,
                    path: route.path,
                    pass: false,
                    captured: false,
                    capturePending: true,
                    actual: null,
                    reference: source,
                    failures: [
                      {
                        kind: 'baseline-pending',
                        key: 'visual',
                        item: `Captured ${expectedPath} from ${referenceCapture.kind} source ${referenceCapture.origin}. Waiting for every route and viewport to finish before writing.`,
                      },
                    ],
                  })
                  continue
                }

                await preparePage(page, url, { reveal: profile.revealOnCapture === true })
                if (animationState) await applyAnimationState(page, animationState)
                actualSource = {
                  kind: 'local-actual',
                  route: route.name,
                  viewport: viewport.name,
                  baseUrl: profile.baseUrl,
                  requestUrl: url,
                  finalUrl: page.url(),
                  image: actualPath,
                }
                await screenshotFullPage(page, actualPath, viewport)
                referenceSource = referenceSourceFor(
                  profile,
                  route,
                  viewport,
                  expectedPath,
                  root,
                  animationState?.name,
                )

                if (!baselineExists(profile, route, viewport, root, animationState?.name)) {
                  failures.push({
                    kind: 'baseline-missing',
                    key: 'visual',
                    item: `No reference screenshot at ${expectedPath}. Capture it during analysis before coding.`,
                  })
                } else {
                  ensureParent(diffPath)
                  compared = comparePngFiles(actualPath, expectedPath, {
                    pixelThreshold: profile.visual?.pixelThreshold ?? 0.1,
                    maxDiffRatio: maxDiffRatioFor(route, profile, animationState?.name),
                    diffPath,
                  })
                  if (!compared.pass) {
                    failures.push({
                      kind: compared.reason,
                      key: 'visual',
                      item:
                        compared.reason === 'size-mismatch'
                          ? `size ${compared.actual.width}x${compared.actual.height} vs ${compared.expected.width}x${compared.expected.height}`
                          : `${compared.mismatched} pixels (${compared.ratio})`,
                    })
                  }

                  const planned = sectionsFor(sectionDocument, route.name, viewport.name)
                  const boxes = planned.length
                    ? await readSectionBoxes(page, planned)
                    : await discoverSections(page)
                  const actualImage = readPng(actualPath)
                  const expectedImage = readPng(expectedPath)
                  const diffImage = existsSync(diffPath) ? readPng(diffPath) : null
                  const aligned =
                    actualImage.width === expectedImage.width &&
                    actualImage.height === expectedImage.height
                  const blamed = aligned && diffImage ? blamePixels(diffImage, boxes) : []
                  const compareOptions = {
                    pixelThreshold: profile.visual?.pixelThreshold ?? 0.1,
                    maxDiffRatio: maxDiffRatioFor(route, profile, animationState?.name),
                  }
                  // 整页高度对不齐时，用克隆框去裁参考图不可靠；1×1 的测量钩子也不该成为下一刀。
                  sectionResults = boxes
                    .filter((item) => isVisualSection(item))
                    .map((item) => {
                      if (!aligned) {
                        return {
                          id: item.id,
                          selector: item.selector,
                          pass: true,
                          score: null,
                          reason: 'unaligned-page',
                        }
                      }
                      const plannedBox = planned.find((entry) => entry.id === item.id)?.box
                      if (isBoxOutsideImage(plannedBox, expectedImage)) {
                        return {
                          id: item.id,
                          selector: item.selector,
                          pass: true,
                          score: 1,
                          reason: 'offscreen-target-section',
                          mismatched: 0,
                        }
                      }
                      const scored = item.missing
                        ? { pass: false, reason: 'section-missing', score: 0, mismatched: null }
                        : scoreSection(
                            actualImage,
                            expectedImage,
                            item.box,
                            plannedBox ?? item.box,
                            compareOptions,
                          )
                      const blame = blamed.find((entry) => entry.id === item.id)
                      const blameValue = blame
                        ? { mismatched: blame.mismatched, share: blame.share }
                        : undefined
                      // Canvas/WebGL 区块不承诺 1:1：像素结果只作为状态证据保留
                      // （pass 为 null，不进 strict 失败，也不算 strict 通过）。
                      if (!item.missing && (item.canvas?.count ?? 0) > 0) {
                        return {
                          id: item.id,
                          selector: item.selector,
                          pass: null,
                          evidenceOnly: true,
                          canvas: item.canvas,
                          score: scored.score ?? null,
                          reason: 'canvas-evidence',
                          mismatched: scored.mismatched ?? null,
                          blame: blameValue,
                        }
                      }
                      return {
                        id: item.id,
                        selector: item.selector,
                        pass: scored.pass === true,
                        score: scored.score ?? 0,
                        reason: scored.reason,
                        mismatched: scored.mismatched,
                        blame: blameValue,
                      }
                    })
                }
              } catch (error) {
                if (captureReference) captureBlocked = true
                failures.push({ kind: 'screenshot', key: 'visual', item: error.message })
              }

              collected.push({
                route: route.name,
                viewport: viewport.name,
                mode: route.mode,
                path: route.path,
                pass: failures.length === 0,
                failures,
                actual: actualSource,
                reference: referenceSource,
                sections: sectionResults,
                exactMismatched: compared?.exactMismatched ?? null,
                exactRatio: compared?.exactRatio ?? null,
                diffPath: failures.length ? diffPath : undefined,
                ...(animationState ? { state: animationState.name } : {}),
              })
            }
          }
        } finally {
          await page.close()
        }
      }
      return collected
    })

    let referenceCaptureCommitted = false
    if (captureReference) {
      const committed = !captureBlocked && pendingCapture.length > 0
      if (committed) {
        for (const entry of pendingCapture) {
          ensureParent(entry.expectedPath)
          copyFileSync(entry.capturePath, entry.expectedPath)
        }
        writeReferenceSources(profile, pendingCapture, root)
        referenceCaptureCommitted = true
      }
      for (const result of results) {
        if (!result.capturePending) continue
        if (committed) {
          result.captured = true
          result.failures = [
            {
              kind: 'baseline-written',
              key: 'visual',
              item: `Wrote ${result.reference.image} from ${referenceCapture.kind} source ${referenceCapture.origin}. This is not a pass. Re-run visual compare without capture.`,
            },
          ]
        } else {
          result.captured = false
          result.failures = [
            {
              kind: 'baseline-deferred',
              key: 'visual',
              item: 'Another route or viewport failed, so accepted baselines and sources.json were left unchanged.',
            },
          ]
        }
        delete result.capturePending
      }
    }

    return {
      phase: 'visual',
      siteId,
      complete: true,
      captureReference,
      referenceCaptureCommitted,
      actualBaseUrl: profile.baseUrl,
      referenceCapture: referenceCapture
        ? { kind: referenceCapture.kind, baseUrl: referenceCapture.origin }
        : null,
      results,
    }
  } finally {
    if (captureTempDir) rmSync(captureTempDir, { recursive: true, force: true })
  }
}
