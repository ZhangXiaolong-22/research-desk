const pair = { sourceLanguage: 'en', targetLanguage: 'zh' }

type DownloadMonitor = {
  addEventListener(event: 'downloadprogress', fn: (e: { loaded: number; total?: number }) => void): void
}
export type ChromeTranslator = {
  translate(text: string, options: { signal: AbortSignal }): Promise<string>
  destroy(): void
}
type TranslatorAPI = {
  availability(
    options: typeof pair,
  ): Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>
  create(
    options: typeof pair & { signal: AbortSignal; monitor: (m: DownloadMonitor) => void },
  ): Promise<ChromeTranslator>
}

export function supported() {
  const api = (window as Window & { Translator?: TranslatorAPI }).Translator
  return typeof api?.availability === 'function' && typeof api.create === 'function' ? api : null
}

const unsupported = '当前浏览器不支持内置翻译。请用新版桌面 Chrome 或 Edge 打开工作台。'
const unavailable = '当前浏览器的英译中功能暂不可用，请检查存储空间和网络后重试。'

// Some implementations neither reject nor report progress when a component
// download stalls. Bound the wait independently of browser AbortSignal support.
async function bounded<T>(
  parent: AbortSignal,
  ms: number,
  action: (signal: AbortSignal, reset: (ms: number) => void) => Promise<T>,
): Promise<T> {
  parent.throwIfAborted()
  const controller = new AbortController()
  const cancel = () => controller.abort(parent.reason)
  parent.addEventListener('abort', cancel, { once: true })
  const start = Date.now()
  let timer: number
  const reset = (delay: number) => {
    clearTimeout(timer)
    timer = window.setTimeout(
      () => controller.abort(new DOMException('超时', 'TimeoutError')),
      Math.min(delay, Math.max(1, 200000 - (Date.now() - start))),
    )
  }
  reset(ms)
  const signal = controller.signal
  const abort = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
  )
  try {
    return await Promise.race([action(signal, reset), abort])
  } finally {
    clearTimeout(timer!)
    parent.removeEventListener('abort', cancel)
  }
}
export async function openTranslator(signal: AbortSignal, report: (percent: number | null) => void) {
  const api = supported()
  if (!api) throw Error(unsupported)
  let stage = '检测浏览器翻译功能'
  try {
    const state = await bounded(signal, 8000, () => api.availability(pair))
    signal.throwIfAborted()
    if (state === 'unavailable') throw new DOMException('unavailable', 'NotSupportedError')
    const download = state !== 'available'
    if (download) report(null)
    stage = download ? '等待语言包下载' : '启动翻译器'
    return await bounded(signal, download ? 110000 : 18000, async (init, reset) => {
      let previous = 0,
        finished = false
      try {
        const session = await api.create({
          ...pair,
          signal: init,
          monitor(m) {
            m.addEventListener('downloadprogress', (event) => {
              if (finished || init.aborted || signal.aborted) return
              const ratio = Math.min(1, event.loaded / (event.total || 1))
              if (!(ratio > previous)) return
              previous = ratio
              stage = ratio === 1 ? '启用语言包' : '下载语言包'
              reset(ratio === 1 ? 18000 : 45000)
              report(Math.floor(ratio * 100))
            })
          },
        })
        if (init.aborted || signal.aborted) {
          session.destroy()
          init.throwIfAborted()
          signal.throwIfAborted()
        }
        return session
      } finally {
        finished = true
      }
    })
  } catch (error: any) {
    signal.throwIfAborted()
    if (error.name === 'TimeoutError')
      throw Error(stage + '超时，已停止等待。请重试或使用工作台已下载的语言包。')
    if (error.name === 'NotAllowedError')
      throw Error('浏览器需要你点击「重试」以启用英译中，请允许下载语言包。')
    if (error.name === 'NotSupportedError') throw Error(unavailable)
    throw Error('浏览器无法加载英译中语言包。请检查网络、磁盘空间和浏览器更新后重试。')
  }
}

export async function translateBlock(
  session: ChromeTranslator,
  text: string,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted()
  try {
    const value = (
      await bounded(signal, 25000, (inner) => session.translate(text, { signal: inner }))
    ).trim()
    signal.throwIfAborted()
    // Names, units, and mathematical expressions may legitimately stay in English.
    if (!value) throw Error('Empty translation')
    return value
  } catch (error: any) {
    signal.throwIfAborted()
    if (error.name === 'QuotaExceededError' && text.length > 64) {
      const middle = Math.floor(text.length / 2)
      const word = text.lastIndexOf(' ', middle)
      const cut = word > middle / 2 ? word : middle
      const a = await translateBlock(session, text.slice(0, cut), signal)
      const b = await translateBlock(session, text.slice(cut).trimStart(), signal)
      return a + ' ' + b
    }
    if (error.name === 'TimeoutError') throw Error('本段翻译超时，已停止等待。请重试或缩短选区。')
    throw Error('浏览器未能翻译这段文字，请重试或选取较短的英文片段。')
  }
}

// Share the local cache between Chrome sessions.
export async function sourceHash(text: string) {
  const bytes = new TextEncoder().encode('en-zh-v1\n' + text)
  const sha = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(sha), (b) => b.toString(16).padStart(2, '0')).join('')
}
