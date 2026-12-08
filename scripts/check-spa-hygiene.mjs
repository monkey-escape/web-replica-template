#!/usr/bin/env node
/**
 * 收工复核：在已启用 vue-router 的复刻仓上跑 SPA 内链卫生检查。
 * 与 clone-loop 的 maintainability 使用同一套规则（早拦 + 收工再确认）。
 *
 * Usage: node scripts/check-spa-hygiene.mjs
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkSpaHygiene } from '@replica/parity/maintain'

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const result = checkSpaHygiene(repoRoot)

if (!result.enabled) {
  console.log(JSON.stringify({ ok: true, enabled: false, failures: [] }, null, 2))
  process.exit(0)
}

const ok = result.failures.length === 0
console.log(JSON.stringify({ ok, enabled: true, failures: result.failures }, null, 2))
if (!ok) {
  console.error('SPA hygiene failed:')
  for (const failure of result.failures) {
    console.error(`- ${failure.kind}: ${failure.item}`)
  }
  process.exit(2)
}
