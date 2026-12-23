import AdmZip from 'adm-zip'
import fs from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { randomUUID as uid } from 'node:crypto'
import { check, hash, now, openStore, detect, guid, fail } from './store.js'
import { walk } from '../shared/logic.js'
const tables = [
  'project',
  'fields',
  'papers',
  'origins',
  'categories',
  'membership',
  'experiments',
  'plans',
  'evidence',
  'files',
  'marks',
  'documents',
  'chapters',
  'revisions',
  'citations',
  'schemes',
  'imports',
  'translations',
]
const limit = 512 * 1024 * 1024
export function unpack(buf) {
  check(buf?.length <= limit && buf.readUInt32LE(0) === 0x04034b50, '需要有效的 ZIP 文件')
  let zip
  try {
    zip = new AdmZip(buf)
    check(zip.getEntryCount() <= 30000, '压缩包条目过多')
  } catch {
    fail('无法读取 ZIP 目录')
  }
  const files = new Map()
  let size = 0
  try {
    for (const e of zip.getEntries()) {
      const name = e.entryName
      check(
        name &&
          !/^([/\\]|[A-Za-z]:)/.test(name) &&
          !name.includes('\\') &&
          !name.includes('\0') &&
          !name.split('/').includes('..') &&
          !files.has(name),
        '压缩包路径不安全或有重复文件',
      )
      if (e.isDirectory) continue
      size += e.header.size
      check(
        size <= limit && !(e.header.flags & 1) && [0, 8].includes(e.header.method),
        '压缩包超限、已加密或格式不支持',
      )
      files.set(name, () => {
        const compressed = e.getCompressedData()
        const data =
          e.header.method === 8
            ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, e.header.size) })
            : compressed
        check(data.length === e.header.size, '压缩包内容不完整')
        return data
      })
    }
  } catch (e) {
    fail(e.statusCode ? e.message : '无法解析压缩包')
  }
  return files
}
export function pack(db) {
  check(db.project(), '请先创建课题')
  const data = Object.fromEntries(tables.map((t) => [t, db.rows('SELECT * FROM ' + t)]))
  const zip = new AdmZip(),
    manifest = {
      format: 'research-desk',
      version: 1,
      created: now(),
      name: db.project().name,
      counts: Object.fromEntries(tables.map((t) => [t, data[t].length])),
      files: [],
    }
  let size = 0
  function add(key, buf) {
    size += buf.length
    check(size <= limit - 1024 * 1024, '资料超过当前单包容量 511 MB，请先保留完整数据目录副本')
    zip.addFile(key, buf)
    manifest.files.push({ key, size: buf.length, hash: hash(buf) })
  }
  add('data.json', Buffer.from(JSON.stringify(data)))
  for (const f of db.list('files')) {
    check(fs.existsSync(db.filename(f.id)), '缺少附件 ' + f.name)
    const buf = fs.readFileSync(db.filename(f.id))
    check(hash(buf) === f.hash, '附件校验失败 ' + f.name)
    add(f.key, buf)
  }
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)))
  const buf = zip.toBuffer()
  check(buf.length <= limit, '备份包过大')
  return buf
}
export function validate(db) {
  const st = db.state()
  check(
    db.list('project').length === 1 &&
      st.project.name &&
      db.rows('PRAGMA foreign_key_check').length === 0,
    '引用不完整',
  )
  for (const table of tables) {
    const cols = db.rows('PRAGMA table_info(' + table + ')').map((c) => c.name)
    if (cols.includes('body') && cols.includes('id'))
      for (const r of db.rows('SELECT * FROM ' + table)) {
        const d = JSON.parse(r.body)
        check(guid(d.id) === r.id, '记录标识不一致')
        if (table === 'files')
          check(
            d.key === 'files/' + r.id &&
              (!d.paper || d.paper === r.paper) &&
              (!d.experiment || d.experiment === r.experiment),
            '附件关系无效',
          )
        if (table === 'marks')
          check(
            d.file === r.file &&
              d.page > 0 &&
              Array.isArray(d.rects) &&
              d.rects.every((v) => v.length === 4 && v.every(Number.isFinite)),
            '标注位置无效',
          )
        if (table === 'experiments') {
          check(
            d.no === r.no && d.plan === r.plan && (!r.plan || db.one('plans', r.plan).executed),
            '计划关系无效',
          )
          for (const id of d.papers || []) db.one('papers', id)
        }
        if (table === 'plans')
          check(
            (d.source || null) === r.source &&
              (!d.executed || st.experiments.some((e) => e.plan === d.id)),
            '计划来源无效',
          )
        if (table === 'papers' && d.pdfId) check(db.one('files', d.pdfId).paper === d.id, '原文版本无效')
        if (table === 'chapters') {
          check(d.document === r.document, '章节归属无效')
          let count = 0
          walk(d.content, (n) => {
            if (n.type === 'image') {
              check(/^\/api\/file\/[0-9a-f-]{36}$/.test(n.attrs.src), '文稿图片无效')
              db.one('files', n.attrs.src.split('/').pop())
            }
            if (n.type === 'cite' || n.type === 'result') {
              const a = n.attrs.data
              count++
              if (n.type === 'cite') {
                db.one('papers', a.paperId)
                if (a.pdfId) check(db.one('files', a.pdfId).paper === a.paperId, '引用附件不符')
                if (a.markId) check(db.one('marks', a.markId).file === a.pdfId, '引用标注不符')
              } else db.one('experiments', a.experimentId)
            }
          })
          check(
            count === db.rows('SELECT pos FROM citations WHERE chapter=?', r.id).length,
            '章节引用不完整',
          )
        }
      }
  }
  for (const doc of st.docs)
    check(doc.chapters.length && doc.chapters.every((c) => c.document === doc.id), '章节不完整')
}
export function restoreCopy(home, buf) {
  const key = uid(),
    dir = path.join(home, key)
  let other
  try {
    const files = unpack(buf),
      m = JSON.parse(files.get('manifest.json')())
    check(m.format === 'research-desk' && m.version === 1, '备份版本不兼容')
    check(
      files.size === m.files.length + 1 && new Set(m.files.map((f) => f.key)).size === m.files.length,
      '清单与文件不符',
    )
    other = openStore(dir)
    let data
    for (const f of m.files) {
      check(f.key === 'data.json' || /^files\/[0-9a-f-]{36}$/.test(f.key), '备份相对路径无效')
      const raw = files.get(f.key)()
      check(raw.length === f.size && hash(raw) === f.hash, '校验失败 ' + f.key)
      if (f.key === 'data.json') data = JSON.parse(raw)
      else fs.writeFileSync(other.filename(f.key.slice(6)), raw, { flag: 'wx' })
    }
    other.transaction(() => {
      other.db.exec('PRAGMA defer_foreign_keys=ON')
      for (const table of tables) {
        // Backups from before the reader supported translation have no cache table.
        if (table === 'translations' && !('translations' in data) && !('translations' in m.counts))
          continue
        check(data[table].length === m.counts[table], '清单条数不符')
        const cols = other.rows('PRAGMA table_info(' + table + ')').map((c) => c.name)
        const stmt = other.db.prepare(
          'INSERT INTO ' + table + '(' + cols + ') VALUES(' + cols.map(() => '?') + ')',
        )
        for (const row of data[table]) stmt.run(...cols.map((k) => row[k]))
      }
      for (const file of other.list('files')) {
        const raw = fs.readFileSync(other.filename(file.id))
        check(
          file.hash === hash(raw) && file.size === raw.length && detect(file.name, raw) === file.type,
          '附件内容不符',
        )
      }
      check(
        other.list('files').length === m.files.length - 1 && other.project().name === m.name,
        '备份信息不匹配',
      )
      validate(other)
    })
    return { key, dir, other, m }
  } catch (e) {
    other?.db.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fail(e.statusCode ? e.message : '备份损坏或结构不完整，原库未变更')
  }
}
