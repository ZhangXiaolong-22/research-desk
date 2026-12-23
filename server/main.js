import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import serve from '@fastify/static'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { openStore, check, guid, fail } from './store.js'
import { registerTools } from './tools.js'
import { exportDocument } from './export.js'
import { registerTranslationCache } from './translate.js'
import { browserTranslator } from './browserTranslator.js'
const root = fileURLToPath(new URL('../', import.meta.url))
export async function createApp(home, dev = false, translator = null) {
  fs.mkdirSync(home, { recursive: true })
  const current = path.join(home, 'CURRENT')
  let id = fs.existsSync(current) ? guid(fs.readFileSync(current, 'utf8').trim()) : randomUUID()
  let db = openStore(path.join(home, id))
  fs.writeFileSync(current, id)
  const ctx = {
    home,
    get db() {
      return db
    },
    get id() {
      return id
    },
    activate(other, key) {
      const temp = current + '.new'
      fs.writeFileSync(temp, guid(key))
      fs.renameSync(temp, current)
      const old = db
      db = other
      id = key
      old.db.close()
    },
  }
  const api = Fastify({ bodyLimit: 16 * 1024 * 1024 })
  api.addHook('onClose', async () => db.db.close())
  api.addHook('onRequest', async (req, reply) => {
    const h = req.headers
    check(/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h.host || ''), '仅允许本机访问')
    check(!h.origin || h.origin === 'http://' + h.host, '拒绝跨站请求')
    if (req.url.startsWith('/api/')) {
      reply
        .header('Cache-Control', 'no-store')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cross-Origin-Resource-Policy', 'same-origin')
      if (req.method === 'POST') {
        check(h['x-desk'] === 'local', '请求无效')
        if (h['x-library'] !== id) fail('当前资料库已切换，请刷新', 409)
      }
    }
    reply.header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
    if (!dev)
      reply.header(
        'Content-Security-Policy',
        "default-src 'self'; font-src 'self' data: blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'",
      )
  })
  api.setErrorHandler((e, req, reply) => {
    const code = e.statusCode || 500
    if (code >= 500) console.error(e.code || e.name)
    reply.status(code).send({
      error:
        code >= 500
          ? '操作未完成，请检查文件完整性、磁盘空间或刷新后重试'
          : code === 413
            ? '文件过大，请缩减后重试'
            : e.message,
    })
  })
  await api.register(multipart, {
    limits: { files: 30, fileSize: 512 * 1024 * 1024, fieldSize: 16 * 1024 * 1024, parts: 32 },
  })
  api.addHook('preHandler', async (req) => {
    if (!req.isMultipart()) return
    req.filesData = []
    let size = 0
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const buf = await part.toBuffer()
        size += buf.length
        check(size <= 512 * 1024 * 1024, '上传总量超过 512 MB')
        req.filesData.push({ name: part.filename, buf })
      } else if (part.fieldname === 'json') req.body = JSON.parse(part.value)
    }
    check(req.headers['x-library'] === id, '资料库已变更')
  })
  api.get('/api/state', async () => ({ ...db.state(), library: id, dir: db.dir }))
  api.get('/api/pdf/:dir/:file', async (req, reply) => {
    const { dir, file } = req.params
    check(
      ['cmaps', 'standard_fonts', 'wasm'].includes(dir) &&
        /^[\w.-]+\.(bcmap|pfb|ttf|wasm|js)$/.test(file),
      '无效资源',
    )
    return reply
      .type(file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream')
      .send(fs.createReadStream(path.join(root, 'node_modules/pdfjs-dist', dir, file)))
  })
  api.post('/api/action/:op', async (req) => db.execute(req.params.op, req.body, req.filesData))
  api.get('/api/file/:id', async (req, reply) => {
    const f = db.one('files', req.params.id),
      file = db.filename(f.id)
    if (!fs.existsSync(file)) fail('附件缺失，请从备份恢复', 404)
    const inline = !req.query.download && /^(image\/(png|jpeg)|application\/pdf)$/.test(f.type)
    reply
      .type(f.type)
      .header(
        'Content-Disposition',
        (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(f.name),
      )
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
    let start = 0,
      end = f.size - 1
    if (range) {
      start = +range[1]
      end = Math.min(end, range[2] ? +range[2] : end)
      if (start > end) fail('无效范围', 416)
      reply.code(206).header('Content-Range', 'bytes ' + start + '-' + end + '/' + f.size)
    }
    return reply
      .header('Accept-Ranges', 'bytes')
      .header('Content-Length', end - start + 1)
      .send(fs.createReadStream(file, { start, end }))
  })
  api.get('/api/export/:id/:format', async (req, reply) => exportDocument(db, req.params, reply))
  registerTools(api, ctx)
  registerTranslationCache(api, ctx, translator)
  if (!dev) {
    await api.register(serve, { root: path.join(root, 'dist') })
    api.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/')
        ? reply.code(404).send({ error: '接口不存在' })
        : reply.sendFile('index.html'),
    )
  }
  return api
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dev = process.argv.includes('--dev'),
    port = Number(process.env.PORT || (dev ? 4318 : 4317))
  const home = path.resolve(process.env.DESK_HOME || path.join(os.homedir(), 'ResearchDesk'))
  const api = await createApp(home, dev, browserTranslator())
  const url = await api.listen({ port, host: '127.0.0.1' })
  console.log('研迹 · 数据目录', path.join(home, fs.readFileSync(path.join(home, 'CURRENT'), 'utf8')))
  if (dev) {
    const vite = await import('vite')
    const server = await vite.createServer({
      server: {
        port: port + 1,
        host: '127.0.0.1',
        strictPort: true,
        proxy: { '/api': { target: url, changeOrigin: false } },
      },
    })
    await server.listen()
    server.printUrls()
  } else console.log('研迹 · 课题工作台', url)
}
