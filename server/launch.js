import { execFile } from 'node:child_process'
import { createApp } from './main.js'
import { browserTranslator } from './browserTranslator.js'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'

const port = Number(process.env.PORT || 4317)
const url = 'http://127.0.0.1:' + port
const home = path.resolve(process.env.DESK_HOME || path.join(os.homedir(), 'ResearchDesk'))
let ready = false
try {
  const state = await (await fetch(url + '/api/state', { signal: AbortSignal.timeout(1400) })).json()
  ready = Boolean(state.library && state.stats && state.dir === path.join(home, state.library))
} catch {}
if (!ready) {
  const app = await createApp(home, false, browserTranslator())
  await app.listen({ host: '127.0.0.1', port })
  console.log('本机数据目录', path.join(home, fs.readFileSync(path.join(home, 'CURRENT'), 'utf8')))
  console.log('服务运行中，请保留此窗口。按 Ctrl+C 停止。')
}
console.log('研迹 · 课题工作台', url)
if (process.platform === 'win32') execFile('explorer.exe', [url], { windowsHide: true }, () => {})
