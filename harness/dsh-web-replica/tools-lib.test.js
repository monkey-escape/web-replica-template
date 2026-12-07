import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  captureApiArgs,
  captureSectionsArgs,
  checkGatesArgs,
  cloneLoopArgs,
  compareTargetArgs,
  findRepoRoot,
  resolveSessionRepoRoot,
  runScript,
  traceCssArgs,
} from './tools-lib.js'

test('script arg helpers keep site-id safety and refuse fix-loop baseline flags', () => {
  assert.deepEqual(checkGatesArgs({ site: 'example' }), ['--site', 'example'])
  assert.deepEqual(checkGatesArgs({ site: 'example', analysisOnly: true }), [
    '--site',
    'example',
    '--analysis-only',
  ])
  assert.deepEqual(cloneLoopArgs({ site: 'example' }), ['--site', 'example'])
  assert.deepEqual(cloneLoopArgs({ site: 'example', conclude: true }), [
    '--site',
    'example',
    '--conclude',
  ])
  assert.deepEqual(cloneLoopArgs({ site: 'example', writeLesson: true, slug: 'first-pass' }), [
    '--site',
    'example',
    '--write-lesson',
    '--slug',
    'first-pass',
  ])
  assert.deepEqual(captureSectionsArgs({ site: 'example' }), ['--site', 'example', '--from-target'])
  assert.deepEqual(captureSectionsArgs({ site: 'example', source: 'clone' }), [
    '--site',
    'example',
    '--from-clone',
  ])
  assert.deepEqual(captureApiArgs({ site: 'example', route: 'home' }), [
    '--site',
    'example',
    '--route',
    'home',
  ])
  assert.deepEqual(compareTargetArgs({ site: 'example' }), ['--site', 'example'])
  assert.deepEqual(compareTargetArgs({ site: 'example', action: 'from-staging' }), [
    '--site',
    'example',
    '--from-staging',
  ])
  assert.deepEqual(compareTargetArgs({ site: 'example', action: 'accept' }), [
    '--site',
    'example',
    '--accept',
  ])
  assert.deepEqual(captureSectionsArgs({ site: 'example', target: 'https://www.example.com' }), [
    '--site',
    'example',
    '--from-target',
    '--target',
    'https://www.example.com',
  ])
  assert.deepEqual(compareTargetArgs({ site: 'example', target: 'https://www.example.com' }), [
    '--site',
    'example',
    '--target',
    'https://www.example.com',
  ])
  const traceBase = {
    site: 'example',
    route: 'home',
    viewport: 'desktop',
    section: 'hero',
    property: 'color',
    side: 'clone',
  }
  assert.deepEqual(traceCssArgs(traceBase), [
    '--site',
    'example',
    '--route',
    'home',
    '--viewport',
    'desktop',
    '--section',
    'hero',
    '--property',
    'color',
    '--side',
    'clone',
  ])
  assert.deepEqual(
    traceCssArgs({
      ...traceBase,
      property: '--card-color',
      side: 'target',
      state: 'menu-open',
      probe: 'heading',
      pseudo: 'before',
    }),
    [
      '--site',
      'example',
      '--route',
      'home',
      '--viewport',
      'desktop',
      '--section',
      'hero',
      '--property',
      '--card-color',
      '--side',
      'target',
      '--state',
      'menu-open',
      '--probe',
      'heading',
      '--pseudo',
      'before',
    ],
  )
  assert.deepEqual(
    traceCssArgs({ ...traceBase, state: '', probe: null, pseudo: undefined }),
    traceCssArgs(traceBase),
  )
  const noTargetOverride = traceCssArgs({ ...traceBase, target: 'https://www.example.com' })
  assert.ok(!noTargetOverride.includes('--target'))
  assert.ok(!noTargetOverride.includes('https://www.example.com'))

  assert.throws(() => checkGatesArgs({ site: 'Bad Id' }), /kebab-case/)
  assert.throws(() => cloneLoopArgs({ site: 'example', writeLesson: true }), /slug/)
  assert.throws(() => captureSectionsArgs({ site: 'example', source: 'both' }), /source/)
  assert.throws(
    () =>
      compareTargetArgs({ site: 'example', action: 'accept', target: 'https://www.example.com' }),
    /--accept/,
  )
  assert.throws(() => traceCssArgs({ ...traceBase, side: 'both' }), /target.*clone/)
  assert.throws(() => traceCssArgs({ ...traceBase, route: '--target' }), /CLI flag/)
  assert.throws(() => traceCssArgs({ ...traceBase, property: '--target' }), /CLI flag/)
  assert.throws(
    () => traceCssArgs({ ...traceBase, property: '--accept' }),
    /not allowed here|CLI flag/,
  )
  assert.throws(() => traceCssArgs({ ...traceBase, property: 'color: red' }), /property/)
  assert.throws(() => traceCssArgs({ ...traceBase, property: ' color ' }), /whitespace/)
  assert.throws(() => traceCssArgs({ ...traceBase, section: 'hero ' }), /whitespace/)
  assert.throws(() => traceCssArgs({ ...traceBase, viewport: '' }), /viewport/)
  assert.doesNotMatch(
    cloneLoopArgs({ site: 'example', conclude: true }).join(' '),
    /capture-reference|update-baseline|--accept/,
  )
})

function makeCheckout() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'replica-root-')))
  mkdirSync(join(root, 'scripts'))
  writeFileSync(join(root, 'scripts/clone-loop.mjs'), '// test\n')
  writeFileSync(join(root, 'AGENTS.md'), '# test\n')
  return root
}

test('findRepoRoot walks up to a checkout that has the replica scripts', () => {
  const root = makeCheckout()
  const nested = join(root, 'apps/web')
  mkdirSync(nested, { recursive: true })
  assert.equal(findRepoRoot(nested), root)
  assert.throws(() => findRepoRoot(tmpdir()), /Not inside a web-replica checkout/)
  rmSync(root, { recursive: true, force: true })
})

test('session working directory drives the checkout root, not the host process cwd', async () => {
  const root = makeCheckout()
  const nested = join(root, 'packages/parity')
  mkdirSync(nested, { recursive: true })
  const agent = { id: 'session-a' }
  const signal = new AbortController().signal
  let ensured
  const ctx = {
    workingDirectory: {
      async ensure(receivedAgent, receivedSignal) {
        ensured = { agent: receivedAgent, signal: receivedSignal }
        return nested
      },
    },
  }

  const resolved = await resolveSessionRepoRoot({ agent, signal }, ctx)

  assert.equal(resolved, root)
  assert.notEqual(resolved, process.cwd())
  assert.equal(ensured.agent, agent)
  assert.equal(ensured.signal, signal)
  rmSync(root, { recursive: true, force: true })
})

test('the spawned script runs with the session checkout as cwd', async () => {
  const root = makeCheckout()
  writeFileSync(join(root, 'scripts/echo-cwd.mjs'), 'process.stdout.write(process.cwd())\n')
  const nested = join(root, 'apps/web')
  mkdirSync(nested, { recursive: true })
  const agent = { id: 'session-b' }
  const signal = new AbortController().signal
  const ctx = {
    workingDirectory: {
      async ensure() {
        return nested
      },
    },
  }

  const resolved = await resolveSessionRepoRoot({ agent, signal }, ctx)
  const result = await runScript(resolved, 'scripts/echo-cwd.mjs', [], signal)

  assert.equal(result.exitCode, 0)
  assert.equal(result.stdout, root)
  assert.notEqual(result.stdout, process.cwd())
  rmSync(root, { recursive: true, force: true })
})

test('trace-css spawn keeps the exact argv and cannot smuggle a target override', async () => {
  const root = makeCheckout()
  writeFileSync(
    join(root, 'scripts/argv.mjs'),
    'process.stdout.write(JSON.stringify(process.argv.slice(2)))\n',
  )
  const nested = join(root, 'apps/web')
  mkdirSync(nested, { recursive: true })
  const agent = { id: 'session-trace' }
  const signal = new AbortController().signal
  const ctx = {
    workingDirectory: {
      async ensure() {
        return nested
      },
    },
  }
  const args = traceCssArgs({
    site: 'example',
    route: 'home',
    viewport: 'mobile',
    section: 'hero',
    property: '--card-color',
    side: 'target',
    state: 'menu-open',
    probe: 'heading',
    pseudo: 'before',
    target: 'https://www.example.com',
  })

  const resolved = await resolveSessionRepoRoot({ agent, signal }, ctx)
  const result = await runScript(resolved, 'scripts/argv.mjs', args, signal)

  assert.equal(result.exitCode, 0)
  assert.deepEqual(JSON.parse(result.stdout), args)
  assert.ok(!args.includes('--target'))
  assert.ok(!args.includes('https://www.example.com'))
  rmSync(root, { recursive: true, force: true })
})

test('a missing agent is a diagnostic error and never falls back to the host cwd', async () => {
  const ctx = {
    workingDirectory: {
      async ensure() {
        throw new Error('ensure must not be called without an agent')
      },
    },
  }
  await assert.rejects(resolveSessionRepoRoot(undefined, ctx), /no exec\.agent/)
  await assert.rejects(
    resolveSessionRepoRoot({ signal: new AbortController().signal }, ctx),
    /no exec\.agent/,
  )
})

test('a host without workingDirectory.ensure is a diagnostic error', async () => {
  const agent = { id: 'session-c' }
  const signal = new AbortController().signal
  await assert.rejects(
    resolveSessionRepoRoot({ agent, signal }, {}),
    /does not expose workingDirectory\.ensure/,
  )
  await assert.rejects(
    resolveSessionRepoRoot({ agent, signal }, { workingDirectory: {} }),
    /does not expose workingDirectory\.ensure/,
  )
})

test('an unavailable session working directory becomes a diagnostic error', async () => {
  const agent = { id: 'session-d' }
  const signal = new AbortController().signal
  const cause = new Error('directory does not exist')
  const ctx = {
    workingDirectory: {
      async ensure() {
        throw cause
      },
    },
  }
  await assert.rejects(resolveSessionRepoRoot({ agent, signal }, ctx), (error) => {
    assert.match(
      error.message,
      /Cannot resolve the dsh session working directory: directory does not exist/,
    )
    assert.match(error.message, /Refusing to fall back/)
    assert.equal(error.cause, cause)
    return true
  })
})

test('a missing, empty, or relative session directory is rejected', async () => {
  const agent = { id: 'session-e' }
  const signal = new AbortController().signal
  for (const value of [undefined, null, '', 'apps/web']) {
    const ctx = {
      workingDirectory: {
        async ensure() {
          return value
        },
      },
    }
    await assert.rejects(resolveSessionRepoRoot({ agent, signal }, ctx), /missing or invalid/)
  }
})

test('a session outside any replica checkout is rejected with its starting path', async () => {
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'replica-outside-')))
  const agent = { id: 'session-f' }
  const signal = new AbortController().signal
  const ctx = {
    workingDirectory: {
      async ensure() {
        return outside
      },
    },
  }
  await assert.rejects(
    resolveSessionRepoRoot({ agent, signal }, ctx),
    new RegExp(
      `Not inside a web-replica checkout from ${JSON.stringify(outside).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    ),
  )
  rmSync(outside, { recursive: true, force: true })
})
