// All rectangles use the PDF's unscaled text viewport. The reader rotates the
// whole page, including this overlay, in exactly the same way as annotations.
const maxChunk = 1150
const heading =
  /^(?:\d+(?:\.\d+)*\.?\s+|[IVX]+\.?\s+)?(?:abstract|introduction|results?|discussion|conclusions?|background|methods?|materials and methods|references|acknowledgements?|key\s*words?|index terms|appendix|related work|fig(?:ure)?\.?\s+\d+|table\s+\d+)\b/i
const tidy = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/ +([.,;:?!%)])/g, '$1')
    .replace(/([(]) +/g, '$1')
    .trim()
export function englishLine(s) {
  const t = s
    .replace(
      /(?:https?:\/\/|www\.)[^\s]+|[\w.+-]+@[\w.-]+|\b10\.\d{4,9}\/\S+|\b(?:ISSN|ISBN|DOI)\s*[:：]?.*$/gi,
      '',
    )
    .trim()
  if (/^(?:vol(?:ume)?\b|[xX\s.,]+$)/i.test(t)) return false
  const han = t.match(/\p{Script=Han}/gu)?.length || 0
  const alpha = t.match(/[a-z]/gi)?.length || 0
  if (!alpha || han * 4 >= alpha) return false
  return heading.test(t) || (t.match(/[a-z]{2,}/gi)?.length || 0) >= 2
}
function split(text, rects) {
  const result = []
  let source = tidy(text)
  while (source.length > maxChunk) {
    const part = source.slice(0, maxChunk)
    const ends = [...part.matchAll(/[.?!;]\s+/g)]
    let cut = (ends.at(-1)?.index ?? -1) + 1
    if (cut < maxChunk / 2) cut = part.lastIndexOf(' ')
    if (cut <= 0) cut = maxChunk
    result.push({ source: source.slice(0, cut).trim(), rects })
    source = source.slice(cut).trim()
  }
  if (source) result.push({ source, rects })
  return result
}
export function translateSelection(selection) {
  return split(selection.text.replace(/([a-z])[-⁃\u00ad]\s*\n\s*(?=[a-z])/g, '$1'), selection.rects)
}
// Some PDF producers emit alternate left/right rows. Require several lines on
// both sides of a central gutter before changing the PDF's own reading order.
function orderColumns(lines, width) {
  const center = width / 2
  const long = (l) => l.right - l.x > width * 0.22 && englishLine(l.text)
  const left = lines.filter((l) => l.right < center && long(l))
  const right = lines.filter((l) => l.x >= center && long(l))
  if (left.length < 3 || right.length < 3) return lines
  const sorted = lines.slice().sort((a, b) => a.y - b.y || a.x - b.x)
  const result = []
  let band = []
  function flush() {
    const a = band.filter((l) => l.x < center),
      b = band.filter((l) => l.x >= center)
    if (a.length && b.length && a[0].y <= b.at(-1).y && b[0].y <= a.at(-1).y) {
      b[0].columnStart = true
      result.push(...a, ...b)
    } else result.push(...band)
    band = []
  }
  for (const line of sorted) {
    if (line.x < center && line.right > center) {
      flush()
      result.push(line)
    } else band.push(line)
  }
  flush()
  return result
}
export function englishBlocks(items, viewport) {
  const { width, height } = viewport,
    lines = []
  let row = null
  function finish() {
    if (row) lines.push({ ...row, text: tidy(row.text) })
    row = null
  }
  for (const item of items) {
    if (typeof item.str !== 'string') continue
    if (item.str.trim()) {
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
      const h = item.height || 10
      const acrossGutter =
        row && row.right < width / 2 && x >= width / 2 && x - row.right > Math.max(10, h * 1.25)
      if (
        row &&
        (acrossGutter ||
          Math.abs(y - row.y) > Math.max(row.h, h) * 0.75 ||
          x - row.right > Math.max(22, h * 2.8) ||
          x < row.x - h)
      )
        finish()
      if (!row) row = { x, y, h, right: x, text: '' }
      if (row.text && x - row.right > h * 0.16) row.text += ' '
      row.text += item.str
      row.h = Math.max(row.h, h)
      row.right = Math.max(row.right, x + item.width)
    } else if (row && item.str) row.text += ' '
    if (item.hasEOL) finish()
  }
  finish()
  let source = '',
    rects = [],
    previous = null
  const blocks = []
  function push() {
    if (source && englishLine(source)) blocks.push(...split(source, rects))
    source = ''
    rects = []
    previous = null
  }
  for (const l of orderColumns(lines, width)) {
    if (l.columnStart) push()
    const continuation =
      previous && !/[.!?]$/.test(previous.text) && /^[a-z][a-z'-]+[.,;:]?$/i.test(l.text)
    const formula =
      previous && /\d/.test(l.text) && /[=±≤≥<>%]/.test(l.text) && !/\p{Script=Han}/u.test(l.text)
    if (!englishLine(l.text) && !continuation && !formula) {
      push()
      continue
    }
    if (previous) {
      const gap = l.y - previous.y
      if (
        heading.test(l.text) ||
        gap < -l.h ||
        gap > previous.h * 2.1 ||
        Math.abs(l.h - previous.h) > Math.max(1.5, l.h * 0.17) ||
        (/[.?!]$/.test(previous.text) &&
          (l.x - previous.x > l.h * 0.65 || previous.right < l.right - l.h * 4 || source.length > 850))
      )
        push()
    }
    if (source && /[a-z][-⁃\u00ad]$/.test(source) && /^[a-z]/.test(l.text))
      source = source.slice(0, -1) + l.text
    else source += (source ? ' ' : '') + l.text
    rects.push([l.x / width, (l.y - l.h * 0.86) / height, (l.right - l.x) / width, (l.h * 1.1) / height])
    previous = l
  }
  push()
  return blocks
}
