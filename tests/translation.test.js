import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { temporary, fixture, pdf } from './fixture.js'
import { createApp } from '../server/main.js'
import { hash, openStore } from '../server/store.js'
import { pack, restoreCopy } from '../server/archive.js'
import { englishBlocks, translateSelection } from '../shared/translation.js'

test('英文分段过滤中文封面、网址和 DOI，合并断词并保留定位区域', () => {
  const lines = [
    '中文出版信息 Test',
    'ISSN 0000-0000',
    'https://example.org/abc',
    'DOI: 10.1234/test',
    'Abstract',
    'We present the experi-',
    'mental results in Table 2.',
    '结果表明',
  ]
  const viewport = { width: 500, height: 800, convertToViewportPoint: (x, y) => [x, 800 - y] }
  const blocks = englishBlocks(
    lines.map((str, i) => ({
      str,
      transform: [1, 0, 0, 1, 40, 740 - i * 18],
      height: 12,
      width: 220,
      hasEOL: true,
    })),
    viewport,
  )
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].source, 'Abstract We present the experimental results in Table 2.')
  assert.equal(blocks[0].rects.length, 3)
  assert.ok(blocks[0].rects.flat().every((v) => v > 0 && v < 1))
  const selection = translateSelection({
    text: 'The experi-\nmental method is described in [3]. '.repeat(100),
    rects: [[0, 0, 0.3, 0.5]],
  })
  assert.ok(selection.length > 2 && selection.every((s) => s.source.length <= 1150))
  assert.equal(
    selection.map((s) => s.source).join(' '),
    'The experimental method is described in [3]. '.repeat(100).trim(),
  )
})

test('交错的双栏 PDF 先读左栏，再读右栏，通栏标题单列', () => {
  const item = (str, x, y, width) => ({ str, transform: [1, 0, 0, 1, x, y], height: 11, width })
  const viewport = { width: 500, height: 800, convertToViewportPoint: (x, y) => [x, 800 - y] }
  const rows = [item('Analysis of the long-term data', 40, 760, 420)]
  for (const n of [1, 2, 3]) {
    rows.push(item('Left column line ' + n, 40, 705 - n * 15, 202))
    rows.push(item('Right column line ' + n, 258, 705 - n * 15, 198))
  }
  const blocks = englishBlocks(rows, viewport)
  assert.deepEqual(
    blocks.map((a) => a.source),
    [
      'Analysis of the long-term data',
      'Left column line 1 Left column line 2 Left column line 3',
      'Right column line 1 Right column line 2 Right column line 3',
    ],
  )
  assert.ok(blocks[1].rects.every((r) => r[0] < 0.5) && blocks[2].rects.every((r) => r[0] > 0.5))
})

test('浏览器翻译缓存按 PDF、页码和原文摘要区分，不覆盖旧版译文', async (t) => {
  const home = temporary()
  const app = await createApp(home)
  const library = fs.readFileSync(path.join(home, 'CURRENT'), 'utf8')
  const { db, ps, run } = fixture(path.join(home, library), await pdf())
  t.after(async () => {
    db.db.close()
    await app.close()
    fs.rmSync(home, { recursive: true, force: true })
  })
  const file = ps[0].pdfId
  const file2 = run('paper', { title: '另一篇', status: '未读' }, [await pdf()]).pdfId
  const key = hash('en-zh-v1\nAn English sentence.')
  const another = hash('en-zh-v1\nA second sentence.')
  const post = (action, values = {}, id = library) =>
    app.inject({
      method: 'POST',
      url: '/api/translation-cache/' + action,
      headers: { 'x-library': id, 'x-desk': 'local' },
      payload: { file, page: 1, ...values },
    })
  const read = async (values) => (await post('read', { hashes: [another, key], ...values })).json()
  assert.deepEqual(await read(), [{}, {}])
  db.run(
    'INSERT INTO translations VALUES(?,?,?,?,?,?,?)',
    file,
    1,
    'old-model',
    'v1',
    key,
    '旧版译文',
    new Date().toISOString(),
  )
  assert.deepEqual(await read(), [{}, { previous: '旧版译文' }])
  const entry = { sourceHash: key, translation: '新译文' }
  assert.equal((await post('write', entry)).statusCode, 200)
  assert.deepEqual(await read(), [{}, { translation: '新译文', previous: '旧版译文' }])
  assert.deepEqual(await read({ page: 2 }), [{}, {}])
  assert.deepEqual(await read({ file: file2 }), [{}, {}])
  assert.equal((await post('write', { ...entry, translation: '重译结果' })).statusCode, 200)
  assert.deepEqual(await read(), [{}, { translation: '重译结果', previous: '旧版译文' }])
  assert.equal(db.rows('SELECT * FROM translations').length, 2)
  assert.equal((await app.inject('/api/translate/models?file=' + file)).statusCode, 404)
})

test('翻译缓存拒绝无效页码、空译文、非法摘要和跨库请求', async (t) => {
  const home = temporary()
  const app = await createApp(home)
  t.after(async () => {
    await app.close()
    fs.rmSync(home, { recursive: true, force: true })
  })
  const library = fs.readFileSync(path.join(home, 'CURRENT'), 'utf8')
  const { db, ps } = fixture(path.join(home, library), await pdf())
  db.db.close()
  const file = ps[0].pdfId,
    key = hash('example')
  const post = (action, values, id = library) =>
    app.inject({
      method: 'POST',
      url: '/api/translation-cache/' + action,
      headers: { 'x-library': id, 'x-desk': 'local' },
      payload: { file, page: 1, ...values },
    })
  const write = (values = {}) => post('write', { translation: '文本', sourceHash: key, ...values })
  assert.equal((await write({ file: ps[0].id })).statusCode, 404)
  for (const invalid of [
    { page: 0 },
    { page: 1.2 },
    { sourceHash: 'x' },
    { translation: ' ' },
    { translation: '界'.repeat(12001) },
  ])
    assert.equal((await write(invalid)).statusCode, 400)
  assert.equal((await post('read', { hashes: [key, 1] })).statusCode, 400)
  assert.equal((await post('read', { hashes: [key] }, 'different-library')).statusCode, 409)
  assert.deepEqual((await post('read', { hashes: [key] })).json(), [{}])
})

test('专用 Chrome 处理的段落只能来自本机工作台当前库，结束时释放浏览器', async (t) => {
  const home = temporary()
  const calls = []
  let closed = false
  const engine = {
    ready: () => true,
    async translate(text, signal) {
      calls.push(text)
      signal.throwIfAborted()
      return '这是一个示例。'
    },
    async close() {
      closed = true
    },
  }
  const app = await createApp(home, false, engine)
  t.after(async () => {
    await app.close()
    fs.rmSync(home, { recursive: true, force: true })
    assert.equal(closed, true)
  })
  const library = fs.readFileSync(path.join(home, 'CURRENT'), 'utf8')
  const { db, ps } = fixture(path.join(home, library), await pdf())
  db.db.close()
  const url = '/api/translation-engine'
  const send = (text, id = library) =>
    app.inject({
      url,
      method: 'POST',
      headers: { 'x-desk': 'local', 'x-library': id },
      payload: { file: ps[0].pdfId, page: 1, text },
    })
  assert.equal((await app.inject(url)).json().ready, true)
  assert.equal((await send('x'.repeat(2201))).statusCode, 400)
  assert.equal((await send('abc', 'other')).statusCode, 409)
  assert.equal((await send('This is a sample.')).json().translation, '这是一个示例。')
  assert.deepEqual(calls, ['This is a sample.'])
})

test('旧资料库升级和新旧备份兼容，译文随原文版本保存', async (t) => {
  const home = temporary(),
    dir = path.join(home, 'library')
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const { db, ps } = fixture(dir, await pdf())
  db.db.exec('DROP TABLE translations; PRAGMA user_version=1;')
  db.db.close()
  const current = openStore(dir)
  const text = '这是译文。'
  let buf
  try {
    assert.equal(current.one('papers', ps[0].id).pdfId, ps[0].pdfId)
    current.run(
      'INSERT INTO translations VALUES(?,?,?,?,?,?,?)',
      ps[0].pdfId,
      1,
      'local',
      'v1',
      'source',
      text,
      new Date().toISOString(),
    )
    buf = pack(current)
  } finally {
    current.db.close()
  }
  const copy = restoreCopy(home, buf).other
  try {
    assert.equal(copy.rows('SELECT translation FROM translations')[0].translation, text)
  } finally {
    copy.db.close()
  }
  const zip = new AdmZip(buf)
  const data = JSON.parse(zip.readAsText('data.json'))
  const manifest = JSON.parse(zip.readAsText('manifest.json'))
  delete data.translations
  delete manifest.counts.translations
  const raw = Buffer.from(JSON.stringify(data))
  Object.assign(
    manifest.files.find((f) => f.key === 'data.json'),
    { hash: hash(raw), size: raw.length },
  )
  zip.updateFile('data.json', raw)
  zip.updateFile('manifest.json', Buffer.from(JSON.stringify(manifest)))
  const old = restoreCopy(home, zip.toBuffer()).other
  try {
    assert.equal(old.list('papers').length, ps.length)
    assert.equal(old.rows('SELECT * FROM translations').length, 0)
  } finally {
    old.db.close()
  }
})
