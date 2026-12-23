import test from 'node:test'
import assert from 'node:assert/strict'

import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { fixture, temporary, pdf, zotero } from './fixture.js'
import { openStore, hash } from '../server/store.js'
import { generate } from '../shared/search.js'
import { delta, fieldText, count, convert, numberOf, uid, snapshot } from '../shared/logic.js'
import { pack, restoreCopy } from '../server/archive.js'
import { readZotero, importZotero } from '../server/zotero.js'
import { renderDocument } from '../server/export.js'
import { createApp } from '../server/main.js'
async function isolated(t, writing = false) {
  const home = temporary(),
    dir = path.join(home, 'original')
  const f = fixture(dir, await pdf(), { writing })
  t.after(() => {
    if (f.db.db.isOpen) f.db.db.close()
    fs.rmSync(home, { recursive: true, force: true })
  })
  return { ...f, dir, home }
}
const batch = (...papers) => ({
  confirmed: true,
  items: papers.map(({ id, version }) => ({ id, version })),
})
test('文献批量删除校验版本、保留关联和归档状态，备份可恢复回收站', async (t) => {
  const { db, run, ps, home } = await isolated(t, true)
  const archived = run('paper', { ...ps[1], archived: true })
  assert.throws(() => run('trashPapers', { ...batch(ps[0]), confirmed: false }), /确认/)
  assert.throws(() => run('trashPapers', batch(ps[0], ps[1])), /版本冲突/)
  assert.throws(() => run('trashPapers', batch(ps[0], ps[0])), /重复/)
  assert.equal(db.state().trashedPapers.length, 0)
  assert.equal(run('trashPapers', batch(ps[0], archived)).count, 2)
  const state = db.state()
  assert.equal(state.papers.length, 11)
  assert.equal(state.stats.papers, 11)
  assert.equal(state.trashedPapers.length, 2)
  const linked = state.trashedPapers.find((p) => p.id === ps[0].id)
  assert.throws(() => run('paper', { ...linked, deletedAt: undefined }), /回收站/)
  assert.throws(() => run('purgePaper', batch(linked)), /关联记录/)
  assert.deepEqual(db.rows('PRAGMA foreign_key_check'), [])
  const copy = restoreCopy(home, pack(db)).other
  try {
    assert.equal(copy.state().trashedPapers.length, 2)
    assert.equal(copy.state().marks.length, 1)
    assert.ok(fs.existsSync(copy.filename(linked.pdfId)))
    assert.equal(copy.state().experiments[0].papers[0], linked.id)
  } finally {
    copy.db.close()
  }
  run('restorePapers', batch(...state.trashedPapers))
  assert.equal(db.state().stats.papers, 12)
  assert.ok(db.one('papers', archived.id).archived)
  assert.equal(db.state().trashedPapers.length, 0)
})
test('彻底删除只清理已确认文献的 PDF 版本、缓存、标注和导入来源', async (t) => {
  const { db, run, ps } = await isolated(t)
  const src = await pdf()
  const p = run('paper', { title: '独立文献', categories: '分类 A' }, [src, src])
  const files = db.list('files').filter((f) => f.paper === p.id)
  db.run('INSERT INTO origins VALUES(?,?)', 'test:1', p.id)
  run('mark', { file: p.pdfId, rects: [], note: '注释', page: 1 })
  db.run(
    'INSERT INTO translations VALUES(?,?,?,?,?,?,?)',
    p.pdfId,
    1,
    'local',
    'v1',
    'key',
    '译文',
    new Date().toISOString(),
  )
  assert.throws(() => run('purgePaper', batch(p)), /状态/)
  run('trashPapers', batch(p))
  const item = db.state().trashedPapers[0]
  assert.equal(run('purgePaper', batch(item)).count, 1)
  assert.equal(db.state().trashedPapers.length, 0)
  for (const t of ['membership', 'translations', 'marks', 'origins'])
    assert.equal(db.rows('SELECT * FROM ' + t).length, 0)
  assert.equal(db.list('files').length, 1)
  assert.equal(files.length, 2)
  for (const f of files) assert.ok(!fs.existsSync(db.filename(f.id)))
  assert.deepEqual(fs.readFileSync(db.filename(ps[0].pdfId)), src.buf)
  assert.deepEqual(db.rows('PRAGMA foreign_key_check'), [])
})
test('重开库时恢复未提交删除的原文并清理已提交的临时文件', async (t) => {
  const { db, ps, dir } = await isolated(t)
  const original = db.filename(ps[0].pdfId)
  const bytes = fs.readFileSync(original)
  const orphan = db.filename(uid()) + '.pending-delete'
  db.db.close()
  fs.renameSync(original, original + '.pending-delete')
  fs.writeFileSync(orphan, bytes)
  const store = openStore(dir)
  try {
    assert.deepEqual(fs.readFileSync(original), bytes)
    assert.ok(!fs.existsSync(original + '.pending-delete'))
    assert.ok(!fs.existsSync(orphan))
  } finally {
    store.db.close()
  }
})
test('执行计划和文稿引用均能阻止彻底删除', async (t) => {
  const { db, run, ps } = await isolated(t, true)
  run('plan', { title: '待执行计划', papers: [ps[1].id] })
  const c = db.state().docs[1].chapters[0]
  run('chapter', {
    ...c,
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'cite', attrs: { data: { paperId: ps[2].id, title: ps[2].title } } }],
        },
      ],
    },
  })
  run('trashPapers', batch(ps[1], ps[2]))
  assert.throws(() => run('purgePaper', batch(db.one('papers', ps[1].id))), /计划/)
  assert.throws(() => run('purgePaper', batch(db.one('papers', ps[2].id))), /文稿引用/)
  assert.equal(db.state().trashedPapers.length, 2)
})
test('A02 改名、归档、排序、方向独立，转换预览保留历史值', async (t) => {
  const { run, db, ps } = await isolated(t, true)
  const field = {
    id: uid(),
    scope: 'paper',
    name: '自定维度',
    type: '文本',
    visible: true,
    filter: true,
  }
  run('fields', { fields: [...db.list('fields'), field] })
  for (const [i, p] of ps.slice(0, 2).entries())
    run('paper', { ...p, values: { [field.id]: '中文' + i } })
  const before = db.state(),
    last = before.fields.pop()
  const fields = [{ ...last, name: '改名' }, ...before.fields]
  run('fields', { fields })
  run('project', { ...db.project(), direction: '新的自由文本' })
  const after = db.state()
  assert.equal(after.fields[0].name, '改名')
  assert.deepEqual(after.docs, before.docs)
  assert.deepEqual(after.schemes, before.schemes)
  assert.equal(after.papers.filter((p) => /中文/.test(p.values?.[field.id])).length, 2)
  assert.equal(convert({ ...field, type: '数字' }, '中文0'), null)
  assert.throws(
    () => run('fields', { fields: after.fields.map((f, i) => (i ? f : { ...f, type: '数字' })) }),
    /无法转换/,
  )
  run('fields', { fields: after.fields.map((f, i) => (i ? f : { ...f, archived: true })) })
  assert.equal(fieldText(field, db.one('papers', ps[0].id)), '中文0')
})
test('A03 只读 Zotero 副本、作者次序、多重分类、附件 key、重复与回收站', async (t) => {
  const { db, home, run } = await isolated(t)
  const src = await pdf(),
    files = zotero(home, src),
    config = { source: 'library', confirmed: true }
  const batch = readZotero(db, files, config)
  assert.equal(batch.list.length, 3)
  assert.equal(batch.list[0].matched, 1)
  assert.equal(batch.list[1].state, '重复')
  assert.equal(batch.list[2].missing, 1)
  const opts = { include: [0, 1, 2], duplicate: 'skip' }
  assert.deepEqual(
    importZotero(db, batch, opts).map((r) => r.state),
    ['新增', '跳过', '新增'],
  )
  const p = db.list('papers').find((a) => a.title === '第一篇')
  assert.equal(p.authors, 'One Z; Two A')
  assert.equal(p.categories, '甲 / 子类; 乙 / 子类')
  assert.equal(p.tags, '自定义')
  assert.equal(db.rows('SELECT * FROM membership WHERE paper=?', p.id).length, 2)
  assert.deepEqual(fs.readFileSync(db.filename(p.pdfId)), src.buf)
  run('paper', { ...p, notes: '我的笔记', status: '已读' })
  importZotero(db, readZotero(db, files, config), { ...opts, duplicate: 'fill' })
  assert.equal(db.one('papers', p.id).notes, '我的笔记')
  assert.equal(db.one('papers', p.id).status, '已读')
  assert.equal(db.state().stats.papers, 15)
  assert.equal(db.list('files').length, 2)
  assert.deepEqual(fs.readFileSync(path.join(home, 'zotero.sqlite')), files[0].buf)
})
test('A05 计划取消、不重复编号、差值、零与单位和纯文字引用', async (t) => {
  const { run, f, es, plan, db } = await isolated(t)
  assert.equal(db.state().stats.experiments, 9)
  const v = {
    ...es[8],
    id: undefined,
    version: undefined,
    plan: plan.id,
    planned: plan,
    confirmed: true,
    values: { [f.id]: 12 },
  }
  const e = run('record', v)
  assert.equal(e.no, 10)
  assert.equal(run('record', v).id, e.id)
  assert.equal(delta(f, es[8], e), '+2')
  assert.equal(delta(f, {}, e), '')
  assert.equal(delta(f, { ...e, values: { [f.id]: 0 } }, e), '+12')
  assert.equal(delta(f, { ...e, units: { [f.id]: 'm' } }, e), '单位或口径不同')
  run('record', { ...e, voided: true })
  assert.equal(db.state().stats.experiments, 9)
  const plain = run('record', { date: '2025-02-01', result: '观察记录' })
  assert.equal(numberOf(plain.no), 'EXP-011')
  assert.deepEqual(snapshot(plain, [], ['result']).rows, [['结果', '观察记录']])
  assert.equal(db.one('experiments', es[8].id).values[f.id], 10)
})
test('A07 章节旧版本拒绝写入，来源修改不静默更新快照', async (t) => {
  const { db, es, run } = await isolated(t, true),
    c = db.state().docs[0].chapters[0]
  run('record', { ...es[8], result: '新实测' })
  assert.ok(JSON.stringify(db.one('chapters', c.id)).includes('测试结果'))
  run('chapter', { ...c, title: '新版本' })
  assert.throws(() => run('chapter', { ...c, title: '旧版本' }), /版本冲突/)
  assert.equal(db.one('chapters', c.id).title, '新版本')
})
test('A08 入口样例、语言回退、去重、禁用、非法词、组合分页', () => {
  const g = [
    { enabled: true, en: 'concept one, A1，a1; ', zh: '概念甲；甲一' },
    { enabled: true, en: 'concept two\nB1', zh: '概念乙,乙一' },
  ]
  assert.deepEqual(generate(g, 0).queries, [
    '"concept one" "concept two"',
    '"concept one" B1',
    'A1 "concept two"',
    'A1 B1',
  ])
  assert.equal(generate(g, 1).value, 'TS=("concept one" OR A1) AND TS=("concept two" OR B1)')
  assert.equal(generate(g, 2).value, "(SU='概念甲' OR SU='甲一') AND (SU='概念乙' OR SU='乙一')")
  assert.equal(generate([...g, ...g], 0, 'auto', 8).queries.length, 8)
  assert.throws(() => generate([{ enabled: true, en: 'AND' }], 0), /AND/)
  assert.equal(generate([{ enabled: true, zh: '仅中文' }], 1).value, 'TS=(仅中文)')
  assert.equal(generate([{ ...g[0], enabled: false }], 0).total, 0)
})
test('字数排除自动引用及标点', () => {
  assert.equal(
    count({
      type: 'doc',
      content: [
        { type: 'text', text: '甲乙 Hello, 123.45! ' },
        { type: 'cite', attrs: { data: { title: '不计' } } },
      ],
    }),
    4,
  )
})
test('A09 真 DOCX 结构与 Markdown 全文，题录、中文和单位', async (t) => {
  const { db } = await isolated(t, true),
    doc = db.state().docs[0]
  const md = (await renderDocument(db, doc, 'md')).buf.toString()
  const xml = new AdmZip((await renderDocument(db, doc, 'docx')).buf).readAsText('word/document.xml')
  assert.match(xml, /<w:tbl>/)
  assert.match(md, /\| 参数 A \| 10 cm \|/)
  for (const v of [md, xml]) {
    for (const str of [
      '标题开题报告',
      '第一章',
      '第二章',
      '正文中文',
      '[1]',
      'EXP-009',
      '10 cm',
      '参考文献',
      '中文题录 1',
    ])
      assert.ok(v.includes(str), str)
    assert.ok(v.indexOf('第一章') < v.indexOf('第二章'))
    assert.doesNotMatch(v, /不导出提纲|paperId|experimentId/)
  }
})
test('A10 新目录恢复、文件校验、标注与引用、坏包回滚', async (t) => {
  const { home, db } = await isolated(t, true)
  const buf = pack(db),
    restored = restoreCopy(path.join(home, 'fresh'), buf).other
  try {
    assert.deepEqual(restored.state(), db.state())
    assert.deepEqual(restored.rows('SELECT * FROM citations'), db.rows('SELECT * FROM citations'))
    for (const file of restored.list('files'))
      assert.equal(hash(fs.readFileSync(restored.filename(file.id))), file.hash)
    const bad = new AdmZip(buf)
    bad.updateFile('data.json', Buffer.from('[]'))
    assert.throws(() => restoreCopy(home, bad.toBuffer()), /校验/)
    assert.equal(db.state().stats.papers, 13)
  } finally {
    restored.db.close()
  }
})
test('A10 HTTP 替换前自动备份，拒绝损坏与过期请求', async (t) => {
  const { home, db } = await isolated(t, true),
    api = await createApp(path.join(home, 'recover'))
  const state = async () => (await api.inject('/api/state')).json()
  const headers = { 'x-library': (await state()).library, 'x-desk': 'local' }
  try {
    await api.inject({
      method: 'POST',
      url: '/api/action/project',
      headers,
      payload: { name: '旧课题' },
    })
    const send = async (buf) =>
      api.inject({
        method: 'POST',
        url: '/api/restore',
        headers: { ...headers, 'content-type': 'multipart/form-data; boundary=testdata' },
        payload: Buffer.concat([
          Buffer.from(
            '--testdata\r\nContent-Disposition: form-data; name="file"; filename="file.zip"\r\nContent-Type: application/zip\r\n\r\n',
          ),
          buf,
          Buffer.from('\r\n--testdata--\r\n'),
        ]),
      })
    assert.equal((await send(Buffer.alloc(5))).statusCode, 400)
    assert.equal((await state()).project.name, '旧课题')
    const result = await send(pack(db))
    assert.equal(result.statusCode, 200)
    const r = await api.inject({
      method: 'POST',
      url: '/api/commit',
      headers,
      payload: { token: result.json().token, replace: true, confirmed: true },
    })
    assert.equal(r.statusCode, 200)
    assert.ok(fs.existsSync(r.json().backup))
    assert.equal((await state()).stats.papers, 13)
    assert.equal(
      (
        await api.inject({
          method: 'POST',
          url: '/api/action/project',
          headers,
          payload: { name: '旧' },
        })
      ).statusCode,
      409,
    )
  } finally {
    await api.close()
  }
})
test('A09 Markdown 图片使用相对路径，DOCX 内嵌图片并保留公式', async (t) => {
  const { db, run } = await isolated(t, true),
    c = db.state().docs[0].chapters[0]
  const img = run('image', {}, [
    {
      name: 'one.png',
      buf: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4ZwAAAAASUVORK5CYII=',
        'base64',
      ),
    },
  ])
  c.content.content.push(
    { type: 'image', attrs: { src: '/api/file/' + img.id } },
    { type: 'mathBlock', attrs: { data: { tex: 'a+b', block: true } } },
  )
  run('chapter', c)
  const doc = db.state().docs[0],
    md = await renderDocument(db, doc, 'md'),
    zip = new AdmZip(md.buf)
  assert.equal(md.ext, 'zip')
  assert.ok(zip.readAsText('全文.md').includes('assets/' + img.id + '.png'))
  assert.ok(zip.getEntry('assets/' + img.id + '.png'))
  const docx = new AdmZip((await renderDocument(db, doc, 'docx')).buf)
  assert.ok(docx.getEntries().some((e) => e.entryName.endsWith('.png')))
  assert.ok(docx.readAsText('word/document.xml').includes('$$a+b$$'))
})
