import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

// Use a separate, extension-free Chrome profile. Never open the user's own
// browser data or any external page. Only Chrome's component updater needs
// network access when installing the language pack.
const dir = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), '.cache'),
  'ResearchDesk',
  'TranslationChrome',
)
const marker = path.join(dir, 'desk-translation.txt')
const readyFile = path.join(dir, 'en-zh.ready')
const url = 'http://127.0.0.1:4317/translation-session'

async function withDeadline(work, ms) {
  let timer
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Chrome 内置翻译等待超时')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function launch(prepare) {
  if (!fs.existsSync(marker)) throw Error('尚未准备独立的英译中语言包')
  const { chromium } = await import('playwright-core')
  const context = await chromium.launchPersistentContext(dir, {
    channel: 'chrome',
    headless: true,
    timeout: 15000,
    serviceWorkers: 'block',
    ignoreDefaultArgs: prepare
      ? ['--disable-component-update', '--disable-background-networking', '--disable-default-apps']
      : [],
  })
  try {
    const page = context.pages()[0]
    await context.route('**/*', (route) =>
      route.request().url() === url
        ? route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><meta charset="utf-8"><button>Start</button>',
          })
        : route.abort(),
    )
    await page.goto(url, { timeout: 6000 })
    if (prepare)
      page.on('console', (msg) => {
        if (msg.text().startsWith('语言包')) console.log(msg.text())
      })
    await page.evaluate(
      (timeout) => {
        document.querySelector('button').onclick = () => {
          window.jobs = new Map()
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), timeout)
          window.language = Translator.create({
            sourceLanguage: 'en',
            targetLanguage: 'zh',
            signal: controller.signal,
            monitor(m) {
              let last = -1
              m.addEventListener('downloadprogress', (e) => {
                const n = Math.floor(e.loaded * 10)
                if (n !== last) {
                  last = n
                  console.log('语言包 ' + n * 10 + '%')
                }
              })
            },
          }).finally(() => clearTimeout(timer))
        }
      },
      prepare ? 210000 : 12000,
    )
    await page.click('button', { timeout: 5000 })
    await withDeadline(
      page.evaluate(async () => {
        const translator = await window.language
        if (!translator) throw Error('未能启用 Chrome 内置翻译')
      }),
      prepare ? 215000 : 14000,
    )
    return { context, page }
  } catch (error) {
    await context.close().catch(() => {})
    throw error
  }
}

export function browserTranslator(prepare = false) {
  let active, idle
  async function close() {
    clearTimeout(idle)
    const old = active
    active = null
    if (old) await old.then(({ context }) => context.close()).catch(() => {})
  }
  async function translate(text, signal) {
    clearTimeout(idle)
    const pending = (active ??= launch(prepare))
    let page
    const id = randomUUID()
    const cancel = () => page?.evaluate((key) => window.jobs?.get(key)?.abort(), id).catch(() => {})
    try {
      const started = await pending
      signal.throwIfAborted()
      page = started.page
      signal.addEventListener('abort', cancel, { once: true })
      // Arguments are structured data, never script or markup.
      return await withDeadline(
        page.evaluate(
          async ({ id, text }) => {
            const session = await window.language
            const controller = new AbortController()
            window.jobs.set(id, controller)
            try {
              const out = await session.translate(text, {
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
              })
              if (!out.trim()) throw Error('译文为空')
              return out.trim()
            } finally {
              window.jobs.delete(id)
            }
          },
          { id, text },
        ),
        18000,
      )
    } catch (error) {
      if (!signal.aborted && active === pending) await close()
      throw error
    } finally {
      signal.removeEventListener('abort', cancel)
      if (active === pending) {
        clearTimeout(idle)
        idle = setTimeout(close, 120000)
        idle.unref()
      }
    }
  }
  return { translate, close, ready: () => fs.existsSync(readyFile) && fs.existsSync(marker) }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes('--prepare')) {
  if (fs.existsSync(dir) && !fs.existsSync(marker)) throw Error('翻译专用目录已被占用，请检查 ' + dir)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(marker, 'English to Chinese Chrome translation')
  const worker = browserTranslator(true)
  try {
    console.log('正在准备工作台的 Chrome 英译中语言包…')
    const result = await worker.translate(
      'The sample size increased by 12%.',
      AbortSignal.timeout(240000),
    )
    if (!/\p{Script=Han}/u.test(result)) throw Error('英译中验证未通过')
    fs.writeFileSync(readyFile, '1')
    console.log('Chrome 英译中就绪', result)
  } finally {
    await worker.close()
  }
}
