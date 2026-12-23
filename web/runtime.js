import initSqlJs from 'sql.js/dist/sql-wasm-browser.js'
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url'
import { Buffer } from 'buffer'
import { sha256 } from '@noble/hashes/sha2.js'
import { zipSync, unzipSync } from 'fflate'
import first from '../server/001.sql?raw'
import second from '../server/002.sql?raw'

export { Buffer }
export const uid = () => crypto.randomUUID()
export const hash = (data) => Buffer.from(sha256(data)).toString('hex')
export const readMigration = (n) => [first, second][n - 1]
let SQL
export async function init() {
  SQL ||= await initSqlJs({ locateFile: () => wasm })
}

// Each operation mounts immutable IndexedDB blobs in the worker. No path is a disk path.
export const mount = new Map()
export const path = {
  join: (...parts) => parts.join('/'),
  basename: (name) => name.split(/[\\/]/).pop(),
  extname: (name) => name.match(/\.[^./\\]+$/)?.[0] || '',
}
export const os = { tmpdir: () => 'scratch' }
export const fs = {
  mkdirSync() {},
  mkdtempSync: (base) => base + uid(),
  readdirSync: (dir) => [...mount.keys()].filter((k) => k.startsWith(dir + '/')).map(path.basename),
  existsSync: (name) => mount.has(name),
  readFileSync(name) {
    const data = mount.get(name)
    if (!data) throw Error('缺少附件，请从备份恢复')
    return Buffer.from(data instanceof Blob ? new FileReaderSync().readAsArrayBuffer(data) : data)
  },
  writeFileSync(name, data, opts) {
    if (opts?.flag === 'wx' && mount.has(name)) throw Error('文件已存在')
    mount.set(name, data)
  },
  renameSync(from, to) {
    if (!mount.has(from)) throw Error('文件已丢失')
    mount.set(to, mount.get(from))
    mount.delete(from)
  },
  unlinkSync: (name) => mount.delete(name),
  rmSync(name, opts) {
    mount.delete(name)
    if (opts?.recursive) for (const key of mount.keys()) if (key.startsWith(name + '/')) mount.delete(key)
  },
}

export class DatabaseSync {
  constructor(file) {
    this.connection = new SQL.Database(mount.get(file))
  }
  exec(sql) {
    return this.connection.exec(sql)
  }
  prepare(sql) {
    const conn = this.connection
    const query = (params, single) => {
      const stmt = conn.prepare(sql)
      try {
        stmt.bind(params)
        if (single) return stmt.step() ? stmt.getAsObject() : undefined
        const rows = []
        while (stmt.step()) rows.push(stmt.getAsObject())
        return rows
      } finally {
        stmt.free()
      }
    }
    return {
      all: (...p) => query(p, false),
      get: (...p) => query(p, true),
      run: (...p) => {
        conn.run(sql, p)
      },
    }
  }
  snapshot() {
    return this.connection.export()
  }
  close() {
    this.connection.close()
  }
}

export function createZip() {
  const files = Object.create(null)
  return {
    addFile(name, data) {
      files[name] = data
    },
    toBuffer: () => Buffer.from(zipSync(files, { level: 1 })),
  }
}

export function readZip(buf, limit, check, fail) {
  const names = new Set()
  let size = 0
  try {
    const data = unzipSync(buf, {
      filter(e) {
        const name = e.name
        check(
          name &&
            !/^([/\\]|[A-Za-z]:)/.test(name) &&
            !name.includes('\\') &&
            !name.includes('\0') &&
            !name.split('/').some((part) => ['..', '__proto__'].includes(part)) &&
            !names.has(name),
          '压缩包路径不安全或有重复文件',
        )
        names.add(name)
        size += e.originalSize
        check(
          names.size <= 30000 &&
            size <= limit &&
            [0, 8].includes(e.compression) &&
            (e.compression !== 0 || e.size === e.originalSize),
          '压缩包超限或格式不支持',
        )
        return !name.endsWith('/')
      },
    })
    return new Map(
      Object.entries(data).map(([name, bytes]) => [
        name,
        () => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      ]),
    )
  } catch (e) {
    fail(e.statusCode ? e.message : '无法解析压缩包')
  }
}
