import { resolve } from 'node:path'
import { defineConfig } from 'vite-plus'
import { htmlIncludes } from '../../packages/parity/src/html.js'
import { pageInputs } from '../../packages/parity/src/web-entries.js'

const webRoot = import.meta.dirname

export default defineConfig({
  plugins: [htmlIncludes({ webRoot, root: resolve(webRoot, '../..') })],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/media': 'http://127.0.0.1:3000',
    },
  },
  build: {
    rollupOptions: {
      // 多页入口自动发现，规则见 packages/parity/src/web-entries.js。
      input: pageInputs(webRoot),
    },
  },
})
