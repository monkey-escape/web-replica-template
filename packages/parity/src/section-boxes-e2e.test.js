import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { newPage, screenshotFullPage, withBrowser } from './browser.js'
import { readSectionBoxes } from './sections.js'

// trap-0017 的实测契约（Chromium captureBeyondViewport）：
// - scroll 0：fixed 渲染在页面顶部（rect.y），sticky 渲染在布局位置；
// - 滚动后：fixed 不进入整页截图（"none"），sticky 渲染在当前卡住位置
//   = rect.y + scrollY。
// 测框公式必须与截图渲染位置一致：fixed 不加滚动偏移，sticky 保留。
const PAGE = `<!DOCTYPE html>
<style>
  html { scrollbar-width: none; }
  body { margin: 0; }
  .fixed { position: fixed; top: 0; left: 0; width: 100%; height: 60px; background: rgb(255, 0, 0); }
  .spacer { height: 100px; background: rgb(240, 240, 240); }
  .sticky { position: sticky; top: 0; height: 60px; background: rgb(0, 0, 255); }
  .flow { height: 2400px; background: rgb(0, 160, 0); }
</style>
<div class="fixed"></div>
<div class="spacer"></div>
<div class="sticky"></div>
<div class="flow"></div>`

function rowsOfColor(image, rgb) {
  const rows = []
  for (let y = 0; y < image.height; y += 1) {
    const idx = (y * image.width + 4) * 4
    if (
      Math.abs(image.data[idx] - rgb[0]) < 12 &&
      Math.abs(image.data[idx + 1] - rgb[1]) < 12 &&
      Math.abs(image.data[idx + 2] - rgb[2]) < 12
    ) {
      rows.push(y)
    }
  }
  return rows
}

async function measureAndShoot(page, dir, viewport) {
  const boxes = await readSectionBoxes(page, [
    { id: 'fixed', selector: '.fixed' },
    { id: 'sticky', selector: '.sticky' },
  ])
  const shot = join(dir, 'page.png')
  await screenshotFullPage(page, shot, viewport)
  const image = PNG.sync.read(readFileSync(shot))
  return {
    boxes: Object.fromEntries(boxes.map((box) => [box.id, box.box])),
    image,
    red: rowsOfColor(image, [255, 0, 0]),
    blue: rowsOfColor(image, [0, 0, 255]),
  }
}

test('fixed and sticky boxes match their captured rendering positions', async () => {
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(PAGE)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const dir = mkdtempSync(join(tmpdir(), 'replica-section-boxes-'))
  try {
    await withBrowser(async (browser) => {
      const viewport = { name: 'desktop', width: 800, height: 600 }
      const page = await newPage(browser, viewport)
      try {
        await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' })
        await page.waitForTimeout(100)

        // 场景 1：scroll 0——fixed 在页面顶部，sticky 在布局位置。
        const top = await measureAndShoot(page, dir, viewport)
        assert.equal(top.boxes.fixed.y, 0)
        assert.equal(top.boxes.sticky.y, 100)
        assert.equal(top.red[0], 0, 'fixed band paints at the top of the unscrolled capture')
        assert.equal(top.blue[0], 100, 'sticky band paints at its layout position')
        assert.equal(top.image.width, 800, 'hidden scrollbar keeps the capture at viewport width')

        // 场景 2：滚到 1000——fixed 不进入整页截图，sticky 停在卡住位置。
        await page.evaluate(() => window.scrollTo(0, 1000))
        await page.waitForTimeout(100)
        const scrolled = await measureAndShoot(page, dir, viewport)
        assert.equal(scrolled.boxes.fixed.y, 0, 'fixed box keeps the page-top position')
        assert.equal(scrolled.boxes.sticky.y, 1000, 'sticky box follows the stuck position')
        assert.equal(
          scrolled.red.length,
          0,
          'fixed bars are not painted in a scrolled full-page capture',
        )
        assert.equal(scrolled.blue[0], 1000, 'sticky band paints where its box says')

        // 场景 3：滚回顶部后 fixed 重新进入截图，公式与渲染位置仍一致。
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.waitForTimeout(100)
        const restored = await measureAndShoot(page, dir, viewport)
        assert.equal(restored.boxes.fixed.y, 0)
        assert.equal(restored.red[0], 0)
      } finally {
        await page.close()
      }
    })
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
