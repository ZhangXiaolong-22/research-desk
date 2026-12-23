import React, { Suspense, lazy, useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BrowserRouter,
  HashRouter,
  Routes,
  Route,
  NavLink,
  Navigate,
  useNavigate,
  useLocation,
  useParams,
} from 'react-router-dom'
import {
  LayoutDashboard,
  LibraryBig,
  ClipboardList,
  NotebookPen,
  Search,
  Settings2,
  Download,
  Upload,
  HardDrive,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  CheckCircle2,
} from 'lucide-react'
import { web, api, AppContext, naming } from './ui'
import { Project, Manage } from './Settings'
import { Overview } from './Overview'
import { Library } from './Library'
import './style.css'
const Writing = lazy(() => import('./Writing')),
  SearchPage = lazy(() => import('./Search')),
  Backup = lazy(() => import('./Backup')),
  Reader = lazy(() => import('./Reader'))
function App() {
  const [s, set] = useState<any>(),
    [error, fail] = useState(''),
    [msg, show] = useState(''),
    [drawer, toggle] = useState(false),
    [collapsed, fold] = useState(false)
  const go = useNavigate(),
    loc = useLocation(),
    timer = useRef<any>(0),
    request = useRef(0)
  function tell(text) {
    show(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => show(''), 3600)
  }
  async function refresh() {
    const ticket = ++request.current
    const data = await api('state')
    if (ticket === request.current) {
      if (window['deskId'] && window['deskId'] !== data.library) {
        web ? location.reload() : location.replace('/overview')
        return data
      }
      window['deskId'] = data.library
      set(data)
      fail('')
    }
    return data
  }
  useEffect(() => {
    const reload = () =>
      refresh().catch((e) =>
        fail(
          web
            ? '无法读取浏览器资料，请允许网站存储并刷新。' + e.message
            : '无法连接本机服务，请检查服务后重试',
        ),
      )
    reload()
    window.addEventListener('focus', reload)
    window.addEventListener('online', reload)
    return () => {
      window.removeEventListener('focus', reload)
      window.removeEventListener('online', reload)
    }
  }, [])
  useEffect(() => {
    toggle(false)
  }, [loc.pathname])
  async function mutate(op, data, files = [], quiet = false) {
    const v = await api('action/' + op, { ...data, _project: s.project?.id }, files)
    await refresh()
    if (!quiet) tell('已保存')
    return v
  }
  const act = async (...args) => {
    try {
      return await (mutate as any)(...args)
    } catch (e: any) {
      tell(e.message)
      return false
    }
  }
  const close = (path) => {
    if (loc.state?.back) go(-1)
    else go(path, { replace: true })
  }
  const open = (path) => go(path, { state: { back: true } })
  const n = naming(s?.project?.recordName)
  const nav = [
    [LayoutDashboard, '研究总览', 'overview'],
    [LibraryBig, '文献库', 'papers'],
    [ClipboardList, n.name, 'experiments'],
    [NotebookPen, '写作任务', 'writing'],
    [Search, '检索式生成器', 'search'],
    [Settings2, '课题设置', 'settings'],
    [Download, '导出与备份', 'backup'],
    [Upload, '导入备份', 'restore'],
  ]
  const notice = error ? (
    <div className="toast error">
      {error}
      <button onClick={() => refresh().catch((e) => fail(web ? e.message : '请启动本机服务'))}>重试</button>
    </div>
  ) : msg ? (
    <div className="toast" role="status">
      <CheckCircle2 />
      {msg}
    </div>
  ) : null
  if (!s) return notice || <div className="empty">正在读取本机资料…</div>
  return (
    <AppContext.Provider value={{ s, mutate, act, refresh, go, open, close, n, tell }}>
      {notice}
      <Suspense fallback={<div className="empty">正在加载…</div>}>
        {!s.project ? (
          loc.pathname === '/restore' ? (
            <main className="workspace">
              <Backup restore />
            </main>
          ) : (
            <Project initial />
          )
        ) : (
          <div className={'app ' + (drawer ? 'drawer ' : '') + (collapsed ? 'collapsed' : '')}>
            <div className="mobilebar">
              <button className="icon" aria-label="菜单" onClick={() => toggle(true)}>
                <Menu />
              </button>
              <img src={import.meta.env.BASE_URL + 'logo.svg'} />
              {s.project.name}
            </div>
            {drawer && <div className="scrim" onClick={() => toggle(false)} />}
            <aside className="sidebar">
              <div className="brand">
                <img src={import.meta.env.BASE_URL + 'logo.svg'} />
                <div>
                  <strong title={s.project.name}>{s.project.name}</strong>
                  <small>研迹 · 课题工作台</small>
                </div>
              </div>
              <nav>
                {nav.map(([Icon, title, path]: any, i) => (
                  <React.Fragment key={path}>
                    {[0, 5].includes(i) && <div className="navlabel">{i ? '管理' : '工作区'}</div>}
                    <NavLink title={title} to={'/' + path}>
                      <Icon />
                      <span>{title}</span>
                    </NavLink>
                  </React.Fragment>
                ))}
              </nav>
              <div className="sidefoot">
                <HardDrive />
                <span>{web ? '浏览器存储' : '本机存储'}</span>
                <button className="icon" aria-label="收起或展开导航" onClick={() => fold(!collapsed)}>
                  {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
                </button>
              </div>
            </aside>
            <main className="workspace">
              <Routes>
                <Route path="/overview" element={<Overview />} />
                <Route path="/papers/:id?" element={<Library key="paper" paper />} />
                <Route path="/papers/:id/read" element={<Reader />} />
                <Route path="/experiments/:id?" element={<Library key="record" />} />
                <Route path="/settings" element={<Project />} />
                <Route
                  path="/settings/:scope"
                  element={
                    <>
                      <Project />
                      <SettingsFields close={() => close('/settings')} />
                    </>
                  }
                />
                <Route path="/writing/:documentId?" element={<Writing />} />
                <Route path="/search" element={<SearchPage />} />
                <Route path="/backup" element={<Backup />} />
                <Route path="/restore" element={<Backup restore />} />
                <Route path="*" element={<Navigate replace to="/overview" />} />
              </Routes>
            </main>
          </div>
        )}
      </Suspense>
    </AppContext.Provider>
  )
}
function SettingsFields({ close }) {
  const { scope } = useParams()
  return <Manage scope={scope} close={close} />
}
const Router = web ? HashRouter : BrowserRouter
createRoot(document.getElementById('root')!).render(
  <Router>
    <App />
  </Router>,
)
