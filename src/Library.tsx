import { useState, useRef, useEffect, lazy, Suspense } from 'react'
import { useParams, useLocation } from 'react-router-dom'
import {
  Search,
  SlidersHorizontal,
  Download,
  Upload,
  Columns2,
  ArrowRight,
  Plus,
  Paperclip,
  CalendarClock,
  Trash2,
  ArchiveRestore,
} from 'lucide-react'
import {
  Header,
  Modal,
  Status,
  Add,
  Empty,
  Pager,
  FieldValues,
  Field,
  useDesk,
  paperSources,
  Row,
  Related,
  csv,
  today,
  difference,
} from './ui'
import { values } from './Overview'
import { Manage } from './Settings'
import { numberOf, fieldText, words, display, resultRows, walk } from '../shared/logic'
const UploadPDF = lazy(() => import('./UploadPDF')),
  Zotero = lazy(() => import('./Zotero'))
const statuses = ['未读', '在读', '已读']
const initial = {
  q: '',
  topic: '',
  category: '',
  status: '',
  field: '',
  term: '',
  from: '',
  to: '',
  order: '',
  archive: false,
  page: 1,
  selected: [] as string[],
}
const toggle = (arr, id) => (arr.includes(id) ? arr.filter((i) => i !== id) : [...arr, id])
function options(arr) {
  return [...new Set<string>(arr.filter(Boolean))].map((v) => <option key={v}>{v}</option>)
}
export function Library({ paper = false }) {
  const { s, n, go, open, close, act } = useDesk(),
    { id } = useParams(),
    loc = useLocation(),
    path = paper ? '/papers' : '/experiments',
    source = paper ? s.papers : s.experiments
  const key = s.library + path,
    init = () => ({ ...initial, ...Object.fromEntries(new URLSearchParams(loc.search)) })
  const [f, set] = useState<typeof initial>(() =>
    loc.search || loc.hash ? init() : JSON.parse(sessionStorage.getItem(key) || 'null') || initial,
  )
  const [plan, edit] = useState<any>(),
    [manage, fieldsDialog] = useState(false),
    [zot, zotDialog] = useState(false),
    [deleting, remove] = useState<Row[] | null>(null),
    [bin, showBin] = useState(false)
  const table = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!id && (loc.search || loc.hash)) {
      set(init())
      go(path, { replace: true })
    }
  }, [loc.search, loc.hash])
  useEffect(() => {
    sessionStorage.setItem(key, JSON.stringify(f))
  }, [f])
  useEffect(() => {
    const el = table.current!
    el.scrollTop = +sessionStorage.getItem(key + 'top')!
    el.scrollLeft = +sessionStorage.getItem(key + 'left')!
  }, [])
  const update = (d) => set({ ...f, page: 1, ...d })
  const param = (k) => ({ value: f[k], onChange: (e) => update({ [k]: e.target.value }) })
  const fields = s.fields.filter(
      (a) => !a.archived && (paper ? a.scope === 'paper' : a.scope !== 'paper'),
    ),
    visible = fields.filter((a) => a.visible)
  const live = source.filter((a) => !!(paper ? a.archived : a.voided) === !!f.archive)
  const filtered = live.filter((a) => {
    if (
      f.q &&
      !JSON.stringify([a, paper ? '' : numberOf(a.no)])
        .toLowerCase()
        .includes(f.q.trim().toLowerCase())
    )
      return false
    if (f.field && f.term && !display(a.values?.[f.field]).toLowerCase().includes(f.term.toLowerCase()))
      return false
    if (paper)
      return (
        (!f.topic || (a.topic?.trim() || '未分类') === f.topic) &&
        (!f.status || (f.status === '待精读' ? a.status !== '已读' : a.status === f.status)) &&
        (!f.category ||
          words(a.categories).some((c) => c === f.category || c.startsWith(f.category + ' / ')))
      )
    return (
      (!f.status || a.tag === f.status) && (!f.from || a.date >= f.from) && (!f.to || a.date <= f.to)
    )
  })
  if (f.order)
    filtered.sort((a, b) => String(b[f.order] || '').localeCompare(String(a[f.order] || ''), 'zh'))
  const page = Math.min(f.page, Math.max(1, Math.ceil(filtered.length / 10))),
    rows = filtered.slice((page - 1) * 10, page * 10)
  const selected = f.selected
      .map((id) => (paper ? live : source).find((a) => a.id === id))
      .filter(Boolean),
    record = source.find((a) => a.id === id),
    trashed = paper && s.trashedPapers?.find((p) => p.id === id)
  const plans = s.plans.filter((a) => !a.executed && !a.cancelled)
  const quit = () => close(path)
  const heading = paper
    ? ['阅读状态与标题', '原文', ...visible.map((f) => f.name), '关键词', '操作']
    : ['登记编号', '实际日期', '目标 / 关键输入', '实测结果', '结果标签', '问题摘要', '操作']
  const cells = (a) =>
    paper
      ? [
          a.title,
          a.authors,
          a.year,
          a.journal,
          a.doi,
          a.topic,
          a.status,
          ...fields.map((f) => fieldText(f, a)),
          a.keywords,
          a.tags,
          a.notes,
        ]
      : [
          numberOf(a.no),
          a.date,
          a.tag,
          ...resultRows(a, fields).map((r) => r[2]),
          (a.papers || []).map((id) => paperSources(s).find((p) => p.id === id)?.title).join('、'),
        ]
  function exportRows() {
    csv(paper ? '文献库' : n.name, [
      paper
        ? [
            '题名',
            '作者',
            '年份',
            '来源',
            'DOI',
            '主主题',
            '阅读状态',
            ...fields.map((f) => f.name),
            '关键词',
            '个人标签',
            '笔记',
          ]
        : ['登记编号', '实际日期', '标签', ...resultRows({}, fields).map((r) => r[1]), '依据文献'],
      ...filtered.map(cells),
    ])
  }
  return (
    <>
      <Header title={paper ? '文献库' : n.name}>
        {paper && (
          <button onClick={() => zotDialog(true)}>
            <Upload />从 Zotero 导入
          </button>
        )}
        <Add onClick={() => open(path + '/new')}>{paper ? '添加文献' : n.create}</Add>
      </Header>
      {!paper && (
        <section className="panel plans">
          <div className="bar">
            <h2>
              <CalendarClock />
              {n.plan} · {plans.length} 项计划
            </h2>
            <button onClick={() => edit({})}>
              <Plus />
              新建计划
            </button>
          </div>
          {!plans.length ? (
            <p>还没有计划。可沿用最近一次的参数，也可以从空白计划开始。</p>
          ) : (
            plans.map((a) => (
              <div className="plan" key={a.id}>
                <div className="grow">
                  <strong>{a.title}</strong>{' '}
                  <small>
                    {a.date || '时间待定'} {a.original && ' · 来源 ' + numberOf(a.original.no)}
                  </small>
                  <p>
                    {[values(a, s.fields, 'input'), a.conditions, a.reason, a.expect]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="row">
                  <button className="link" onClick={() => edit(a)}>
                    编辑
                  </button>
                  <button
                    className="link muted"
                    onClick={() =>
                      confirm('确认取消这项计划？') && act('plan', { ...a, cancelled: true })
                    }
                  >
                    取消计划
                  </button>
                  <button className="soft" onClick={() => open(path + '/new?plan=' + a.id)}>
                    {n.convert}
                    <ArrowRight />
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}
      <section className="panel">
        <div className="filters">
          <div className="search">
            <Search />
            <input
              placeholder={paper ? '搜索题名、作者、DOI、关键词或笔记' : '搜索编号、目标、结果或问题'}
              {...param('q')}
            />
          </div>
          {paper ? (
            <>
              <select aria-label="研究主题" {...param('topic')}>
                <option value="">研究主题</option>
                {options(live.map((a) => a.topic?.trim() || '未分类'))}
              </select>
              <select aria-label="阅读状态" {...param('status')}>
                <option value="">阅读状态</option>
                {options([...statuses, '待精读'])}
              </select>
              <select aria-label="Zotero 分类" {...param('category')}>
                <option value="">Zotero 分类</option>
                {options(
                  live.flatMap((a) =>
                    words(a.categories).flatMap((c) =>
                      c.split(' / ').map((_, i, v) => v.slice(0, i + 1).join(' / ')),
                    ),
                  ),
                )}
              </select>
            </>
          ) : (
            <>
              <input aria-label="起始日期" type="date" {...param('from')} /> 至{' '}
              <input aria-label="截止日期" type="date" {...param('to')} />
              <select aria-label="结果标签" {...param('status')}>
                <option value="">全部结果</option>
                {options(live.map((a) => a.tag))}
              </select>
            </>
          )}
          <select aria-label="课题字段" {...param('field')}>
            <option value="">课题字段</option>
            {fields
              .filter((a) => a.filter)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
          {f.field && <input placeholder="筛选字段值" {...param('term')} />}
          <button className="link muted" onClick={() => set({ ...initial, selected: f.selected })}>
            重置
          </button>
        </div>
        <div className="filters lower">
          <select aria-label="排序" {...param('order')}>
            <option value="">{paper ? '最近更新' : '登记序号倒序'}</option>
            <option value={paper ? 'year' : 'date'}>{paper ? '发表年份倒序' : '实际日期倒序'}</option>
          </select>
          <label>
            <input
              type="checkbox"
              checked={f.archive}
              onChange={() => set({ ...initial, archive: !f.archive })}
            />
            {paper ? '已归档' : '已作废'}
          </label>
          <button className="link" onClick={() => fieldsDialog(true)}>
            <SlidersHorizontal />
            管理字段
          </button>
          <button className="link" onClick={exportRows}>
            <Download />
            导出 CSV
          </button>
          {paper && !!s.trashedPapers?.length && (
            <button className="link muted" onClick={() => showBin(true)}>
              <ArchiveRestore />
              回收站（{s.trashedPapers.length}）
            </button>
          )}
          <span className="grow" />
          {!!selected.length && (
            <button className="link muted" onClick={() => set({ ...f, selected: [] })}>
              清空选择
            </button>
          )}
          {paper && (
            <button
              className="deleteSelected"
              disabled={!selected.length}
              title={selected.length ? '将勾选的文献移至回收站' : '请先勾选要删除的文献'}
              onClick={() => remove(selected)}
            >
              <Trash2 />
              删除所选
            </button>
          )}
          <button
            className="soft"
            title={selected.length < 2 ? '至少选择两条记录' : '横向对比'}
            disabled={selected.length < 2}
            onClick={() => open(path + '/compare')}
          >
            <Columns2 />
            对比所选（{selected.length}）
          </button>
        </div>
        <div
          className="scroll library"
          ref={table}
          onScroll={(e) => {
            sessionStorage.setItem(key + 'top', String(e.currentTarget.scrollTop))
            sessionStorage.setItem(key + 'left', String(e.currentTarget.scrollLeft))
          }}
        >
          <table>
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="本页全选"
                    checked={!!rows.length && rows.every((a) => f.selected.includes(a.id))}
                    onChange={(e) =>
                      set({
                        ...f,
                        selected: e.target.checked
                          ? [...new Set<string>([...f.selected, ...rows.map((a) => a.id)])]
                          : f.selected.filter((k) => !rows.some((a) => a.id === k)),
                      })
                    }
                  />
                </th>
                {heading.map((t, i) => (
                  <th key={i}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={'选择' + (a.title || numberOf(a.no))}
                      checked={f.selected.includes(a.id)}
                      onChange={() => set({ ...f, selected: toggle(f.selected, a.id) })}
                    />
                  </td>
                  {paper ? (
                    <>
                      <td className="paperTitle">
                        <div className="inline readStatus">
                          <Status value={a.status} />
                          <select
                            className="tiny"
                            aria-label="切换阅读状态"
                            value={a.status}
                            onChange={(e) => act('paper', { ...a, status: e.target.value })}
                          >
                            {options(statuses)}
                          </select>
                        </div>
                        <button className="link title" onClick={() => open(path + '/' + a.id)}>
                          {a.title}
                        </button>
                        <small>{[a.authors, a.year, a.journal].filter(Boolean).join(' · ')}</small>
                      </td>
                      <td>
                        <button
                          className="link"
                          onClick={() => open(path + '/' + a.id + (a.pdfId ? '/read' : ''))}
                        >
                          {a.pdfId ? '阅读' : '上传'}
                        </button>
                      </td>
                      {visible.map((v) => (
                        <td className="cell" key={v.id}>
                          {fieldText(v, a)}
                        </td>
                      ))}
                      <td className="cell">{a.keywords || '—'}</td>
                    </>
                  ) : (
                    <>
                      <td>
                        <button className="link" onClick={() => open(path + '/' + a.id)}>
                          {numberOf(a.no)}
                        </button>
                      </td>
                      <td>{a.date}</td>
                      <td className="cell">
                        {[a.goal, a.conditions, values(a, s.fields, 'input')]
                          .filter(Boolean)
                          .join(' · ') || '未记录'}
                      </td>
                      <td className="cell">
                        {[a.result, values(a, s.fields, 'output')].filter(Boolean).join(' · ') ||
                          '未记录'}
                      </td>
                      <td>{a.tag ? <span className="pill">{a.tag}</span> : '—'}</td>
                      <td className="cell">{a.issue || '—'}</td>
                    </>
                  )}
                  <td>
                    <button className="link" onClick={() => open(path + '/' + a.id)}>
                      详情
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <Empty
            text={live.length ? '没有匹配的记录' : '暂无记录'}
            action={live.length ? '重置筛选' : paper ? '添加第一篇文献' : n.create}
            onClick={() => (live.length ? set(initial) : open(path + '/new'))}
          />
        )}
        <Pager page={page} total={filtered.length} set={(p) => set({ ...f, page: p })} />
      </section>
      {deleting && (
        <PaperDeletion
          items={deleting}
          onClose={() => remove(null)}
          offscreen={deleting.filter((item) => !rows.some((row) => row.id === item.id)).length}
          onDone={() => {
            remove(null)
            set((prev) => ({
              ...prev,
              selected: [],
              page: Math.min(
                page,
                Math.max(
                  1,
                  Math.ceil(
                    filtered.filter((item) => !deleting.some((p) => p.id === item.id)).length / 10,
                  ),
                ),
              ),
            }))
          }}
        />
      )}
      {bin && <RecycleBin close={() => showBin(false)} />}
      {manage && <Manage scope={paper ? 'paper' : 'input'} close={() => fieldsDialog(false)} />}
      {zot && (
        <Suspense>
          <Zotero close={() => zotDialog(false)} />
        </Suspense>
      )}
      {plan && <PlanEdit item={plan} close={() => edit(null)} />}
      {id === 'compare' ? (
        <Compare items={selected} paper={paper} fields={fields} close={quit} />
      ) : id && (id === 'new' || record) ? (
        paper ? (
          <PaperEdit key={id} item={record} close={quit} />
        ) : (
          <RecordEdit
            key={id}
            item={record}
            plan={plans.find((a) => a.id === new URLSearchParams(loc.search).get('plan'))}
            close={quit}
          />
        )
      ) : trashed ? (
        <TrashedPaper item={trashed} close={quit} />
      ) : id ? (
        <Modal title="找不到记录" onClose={quit}>
          请返回列表重新选择。
        </Modal>
      ) : null}
    </>
  )
}
const paperBatch = (items: Row[]) => ({
  items: items.map(({ id, version }) => ({ id, version })),
  confirmed: true,
})

function PaperDeletion({ items, onClose, onDone, offscreen = 0, permanent = false }) {
  const { s, mutate, tell } = useDesk()
  const ids = new Set(items.map((item) => item.id))
  const files = s.files.filter((f) => ids.has(f.paper))
  const marks = s.marks.filter((m) => files.some((f) => f.id === m.file))
  const records = s.experiments.filter((e) => e.papers?.some((id) => ids.has(id)))
  const plans = s.plans.filter((e) => !e.cancelled && !e.executed && e.papers?.some((id) => ids.has(id)))
  const chapters = s.docs.flatMap((d) =>
    d.chapters.filter((c) => {
      let linked = false
      walk(c.content, (n) => {
        if (n.type === 'cite' && ids.has(n.attrs?.data?.paperId)) linked = true
      })
      return linked
    }),
  )
  const linked = records.length + plans.length + chapters.length
  const disabled = permanent && linked ? '请先解除关联或移除引用' : ''
  return (
    <Modal
      title={permanent ? '彻底删除文献' : '删除所选文献'}
      destructive
      label={permanent ? '确认彻底删除' : '确认删除'}
      disabled={disabled}
      onClose={onClose}
      onSave={async () => {
        await mutate(permanent ? 'purgePaper' : 'trashPapers', paperBatch(items), [], true)
        onDone()
        tell(permanent ? '文献已彻底删除' : items.length + ' 篇文献已移至回收站')
      }}
    >
      <strong>
        {permanent ? '确定永久删除这篇文献吗？' : '将以下 ' + items.length + ' 篇文献移至回收站？'}
      </strong>
      {!!offscreen && <p className="danger">其中 {offscreen} 篇不在当前页，请核对清单。</p>}
      <ol className="removalList">
        {items.map((item) => (
          <li key={item.id}>
            {item.title}
            <small>{[item.authors, item.year, item.journal].filter(Boolean).join(' · ')}</small>
          </li>
        ))}
      </ol>
      {permanent ? (
        <p className="danger">题录、笔记、所有 PDF 版本、标注及译文缓存将一并删除。此操作无法撤销。</p>
      ) : (
        <p>可从文献库的回收站恢复。原文、笔记、标注及译文都会保留。</p>
      )}
      {!!linked && (
        <div className="hint">
          关联 {records.length} 条记录、{plans.length} 项待执行计划、{chapters.length} 个引用章节。
          {permanent ? disabled + '。' : '已有的关联和引用将保留。'}
        </div>
      )}
      {permanent && (
        <small>
          涉及 {files.length} 份原文，{marks.length} 条标注或笔记
        </small>
      )}
    </Modal>
  )
}
function TrashedPaper({ item, close }) {
  const { mutate, tell } = useDesk()
  return (
    <Modal
      title="文献在回收站中"
      label="恢复文献"
      onClose={close}
      onSave={async () => {
        await mutate('restorePapers', paperBatch([item]), [], true)
        close()
        tell(item.archived ? '已恢复至已归档文献' : '文献已恢复')
      }}
    >
      <strong>{item.title}</strong>
      <p>恢复后可继续编辑题录和笔记。</p>
    </Modal>
  )
}
function RecycleBin({ close }) {
  const { s, mutate, tell } = useDesk()
  const [purge, select] = useState<Row | null>(null)
  const [pending, wait] = useState(''),
    [error, fail] = useState('')
  const [query, search] = useState('')
  const items = s.trashedPapers.filter((p) => p.title.toLowerCase().includes(query.trim().toLowerCase()))
  async function restore(item) {
    wait(item.id)
    fail('')
    try {
      await mutate('restorePapers', paperBatch([item]), [], true)
      if (s.trashedPapers.length === 1) close()
      tell(item.archived ? '已恢复至已归档文献' : '文献已恢复')
    } catch (e: any) {
      fail(e.message)
    } finally {
      wait('')
    }
  }
  return (
    <>
      <Modal
        title={'文献回收站（' + s.trashedPapers.length + '）'}
        onClose={() => {
          if (!pending) close()
        }}
      >
        <input
          className="binSearch"
          aria-label="搜索回收站"
          placeholder="按题名搜索回收站"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {error && (
          <div role="alert" className="warning">
            {error}
          </div>
        )}
        {!items.length && <p>没有匹配的文献。</p>}
        {items.map((p) => (
          <div className="binEntry" key={p.id}>
            <div className="grow">
              <strong>{p.title}</strong>
              <small>
                {[
                  p.authors,
                  p.year,
                  p.archived ? '原为已归档文献' : '',
                  new Date(p.deletedAt).toLocaleDateString('zh-CN') + ' 删除',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
            <div className="row">
              <button type="button" className="soft" disabled={!!pending} onClick={() => restore(p)}>
                {pending === p.id ? '恢复中…' : '恢复'}
              </button>
              <button
                type="button"
                className="deleteSelected"
                disabled={!!pending}
                onClick={() => select(p)}
              >
                彻底删除
              </button>
            </div>
          </div>
        ))}
      </Modal>
      {purge && (
        <PaperDeletion
          items={[purge]}
          permanent
          onClose={() => select(null)}
          onDone={() => {
            select(null)
            if (s.trashedPapers.length === 1) close()
          }}
        />
      )}
    </>
  )
}
function Compare({ items, paper, fields, close }) {
  const { open, n, s } = useDesk(),
    [different, only] = useState(false),
    [base, choose] = useState(items[0]?.id)
  const records = [...items].sort((a, b) => (a.id === base ? -1 : b.id === base ? 1 : 0))
  if (!records.length)
    return (
      <Modal title="对比所选" onClose={close}>
        请重新选择记录。
      </Modal>
    )
  const labels = paper
    ? ['作者', '年份', '来源', 'DOI', '主主题', '关键词', '笔记']
    : [
        '实际日期',
        '目标',
        '固定条件',
        '过程',
        '结果',
        '问题',
        '改进',
        '下一步计划',
        '结果标签',
        '依据文献',
      ]
  const cols = paper
    ? ['authors', 'year', 'journal', 'doi', 'topic', 'keywords', 'notes']
    : ['date', 'goal', 'conditions', 'process', 'result', 'issue', 'improve', 'next', 'tag', 'papers']
  const data = [
    ...cols.map((k, i) => [
      labels[i],
      ...records.map((a) =>
        k === 'papers'
          ? display(a.papers?.map((id) => paperSources(s).find((p) => p.id === id)?.title))
          : display(a[k]),
      ),
    ]),
    ...fields.map((f) => [
      f.name,
      ...records.map((a, i) => fieldText(f, a) + (!paper && i ? difference(f, records[0], a) : '')),
    ]),
  ]
  const rows = data.filter(
    (r) => !different || new Set(r.slice(1).map((x) => x.replace(/（0）$/, ''))).size > 1,
  )
  const head = records.map((a) => (paper ? a.title : numberOf(a.no)))
  return (
    <Modal title={(paper ? '文献' : n.name) + '对比'} wide onClose={close}>
      <div className="row">
        <label>
          <input type="checkbox" checked={different} onChange={() => only(!different)} />
          仅看差异
        </label>
        {!paper && (
          <label>
            基线{' '}
            <select value={base} onChange={(e) => choose(e.target.value)}>
              {records.map((a) => (
                <option key={a.id} value={a.id}>
                  {numberOf(a.no)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" onClick={() => csv('对比', [['字段', ...head], ...rows])}>
          导出 CSV
        </button>
      </div>
      <div className="scroll compare mt">
        <table>
          <thead>
            <tr>
              <th>字段</th>
              {records.map((a, i) => (
                <th key={a.id}>
                  <button
                    type="button"
                    className="link title"
                    onClick={() => open((paper ? '/papers/' : '/experiments/') + a.id)}
                  >
                    {head[i]}
                  </button>
                  {a.pdfId && (
                    <button
                      className="link"
                      type="button"
                      onClick={() => open('/papers/' + a.id + '/read')}
                    >
                      阅读
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) => (
                  <td key={j}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
function removeButton(d, paper, save) {
  if (!d.id) return null
  const key = paper ? 'archived' : 'voided',
    t = d[key] ? '恢复' : paper ? '归档' : '作废'
  return (
    <button
      type="button"
      className="danger push"
      onClick={() =>
        confirm('确认' + t + '？历史编号与引用都会保留。') &&
        save({ ...d, [key]: !d[key] }).catch((e) => alert(e.message))
      }
    >
      {t}
    </button>
  )
}
export function PaperEdit({ item, close }) {
  const { s, mutate, open } = useDesk(),
    [d, set] = useState<Row>(item || { status: '未读' }),
    [file, upload] = useState<File>(),
    [recognizing, setRecognizing] = useState(false),
    manual = useRef(new Set<string>()),
    [dirty, flag] = useState(false)
  function change(v) {
    set(v)
    flag(true)
  }
  const field = {
      obj: d,
      set: (next: Row) => {
        for (const k of Object.keys(next)) if (next[k] !== d[k]) manual.current.add(k)
        change(next)
      },
    },
    save = async (a = d) => {
      await mutate('paper', a, file ? [file] : [])
      close()
    }
  return (
    <Modal
      title={item ? '文献详情' : '添加文献'}
      wide
      dirty={dirty || !!file}
      onClose={close}
      disabled={recognizing ? '正在识别基础题录，请稍候或取消识别' : ''}
      onSave={() => save()}
      footer={!recognizing && removeButton(d, true, save)}
    >
      <Suspense fallback="加载 PDF 工具…">
        <UploadPDF {...{ d, set: change, file, upload, manual, setRecognizing }} />
      </Suspense>
      <div className="row mt">
        {statuses.map((v) => (
          <button
            className={v === d.status ? 'soft' : ''}
            key={v}
            type="button"
            onClick={() => change({ ...d, status: v })}
          >
            <Status value={v} />
          </button>
        ))}
      </div>
      <h3>基础题录</h3>
      <div className="gridForm">
        <Field {...field} label="题名" k="title" full required data-first />
        {Object.entries({
          authors: '作者（按署名顺序）',
          year: '年份',
          journal: '期刊或会议',
          volume: '卷期页',
          doi: 'DOI',
          url: '链接',
          keywords: '关键词',
          topic: '主主题',
          tags: '个人标签',
          categories: '原始分类（多项用分号分隔）',
        }).map(([k, v]) => (
          <Field key={k} {...field} label={v} k={k} />
        ))}
        <Field {...field} label="摘要" k="abstract" area full />
      </div>
      <h3>课题分析</h3>
      <div className="gridForm">
        <FieldValues d={d} set={change} scope="paper" />
        <Field {...field} label="分析笔记" k="notes" area full />
      </div>
      {item && (
        <>
          <h3>关联记录与引用章节</h3>
          <div className="row">
            {s.experiments
              .filter((e) => e.papers?.includes(d.id))
              .map((e) => (
                <button
                  type="button"
                  className="link"
                  key={e.id}
                  onClick={() => open('/experiments/' + e.id)}
                >
                  {numberOf(e.no)} {e.goal}
                </button>
              ))}
          </div>
          <Related id={d.id} />
        </>
      )}
    </Modal>
  )
}
function inherit(a, fields) {
  const select = (values) =>
    Object.fromEntries(
      fields.filter((f) => f.scope === 'input').map((f) => [f.id, values?.[f.id] ?? '']),
    )
  return {
    values: select(a.values),
    units: { ...a.units },
    basis: { ...a.basis },
    conditions: a.conditions,
    papers: [...(a.papers || [])],
  }
}
export function PlanEdit({ item, close }) {
  const { s, mutate, n } = useDesk(),
    [d, set] = useState<Row>(item),
    field = { obj: d, set }
  const past = s.experiments.filter((a) => !a.voided)
  function clone(e) {
    if (!e) {
      set({
        ...d,
        original: null,
        source: null,
        values: {},
        units: {},
        basis: {},
        conditions: '',
        papers: [],
      })
      return
    }
    set({
      ...d,
      ...inherit(e, s.fields),
      source: e.id,
      original: { ...inherit(e, s.fields), no: e.no, issue: e.issue, version: e.version },
      title: d.title || e.next || '',
    })
  }
  return (
    <Modal
      title={n.plan + '计划'}
      dirty={d !== item}
      onClose={close}
      onSave={async () => {
        await mutate('plan', d)
        close()
      }}
    >
      {past.length > 0 && (
        <div className="row">
          <button type="button" onClick={() => clone(past[0])}>
            沿用最近一次
          </button>
          <select
            aria-label="来源记录"
            value={d.source || ''}
            onChange={(e) => clone(past.find((a) => a.id === e.target.value))}
          >
            <option value="">空白计划</option>
            {past.map((a) => (
              <option key={a.id} value={a.id}>
                {numberOf(a.no)} · {a.date}
              </option>
            ))}
          </select>
        </div>
      )}
      {d.original && (
        <p className="hint">
          来源 {numberOf(d.original.no)} · 上次问题　{d.original.issue || '未记录'}
        </p>
      )}
      <div className="gridForm mt">
        <Field {...field} label="计划标题" k="title" required />
        <Field {...field} label="计划时间" k="date" type="date" />
        <Field {...field} label="固定条件" k="conditions" full />
        <FieldValues scope="input" d={d} set={set} baseline={d.original} />
        <Field {...field} label="调整理由" k="reason" area />
        <Field {...field} label="预期验证点" k="expect" area />
      </div>
      {!!(s.papers.length || d.papers?.length) && (
        <>
          <h3>依据文献</h3>
          <div className="choices">
            {paperSources(s)
              .filter((p) => (!p.archived && !p.deletedAt) || d.papers?.includes(p.id))
              .map((p) => (
                <label className="checkRow" key={p.id}>
                  <input
                    type="checkbox"
                    checked={!!d.papers?.includes(p.id)}
                    onChange={() => set({ ...d, papers: toggle(d.papers || [], p.id) })}
                  />
                  {p.title}
                  {p.deletedAt ? '（已删除）' : ''}
                </label>
              ))}
          </div>
        </>
      )}
    </Modal>
  )
}
export function RecordEdit({ item, plan, close }) {
  const { s, n, mutate, open } = useDesk(),
    [d, set] = useState<Row>(
      () =>
        item || {
          date: today(),
          ...(plan && { ...inherit(plan, s.fields), plan: plan.id, planned: plan, goal: plan.title }),
        },
    ),
    [files, upload] = useState<File[]>([]),
    [dirty, flag] = useState(false),
    [manage, config] = useState(false)
  const change = (v) => {
      flag(true)
      set(v)
    },
    field = { obj: d, set: change }
  const save = async (a = d) => {
    await mutate('record', a, files)
    close()
  }
  return (
    <Modal
      title={item ? numberOf(d.no) + ' · ' + n.name : plan ? n.convert : n.create}
      wide
      dirty={dirty || !!files.length}
      onClose={close}
      onSave={() => save()}
      footer={removeButton(d, false, save)}
    >
      {d.planned && (
        <div className="hint">
          来源计划　{d.planned.title} {d.planned.original && ' · ' + numberOf(d.planned.original.no)}
          <p>
            {d.planned.conditions} {values(d.planned, s.fields, 'input')}　{d.planned.expect}
          </p>
        </div>
      )}
      <div className="gridForm">
        <Field {...field} label="实际日期" k="date" type="date" required />
        <Field {...field} label="目标" k="goal" data-first />
      </div>
      <h3>
        参数与条件{' '}
        <button type="button" className="link" onClick={() => config(true)}>
          管理字段
        </button>
      </h3>
      <div className="gridForm">
        <Field {...field} label="固定条件" k="conditions" full />
        <FieldValues d={d} set={change} scope="input" baseline={d.planned} />
        <Field {...field} label="过程" k="process" area full />
      </div>
      <h3>结果</h3>
      <div className="gridForm">
        <FieldValues d={d} set={change} scope="output" />
        <Field {...field} label="结果标签" k="tag" list="tags" placeholder="可自由输入或沿用已有标签" />
        <datalist id="tags">{options(s.experiments.map((e) => e.tag))}</datalist>
        <Field {...field} label="结果与结论" k="result" area full />
      </div>
      <h3>问题与改进</h3>
      <div className="gridForm">
        <Field {...field} label="问题" k="issue" area />
        <Field {...field} label="改进建议" k="improve" area />
        <Field {...field} label="下一步计划" k="next" full />
      </div>
      <h3>附件与来源</h3>
      {s.files
        .filter((f) => d.id && f.experiment === d.id)
        .map((f) => (
          <a className="row" key={f.id} href={'/api/file/' + f.id + '?download=1'}>
            <Paperclip />
            {f.name}
          </a>
        ))}
      <input
        type="file"
        multiple
        accept=".pdf,.png,.jpg,.jpeg,.csv,.txt"
        onChange={(e) => upload(Array.from(e.target.files || []))}
      />
      <h3>关联文献</h3>
      <div className="choices">
        {paperSources(s)
          .filter((p) => (!p.archived && !p.deletedAt) || d.papers?.includes(p.id))
          .map((p) => (
            <div className="row" key={p.id}>
              <label>
                <input
                  type="checkbox"
                  checked={d.papers?.includes(p.id) || false}
                  onChange={() => change({ ...d, papers: toggle(d.papers || [], p.id) })}
                />
                {p.title}
                {p.deletedAt ? '（已删除）' : ''}
              </label>
              <button type="button" className="link" onClick={() => open('/papers/' + p.id)}>
                详情
              </button>
            </div>
          ))}
        {!s.papers.length && !d.papers?.length && <small>文献库暂时为空</small>}
      </div>
      {item && (
        <>
          <h3>引用章节</h3>
          <Related id={d.id} />
        </>
      )}
      {plan && (
        <label className="hint row">
          <input
            type="checkbox"
            required
            checked={!!d.confirmed}
            onChange={(e) => change({ ...d, confirmed: e.target.checked })}
          />
          确认已实际开展，提交后分配登记编号
        </label>
      )}
      {manage && <Manage scope="input" close={() => config(false)} />}
    </Modal>
  )
}
