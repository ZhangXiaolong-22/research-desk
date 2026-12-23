import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { createApp } from '../server/main.js'
import { fixture, temporary } from './fixture.js'

// Use a separate Chrome profile so the real browser can obtain its translation pack.
const home = temporary()
const app = await createApp(home)
let browser
try {
  const doc = await PDFDocument.create()
  doc
    .addPage([540, 700])
    .drawText(
      'Compared with the baseline [2], the response rate increased by 12%.\nThe measurements were repeated three times.',
      { x: 52, y: 610, size: 13, lineHeight: 19 },
    )
  const dir = path.join(home, fs.readFileSync(path.join(home, 'CURRENT'), 'utf8'))
  const { db, ps } = fixture(dir, { name: 'local.pdf', buf: Buffer.from(await doc.save()) })
  db.db.close()
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  browser = await chromium.launchPersistentContext(path.join(home, 'test-chrome'), {
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
    ignoreDefaultArgs: [
      '--disable-component-update',
      '--disable-background-networking',
      '--disable-default-apps',
    ],
  })
  const page = browser.pages()[0]
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (!req.url().startsWith(url + '/') && !/^(blob|data):/.test(req.url()))
      errors.push('unexpected origin')
    if (
      req.url().includes('/api/translation-cache/') &&
      req.postData()?.includes('Compared with the baseline')
    )
      errors.push('unexpected plaintext')
  })
  await page.goto(url + '/papers/' + ps[0].id + '/read')
  const toggle = page.getByRole('button', { name: '学术翻译', exact: true })
  const start = Date.now()
  await toggle.click()
  await page.locator('.translation .done,.translation .warning').first().waitFor({ timeout: 255000 })
  if (await page.locator('.translation .warning').count())
    throw Error(await page.locator('.translation .warning').first().innerText())
  const result = await page.locator('.translatedText').first().innerText()
  console.log(
    await page.locator('.engineLine').innerText(),
    Math.round((Date.now() - start) / 1000) + 's',
    result,
  )
  assert.match(result, /\p{Script=Han}/u)
  assert.match(result, /12\s*[%％]/)
  assert.match(result, /[\[［【]2[\]］】]/)
  await page.locator('.segmentTitle button').first().click()
  await page.locator('.translationFocus').first().waitFor()
  const pdf = await page.locator('.pdfArea').boundingBox()
  const zh = await page.locator('.translation').boundingBox()
  assert.ok(zh.x >= pdf.x + pdf.width)
  if (process.env.CHROME_TEST_SCREENSHOT)
    await page.screenshot({ path: process.env.CHROME_TEST_SCREENSHOT })
  await toggle.click()
  await toggle.click()
  await page.getByText('已载入本地译文').waitFor({ timeout: 15000 })
  assert.equal(await page.locator('.translatedText').first().innerText(), result)
  assert.deepEqual(errors, [])
  console.log('译文、数值、引文编号、双栏、原文定位和缓存复读验证通过')
} finally {
  await browser?.close()
  app.server.closeAllConnections()
  await app.close()
  fs.rmSync(home, { force: true, recursive: true, maxRetries: 6, retryDelay: 500 })
}
