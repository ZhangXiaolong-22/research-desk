import {
  LibraryBig,
  ClipboardList,
  BookOpen,
  PenLine,
  ChevronRight,
  Plus,
  ArrowUpRight,
  FolderOpen,
  Edit3,
  NotebookPen,
} from 'lucide-react'
import { useDesk, Header, Status, Empty } from './ui'
import { words, numberOf, blank, fieldText } from '../shared/logic'
export function values(e, fields, scope) {
  return fields
    .filter((f) => f.scope === scope && !f.archived && f.visible && !blank(e.values?.[f.id]))
    .map((f) => f.name + ' ' + fieldText(f, e))
    .join(' · ')
}
const colors = ['#3469e9', '#20b5ad', '#9575e8', '#f3ae47', '#659be9', '#ed899d', '#487c9e']
export function Overview() {
  const { s, n, go, open } = useDesk(),
    p = s.project,
    stats = s.stats,
    ps = s.papers.filter((a) => !a.archived).slice(0, 5),
    es = s.experiments.filter((a) => !a.voided).slice(0, 5)
  const upcoming = s.plans.find((a) => !a.cancelled && !a.executed)
  const evidence =
    (upcoming?.papers?.length ? upcoming : es[0])?.papers
      ?.map((id) => s.papers.find((a) => a.id === id))
      .filter(Boolean) || []
  const cards = [
    [LibraryBig, '文献总数', stats.papers, 'papers'],
    [ClipboardList, '实际' + n.base + '次数', stats.experiments, 'experiments'],
    [BookOpen, '待精读文献', stats.waiting, 'papers?status=待精读'],
    [NotebookPen, '写作总字数', stats.words, 'writing'],
  ]
  let before = 0
  const topic = (t) => go('/papers?topic=' + encodeURIComponent(t))
  return (
    <>
      <Header title="研究总览">
        <button onClick={() => open('/experiments/new')}>
          <PenLine />
          {n.create}
        </button>
        <button className="primary" onClick={() => open('/papers/new')}>
          <Plus />
          添加文献
        </button>
      </Header>
      <section className="banner">
        <div className="row">
          <span className="eyebrow">
            <FolderOpen />
            当前课题
          </span>
          {p.stage && <span className="pill">{p.stage}</span>}
        </div>
        <h1>{p.name}</h1>
        {p.direction && <div>{p.direction}</div>}
        {p.keywords && (
          <div className="row tags">
            {words(p.keywords).map((t, i) => (
              <span key={i}>{t}</span>
            ))}
          </div>
        )}
        <button className="link" onClick={() => go('/settings')}>
          <Edit3 />
          编辑课题
        </button>
      </section>
      <section className="stats">
        {cards.map(([Icon, label, value, path]: any, i) => (
          <button
            key={label}
            className={'panel stat stat' + i}
            onClick={() => go('/' + path + '#reset')}
          >
            <div>
              <Icon />
            </div>
            <span>
              {label}
              <strong>{value.toLocaleString()}</strong>
            </span>
            <ChevronRight />
          </button>
        ))}
      </section>
      <div className="middle">
        <section className="panel">
          <div className="bar">
            <h2>近期{n.base}</h2>
            <button className="link muted" onClick={() => go('/experiments#reset')}>
              查看全部
              <ChevronRight />
            </button>
          </div>
          {es.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>编号</th>
                    <th>日期</th>
                    <th>关键输入</th>
                    <th>结果标签</th>
                    <th>简短结论</th>
                  </tr>
                </thead>
                <tbody>
                  {es.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <button className="link" onClick={() => open('/experiments/' + e.id)}>
                          {numberOf(e.no)}
                        </button>
                      </td>
                      <td>{e.date}</td>
                      <td className="clip">{values(e, s.fields, 'input') || e.conditions || '—'}</td>
                      <td>{e.tag ? <span className="pill">{e.tag}</span> : '—'}</td>
                      <td className="clip">{e.result || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              icon={ClipboardList}
              text={'还没有' + n.name}
              action={n.name === '实验记录' ? '创建研究记录' : n.create}
              onClick={() => open('/experiments/new')}
            />
          )}
          {(es[0]?.issue || upcoming || es[0]?.next || evidence.length > 0) && (
            <div className="followup">
              {es[0]?.issue && (
                <div>
                  <small>上次问题</small>
                  <button
                    title={es[0].issue}
                    className="link"
                    onClick={() => open('/experiments/' + es[0].id)}
                  >
                    {es[0].issue}
                  </button>
                </div>
              )}
              {(upcoming || es[0]?.next) && (
                <div>
                  <small>下一步</small>
                  <button className="link" onClick={() => go('/experiments#reset')}>
                    {upcoming?.title || es[0].next}
                  </button>
                </div>
              )}
              {!!evidence.length && (
                <div>
                  <small>依据文献</small>
                  <button
                    className="link"
                    title={evidence[0].title}
                    onClick={() => open('/papers/' + evidence[0].id)}
                  >
                    {evidence[0].title}
                    {evidence.length > 1 ? ' 等 ' + evidence.length + ' 篇' : ''}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
        <section className="panel">
          <div className="bar">
            <h2>文献主题分布</h2>
          </div>
          <div className="donutWrap">
            <div className="donut">
              <svg viewBox="0 0 120 120">
                <circle cx="60" cy="60" r="49" fill="none" stroke="#edf1fa" strokeWidth="13" />
                {stats.topics.map(([key, v], i) => {
                  let offset = before
                  const len = (v / stats.papers) * 100
                  before += len
                  return (
                    <circle
                      key={key}
                      role="button"
                      aria-label={key}
                      onClick={() => topic(key)}
                      cx="60"
                      cy="60"
                      r="49"
                      pathLength="100"
                      fill="none"
                      stroke={colors[i % colors.length]}
                      strokeWidth="13"
                      strokeDasharray={Math.max(len * 0.92, len - 0.7) + ' 100'}
                      strokeDashoffset={-offset}
                    >
                      <title>
                        {key} · {v}
                      </title>
                    </circle>
                  )
                })}
              </svg>
              <b>{stats.papers}</b>
              <small>文献总数</small>
            </div>
            <div className="legend">
              {stats.topics.map(([key, v], i) => (
                <button key={key} className="link" onClick={() => topic(key)}>
                  <i style={{ background: colors[i % colors.length] }} />
                  {key}
                  <b>{v}</b>
                </button>
              ))}
              {!ps.length && <small>添加文献后显示主题分布</small>}
            </div>
          </div>
        </section>
      </div>
      <section className="panel">
        <div className="bar">
          <h2>近期文献</h2>
          <button className="link muted" onClick={() => go('/papers#reset')}>
            查看全部
            <ChevronRight />
          </button>
        </div>
        {ps.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>阅读状态</th>
                  <th>文献标题</th>
                  <th>主主题</th>
                  <th>原文</th>
                </tr>
              </thead>
              <tbody>
                {ps.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Status value={a.status} />
                    </td>
                    <td className="long">
                      <button className="link title" onClick={() => open('/papers/' + a.id)}>
                        {a.title}
                      </button>
                    </td>
                    <td>{a.topic || '未分类'}</td>
                    <td>
                      <button
                        className="link"
                        onClick={() => open('/papers/' + a.id + (a.pdfId ? '/read' : ''))}
                      >
                        {a.pdfId ? '阅读全文' : '上传原文'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            text="文献库还是空的"
            icon={LibraryBig}
            action="添加第一篇文献"
            onClick={() => open('/papers/new')}
          />
        )}
      </section>
      {!s.docs.length && (
        <button className="link mt" onClick={() => go('/writing')}>
          <PenLine />
          开始写作
          <ArrowUpRight />
        </button>
      )}
    </>
  )
}
