import { useState, useRef, useEffect } from 'react'
import { BookOpen, FileUp, X, ScanText, Undo2 } from 'lucide-react'
import { loadPdf, pdfError } from './pdf'
import { Row, useDesk } from './ui'
import { bibliographyFields, conclusionLines, readPage } from '../shared/bibliography'

type Candidate = { k: string; label: string; value: string; page: string | number; src: string }
type Fill = { value: string; before?: string }

export default function UploadPDF({ d, set, file, upload, manual, setRecognizing }) {
  const { s, open } = useDesk()
  const [message, info] = useState(''),
    [progress, report] = useState('')
  const [items, preview] = useState<Candidate[]>([]),
    [selected, choose] = useState<number[]>([])
  const [fills, remember] = useState<Record<string, Fill>>({})
  const [reading, scan] = useState(false)
  const run = useRef(0),
    task = useRef<any>(null),
    latest = useRef<Row>(d)
  const automatic = useRef<Record<string, Fill>>({})
  latest.current = d
  const conclusion = s.fields.find(
    (f) => f.initial === 2 && f.scope === 'paper' && !f.archived && f.type === '文本',
  )
  function stop() {
    run.current++
    const previous = task.current
    task.current = null
    previous?.destroy().catch(() => {})
  }
  useEffect(
    () => () => {
      stop()
    },
    [],
  )
  function update(next: Row) {
    latest.current = next
    set(next)
  }
  function undo() {
    const next = { ...latest.current }
    let changed = false
    for (const [k, { before, value }] of Object.entries(automatic.current)) {
      if (!manual.current.has(k) && next[k] === value) {
        next[k] = before
        changed = true
      }
    }
    automatic.current = {}
    remember({})
    if (changed) update(next)
  }
  function cancel() {
    stop()
    undo()
    setRecognizing(false)
    scan(false)
    upload(undefined)
    choose([])
    preview([])
    info('')
    report('')
  }
  function fillEmpty(list: Candidate[]) {
    // Use the latest edits, including typing that occurred while PDF.js was reading the file.
    const next = { ...latest.current }
    const changes: Record<string, Fill> = {}
    for (const item of list) {
      const { k, value } = item
      if (k === 'core' || manual.current.has(k) || String(next[k] ?? '').trim()) continue
      changes[k] = { before: next[k], value }
      next[k] = value
    }
    automatic.current = changes
    remember(changes)
    const count = Object.keys(changes).length
    if (count) update(next)
    return count
  }
  async function parse(f?: File) {
    if (f && (!/\.pdf$/i.test(f.name) || f.size > 104857600 || !f.size)) {
      info('请选择 100 MB 以内的有效 PDF')
      return
    }
    cancel()
    const id = run.current
    const active = () => run.current === id
    if (f) upload(f)
    setRecognizing(true)
    scan(true)
    info('正在本机识别基础题录…')
    let done = false
    try {
      const source = f ? { data: await f.arrayBuffer() } : { url: '/api/file/' + d.pdfId }
      if (!active()) return
      const loader = loadPdf(source)
      task.current = loader
      const pdf = await loader.promise
      const total = pdf.numPages
      const metadata = await pdf.getMetadata().catch(() => null)
      const read = async (i: number) => {
        if (!active()) throw Error('cancelled')
        const page = await pdf.getPage(i)
        try {
          const tokens = await page.getTextContent()
          return readPage(tokens.items, page.view[3] - page.view[1])
        } finally {
          page.cleanup()
        }
      }
      const front = await read(1)
      const second = total >= 2 ? await read(2).catch(() => null) : null
      const last = total > 2 ? await read(total).catch(() => null) : second
      if (!active()) return
      const list: Candidate[] = bibliographyFields({
        info: metadata?.info,
        xmp: Object.fromEntries(metadata?.metadata ?? []),
        front,
        second,
        last,
        total,
      })
      const count = fillEmpty(list)
      const hasText = !!(front.text || second?.text || last?.text)
      preview(list)
      info(
        (count
          ? '已自动填写 ' + count + ' 项，保存前可修改。'
          : list.length
            ? '已保留已有题录，可展开核对差异。'
            : '未识别到可靠题录，请手动填写。') + (!hasText ? ' 未发现可选文本，可能是扫描件。' : ''),
      )
      done = true
      setRecognizing(false)

      // Conclusions are research analysis, never silently write them into custom fields.
      if (conclusion) {
        const core: Candidate[] = []
        function add(value: string, page: number) {
          if (value && !core.some((c) => c.value === value))
            core.push({ k: 'core', label: conclusion.name, value, page, src: value })
        }
        const abstract = list.find((v) => v.k === 'abstract')
        if (abstract && typeof abstract.page === 'number') {
          add(abstract.value.match(/[^。.!?！？\n]{10,}[。.!?！？]/g)?.at(-1) || '', abstract.page)
        }
        for (let i = 1; i <= total; i++) {
          if (!active()) return
          report('查找结论摘录 ' + i + ' / ' + total + ' 页')
          const page = i === 1 ? front : i === 2 ? second : i === total ? last : await read(i)
          if (page) add(conclusionLines(page.text), i)
        }
        if (active()) preview([...list, ...core])
      }
    } catch (e) {
      if (active()) {
        if (!done) info(pdfError(e))
        else info('已保留识别结果，部分页面的结论摘录未能读取。')
      }
    } finally {
      if (active()) {
        setRecognizing(false)
        scan(false)
        report('')
        stop()
      }
    }
  }
  function apply() {
    const next = { ...latest.current },
      core: string[] = []
    const remaining = { ...automatic.current }
    for (const i of selected) {
      const { k, value } = items[i]
      if (k === 'core') core.push(value)
      else {
        next[k] = value
        manual.current.add(k)
        delete remaining[k]
      }
    }
    if (core.length && conclusion) next.values = { ...next.values, [conclusion.id]: core.join('\n') }
    automatic.current = remaining
    remember(remaining)
    update(next)
    choose([])
    info('已采用所选内容，保存后生效。')
  }
  const canUndo = Object.keys(fills).some((k) => !manual.current.has(k) && d[k] === fills[k].value)
  const sources = items.filter(
    (a) =>
      ['topic', 'tags'].includes(a.k) &&
      fills[a.k] &&
      !manual.current.has(a.k) &&
      typeof a.page === 'string',
  )
  return (
    <>
      <div
        className="drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const first = e.dataTransfer.files[0]
          if (first) parse(first)
        }}
      >
        <label>
          <FileUp />
          {file
            ? file.name
            : d.pdfId
              ? '拖入或选择新版 PDF，自动补全题录并保留历史标注'
              : '拖入或选择 PDF，自动识别基础题录'}
          <input
            hidden
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) parse(f)
              e.target.value = ''
            }}
          />
        </label>
        {file && (
          <button type="button" className="icon" title="取消上传" onClick={cancel}>
            <X />
          </button>
        )}
      </div>
      {d.pdfId && (
        <div className="row mt pdfActions">
          {!file && (
            <button type="button" className="link" onClick={() => (reading ? cancel() : parse())}>
              <ScanText />
              {reading ? '取消识别' : '识别已关联 PDF 并补全空项'}
            </button>
          )}
          <button type="button" className="link" onClick={() => open('/papers/' + d.id + '/read')}>
            <BookOpen /> 阅读已关联原文
          </button>
        </div>
      )}
      {(message || progress) && (
        <div className="recognition">
          <div className="row" role="status">
            <span>{message}</span>
            {canUndo && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  undo()
                  info('已撤销自动填写，保留手动修改。')
                }}
              >
                <Undo2 />
                撤销自动填写
              </button>
            )}
          </div>
          {sources.length > 0 && (
            <small>
              {sources
                .map((a) => (a.k === 'topic' ? '主主题取首个关键词' : '标签取自关键词'))
                .join('，')}
              。
            </small>
          )}
          {progress && <small>{progress} · 可直接保存题录</small>}
          {items.length > 0 && (
            <details className="recognitionDetails">
              <summary>核对识别来源与候选摘录</summary>
              <div className="extract">
                <table>
                  <thead>
                    <tr>
                      <th>选用</th>
                      <th>原文出处与摘录</th>
                      <th>识别结果</th>
                      <th>表单内容</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(({ k, label, src, page, value }, i) => {
                      const current = k === 'core' ? d.values?.[conclusion?.id] : d[k]
                      const same = current === value
                      return (
                        <tr key={i}>
                          <td>
                            {same ? (
                              <span className="blue">{label} · 已填</span>
                            ) : (
                              <label>
                                <input
                                  type="checkbox"
                                  checked={selected.includes(i)}
                                  onChange={(e) =>
                                    choose(
                                      e.target.checked
                                        ? [...selected, i]
                                        : selected.filter((j) => j !== i),
                                    )
                                  }
                                />
                                {label}
                              </label>
                            )}
                          </td>
                          <td>
                            {typeof page === 'number' ? '第 ' + page + ' 页' : page} · {src}
                          </td>
                          <td>{value}</td>
                          <td>{current || '未记录'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <button
                className="soft"
                type="button"
                disabled={!selected.length}
                title="勾选要替换或补充的字段"
                onClick={apply}
              >
                采用所选
              </button>
            </details>
          )}
        </div>
      )}
    </>
  )
}
