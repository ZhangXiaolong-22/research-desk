import { useState } from 'react'
import { Header, useDesk, Modal, Pager, Row, preference, remember } from './ui'
import { words, distinct, uid } from '../shared/logic'
import { generate } from '../shared/search'
import { Trash2, Plus, Copy, ExternalLink, Save, ArrowUp, ArrowDown } from 'lucide-react'
const targets = ['谷歌学术', 'Web of Science', '中国知网']
const links = [
  'https://scholar.google.com/scholar?q=',
  'https://www.webofscience.com/wos/woscc/advanced-search',
  'https://www.cnki.net/',
]
const group = () => ({ id: uid(), enabled: true, name: '', zh: '', en: '' })
const blank = () => ({ groups: [group()], target: 0, lang: 'auto', drafts: {}, name: '' })
export default function Search() {
  const { s, mutate, tell } = useDesk(),
    key = 'search'
  const [v, set] = useState<Row>(() => s.schemes.find((a) => a.id === preference(s, key)) || blank()),
    [page, jump] = useState(1),
    [chosen, select] = useState<string[] | null>(null),
    [dirty, flag] = useState(false),
    [manual, copyManually] = useState('')
  const { target, groups, drafts } = v
  function load(a) {
    set(a)
    flag(false)
    jump(1)
    remember(s, key, a.id || '')
  }
  function change(d) {
    flag(true)
    set({ ...v, ...d })
    jump(1)
  }
  function update(i, d) {
    change({ groups: groups.map((a, j) => (i === j ? { ...a, ...d } : a)) })
  }
  function move(i, by) {
    let next = [...groups]
    next.splice(i + by, 0, ...next.splice(i, 1))
    change({ groups: next })
  }
  const candidates = distinct(
    [
      s.project.direction,
      s.project.keywords,
      ...s.papers.filter((p) => !p.archived).flatMap((p) => [p.keywords, p.tags]),
    ].flatMap(words),
  )
  let gen: any = { value: '', total: 0, queries: [] },
    error = ''
  try {
    gen = generate(groups, target, v.lang, (page - 1) * 8)
  } catch (e: any) {
    error = e.message
  }
  const draft = drafts[target],
    value = draft?.value ?? gen.value
  async function copy(str) {
    try {
      await navigator.clipboard.writeText(str)
      tell('已复制检索式')
    } catch {
      copyManually(str)
    }
  }
  async function save(asNew = false) {
    const name = prompt('方案名称', v.name || '')
    if (!name?.trim()) return
    try {
      load(await mutate('scheme', { ...v, ...(asNew && { id: null, version: 0 }), name }))
    } catch (e: any) {
      tell(e.message)
    }
  }
  const blocked = error || (!gen.total ? '请先启用非空词组' : !value.trim() ? '请输入检索式' : '')
  return (
    <>
      <Header title="检索式生成器">
        <select
          aria-label="已保存方案"
          value={v.id || ''}
          onChange={(e) => {
            if (!dirty || confirm('放弃未保存的修改？'))
              load(s.schemes.find((a) => a.id === e.target.value) || blank())
          }}
        >
          <option value="">新建方案</option>
          {s.schemes.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        {v.id && (
          <button
            onClick={async () => {
              if (confirm('确定删除方案？')) {
                await mutate('scheme', { ...v, deleted: true })
                load(blank())
              }
            }}
          >
            删除方案
          </button>
        )}
      </Header>
      <section className="panel pad searchPanel">
        <div className="tabs">
          {targets.map((t, i) => (
            <button
              key={t}
              className={target === i ? 'active' : ''}
              onClick={() => change({ target: i })}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="row between">
          <p>
            {
              [
                '优先逐条使用短查询。紧凑草稿中的复杂分组请在入口核对。',
                '适用于 Web of Science 核心合集高级检索，请粘贴查询。',
                '请复制到中国知网专业检索入口，按实际语法修订。',
              ][target]
            }
          </p>
          <select
            aria-label="检索语言"
            value={v.lang || 'auto'}
            onChange={(e) => change({ lang: e.target.value })}
          >
            <option value="auto">自动选择语言</option>
            <option value="zh">优先中文</option>
            <option value="en">优先英文</option>
          </select>
        </div>
        <div className="groupRow headings">
          <span>启用</span>
          <span>词组名</span>
          <span>中文关键词</span>
          <span>英文关键词</span>
          <span>操作</span>
        </div>
        {groups.map((g, i) => (
          <div key={g.id} className="groupRow">
            <input
              type="checkbox"
              aria-label={'启用词组' + (i + 1)}
              checked={g.enabled}
              onChange={(e) => update(i, { enabled: e.target.checked })}
            />
            <input
              value={g.name || ''}
              placeholder={'词组 ' + (i + 1)}
              onChange={(e) => update(i, { name: e.target.value })}
            />
            {['zh', 'en'].map((k, j) => (
              <textarea
                key={k}
                rows={2}
                placeholder={(j ? '英文' : '中文') + '关键词，用逗号分隔'}
                value={g[k] || ''}
                onChange={(e) => update(i, { [k]: e.target.value })}
              />
            ))}
            <div className="inline">
              <button className="icon" title="上移" disabled={!i} onClick={() => move(i, -1)}>
                <ArrowUp />
              </button>
              <button
                className="icon"
                title="下移"
                disabled={i === groups.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown />
              </button>
              <button
                className="icon"
                title="删除词组"
                onClick={() => change({ groups: groups.filter((a) => a !== g) })}
              >
                <Trash2 />
              </button>
            </div>
          </div>
        ))}
        <div className="row mt">
          <button onClick={() => change({ groups: [...groups, group()] })}>
            <Plus />
            新增词组
          </button>
          <button onClick={() => select([])}>载入课题词组</button>
          <button className="primary" onClick={() => save()}>
            <Save />
            保存方案
          </button>
          {v.id && <button onClick={() => save(true)}>另存为</button>}
          <button
            className="link muted"
            onClick={() => {
              if (!dirty || confirm('放弃修改，重置为新方案？')) load(blank())
            }}
          >
            重置
          </button>
          {dirty && <small>未保存</small>}
        </div>
        <h3>{target === 0 ? '紧凑草稿' : '检索式'} · 可手动编辑</h3>
        {error && <p className="warning">{error}</p>}
        {!error && !gen.total && draft && (
          <p className="hint">没有启用的非空词组。已保留修订草稿，启用词组后可复制。</p>
        )}
        {draft && draft.base !== gen.value && (
          <div className="hint">
            词组已改变，已保留人工修订。<p>{gen.value}</p>
            <button onClick={() => change({ drafts: { ...drafts, [target]: null } })}>
              按新词组重新生成
            </button>
          </div>
        )}
        <textarea
          className="expression"
          rows={3}
          placeholder="启用词组并填写关键词后生成检索式"
          aria-label="检索式"
          value={value}
          onChange={(e) =>
            change({ drafts: { ...drafts, [target]: { base: gen.value, value: e.target.value } } })
          }
        />
        <div className="row mt">
          <button className="primary" title={blocked} disabled={!!blocked} onClick={() => copy(value)}>
            <Copy />
            复制检索式
          </button>
          <button
            title={blocked}
            disabled={!!blocked}
            onClick={() =>
              window.open(
                links[target] + (target === 0 ? encodeURIComponent(value) : ''),
                '_blank',
                'noopener,noreferrer',
              )
            }
          >
            <ExternalLink />
            打开目标库
          </button>
          {draft && (
            <button className="link" onClick={() => change({ drafts: { ...drafts, [target]: null } })}>
              恢复生成结果
            </button>
          )}
        </div>
        {target === 0 && gen.total > 0 && (
          <>
            <h3>短查询组合 · {gen.total} 条</h3>
            {gen.total > 8 && <small>可在上方移除部分关键词或停用词组以缩减组合。</small>}
            {gen.queries.map((t, i) => (
              <div key={i} className="row between checkRow">
                <span>{t}</span>
                <button className="link" onClick={() => copy(t)}>
                  复制
                </button>
              </div>
            ))}
            {gen.total > 8 && <Pager page={page} set={jump} total={gen.total} size={8} />}
          </>
        )}
      </section>
      {chosen && (
        <Modal
          title="选择课题候选词"
          onClose={() => select(null)}
          disabled={!chosen.length ? '请先选择候选词' : ''}
          onSave={() => {
            change({
              groups: [
                ...groups.filter((g) => g.name || g.zh || g.en),
                ...chosen.map((t) => ({ ...group(), [/\p{Script=Han}/u.test(t) ? 'zh' : 'en']: t })),
              ],
            })
            select(null)
          }}
        >
          {!candidates.length && <p>尚未填写研究方向、关键词或文献标签，可以直接手动输入。</p>}
          {candidates.map((t) => (
            <label key={t} className="checkRow">
              <input
                type="checkbox"
                checked={chosen.includes(t)}
                onChange={(e) =>
                  select(e.target.checked ? [...chosen, t] : chosen.filter((a) => a !== t))
                }
              />
              {t}
            </label>
          ))}
        </Modal>
      )}
      {manual && (
        <Modal title="剪贴板不可用，请按 Ctrl+C 复制" onClose={() => copyManually('')}>
          <textarea
            className="full"
            readOnly
            ref={(el) => {
              if (el) setTimeout(() => el.select(), 50)
            }}
            value={manual}
          />
        </Modal>
      )}
    </>
  )
}
