import { useState } from 'react'
import { Header, api, download, web, useDesk } from './ui'
import { ShieldCheck, Download, FolderUp, DatabaseBackup, ArrowLeft } from 'lucide-react'
export default function Backup({ restore = false }) {
  const { s, n, tell, go } = useDesk(),
    [preview, show] = useState<any>(),
    [file, set] = useState<File>(),
    [replace, mode] = useState(false),
    [busy, wait] = useState(false),
    [err, error] = useState('')
  async function run(fn) {
    wait(true)
    error('')
    try {
      await fn()
    } catch (e: any) {
      error(e.message)
    } finally {
      wait(false)
    }
  }
  async function backup() {
    if (web) {
      download('课题备份-' + Date.now() + '.zip', await api('backup'))
      tell('已生成完整备份')
      return
    }
    const r = await fetch('/api/backup')
    if (!r.ok) throw Error((await r.json()).error)
    download('课题备份-' + Date.now() + '.zip', await r.blob())
    tell('已生成完整备份')
  }
  async function commit() {
    if (replace && !confirm('将自动备份当前库，然后替换。确定继续？')) return
    const v = await api('commit', { token: preview.token, replace, confirmed: replace })
    if (v.backup) alert('替换前的备份已保存至 ' + v.backup)
    if (web) {
      location.hash = '/overview'
      location.reload()
    } else location.replace('/overview')
  }
  const m = preview?.manifest
  return (
    <>
      <Header title={restore ? '导入备份' : '导出与备份'}>
        <button onClick={() => go(s.project ? (restore ? '/backup' : '/restore') : '/')}>
          <ArrowLeft />
          {s.project ? (restore ? '导出与备份' : '导入备份') : '返回创建课题'}
        </button>
      </Header>
      <section className="panel pad backup">
        <h2>
          <DatabaseBackup />
          {restore ? '恢复完整资料库' : '完整资料备份'}
        </h2>
        <p>
          {restore
            ? '请选取从本工作台导出的 ZIP。验证通过后才能恢复。'
            : '单个 ZIP 包含题录、回收站文献、原文版本、标注、已缓存译文、记录、计划、写作章节、引用、字段配置与检索方案。'}
        </p>
        <div className="hint">
          <ShieldCheck />
          备份可能包含未发表成果，请妥善保管。建议定期保存到另一块磁盘。
        </div>
        {web && (
          <p>
            资料只保存在当前浏览器。清除网站数据或换设备前，请下载完整备份。导入会新建独立副本，保留原资料库。
          </p>
        )}
        {!restore ? (
          <>
            <h3>{s.project.name}</h3>
            <p>
              文献 {s.stats.papers} 篇　{n.name} {s.stats.experiments} 条　文稿 {s.docs.length} 份　附件{' '}
              {s.files.length} 个
            </p>
            <button className="primary" disabled={busy} onClick={() => run(backup)}>
              <Download />
              {busy ? '正在校验…' : '下载完整备份'}
            </button>
          </>
        ) : m ? (
          <>
            <h3>{m.name}</h3>
            <p>{new Date(m.created).toLocaleString()} · 已检查文件大小、校验值和引用关系</p>
            <p>
              文献 {m.counts.papers}　记录 {m.counts.experiments}　文稿 {m.counts.documents}　附件{' '}
              {m.counts.files}　标注 {m.counts.marks}　译文 {m.counts.translations || 0} 段　计划{' '}
              {m.counts.plans}
            </p>
            <p>{preview.conflict ? '当前库已有资料。将切换到独立副本，原库保留在 ' + s.dir : '当前库为空'}</p>
            {!web && preview.conflict && (
              <label className="checkRow">
                <input type="checkbox" checked={replace} onChange={(e) => mode(e.target.checked)} />
                先自动备份，再替换当前库
              </label>
            )}
            <div className="row">
              <button
                onClick={() =>
                  run(async () => {
                    await api('cancel', { token: preview.token })
                    show(null)
                    set(undefined)
                  })
                }
              >
                取消
              </button>
              <button className="primary" disabled={busy} onClick={() => run(commit)}>
                {replace ? '确认替换' : '恢复到独立副本'}
              </button>
            </div>
          </>
        ) : (
          <div className="row">
            <input type="file" accept=".zip" onChange={(e) => set(e.target.files?.[0])} />
            <button
              className="primary"
              title="先选择 ZIP 备份"
              disabled={!file || busy}
              onClick={() => run(async () => show(await api('restore', {}, [file!])))}
            >
              <FolderUp />
              {busy ? '验证中…' : '验证备份'}
            </button>
          </div>
        )}
        {web && !restore && s.libraries.length > 1 && (
          <>
            <h3>切换资料库</h3>
            <p>切换前请保存正在编辑的内容。</p>
            {s.libraries
              .filter((v) => v.id !== s.library)
              .map((v) => (
                <div className="row" key={v.id}>
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api('switch', { id: v.id })
                        location.reload()
                      })
                    }
                  >
                    切换到 {v.name}
                  </button>
                  <small>{new Date(v.created).toLocaleString()}</small>
                </div>
              ))}
          </>
        )}
        {err && <p className="warning">{err}</p>}
      </section>
    </>
  )
}
