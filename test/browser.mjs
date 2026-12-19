import { launch } from '../scripts/chrome.mjs'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
mkdirSync('artifacts', { recursive: true })
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 940 }, offline: true })
  const errors = [],
    requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url())
  })
  const url = new URL('../dist/EventLoom.html', import.meta.url).href
  await page.goto(url)
  page.setDefaultTimeout(4500)
  assert.equal(
    await page.locator('#events').evaluate((e) => e.clientHeight < e.scrollHeight),
    true,
    'events scroll independently',
  )
  await page.screenshot({ path: 'artifacts/preview.png' })
  await page.screenshot({ path: 'docs/preview.jpg', quality: 89 })
  assert.match(await page.innerText('#version'), /v14 \/ 14/)
  await page.click('#prev')
  assert.match(await page.innerText('#version'), /v13/)
  await page.click('#checkpoint')
  assert.match(await page.innerText('#caption'), /v13.*0 条/)
  await page.click('#end')
  assert.match(await page.innerText('#caption'), /v13.*1 条/)
  await page.click('#compare')
  assert.match(await page.innerText('#diffSummary'), /共享至 v8/)
  await page.screenshot({ path: 'artifacts/diff.png' })
  await page.click('#swap')
  assert.equal(await page.inputValue('#a'), 'b1')
  await page.click('#diffEvents [data-branch=b1][data-v="11"]')
  assert.match(await page.innerText('#version'), /v11/)
  await page.click('#fork')
  await page.fill('#branchName', '跨页测试')
  await page.click('#make')
  assert.equal(await page.inputValue('#branch'), 'b2')
  await page.click('#add')
  await page.selectOption('#action', 'receive')
  await page.fill('#qty', '4')
  await page.click('#race')
  await page.click('#commit')
  assert.match(await page.innerText('#conflict'), /版本冲突/)
  assert.match(await page.innerText('#version'), /v12 \/ 12/)
  await page.screenshot({ path: 'artifacts/conflict.png' })
  await page.click('#refresh')
  await page.click('#commit')
  assert.match(await page.innerText('#version'), /v13 \/ 13/)
  await page.click('#inspect')
  const state = JSON.parse(await page.innerText('#json'))
  assert.equal(state.event.units, 4)
  assert.equal(state.event.kind, 'receive')
  assert.equal(state.state.HILL.onHand, 29)
  await page.keyboard.press('Escape')
  const dl = page.waitForEvent('download')
  await page.click('#export')
  const backup = await dl
  const path = await backup.path()
  const parsed = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(parsed.streams.length, 3)
  await page.setInputFiles('#file', {
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  })
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('导入失败'))
  assert.equal(await page.inputValue('#branch'), 'b2')
  await page.click('#reset')
  await page.click('#replace')
  assert.equal(await page.locator('#branch option').count(), 2)
  await page.setInputFiles('#file', path)
  await page.click('#replace')
  assert.equal(await page.locator('#branch option').count(), 3)
  await page.selectOption('#branch', 'b2')
  await page.click('#play')
  await page.waitForFunction(() => document.querySelector('#version').innerText.startsWith('v1 '))
  await page.click('#play')
  assert.equal(await page.locator('#play').getAttribute('aria-label'), '播放')
  await page.selectOption('#filter', 'SEA')
  assert.equal(await page.locator('#events .event').count(), 2)
  for (const width of [1010, 806, 675, 390, 340]) {
    await page.setViewportSize({ width, height: 840 })
    await page.reload()
    await page.screenshot({ path: 'artifacts/screen-' + width + '.png', fullPage: true })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      'overflow at ' + width,
    )
    await page.click('#compare')
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      'diff overflow at ' + width,
    )
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log('Browser checks passed, 6 viewport widths, offline with no network requests.')
} finally {
  await browser.close()
}
