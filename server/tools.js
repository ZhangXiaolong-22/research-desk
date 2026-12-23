import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { pack, restoreCopy } from './archive.js'
import { readZotero, importZotero } from './zotero.js'
import { check } from './store.js'
export function registerTools(api, ctx) {
  const pending = new Map()
  function discard(token) {
    const item = pending.get(token)
    if (item?.dir) {
      item.other.db.close()
      fs.rmSync(item.dir, { recursive: true, force: true })
    }
    pending.delete(token)
  }
  function keep(item) {
    check(pending.size < 5, '待确认的导入较多，请取消之前的导入或稍后再试')
    const token = randomUUID()
    pending.set(token, { ...item, library: ctx.id })
    setTimeout(() => discard(token), 15 * 60 * 1000).unref()
    return token
  }
  api.addHook('onClose', async () => {
    for (const token of pending.keys()) discard(token)
  })
  api.get('/api/backup', async (req, reply) =>
    reply
      .type('application/zip')
      .header('Content-Disposition', 'attachment; filename="ResearchDesk-' + Date.now() + '.zip"')
      .send(pack(ctx.db)),
  )
  api.post('/api/restore', async (req) => {
    check(pending.size < 5 && req.filesData?.length === 1, '请选取单个备份包并关闭其他预览')
    const result = restoreCopy(ctx.home, req.filesData[0].buf)
    return { token: keep(result), manifest: result.m, conflict: !!ctx.db.project() }
  })
  api.post('/api/zotero', async (req) => {
    const batch = readZotero(ctx.db, req.filesData || [], req.body)
    return { token: keep(batch), list: batch.list, version: batch.version }
  })
  api.post('/api/cancel', async (req) => {
    discard(req.body.token)
    return { ok: true }
  })
  api.post('/api/commit', async (req) => {
    const { token, replace, confirmed } = req.body,
      item = pending.get(token)
    check(item && item.library === ctx.id, '预览已失效，请重新上传')
    if (item.list) {
      const report = importZotero(ctx.db, item, req.body)
      pending.delete(token)
      return { report }
    }
    let backup = ''
    if (replace && ctx.db.project()) {
      check(confirmed, '请明确确认替换')
      backup = path.join(ctx.home, 'before-restore-' + Date.now() + '.zip')
      fs.writeFileSync(backup, pack(ctx.db), { flag: 'wx' })
    }
    const old = ctx.db.dir
    ctx.activate(item.other, item.key)
    pending.delete(token)
    if (replace && backup) {
      const archived = path.join(ctx.home, 'replaced-' + path.basename(old))
      try {
        fs.renameSync(old, archived)
      } catch {
        /* 保留原目录供恢复 */
      }
    }
    return { ok: true, backup }
  })
}
