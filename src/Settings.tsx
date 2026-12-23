import { web } from './ui'
import { useState } from 'react'
import {
  ChevronUp,
  ChevronDown,
  ArrowRight,
  ShieldCheck,
  BookOpen,
  SlidersHorizontal,
  HardDrive,
  ChevronRight,
  Plus,
  FolderOpen,
} from 'lucide-react'
import { Field, useDesk, Header, Modal, Row } from './ui'
import { uid, convert, blank, words } from '../shared/logic'
export function Project({ initial = false }) {
  const { s, mutate, go, n } = useDesk(),
    [p, set] = useState<Row>(s.project || { name: '' }),
    [more, toggle] = useState(!initial),
    [busy, wait] = useState(false),
    [error, err] = useState('')
  const field = { obj: p, set }
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    wait(true)
    err('')
    try {
      if (!p.name.trim()) throw Error('请填写课题名称')
      const saved = await mutate('project', {
        ...p,
        name: p.name.trim(),
        recordName: p.recordName?.trim() || '实验记录',
      })
      if (initial) go('/overview', { replace: true })
      else set(saved)
    } catch (e: any) {
      err(e.message)
    } finally {
      wait(false)
    }
  }
  const form = (
    <form
      className="projectForm"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing && e.key === 'Enter') e.preventDefault()
      }}
      onSubmit={submit}
    >
      <div className={'gridForm ' + (initial ? 'one' : '')}>
        <Field
          {...field}
          label="课题名称"
          k="name"
          required
          maxLength={180}
          placeholder="请输入课题名称"
          autoFocus={initial}
        />
        <Field
          {...field}
          label={initial ? '研究方向（选填）' : '研究方向'}
          k="direction"
          placeholder="可填写多个方向，用逗号分隔"
        />
        {initial && (
          <button type="button" className="link muted" onClick={() => toggle(!more)}>
            {more ? <ChevronUp /> : <ChevronDown />}更多课题信息
          </button>
        )}
        {more && (
          <>
            <Field {...field} label="研究问题" k="question" area full placeholder="希望回答哪些问题？" />
            <Field {...field} label="关键词" k="keywords" placeholder="用逗号分隔" />
            <Field {...field} label="当前阶段" k="stage" placeholder="填写当前进展" />
            {!initial && <Field {...field} label="记录模块名称" k="recordName" maxLength={18} required />}
          </>
        )}
      </div>
      {error && <div className="warning">{error}</div>}
      <button className="primary" disabled={busy}>
        {busy ? '保存中…' : initial ? '创建课题' : '保存设置'}
        {initial && <ArrowRight />}
      </button>
    </form>
  )
  if (initial)
    return (
      <main className="welcome">
        <div className="intro">
          <section className="splash">
            <div className="brand">
              <img src={import.meta.env.BASE_URL + 'logo.svg'} />
              研迹<span>课题工作台</span>
            </div>
            <div className="pitch">
              <h1>把研究进展放在一起</h1>
              <p>整理文献、记录过程，写作时随时回到证据。</p>
            </div>
            <img className="art" src={import.meta.env.BASE_URL + 'desk.svg'} alt="" />
            <div className="inline local">
              <ShieldCheck />
              {web ? '免费网页版 · 无需注册' : '数据仅保存在这台电脑上'}
            </div>
          </section>
          <section className="setup">
            <h1>创建我的课题</h1>
            <p>只需填写课题名称，其他信息可随时修改。</p>
            {web && (
              <div className="hint">
                <ShieldCheck />{' '}
                资料仅保存在当前浏览器，不会同步到云端。请避免无痕模式，清除网站数据或换设备前请导出备份。
              </div>
            )}
            {form}
            <button className="link muted" onClick={() => go('/restore')}>
              <FolderOpen />
              从备份恢复
            </button>
          </section>
        </div>
      </main>
    )
  return (
    <>
      <Header title="课题设置" />
      <div className="settings">
        <section className="panel pad">
          <h2>课题资料</h2>
          <p>修改研究方向不会更改已有字段、资料和引用。</p>
          {form}
        </section>
        <aside className="stack">
          <section className="panel pad">
            <h2>工作台配置</h2>
            {[
              [BookOpen, '文献分析字段', '/settings/paper'],
              [SlidersHorizontal, n.base + '参数与结果', '/settings/input'],
              [BookOpen, '任务名称与章节', '/writing'],
              [SlidersHorizontal, '检索词组与方案', '/search'],
            ].map(([Icon, t, path]: any) => (
              <button className="config" key={t} onClick={() => go(path)}>
                <Icon />
                {t}
                <ChevronRight />
              </button>
            ))}
          </section>
          <section className="panel pad">
            <h2>
              <HardDrive /> {web ? '浏览器存储' : '本机数据目录'}
            </h2>
            <p className="path">
              {web ? '资料保存在当前浏览器，清除网站数据会删除本地资料，请定期备份。' : s.dir}
            </p>
            <button onClick={() => go('/backup')}>导出与备份</button>
          </section>
        </aside>
      </div>
    </>
  )
}
const scopes = { paper: '文献分析', input: '参数与条件', output: '结果指标' }
export function Manage({ scope = 'paper', close }: any) {
  const { s, mutate } = useDesk(),
    [tab, choose] = useState(scope),
    [list, set] = useState<Row[]>(s.fields)
  const update = (id, data) => set(list.map((f) => (f.id === id ? { ...f, ...data } : f)))
  const subset = list.filter((f) => f.scope === tab)
  function move(f, by) {
    const a = list.indexOf(f),
      b = list.indexOf(subset[subset.indexOf(f) + by]),
      next = [...list]
    if (b < 0) return
    next[a] = list[b]
    next[b] = f
    set(next)
  }
  function add(name = '') {
    set([...list, { id: uid(), scope: tab, type: '文本', name, visible: true, filter: true }])
  }
  const errors = list.flatMap((f) => {
    const old = s.fields.find((a) => a.id === f.id)
    if (!old || (old.type === f.type && old.options === f.options)) return []
    return (f.scope === 'paper' ? s.papers : [...s.experiments, ...s.plans])
      .filter((r) => !blank(r.values?.[f.id]) && convert(f, r.values[f.id]) === null)
      .map((r) => f.name + ' · ' + (r.title || '登记序号 ' + r.no) + '（' + r.values[f.id] + '）')
  })
  return (
    <Modal
      wide
      title="管理字段"
      dirty={list !== s.fields}
      onClose={close}
      disabled={errors.length ? '有无法转换的记录' : ''}
      onSave={async () => {
        if (
          list.some(
            (f) =>
              !f.archived &&
              (!f.name.trim() || (['单选', '多选'].includes(f.type) && !words(f.options).length)),
          )
        )
          throw Error('字段名和选项不能为空')
        await mutate('fields', { fields: list })
        close()
      }}
    >
      <div className="tabs">
        {Object.entries(scopes).map(([key, v]) => (
          <button type="button" key={key} className={tab === key ? 'active' : ''} onClick={() => choose(key)}>
            {v}
          </button>
        ))}
      </div>
      <p>排序会同步到列表和对比。归档保留历史值，修改单位不会换算旧记录。</p>
      {subset.map((f, i) => (
        <div key={f.id} className="fieldRow">
          <input
            aria-label="字段名"
            value={f.name}
            placeholder="字段名称"
            disabled={f.archived}
            onChange={(e) => update(f.id, { name: e.target.value })}
          />
          <select
            aria-label="字段类型"
            value={f.type}
            disabled={f.archived}
            onChange={(e) => update(f.id, { type: e.target.value })}
          >
            {['文本', '数字', '单选', '多选', '日期', '布尔值'].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          {f.type === '数字' ? (
            <input
              value={f.unit || ''}
              placeholder="单位"
              onChange={(e) => update(f.id, { unit: e.target.value })}
            />
          ) : ['单选', '多选'].includes(f.type) ? (
            <input
              placeholder="选项，逗号分隔"
              value={f.options || ''}
              onChange={(e) => update(f.id, { options: e.target.value })}
            />
          ) : (
            <span />
          )}
          <label>
            <input
              type="checkbox"
              checked={f.visible}
              onChange={(e) => update(f.id, { visible: e.target.checked })}
            />
            列表
          </label>
          <label>
            <input
              type="checkbox"
              checked={f.filter}
              onChange={(e) => update(f.id, { filter: e.target.checked })}
            />
            筛选
          </label>
          <div className="inline">
            {[
              [-1, ChevronUp, '上移'],
              [1, ChevronDown, '下移'],
            ].map(([by, Icon, title]: any) => (
              <button
                className="icon"
                title={title}
                type="button"
                key={title}
                onClick={() => move(f, by)}
                disabled={!subset[i + by]}
              >
                <Icon />
              </button>
            ))}
            <button
              type="button"
              className="link"
              onClick={() =>
                f.version ? update(f.id, { archived: !f.archived }) : set(list.filter((a) => a !== f))
              }
            >
              {f.version ? (f.archived ? '恢复' : '归档') : '移除'}
            </button>
          </div>
        </div>
      ))}
      <div className="row mt">
        <button type="button" onClick={() => add()}>
          <Plus />
          新增字段
        </button>
        {tab === 'paper' &&
          ['技术路线', '创新点', '研究局限', '应用方向', '写作素材', '个人笔记']
            .filter((t) => !subset.some((f) => f.name === t))
            .map((t) => (
              <button key={t} className="link" type="button" onClick={() => add(t)}>
                + {t}
              </button>
            ))}
      </div>
      {!!errors.length && (
        <div className="warning">
          无法转换 {errors.length} 条，请先修正或保留原类型。{errors.join('、')}
        </div>
      )}
    </Modal>
  )
}
