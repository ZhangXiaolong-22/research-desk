import { useState } from 'react'
import { Modal, api, useDesk, Field } from './ui'
import { words } from '../shared/logic'
export default function Zotero({ close }) {
  const { refresh } = useDesk(),
    [v, set] = useState<any>({ source: '本地库', duplicate: 'skip', decisions: {}, category: '' }),
    [batch, preview] = useState<any>(),
    [report, finish] = useState<any[]>()
  const merge = (o) => set({ ...v, ...o })
  const rows = batch?.list || [],
    include = rows
      .map((_r, i) => i)
      .filter((i) => !v.category || words(rows[i].p.categories).includes(v.category))
  async function submit() {
    if (!batch) {
      preview(
        await api(
          'zotero',
          { source: v.source, confirmed: v.confirmed },
          [v.db, v.storage].filter(Boolean),
        ),
      )
      return
    }
    const result = await api('commit', { ...v, token: batch.token, include })
    finish(result.report)
    await refresh()
  }
  function exit() {
    if (batch && !report) api('cancel', { token: batch.token }).catch(() => {})
    close()
  }
  const view = report || rows.filter((_r, i) => include.includes(i))
  return (
    <Modal
      wide
      title="从 Zotero 导入"
      onClose={exit}
      onSave={report ? null : submit}
      label={batch ? '确认导入' : '解析预览'}
    >
      {!batch ? (
        <>
          <p className="hint">
            请先关闭 Zotero，复制独立的一致快照。若有未合并的 WAL
            更改，请先重新准备副本。只读解析该副本，链接附件须另行补充。
          </p>
          <div className="gridForm">
            <Field obj={v} set={set} label="来源库名称（重复导入时保持一致）" k="source" required full />
            <label className="field">
              zotero.sqlite 副本
              <input
                type="file"
                required
                accept=".sqlite"
                onChange={(e) => merge({ db: e.target.files?.[0] })}
              />
            </label>
            <label className="field">
              storage 目录 ZIP（选填）
              <input
                type="file"
                accept=".zip"
                onChange={(e) => merge({ storage: e.target.files?.[0] })}
              />
            </label>
          </div>
          <label className="checkRow">
            <input type="checkbox" required onChange={(e) => merge({ confirmed: e.target.checked })} />
            已关闭 Zotero，确认副本为一致快照
          </label>
        </>
      ) : (
        <>
          <h3>
            {report ? '导入报告' : '解析预览'} · 数据版本 {batch.version}
          </h3>
          {!report && (
            <div className="row">
              <select value={v.category} onChange={(e) => merge({ category: e.target.value })}>
                <option value="">全部分类</option>
                {[...new Set<string>(rows.flatMap((r) => words(r.p.categories)))].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select value={v.duplicate} onChange={(e) => merge({ duplicate: e.target.value })}>
                <option value="skip">跳过重复</option>
                <option value="fill">仅补空字段</option>
              </select>
              <label>
                <input type="checkbox" onChange={(e) => merge({ metadata: e.target.checked })} />
                仅导入题录
              </label>
            </div>
          )}
          <p>
            {(report ? ['新增', '补充', '跳过', '失败'] : ['新增', '重复', '待判断', '失败'])
              .map((t) => t + ' ' + view.filter((r) => r.state === t).length)
              .join('　')}
            　{!report && '匹配 PDF ' + view.reduce((a, t) => a + t.matched, 0)}　待补附件{' '}
            {view.reduce((a, t) => a + (t.missing || 0), 0)}
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>题名</th>
                  <th>处理</th>
                  <th>分类 / 原因</th>
                </tr>
              </thead>
              <tbody>
                {view.map((r, i) => (
                  <tr key={i}>
                    <td className="long">{r.title || r.p?.title}</td>
                    <td>
                      {r.state}
                      {r.state === '待判断' && (
                        <select
                          value={v.decisions[include[i]] || 'skip'}
                          onChange={(e) =>
                            merge({ decisions: { ...v.decisions, [include[i]]: e.target.value } })
                          }
                        >
                          <option value="skip">跳过</option>
                          <option value="fill">补空字段</option>
                          <option value="new">另行新增</option>
                        </select>
                      )}
                    </td>
                    <td className="long">
                      {r.p?.categories} {r.reason} {r.att?.map((a) => a.reason || a.file).join('、')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  )
}
