import { fileUrl, web } from './ui'
import { useState, useEffect, useRef, useCallback } from 'react'
import { TextLayer } from 'pdfjs-dist'
import { useParams, useSearchParams } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Download,
  X,
  PenLine,
  Trash2,
  Languages,
} from 'lucide-react'
import { paperSources, useDesk } from './ui'
import { loadPdf, pdfError } from './pdf'
import TranslationPanel from './TranslationPanel'
const colors = { 黄色: '#ffdf42', 绿色: '#6be2a8', 蓝色: '#76baff' }
export default function Reader() {
  const { s, close } = useDesk(),
    { id } = useParams(),
    [params] = useSearchParams()
  const p = paperSources(s).find((a) => a.id === id),
    files = s.files.filter((f) => f.paper === id)
  const [version, select] = useState(params.get('file') || p?.pdfId)
  const f = files.find((x) => x.id === version)
  if (!p || !f) return <button onClick={() => close('/papers')}>未找到原文，返回文献库</button>
  return <Book key={version} {...{ p, files, f, select }} initial={Number(params.get('page')) || f.page} />
}
function Book({ p, files, f, select, initial }) {
  const { s, close, act, tell } = useDesk()
  const [pdf, load] = useState<any>(),
    [page, setPage] = useState(initial),
    [error, err] = useState(''),
    [scale, zoom] = useState(1),
    [rotation, rotate] = useState(0),
    [natural, resize] = useState([0, 0]),
    [active, choose] = useState(''),
    [notes, show] = useState(innerWidth > 800),
    [translating, translate] = useState(false),
    [selected, setSelected] = useState<{ text: string; rects: number[][] } | null>(null),
    [linked, link] = useState<number[][]>([]),
    [fit, autoFit] = useState(false)
  const paper = useRef<HTMLDivElement>(null),
    text = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    area = useRef<HTMLDivElement>(null),
    selection = useRef<any>(null),
    previousScale = useRef(1)
  function jump(n: number) {
    setSelected(null)
    link([])
    setPage(n)
  }
  const highlight = useCallback((rects: number[][], scroll = false) => {
    link(rects)
    if (scroll && rects.length)
      requestAnimationFrame(() => {
        paper.current
          ?.querySelector('.translationFocus')
          ?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
      })
  }, [])
  function toggleTranslation() {
    if (translating) {
      translate(false)
      setSelected(null)
      autoFit(false)
      zoom(previousScale.current)
      link([])
      return
    }
    const range = capture()
    setSelected(range && /[a-z]{2}/i.test(range.text) ? range : null)
    previousScale.current = scale
    autoFit(true)
    translate(true)
  }
  function toggleNotes() {
    if (translating) {
      toggleTranslation()
      show(true)
    } else show(!notes)
  }
  const marks = s.marks.filter((a) => a.file === f.id),
    url = fileUrl(f.id)
  useEffect(() => {
    let alive = true
    const task = loadPdf({ url })
    task.promise
      .then((v) => {
        if (alive) {
          jump(Math.min(v.numPages, Math.max(1, page)))
          load(v)
        }
      })
      .catch((e) => alive && err(pdfError(e)))
    return () => {
      alive = false
      task.destroy()
    }
  }, [])
  useEffect(() => {
    if (!pdf) return
    let disposed = false,
      paint,
      layer
    selection.current = null
    area.current!.scrollTop = 0
    if (f.page !== page) act('position', { id: f.id, page }, [], true)
    pdf
      .getPage(page)
      .then(async (pg) => {
        if (disposed) return
        const viewport = pg.getViewport({ scale }),
          host = text.current!,
          c = canvas.current!,
          ratio = Math.min(devicePixelRatio, 2)
        resize([viewport.width / scale, viewport.height / scale])
        host.replaceChildren()
        host.style.setProperty('--total-scale-factor', String(scale))
        c.width = viewport.width * ratio
        c.height = viewport.height * ratio
        paint = pg.render({ canvas: c, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
        layer = new TextLayer({ textContentSource: pg.streamTextContent(), container: host, viewport })
        await Promise.all([paint.promise, layer.render()])
      })
      .catch((e) => {
        if (!disposed) err(pdfError(e))
      })
    return () => {
      disposed = true
      paint?.cancel()
      layer?.cancel()
    }
  }, [pdf, page, scale])
  function capture() {
    const sel = getSelection()
    if (
      !sel?.rangeCount ||
      sel.isCollapsed ||
      !text.current?.contains(sel.anchorNode) ||
      !text.current?.contains(sel.focusNode)
    )
      return null
    const b = paper.current!.getBoundingClientRect()
    const rects = Array.from(sel.getRangeAt(0).getClientRects())
      .filter((r) => r.width > 1 && r.height > 1)
      .map((r) => {
        const x = (r.x - b.x) / b.width,
          y = (r.y - b.y) / b.height,
          w = r.width / b.width,
          h = r.height / b.height
        return [
          [x, y, w, h],
          [y, 1 - x - w, h, w],
          [1 - x - w, 1 - y - h, w, h],
          [1 - y - h, x, h, w],
        ][rotation]
      })
    selection.current = { text: sel.toString(), rects }
    return selection.current
  }
  async function mark(color, note = '') {
    capture()
    if (!selection.current?.rects.length && !note) return tell('请先在页面上选中文字')
    const a = await act('mark', {
      ...selection.current,
      rects: selection.current?.rects || [],
      file: f.id,
      page,
      color,
      note,
    })
    if (a) {
      selection.current = null
      getSelection()?.removeAllRanges()
      choose(a.id)
      if (!translating) show(true)
    }
  }
  useEffect(() => {
    if (!active) return
    const handle = setTimeout(
      () => document.getElementById('hl-' + active)?.scrollIntoView({ block: 'center', inline: 'nearest' }),
      180,
    )
    return () => clearTimeout(handle)
  }, [page, active, natural, scale])
  const percent = (v) => v * 100 + '%',
    size = natural.map((n) => n * scale),
    baseWidth = natural[rotation % 2],
    w = size[rotation % 2],
    h = size[1 - (rotation % 2)]
  useEffect(() => {
    const el = area.current
    if (!fit || !el || !baseWidth) return
    const observer = new ResizeObserver(() => {
      const inner = el.clientWidth - parseFloat(getComputedStyle(el).paddingLeft) * 2 - 4
      const next = Math.max(0.25, Math.min(4, inner / baseWidth))
      if (inner > 0) zoom((prev) => (Math.abs(next - prev) > 0.002 ? next : prev))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [fit, baseWidth])
  return (
    <div className="reader">
      <div className="row readTitle">
        <button className="icon" title="关闭阅读器" onClick={() => close('/papers')}>
          <X />
        </button>
        <strong>
          {p.title}
          {p.deletedAt ? '（回收站）' : ''}
        </strong>
        {files.length > 1 && (
          <select value={f.id} onChange={(e) => select(e.target.value)}>
            {files.map((v, i) => (
              <option key={v.id} value={v.id}>
                版本 {i + 1} · {v.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="row panel readerTools">
        <button title="上一页" className="icon" disabled={page <= 1} onClick={() => jump(page - 1)}>
          <ChevronLeft />
        </button>
        <input
          key={page}
          type="number"
          aria-label="页码"
          defaultValue={page}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          onBlur={(e) => {
            const v = Math.floor(+e.target.value)
            jump(v >= 1 && v <= pdf?.numPages ? v : page)
            if (v < 1 || v > pdf?.numPages) e.target.value = String(page)
          }}
        />
        / {pdf?.numPages || '…'}
        <button
          title="下一页"
          className="icon"
          disabled={!pdf || page >= pdf.numPages}
          onClick={() => jump(page + 1)}
        >
          <ChevronRight />
        </button>
        <button
          title="缩小"
          className="icon"
          onClick={() => {
            autoFit(false)
            zoom(Math.max(0.25, scale - 0.2))
          }}
        >
          <ZoomOut />
        </button>
        {Math.round(scale * 100)}%
        <button
          title="放大"
          className="icon"
          onClick={() => {
            autoFit(false)
            zoom(Math.min(4, scale + 0.2))
          }}
        >
          <ZoomIn />
        </button>
        <button onClick={() => autoFit(true)}>适宽</button>
        <button title="旋转" className="icon" onClick={() => rotate((rotation + 1) % 4)}>
          <RotateCw />
        </button>
        {Object.entries(colors).map(([name, v]) => (
          <button
            key={name}
            className="swatch"
            title={name + '高亮'}
            style={{ background: v }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => mark(v)}
          />
        ))}
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            capture()
            const v = prompt('添加笔记')
            if (v) mark(colors.黄色, v)
          }}
        >
          添加笔记
        </button>
        <button onClick={toggleNotes}>标注 {marks.length}</button>
        <a className="btn" href={web ? url : url + '?download=1'} download={f.name}>
          <Download />
          原文
        </a>
        <button
          className={translating ? 'primary translationToggle' : 'soft translationToggle'}
          aria-pressed={translating}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleTranslation}
        >
          <Languages /> 学术翻译
        </button>
      </div>
      <div className={'readBody' + (translating ? ' bilingual' : '')}>
        <div ref={area} className="pdfArea">
          {error || (
            <div style={{ width: w, height: h, margin: 'auto', position: 'relative' }}>
              <div
                ref={paper}
                className="pdfPage"
                style={{
                  width: size[0],
                  height: size[1],
                  transform: 'translate(-50%,-50%) rotate(' + rotation * 90 + 'deg)',
                }}
              >
                <canvas ref={canvas} />
                <div className="textLayer" ref={text} onMouseUp={capture} />
                {translating &&
                  linked.map(([x, y, a, b], i) => (
                    <div
                      key={'tr' + i}
                      className="translationFocus"
                      style={{
                        left: percent(x),
                        top: percent(y),
                        width: percent(a),
                        height: percent(b),
                      }}
                    />
                  ))}
                {marks
                  .filter((a) => a.page === page)
                  .map((m) =>
                    m.rects.map(([x, y, w, h], i) => (
                      <div
                        key={m.id + i}
                        id={i ? '' : 'hl-' + m.id}
                        className="highlight"
                        style={{
                          left: percent(x),
                          top: percent(y),
                          width: percent(w),
                          height: percent(h),
                          background: m.color,
                          outline: active === m.id ? '1px solid #1258ba' : '',
                        }}
                      />
                    )),
                  )}
              </div>
            </div>
          )}
        </div>
        {translating && (
          <TranslationPanel
            pdf={pdf}
            file={f.id}
            page={page}
            selection={selected}
            chooseSelection={setSelected}
            getSelectionText={capture}
            close={toggleTranslation}
            goPage={jump}
            highlight={highlight}
          />
        )}
        {!translating && notes && (
          <aside className="panel annotations">
            <div className="bar">
              <h2>标注与笔记</h2>
              <button className="icon" onClick={() => show(false)}>
                <X />
              </button>
            </div>
            {!marks.length && <p>选中文字后，点击颜色高亮或添加笔记。</p>}
            {marks.map((m) => (
              <article className={m.id === active ? 'selected' : ''} key={m.id}>
                <button
                  className="link title"
                  onClick={() => {
                    jump(m.page)
                    choose(m.id)
                    if (innerWidth < 800) show(false)
                  }}
                >
                  <i style={{ background: m.color }} />第 {m.page} 页　{m.text}
                </button>
                <p>{m.note}</p>
                <div className="row">
                  <button className="link" onClick={() => act('mark', { ...m, use: !m.use })}>
                    {m.use ? '取消用于写作' : '用于写作'}
                  </button>
                  <button
                    title="编辑笔记"
                    className="icon"
                    onClick={() => {
                      const note = prompt('编辑笔记', m.note || '')
                      if (note !== null) act('mark', { ...m, note })
                    }}
                  >
                    <PenLine />
                  </button>
                  <button
                    title="删除标注"
                    className="icon"
                    onClick={() => confirm('删除这条标注？') && act('mark', { ...m, deleted: true })}
                  >
                    <Trash2 />
                  </button>
                </div>
                <div className="row">
                  {Object.entries(colors).map(([name, c]) => (
                    <button
                      className="swatch"
                      key={name}
                      title={'改为' + name}
                      style={{ background: c }}
                      onClick={() => act('mark', { ...m, color: c })}
                    />
                  ))}
                </div>
              </article>
            ))}
          </aside>
        )}
      </div>
    </div>
  )
}
