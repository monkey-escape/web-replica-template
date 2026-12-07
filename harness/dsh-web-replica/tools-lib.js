import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

export const SITE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const FORBIDDEN_LOOP_FLAGS = ['--capture-reference', '--update-baseline', '--accept']

// Keep the trace wrapper to the CLI surface that already exists. `--target`
// stays out: the side already chooses the profile origin.
const TRACE_SIDES = new Set(['target', 'clone'])
const TRACE_FLAG_NAMES = new Set([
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
const CSS_PROPERTY = /^(?:--[A-Za-z0-9_-]+|-?[A-Za-z][A-Za-z0-9-]*)$/

const SESSION_WORKDIR_HINT =
  'Refusing to fall back to the host process directory: that could run a script in another checkout.'

export function assertSiteId(value) {
  if (typeof value !== 'string' || !SITE_ID.test(value)) {
    throw new Error('site must be a kebab-case site id, for example "example".')
  }
  return value
}

export function findRepoRoot(cwd = process.cwd()) {
  const start = resolve(cwd)
  let dir = start
  for (;;) {
    if (existsSync(join(dir, 'scripts/clone-loop.mjs')) && existsSync(join(dir, 'AGENTS.md'))) {
      return dir
    }
    const parent = dirname(dir)
    if (parent === dir) {
      throw new Error(
        `Not inside a web-replica checkout from ${JSON.stringify(start)} (missing scripts/clone-loop.mjs and AGENTS.md).`,
      )
    }
    dir = parent
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Resolve the checkout root from the dsh session that owns this tool call.
 *
 * dsh may host several sessions in one process, so the host cwd is not the
 * caller's workspace. Reuse the same interface as the official Bash tool:
 * `exec.agent` identifies the caller and `workingDirectory.ensure` returns its
 * validated directory. A missing agent or service is a diagnostic error, never
 * a fallback to `process.cwd()`.
 */
export async function resolveSessionRepoRoot(exec, ctx) {
  if (exec?.agent === undefined || exec.agent === null) {
    throw new Error(
      `replica tools require an agent-bound dsh session, but this call has no exec.agent. ${SESSION_WORKDIR_HINT}`,
    )
  }
  const workingDirectory = ctx?.workingDirectory
  if (
    workingDirectory === undefined ||
    workingDirectory === null ||
    typeof workingDirectory.ensure !== 'function'
  ) {
    throw new Error(
      `This dsh host does not expose workingDirectory.ensure, so the session working directory cannot be resolved. ${SESSION_WORKDIR_HINT}`,
    )
  }
  let cwd
  try {
    cwd = await workingDirectory.ensure(exec.agent, exec.signal)
  } catch (error) {
    if (exec.signal?.aborted) throw error
    throw new Error(
      `Cannot resolve the dsh session working directory: ${errorMessage(error)}. ${SESSION_WORKDIR_HINT}`,
      { cause: error },
    )
  }
  if (typeof cwd !== 'string' || cwd.length === 0 || !isAbsolute(cwd)) {
    throw new Error(
      `The dsh session working directory is missing or invalid (received ${JSON.stringify(cwd)}). ${SESSION_WORKDIR_HINT}`,
    )
  }
  return findRepoRoot(cwd)
}

export function scriptCommand(script, args) {
  return `node ${script} ${args.join(' ')}`.trim()
}

/**
 * Run one repository script with the resolved checkout as the subprocess cwd.
 * `spawnProcess` is injectable so tests can assert the cwd without a real
 * checkout; production callers use Node's spawn.
 */
export function runScript(root, script, args, signal, spawnProcess = spawn) {
  const command = scriptCommand(script, args)
  return new Promise((settle) => {
    const child = spawnProcess(process.execPath, [join(root, script), ...args], {
      cwd: root,
      env: process.env,
      signal,
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr?.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      settle({ exitCode: 1, command, stdout, stderr: `${stderr}${error.message}` })
    })
    child.on('close', (code) => {
      settle({ exitCode: code ?? 1, command, stdout, stderr })
    })
  })
}

export function rejectForbidden(args, forbidden = FORBIDDEN_LOOP_FLAGS) {
  for (const flag of args) {
    if (forbidden.includes(flag)) {
      throw new Error(
        `Flag ${flag} is not allowed here. The fix loop must not recapture baselines or accept a target-update.`,
      )
    }
  }
  return args
}

function optionalTarget(target) {
  if (target == null || target === '') return []
  if (typeof target !== 'string' || !/^https?:\/\//i.test(target)) {
    throw new Error('target must be an http(s) origin, with no credentials.')
  }
  return ['--target', target]
}

function optionalRoute(route) {
  if (route == null || route === '') return []
  if (typeof route !== 'string') throw new Error('route must be a route name.')
  return ['--route', route]
}

function traceText(value, name) {
  if (typeof value !== 'string') {
    throw new Error(`${name} must be a non-empty string.`)
  }
  const text = value.trim()
  if (text.length === 0) {
    throw new Error(`${name} must be a non-empty string.`)
  }
  if (text !== value) {
    throw new Error(`${name} must not have leading or trailing whitespace.`)
  }
  if (text.startsWith('-')) {
    throw new Error(`${name} must not start with "-": it could be parsed as a CLI flag.`)
  }
  return text
}

function traceProperty(value) {
  if (typeof value !== 'string') {
    throw new Error('property must be a non-empty CSS property name.')
  }
  const text = value.trim()
  if (text.length === 0) {
    throw new Error('property must be a non-empty CSS property name.')
  }
  if (text !== value) {
    throw new Error('property must not have leading or trailing whitespace.')
  }
  if (!CSS_PROPERTY.test(text)) {
    throw new Error(`property "${text}" is not a supported CSS property name.`)
  }
  // The CLI accepts --property=--card-color, but a separate `--property --target`
  // token pair would be read as flags. There is no target override here, so reject
  // names the CLI would read as flags instead of smuggling arbitrary flags through.
  if (text.startsWith('--') && TRACE_FLAG_NAMES.has(text.slice(2))) {
    throw new Error(
      `property ${text} would be parsed as a CLI flag; use the trace-css CLI with --property=${text} if needed.`,
    )
  }
  return text
}

function optionalTraceText(value, name) {
  if (value == null || value === '') return []
  return [`--${name}`, traceText(value, name)]
}

export function traceCssArgs({
  site,
  route,
  viewport,
  section,
  property,
  side,
  state,
  probe,
  pseudo,
} = {}) {
  const traceSite = assertSiteId(site)
  const traceRoute = traceText(route, 'route')
  const traceViewport = traceText(viewport, 'viewport')
  const traceSection = traceText(section, 'section')
  const traceProp = traceProperty(property)
  if (!TRACE_SIDES.has(side)) {
    throw new Error('side must be "target" or "clone".')
  }
  const args = [
    '--site',
    traceSite,
    '--route',
    traceRoute,
    '--viewport',
    traceViewport,
    '--section',
    traceSection,
    '--property',
    traceProp,
    '--side',
    side,
    ...optionalTraceText(state, 'state'),
    ...optionalTraceText(probe, 'probe'),
    ...optionalTraceText(pseudo, 'pseudo'),
  ]
  return rejectForbidden(args)
}

export function checkGatesArgs({ site, analysisOnly = false }) {
  const args = ['--site', assertSiteId(site)]
  if (analysisOnly === true) args.push('--analysis-only')
  return rejectForbidden(args)
}

export function cloneLoopArgs({ site, conclude = false, writeLesson = false, slug } = {}) {
  const args = ['--site', assertSiteId(site)]
  if (conclude) args.push('--conclude')
  if (writeLesson) {
    if (typeof slug !== 'string' || !SITE_ID.test(slug)) {
      throw new Error('writeLesson requires a kebab-case slug.')
    }
    args.push('--write-lesson', '--slug', slug)
  }
  return rejectForbidden(args)
}

export function captureSectionsArgs({ site, source = 'target', target, route } = {}) {
  const args = ['--site', assertSiteId(site)]
  if (source === 'clone') args.push('--from-clone')
  else if (source === 'target') args.push('--from-target')
  else throw new Error('source must be "target" or "clone".')
  args.push(...optionalTarget(target), ...optionalRoute(route))
  return rejectForbidden(args)
}

export function captureApiArgs({ site, target, route } = {}) {
  return rejectForbidden([
    '--site',
    assertSiteId(site),
    ...optionalTarget(target),
    ...optionalRoute(route),
  ])
}

export function compareTargetArgs({ site, action = 'compare', target, route } = {}) {
  const args = ['--site', assertSiteId(site)]
  if (action === 'accept') args.push('--accept')
  else if (action === 'from-staging') args.push('--from-staging')
  else if (action !== 'compare')
    throw new Error('action must be "compare", "from-staging", or "accept".')
  if (action === 'accept' && (target || route)) {
    throw new Error(
      '--accept only applies a reviewed compare report; do not pass --target or --route.',
    )
  }
  if (action !== 'accept') args.push(...optionalTarget(target), ...optionalRoute(route))
  // --accept is allowed only as the explicit compare-target action, never as a loop flag.
  const forbidden =
    action === 'accept' ? ['--capture-reference', '--update-baseline'] : FORBIDDEN_LOOP_FLAGS
  return rejectForbidden(args, forbidden)
}

export const SCRIPT = {
  checkGates: 'scripts/check-gates.mjs',
  cloneLoop: 'scripts/clone-loop.mjs',
  captureSections: 'scripts/capture-sections.mjs',
  captureApi: 'scripts/capture-api.mjs',
  compareTarget: 'scripts/compare-target.mjs',
  traceCss: 'scripts/trace-css.mjs',
}
