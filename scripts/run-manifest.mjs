import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { writeRunManifest } from '@replica/parity/artifacts'
import { repoRoot } from '@replica/parity/paths'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/run-manifest.mjs --task <id> --command <text> --exit-code <n> [options]
  node scripts/run-manifest.mjs --self-test

Options:
  --run-id <slug>          default: <UTC timestamp>-<task>
  --input <path[,path]>    inputs to hash
  --output <path[,path]>   evidence outputs to hash and classify
  --retain-until <date>    optional YYYY-MM-DD
  --json                   print the manifest

Writes temp/runs/<run-id>/manifest.json. The manifest is not an acceptance
result; it records provenance for evidence produced by a run.`)
}

function list(value) {
  if (typeof value !== 'string') return []
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

function gitInfo() {
  try {
    const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim()
    const dirty =
      execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' }).trim()
        .length > 0
    return { commit, dirty }
  } catch {
    return { commit: null, dirty: null }
  }
}

if (args.help) {
  help()
  process.exit(0)
}

if (args['self-test']) {
  const root = mkdtempSync(join(tmpdir(), 'run-manifest-'))
  try {
    writeFileSync(join(root, 'input.txt'), 'input\n')
    writeFileSync(join(root, 'report.json'), '{}\n')
    const { manifest } = writeRunManifest({
      root,
      runId: 'self-test',
      task: 'TASK-TEST',
      command: 'node --test',
      exitCode: 0,
      inputs: ['input.txt'],
      outputs: ['report.json'],
    })
    if (manifest.runId !== 'self-test' || manifest.outputs[0].kind !== 'evidence') {
      throw new Error('manifest fields are wrong')
    }
    if (!manifest.inputs[0].sha256 || !manifest.outputs[0].sha256) {
      throw new Error('manifest hashes are missing')
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  console.log('run-manifest self-test passed')
  process.exit(0)
}

const task = typeof args.task === 'string' ? args.task : null
if (!task || !/^TASK-[A-Za-z0-9-]+$/.test(task)) {
  console.error('Pass --task TASK-...')
  process.exit(1)
}
if (typeof args.command !== 'string' || !args.command.trim()) {
  console.error('Pass --command "<text>".')
  process.exit(1)
}
const exitCode = Number(args['exit-code'] ?? 0)
if (!Number.isInteger(exitCode)) {
  console.error('--exit-code must be an integer.')
  process.exit(1)
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const runId = typeof args['run-id'] === 'string' ? args['run-id'] : `${stamp}-${task.toLowerCase()}`
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId)) {
  console.error('--run-id must be a slug.')
  process.exit(1)
}

const git = gitInfo()
const { file, manifest } = writeRunManifest({
  root: repoRoot,
  runId,
  task,
  command: args.command,
  exitCode,
  commit: git.commit,
  dirty: git.dirty,
  inputs: list(args.input),
  outputs: list(args.output),
  retainUntil: typeof args['retain-until'] === 'string' ? args['retain-until'] : null,
})
if (args.json) console.log(JSON.stringify(manifest, null, 2))
else console.log(`Wrote ${file}`)
