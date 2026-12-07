import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { auditArtifacts, classifyArtifactPath, cleanTempCache } from './artifacts.js'

test('artifact paths are classified as evidence, log, cache, or workspace', () => {
  assert.equal(classifyArtifactPath('temp/run/clone-loop/example/report.json'), 'evidence')
  assert.equal(
    classifyArtifactPath('temp/run/clone-loop/example/actual/home.desktop.png'),
    'evidence',
  )
  assert.equal(classifyArtifactPath('temp/run/notes.log'), 'log')
  assert.equal(classifyArtifactPath('temp/run/package.json'), 'workspace')
  assert.equal(classifyArtifactPath('temp/run/src/app.ts'), 'workspace')
  assert.equal(classifyArtifactPath('temp/run/node_modules/pkg/index.js'), 'cache')
  assert.equal(classifyArtifactPath('temp/run/.env'), 'secret-risk')
})

test('artifact audit and cache cleanup preserve evidence', () => {
  const root = mkdtempSync(join(tmpdir(), 'artifacts-'))
  mkdirSync(join(root, 'temp/run/clone-loop/example'), { recursive: true })
  mkdirSync(join(root, 'temp/run/node_modules/pkg'), { recursive: true })
  mkdirSync(join(root, 'temp/run/src'), { recursive: true })
  writeFileSync(join(root, 'temp/run/clone-loop/example/report.json'), '{"complete":true}\n')
  writeFileSync(join(root, 'temp/run/node_modules/pkg/index.js'), 'module.exports = 1\n')
  writeFileSync(join(root, 'temp/run/src/app.ts'), 'export const app = true\n')
  writeFileSync(join(root, 'temp/run/run.log'), 'log\n')

  const summary = auditArtifacts(join(root, 'temp'))
  assert.equal(summary.kinds.evidence.files, 1)
  assert.equal(summary.kinds.cache.files, 1)
  assert.equal(summary.kinds.log.files, 1)
  assert.equal(summary.kinds.workspace.files, 1)

  const dry = cleanTempCache(join(root, 'temp'), { dryRun: true })
  assert.equal(dry.removed.length > 0, true)
  assert.equal(dry.dryRun, true)
  assert.equal(auditArtifacts(join(root, 'temp')).kinds.cache.files, 1)

  const cleaned = cleanTempCache(join(root, 'temp'), { dryRun: false })
  assert.equal(cleaned.removed.length > 0, true)
  assert.equal(auditArtifacts(join(root, 'temp')).kinds.cache?.files ?? 0, 0)
  assert.equal(auditArtifacts(join(root, 'temp')).kinds.evidence.files, 1)
  rmSync(root, { recursive: true, force: true })
})

test('run manifests bind evidence to input hashes', async () => {
  const { writeRunManifest, verifyRunManifest } = await import('./artifacts.js')
  const root = mkdtempSync(join(tmpdir(), 'manifest-'))
  try {
    mkdirSync(join(root, 'temp/clone-loop/x'), { recursive: true })
    writeFileSync(join(root, 'profile.json'), '{"a":1}\n')
    writeFileSync(join(root, 'temp/clone-loop/x/report.json'), '{"complete":true}\n')
    const { file } = writeRunManifest({
      root,
      runId: 'run-1',
      task: 'TASK-TEST',
      command: 'node test',
      exitCode: 0,
      inputs: ['profile.json'],
      outputs: ['temp/clone-loop/x/report.json'],
    })
    const manifest = `temp/runs/run-1/manifest.json`
    assert.equal(verifyRunManifest(root, manifest).ok, true)
    writeFileSync(join(root, 'profile.json'), '{"a":2}\n')
    const stale = verifyRunManifest(root, manifest)
    assert.equal(stale.ok, false)
    assert.match(stale.errors.join('\n'), /input changed/)
    assert.equal(verifyRunManifest(root, 'temp/runs/missing/manifest.json').ok, false)
    assert.equal(file.includes('temp/runs/run-1/manifest.json'), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
