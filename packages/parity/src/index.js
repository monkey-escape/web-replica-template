export { parseArgs } from './args.js'
export { activeTrapIds, checkGates, nextTrapId } from './gates.js'
export {
  componentInventoryPath,
  evaluateComponentInventory,
  notRequiredComponentInventory,
  readComponentInventory,
  routeEntryFile,
  structureConsumers,
} from './components.js'
export {
  expandHtmlIncludes,
  hasComponentMarker,
  htmlIncludes,
  parseHtmlFacts,
  readIncludeGraph,
} from './html.js'
export { assertSiteId, repoRoot, routeUrl } from './paths.js'
export { loadProfile, requiredViewports, structureKeyFor } from './profile.js'
export {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_QUERY_VARIANTS,
  ROUTE_INVENTORY_VERSION,
  SITEMAP_PATH,
  discoverRouteInventory,
  evaluateRouteCoverage,
  extractAnchors,
  normalizeRoutePath,
  parseSitemap,
  readRouteInventory,
  routeInventoryPath,
  validateRouteExclusions,
} from './routes.js'
export {
  documentKeyForRouteKey,
  isHashRouteFragment,
  isTrackingParam,
  normalizePercentEncoding,
  normalizeRouteKey,
  normalizeSignificantQuery,
  routeKeyFromUrl,
  samePageFamily,
  splitRouteKey,
} from './route-identity.js'
export { decodeEntities, isGzipBuffer, parseRobots, robotsRuleFor } from './sitemaps.js'
export {
  extractBundleRoutes,
  extractCanonicalUrl,
  extractHtmlLinks,
  extractScriptUrls,
  nextBuildId,
} from './route-sources.js'
export { renderRecap } from './recap.js'
export { checkContract } from './contract.js'
export { captureAnimations, summarizeAnimations } from './animations.js'
export { loopReportPath, writeJson } from './report.js'
export { findRot } from './rot.js'
export {
  auditArtifacts,
  classifyArtifactPath,
  cleanTempCache,
  writeRunManifest,
} from './artifacts.js'
export { compareStructure, listDiff } from './structure.js'
export { baselinePath, comparePng, comparePngFiles, maxDiffRatioFor } from './visual.js'
export { checkMaintainability } from './maintain.js'
export { buildOracleReport, exitCodeFor, STATUS } from './oracle.js'
export { loadSectionsDocument, sectionsFor, scoreSection } from './sections.js'
export {
  DEFAULT_SEMANTIC_STATE,
  buildSemanticsFixture,
  captureSemanticSections,
  captureTargetSemantics,
  compareSemanticFixture,
  diffSemanticNodes,
  flattenSemanticNodes,
  loadSemanticsFixture,
  normalizeSemanticState,
  parseAriaSnapshot,
  performSemanticClick,
  semanticDomEnabled,
  semanticStatesForViewport,
  semanticsPath,
} from './semantics.js'
export { blamePixels, worstSection } from './blame.js'
export {
  CSS_TRACE_VERSION,
  CssTraceError,
  MAX_CANDIDATES,
  buildTraceFailure,
  extractVarNames,
  normalizeProperty,
  normalizePseudo,
  parseDeclarationSnippet,
  traceCss,
  traceCssWithBrowser,
} from './css-trace.js'
export { diffComputedStyles, loadExpectedStyles } from './styles.js'
export * from './capture.js'

export { STAGES, STAGE_ORDER, FUSE_LIMIT, compactBrief, applyLoopMemory } from './schedule.js'
export { checkLocalMockApi } from './mock-health.js'
