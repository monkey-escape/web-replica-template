import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// 多页入口自动发现：webRoot/**/index.html 都是入口，根 index.html 记为 main。
// capture-html --write-clone 生成的新入口因此无需手动登记；partials 不是
// index.html，不会混进来。跳过 node_modules / dist / 点目录。
export function pageInputs(webRoot) {
  const inputs = {}
  const walk = (dir, key) => {
    if (existsSync(join(dir, 'index.html'))) {
      inputs[key === '' ? 'main' : key] = join(dir, 'index.html')
    }
    for (const name of readdirSync(dir)) {
      if (
        name === 'partials' ||
        name === 'node_modules' ||
        name === 'dist' ||
        name.startsWith('.')
      ) {
        continue
      }
      const full = join(dir, name)
      if (!statSync(full).isDirectory()) continue
      walk(full, key === '' ? name : `${key}-${name}`)
    }
  }
  walk(webRoot, '')
  return inputs
}
