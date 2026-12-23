import { check, now } from './store.js'

const model = 'chrome-translator'
const digest = 'en-zh-v1'
const isHash = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
function checkPage(db, file, page) {
  const f = db.one('files', file)
  check(f.paper && f.type === 'application/pdf', '原文附件不可用')
  check(Number.isInteger(page) && page > 0 && page <= 100000, '页码无效')
}

export function registerTranslationCache(api, ctx, translator) {
  if (translator) api.addHook('onClose', async () => translator.close())
  api.get('/api/translation-engine', async () => ({ ready: !!translator?.ready() }))
  api.post('/api/translation-engine', { bodyLimit: 16 * 1024 }, async (req, reply) => {
    const { file, page, text } = req.body || {}
    const db = ctx.db
    checkPage(db, file, page)
    check(typeof text === 'string' && text.trim() && text.length <= 2200, '段落内容无效')
    check(translator?.ready(), '工作台未准备好 Chrome 语言包')
    const controller = new AbortController()
    const cancel = () => controller.abort()
    const timer = setTimeout(cancel, 25000)
    reply.raw.once('close', cancel)
    try {
      const { signal } = controller
      const stopped = new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      )
      const translation = await Promise.race([translator.translate(text, signal), stopped])
      if (ctx.db !== db) return reply.code(409).send({ error: '资料库已切换，请刷新' })
      return { translation }
    } catch {
      if (reply.raw.destroyed) return
      return reply
        .code(503)
        .send({ error: '工作台的 Chrome 语言包暂时无法响应，请重试或切换到当前浏览器。' })
    } finally {
      clearTimeout(timer)
      reply.raw.off('close', cancel)
    }
  })
  api.post('/api/translation-cache/read', { bodyLimit: 512 * 1024 }, async (req) => {
    const db = ctx.db
    const { file, page, hashes } = req.body || {}
    checkPage(db, file, page)
    check(
      Array.isArray(hashes) && hashes.length > 0 && hashes.length <= 4096 && hashes.every(isHash),
      '段落标识无效',
    )
    const entries = new Map()
    const rows = db.rows(
      'SELECT model,digest,sourceHash,translation FROM translations WHERE file=? AND page=? ORDER BY updated DESC',
      file,
      page,
    )
    for (const row of rows) {
      const entry = entries.get(row.sourceHash) || {}
      if (row.model === model && row.digest === digest) entry.translation = row.translation
      else entry.previous ??= row.translation
      entries.set(row.sourceHash, entry)
    }
    return hashes.map((key) => entries.get(key) || {})
  })
  api.post('/api/translation-cache/write', { bodyLimit: 64 * 1024 }, async (req) => {
    const db = ctx.db
    const { file, page, sourceHash, translation } = req.body || {}
    checkPage(db, file, page)
    check(isHash(sourceHash), '段落标识无效')
    check(
      typeof translation === 'string' && translation.trim() && translation.length <= 12000,
      '译文无效',
    )
    db.run(
      'INSERT OR REPLACE INTO translations(file,page,model,digest,sourceHash,translation,updated) VALUES(?,?,?,?,?,?,?)',
      file,
      page,
      model,
      digest,
      sourceHash,
      translation.trim(),
      now(),
    )
    return { saved: true }
  })
}
