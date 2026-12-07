#!/usr/bin/env node
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { loadProfile } from '@replica/parity/profile'
import { repoRoot } from '@replica/parity/paths'
import { auditRuntimeClosure } from '@replica/parity/runtime-closure'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/check-runtime.mjs --site <site-id> [--root <dir>] [--json]

Scans apps/web HTML/CSS/JS for target-origin runtime references, including
canonical, og:image, preconnect, srcset, CSS url() and @import. Exit 1 on any
target hotlink. Results go to temp/runtime/<site-id>.json.`)
}

if (args.help || typeof args.site !== 'string') {
  help()
  process.exit(args.help ? 0 : 1)
}

const profile = loadProfile(args.site, repoRoot)
if (!profile.targetBaseUrl) {
  console.error('No targetBaseUrl in profile.')
  process.exit(1)
}
const root = resolve(repoRoot, String(args.root ?? 'apps/web'))
const skip = new Set(['node_modules', 'dist', '.git', 'temp'])
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue
    const file = join(dir, name)
    const stat = statSync(file)
    if (stat.isDirectory()) {
      walk(file)
      continue
    }
    const kind = name.endsWith('.html')
      ? 'html'
      : name.endsWith('.css')
        ? 'css'
        : name.endsWith('.js')
          ? 'js'
          : null
    if (!kind) continue
    files.push({ file: relative(root, file), kind, content: readFileSync(file, 'utf8') })
  }
}
walk(root)
const result = auditRuntimeClosure({
  files,
  targetOrigin: profile.targetBaseUrl,
  base: profile.baseUrl,
})
const output = { siteId: args.site, root, ...result }
const out = resolve(repoRoot, 'temp/runtime', `${args.site}.json`)
mkdirSync(resolve(repoRoot, 'temp/runtime'), { recursive: true })
writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`)

if (args.json) console.log(JSON.stringify(output, null, 2))
else {
  for (const finding of result.findings) {
    console.error(`${finding.file}:${finding.line ?? '?'} ${finding.url}`)
  }
  console.log(`${result.ok ? 'ok' : 'failed'} ${result.counts.findings} finding(s); wrote ${out}`)
}
process.exit(result.ok ? 0 : 1)
