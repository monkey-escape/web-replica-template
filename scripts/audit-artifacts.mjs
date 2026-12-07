import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { auditArtifacts, classifyArtifactPath, cleanTempCache } from '@replica/parity/artifacts'
import { repoRoot } from '@replica/parity/paths'

const args = parseArgs(process.argv.slice(2))
const tempRoot = resolve(repoRoot, 'temp')

function help() {
  console.log(`Usage:
  node scripts/audit-artifacts.mjs [--json] [--top <n>]
  node scripts/audit-artifacts.mjs --apply-clean [--purge-workspaces] [--json]
  node scripts/audit-artifacts.mjs --self-test

Scans temp/ and classifies artifacts:
  evidence   reports, summaries, provenance, screenshots
  log        *.log, *.jsonl, *.sha, other JSON/text
  workspace  copied source trees
  cache      node_modules, dist, .wrangler, .vite, .turbo
  secret-risk  .env, local wrangler/deploy config, keys

--apply-clean deletes only cache directories under temp/.
--purge-workspaces additionally deletes directories named workspace or *-workspace.
Evidence and logs are preserved. Default is a dry audit.`)
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(1)} ${units[unit]}`
}

function printSummary(summary) {
  console.log(`temp: ${summary.root}`)
  console.log(`total: ${formatBytes(summary.totalBytes)} / ${summary.totalFiles} files`)
  for (const [kind, item] of Object.entries(summary.kinds).sort(
    (a, b) => b[1].bytes - a[1].bytes,
  )) {
    console.log(
      `  ${kind.padEnd(12)} ${formatBytes(item.bytes).padStart(10)} / ${item.files} files`,
    )
  }
  console.log('top entries:')
  for (const item of summary.top.slice(0, Number(args.top) || 10)) {
    console.log(`  ${formatBytes(item.bytes).padStart(10)} / ${item.files} files  ${item.path}`)
  }
  if (summary.secretRisks.length > 0) {
    console.log('secret-risk names (path only):')
    for (const file of summary.secretRisks) console.log(`  ${file}`)
  }
}

if (args.help) {
  help()
  process.exit(0)
}

if (args['self-test']) {
  const cases = [
    ['temp/run/clone-loop/x/report.json', 'evidence'],
    ['temp/run/node_modules/pkg/index.js', 'cache'],
    ['temp/run/src/app.ts', 'workspace'],
    ['temp/run/run.log', 'log'],
    ['temp/run/.env', 'secret-risk'],
  ]
  for (const [file, kind] of cases) {
    if (classifyArtifactPath(file) !== kind) {
      throw new Error(`classifyArtifactPath(${file}) != ${kind}`)
    }
  }
  const root = mkdtempSync(join(tmpdir(), 'audit-self-'))
  try {
    mkdirSync(join(root, 'run/node_modules/pkg'), { recursive: true })
    mkdirSync(join(root, 'run/clone-loop/x'), { recursive: true })
    writeFileSync(join(root, 'run/node_modules/pkg/index.js'), 'x\n')
    writeFileSync(join(root, 'run/clone-loop/x/report.json'), '{}\n')
    const summary = auditArtifacts(root)
    if ((summary.kinds.evidence?.files ?? 0) < 1) throw new Error('evidence not counted')
    const cleaned = cleanTempCache(root, { dryRun: false })
    if (cleaned.removed.length !== 1) throw new Error('cache cleanup did not remove one dir')
    if ((auditArtifacts(root).kinds.cache?.files ?? 0) !== 0) {
      throw new Error('cache still present')
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  console.log('audit-artifacts self-test passed')
  process.exit(0)
}

const summary = auditArtifacts(tempRoot)
if (args['apply-clean']) {
  const result = cleanTempCache(tempRoot, {
    dryRun: false,
    purgeWorkspaces: args['purge-workspaces'] === true,
  })
  if (args.json) {
    console.log(JSON.stringify({ summary, cleaned: result }, null, 2))
  } else {
    printSummary(summary)
    console.log(
      `cleaned ${result.removed.length} cache dir(s), ${formatBytes(result.bytes)} / ${result.files} files`,
    )
  }
  process.exit(0)
}
if (args.json) {
  console.log(JSON.stringify(summary, null, 2))
} else {
  printSummary(summary)
}
