import { useState, useEffect, useRef } from 'react'
import {
  CheckCircle2,
  Copy,
  Languages,
  LocateFixed,
  Chrome,
  Square,
  X,
  ArrowRight,
  ChevronDown,
} from 'lucide-react'
import { api, useDesk } from './ui'
import { englishBlocks, translateSelection } from '../shared/translation'
import {
  openTranslator,
  translateBlock,
  sourceHash,
  supported,
  type ChromeTranslator,
} from './chromeTranslation'
import './translation.css'

type Block = {
  source: string
  rects: number[][]
  translation?: string
  cached?: boolean
  previous?: string
}
type Selection = { text: string; rects: number[][] }
type Props = {
  pdf: any
  file: string
  page: number
  selection: Selection | null
  chooseSelection: (s: Selection | null) => void
  getSelectionText: () => Selection | null
  close: () => void
  goPage: (n: number) => void
  highlight: (rects: number[][], scroll?: boolean) => void
}

async function extract(pdf, i: number): Promise<Block[]> {
  const pg = await pdf.getPage(i)
  const content = await pg.getTextContent()
  return englishBlocks(content.items, pg.getViewport({ scale: 1 }))
}

export default function TranslationPanel({
  pdf,
  file,
  page,
  selection,
  chooseSelection,
  getSelectionText,
  close,
  goPage,
  highlight,
}: Props) {
  const { tell } = useDesk()
  const session = useRef<ChromeTranslator | null>(null)
  const [ready, setReady] = useState<boolean | null>(null)
  const [native, setNative] = useState(false)
  const dedicated = ready && !native
  const edge = /Edg\//.test(navigator.userAgent)
  const [status, info] = useState('正在读取原文…'),
    [warning, warn] = useState(''),
    [failure, fail] = useState('')
  const [download, progress] = useState<number | null | undefined>()
  const [current, working] = useState(-1)
  const [segments, show] = useState<Block[]>([]),
    [running, busy] = useState(false),
    [paused, pause] = useState(false)
  const [attempt, tryAgain] = useState(0)
  const forceNext = useRef(false)
  const [looking, seek] = useState(false),
    [finished, end] = useState(false)
  const work = useRef<AbortController | null>(null),
    search = useRef<AbortController | null>(null),
    body = useRef<HTMLDivElement>(null)
  const [seconds, elapsed] = useState(0)
  const known = useRef(new Map<number, Block[]>())
  const processed = segments.filter((b) => b.translation).length
  const cacheHits = segments.filter((b) => b.cached).length

  useEffect(() => {
    const check = new AbortController()
    api('translation-engine', undefined, [], AbortSignal.any([check.signal, AbortSignal.timeout(4000)]))
      .then((result) => {
        if (!check.signal.aborted) setReady(result.ready === true)
      })
      .catch(() => {
        if (!check.signal.aborted) setReady(false)
      })
    return () => check.abort()
  }, [])
  useEffect(
    () => () => {
      session.current?.destroy()
      session.current = null
    },
    [],
  )
  useEffect(() => {
    if (!running) return
    const start = Date.now()
    elapsed(0)
    const timer = setInterval(() => elapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [running, page, attempt, selection])

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    const force = forceNext.current
    forceNext.current = false
    work.current = controller
    highlight([])
    show([])
    fail('')
    warn('')
    progress(undefined)
    working(-1)
    pause(false)
    end(false)
    seek(false)
    if (body.current) body.current.scrollTop = 0
    async function run() {
      if (!pdf || ready === null) return
      busy(true)
      info('正在提取第 ' + page + ' 页英文…')
      try {
        let list: Block[]
        if (selection) list = translateSelection(selection)
        else {
          list = known.current.get(page) || (await extract(pdf, page))
          if (signal.aborted) return
          known.current.set(page, list)
        }
        if (!list.length) {
          info('本页未检测到可提取的英文段落。')
          return
        }
        info('正在读取本地译文…')
        const hashes = await Promise.all(list.map((b) => sourceHash(b.source)))
        if (signal.aborted) return
        const cached = await api('translation-cache/read', { file, page, hashes }, [], signal)
        if (signal.aborted) return
        const results: Block[] = list.map((b, i) => ({
          ...b,
          ...cached[i],
          cached: !!cached[i].translation,
        }))
        show([...results])
        if (!force && results.every((b) => b.cached)) {
          info('')
          return
        }
        if (!dedicated && !session.current) {
          info('正在准备浏览器内置翻译…')
          const translator = await openTranslator(signal, progress)
          if (signal.aborted) {
            translator.destroy()
            return
          }
          session.current = translator
          progress(undefined)
        }
        for (let i = 0; i < results.length; i++) {
          if (signal.aborted) return
          if (results[i].cached && !force) continue
          working(i)
          info('翻译中 · ' + (i + 1) + ' / ' + results.length + ' 段')
          const text = results[i].source
          const translation: string = dedicated
            ? (
                await api(
                  'translation-engine',
                  { file, page, text },
                  [],
                  AbortSignal.any([signal, AbortSignal.timeout(30000)]),
                )
              ).translation
            : await translateBlock(session.current!, text, signal)
          if (signal.aborted) return
          results[i] = { ...results[i], translation, cached: false }
          show([...results])
          try {
            await api(
              'translation-cache/write',
              { file, page, sourceHash: hashes[i], translation },
              [],
              signal,
            )
          } catch (e: any) {
            if (signal.aborted) return
            if (e.status === 409) throw e
            warn('部分译文未能保存到本机，请检查工作台连接和存储空间。')
          }
        }
        if (!signal.aborted) info('')
      } catch (e: any) {
        if (!signal.aborted) {
          session.current?.destroy()
          session.current = null
          info('')
          fail(
            e.name === 'TimeoutError'
              ? '本机翻译超时，已停止等待。请重试或切换翻译方式。'
              : e.message === 'Failed to fetch'
                ? '本机工作台连接中断，请重试。'
                : e.message,
          )
        }
      } finally {
        if (!signal.aborted) {
          busy(false)
          working(-1)
          progress(undefined)
        }
      }
    }
    run()
    return () => {
      controller.abort()
      search.current?.abort()
      highlight([])
    }
  }, [page, file, pdf, selection, attempt, highlight, ready, dedicated])
  function stop() {
    work.current?.abort()
    progress(undefined)
    working(-1)
    busy(false)
    pause(true)
    info('翻译已停止')
  }
  function retry(force = false) {
    forceNext.current = force
    tryAgain((prev) => prev + 1)
  }
  function useSelection() {
    const current = getSelectionText()
    if (!current || !/[a-z]{2}/i.test(current.text)) return tell('请先在左侧 PDF 中选取英文')
    chooseSelection(current)
  }
  async function findNext() {
    const controller = new AbortController()
    search.current = controller
    seek(true)
    try {
      for (let n = page + 1; n <= pdf.numPages; n++) {
        if (controller.signal.aborted) return
        const blocks = known.current.get(n) || (await extract(pdf, n))
        if (controller.signal.aborted) return
        if (blocks.length) {
          known.current.set(n, blocks)
          goPage(n)
          return
        }
      }
      end(true)
    } catch {
      if (!controller.signal.aborted) tell('后续页面读取失败，请手动翻页。')
    } finally {
      if (!controller.signal.aborted) seek(false)
    }
  }
  async function copy() {
    const translated = segments
      .filter((b) => b.translation)
      .map((b) => b.translation)
      .join('\n\n')
    try {
      await navigator.clipboard.writeText(translated)
      tell('已复制中文译文')
    } catch {
      tell('剪贴板不可用，请选中译文手动复制')
    }
  }
  const complete = segments.length > 0 && processed === segments.length
  return (
    <aside className="panel translation" aria-label="中文译文">
      <div className="translationHead">
        <div className="row">
          <h2>
            <Languages />
            学术翻译
          </h2>
          <span className="languagePair">
            英文 <ArrowRight /> 简体中文
          </span>
          <button className="icon" title="关闭翻译" onClick={close}>
            <X />
          </button>
        </div>
        <div className="engineLine">
          <Chrome aria-hidden="true" /> {!dedicated && edge ? 'Edge' : 'Chrome'} 内置翻译
          {ready ? (
            <select
              aria-label="翻译方式"
              value={native ? 'native' : 'local'}
              onChange={(e) => {
                work.current?.abort()
                session.current?.destroy()
                session.current = null
                setNative(e.target.value === 'native')
              }}
            >
              <option value="local">工作台语言包 · 已就绪</option>
              <option value="native" disabled={!supported()}>
                当前浏览器
              </option>
            </select>
          ) : (
            <span>
              {ready === null ? '正在检测语言包' : supported() ? '在此设备上处理' : '当前浏览器不支持'}
            </span>
          )}
        </div>
        <div className="row translationControls">
          <button
            className={selection ? '' : 'soft'}
            aria-pressed={!selection}
            onClick={() => {
              if (selection) chooseSelection(null)
              else if (paused || failure) retry()
            }}
          >
            当前页
          </button>
          <button
            className={selection ? 'soft' : ''}
            aria-pressed={!!selection}
            onMouseDown={(e) => e.preventDefault()}
            onClick={useSelection}
          >
            翻译选区
          </button>
          {running ? (
            <button className="link muted" onClick={stop}>
              <Square />
              停止
            </button>
          ) : paused || failure ? (
            <button className="link" onClick={() => retry()}>
              {paused ? '继续翻译' : '重试'}
            </button>
          ) : complete ? (
            <button className="link" onClick={() => retry(true)}>
              重译
            </button>
          ) : null}
          {processed > 0 && (
            <button className="icon" title="复制译文" onClick={copy}>
              <Copy />
            </button>
          )}
        </div>
        {segments.length > 0 && (
          <div className="translationBar">
            <div style={{ width: (processed / segments.length) * 100 + '%' }} />
          </div>
        )}
      </div>
      <div className="translationBody" ref={body}>
        {warning && <div className="warning">{warning}</div>}
        <div className="translationStatus" role="status">
          <span>
            第 {page} 页{selection ? ' · 选区' : ''}
          </span>
          {complete && !running && !paused && !failure ? (
            <span className="done">
              <CheckCircle2 />
              {cacheHits === segments.length ? '已载入本地译文' : '翻译完成'}
            </span>
          ) : (
            <span>
              {status}
              {running && seconds > 0 ? ' · ' + seconds + ' 秒' : ''}
            </span>
          )}
        </div>
        {download !== undefined && (
          <div className="downloadPack" role="status">
            <span>
              {download === null
                ? '正在等待浏览器下载英译中语言包，尚未收到下载进度。'
                : download === 100
                  ? '语言包已下载，正在启用…'
                  : '正在下载英译中语言包 · ' + download + '%'}
            </span>
            {download !== null && (
              <progress aria-label="英译中语言包下载进度" max={100} value={download} />
            )}
            {ready && (
              <button className="link" onClick={() => setNative(false)}>
                使用工作台已下载的语言包
              </button>
            )}
          </div>
        )}
        {failure && (
          <div role="alert" className="warning">
            {failure}
            {ready && (native || supported()) && (
              <button className="link" onClick={() => setNative(!native)}>
                {native ? '使用工作台语言包' : '改用当前浏览器'}
              </button>
            )}
          </div>
        )}
        {pdf && !segments.length && !running && !paused && !failure && (
          <div className="translationEmpty">
            <p>可选中英文后翻译。纯图片扫描页需先进行文字识别。</p>
            {page < pdf.numPages &&
              (finished ? (
                <small>后续页面没有可提取的英文段落。</small>
              ) : looking ? (
                <button
                  onClick={() => {
                    search.current?.abort()
                    seek(false)
                  }}
                >
                  停止查找
                </button>
              ) : (
                <button className="soft" onClick={findNext}>
                  查找下一页英文 <ArrowRight />
                </button>
              ))}
          </div>
        )}
        {segments.map((block, i) => (
          <section
            key={i + '-' + block.source.slice(0, 24)}
            className="translationBlock"
            onMouseEnter={() => highlight(block.rects)}
            onMouseLeave={() => highlight([])}
          >
            <div className="segmentTitle">
              <button title="定位左侧原文" className="link" onClick={() => highlight(block.rects, true)}>
                <LocateFixed />
                段落 {String(i + 1).padStart(2, '0')}
              </button>
              {block.cached && <small>本地缓存</small>}
            </div>
            {block.translation ? (
              <p lang="zh-CN" className="translatedText">
                {block.translation}
              </p>
            ) : (
              <div className={'sourcePending ' + (running && current === i ? 'working' : '')}>
                <small>{running && current === i ? '正在翻译' : '待翻译'}</small>
                {block.source}
              </div>
            )}
            {block.previous && (
              <details className="previousTranslation">
                <summary>
                  <ChevronDown />
                  旧版译文
                </summary>
                <p lang="zh-CN">{block.previous}</p>
              </details>
            )}
            {block.translation && (
              <details>
                <summary>
                  <ChevronDown />
                  英文原段
                </summary>
                <p lang="en">{block.source}</p>
              </details>
            )}
          </section>
        ))}
      </div>
      <div className="translationFooter">机器译文仅供对照，请核对术语、公式和数值。</div>
    </aside>
  )
}
