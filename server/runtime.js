import AdmZip from 'adm-zip'
import fs from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { randomUUID as uid, createHash } from 'node:crypto'
export { DatabaseSync } from 'node:sqlite'
export { Buffer } from 'node:buffer'
export { default as os } from 'node:os'
export { fs, path, uid }
export const hash = (data) => createHash('sha256').update(data).digest('hex')
export const readMigration = (n) => fs.readFileSync(new URL('./00' + n + '.sql', import.meta.url), 'utf8')
export const createZip = () => new AdmZip()
export function readZip(buf, limit, check, fail) {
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
