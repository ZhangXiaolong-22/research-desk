import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { preview } from 'vite'
import { chromium, expect } from '@playwright/test'
import AdmZip from 'adm-zip'
import { temporary, pdf, fixture, zotero } from '../tests/fixture.js'
import { pack, restoreCopy } from '../server/archive.js'
import config from '../playwright.config.js'

// Run against the actual static bundle with no API server or user profile.
const home = temporary()
const server = process.env.DESK_TEST_URL
  ? null
  : await preview({ mode: 'web', preview: { host: '127.0.0.1', port: 0 } })
const base = process.env.DESK_TEST_URL || server.resolvedUrls.local[0]
const browser = await chromium.launch({ channel: config.use.channel })
const page = await browser.newPage({ viewport: config.use.viewport })
page.setDefaultTimeout(12000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('request', (req) => {
  if (
    /^https?:/.test(req.url()) &&
    (!req.url().startsWith(base) || req.url().includes('/api/') || req.method() !== 'GET')
  )
    errors.push(req.url())
})
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(r.url() + ' ' + r.status())
})
const click = (text) => page.getByText(text, { exact: true }).first().click()
const download = async (text) => {
  const [d] = await Promise.all([page.waitForEvent('download'), click(text)])
  return fs.readFileSync(await d.path())
}
try {
  await page.goto(base)
  await page.getByPlaceholder('请输入课题名称').fill('浏览器测试')
  await click('创建课题')
  await click('添加文献')
  const file = await pdf()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: file.name, mimeType: 'application/pdf', buffer: file.buf })
  await expect(page.getByLabel('题名').first()).toHaveValue('A Two Page Study')
  await click('保存')
  await expect(page.locator('dialog')).toHaveCount(0)
  await click('文献库')
  await page.reload()
  await click('阅读')
  await expect(page.locator('.textLayer')).toContainText('A Two Page Study')
  console.log('Browser storage and PDF OK')
  await click('文献库')
  await click('从 Zotero 导入')
  for (const [i, f] of zotero(home, file).entries())
    await page
      .locator('dialog input[type=file]')
      .nth(i)
      .setInputFiles({ name: f.name, mimeType: 'application/octet-stream', buffer: f.buf })
  await page.getByLabel(/已关闭 Zotero/).check()
  await click('解析预览')
  await expect(page.locator('dialog')).toContainText('匹配 PDF 1')
  await click('确认导入')
  await expect(page.locator('dialog')).toContainText('新增 2')
  await page.locator('dialog').getByLabel('关闭').click()
  console.log('Zotero OK')

  const { db, docs, ps } = fixture(path.join(home, 'fixture'), file, { writing: true })
  const backup = pack(db)
  db.db.close()
  await page.locator('nav').getByText('导入备份').click()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'desk.zip', mimeType: 'application/zip', buffer: backup })
  await click('验证备份')
  await click('恢复到独立副本')
  await expect(page.locator('.sidebar strong')).toHaveText('隔离测试课题')
  await page.goto(base + '#/papers/' + ps[0].id + '/read')
  await expect(page.locator('.textLayer')).toContainText('A Two Page Study')
  await page.goto(base + '#/writing/' + docs[0].id)
  await click('导出全文')
  const word = await download('DOCX')
  assert.match(new AdmZip(word).readAsText('word/document.xml'), /正文中文/)
  assert.match((await download('Markdown')).toString(), /正文中文/)
  await page.locator('dialog').getByLabel('关闭').click()
  console.log('DOCX and Markdown OK')

  await page.locator('nav').getByText('导出与备份').click()
  const webZip = await download('下载完整备份')
  const { other } = restoreCopy(home, webZip)
  const result = other.state()
  assert.equal(result.papers.length, 13)
  assert.equal(result.experiments.length, 9)
  assert.equal(result.marks.length, 1)
  assert.deepEqual(fs.readFileSync(other.filename(ps[0].pdfId)), file.buf)
  other.db.close()
  await click('切换到 浏览器测试')
  await expect(page.locator('.sidebar strong')).toHaveText('浏览器测试')
  const another = await browser.newPage({ viewport: { width: 375, height: 800 } })
  await another.goto(base)
  await expect(another.getByPlaceholder('请输入课题名称')).toBeVisible()
  assert.ok(await another.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log('Cross-version restore, library switch, mobile layout and storage isolation OK')
} catch (e) {
  console.error(errors, (await page.locator('body').innerText()).slice(-700))
  throw e
} finally {
  await browser.close()
  await server?.close()
  fs.rmSync(home, { recursive: true, force: true })
}
