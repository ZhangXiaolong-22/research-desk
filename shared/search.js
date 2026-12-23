import { words, distinct } from './logic.js'
export function concepts(groups, target, lang = 'auto') {
  const key = lang === 'auto' ? (target === 2 ? 'zh' : 'en') : lang
  return groups
    .filter((g) => g.enabled)
    .map((g) => {
      const terms = words(g[key])
      return distinct(terms.length ? terms : words(g[key === 'en' ? 'zh' : 'en']))
    })
    .filter((row) => row.length)
}
export function formatTerm(term, target) {
  if (
    /["'“”‘’()（）\\\[\]{}=<>*?~^|&!$#:%\x00-\x1f]/.test(term) ||
    /^(and|or|not|near|same|with)$/i.test(term) ||
    /^[-+]/.test(term)
  )
    throw Error('请检查特殊字符或保留运算符「' + term + '」')
  return target === 2 ? "SU='" + term + "'" : /\s/.test(term) ? '"' + term + '"' : term
}
export function generate(groups, target, lang = 'auto', offset = 0) {
  const rows = concepts(groups, target, lang).map((r) => r.map((t) => formatTerm(t, target)))
  if (!rows.length) return { value: '', total: 0, queries: [] }
  const value = rows
    .map((r) =>
      target === 1
        ? 'TS=(' + r.join(' OR ') + ')'
        : target === 0 && r.length === 1
          ? r[0]
          : '(' + r.join(' OR ') + ')',
    )
    .join(target === 0 ? ' ' : ' AND ')
  const total = target === 0 ? rows.reduce((v, r) => v * r.length, 1) : 1
  const queries = []
  if (target === 0)
    for (let i = offset; i < Math.min(total, offset + 8); i++) {
      let n = i
      queries.push(
        rows
          .slice()
          .reverse()
          .map((r) => {
            let t = r[n % r.length]
            n = Math.floor(n / r.length)
            return t
          })
          .reverse()
          .join(' '),
      )
    }
  return { value, total, queries }
}
