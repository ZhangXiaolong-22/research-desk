import { distinct, normalizeDOI, words } from './logic.js'

export const labels = {
  title: '题名',
  authors: '作者',
  year: '年份',
  journal: '期刊或会议',
  volume: '卷期页',
  doi: 'DOI',
  url: '链接',
  keywords: '关键词',
  topic: '主主题',
  tags: '个人标签',
  categories: '原始分类',
  abstract: '摘要',
}
function clean(s) {
  return String(s ?? '')
    .replace(/[\u0000\u200b\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, '')
    .replace(/ +([，、：；。！？）])/g, '$1')
    .replace(/([（，、：；]) +/g, '$1')
    .trim()
}

// PDF.js returns positioned fragments. Preserve line breaks, text size and margin numbers.
export function readPage(items, height = 0) {
  const lines = [],
    numbers = []
  let line = '',
    size = 0,
    prev = null
  function flush() {
    const text = clean(line)
    if (text) lines.push({ text, size })
    line = ''
    size = 0
    prev = null
  }
  for (const item of items) {
    if (typeof item.str !== 'string') continue
    const h = Math.abs(item.height) || 0,
      x = item.transform?.[4],
      y = item.transform?.[5]
    if (item.str.trim()) {
      if (height && (y > height * 0.87 || y < height * 0.11) && /^\d{1,6}$/.test(item.str.trim()))
        numbers.push(+item.str)
      if (prev && Math.abs(y - prev.y) > Math.max(size, h) * 0.78) flush()
      if (prev && x - prev.right > Math.max(h, size) * 0.18 && !line.endsWith(' ')) line += ' '
      prev = { y, right: x + item.width }
      size = Math.max(size, h)
    }
    line += item.str
    if (item.hasEOL) flush()
  }
  flush()
  return { lines, numbers, text: lines.map((l) => l.text).join('\n') }
}
function joinLines(text) {
  return clean(text.replace(/([a-z])[-⁃\u00ad]\s*\n\s*(?=[a-z])/g, '$1').replace(/([。！？])\n/g, '$1'))
}
function labeled(text, re) {
  return text.match(re)?.[1]?.trim() || ''
}
function isTitle(t) {
  return (
    t.length >= 4 &&
    t.length < 350 &&
    /[\p{L}]/u.test(t) &&
    !/^(?:untitled|anonymous|unknown|microsoft (word|powerpoint)|acrobat|wpt|document\d*|论文标题|作者|article (?:in press|history)|research article|open access|original article|preprint|review article|arxiv:|abstract|introduction|摘要|关键词|doi\b|https?:|ISSN|第?\d+\s*[期卷年]|vol(?:ume)?[. ]|©)/i.test(
      t,
    ) &&
    !/(?:\.pdf|\.docx?|\.indd|\.tex|\.dvi)$|@|10\.\d{4,9}\/|[学报]报$|(?:journal of|proceedings of|transactions on)\s/i.test(
      t,
    )
  )
}
function titleFromLayout(lines) {
  const stop = lines.findIndex((l) =>
    /^(?:摘要|abstract|关键词|key\s*words|introduction|引言)\b|^(摘要|关键词|引言)/i.test(l.text),
  )
  const header = lines.slice(0, Math.min(20, stop < 0 ? 20 : stop))
  const possible = header.map((l, index) => ({ ...l, index })).filter((l) => isTitle(l.text))
  possible.sort((a, b) => b.size - a.size || a.index - b.index)
  const best = possible[0]
  if (!best) return null
  const parts = [best.text]
  let end = best.index
  // Only combine adjacent lines when the title is visibly larger than the body.
  const body = lines
    .slice(0, 55)
    .map((l) => l.size)
    .sort((a, b) => a - b)
  while (end < best.index + 3 && best.size > (body[Math.floor(body.length * 0.55)] || 0) * 1.18) {
    const next = header[end + 1]
    if (
      !next ||
      Math.abs(next.size - best.size) > 0.55 ||
      !isTitle(next.text) ||
      /[,，;；]/.test(next.text)
    )
      break
    parts.push(next.text)
    end++
  }
  return { value: joinLines(parts.join('\n')), end }
}
function authorNames(s) {
  const t = clean(s)
    .replace(/^by\s+/i, '')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹*†‡✉※]/g, '')
    .replace(/(?<=\p{L})\s*\d+(?:\s*[,，]\s*\d+)*/gu, '')
    .replace(/\s+(?:and|&)\s+/gi, '; ')
  if (
    !t ||
    t.length > 400 ||
    /[@:：/]|大学|学院|研究所|实验室|基金|收稿|通讯作者|摘要|关键词|university|institute|department|laboratory|school of|faculty|college|anonymous|administrator|microsoft|^user$|^unknown$|^admin$/i.test(
      t,
    )
  )
    return ''
  const names = t
    .split(/[,，、;；]/)
    .map((n) => n.trim())
    .filter(Boolean)
  if (
    !names.length ||
    !names.every(
      (n) =>
        /^[\p{Script=Han}·]{2,6}$/u.test(n) ||
        /^[\p{Script=Latin}.'’\-]+(?:\s+[\p{Script=Latin}.'’\-]+){1,5}$/u.test(n),
    )
  )
    return ''
  return names.join('; ')
}
function summary(text) {
  const start = /(?:^|\n)\s*(?:[【\[]?摘要[】\]]?|abstract\b)\s*[:：—–-]?\s*/i.exec(text)
  if (!start) return ''
  const content = text.slice(start.index + start[0].length)
  const end = content.search(
    /(?:\n\s*|(?<=[。.!?])\s*)(?:[【\[]?(?:关键词|关键字|中图分类|基金项目|文献标识|文章编号|作者简介|收稿日期|引言|前言|摘要[:：])|key\s*words?\b|index terms\b|abstract\s*[:：—]|doi\s*[:：]|(?:[I1一0][.、\s]*)?(?:introduction\b|引言|绪论)|\d+[.、\s]+\p{L})/iu,
  )
  const body = joinLines(end < 0 ? content : content.slice(0, end))
  return body.length >= 12 && body.length <= 5000 ? body : ''
}
export function conclusionLines(text) {
  const section = text.match(
    /(?:^|\n)\s*(?:[\d.IVX一二三四五六七八九十、]+\s*)?(?:结论(?:与展望)?|Conclusions?)\s*[:：]?\s*([^\n]{8,500})/i,
  )
  return section?.[1]?.trim() || ''
}
export function bibliographyFields({ info = {}, xmp = {}, front, second, last, total }) {
  const list = []
  function add(k, value, page = '元数据', src = value) {
    const text = clean(value)
    if (text) list.push({ k, label: labels[k], value: text, page, src: clean(src) })
  }
  const meta = (...keys) => {
    for (const key of keys) {
      const raw = xmp[key] ?? info[key] ?? info.Custom?.[key]
      const val = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : ''
      if (val.trim()) return clean(val)
    }
    return ''
  }
  const { lines, text } = front
  const layout = titleFromLayout(lines)
  const head = lines
    .slice(0, 14)
    .map((l) => l.text)
    .join('\n')
  const titleMeta = meta('dc:title', 'Title')
  const cnLayout = layout && /\p{Script=Han}/u.test(layout.value)
  const printedTitle = labeled(head, /(?:^|\n)(?:题名|标题|论文题目|Title)\s*[:：]\s*([^\n]+)/i)
  const title =
    printedTitle ||
    (isTitle(titleMeta) && !(cnLayout && !/\p{Script=Han}/u.test(titleMeta)) ? titleMeta : layout?.value)
  add('title', title, title === titleMeta ? '元数据' : 1)
  const authorLabel = labeled(head, /(?:^|\n)(?:作者|Authors?)\s*[:：]\s*([^\n]+)/i)
  const byline = layout ? lines[layout.end + 1]?.text : ''
  const names = authorNames(byline)
  const rawAuthor = meta('dc:creator', 'Author')
  const metaAuthor =
    /^(?:user|admin(?:istrator)?|anonymous|unknown|microsoft|author|作者|owner|default)$/i.test(
      rawAuthor,
    )
      ? ''
      : rawAuthor
  const author = authorLabel || (cnLayout && names ? names : metaAuthor || names)
  add('authors', author, author === metaAuthor ? '元数据' : 1, author === names ? byline : author)

  const doiMeta = meta('prism:doi', 'DOI', 'doi', 'dc:identifier')
  const doiPattern = /\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/i
  const doiSource =
    doiMeta.match(doiPattern)?.[0] ||
    text.match(/(?:doi\s*[:：]?\s*|doi\.org\/)(10\.\d{4,9}\/[-._;()/:a-z0-9]+)/i)?.[1] ||
    head.match(doiPattern)?.[0]
  const doi = normalizeDOI(doiSource?.replace(/[.,;:]+$/, '').replace(/^([^(]+)\)$/, '$1'))
  add('doi', doi, doiMeta.match(doiPattern) ? '元数据' : 1, doiSource)
  const metaLink = meta('prism:url', 'URL', 'dc:identifier')
  const link = /^https?:\/\/\S+$/i.test(metaLink) ? metaLink : ''
  const printedUrl = labeled(
    text,
    /(?:文章链接|全文链接|本文链接|Article URL|^URL|^链接)\s*[:：]\s*(https?:\/\/[^\s，。；]+)/im,
  )
  add(
    'url',
    link || printedUrl || (doi ? 'https://doi.org/' + doi : ''),
    link ? '元数据' : printedUrl ? 1 : '由 DOI 生成',
    link || printedUrl || doi,
  )

  const article = text.match(
    /文章编号\s*[:：]\s*\d{4}-[\dX]{4}\s*[（(](\d{4})[）)]\s*(\d+)[-–](\d+)[-–](\d+)/i,
  )
  const vol = labeled(head, /第\s*(\d+)\s*卷/) || labeled(head, /\bvol(?:ume)?[.:\s]*(\d+)/i)
  const issue = labeled(head, /第\s*(\d+)\s*期/) || labeled(head, /\b(?:no|issue)[.:\s]*(\d+)/i)
  const printed = head.match(
    /\b((?:19|20)\d{2})\s*[,;，]\s*(\d+)\s*[(（](\d+)[)）]\s*[:：,，]\s*(\d+\s*[-–—]\s*\d+)/,
  )
  const publication = meta('prism:publicationdate', 'PublicationDate', 'dc:date')
  const year =
    labeled(publication, /((?:19|20)\d{2})/) ||
    article?.[1] ||
    printed?.[1] ||
    labeled(
      text,
      /(?:出版年(?:份)?|发表(?:日期|时间)|年份|Published(?: online)?|Publication date|Year|©|Copyright)\s*[:：]?[^\n\d]{0,25}((?:19|20)\d{2})/i,
    ) ||
    labeled(head, /\b((?:19|20)\d{2})\s*年(?:\s*\d+\s*月)?/) ||
    labeled(head, /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z.]*\s+((?:19|20)\d{2})/i) ||
    labeled(head, /^[^\n]{0,120}?\(((?:19|20)\d{2})\)/m)
  add('year', year, publication ? '元数据' : 1)
  const journalMeta = meta('prism:publicationname', 'Journal', 'Conference', 'PublicationName')
  const periodical = lines
    .slice(0, 12)
    .find(
      (l) =>
        l.text !== title &&
        /^[\p{Script=Han}·（）]{2,26}(?:学报|杂志|期刊|通报|学刊|研究|评论|科学|技术|工程|进展)(?:（[^）]+）)?$/u.test(
          l.text,
        ),
    )?.text
  const english = labeled(
    head,
    /^((?:[a-z& .-]{0,45}\b(?:Journal of|Transactions on)|Proceedings of|International Conference on|Conference on)\s+.+?)(?=\s*(?:[,，]?\s*(?:Vol\.?|Volume|[0-9]{2,4}\s*[(,]|[（(]\d{4}[）)])|$))/im,
  )
  const journal =
    journalMeta ||
    labeled(
      text,
      /^(?:期刊(?:名称)?|刊名|会议(?:名称)?|来源|Journal|Conference|Published in)\s*[:：]\s*([^\n]+)/im,
    ) ||
    periodical ||
    english
  add('journal', journal, journalMeta ? '元数据' : 1)
  const volume = meta('prism:volume', 'Volume') || vol || printed?.[2]
  const number =
    meta('prism:number', 'prism:issueidentifier', 'Issue') ||
    issue ||
    printed?.[3] ||
    (article ? String(+article[2]) : '')
  const first = meta('prism:startingpage'),
    end = meta('prism:endingpage')
  let pages =
    first && end
      ? first + '–' + end
      : printed?.[4] || labeled(head, /(?:\bpp?\.|pages?\s*[:：]?|页码\s*[:：])\s*(\d+\s*[-–—]\s*\d+)/i)
  if (article && +article[4] === total) {
    const start = +article[3],
      finish = start + total - 1
    if (total === 1 || second?.numbers.includes(start + 1) || last?.numbers.includes(finish))
      pages = total === 1 ? String(start) : start + '–' + finish
  }
  if (!pages && total > 2) {
    const p2 = second?.numbers.find((n) => n > 1 && last?.numbers.includes(n + total - 2))
    if (p2) pages = p2 - 1 + '–' + (p2 + total - 2)
  }
  const issuePart = number ? (volume ? '(' + number + ')' : '第 ' + number + ' 期') : ''
  const rawVol = labeled(text, /^(?:卷期页|卷期页码)\s*[:：]\s*([^\n]+)/m)
  add(
    'volume',
    rawVol || [(volume || '') + issuePart, pages].filter(Boolean).join(': '),
    article && pages ? '首页与页码' : first || meta('prism:volume') ? '元数据' : 1,
    rawVol || article?.[0] || [volume, number, pages].filter(Boolean).join(' '),
  )

  const keywordMeta = meta('dc:subject', 'pdf:keywords', 'Keywords')
  const keywordRe =
    /(?:^|\n)\s*[【\[]?(?:关键词|关键字|key\s*words?|index terms)[】\]]?\s*[:：—–-]?\s*([^\n]{2,550})/i
  const kw1 = labeled(text, keywordRe)
  const kw2 = labeled(second?.text || '', keywordRe)
  const raw = kw1 || kw2 || keywordMeta
  const terms = distinct(words(raw.replace(/、/g, ';').replace(/[。.；;]+$/, '')))
  const source = kw1 ? 1 : kw2 ? 2 : '元数据'
  add('keywords', terms.join('; '), source, raw)
  const topic = labeled(text, /^(?:主主题|主题|Subject|Topic)\s*[:：]\s*([^\n]+)/im)
  const tags = labeled(text, /^(?:标记|标签|Tags)\s*[:：]\s*([^\n]+)/im)
  add('topic', topic || terms[0], topic ? 1 : '首个关键词', topic || raw)
  add('tags', tags || terms.join('; '), tags ? 1 : '来自关键词', tags || raw)
  const cls = labeled(
    text,
    /(?:中图分类号|分类号|原始分类|学科分类|Classification|JEL classification|MSC(?:\s*\d+)?|PACS)\s*[:：]\s*([^\n]+)/i,
  ).split(/\s*(?:文献标(?:识|志)码|文章编号|DOI|基金项目)\s*[:：]/i)[0]
  add('categories', cls, 1)
  const summary1 = summary(text),
    summary2 = summary(second?.text || '')
  const description = meta('dc:description', 'Abstract')
  add(
    'abstract',
    summary1 || summary2 || (description.length > 55 ? description : ''),
    summary1 ? 1 : summary2 ? 2 : '元数据',
  )
  return list
}
