// 测试与任务产物的分类、审计和缓存清理。
// 证据、日志、workspace 源码和缓存分开处理，避免清理时误删失败现场。

import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const CACHE_DIRS = new Set(['node_modules', 'dist', '.wrangler', '.vite', '.turbo'])
const EVIDENCE_JSON = /(?:report|summary|provenance|manifest|audit|baseline)\.json$/i
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i
const LOG = /\.(?:log|jsonl|sha|sha256)$/i
const SECRET_NAME =
  /^(?:\.env(?:\..+)?|wrangler\.local\.jsonc|deploy\.local\.jsonc|id_rsa|id_ed25519|credentials(?:\..+)?|.*\.pem)$/i

/** 单路径分类：cache / evidence / log / workspace / secret-risk / other。 */
export function classifyArtifactPath(relPath) {
  const parts = String(relPath)
    .split(/[\\/]+/)
    .filter(Boolean)
  if (parts.some((part) => CACHE_DIRS.has(part))) return 'cache'
  const name = parts.at(-1) ?? ''
  if (SECRET_NAME.test(name)) return 'secret-risk'
  if (IMAGE.test(name)) return 'evidence'
  if (name === 'package.json' || name === 'pnpm-lock.yaml') return 'workspace'
  if (EVIDENCE_JSON.test(name)) return 'evidence'
  if (LOG.test(name)) return 'log'
  if (/\.(?:json|md|txt|csv)$/i.test(name)) return 'log'
  return 'workspace'
}

function treeSize(dir) {
  let bytes = 0
  let files = 0
  const walk = (current) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      let info
      try {
        info = lstatSync(full)
      } catch {
        continue
      }
      if (info.isDirectory()) {
        walk(full)
      } else if (info.isFile()) {
        bytes += info.size
        files += 1
      }
    }
  }
  walk(dir)
  return { bytes, files }
}

function addKind(summary, kind, bytes, files) {
  summary.kinds[kind] ??= { bytes: 0, files: 0 }
  summary.kinds[kind].bytes += bytes
  summary.kinds[kind].files += files
}

/**
 * 扫描 temp 根目录。node_modules/dist 等只统计体积，不逐文件展开。
 * 返回分类体积、最大的顶层条目和疑似敏感文件名。
 */
export function auditArtifacts(root) {
  const tempRoot = resolve(root)
  const summary = {
    root: tempRoot,
    totalBytes: 0,
    totalFiles: 0,
    kinds: {},
    top: [],
    secretRisks: [],
  }
  if (!existsSync(tempRoot)) return summary

  for (const entry of readdirSync(tempRoot, { withFileTypes: true })) {
    const full = join(tempRoot, entry.name)
    const item = { path: relative(resolve(root, '..'), full), bytes: 0, files: 0, kinds: {} }
    const record = (kind, bytes, files) => {
      item.bytes += bytes
      item.files += files
      addKind(summary, kind, bytes, files)
      item.kinds[kind] ??= { bytes: 0, files: 0 }
      item.kinds[kind].bytes += bytes
      item.kinds[kind].files += files
    }

    const visit = (current) => {
      let entries
      try {
        entries = readdirSync(current, { withFileTypes: true })
      } catch {
        return
      }
      for (const child of entries) {
        const childFull = join(current, child.name)
        if (child.isDirectory()) {
          if (CACHE_DIRS.has(child.name)) {
            const size = treeSize(childFull)
            record('cache', size.bytes, size.files)
          } else {
            visit(childFull)
          }
          continue
        }
        if (!child.isFile()) continue
        let info
        try {
          info = statSync(childFull)
        } catch {
          continue
        }
        const rel = relative(resolve(root, '..'), childFull)
        const kind = classifyArtifactPath(rel)
        record(kind, info.size, 1)
        if (kind === 'secret-risk' && summary.secretRisks.length < 50) {
          summary.secretRisks.push(rel)
        }
      }
    }

    if (entry.isDirectory()) visit(full)
    else if (entry.isFile()) {
      const info = statSync(full)
      const rel = relative(resolve(root, '..'), full)
      record(classifyArtifactPath(rel), info.size, 1)
    }
    summary.totalBytes += item.bytes
    summary.totalFiles += item.files
    summary.top.push(item)
  }

  summary.top.sort((left, right) => right.bytes - left.bytes)
  return summary
}

/** 只删除 temp 下的 node_modules/dist/.wrangler 等缓存目录。 */
export function cleanTempCache(root, { dryRun = true, purgeWorkspaces = false } = {}) {
  const tempRoot = resolve(root)
  const removed = []
  if (!existsSync(tempRoot)) return { removed, bytes: 0, files: 0 }

  const walk = (current) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      if (!entry.isDirectory()) continue
      const cache = CACHE_DIRS.has(entry.name)
      const workspace =
        purgeWorkspaces && (entry.name === 'workspace' || entry.name.endsWith('-workspace'))
      if (!cache && !workspace) {
        walk(full)
        continue
      }
      const size = treeSize(full)
      removed.push({
        path: relative(resolve(root, '..'), full),
        bytes: size.bytes,
        files: size.files,
      })
      if (!dryRun) rmSync(full, { recursive: true, force: true })
    }
  }
  walk(tempRoot)
  return {
    removed,
    bytes: removed.reduce((sum, item) => sum + item.bytes, 0),
    files: removed.reduce((sum, item) => sum + item.files, 0),
    dryRun,
  }
}

export function isInside(base, target) {
  const baseResolved = resolve(base)
  const targetResolved = resolve(target)
  return targetResolved === baseResolved || targetResolved.startsWith(`${baseResolved}${sep}`)
}

function hashFile(file) {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex')
  } catch {
    return null
  }
}

/** 写 temp/runs/<run-id>/manifest.json；路径和哈希用于证据新鲜度检查。 */
export function writeRunManifest({
  root,
  runId,
  task,
  command,
  exitCode,
  startedAt = new Date().toISOString(),
  finishedAt = new Date().toISOString(),
  commit = null,
  dirty = null,
  inputs = [],
  outputs = [],
  retainUntil = null,
}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId)) throw new Error('runId must be a slug')
  const runDir = resolve(root, 'temp/runs', runId)
  mkdirSync(runDir, { recursive: true })
  const manifest = {
    runId,
    task,
    command,
    exitCode,
    startedAt,
    finishedAt,
    commit,
    dirty,
    inputs: inputs.map((item) => ({
      path: item,
      sha256: hashFile(resolve(root, item)),
    })),
    outputs: outputs.map((item) => ({
      path: item,
      kind: classifyArtifactPath(item),
      sha256: hashFile(resolve(root, item)),
    })),
    retainUntil,
  }
  const file = join(runDir, 'manifest.json')
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
  return { file, manifest }
}

/** 读取并校验 manifest：输入/输出哈希必须匹配，且文件仍在 temp 下。 */
export function verifyRunManifest(root, manifestPath) {
  const tempRoot = resolve(root, 'temp')
  const file = resolve(root, manifestPath)
  const errors = []
  if (!isInside(tempRoot, file)) {
    return { ok: false, errors: ['manifest is outside temp/'], file, manifest: null }
  }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return { ok: false, errors: [`manifest unreadable: ${error.message}`], file, manifest: null }
  }
  if (!manifest || typeof manifest !== 'object' || !manifest.runId) {
    return { ok: false, errors: ['manifest has no runId'], file, manifest: null }
  }
  const check = (item, kind) => {
    if (!item || typeof item.path !== 'string') {
      errors.push(`${kind} entry has no path`)
      return
    }
    const actual = hashFile(resolve(root, item.path))
    if (actual === null) errors.push(`${kind} missing: ${item.path}`)
    else if (item.sha256 && actual !== item.sha256) {
      errors.push(`${kind} changed: ${item.path}`)
    }
  }
  for (const item of manifest.inputs ?? []) check(item, 'input')
  for (const item of manifest.outputs ?? []) check(item, 'output')
  return {
    ok: errors.length === 0,
    errors,
    file,
    manifest,
    dirty: manifest.dirty === true,
  }
}

export { CACHE_DIRS }
