#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, resolve } from 'node:path'
import { parseArgs } from '@replica/parity/args'
import { splitHtmlBlocks } from '@replica/parity/html-split'

const args = parseArgs(process.argv.slice(2))

function help() {
  console.log(`Usage:
  node scripts/split-html.mjs --file <html> [--write] [--out-dir <dir>] [--prefix <name>]
    [--tags header,footer,section] [--json]

Top-level splitter for capture-heavy HTML. It parses with parse5, splits only
body-level header/footer and main-level section nodes, writes exact source
slices, and replaces them with include comments. Nested sections stay intact.

Without --write it prints the plan only.`)
}

if (args.help || !args.file) {
  help()
  process.exit(args.help ? 0 : 1)
}

const file = resolve(String(args.file))
const source = readFileSync(file, 'utf8')
const prefix = String(args.prefix ?? (basename(file, extname(file)) || 'page'))
const tags = String(args.tags ?? 'header,footer,section')
  .split(',')
  .map((tag) => tag.trim())
  .filter(Boolean)
const outDir = resolve(String(args['out-dir'] ?? dirname(file)))
const result = splitHtmlBlocks(source, { tags, prefix })

if (args.json) {
  console.log(
    JSON.stringify(
      { file, blocks: result.blocks.map(({ source: _source, ...rest }) => rest) },
      null,
      2,
    ),
  )
} else {
  for (const block of result.blocks) {
    console.error(
      `${block.tag}#${block.index} ${block.bytes}B -> ${resolve(outDir, block.include)}${block.id ? ` #${block.id}` : ''}`,
    )
  }
  if (result.blocks.length === 0) console.error('No top-level blocks matched.')
  console.error(`index bytes: ${source.length} -> ${result.html.length}`)
}

if (args.write) {
  mkdirSync(outDir, { recursive: true })
  for (const block of result.blocks) {
    writeFileSync(resolve(outDir, block.include), block.source)
  }
  writeFileSync(file, result.html)
  console.error(`Wrote ${result.blocks.length} partial(s) and ${file}`)
}
