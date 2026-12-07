import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { checkGates } from './gates.js'
import { repoRoot } from './paths.js'

const SITE = 'demo'

function passing(phase) {
  return {
    phase,
    siteId: SITE,
    complete: true,
    results: [
      {
        route: 'home',
        viewport: 'desktop',
        mode: 'strict',
        path: '/',
        pass: true,
        failures: [],
        sections: [],
      },
    ],
  }
}

function failingMeasure() {
  return {
    phase: 'measure',
    siteId: SITE,
    complete: true,
    results: [
      {
        route: 'home',
        viewport: 'desktop',
        mode: 'strict',
        path: '/',
        pass: false,
        failures: [{ kind: 'missing', key: 'components', item: 'site-header' }],
        sections: [
          {
            id: 'site-header',
            pass: false,
            score: 0,
            reason: 'missing',
            stage: 'component',
            failures: [{ kind: 'missing', key: 'components', item: 'site-header' }],
          },
        ],
      },
    ],
  }
}

function failingVisual() {
  return {
    phase: 'visual',
    siteId: SITE,
    complete: true,
    results: [
      {
        route: 'home',
        viewport: 'desktop',
        mode: 'strict',
        path: '/',
        pass: false,
        failures: [{ kind: 'pixel-diff', key: 'visual', item: '12 pixels' }],
        sections: [{ id: 'hero', pass: false, score: 0.4, reason: 'pixel-diff' }],
      },
    ],
  }
}

function writeSite(root) {
  const site = join(root, 'fixtures/sites', SITE)
  mkdirSync(join(site, 'analysis/screenshots'), { recursive: true })
  mkdirSync(join(site, 'assets'), { recursive: true })
  mkdirSync(join(site, 'api'), { recursive: true })
  mkdirSync(join(root, 'docs/experience/lessons'), { recursive: true })
  mkdirSync(join(root, 'apps/web'), { recursive: true })
  writeFileSync(
    join(site, 'analysis/overview.md'),
    'screenshot structure component interaction token',
  )
  writeFileSync(join(site, 'analysis/tokens.json'), '{}\n')
  writeFileSync(
    join(site, 'analysis/components.md'),
    `# Components

shared-components: site-header

## Shared

- \`site-header\` — routes: \`/\`, \`/about/\`

## Page-specific

- \`hero\` — \`/\`
`,
  )
  writeFileSync(join(site, 'analysis/interactions.md'), 'interactions\n')
  writeFileSync(join(site, 'analysis/screenshots/README.md'), 'screenshots\n')
  writeFileSync(join(site, 'assets/README.md'), 'assets\n')
  writeFileSync(
    join(site, 'api/manifest.json'),
    JSON.stringify({ siteId: SITE, apiMocks: 'none', items: [] }),
  )
  writeFileSync(join(site, 'traps-checked.md'), 'active-traps: none\n')
  writeFileSync(join(root, 'docs/experience/traps.md'), '# Traps\n')
  writeFileSync(join(root, 'docs/experience/lessons/README.md'), '# Lessons\n')
}

function createCheckout() {
  const root = mkdtempSync(join(tmpdir(), 'clone-loop-'))
  mkdirSync(join(root, 'packages/parity'), { recursive: true })
  cpSync(join(repoRoot, 'packages/parity/package.json'), join(root, 'packages/parity/package.json'))
  cpSync(join(repoRoot, 'packages/parity/src'), join(root, 'packages/parity/src'), {
    recursive: true,
  })
  mkdirSync(join(root, 'scripts'), { recursive: true })
  cpSync(join(repoRoot, 'scripts/clone-loop.mjs'), join(root, 'scripts/clone-loop.mjs'))
  mkdirSync(join(root, 'node_modules/@replica'), { recursive: true })
  symlinkSync(join(root, 'packages/parity'), join(root, 'node_modules/@replica/parity'), 'dir')
  symlinkSync(
    join(repoRoot, 'packages/parity/node_modules/parse5'),
    join(root, 'node_modules/parse5'),
    'dir',
  )
  writeSite(root)
  const gates = checkGates(SITE, root)
  assert.deepEqual(gates.errors, [], gates.errors.join('\n'))
  return root
}

function writePhase(root, phase, { code = 0, report, marker } = {}) {
  const dir = join(root, 'tests/parity')
  mkdirSync(dir, { recursive: true })
  const lines = []
  if (marker) {
    lines.push(`import { writeFileSync } from 'node:fs'`)
    lines.push(`writeFileSync(${JSON.stringify(marker)}, 'ran')`)
  }
  if (report) {
    lines.push(`import { writeFileSync } from 'node:fs'`)
    lines.push(`const out = process.argv[process.argv.indexOf('--out') + 1]`)
    lines.push(`writeFileSync(out, ${JSON.stringify(JSON.stringify(report))})`)
  }
  lines.push(`process.exit(${code})`)
  writeFileSync(join(dir, `${phase}.mjs`), `${lines.join('\n')}\n`)
}

function preseedStaleReports(root) {
  const dir = join(root, 'temp/clone-loop', SITE)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'measure.json'), JSON.stringify(passing('measure')))
  writeFileSync(join(dir, 'visual.json'), JSON.stringify(passing('visual')))
  // 上一轮汇总只作为历史，不能证明本轮阶段通过。
  writeFileSync(
    join(dir, 'report.json'),
    JSON.stringify({
      siteId: SITE,
      status: 'ready_for_review',
      complete: true,
      passed: ['home@desktop'],
      memory: { resolved: [], open: [], regressions: [], repeatCount: 0 },
    }),
  )
}

function runLoop(root) {
  const proc = spawnSync(process.execPath, [join(root, 'scripts/clone-loop.mjs'), '--site', SITE], {
    cwd: root,
    encoding: 'utf8',
  })
  const reportFile = join(root, 'temp/clone-loop', SITE, 'report.json')
  assert.equal(
    existsSync(reportFile),
    true,
    `clone-loop did not write a report\nstdout:\n${proc.stdout}\nstderr:\n${proc.stderr}`,
  )
  return { proc, report: JSON.parse(readFileSync(reportFile, 'utf8')) }
}

test('a failed measure without a current result cannot reuse a stale passing report', (t) => {
  const root = createCheckout()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  preseedStaleReports(root)
  writePhase(root, 'measure', { code: 1 })
  writePhase(root, 'visual', { code: 0, report: passing('visual') })

  const { proc, report } = runLoop(root)
  assert.equal(proc.status, 1, proc.stderr)
  assert.equal(report.status, 'incomplete')
  assert.equal(report.complete, false)
  assert.equal(report.stage, 'measure')
  assert.equal(report.incomplete?.phase, 'measure')
  assert.match(report.incomplete?.reason ?? '', /produced no result/)
  assert.equal(report.phaseFailures?.[0]?.phase, 'measure')
  assert.equal(report.phaseFailures?.[0]?.status, 'missing')
  assert.equal(report.phaseFailures?.[0]?.exitCode, 1)
  assert.match(report.brief, /status=incomplete stage=measure/)
})

test('a failed visual without a current result cannot reuse a stale passing report', (t) => {
  const root = createCheckout()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  preseedStaleReports(root)
  writePhase(root, 'measure', { code: 0, report: passing('measure') })
  writePhase(root, 'visual', { code: 1 })

  const { proc, report } = runLoop(root)
  assert.equal(proc.status, 1, proc.stderr)
  assert.equal(report.status, 'incomplete')
  assert.equal(report.complete, false)
  assert.equal(report.stage, 'visual')
  assert.equal(report.incomplete?.phase, 'visual')
  assert.match(report.incomplete?.reason ?? '', /produced no result/)
  assert.equal(report.phaseFailures?.[0]?.phase, 'visual')
  assert.equal(report.phaseFailures?.[0]?.status, 'missing')
  assert.equal(report.phaseFailures?.[0]?.exitCode, 1)
})

test('a phase that writes complete:false reports incomplete with its reason', (t) => {
  const root = createCheckout()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writePhase(root, 'measure', {
    code: 1,
    report: {
      phase: 'measure',
      siteId: SITE,
      complete: false,
      error: 'browser launch failed',
      results: [],
    },
  })
  writePhase(root, 'visual', { code: 0, report: passing('visual') })

  const { proc, report } = runLoop(root)
  assert.equal(proc.status, 1, proc.stderr)
  assert.equal(report.status, 'incomplete')
  assert.equal(report.stage, 'measure')
  assert.match(report.incomplete?.reason ?? '', /browser launch failed/)
  assert.equal(report.phaseFailures?.[0]?.status, 'incomplete')
})

test('a current failed measure is adjudicated normally and still skips visual', (t) => {
  const root = createCheckout()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  preseedStaleReports(root)
  const marker = join(root, 'visual-ran.txt')
  writePhase(root, 'measure', { code: 1, report: failingMeasure() })
  writePhase(root, 'visual', { code: 0, report: passing('visual'), marker })

  const { proc, report } = runLoop(root)
  assert.equal(proc.status, 2, proc.stderr)
  assert.equal(report.status, 'failed')
  assert.equal(report.complete, true)
  assert.equal(report.stage, 'component')
  assert.equal(report.next?.section, 'site-header')
  assert.equal(report.skippedVisual, true)
  assert.equal(report.incomplete, undefined)
  assert.equal(report.phaseFailures, undefined)
  assert.equal(existsSync(marker), false, 'visual must stay skipped while an earlier stage fails')
})

test('a current failed visual result still produces a normal residual verdict', (t) => {
  const root = createCheckout()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writePhase(root, 'measure', { code: 0, report: passing('measure') })
  writePhase(root, 'visual', { code: 1, report: failingVisual() })

  const { proc, report } = runLoop(root)
  assert.equal(proc.status, 2, proc.stderr)
  assert.equal(report.status, 'failed')
  assert.equal(report.complete, true)
  assert.equal(report.skippedVisual, false)
  assert.equal(report.next?.section, 'hero')
  assert.equal(report.incomplete, undefined)
  assert.equal(report.phaseFailures, undefined)
})

test('a complete phase report without a results array cannot enter adjudication', (t) => {
  const root = createCheckout()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writePhase(root, 'measure', {
    code: 0,
    report: { phase: 'measure', siteId: SITE, complete: true },
  })
  writePhase(root, 'visual', { code: 0, report: passing('visual') })

  const { proc, report } = runLoop(root)
  assert.equal(proc.status, 1, proc.stderr)
  assert.equal(report.status, 'incomplete')
  assert.equal(report.complete, false)
  assert.equal(report.stage, 'measure')
  assert.equal(report.incomplete?.phase, 'measure')
  assert.match(report.incomplete?.reason ?? '', /results/)
  assert.equal(report.phaseFailures?.[0]?.phase, 'measure')
  assert.equal(report.phaseFailures?.[0]?.status, 'invalid')
  assert.match(report.brief, /status=incomplete stage=measure/)
})

test('an interrupted visual phase keeps the previous defect memory across rounds', (t) => {
  const root = createCheckout()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writePhase(root, 'measure', { code: 0, report: passing('measure') })

  // 第一轮：视觉差异真实复现，记忆里应有一条未解决缺陷和重复次数 1。
  writePhase(root, 'visual', { code: 1, report: failingVisual() })
  const first = runLoop(root)
  assert.equal(first.proc.status, 2, first.proc.stderr)
  assert.equal(first.report.status, 'failed')
  assert.equal(first.report.next?.section, 'hero')
  assert.equal(first.report.memory?.repeatCount, 1)
  assert.equal(first.report.memory?.open?.length, 1)
  assert.deepEqual(first.report.memory?.resolved, [])
  assert.deepEqual(first.report.memory?.regressions, [])

  // 第二轮：视觉中断且未写本轮结果。不得把已知缺陷移进已解决项，也不得推进重复次数。
  writePhase(root, 'visual', { code: 1 })
  const interrupted = runLoop(root)
  assert.equal(interrupted.proc.status, 1, interrupted.proc.stderr)
  assert.equal(interrupted.report.status, 'incomplete')
  assert.equal(interrupted.report.stage, 'visual')
  assert.equal(interrupted.report.incomplete?.phase, 'visual')
  assert.equal(interrupted.report.memory?.repeatCount, 1)
  assert.equal(interrupted.report.memory?.open?.length, 1)
  assert.equal(interrupted.report.memory?.open?.[0]?.section, 'hero')
  assert.deepEqual(interrupted.report.memory?.resolved, [])
  assert.deepEqual(interrupted.report.memory?.regressions, [])

  // 第三轮：同一视觉差异再次复现，应继续累计重复次数，而不是被当作回归。
  writePhase(root, 'visual', { code: 1, report: failingVisual() })
  const third = runLoop(root)
  assert.equal(third.proc.status, 2, third.proc.stderr)
  assert.equal(third.report.status, 'failed')
  assert.equal(third.report.memory?.repeatCount, 2)
  assert.equal(third.report.memory?.open?.length, 1)
  assert.deepEqual(third.report.memory?.resolved, [])
  assert.deepEqual(third.report.memory?.regressions, [])
  assert.equal(third.report.residuals?.[0]?.regression, undefined)
})
