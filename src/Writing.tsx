import React, { useState, useRef, useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { Node } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import Image from '@tiptap/extension-image'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import {
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  Download,
  Focus,
  PanelRight,
  PanelLeft,
  Bold,
  List,
  Undo2,
  Redo2,
  Table,
  Heading2,
  SquareFunction,
  Quote,
  ImagePlus,
  FilePenLine,
} from 'lucide-react'
import {
  api,
  download,
  web,
  fileUrl,
  Header,
  Modal,
  Empty,
  Field,
  Add,
  useDesk,
  Row,
  remember,
  preference,
  paperSources,
} from './ui'
import {
  bibliography,
  count,
  docCount,
  reference,
  citation,
  snapshot,
  numberOf,
  walk,
  resultRows,
} from '../shared/logic'
import './writing.css'
const templates = {
  开题报告: ['选题背景与意义', '国内外研究现状', '研究内容', '研究方法与技术路线', '进度与预期成果'],
  小论文: ['摘要', '引言', '研究方法', '结果', '讨论', '结论'],
  学位论文: ['摘要', '绪论', '理论基础', '方法与设计', '结果与分析', '总结与展望'],
  空白文稿: ['正文'],
}
const formula = (d) =>
  katex.renderToString(d.tex, {
    displayMode: d.block,
    throwOnError: false,
    trust: false,
    maxExpand: 500,
    maxSize: 20,
  })
function token(name, inline) {
  return Node.create({
    name,
    group: inline ? 'inline' : 'block',
    inline,
    atom: true,
    selectable: true,
    addAttributes() {
      return { data: { default: {}, rendered: false } }
    },
    renderHTML({ node }) {
      const a = node.attrs.data
      if (name === 'cite')
        return [
          'span',
          {
            class: 'cite',
            'data-source': a.paperId,
            title: a.title + ' ' + (a.page ? 'p. ' + a.page : ''),
          },
          '[·]',
        ]
      if (name === 'result')
        return [
          'div',
          { class: 'resultBlock' },
          ['strong', {}, numberOf(a.no)],
          ...a.rows.map(([k, v]) => ['div', {}, k + '　' + v]),
        ]
      const el = document.createElement(inline ? 'span' : 'div')
      el.innerHTML = formula(a)
      el.className = 'math'
      return el
    },
  })
}
const extensions = [
  StarterKit.configure({ link: false }),
  TableKit,
  web
    ? Image.extend({
        renderHTML({ HTMLAttributes }) {
          return ['img', { ...HTMLAttributes, src: fileUrl(HTMLAttributes.src?.split('/').pop()) }]
        },
      })
    : Image,
  token('cite', true),
  token('result', false),
  token('mathInline', true),
  token('mathBlock', false),
]
function Preview({ node: n, refs }: any) {
  const a = n.attrs?.data,
    children = n.content?.map((m, i) => <Preview key={i} node={m} refs={refs} />)
  if (n.type === 'text') return n.marks?.some((m) => m.type === 'bold') ? <b>{n.text}</b> : n.text
  if (n.type === 'cite') return <span className="cite">[{refs.get(a.paperId)?.num}]</span>
  if (n.type === 'result')
    return (
      <div className="resultBlock">
        <b>{numberOf(a.no)}</b>
        {a.rows.map(([k, v], i) => (
          <div key={i}>
            {k}　{v}
          </div>
        ))}
      </div>
    )
  if (n.type.startsWith('math')) return <span dangerouslySetInnerHTML={{ __html: formula(a) }} />
  if (n.type === 'image') return <img src={web ? fileUrl(n.attrs.src?.split('/').pop()) : n.attrs.src} />
  if (n.type === 'table')
    return (
      <table>
        <tbody>{children}</tbody>
      </table>
    )
  if (n.type === 'hardBreak') return <br />
  const Tag: any =
    (
      {
        paragraph: 'p',
        heading: 'h3',
        bulletList: 'ul',
        orderedList: 'ol',
        listItem: 'li',
        tableRow: 'tr',
        tableCell: 'td',
        tableHeader: 'th',
        blockquote: 'blockquote',
      } as any
    )[n.type] || 'div'
  return <Tag>{children}</Tag>
}
function review(doc, s) {
  const issues = new Set<string>()
  doc.chapters.forEach((c) =>
    walk(c.content, (n) => {
      const d = n.attrs?.data
      if (n.type === 'cite') {
        const p = s.papers.find((p) => p.id === d.paperId)
        if (!p || p.archived) issues.add('文献归档或失效 · ' + d.title)
        if (!d.authors || !d.year || !d.journal) issues.add('待补充题录 · ' + d.title)
        if (p && p.version !== d.version) issues.add('文献来源已更新 · ' + d.title)
        if (d.markId && !s.marks.some((m) => m.id === d.markId)) issues.add('标注已删除 · ' + d.title)
      }
      if (n.type === 'result') {
        const e = s.experiments.find((e) => e.id === d.experimentId)
        if (!e || e.voided) issues.add('来源已作废 · ' + numberOf(d.no))
        if (e && e.version !== d.version) issues.add('来源已更新 · ' + numberOf(d.no))
      }
      if (n.type.startsWith('math')) issues.add('公式将保留 LaTeX 源文')
    }),
  )
  return [...issues]
}
export default function Writing() {
  const { s, go, mutate } = useDesk(),
    { documentId } = useParams(),
    [params] = useSearchParams(),
    key = 'writing'
  const [create, setNew] = useState(false),
    [form, set] = useState<Row>({ type: '开题报告', name: '开题报告' })
  const doc = s.docs.find((a) => a.id === (documentId || preference(s, key))) || s.docs[0]
  const chapter =
    doc &&
    (doc.chapters.find((c) => c.id === (params.get('chapter') || preference(s, 'chapter:' + doc.id))) ||
      doc.chapters[0])
  useEffect(() => {
    if (doc) {
      remember(s, key, doc.id)
      remember(s, 'chapter:' + doc.id, chapter.id)
    }
  }, [doc?.id, chapter?.id])
  return (
    <>
      {!doc ? (
        <>
          <Header title="写作任务">
            <Add onClick={() => setNew(true)}>新建任务</Add>
          </Header>
          <section className="panel">
            <Empty
              icon={FilePenLine}
              text="从一份文稿开始，引用文献与研究结果"
              action="开始写作"
              onClick={() => setNew(true)}
            />
          </section>
        </>
      ) : (
        <Workspace key={chapter.id} {...{ doc, chapter }} create={() => setNew(true)} />
      )}
      {create && (
        <Modal
          title="新建写作任务"
          onClose={() => setNew(false)}
          onSave={async () => {
            const v = await mutate('document', {
              ...form,
              title: form.name,
              sections: templates[form.type],
            })
            setNew(false)
            go('/writing/' + v.id)
          }}
        >
          <div className="gridForm">
            <Field
              label="初始目录"
              obj={form}
              set={(v) => set({ ...v, name: v.type })}
              k="type"
              options={Object.keys(templates)}
              empty={false}
            />
            <Field label="任务名称" obj={form} set={set} k="name" required />
          </div>
          <p>{templates[form.type].join(' · ')}</p>
        </Modal>
      )}
    </>
  )
}
function Workspace({ doc, chapter, create }) {
  const { s, go, open, mutate, tell, n, refresh } = useDesk()
  const key = 'draft:' + s.library + chapter.id,
    scrollKey = 'scroll:' + chapter.id,
    cursorKey = 'pos:' + chapter.id
  const [recovery, recover] = useState<Row | null>(() => JSON.parse(localStorage.getItem(key) || 'null'))
  const [draft, render] = useState(chapter),
    current = useRef(chapter),
    dirty = useRef(false),
    running = useRef<Promise<any> | null>(null),
    timer = useRef<any>(0),
    alive = useRef(true)
  const [status, setStatus] = useState('已保存'),
    [popup, dialog] = useState<any>(),
    [conflict, setConflict] = useState(false)
  const [left, fold] = useState(window.innerWidth > 900),
    [right, show] = useState(window.innerWidth >= 1250)
  const [tab, choose] = useState(0),
    [q, query] = useState(''),
    [page, locate] = useState(''),
    [filter, filterBy] = useState('')
  const loc = useRef({ from: 1, to: 1 }),
    pane = useRef<HTMLDivElement>(null),
    drag = useRef(-1)
  const combined = { ...doc, chapters: doc.chapters.map((c) => (c.id === chapter.id ? draft : c)) }
  const refs = bibliography(combined),
    issues = review(combined, s)
  function modify(data) {
    current.current = { ...current.current, ...data }
    render(current.current)
    dirty.current = true
    localStorage.setItem(key, JSON.stringify(current.current))
    setStatus('待保存')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => save(), 800)
  }
  async function save(): Promise<boolean> {
    clearTimeout(timer.current)
    if (running.current) {
      if (!(await running.current)) return false
      return save()
    }
    if (!dirty.current) return true
    const sent = current.current
    setStatus('保存中')
    running.current = mutate('chapter', sent, [], true)
      .then((v) => {
        const same = current.current === sent
        current.current = { ...current.current, version: v.version }
        dirty.current = !same
        if (same) {
          if (localStorage.getItem(key) === JSON.stringify(sent)) localStorage.removeItem(key)
          remember(s, cursorKey, JSON.stringify(loc.current))
        } else localStorage.setItem(key, JSON.stringify(current.current))
        if (alive.current) {
          setStatus(same ? '已保存 · ' + new Date().toLocaleTimeString() : '待保存')
          setConflict(false)
        }
        return true
      })
      .catch(async (err) => {
        setStatus('保存失败 · 重试')
        if (err.status === 409) {
          setConflict(true)
          await refresh().catch(() => {})
        }
        return false
      })
      .finally(() => (running.current = null))
    return running.current!
  }
  const editor = useEditor(
    {
      extensions,
      content: chapter.content,
      immediatelyRender: false,
      onCreate: ({ editor }) => {
        const pos = JSON.parse(preference(s, cursorKey) || 'null')
        if (pos) editor.commands.setTextSelection(pos)
        if (pane.current) pane.current.scrollTop = Number(preference(s, scrollKey) || 0)
        editor.view.dom.querySelectorAll('[data-source]').forEach((el) => {
          el.textContent = '[' + refs.get(el.getAttribute('data-source'))?.num + ']'
        })
      },
      editorProps: {
        handleClickOn(_view, _pos, node, nodePos, _event, direct) {
          if (direct && ['cite', 'result', 'mathBlock', 'mathInline'].includes(node.type.name)) {
            dialog({ type: 'source', a: node.attrs.data, kind: node.type.name, pos: nodePos })
            return true
          }
          return false
        },
        transformPastedHTML(html) {
          return html.replace(/<img\b[^>]*>/gi, '')
        },
      },
      onUpdate: ({ editor }) => modify({ content: editor.getJSON() }),
      onSelectionUpdate: ({ editor }) => {
        const { from, to } = editor.state.selection
        loc.current = { from, to }
        localStorage.setItem(s.library + ':' + cursorKey, JSON.stringify({ from, to }))
      },
    },
    [],
  )
  useEffect(() => {
    if (!editor) return
    pane.current?.querySelectorAll('[data-source]').forEach((el) => {
      el.textContent = '[' + refs.get(el.getAttribute('data-source'))?.num + ']'
    })
  }, [editor, draft, doc])
  useEffect(() => {
    if (!editor) return
    alive.current = true
    const shortcut = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        save()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('keydown', shortcut)
      alive.current = false
      clearTimeout(timer.current)
      if (dirty.current) save()
      remember(s, cursorKey, JSON.stringify(loc.current))
      remember(s, scrollKey, localStorage.getItem(s.library + ':' + scrollKey) || '0')
    }
  }, [editor])
  function insert(nodes) {
    editor?.chain().focus().setTextSelection(loc.current).insertContent(nodes).run()
    dialog(null)
    if (innerWidth < 1250) show(false)
  }
  async function leave(path) {
    if (await save()) go(path)
  }
  async function updateDoc(change) {
    if (await save()) {
      try {
        await mutate('document', { ...doc, ...change }, [], true)
        return true
      } catch (e: any) {
        tell(e.message)
      }
    }
    return false
  }
  async function move(i, j) {
    if (j < 0 || j >= doc.order.length) return
    let order = [...doc.order]
    order.splice(j, 0, ...order.splice(i, 1))
    await updateDoc({ order })
  }
  function replaceSource(data) {
    const from = popup.pos
    editor
      ?.chain()
      .focus()
      .insertContentAt({ from, to: from + 1 }, { type: popup.kind, attrs: { data } })
      .run()
    dialog(null)
  }
  const matches = (arr) => arr.filter((a) => JSON.stringify(a).toLowerCase().includes(q.toLowerCase()))
  const lookup = popup?.a,
    exp = s.experiments.find((a) => a.id === lookup?.experimentId),
    paper = paperSources(s).find((a) => a.id === lookup?.paperId)
  const actual: any = exp
    ? snapshot(exp, s.fields, lookup.keys)
    : paper
      ? citation(paper, lookup.page, { markId: lookup.markId, pdfId: lookup.pdfId })
      : null
  const tabs = ['全文预览', '文献', n.base, '摘录']
  const tools: any[] = [
    [Heading2, '标题', (c) => c.toggleHeading({ level: 2 })],
    [Bold, '加粗', (c) => c.toggleBold()],
    [List, '列表', (c) => c.toggleBulletList()],
    [Quote, '引用段落', (c) => c.toggleBlockquote()],
    [Table, '插入表格', (c) => c.insertTable({ rows: 3, cols: 2, withHeaderRow: true })],
    [Undo2, '撤销', (c) => c.undo()],
    [Redo2, '重做', (c) => c.redo()],
  ]
  return (
    <div className="writer">
      <Header title="写作任务">
        <button className={'link ' + (status.includes('失败') ? 'danger' : 'muted')} onClick={() => save()}>
          {status}
        </button>
        <button
          onClick={() => {
            const name = prompt('任务名称', doc.name)
            if (name?.trim()) updateDoc({ name })
          }}
        >
          重命名
        </button>
        <button
          onClick={async () => {
            if (await save()) create()
          }}
        >
          <Plus />
          新建任务
        </button>
        <button
          className="primary"
          onClick={async () => {
            if (await save()) dialog({ type: 'export' })
          }}
        >
          <Download />
          导出全文
        </button>
      </Header>
      <div className="writerHead panel">
        <button title="切换目录" className="icon" onClick={() => fold(!left)}>
          <PanelLeft />
        </button>
        <select aria-label="写作任务" value={doc.id} onChange={(e) => leave('/writing/' + e.target.value)}>
          {s.docs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <input
          aria-label="文章标题"
          key={doc.id + doc.title}
          defaultValue={doc.title}
          onBlur={(e) => {
            if (doc.title !== e.target.value) updateDoc({ title: e.target.value })
          }}
        />
        <button
          title="专注写作"
          className="icon"
          onClick={() => {
            const value = !left && !right
            fold(value)
            show(value)
          }}
        >
          <Focus />
        </button>
        <button title="预览与素材" className="icon" onClick={() => show(!right)}>
          <PanelRight />
        </button>
      </div>
      {conflict && (
        <div className="warning">
          版本冲突，其他页面已保存新内容。
          <button onClick={() => location.reload()}>查看新版本并找回草稿</button>
        </div>
      )}
      {recovery && (
        <div className="warning">
          发现本机草稿 v{recovery.version}，数据库 v{chapter.version}。{recovery.title} ·{' '}
          {count(recovery.content)} 字
          <button
            onClick={() => {
              editor?.commands.setContent(recovery.content, { emitUpdate: false })
              modify({ ...recovery, version: chapter.version })
              recover(null)
            }}
          >
            找回草稿
          </button>
          <button
            onClick={() => {
              localStorage.removeItem(key)
              recover(null)
            }}
          >
            保留数据库版本
          </button>
        </div>
      )}
      <div className="columns">
        {left && (
          <section className="panel outline">
            <div className="bar">
              <h2>章节目录</h2>
              <button
                title="新增章节"
                className="icon"
                onClick={async () => {
                  const title = prompt('新增章节名称')
                  if (title?.trim() && (await save())) {
                    try {
                      const c = await mutate('addChapter', { doc, title })
                      go('/writing/' + doc.id + '?chapter=' + c.id)
                    } catch (e: any) {
                      tell(e.message)
                    }
                  }
                }}
              >
                <Plus />
              </button>
            </div>
            <div className="outlineList">
              {combined.chapters.map((c, i) => (
                <div
                  key={c.id}
                  draggable
                  onDragStart={() => (drag.current = i)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => move(drag.current, i)}
                  onKeyDown={(e) => {
                    if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
                      e.preventDefault()
                      move(i, i + (e.key === 'ArrowUp' ? -1 : 1))
                    }
                  }}
                  className={c.id === chapter.id ? 'selected' : ''}
                >
                  <button
                    className="link chapter"
                    onClick={() => leave('/writing/' + doc.id + '?chapter=' + c.id)}
                  >
                    {i + 1}. {c.title || '未命名'}
                    <small>{count(c.content)}</small>
                  </button>
                  {c.id === chapter.id && (
                    <div className="row">
                      {[
                        [ArrowUp, -1, '上移章节'],
                        [ArrowDown, 1, '下移章节'],
                      ].map(([Icon, dir, title]: any) => (
                        <button
                          key={title}
                          className="icon"
                          title={title}
                          disabled={!doc.order[i + dir]}
                          onClick={() => move(i, i + dir)}
                        >
                          <Icon />
                        </button>
                      ))}
                      <button
                        className="icon"
                        title={doc.order.length === 1 ? '保留至少一章' : '删除章节'}
                        disabled={doc.order.length === 1}
                        onClick={async () => {
                          if (
                            confirm('确认删除当前章节？') &&
                            (await updateDoc({ order: doc.order.filter((id) => id !== c.id) }))
                          )
                            go('/writing/' + doc.id)
                        }}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="wordCount" title="每个汉字、连续英文单词或数字计 1，忽略标点、引用序号与文末题录">
              全文 {docCount(combined)} 字
            </div>
          </section>
        )}
        <section
          className="panel compose"
          ref={pane}
          onScroll={(e) =>
            localStorage.setItem(s.library + ':' + scrollKey, String(e.currentTarget.scrollTop))
          }
        >
          <input
            aria-label="章节名称"
            className="chName"
            value={draft.title}
            onChange={(e) => modify({ title: e.target.value })}
          />
          <textarea
            className="outlineText"
            aria-label="写作提纲"
            placeholder="写作提纲（不导出）"
            rows={2}
            value={draft.outline || ''}
            onChange={(e) => modify({ outline: e.target.value })}
          />
          <div className="toolbar">
            {tools.map(([Icon, title, fn]) => (
              <button
                title={title}
                className="icon"
                key={title}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor && fn(editor.chain().focus()).run()}
              >
                <Icon />
              </button>
            ))}
            <button className="icon" title="插入公式" onClick={() => dialog({ type: 'math' })}>
              <SquareFunction />
            </button>
            <label className="icon" title="插入图片">
              <ImagePlus />
              <input
                hidden
                type="file"
                accept="image/jpeg,image/png"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    try {
                      const v = await mutate('image', {}, [f], true)
                      insert({ type: 'image', attrs: { src: '/api/file/' + v.id, alt: v.name } })
                    } catch (e: any) {
                      tell(e.message)
                    }
                  }
                }}
              />
            </label>
            {editor?.isActive('table') && (
              <>
                <button className="link" onClick={() => editor.chain().focus().addRowAfter().run()}>
                  加行
                </button>
                <button className="link" onClick={() => editor.chain().focus().addColumnAfter().run()}>
                  加列
                </button>
              </>
            )}
          </div>
          <EditorContent editor={editor} />
          {!!issues.length && (
            <div className="hint">
              {issues
                .filter((t) => t.includes('更新') || t.includes('归档') || t.includes('作废'))
                .join('　')}
            </div>
          )}
        </section>
        {right && (
          <section className="panel material">
            <div className="tabs">
              {tabs.map((t, i) => (
                <button
                  key={t}
                  className={i === tab ? 'active' : ''}
                  onClick={() => {
                    choose(i)
                    query('')
                    filterBy('')
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="materialBody">
              {tab === 0 ? (
                <div className="preview">
                  <h2>{doc.title}</h2>
                  {combined.chapters.map((c, i) => (
                    <React.Fragment key={c.id}>
                      <h3>
                        {i + 1}. {c.title}
                      </h3>
                      <Preview node={c.content} refs={refs} />
                    </React.Fragment>
                  ))}
                  {!!refs.size && <h3>参考文献</h3>}
                  {Array.from(refs.values()).map((r) => (
                    <p className="ref" key={r.paperId}>
                      [{r.num}] {reference(r)}
                    </p>
                  ))}
                </div>
              ) : (
                <>
                  <input
                    className="full"
                    placeholder="搜索素材"
                    value={q}
                    onChange={(e) => query(e.target.value)}
                  />
                  <div className="row mt">
                    {tab === 1 && (
                      <input
                        type="number"
                        min="1"
                        placeholder="定位页（选填）"
                        value={page}
                        onChange={(e) => locate(e.target.value)}
                      />
                    )}
                    <select value={filter} onChange={(e) => filterBy(e.target.value)}>
                      <option value="">全部</option>
                      {[
                        ...new Set<string>(
                          tab === 1
                            ? s.papers.map((p) => p.topic).filter(Boolean)
                            : tab === 2
                              ? s.experiments.map((a) => a.tag).filter(Boolean)
                              : ['原文摘录', '个人笔记'],
                        ),
                      ].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                  {tab === 1 &&
                    matches(s.papers.filter((p) => !p.archived && (!filter || p.topic === filter))).map(
                      (p) => (
                        <article key={p.id}>
                          <b>{p.title}</b>
                          <p>
                            {p.authors} {p.year}
                          </p>
                          <div className="row">
                            <button className="link" onClick={() => open('/papers/' + p.id)}>
                              查看来源
                            </button>
                            <button
                              className="soft"
                              onClick={() => insert({ type: 'cite', attrs: { data: citation(p, page) } })}
                            >
                              插入引用
                            </button>
                          </div>
                        </article>
                      ),
                    )}
                  {tab === 2 &&
                    matches(
                      s.experiments
                        .filter((a) => !a.voided && (!filter || a.tag === filter))
                        .map((a) => ({ ...a, code: numberOf(a.no) })),
                    ).map((e) => (
                      <article key={e.id}>
                        <b>
                          {e.code}　{e.goal}
                        </b>
                        <p>{e.result || '未记录'}</p>
                        <div className="row">
                          <button className="link" onClick={() => open('/experiments/' + e.id)}>
                            查看来源
                          </button>
                          <button
                            className="soft"
                            onClick={() =>
                              dialog({
                                type: 'result',
                                e,
                                keys: [
                                  'result',
                                  ...s.fields
                                    .filter((f) => !f.archived && f.scope === 'output')
                                    .map((f) => f.id),
                                ],
                              })
                            }
                          >
                            插入结果
                          </button>
                        </div>
                      </article>
                    ))}
                  {tab === 3 &&
                    matches(s.marks.filter((m) => m.use)).map((m) => {
                      const p = s.papers.find((p) => p.id === s.files.find((f) => f.id === m.file)?.paper)
                      if (!p) return null
                      return (
                        <article key={m.id}>
                          <button
                            className="link title"
                            onClick={() =>
                              open('/papers/' + p.id + '/read?file=' + m.file + '&page=' + m.page)
                            }
                          >
                            {p.title} · 第 {m.page} 页
                          </button>
                          {['原文摘录', '个人笔记'].map((t, i) => {
                            const str = i ? m.note : m.text
                            return str && (!filter || filter === t) ? (
                              <div key={i}>
                                <p>
                                  {t}　{str}
                                </p>
                                <button
                                  className="link"
                                  onClick={() =>
                                    insert([
                                      {
                                        type: 'text',
                                        text:
                                          (i ? '个人笔记：' + str : '“' + str + '”') +
                                          '（第 ' +
                                          m.page +
                                          ' 页）',
                                      },
                                      {
                                        type: 'cite',
                                        attrs: {
                                          data: citation(p, m.page, {
                                            markId: m.id,
                                            pdfId: m.file,
                                            kind: t,
                                          }),
                                        },
                                      },
                                    ])
                                  }
                                >
                                  插入{t}
                                </button>
                              </div>
                            ) : null
                          })}
                        </article>
                      )
                    })}
                  <small className="endHint">
                    {tab === 3 ? '在 PDF 标注中选择「用于写作」' : '已显示全部匹配的素材'}
                  </small>
                </>
              )}
            </div>
          </section>
        )}
      </div>
      {popup?.type === 'result' && (
        <Modal
          title="选择要插入的内容"
          label="确认插入"
          disabled={!popup.keys.length ? '请选择内容' : ''}
          onClose={() => dialog(null)}
          onSave={() => insert({ type: 'result', attrs: { data: snapshot(popup.e, s.fields, popup.keys) } })}
        >
          {resultRows(popup.e, s.fields).map(([k, t, v]) => (
            <label className="checkRow" key={k}>
              <input
                type="checkbox"
                checked={popup.keys.includes(k)}
                onChange={(e) =>
                  dialog({
                    ...popup,
                    keys: e.target.checked ? [...popup.keys, k] : popup.keys.filter((a) => a !== k),
                  })
                }
              />
              {t}　{v}
            </label>
          ))}
          <div className="resultBlock">
            <b>{numberOf(popup.e.no)}</b>
            {snapshot(popup.e, s.fields, popup.keys).rows.map((r) => (
              <div key={r[0]}>{r.join('　')}</div>
            ))}
          </div>
        </Modal>
      )}
      {(popup?.type === 'math' || popup?.kind?.startsWith('math')) && (
        <Modal
          title="LaTeX 公式"
          onClose={() => dialog(null)}
          onSave={() => {
            const a = popup.a
            popup.kind
              ? replaceSource(a)
              : insert({ type: a.block ? 'mathBlock' : 'mathInline', attrs: { data: a } })
          }}
        >
          <textarea
            className="full"
            placeholder="输入 LaTeX"
            required
            value={popup.a?.tex || ''}
            onChange={(e) => dialog({ ...popup, a: { ...popup.a, tex: e.target.value } })}
          />
          {!popup.kind && (
            <label>
              <input
                type="checkbox"
                checked={!!popup.a?.block}
                onChange={(e) => dialog({ ...popup, a: { ...popup.a, block: e.target.checked } })}
              />
              块级公式
            </label>
          )}
          {popup.a?.tex && <div dangerouslySetInnerHTML={{ __html: formula(popup.a) }} />}
        </Modal>
      )}
      {popup?.type === 'source' && actual && (
        <Modal title="核对来源" onClose={() => dialog(null)}>
          <h3>{exp ? numberOf(exp.no) : lookup.title}</h3>
          <p>{exp ? lookup.rows.map((r) => r.join('　')).join('；') : reference(lookup)}</p>
          {paper?.deletedAt && <div className="hint">文献已移入回收站，正文中的引用快照仍然保留。</div>}
          {!paper?.deletedAt && actual.version !== lookup.version && (
            <div className="hint">
              来源已更新 · v{lookup.version} → v{actual.version}
              <p>{exp ? actual.rows.map((r) => r.join('　')).join('；') : reference(actual)}</p>
              <button type="button" onClick={() => replaceSource(actual)}>
                更新快照
              </button>
            </div>
          )}
          <div className="row">
            <button
              type="button"
              onClick={() => open(exp ? '/experiments/' + exp.id : '/papers/' + paper.id)}
            >
              查看来源
            </button>
            {lookup.pdfId && (
              <button
                type="button"
                onClick={() =>
                  open('/papers/' + paper.id + '/read?file=' + lookup.pdfId + '&page=' + (lookup.page || 1))
                }
              >
                跳到原文
              </button>
            )}
          </div>
        </Modal>
      )}
      {popup?.type === 'export' && (
        <Modal title="导出全文" onClose={() => dialog(null)}>
          <h3>
            {doc.title} · {docCount(combined)} 字
          </h3>
          <p>按目录顺序导出正文及顺序编码参考文献，不包含提纲。</p>
          {issues.map((i) => (
            <p key={i} className="warning">
              {i}
            </p>
          ))}
          <div className="row">
            {['docx', 'md'].map((t) =>
              web ? (
                <button
                  className="primary"
                  key={t}
                  onClick={async () => {
                    try {
                      const { name, blob } = await api('export/' + doc.id + '/' + t)
                      download(name, blob)
                    } catch (e: any) {
                      tell(e.message)
                    }
                  }}
                >
                  {t === 'md' ? 'Markdown' : 'DOCX'}
                </button>
              ) : (
                <a className="btn primary" key={t} href={'/api/export/' + doc.id + '/' + t}>
                  {t === 'md' ? 'Markdown' : 'DOCX'}
                </a>
              ),
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
