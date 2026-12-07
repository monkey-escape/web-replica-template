import { buildTraceFailure, traceCss } from '@replica/parity/css-trace'
import { repoRoot } from '@replica/parity/paths'

function help() {
  console.log(`Usage:
  node scripts/trace-css.mjs --self-test
  node scripts/trace-css.mjs --site <site-id> --route <name> --viewport <name> \\
    --section <id> --property <css-property> --side target|clone \\
    [--state <name>] [--probe <style-probe-id>] [--pseudo <name>] [--target <origin>]

Read-only, on-demand Chromium CSS trace for one small node. It reuses the
profile at tests/parity/profiles/<site-id>.json and the existing section map at
fixtures/sites/<site-id>/sections.json, including viewport hints and styleProbes.

--side target reads profile.targetBaseUrl (or --target) with the same public,
GET-only preparation as capture-sections. --side clone reads profile.baseUrl.
--state reuses an explicitly configured semanticState and clicks only with the
existing read-only request guard. --probe selects a style probe relative to the
section root. --pseudo accepts one supported pseudo-element such as before.
Custom properties whose names start with -- can be written as
--property=--card-color so the leading dashes are not parsed as a new flag.

The browser owns computed values. Chromium CDP matched rules are labelled
candidate; inline, inherited, user-agent, layer, media, container, scope and
pseudo conditions are preserved, and raw var() text is kept. This CLI never
claims a unique cascade winner: selection.winner is always null. Output is one
bounded JSON document on stdout; diagnostics go in the JSON, not stdout logs.

Exit codes: 0 for ok or partial evidence, 1 for invalid input, ambiguous or
missing node, unavailable CDP, state failure or blocked target. Explicitly
supported pseudo-elements: before, after, marker, selection, placeholder,
first-line, first-letter, backdrop, file-selector-button.`)
}

function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

function parseTraceArgs(argv) {
  const args = { _: [] }
  const known = new Set([
    'help',
    'self-test',
    'site',
    'route',
    'viewport',
    'section',
    'property',
    'side',
    'state',
    'probe',
    'pseudo',
    'target',
  ])
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) {
      args._.push(token)
      continue
    }
    const equals = token.indexOf('=')
    if (equals > 2) {
      args[token.slice(2, equals)] = token.slice(equals + 1)
      continue
    }
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined) {
      args[key] = true
      continue
    }
    // 作者写法 --property --card-color 时，自定义属性名本身以 -- 开头；
    // 只在 property 这个已知键上把未知的 -- 值当作值，不改变其他 CLI 的解析习惯。
    const valueLooksLikeFlag =
      next.startsWith('--') && (key !== 'property' || known.has(next.slice(2)))
    if (valueLooksLikeFlag) {
      args[key] = true
      continue
    }
    args[key] = next
    index += 1
  }
  return args
}

const args = parseTraceArgs(process.argv.slice(2))
if (args.help) {
  help()
  process.exit(0)
}

if (args['self-test']) {
  const { normalizePseudo, normalizeProperty, parseDeclarationSnippet, extractVarNames } =
    await import('@replica/parity/css-trace')
  const parsed = parseDeclarationSnippet(
    'color: var(--brand, rgb(1, 2, 3)); margin: 1px !important',
  )
  if (
    parsed.supported !== true ||
    parsed.declarations.length !== 2 ||
    parsed.declarations[0].name !== 'color' ||
    parsed.declarations[0].value !== 'var(--brand, rgb(1, 2, 3))' ||
    parsed.declarations[1].important !== true
  ) {
    throw new Error('declaration snippet parser must keep raw var() and !important')
  }
  if (extractVarNames(parsed.declarations[0].value).join(',') !== '--brand') {
    throw new Error('var() extraction must return custom property names')
  }
  if (parseDeclarationSnippet('.card { color: red }').supported !== false) {
    throw new Error('the declaration parser must reject unsupported rule blocks')
  }
  if (
    normalizePseudo('::before').cdpType !== 'before' ||
    normalizePseudo('marker').selector !== '::marker'
  ) {
    throw new Error('pseudo names must normalize to Chromium pseudo types')
  }
  if (normalizeProperty('Color') !== 'color' || normalizeProperty('--Brand') !== '--Brand') {
    throw new Error('property normalization must be case-insensitive except custom properties')
  }
  const failure = buildTraceFailure({
    error: new Error('self-test failure'),
    options: { siteId: 'example', side: 'clone', route: 'home' },
  })
  if (failure.status !== 'error' || failure.diagnostics[0].code !== 'trace-failed') {
    throw new Error('failure payload must be machine-readable')
  }
  if (!help.toString().includes('selection.winner is always null')) {
    throw new Error('help text must document the candidate-only selection contract')
  }
  console.log('trace-css self-test passed')
  process.exit(0)
}

const required = ['site', 'route', 'viewport', 'section', 'property', 'side']
const missing = required.filter((key) => typeof args[key] !== 'string' || args[key].trim() === '')
if (missing.length > 0) {
  console.error(
    `trace-css: missing required flag(s): ${missing.map((key) => `--${key}`).join(', ')}`,
  )
  help()
  process.exit(1)
}

const options = {
  siteId: args.site,
  route: args.route,
  viewport: args.viewport,
  section: args.section,
  property: args.property,
  side: args.side,
  state: typeof args.state === 'string' ? args.state : 'default',
  probe: typeof args.probe === 'string' ? args.probe : null,
  pseudo: typeof args.pseudo === 'string' ? args.pseudo : null,
  targetOrigin: typeof args.target === 'string' ? args.target : null,
  root: repoRoot,
}

try {
  const result = await traceCss(options)
  process.stdout.write(jsonText(result))
  if (result.status === 'unsupported') {
    console.error('trace-css: Chromium CDP CSS tracing is unavailable; computed values only.')
    process.exit(1)
  }
} catch (error) {
  process.stdout.write(jsonText(buildTraceFailure({ error, options })))
  console.error(`trace-css: ${error.message}`)
  process.exit(1)
}
