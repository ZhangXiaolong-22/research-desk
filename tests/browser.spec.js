import { test as base, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { createApp } from '../server/main.js'
import { temporary, fixture, pdf } from './fixture.js'
import { hash, openStore } from '../server/store.js'
const test = base.extend({
  blankCover: [false, { option: true }],
  desk: async ({ page, blankCover }, use, info) => {
    const home = temporary(),
      errors = []
    let app = await createApp(home)
    const dir = path.join(home, fs.readFileSync(path.join(home, 'CURRENT'), 'utf8'))
    if (!info.title.includes('初次')) {
      const { db } = fixture(dir, await pdf({ blankCover }), {
        writing: info.title.includes('A07') || info.title.includes('A11') || info.title.includes('A10'),
      })
      db.db.close()
    }
    const url = await app.listen({ host: '127.0.0.1', port: 0 })
    const restart = async () => {
      app.server.closeAllConnections()
      await app.close()
      app = await createApp(home)
      await app.listen({ host: '127.0.0.1', port: Number(new URL(url).port) })
    }
    page.on('pageerror', (e) => errors.push(e.message))
    const shot = (name) => page.screenshot({ path: info.outputPath(name + '.png') })
    const goto = async (p) => {
      await page.goto(url + p)
      await page.locator('h1,.readTitle').first().waitFor()
    }
    const state = async () => await (await page.request.get(url + '/api/state')).json()
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
    const fill = (label, v) => page.getByLabel(label, { exact: false }).first().fill(v)
    try {
      await use({ home, url, dir, restart, shot, goto, state, click, fill })
    } finally {
      app.server.closeAllConnections()
      await app.close()
      fs.rmSync(home, { recursive: true, force: true })
      expect(errors).toEqual([])
    }
  },
})
test('A01 初次创建与修改方向，重启保留', async ({ page, desk: d }) => {
  await d.goto('/')
  await d.shot('welcome')
  await d.fill('课题名称', '我的课题')
  await d.click('创建课题')
  await expect(page.locator('.stat strong')).toHaveText(['0', '0', '0', '0'])
  await d.shot('empty')
  await d.click('编辑课题')
  for (const value of ['第一项、第二项', '自由方向', '']) {
    await d.fill('研究方向', value)
    await d.click('保存设置')
    await expect.poll(async () => (await d.state()).project.direction).toBe(value)
  }
  await d.restart()
  await d.goto('/overview')
  expect((await d.state()).project.direction).toBe('')
  await page.setViewportSize({ width: 390, height: 844 })
  await d.shot('empty-mobile')
})
test('A01 环形图筛选', async ({ page, desk: d }) => {
  await d.goto('/overview')
  await expect(page.locator('.donut b')).toHaveText('13')
  const ring = await page.locator('.donut').boundingBox()
  await page.mouse.click(ring.x + ring.width * 0.91, ring.y + ring.height / 2)
  await expect(page.locator('.library tbody tr')).toHaveCount(7)
})
test('A05 9 次沿用、转化和纯文字记录', async ({ page, desk: d }) => {
  await d.goto('/experiments')
  await d.click('新建计划')
  await d.click('沿用最近一次')
  await d.fill('计划标题', '下一轮')
  await page.getByLabel('参数 A', { exact: true }).fill('12')
  await expect(page.locator('dialog')).toContainText('+2')
  await d.click('保存')
  await expect(page.locator('dialog')).toHaveCount(0)
  const a = await d.state()
  expect(a.stats.experiments).toBe(9)
  await d.click('转为实验')
  await page.getByLabel(/确认已实际开展/).check()
  await d.fill('结果与结论', '实际执行')
  const request = page.waitForRequest((r) => r.url().endsWith('/action/record'))
  await d.click('保存')
  const req = await request
  const response = await page.request.post(req.url(), {
    data: req.postDataJSON(),
    headers: { 'x-desk': 'local', 'x-library': a.library },
  })
  expect(response.ok()).toBeTruthy()
  await expect(page.locator('.library')).toContainText('EXP-010')
  const b = await d.state()
  expect(b.stats.experiments).toBe(10)
  expect(Object.values(b.experiments[0].values)).toContain(12)
  expect(Object.values(b.experiments[1].values)).toContain(10)
  await d.click('记录实验')
  await d.fill('结果与结论', '仅有定性观察')
  await d.click('保存')
  await expect(page.locator('.library')).toContainText('EXP-011')
  await page.getByLabel('选择EXP-011').check()
  await page.getByLabel('选择EXP-010').check()
  await d.click('对比所选（2）')
  await expect(page.locator('.compare')).toContainText('仅有定性观察')
})
test('A06 中间插入、去重与章节重排', async ({ page, desk: d }) => {
  await d.goto('/writing')
  const editor = page.locator('.ProseMirror')
  await editor.click()
  await page.keyboard.insertText('第一句。第二句。')
  await expect(page.locator('.preview')).toContainText('第一句。第二句。')
  await expect(page.getByText(/已保存 ·/)).toBeVisible()
  await page.keyboard.press('Home')
  await expect.poll(() => page.evaluate(() => getSelection().anchorOffset)).toBe(0)
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => page.evaluate(() => getSelection().anchorOffset)).toBe(i + 1)
  }
  await d.click('文献')
  const insert = page.getByText('插入引用', { exact: true })
  await insert.nth(0).click()
  await insert.nth(1).click()
  await insert.nth(0).click()
  await expect(editor).toHaveText('第一句。[1][2][1]第二句。')
  await d.click('实验')
  await d.click('插入结果')
  await page
    .locator('dialog')
    .getByText(/参数 A/)
    .click()
  await d.click('确认插入')
  await expect(editor).toContainText('EXP-009')
  await expect(editor).toContainText('10 cm')
  await d.click('全文预览')
  await expect(page.locator('.ref')).toHaveCount(2)
  await page.locator('.chapter').nth(1).click()
  await expect(editor).toHaveText('')
  await d.click('文献')
  await insert.nth(1).click()
  await page.getByTitle('上移章节').click()
  await d.click('全文预览')
  await expect(page.locator('.preview .cite')).toHaveText(['[1]', '[2]', '[1]', '[2]'])
  await page.reload()
  await expect(page.locator('.preview .cite')).toHaveText(['[1]', '[2]', '[1]', '[2]'])
})
test('A08 中英文检索与人工修订', async ({ page, desk: d, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await d.goto('/search')
  await page.getByLabel('已保存方案').selectOption({ label: '测试方案' })
  const expression = page.getByLabel('检索式', { exact: true })
  await expect(expression).toHaveValue('("concept one" OR A1) ("concept two" OR B1)')
  await d.click('Web of Science')
  await expect(expression).toHaveValue('TS=("concept one" OR A1) AND TS=("concept two" OR B1)')
  await d.click('中国知网')
  await expect(expression).toHaveValue("(SU='概念甲' OR SU='甲一') AND (SU='概念乙' OR SU='乙一')")
  await page.getByLabel('启用词组2').uncheck()
  await expect(expression).not.toHaveValue(/乙/)
  await expression.fill("SU='手动修改'")
  await page.getByLabel('启用词组2').check()
  await d.click('谷歌学术')
  await d.click('中国知网')
  page.once('dialog', (a) => a.accept('保存的方案'))
  await d.click('保存方案')
  await expect(page.getByText('已保存', { exact: true })).toBeVisible()
  await page.reload()
  await expect(expression).toHaveValue("SU='手动修改'")
  await d.click('复制检索式')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("SU='手动修改'")
})
test('A04 原文选区与重开', async ({ page, desk: d }) => {
  const s = await d.state(),
    url = '/papers/' + s.papers.find((p) => p.pdfId).id + '/read'
  await d.goto(url)
  await page.getByTitle('下一页').click()
  await expect(page.locator('.textLayer')).toContainText('second line')
  await page.locator('.textLayer').evaluate((el) => {
    const spans = el.querySelectorAll('span')
    const range = document.createRange()
    range.setStart(spans[1].firstChild, 0)
    range.setEnd(spans[2].firstChild, 10)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.getByTitle('黄色高亮').click()
  await expect(page.locator('.highlight').first()).toBeVisible()
  await page.getByTitle('放大').click()
  await d.click('用于写作')
  await expect.poll(async () => (await d.state()).marks[0].use).toBe(true)
  await d.restart()
  await d.goto(url)
  await page.locator('.annotations article .title').click()
  await expect(page.getByLabel('页码')).toHaveValue('2')
  expect(await page.locator('.highlight').count()).toBeGreaterThan(1)
  await page.getByTitle('旋转').click()
  await d.shot('rotate')
  await d.goto('/papers/new')
  const file = await pdf()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: file.name, mimeType: 'application/pdf', buffer: file.buf })
  await expect(page.locator('.extract')).toContainText('First Writer')
  await expect(page.locator('.extract')).not.toContainText('摘要')
})
test('A11 各页面布局与本机离线访问', async ({ page, desk: d }) => {
  const data = await d.state()
  await page.route('**/*', (r) =>
    r.request().url().startsWith(d.url) || r.request().url().startsWith('blob:')
      ? r.continue()
      : r.abort(),
  )
  await d.restart()
  const over = []
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    for (const route of [
      'overview',
      'papers',
      'experiments',
      'writing',
      'search',
      'settings',
      'backup',
      'restore',
      'papers/new',
      'experiments/new',
      'papers/' + data.papers.find((p) => p.pdfId).id + '/read',
    ]) {
      await d.goto('/' + route)
      if (route === 'writing') await page.locator('.ProseMirror').waitFor()
      if (route.endsWith('/read')) await page.locator('.textLayer span').first().waitFor()
      if (route.endsWith('new')) await page.locator('dialog').waitFor()
      if (route === 'papers/new') await page.locator('.drop').waitFor()
      await d.shot(width + '-' + (route.endsWith('/read') ? 'reader' : route.replace('/', '-')))
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
        over.push([width, route])
    }
  }
  expect(over).toEqual([])
})
test('A02 网页创建字段、中文检索与对比导出', async ({ page, desk: d }) => {
  await d.goto('/papers')
  await d.click('管理字段')
  await d.click('新增字段')
  const names = page.getByLabel('字段名', { exact: true })
  await names.last().fill('自定义分析')
  await d.click('保存')
  await expect(page.locator('dialog')).toHaveCount(0)
  for (let i = 0; i < 2; i++) {
    await d.click('添加文献')
    await d.fill('题名', '新文献' + i)
    await d.fill('自定义分析', '自填内容' + i)
    await d.click('保存')
    await expect(page.locator('dialog')).toHaveCount(0)
  }
  await d.click('管理字段')
  await names.last().fill('分析改名')
  await page.getByTitle('上移', { exact: true }).last().click()
  await d.click('保存')
  await expect(page.locator('.library')).toContainText('分析改名')
  await page.getByPlaceholder(/搜索题名/).fill('自填内容')
  await expect(page.locator('.library tbody tr')).toHaveCount(2)
  await page.getByLabel('本页全选').check()
  await d.click('对比所选（2）')
  await expect(page.locator('.compare')).toContainText('自填内容1')
  const download = page.waitForEvent('download')
  await page.locator('dialog').getByText('导出 CSV').click()
  const text = fs.readFileSync(await (await download).path(), 'utf8')
  expect(text).toContain('分析改名')
  expect(text).toContain('自填内容0')
})
test('A07 核对来源、保存失败重试、标签页冲突和恢复', async ({ page, desk: d, context }) => {
  await d.goto('/writing')
  const editor = page.locator('.ProseMirror')
  await editor.locator('.resultBlock').click()
  await d.click('查看来源')
  await d.fill('结果与结论', '修改后结果')
  await d.click('保存')
  await expect(editor).toContainText('测试结果')
  await expect(page.locator('.compose')).toContainText('来源已更新')
  await editor.locator('.resultBlock').click()
  await expect(page.locator('dialog')).toContainText('修改后结果')
  await d.click('更新快照')
  await expect(editor).toContainText('修改后结果')
  await page.keyboard.press('Control+s')
  await expect(page.getByText(/已保存 ·/)).toBeVisible()
  await page.route('**/api/action/chapter', (r) => r.abort(), { times: 1 })
  await page.locator('.chName').fill('模拟失败')
  await page.keyboard.press('Control+s')
  await d.click('保存失败 · 重试')
  await expect(page.getByText(/已保存 ·/)).toBeVisible()
  const tab = await context.newPage()
  await tab.goto(d.url + '/writing')
  await tab.locator('.chName').fill('其他页面')
  await tab.keyboard.press('Control+s')
  await expect(tab.getByText(/已保存 ·/)).toBeVisible()
  await page.locator('.chName').fill('本机保留稿')
  await page.keyboard.press('Control+s')
  await expect(page.locator('.warning').first()).toContainText('版本冲突')
  await page.reload()
  await expect(page.locator('.chName')).toHaveValue('其他页面')
  await d.click('找回草稿')
  await expect(page.locator('.chName')).toHaveValue('本机保留稿')
  await page.getByLabel('写作任务', { exact: true }).selectOption({ label: '小论文' })
  await expect(page.locator('.chName')).toHaveValue('第一章')
  await page.getByLabel('写作任务', { exact: true }).selectOption({ label: '开题报告' })
  await expect(page.locator('.chName')).toHaveValue('本机保留稿')
  await tab.close()
})
test('A10 浏览器下载、预览与独立恢复', async ({ page, desk: d }) => {
  await d.goto('/writing')
  await page.locator('.chapter').nth(1).click()
  await expect(page.locator('.chName')).toHaveValue('第二章')
  await d.goto('/backup')
  const before = await d.state(),
    pending = page.waitForEvent('download')
  await d.click('下载完整备份')
  const file = await pending
  await d.goto('/restore')
  await page.locator('input[type=file]').setInputFiles({
    name: 'copy.zip',
    mimeType: 'application/zip',
    buffer: fs.readFileSync(await file.path()),
  })
  await d.click('验证备份')
  await d.click('恢复到独立副本')
  await expect(page).toHaveURL(/overview/)
  const after = await d.state()
  expect(before.library).not.toBe(after.library)
  expect(before.stats).toEqual(after.stats)
  expect(before.files).toEqual(after.files)
  await d.goto('/writing')
  await expect(page.locator('.chName')).toHaveValue('第二章')
  await page.locator('.chapter').first().click()
  await page.locator('.ProseMirror .cite').first().click()
  await d.click('跳到原文')
  await expect(page.locator('.highlight').first()).toBeVisible()
  await expect(page.getByLabel('页码')).toHaveValue('2')
})
test('初次完整流程 文献上传、关联、计划执行、写作和导出', async ({ page, desk: d }) => {
  await d.goto('/')
  await d.fill('课题名称', '本机验证')
  await d.click('创建课题')
  await d.click('添加文献')
  const file = await pdf()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: file.name, mimeType: 'application/pdf', buffer: file.buf })
  await expect(page.getByLabel('题名', { exact: false }).first()).toHaveValue('A Two Page Study')
  await expect(page.getByLabel('作者（按署名顺序）')).toHaveValue('First Writer')
  await d.click('保存')
  await expect(page.locator('dialog')).toHaveCount(0)
  await d.click('记录实验')
  await d.fill('目标', '记录一')
  await d.fill('结果与结论', '文字结果')
  await page.getByLabel('A Two Page Study').check()
  await d.click('保存')
  await expect(page.locator('dialog')).toHaveCount(0)
  await d.goto('/experiments')
  await d.click('新建计划')
  await d.click('沿用最近一次')
  await d.fill('计划标题', '计划二')
  await d.click('保存')
  await d.click('转为实验')
  await d.fill('结果与结论', '新结果')
  await page.getByLabel(/确认已实际开展/).check()
  await d.click('保存')
  await expect(page.locator('.library')).toContainText('EXP-002')
  await d.goto('/writing')
  await d.click('开始写作')
  await d.click('保存')
  await d.click('文献')
  await d.click('插入引用')
  await d.click('实验')
  await d.click('插入结果')
  await d.click('确认插入')
  await d.click('导出全文')
  const downloaded = page.waitForEvent('download')
  await page.getByText('Markdown', { exact: true }).click()
  const md = fs.readFileSync(await (await downloaded).path(), 'utf8')
  expect(md).toContain('新结果')
  expect(md).toContain('A Two Page Study')
  await d.restart()
  await d.goto('/writing')
  await expect(page.locator('.ProseMirror')).toContainText('EXP-002')
  expect((await d.state()).experiments[0].papers.length).toBe(1)
})
test('A11 390px 下查询、记录与修改正文', async ({ page, desk: d }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await d.goto('/papers')
  await page.getByPlaceholder(/搜索题名/).fill('中文题录 13')
  await expect(page.locator('.library tbody tr')).toHaveCount(1)
  await page.getByLabel('菜单').click()
  await page.getByRole('link', { name: '实验记录' }).click()
  await d.click('记录实验')
  await d.fill('结果与结论', '移动录入')
  await d.click('保存')
  await expect(page.locator('.library')).toContainText('移动录入')
  await d.goto('/writing')
  await page.locator('.ProseMirror').click()
  await page.keyboard.insertText('修改正文')
  await expect(page.getByText(/已保存 ·/)).toBeVisible()
  await page.reload()
  await expect(page.locator('.ProseMirror')).toContainText('修改正文')
})
test('A03 浏览器导入 Zotero 独立快照并再次导入', async ({ page, desk: d }) => {
  const { zotero } = await import('./fixture.js')
  const files = zotero(d.home, await pdf())
  await d.goto('/papers')
  for (let i = 0; i < 2; i++) {
    await d.click('从 Zotero 导入')
    for (const [j, f] of files.entries())
      await page
        .locator('dialog input[type=file]')
        .nth(j)
        .setInputFiles({ name: f.name, mimeType: 'application/octet-stream', buffer: f.buf })
    await page.getByLabel(/已关闭 Zotero/).check()
    await d.click('解析预览')
    await expect(page.locator('dialog')).toContainText('匹配 PDF 1')
    await d.click('确认导入')
    await expect(page.locator('dialog')).toContainText('导入报告')
    await expect(page.locator('dialog')).toContainText(i ? '新增 0' : '新增 2')
    await page.locator('dialog').getByLabel('关闭').click()
  }
  await page.getByLabel('Zotero 分类').selectOption({ label: '乙 / 子类' })
  await expect(page.locator('.library tbody tr')).toHaveCount(1)
  await d.click('阅读')
  await expect(page.locator('.textLayer')).toContainText('A Two Page Study')
})
test('拖入 PDF 自动填入题录，取消和撤销不影响人工修改', async ({ page, desk: d }) => {
  await d.goto('/papers/new')
  const f = await pdf()
  const transfer = await page.evaluateHandle((data) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(data)], 'file.pdf', { type: 'application/pdf' }))
    return dt
  }, Array.from(f.buf))
  const field = (name) => page.locator('dialog').getByRole('textbox', { name, exact: false })
  const drop = async () => page.locator('.drop').dispatchEvent('drop', { dataTransfer: transfer })
  await field('年份').fill('2016')
  await drop()
  await expect(field('题名')).toHaveValue('A Two Page Study')
  await expect(field('作者（按署名顺序）')).toHaveValue('First Writer')
  await expect(field('年份')).toHaveValue('2016')
  await expect(field('DOI')).toHaveValue('10.1234/example.123')
  await expect(field('链接')).toHaveValue('https://doi.org/10.1234/example.123')
  await field('题名').fill('自行修改的标题')
  await d.click('撤销自动填写')
  await expect(field('题名')).toHaveValue('自行修改的标题')
  await expect(field('DOI')).toHaveValue('')
  await drop()
  await expect(field('DOI')).toHaveValue('10.1234/example.123')
  await page.getByTitle('取消上传').click()
  await expect(field('题名')).toHaveValue('自行修改的标题')
  await expect(field('DOI')).toHaveValue('')
  await drop()
  await expect(field('DOI')).toHaveValue('10.1234/example.123')
  await d.click('保存')
  await expect(page.locator('dialog')).toHaveCount(0)
  const result = (await d.state()).papers.find((a) => a.title === '自行修改的标题')
  expect(result.year).toBe('2016')
  expect(result.authors).toBe('First Writer')
  expect(result.doi).toBe('10.1234/example.123')
})
test('重新识别已关联原文仅补空项，保存不重复上传', async ({ page, desk: d }) => {
  const before = await d.state()
  const original = before.papers.find((p) => p.pdfId)
  await d.goto('/papers/' + original.id)
  await d.click('识别已关联 PDF 并补全空项')
  await expect(page.locator('dialog').getByLabel('DOI')).toHaveValue('10.1234/example.123')
  await expect(page.locator('dialog').getByRole('textbox', { name: /题名/ })).toHaveValue(original.title)
  await d.click('保存')
  await expect(page.locator('dialog')).toHaveCount(0)
  const after = await d.state()
  const changed = after.papers.find((p) => p.id === original.id)
  expect(changed.authors).toBe(original.authors)
  expect(changed.doi).toBe('10.1234/example.123')
  expect(changed.pdfId).toBe(original.pdfId)
  expect(after.files).toEqual(before.files)
})
test('删除所选文献支持跨页、取消、恢复、彻底删除和重启', async ({ page, desk: d }) => {
  await d.goto('/papers')
  const del = page.getByRole('button', { name: '删除所选', exact: true })
  await expect(del).toBeDisabled()
  const ps = (await d.state()).papers
  const first = ps.find((p) => !p.pdfId)
  await page.getByLabel('选择' + first.title, { exact: true }).check()
  await expect(del).toBeEnabled()
  await page.locator('.pager').getByTitle('下一页').click()
  const second = ps.slice(10).find((p) => !p.pdfId)
  await page.getByLabel('选择' + second.title, { exact: true }).check()
  await d.shot('selected')
  await del.click()
  await expect(page.locator('dialog')).toContainText('1 篇不在当前页')
  await expect(page.locator('.removalList li')).toHaveCount(2)
  await expect(page.getByRole('button', { name: '取消', exact: true })).toBeFocused()
  await d.shot('confirm')
  await d.click('取消')
  expect((await d.state()).papers.length).toBe(13)
  await del.click()
  await d.click('确认删除')
  await expect(del).toBeDisabled()
  await expect(page.locator('.pager')).toContainText('共 11 条')
  await d.restart()
  await d.goto('/papers')
  await d.click('回收站（2）')
  await d.shot('recycle')
  const item = page.locator('.binEntry').filter({ hasText: first.title })
  await item.getByRole('button', { name: '恢复' }).click()
  await expect(page.locator('.binEntry')).toHaveCount(1)
  await d.click('彻底删除')
  await d.click('确认彻底删除')
  await expect(page.locator('dialog')).toHaveCount(0)
  const result = await d.state()
  expect(result.trashedPapers).toHaveLength(0)
  expect(result.papers.some((p) => p.id === first.id)).toBe(true)
  expect(result.papers.some((p) => p.id === second.id)).toBe(false)
  expect(result.stats.papers).toBe(12)
  await d.goto('/experiments')
  await expect(del).toHaveCount(0)
})
test('删除文献后保护引用、从回收站恢复原文，窄屏无横向溢出', async ({ page, desk: d }) => {
  const p = (await d.state()).papers.find((p) => p.pdfId)
  await page.setViewportSize({ width: 390, height: 844 })
  await d.goto('/papers')
  await page.getByPlaceholder(/搜索题名/).fill(p.title)
  await page.getByLabel('选择' + p.title, { exact: true }).check()
  await d.click('删除所选')
  await expect(page.locator('dialog')).toContainText('9 条记录')
  await d.click('确认删除')
  await d.click('回收站（1）')
  await d.click('彻底删除')
  await expect(page.getByRole('button', { name: '确认彻底删除' })).toBeDisabled()
  await d.shot('mobile-protected')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await d.click('取消')
  await d.click('恢复')
  await expect(page.locator('dialog')).toHaveCount(0)
  await d.goto('/papers/' + p.id + '/read')
  await expect(page.locator('.textLayer')).toContainText('A Two Page Study')
})
test('文献库关键词与个人标签独立，关键词可搜索与导出', async ({ page, desk: d }) => {
  const p = (await d.state()).papers[0]
  await d.goto('/papers/' + p.id)
  await page.getByLabel('关键词', { exact: true }).fill('测试关键词甲')
  await page.getByLabel('个人标签', { exact: true }).fill('个人标签乙')
  await d.click('保存')
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.getByPlaceholder(/搜索题名/).fill('测试关键词甲')
  await expect(page.locator('.library thead')).toContainText('关键词')
  await expect(page.locator('.library tbody tr')).toHaveCount(1)
  await expect(page.locator('.library tbody')).toContainText('测试关键词甲')
  await expect(page.locator('.library tbody')).not.toContainText('个人标签乙')
  const file = page.waitForEvent('download')
  await d.click('导出 CSV')
  const csv = fs.readFileSync(await (await file).path(), 'utf8')
  expect(csv).toMatch(/关键词.*个人标签/)
  expect(csv).toMatch(/测试关键词甲.*个人标签乙/)
})
// A browser-side test double allows cancellation and download failures to be
// exercised deterministically. tests/translator.live.js uses Chrome itself.
async function mockTranslator(page) {
  const engine = { hold: false, mode: 'available', sources: [], cancelled: 0, destroyed: 0, created: 0 }
  await page.exposeFunction('readTranslatorState', (event, value) => {
    if (event === 'source') engine.sources.push(value)
    if (event === 'cancel') engine.cancelled++
    if (event === 'destroy') engine.destroyed++
    if (event === 'create') engine.created++
    return engine
  })
  await page.addInitScript(() => {
    const report = window.readTranslatorState
    Object.defineProperty(window, 'Translator', {
      configurable: true,
      value: {
        availability: async ({ sourceLanguage, targetLanguage }) => {
          if (sourceLanguage !== 'en' || targetLanguage !== 'zh') throw Error('Unexpected pair')
          const { mode } = await report('availability')
          if (mode === 'stalled') return 'downloadable'
          return mode
        },
        create: async ({ monitor, signal }) => {
          const { mode } = await report('create')
          if (mode === 'stalled') return new Promise(() => {})
          if (mode === 'blocked') throw new DOMException('Click required', 'NotAllowedError')
          if (mode === 'downloadable') {
            const events = new EventTarget()
            monitor(events)
            events.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.45, total: 1 }))
            await new Promise((_, reject) =>
              signal.addEventListener(
                'abort',
                () => {
                  report('cancel')
                  reject(signal.reason)
                },
                { once: true },
              ),
            )
          }
          return {
            translate: async (text, { signal }) => {
              const state = await report('source', text)
              if (state.hold)
                await new Promise((_, reject) => {
                  const stop = () => {
                    report('cancel')
                    reject(signal.reason)
                  }
                  if (signal.aborted) stop()
                  else signal.addEventListener('abort', stop, { once: true })
                })
              if (state.mode === 'smallQuota' && text.length > 64)
                throw new DOMException('max input', 'QuotaExceededError')
              return '示例译文 ' + state.sources.length
            },
            destroy() {
              report('destroy')
            },
          }
        },
      },
    })
  })
  return engine
}

test('语言包长时间无响应时停止等待，允许重试', async ({ page, desk: d }) => {
  const engine = await mockTranslator(page)
  engine.mode = 'stalled'
  const p = (await d.state()).papers.find((p) => p.pdfId)
  await page.clock.install()
  await d.goto('/papers/' + p.id + '/read')
  await d.click('学术翻译')
  await expect(page.locator('.downloadPack')).toContainText('尚未收到下载进度')
  await page.clock.fastForward(111000)
  await expect(page.locator('.translation .warning')).toContainText('超时')
  await expect(page.locator('.downloadPack')).toHaveCount(0)
  engine.mode = 'available'
  await d.click('重试')
  await expect(page.locator('.translation .done')).toBeVisible()
})
test('优先复用本机 Chrome 语言包，浏览器下载卡住时可随时切回', async ({ page, desk: d }) => {
  const engine = await mockTranslator(page)
  engine.mode = 'stalled'
  let calls = 0
  await page.route('**/api/translation-engine', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ready: true } })
    expect(route.request().postDataJSON().text).toBe('A Two Page Study')
    calls++
    return route.fulfill({ json: { translation: '两页研究' } })
  })
  const p = (await d.state()).papers.find((p) => p.pdfId)
  await d.goto('/papers/' + p.id + '/read')
  await d.click('学术翻译')
  await expect(page.locator('.translatedText')).toHaveText('两页研究')
  await expect(page.locator('.translation .done')).toBeVisible()
  expect(engine.created).toBe(0)
  await page.getByLabel('翻译方式').selectOption('native')
  await expect(page.locator('.translation .done')).toHaveText('已载入本地译文')
  await d.click('重译')
  await expect(page.locator('.downloadPack')).toBeVisible()
  await d.click('使用工作台已下载的语言包')
  await expect(page.getByLabel('翻译方式')).toHaveValue('local')
  await expect(page.locator('.translatedText')).toHaveText('两页研究')
  expect(calls).toBe(1)
})
test('Chrome 内置翻译支持双栏、页码、停止与继续、选区、重译和离线缓存', async ({ page, desk: d }) => {
  const engine = await mockTranslator(page)
  const p = (await d.state()).papers.find((p) => p.pdfId)
  const url = '/papers/' + p.id + '/read'
  const zh = page.locator('.translatedText').first()
  await d.goto(url)
  await d.click('学术翻译')
  await expect(zh).toHaveText('示例译文 1')
  const pdf = await page.locator('.pdfArea').boundingBox()
  const translated = await page.locator('.translation').boundingBox()
  expect(translated.x).toBeGreaterThanOrEqual(pdf.x + pdf.width)
  await page.getByTitle('定位左侧原文').first().click()
  await expect(page.locator('.translationFocus').first()).toBeVisible()
  await page.locator('.translationBlock summary').first().click()
  await expect(page.locator('.translationBlock details p').first()).toContainText('A Two Page Study')
  engine.hold = true
  await page.getByTitle('下一页').click()
  await expect.poll(() => engine.sources.length).toBe(2)
  await d.click('停止')
  await expect.poll(() => engine.cancelled).toBe(1)
  engine.hold = false
  await d.click('继续翻译')
  await expect(zh).toHaveText('示例译文 3')
  await expect(page.locator('.textLayer')).toContainText('second line')
  await page.locator('.textLayer').evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el.querySelectorAll('span')[1])
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await d.click('翻译选区')
  await expect(page.locator('.translationStatus')).toContainText('选区')
  await expect(page.locator('.translation .done')).toBeVisible()
  expect(engine.sources.at(-1)).toBe('This is the first line of the conclusion.')
  await d.click('重译')
  await expect(page.locator('.translation .done')).toHaveText('翻译完成')
  const count = engine.sources.length
  await d.click('当前页')
  await expect(page.locator('.translation .done')).toHaveText('已载入本地译文')
  expect(engine.sources.length).toBe(count)
  await page.getByTitle('上一页').click()
  await expect(zh).toHaveText('示例译文 1')
  engine.hold = true
  await d.click('重译')
  await expect.poll(() => engine.sources.length).toBe(count + 1)
  await page.getByTitle('下一页').click()
  await expect.poll(() => engine.cancelled).toBe(2)
  await expect(zh).toHaveText('示例译文 3')
  await d.click('学术翻译')
  await expect(page.locator('.annotations')).toBeVisible()
  await expect(page.locator('.translation')).toHaveCount(0)
  await expect.poll(() => engine.destroyed).toBe(1)
  const before = engine.sources.length
  await d.restart()
  await d.goto(url + '?page=1')
  await page.evaluate(() => {
    delete window.Translator
  })
  await d.click('学术翻译')
  await expect(page.locator('.engineLine')).toContainText('当前浏览器不支持')
  await expect(zh).toHaveText('示例译文 1')
  expect(engine.sources.length).toBe(before)
  expect((await d.state()).marks).toEqual([])
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(zh).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390)
  await d.shot('translation-mobile')
})
test.describe('非英文封面', () => {
  test.use({ blankCover: true })
  test('Chrome 语言包不可用、重试和查找下一页英文', async ({ page, desk: d }) => {
    const engine = await mockTranslator(page)
    const p = (await d.state()).papers.find((p) => p.pdfId)
    engine.mode = 'unavailable'
    await d.goto('/papers/' + p.id + '/read')
    await d.click('学术翻译')
    await expect(page.locator('.translationStatus')).toContainText('本页未检测到')
    expect(engine.created).toBe(0)
    await d.click('查找下一页英文')
    await expect(page.getByLabel('页码')).toHaveValue('2')
    await expect(page.locator('.translation .warning')).toContainText('英译中功能暂不可用')
    engine.mode = 'available'
    await d.click('重试')
    await expect(page.locator('.translation .done')).toBeVisible()
    expect(engine.sources.join(' ')).toContain('This is the first line')
  })
})
test('首次语言包下载进度、取消、点击授权与重试', async ({ page, desk: d }) => {
  const engine = await mockTranslator(page)
  engine.mode = 'downloadable'
  const p = (await d.state()).papers.find((p) => p.pdfId)
  await d.goto('/papers/' + p.id + '/read')
  await d.click('学术翻译')
  await expect(page.locator('.downloadPack')).toContainText('45%')
  await d.click('停止')
  await expect.poll(() => engine.cancelled).toBe(1)
  await expect(page.locator('.downloadPack')).toHaveCount(0)
  engine.mode = 'blocked'
  await d.click('继续翻译')
  await expect(page.locator('.translation .warning')).toContainText('点击「重试」')
  engine.mode = 'available'
  await d.click('重试')
  await expect(page.locator('.translatedText').first()).toHaveText('示例译文 1')
})
test('浏览器未提供翻译 API 时可核对旧译文，不会冒充 Chrome 译文', async ({ page, desk: d }) => {
  const p = (await d.state()).papers.find((p) => p.pdfId)
  const db = openStore(d.dir)
  try {
    db.run(
      'INSERT INTO translations VALUES(?,?,?,?,?,?,?)',
      p.pdfId,
      1,
      'old-model',
      'v1',
      hash('en-zh-v1\nA Two Page Study'),
      '这是之前保存的译文',
      new Date().toISOString(),
    )
  } finally {
    db.db.close()
  }
  await d.goto('/papers/' + p.id + '/read')
  await page.evaluate(() => {
    delete window.Translator
  })
  await d.click('学术翻译')
  await expect(page.locator('.translation .warning')).toContainText('请用新版桌面 Chrome')
  await page.locator('.previousTranslation summary').click()
  await expect(page.locator('.previousTranslation p')).toHaveText('这是之前保存的译文')
  await expect(page.locator('.translatedText')).toHaveCount(0)
})
test('Chrome 单次输入超限后分段重试并合并译文', async ({ page, desk: d }) => {
  const engine = await mockTranslator(page)
  engine.mode = 'smallQuota'
  const p = (await d.state()).papers.find((p) => p.pdfId)
  await d.goto('/papers/' + p.id + '/read?page=2')
  await d.click('学术翻译')
  await expect(page.locator('.translation .done')).toBeVisible()
  expect(engine.sources.some((s) => s.length > 64)).toBe(true)
  expect(engine.sources.filter((s) => s.length <= 64).join(' ')).toBe(engine.sources[0])
  await expect(page.locator('.translatedText').first()).toContainText('示例译文 2 示例译文 3')
})
