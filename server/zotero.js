import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID as uid } from 'node:crypto'
import { check, fail, detect, hash } from './store.js'
import { unpack } from './archive.js'
import { normalizeDOI, words, distinct, blank } from '../shared/logic.js'
const normalize = (t) =>
  String(t || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .trim()
const approx = (p) => normalize(p.title) + '|' + (p.year || '') + '|' + normalize(words(p.authors)[0])
function match(db, p) {
  const origin = db.rows('SELECT paper FROM origins WHERE source=?', p.source)[0]
  if (origin) return { existing: origin.paper, state: '重复', reason: '同一来源条目' }
  if (p.doi) {
    const row = db.rows('SELECT id FROM papers WHERE doi=?', p.doi)[0]
    if (row) return { existing: row.id, state: '重复', reason: 'DOI 相同' }
  }
  if (!p.doi) {
    const prev = db.list('papers').find((a) => approx(p) === approx(a))
    if (prev) return { existing: prev.id, state: '待判断', reason: '题名、年份与首作者相似' }
  }
  return { state: '新增' }
}
export function readZotero(store, files, body) {
  check(body.confirmed && body.source?.trim(), '请确认已关闭 Zotero，并为来源库指定稳定名称')
  check(
    !files.some((f) => /sqlite-(wal|shm)$/i.test(f.name)),
    '发现 WAL 文件，请使用关闭 Zotero 后的一致快照',
  )
  const raw = files.find((f) => /\.sqlite$/i.test(f.name))?.buf,
    zip = files.find((f) => /\.zip$/i.test(f.name))
  check(raw?.subarray(0, 16).toString() === 'SQLite format 3\0', '请选择有效的 zotero.sqlite 副本')
  const storage = zip ? unpack(zip.buf) : new Map()
  check(
    ![...storage.keys()].some((k) => /sqlite-(wal|shm)$/i.test(k)),
    '压缩包包含未合并文件，请重新准备快照',
  )
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-zotero-'))
  let db
  try {
    const dbfile = path.join(tmp, 'copy.sqlite')
    fs.writeFileSync(dbfile, raw)
    db = new DatabaseSync(dbfile, { readOnly: true, allowExtension: false })
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    const all = (sql) => db.prepare(sql).all()
    const tables = new Set(all("SELECT name FROM sqlite_master WHERE type='table'").map((t) => t.name))
    check(
      ['items', 'itemTypes', 'itemData', 'itemDataValues', 'fields', 'version'].every((t) =>
        tables.has(t),
      ),
      '不兼容的 Zotero 表结构，请改为手工新增文献',
    )
    const version = all("SELECT version FROM version WHERE schema='userdata'")[0]?.version
    check(
      version && all('PRAGMA quick_check(1)')[0].quick_check === 'ok',
      '无法确认数据库版本或副本不完整',
    )
    const deleted = new Set(
      tables.has('deletedItems') ? all('SELECT itemID FROM deletedItems').map((r) => r.itemID) : [],
    )
    const data = new Map(),
      set = (id, k, v) => {
        if (!data.has(id)) data.set(id, {})
        data.get(id)[k] = v
      }
    for (const a of all(
      'SELECT itemID,fieldName,value FROM itemData JOIN fields USING(fieldID) JOIN itemDataValues USING(valueID)',
    ))
      set(a.itemID, a.fieldName, a.value)
    function push(id, k, v) {
      const entry = data.get(id) || {}
      set(id, k, [...(entry[k] || []), v])
    }
    if (tables.has('itemCreators')) {
      const filter = tables.has('creatorTypes')
        ? " JOIN creatorTypes USING(creatorTypeID) WHERE creatorTypes.creatorType='author' "
        : ''
      for (const a of all(
        'SELECT itemID,firstName,lastName FROM itemCreators JOIN creators USING(creatorID)' +
          filter +
          ' ORDER BY orderIndex',
      ))
        push(a.itemID, '_authors', [a.firstName, a.lastName].filter(Boolean).join(' '))
    }
    if (tables.has('itemTags'))
      for (const a of all('SELECT itemID,name FROM itemTags JOIN tags USING(tagID)'))
        push(a.itemID, '_tags', a.name)
    if (tables.has('collections')) {
      const cats = new Map(
        all('SELECT collectionID,collectionName,parentCollectionID FROM collections').map((r) => [
          r.collectionID,
          r,
        ]),
      )
      for (const a of all('SELECT itemID,collectionID FROM collectionItems')) {
        let curr = cats.get(a.collectionID)
        const parts = [],
          seen = new Set()
        while (curr && !seen.has(curr.collectionID)) {
          seen.add(curr.collectionID)
          parts.unshift(curr.collectionName.replaceAll('/', '／'))
          curr = cats.get(curr.parentCollectionID)
        }
        if (parts.length) push(a.itemID, '_cats', parts.join(' / '))
      }
    }
    if (tables.has('itemAttachments'))
      for (const a of all(
        'SELECT i.itemID,i.key,a.parentItemID,a.path,a.contentType FROM itemAttachments a JOIN items i ON i.itemID=a.itemID',
      )) {
        if (
          deleted.has(a.itemID) ||
          !a.parentItemID ||
          !(a.contentType === 'application/pdf' || /\.pdf$/i.test(a.path))
        )
          continue
        const file = /^storage:([^\\/:]+\.pdf)$/i.exec(a.path)?.[1]
        const name =
          file &&
          [...storage.keys()].find(
            (k) => k === 'storage/' + a.key + '/' + file || k === a.key + '/' + file,
          )
        push(a.parentItemID, '_attachments', {
          key: a.key,
          name,
          file,
          reason: name ? '' : file ? '未匹配 ' + a.key : '链接附件，待手动补充',
        })
      }
    const list = [],
      seen = new Set(),
      fuzzy = new Set()
    for (const r of all(
      'SELECT i.itemID,i.key,i.libraryID,t.typeName FROM items i JOIN itemTypes t USING(itemTypeID) ORDER BY itemID',
    )) {
      if (['attachment', 'note', 'annotation'].includes(r.typeName) || deleted.has(r.itemID)) continue
      const a = data.get(r.itemID) || {}
      const p = {
        source: body.source.trim() + ':' + r.libraryID + ':' + r.key,
        title: a.title || a.bookTitle || '',
        year: a.date?.match(/\d{4}/)?.[0] || '',
        authors: a._authors?.join('; ') || '',
        journal: a.publicationTitle || a.proceedingsTitle || '',
        doi: normalizeDOI(a.DOI),
        url: a.url,
        volume: [a.volume, a.issue, a.pages].filter(Boolean).join(', '),
        abstract: a.abstractNote,
        tags: a._tags?.join('; '),
        categories: a._cats?.join('; '),
      }
      const result = match(store, p)
      if (result.existing && store.one('papers', result.existing).deletedAt)
        Object.assign(result, { state: '重复', reason: '文献在回收站中，请先恢复或彻底删除' })
      if (!p.title) Object.assign(result, { state: '失败', reason: '缺少题名' })
      else if (p.doi && seen.has(p.doi))
        Object.assign(result, { state: '重复', reason: '批次内 DOI 重复' })
      else if (!p.doi && fuzzy.has(approx(p)))
        Object.assign(result, { state: '待判断', reason: '批次内疑似重复' })
      seen.add(p.doi)
      fuzzy.add(approx(p))
      const att = a._attachments || []
      list.push({
        p,
        ...result,
        att,
        matched: att.filter((t) => t.name).length,
        missing: att.filter((t) => !t.name).length,
      })
    }
    return { list, storage, version }
  } catch (e) {
    if (e.statusCode) throw e
    fail('Zotero 版本或表结构不兼容，请检查副本或手工新增文献')
  } finally {
    db?.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
export function importZotero(db, batch, opts) {
  const report = []
  for (const [i, item] of batch.list.entries()) {
    const { p, att } = item
    if (!opts.include.includes(i)) continue
    try {
      const result = db.transaction(() => {
        check(p.title, '缺少题名')
        const m = match(db, p)
        const old = m.existing ? db.one('papers', m.existing) : null
        if (old?.deletedAt) return { state: '跳过', reason: '文献在回收站中，请先恢复或彻底删除' }
        const decision = m.state === '待判断' ? opts.decisions?.[i] : opts.duplicate
        const missing = att.filter((a) => !a.name || opts.metadata).length
        const reason =
          opts.metadata && att.length
            ? '仅题录'
            : att
                .map((a) => a.reason)
                .filter(Boolean)
                .join('、')
        if (old && decision !== 'fill' && !(m.state === '待判断' && decision === 'new'))
          return { state: '跳过', reason: [m.reason, reason].filter(Boolean).join(' · '), missing }
        const fill = old && decision === 'fill'
        const uploads = opts.metadata
          ? []
          : att
              .filter((a) => a.name)
              .map((a) => ({ name: a.file, buf: batch.storage.get(a.name)() }))
              .filter(
                (f) =>
                  !fill ||
                  !db.rows(
                    "SELECT id FROM files WHERE paper=? AND json_extract(body,'$.hash')=?",
                    old.id,
                    hash(f.buf),
                  ).length,
              )
        const target = fill ? { ...old } : { ...p }
        if (fill) {
          for (const [k, v] of Object.entries(p)) if (blank(target[k]) && !blank(v)) target[k] = v
          target.categories = distinct([...words(old.categories), ...words(p.categories)]).join('; ')
        }
        const same = fill && !uploads.length && Object.keys(target).every((k) => target[k] === old[k])
        const saved = same ? old : db.paper(target, uploads)
        if (fill && old.pdfId && saved.pdfId !== old.pdfId)
          db.save('papers', { ...saved, pdfId: old.pdfId }, {}, false)
        db.run('INSERT OR IGNORE INTO origins VALUES(?,?)', p.source, saved.id)
        return {
          state: same ? '跳过' : fill ? '补充' : '新增',
          reason: reason || m.reason || '完成',
          missing,
        }
      })
      report.push({ title: p.title, ...result })
    } catch (e) {
      report.push({
        title: p.title,
        state: '失败',
        reason: e.statusCode ? e.message : '附件或数据异常，本条已回滚',
      })
    }
  }
  db.save('imports', { id: uid(), report })
  return report
}
