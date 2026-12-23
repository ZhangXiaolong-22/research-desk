export const uid = () => crypto.randomUUID()
export const numberOf = (n) => 'EXP-' + String(n).padStart(3, '0')
export const normalizeDOI = (s) =>
  String(s ?? '')
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '')
    .trim()
    .toLowerCase()
export const words = (s) =>
  String(s || '')
    .split(/[,，;；\n]/)
    .map((t) => t.trim())
    .filter(Boolean)

export const distinct = (arr) => {
  const seen = new Set()
  return arr.filter((s) => !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()))
}
export const blank = (x) => x == null || x === '' || (Array.isArray(x) && !x.length)
export const display = (x) =>
  blank(x)
    ? '未记录'
    : Array.isArray(x)
      ? x.join('、')
      : typeof x === 'boolean'
        ? x
          ? '是'
          : '否'
        : String(x)
export function fieldText(f, d) {
  const v = d.values?.[f.id]
  return display(v) + (!blank(v) && (d.units?.[f.id] ?? f.unit) ? ' ' + (d.units?.[f.id] ?? f.unit) : '')
}
export function delta(f, b, a) {
  const x = b?.values?.[f.id],
    y = a.values?.[f.id]
  if (f.type !== '数字' || blank(x) || blank(y)) return ''
  if (
    (b.units?.[f.id] ?? f.unit) !== (a.units?.[f.id] ?? f.unit) ||
    (b.basis?.[f.id] ?? '') !== (a.basis?.[f.id] ?? '')
  )
    return '单位或口径不同'
  if (!Number.isFinite(+x) || !Number.isFinite(+y)) return '不可比较'
  const n = +(+y - +x).toPrecision(12)
  return (n > 0 ? '+' : '') + n
}
export function convert(f, v) {
  if (blank(v)) return ''
  const s = display(v)
  if (f.type === '数字') return Number.isFinite(+s) && s.trim() ? +s : null
  if (f.type === '日期')
    return /^\d{4}-\d\d-\d\d$/.test(s) &&
      !isNaN(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s
      ? s
      : null
  if (f.type === '布尔值')
    return ['是', '否', 'true', 'false', '0', '1'].includes(s) ? ['是', 'true', '1'].includes(s) : null
  if (f.type === '单选') return words(f.options).includes(s) ? s : null
  if (f.type === '多选') {
    const arr = Array.isArray(v) ? v : words(s)
    return arr.every((t) => words(f.options).includes(t)) ? arr : null
  }
  return s
}
export function walk(node, cb) {
  if (!node) return
  cb(node)
  node.content?.forEach((n) => walk(n, cb))
}
export function count(content) {
  let s = ''
  walk(content, (n) => {
    if (n.type === 'text') s += n.text
    else if (n.type === 'result') s += ' ' + n.attrs.data.rows.flat().join(' ')
    else if (n.type !== 'cite') s += ' '
  })
  return s.match(/\p{Script=Han}|[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+|\.\d+)*/gu)?.length || 0
}
export const docCount = (doc) => doc.chapters.reduce((s, c) => s + count(c.content), 0)
export function bibliography(doc) {
  const refs = new Map()
  doc.chapters.forEach((c) =>
    walk(c.content, (n) => {
      if (n.type === 'cite') {
        const d = n.attrs.data
        if (!refs.has(d.paperId)) refs.set(d.paperId, { ...d, num: refs.size + 1 })
      }
    }),
  )
  return refs
}
export function reference(p) {
  return [
    p.authors,
    p.title,
    p.journal,
    [p.year, p.volume].filter(Boolean).join(', '),
    p.doi ? 'DOI ' + p.doi : '',
  ]
    .filter(Boolean)
    .join('. ')
}
export function citation(p, page = '', extra = {}) {
  const { id, title, authors, year, journal, volume, doi, version, pdfId } = p
  return { paperId: id, title, authors, year, journal, volume, doi, version, pdfId, page, ...extra }
}
export const resultRows = (e, fields) =>
  [
    ['goal', '目标', e.goal],
    ['conditions', '固定条件', e.conditions],
    ...fields
      .filter((f) => f.scope !== 'paper' && (!f.archived || !blank(e.values?.[f.id])))
      .map((f) => [f.id, f.name, fieldText(f, e)]),
    ['process', '过程', e.process],
    ['result', '结果', e.result],
    ['issue', '问题', e.issue],
    ['improve', '改进建议', e.improve],
    ['next', '下一步计划', e.next],
  ].map(([id, k, v]) => [id, k, display(v)])
export const snapshot = (e, fields, keys) => ({
  experimentId: e.id,
  no: e.no,
  version: e.version,
  keys,
  rows: resultRows(e, fields)
    .filter(([key]) => keys.includes(key))
    .map(([, k, v]) => [k, v]),
})
export function aggregate(papers, experiments, docs) {
  const ps = papers.filter((p) => !p.archived),
    es = experiments.filter((e) => !e.voided),
    topics = new Map()
  ps.forEach((p) => {
    let t = p.topic?.trim() || '未分类'
    topics.set(t, (topics.get(t) || 0) + 1)
  })
  return {
    papers: ps.length,
    experiments: es.length,
    waiting: ps.filter((p) => p.status !== '已读').length,
    words: docs.reduce((a, d) => a + docCount(d), 0),
    topics: [...topics].sort((a, b) => b[1] - a[1]),
  }
}
