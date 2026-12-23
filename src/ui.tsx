import { useContext, createContext, useState, useEffect, useRef } from 'react'
import { X, ChevronLeft, ChevronRight, Plus, ArrowRight, Inbox } from 'lucide-react'
import { display, words, fieldText } from '../shared/logic'
export type Row = Record<string, any>
export const AppContext = createContext<any>(null)
export const useDesk = () => useContext(AppContext)
export const paperSources = (s) => s.papers.concat(s.trashedPapers || [])
export function naming(name = '实验记录') {
  const base = name.replace(/记录$/, '') || name
  return {
    name,
    base,
    create: name === '实验记录' ? '记录实验' : '新建' + name,
    plan: '下次' + base,
    convert: '转为' + base,
  }
}
export const today = () => {
  const d = new Date()
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
export const web = import.meta.env.MODE === 'web'
const urls = new Map<string, string>()
export const fileUrl = (id) => (web ? urls.get(id) || '' : '/api/file/' + id)
export async function api(url, data?: any, files: File[] = [], signal?: AbortSignal) {
  if (import.meta.env.MODE === 'web')
    return (await import('../web/client.js')).request(url, data, files, signal, urls)
  let body: any,
    headers: any = { 'x-desk': 'local', 'x-library': window['deskId'] || '' }
  if (files.length) {
    body = new FormData()
    body.append('json', JSON.stringify(data))
    files.forEach((f) => body.append('file', f))
  } else if (data) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(data)
  }
  const r = await fetch('/api/' + url, { method: data ? 'POST' : 'GET', body, headers, signal })
  const v = await r.json()
  if (!r.ok) throw Object.assign(new Error(v.error || '请求失败'), { status: r.status })
  return v
}
export function preference(s, k) {
  return localStorage.getItem(s.library + ':' + k) ?? s.project.preferences?.[k] ?? null
}
export function remember(s, k, value) {
  localStorage.setItem(s.library + ':' + k, value)
  return api('action/preference', { key: k, value, _project: s.project.id }).catch(() => {})
}
export function download(name, blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
export function csv(name, rows) {
  const s = rows
    .map((row) =>
      row
        .map((v) => {
          const t = String(v ?? '')
          return '"' + (/^[\s]*[=+@-]/.test(t) ? "'" : '') + t.replaceAll('"', '""') + '"'
        })
        .join(','),
    )
    .join('\r\n')
  download(name + '.csv', new Blob(['\uFEFF' + s], { type: 'text/csv;charset=utf-8' }))
}
export function Header({ title, children }: any) {
  return (
    <header className="pageTitle">
      <h1>{title}</h1>
      <div className="row">{children}</div>
    </header>
  )
}
export function Empty({ text, action, onClick, icon: Icon = Inbox }: any) {
  return (
    <div className="empty">
      <Icon size={33} strokeWidth={1.45} />
      <span>{text}</span>
      {action && (
        <button className="link" onClick={onClick}>
          {action}
          <ArrowRight size={14} />
        </button>
      )}
    </div>
  )
}
export function Modal({
  title,
  children,
  onClose,
  onSave,
  label = '保存',
  destructive = false,
  wide = false,
  dirty = false,
  disabled = '',
  footer = null,
}: any) {
  const ref = useRef<HTMLDialogElement>(null),
    [busy, setBusy] = useState(false),
    [error, setErr] = useState('')
  useEffect(() => {
    const el = ref.current!,
      old = document.activeElement as HTMLElement
    el.showModal()
    el.querySelector<HTMLElement>('[data-first]')?.focus()
    return () => {
      el.close()
      old?.focus()
    }
  }, [])
  function exit() {
    if (!busy && (!dirty || confirm('有尚未保存的修改，确定放弃吗？'))) onClose()
  }
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        exit()
      }}
      className={wide ? 'wide' : ''}
    >
      <form
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
        }}
        onSubmit={async (e) => {
          e.preventDefault()
          e.stopPropagation()
          if (!onSave || busy || disabled) return
          setBusy(true)
          setErr('')
          try {
            await onSave()
          } catch (err: any) {
            setErr(err.message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="modalHead">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="关闭" onClick={exit}>
            <X />
          </button>
        </div>
        <div className="modalBody">{children}</div>
        {error && (
          <div role="alert" className="warning">
            {error}，请重试。
          </div>
        )}
        {(onSave || footer) && (
          <div className="modalFoot">
            {footer}
            {onSave && (
              <>
                <button type="button" data-first={destructive ? '' : undefined} onClick={exit}>
                  取消
                </button>
                <button
                  className={destructive ? 'deleteConfirm' : 'primary'}
                  disabled={busy || !!disabled}
                  title={disabled}
                  type="submit"
                >
                  {busy ? (destructive ? '删除中…' : '保存中…') : label}
                </button>
              </>
            )}
          </div>
        )}
      </form>
    </dialog>
  )
}
export function Field({
  label,
  obj,
  set,
  k,
  area = false,
  full = false,
  options,
  empty = '请选择',
  ...props
}: any) {
  const a = { value: obj[k] ?? '', onChange: (e) => set({ ...obj, [k]: e.target.value }), ...props }
  return (
    <label className={'field ' + (full ? 'span' : '')}>
      <span>
        {label}
        {props.required && <b className="req"> *</b>}
      </span>
      {options ? (
        <select {...a}>
          {empty && <option value="">{empty}</option>}
          {options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : area ? (
        <textarea rows={3} {...a} />
      ) : (
        <input {...a} />
      )}
    </label>
  )
}
export function FieldValues({ d, set, scope, baseline }: any) {
  const { s } = useDesk()
  return s.fields
    .filter((f) => !f.archived && f.scope === scope)
    .map((f) => {
      const v = d.values?.[f.id] ?? '',
        u = d.units?.[f.id] ?? f.unit ?? '',
        choices = words(f.options)
      function assign(next) {
        if (f.type === '布尔值' && next !== '') next = next === '是'
        set({ ...d, values: { ...d.values, [f.id]: next }, units: { ...d.units, [f.id]: u } })
      }
      const input = {
        value: typeof v === 'boolean' ? display(v) : String(v),
        onChange: (e) => assign(e.target.value),
      }
      return (
        <div className="field" key={f.id}>
          <label htmlFor={f.id}>{f.name}</label>
          {f.type === '多选' ? (
            <div className="row">
              {choices.map((c) => (
                <label key={c}>
                  <input
                    type="checkbox"
                    checked={Array.isArray(v) && v.includes(c)}
                    onChange={(e) => assign(e.target.checked ? [...v, c] : v.filter((a) => a !== c))}
                  />
                  {c}
                </label>
              ))}
            </div>
          ) : ['单选', '布尔值'].includes(f.type) ? (
            <select id={f.id} {...input}>
              <option value="">未记录</option>
              {(f.type === '单选' ? choices : ['是', '否']).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          ) : f.type === '文本' ? (
            <textarea rows={2} id={f.id} {...input} />
          ) : f.type === '日期' ? (
            <input type="date" id={f.id} {...input} />
          ) : (
            <div className="inline">
              <input
                id={f.id}
                type="number"
                step="any"
                value={v}
                onChange={(e) => assign(e.target.value === '' ? '' : +e.target.value)}
              />
              <input
                style={{ width: 78 }}
                aria-label={f.name + '单位'}
                value={u}
                placeholder="单位"
                onChange={(e) => set({ ...d, units: { ...d.units, [f.id]: e.target.value } })}
              />
              <input
                style={{ width: 80 }}
                aria-label={f.name + '口径'}
                value={d.basis?.[f.id] || ''}
                placeholder="口径"
                onChange={(e) => set({ ...d, basis: { ...d.basis, [f.id]: e.target.value } })}
              />
            </div>
          )}
          {baseline && fieldText(f, baseline) !== fieldText(f, d) && (
            <small className="blue">
              {fieldText(f, baseline)} → {fieldText(f, d)} {difference(f, baseline, d)}
            </small>
          )}
        </div>
      )
    })
}
import { delta } from '../shared/logic'
export function difference(f, b, a) {
  const n = delta(f, b, a)
  return n ? '（' + n + '）' : ''
}
export function Status({ value }: any) {
  return (
    <span className={'status ' + (value === '已读' ? 'green' : value === '未读' ? 'yellow' : '')}>
      <i />
      {value || '未标记'}
    </span>
  )
}
export function Pager({ page, set, total, size = 10 }: any) {
  const max = Math.max(1, Math.ceil(total / size))
  return (
    <div className="pager">
      <span>共 {total} 条</span>
      <button
        className="icon"
        title={page <= 1 ? '已是第一页' : '上一页'}
        disabled={page <= 1}
        onClick={() => set(page - 1)}
      >
        <ChevronLeft />
      </button>
      {page} / {max}
      <button
        className="icon"
        title={page >= max ? '已是最后一页' : '下一页'}
        disabled={page >= max}
        onClick={() => set(page + 1)}
      >
        <ChevronRight />
      </button>
    </div>
  )
}
export function Add({ children, onClick }: any) {
  return (
    <button type="button" className="primary" onClick={onClick}>
      <Plus />
      {children}
    </button>
  )
}
export function Related({ id }: any) {
  const { s, go } = useDesk()
  const links = s.docs.flatMap((d) =>
    d.chapters
      .filter((c) => JSON.stringify(c.content).includes(id))
      .map((c) => (
        <button
          type="button"
          className="link"
          key={c.id}
          onClick={() => go('/writing/' + d.id + '?chapter=' + c.id)}
        >
          {d.name} · {c.title}
        </button>
      )),
  )
  return <div className="row">{links.length ? links : <small>尚未被章节引用</small>}</div>
}
