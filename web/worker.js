import { openDB } from 'idb'
import { Buffer, init, mount, uid } from './runtime.js'
import { openStore, check, clean, fail } from '../server/store.js'
import { pack, restoreCopy } from '../server/archive.js'
import { readZotero, importZotero } from '../server/zotero.js'
import { renderDocument } from '../server/export.js'
import { registerTranslationCache } from '../server/translate.js'

const namespace = 'research-desk:' + import.meta.env.BASE_URL
const storage = openDB(namespace, 1, {
  upgrade(db) {
    db.createObjectStore('meta')
    db.createObjectStore('assets')
  },
})
const pending = new Map()
function keep(item) {
  check(pending.size < 5, '待确认的导入较多，请取消之前的导入或稍后再试')
  const token = uid()
  pending.set(token, item)
  setTimeout(() => pending.delete(token), 15 * 60 * 1000)
  return token
}
function snapshot(db, id) {
  const assets = new Map()
  for (const f of db.list('files')) {
    const file = mount.get(db.filename(f.id))
    check(file && (file.size ?? file.length) === f.size, '附件缺失，请从备份恢复')
    assets.set(f.id, file instanceof Blob ? file : new Blob([file], { type: f.type }))
  }
  const name = db.project()?.name
  return { id, name, bytes: db.db.snapshot(), assets }
}

// Publish metadata, the SQLite snapshot and all changed blobs in one transaction.
// Revision comparison also protects tabs in browsers without Web Locks.
async function save(storage, catalog, id, next, previous = new Map()) {
  const tx = storage.transaction(['meta', 'assets'], 'readwrite')
  const meta = tx.objectStore('meta'),
    assets = tx.objectStore('assets')
  const revision = catalog.revision
  const live = await meta.get('catalog')
  if ((live?.revision || 0) !== revision) {
    await tx.done
    fail('其他标签页已更新资料，请刷新后重试', 409)
  }
  const writes = []
  if (next) {
    const libraries = catalog.libraries
    const entry = libraries.find((v) => v.id === id)
    if (!entry) libraries.push({ id, name: next.name, created: Date.now() })
    else entry.name = next.name
    writes.push(meta.put(next.bytes, id))
    for (const [key, file] of next.assets) {
      if (file !== previous.get(key)) writes.push(assets.put(file, [id, key]))
    }
    for (const key of previous.keys()) if (!next.assets.has(key)) writes.push(assets.delete([id, key]))
  }
  writes.push(meta.put({ ...catalog, active: id, revision: revision + 1 }, 'catalog'))
  await Promise.all([...writes, tx.done])
}

async function execute({ url, data = {}, files, library, known }) {
  if (url === 'translation-engine') return { ready: false }
  if (url === 'cancel') {
    pending.delete(data.token)
    return { ok: true }
  }
  await init()
  const disk = await storage
  const tx = disk.transaction(['meta', 'assets'])
  const meta = tx.objectStore('meta')
  const persisted = await meta.get('catalog')
  const catalog = persisted || { active: uid(), revision: 0, libraries: [] }
  const id = catalog.active
  if (url !== 'state' && id !== library) fail('当前资料库已切换，请刷新', 409)
  const range = IDBKeyRange.bound([id, ''], [id, '\uffff'])
  const [bytes, keys, values] = await Promise.all([
    meta.get(id),
    tx.objectStore('assets').getAllKeys(range),
    tx.objectStore('assets').getAll(range),
    tx.done,
  ])
  if (url === 'switch') {
    check(
      catalog.libraries.some((v) => v.id === data.id),
      '没有找到这个资料库',
    )
    await save(disk, catalog, data.id)
    return { ok: true }
  }
  if (bytes) mount.set(id + '/desk.sqlite', bytes)
  else check(!catalog.libraries.some((v) => v.id === id), '资料库不完整，请从备份恢复')
  const previous = new Map()
  keys.forEach(([, key], i) => {
    previous.set(key, values[i])
    mount.set(id + '/files/' + key, values[i])
  })
  const db = openStore(id)
  try {
    if (url === 'state') {
      if (!persisted) await save(disk, catalog, id)
      const state = db.state()
      const cached = new Set(known)
      const blobs = new Map([...previous].filter(([key]) => !cached.has(key)))
      return { ...state, blobs, library: id, libraries: catalog.libraries, dir: '此浏览器的网站数据中' }
    }
    check(
      files.length <= 30 && files.reduce((n, f) => n + f.size, 0) <= 512 * 1024 * 1024,
      '单次最多 30 个文件，合计不超过 512 MB',
    )
    const uploads = []
    for (const f of files) uploads.push({ name: f.name, buf: Buffer.from(await f.arrayBuffer()) })
    let result
    if (url.startsWith('action/')) {
      result = db.execute(url.slice(7), data, uploads)
    } else if (url === 'backup') {
      return new Blob([pack(db)], { type: 'application/zip' })
    } else if (url.startsWith('export/')) {
      const [, docId, format] = url.split('/')
      const doc = db.state().docs.find((d) => d.id === docId)
      check(doc && ['md', 'docx'].includes(format), '未找到文稿')
      const { buf, ext } = await renderDocument(db, doc, format)
      return { name: clean(doc.title || doc.name) + '.' + ext, blob: new Blob([buf]) }
    } else if (url === 'restore') {
      check(uploads.length === 1, '请选择一个 ZIP 备份')
      const { other, key, m } = restoreCopy('restore', uploads[0].buf)
      try {
        const token = keep({ id, next: snapshot(other, key) })
        return { token, manifest: m, conflict: !!db.project() }
      } finally {
        other.db.close()
      }
    } else if (url === 'zotero') {
      const batch = readZotero(db, uploads, data)
      return { token: keep({ id, batch }), list: batch.list, version: batch.version }
    } else if (url === 'commit') {
      const item = pending.get(data.token)
      check(item && item.id === id, '预览已过期，请重新选择文件')
      if (item.next) {
        await save(disk, catalog, item.next.id, item.next)
        pending.delete(data.token)
        return { ok: true }
      }
      result = { report: importZotero(db, item.batch, data) }
    } else if (['translation-cache/read', 'translation-cache/write'].includes(url)) {
      const routes = new Map()
      registerTranslationCache(
        {
          get() {},
          post(key, opts, handler) {
            routes.set(key, handler)
          },
        },
        { db },
      )
      result = await routes.get('/api/' + url)({ body: data })
      if (url.endsWith('/read')) return result
    } else fail('未知操作')
    await save(disk, catalog, id, snapshot(db, id), previous)
    if (url === 'commit') pending.delete(data.token)
    return result
  } finally {
    db.db.close()
  }
}

let queue = Promise.resolve()
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const run = () => execute(data)
      const value = navigator.locks ? await navigator.locks.request(namespace, run) : await run()
      self.postMessage({ id: data.id, value })
    } catch (e) {
      const error =
        e.name === 'QuotaExceededError' ? '浏览器存储空间不足，未能保存。请先导出备份并释放空间。' : e.message
      self.postMessage({ id: data.id, error, status: e.statusCode || 500 })
    } finally {
      mount.clear()
    }
  })
}
