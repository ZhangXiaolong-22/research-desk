import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID as uid } from 'node:crypto'
import { normalizeDOI, aggregate, words, walk, convert, blank } from '../shared/logic.js'
export const hash = (data) => createHash('sha256').update(data).digest('hex')
export const fail = (msg, status = 400) => {
  throw Object.assign(new Error(msg), { statusCode: status })
}
export const check = (ok, msg) => {
  if (!ok) fail(msg)
}
export const guid = (id) => {
  check(typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id), '无效的记录编号')
  return id
}
export const stringify = JSON.stringify
export const clean = (name) =>
  path
    .basename(name)
    .replace(/[\0-\x1f<>:"/\\|?*]/g, '_')
    .slice(-160)
export function detect(name, buf) {
  const ext = path.extname(name).toLowerCase(),
    head = buf.subarray(0, 12)
  check(buf.length > 0 && buf.length <= 100 * 1024 * 1024, '附件须为 1 字节至 100 MB')
  if (ext === '.pdf' && head.toString().startsWith('%PDF-') && buf.subarray(-4096).includes('%%EOF'))
    return 'application/pdf'
  if (ext === '.png' && head.toString('hex').startsWith('89504e470d0a1a0a')) return 'image/png'
  if (['.jpeg', '.jpg'].includes(ext) && head.toString('hex').startsWith('ffd8ff')) return 'image/jpeg'
  if (
    ['.csv', '.txt'].includes(ext) &&
    !buf.includes(0) &&
    !head.toString().startsWith('MZ') &&
    !head.toString().startsWith('%PDF')
  )
    return ext === '.csv' ? 'text/csv' : 'text/plain'
  fail('格式不匹配或文件损坏。可选 PDF、PNG、JPG、CSV、TXT')
}
export const now = () => new Date().toISOString()
export function openStore(dir) {
  const files = path.join(dir, 'files')
  fs.mkdirSync(files, { recursive: true })
  const db = new DatabaseSync(path.join(dir, 'desk.sqlite'))
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
  const schema = db.prepare('PRAGMA user_version').get().user_version
  if (schema > 2) {
    db.close()
    fail('本机库版本较新，请使用相应版本的工作台')
  }
  if (!schema) db.exec(fs.readFileSync(new URL('./001.sql', import.meta.url), 'utf8'))
  if (schema < 2) db.exec(fs.readFileSync(new URL('./002.sql', import.meta.url), 'utf8'))
  const rows = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const one = (table, id) => {
    const row = db.prepare('SELECT body FROM ' + table + ' WHERE id=?').get(guid(id))
    if (!row) fail('找不到记录，请刷新', 404)
    return JSON.parse(row.body)
  }
  const list = (t) => rows('SELECT body FROM ' + t + ' ORDER BY rowid').map((r) => JSON.parse(r.body))
  const project = () => list('project')[0] || null
  const save = (table, d, extra = {}, touch = true) => {
    guid(d.id)
    if (touch) {
      d.updated = now()
      d.version = (d.version || 0) + 1
    }
    const cols = {
      id: d.id,
      ...(table !== 'project' && { project: project().id }),
      body: stringify(d),
      ...extra,
    }
    const keys = Object.keys(cols)
    run(
      'INSERT INTO ' +
        table +
        '(' +
        keys +
        ') VALUES(' +
        keys.map(() => '?') +
        ') ON CONFLICT(id) DO UPDATE SET ' +
        keys.slice(1).map((k) => k + '=excluded.' + k),
      ...Object.values(cols),
    )
    return d
  }
  const filename = (id) => path.join(files, guid(id))
  // Stage attachment removal until SQLite commits. Recover either side of an
  // interrupted commit on the next open, using only workbench attachment IDs.
  const staged = (id) => filename(id) + '.pending-delete'
  function finishRemoval(id) {
    if (rows('SELECT id FROM files WHERE id=?', id).length) {
      if (!fs.existsSync(filename(id))) fs.renameSync(staged(id), filename(id))
    } else {
      try {
        fs.unlinkSync(staged(id))
      } catch {
        /* retry on the next open */
      }
    }
  }
  let written = [],
    removing = []
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    written = []
    removing = []
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      for (const file of written) fs.rmSync(file, { force: true })
      throw e
    } finally {
      for (const id of removing) finishRemoval(id)
    }
  }
  const pending = fs.readdirSync(files).filter((name) => /^[0-9a-f-]{36}\.pending-delete$/i.test(name))
  if (pending.length)
    transaction(() => {
      for (const name of pending) {
        const id = name.slice(0, 36)
        if (fs.existsSync(staged(id))) finishRemoval(id)
      }
    })
  function upload(file, owner = {}) {
    const { buf, name } = file,
      type = detect(name, buf)
    if (owner.paper) check(type === 'application/pdf', '原文仅接受 PDF')
    const id = uid(),
      dest = filename(id)
    written.push(dest)
    fs.writeFileSync(dest, buf, { flag: 'wx' })
    return save(
      'files',
      {
        id,
        name: clean(name),
        type,
        size: buf.length,
        hash: hash(buf),
        key: 'files/' + id,
        ...owner,
        page: 1,
      },
      owner,
    )
  }
  function categories(p) {
    run('DELETE FROM membership WHERE paper=?', p.id)
    for (const s of words(p.categories)) {
      let parent = null,
        full = ''
      for (const part of s
        .split('/')
        .map((v) => v.trim())
        .filter(Boolean)) {
        full += (full ? ' / ' : '') + part
        const id = rows('SELECT id FROM categories WHERE path=?', full)[0]?.id || uid()
        run('INSERT OR IGNORE INTO categories VALUES(?,?,?,?)', id, project().id, parent, full)
        parent = id
      }
      if (parent) run('INSERT OR IGNORE INTO membership VALUES(?,?)', p.id, parent)
    }
  }
  const changed = (t, d) => {
    let old = one(t, d.id)
    if (old.version !== d.version) fail('版本冲突，其他页面已经修改，请重新加载或保留本机草稿', 409)
    return old
  }
  function paper(d, uploads = []) {
    check(d.title?.trim(), '请填写题名')
    check(!d.status || ['未读', '在读', '已读'].includes(d.status), '阅读状态无效')
    const old = d.id ? changed('papers', d) : {}
    check(!old.deletedAt && !d.deletedAt, '文献已移入回收站，请先恢复')
    const p = { status: '未读', ...d, doi: normalizeDOI(d.doi), id: d.id || uid(), pdfId: old.pdfId }
    save('papers', p)
    for (const f of uploads) {
      p.pdfId = upload(f, { paper: p.id }).id
    }
    if (uploads.length) save('papers', p, {}, false)
    categories(p)
    return p
  }
  function changePapers(op, d) {
    check(Array.isArray(d.items) && d.items.length > 0 && d.confirmed === true, '请先选择文献并确认操作')
    check(new Set(d.items.map((v) => v?.id)).size === d.items.length, '请勿重复选择同一文献')
    const selected = d.items.map((item) => {
      check(item && Number.isInteger(item.version), '文献版本无效')
      const p = changed('papers', item)
      check(Boolean(p.deletedAt) === (op !== 'trashPapers'), '文献状态已变化，请刷新页面')
      return p
    })
    if (op === 'purgePaper') {
      check(selected.length === 1, '请逐篇确认彻底删除')
      const id = selected[0].id
      check(
        !rows('SELECT 1 FROM evidence WHERE paper=? LIMIT 1', id).length,
        '文献仍关联记录，请先解除关联',
      )
      check(
        !rows(
          "SELECT 1 FROM plans,json_each(plans.body,'$.papers') AS ref WHERE ref.value=? AND NOT coalesce(json_extract(plans.body,'$.cancelled'),0) AND NOT coalesce(json_extract(plans.body,'$.executed'),0) LIMIT 1",
          id,
        ).length,
        '文献仍关联待执行计划，请先解除关联',
      )
      check(
        !rows('SELECT 1 FROM citations WHERE paper=? LIMIT 1', id).length,
        '文献仍被文稿引用，请先移除引用',
      )
      const attachments = rows('SELECT id FROM files WHERE paper=?', id)
      for (const file of attachments) {
        run('DELETE FROM translations WHERE file=?', file.id)
        run('DELETE FROM marks WHERE file=?', file.id)
      }
      run('DELETE FROM files WHERE paper=?', id)
      run('DELETE FROM membership WHERE paper=?', id)
      run('DELETE FROM origins WHERE paper=?', id)
      run('DELETE FROM papers WHERE id=?', id)
      for (const file of attachments) {
        if (!fs.existsSync(filename(file.id))) continue
        try {
          fs.renameSync(filename(file.id), staged(file.id))
        } catch {
          fail('无法删除原文，请关闭占用该文件的程序')
        }
        removing.push(file.id)
      }
    } else {
      for (const p of selected) {
        if (op === 'trashPapers') p.deletedAt = now()
        else delete p.deletedAt
        save('papers', p)
      }
    }
    return { count: selected.length }
  }
  function record(d, uploads) {
    const previous = d.plan ? rows('SELECT id FROM experiments WHERE plan=?', d.plan)[0] : null
    if (previous && !d.id) return one('experiments', previous.id)
    const old = d.id ? changed('experiments', d) : null
    check(
      d.date &&
        [d.goal, d.process, d.result, d.issue, ...Object.values(d.values || {})].some((v) => !blank(v)),
      '请填写日期及至少一项记录内容',
    )
    const planId = old ? old.plan : d.plan
    if (!old && planId) {
      const plan = one('plans', planId)
      check(!plan.cancelled && !plan.executed, '计划已取消或已执行')
      check(d.confirmed, '请确认已实际开展')
      check(plan.version === d.planned?.version, '计划已变更，请重新打开')
      d.planned = plan
      save('plans', { ...plan, executed: true }, { source: plan.source || null })
    }
    const no = old?.no || rows('SELECT COALESCE(MAX(no),0)+1 AS n FROM experiments')[0].n
    const e = {
      ...d,
      id: d.id || uid(),
      no,
      plan: planId || null,
      planned: old ? old.planned : d.planned,
    }
    save('experiments', e, { no, plan: e.plan, day: e.date })
    run('DELETE FROM evidence WHERE experiment=?', e.id)
    for (const pid of e.papers || []) run('INSERT INTO evidence VALUES(?,?)', e.id, guid(pid))
    for (const file of uploads) upload(file, { experiment: e.id })
    return e
  }
  function chapter(d) {
    if (d.id) changed('chapters', d)
    const c = { ...d, id: d.id || uid() }
    save('chapters', c, { document: c.document })
    run('INSERT INTO revisions VALUES(?,?,?)', c.id, c.version, stringify(c))
    run('DELETE FROM citations WHERE chapter=?', c.id)
    let pos = 0
    walk(c.content, (n) => {
      pos++
      if (['cite', 'result'].includes(n.type)) {
        const a = n.attrs.data
        check(n.type === 'cite' ? a.paperId : a.experimentId, '缺少引用来源')
        run(
          'INSERT INTO citations VALUES(?,?,?,?,?,?,?)',
          c.id,
          pos,
          a.paperId || null,
          a.experimentId || null,
          a.markId || null,
          a.pdfId || null,
          stringify(a),
        )
      }
    })
    return c
  }
  function execute(op, data, uploads = []) {
    return transaction(() => {
      const p = project(),
        d = { ...data }
      if (op === 'project') {
        check(d.name?.trim(), '请填写课题名称')
        if (p) {
          changed('project', d)
          delete d._project
        }
        const pr = save('project', {
          recordName: '实验记录',
          ...d,
          id: p?.id || uid(),
          preferences: p?.preferences || {},
        })
        if (!p)
          ['研究对象', '方法', '核心结论', '适用阶段'].forEach((name, order) =>
            save('fields', {
              id: uid(),
              name,
              scope: 'paper',
              order,
              type: '文本',
              visible: true,
              filter: true,
              initial: order,
            }),
          )
        return pr
      }
      check(p && data._project === p.id, '课题已切换，请刷新页面')
      delete d._project
      if (op === 'preference') {
        check(
          /^(writing|search|chapter:[0-9a-f-]{36}|pos:[0-9a-f-]{36}|scroll:[0-9a-f-]{36})$/.test(
            d.key,
          ) && stringify(d.value).length < 220,
          '偏好设置无效',
        )
        save('project', { ...p, preferences: { ...p.preferences, [d.key]: d.value } }, {}, false)
        return { ok: true }
      }
      if (op === 'fields') {
        const previous = list('fields')
        check(
          previous.every((f) => d.fields.some((x) => x.id === f.id)),
          '字段已改变，请刷新',
        )
        for (const [order, f] of d.fields.entries()) {
          check(f.name?.trim() && ['paper', 'input', 'output'].includes(f.scope), '请完整填写字段信息')
          const old = previous.find((v) => v.id === f.id)
          if (old) {
            changed('fields', f)
            check(f.scope === old.scope, '不能修改所属模块')
            if (f.type !== old.type || f.options !== old.options || f.unit !== old.unit) {
              for (const t of f.scope === 'paper' ? ['papers'] : ['experiments', 'plans'])
                for (const row of list(t)) {
                  const v = row.values?.[f.id]
                  if (blank(v)) continue
                  const value = convert(f, v)
                  check(value !== null, '存在无法转换的值，请先修正或归档')
                  row.values[f.id] = value
                  row.units = { ...row.units, [f.id]: row.units?.[f.id] ?? old.unit ?? '' }
                  save(
                    t,
                    row,
                    t === 'experiments'
                      ? { no: row.no, day: row.date, plan: row.plan || null }
                      : t === 'plans'
                        ? { source: row.source || null }
                        : {},
                  )
                }
            }
          }
          save('fields', { ...f, order })
        }
        return true
      }
      if (op === 'paper') return paper(d, uploads)
      if (['trashPapers', 'restorePapers', 'purgePaper'].includes(op)) return changePapers(op, d)
      if (op === 'record') return record(d, uploads)
      if (op === 'plan') {
        check(d.title?.trim(), '请填写计划标题')
        if (d.id) {
          const old = changed('plans', d)
          check(!old.executed, '计划已执行')
        }
        return save('plans', { ...d, id: d.id || uid(), executed: false }, { source: d.source || null })
      }
      if (op === 'position') {
        const f = one('files', d.id)
        f.page = Math.max(1, Math.floor(+d.page || 1))
        return save('files', f, { paper: f.paper || null, experiment: f.experiment || null }, false)
      }
      if (op === 'mark') {
        if (d.id) check(changed('marks', d).file === d.file, '不能更换标注所属版本')
        check(one('files', d.file).paper && d.page >= 1 && Array.isArray(d.rects), '标注来源无效')
        return save('marks', { ...d, id: d.id || uid() }, { file: d.file })
      }
      if (op === 'document') {
        check(d.name?.trim(), '请输入任务名称')
        const { sections, chapters, ...rest } = d
        if (d.id) changed('documents', d)
        const doc = save('documents', { ...rest, id: d.id || uid() })
        if (!d.id)
          doc.order = sections.map(
            (title) =>
              chapter({
                title,
                document: doc.id,
                content: { type: 'doc', content: [{ type: 'paragraph' }] },
              }).id,
          )
        check(
          new Set(doc.order).size === doc.order.length &&
            doc.order.every((id) => one('chapters', id).document === doc.id),
          '章节顺序无效',
        )
        return save('documents', doc, {}, false)
      }
      if (op === 'addChapter') {
        const doc = changed('documents', d.doc),
          c = chapter({
            title: d.title,
            document: doc.id,
            content: { type: 'doc', content: [{ type: 'paragraph' }] },
          })
        doc.order.push(c.id)
        save('documents', doc)
        return c
      }
      if (op === 'chapter') {
        check(one('chapters', d.id).document === d.document, '章节不符')
        return chapter(d)
      }
      if (op === 'scheme') {
        if (d.id) changed('schemes', d)
        return save('schemes', { ...d, id: d.id || uid() })
      }
      if (op === 'image') {
        const f = upload(uploads[0])
        check(f.type.startsWith('image/'), '需要图片')
        return f
      }
      fail('未知操作')
    })
  }
  function state() {
    const allPapers = list('papers')
        .reverse()
        .sort((a, b) => b.updated.localeCompare(a.updated)),
      papers = allPapers.filter((p) => !p.deletedAt),
      trashedPapers = allPapers.filter((p) => p.deletedAt),
      experiments = list('experiments').sort((a, b) => b.no - a.no)
    const chapters = new Map(list('chapters').map((c) => [c.id, c]))
    const docs = list('documents').map((d) => ({
      ...d,
      chapters: d.order.map((id) => chapters.get(id)),
    }))
    return {
      project: project(),
      papers,
      trashedPapers,
      experiments,
      docs,
      fields: list('fields').sort((a, b) => a.order - b.order),
      plans: list('plans').reverse(),
      files: list('files'),
      marks: list('marks').filter((m) => !m.deleted),
      schemes: list('schemes')
        .filter((s) => !s.deleted)
        .reverse(),
      imports: list('imports').reverse(),
      stats: aggregate(papers, experiments, docs),
    }
  }
  return {
    db,
    dir,
    files,
    filename,
    rows,
    run,
    one,
    list,
    project,
    save,
    transaction,
    upload,
    paper,
    state,
    execute,
  }
}
