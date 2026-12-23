import {
  Document,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  ImageRun,
  Packer,
} from 'docx'
import { fs, createZip, Buffer } from './runtime.js'
import { bibliography, reference, numberOf } from '../shared/logic.js'
import { check, clean } from './store.js'
export async function renderDocument(db, doc, format) {
  const refs = bibliography(doc),
    children = [],
    md = [],
    assets = new Map()
  function heading(t, l) {
    md.push('#'.repeat(l) + ' ' + t)
    children.push(
      new Paragraph({
        text: t,
        heading: [null, HeadingLevel.TITLE, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2][l],
      }),
    )
  }
  function table(rows) {
    if (!rows.length) return
    const line = (r) => '| ' + r.map((v) => v.replace(/\|/g, '\\|').replace(/\n/g, '<br>')).join(' | ') + ' |'
    md.push([line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n'))
    children.push(
      new Table({
        width: { type: WidthType.PERCENTAGE, size: 100 },
        rows: rows.map(
          (row) =>
            new TableRow({
              children: row.map((text) => new TableCell({ children: [new Paragraph(text)] })),
            }),
        ),
      }),
    )
  }
  function text(n) {
    if (n.type === 'cite') return '[' + refs.get(n.attrs.data.paperId).num + ']'
    if (n.type === 'hardBreak') return '\n'
    if (n.type.startsWith('math')) {
      const sep = n.type === 'mathInline' ? '$' : '$$'
      return sep + n.attrs.data.tex + sep
    }
    return n.text || n.content?.map(text).join('') || ''
  }
  function block(n, prefix = '') {
    const a = n.attrs?.data
    if (n.type === 'result') table([['来源', numberOf(a.no)], ...a.rows])
    else if (n.type === 'table') table(n.content.map((r) => r.content.map(text)))
    else if (n.type === 'heading') heading(text(n), 3)
    else if (n.type === 'image') {
      const id = n.attrs.src.split('/').pop(),
        f = db.one('files', id)
      check(f.type.startsWith('image/'), '图片来源无效')
      const data = fs.readFileSync(db.filename(id)),
        type = f.type === 'image/png' ? 'png' : 'jpg',
        key = 'assets/' + id + '.' + type
      assets.set(key, data)
      md.push('![](' + key + ')')
      let w = 4,
        h = 3
      if (type === 'png') {
        w = data.readUInt32BE(16)
        h = data.readUInt32BE(20)
      } else {
        for (let i = 2; i < data.length - 9 && data[i] === 255;) {
          if ([192, 193, 194].includes(data[i + 1])) {
            h = data.readUInt16BE(i + 5)
            w = data.readUInt16BE(i + 7)
            break
          }
          i += 2 + data.readUInt16BE(i + 2)
        }
      }
      const scale = Math.min(1, 520 / w, 700 / h)
      children.push(
        new Paragraph({
          children: [
            new ImageRun({
              data,
              type,
              transformation: { width: Math.round(w * scale), height: Math.round(h * scale) },
            }),
          ],
        }),
      )
    } else if (['paragraph', 'mathBlock', 'codeBlock'].includes(n.type)) {
      let line = prefix
      const runs = [new TextRun(prefix)]
      for (const item of n.type === 'mathBlock' ? [n] : n.content || []) {
        const v = text(item),
          bold = item.marks?.some((m) => m.type === 'bold'),
          italics = item.marks?.some((m) => m.type === 'italic')
        line += bold ? '**' + v + '**' : italics ? '*' + v + '*' : v
        runs.push(new TextRun({ text: v, bold, italics, break: item.type === 'hardBreak' ? 1 : 0 }))
      }
      md.push(line)
      children.push(new Paragraph({ children: runs }))
    } else
      n.content?.forEach((c, i) =>
        block(
          c,
          n.type === 'orderedList'
            ? i + 1 + '. '
            : n.type === 'bulletList'
              ? '- '
              : n.type === 'blockquote'
                ? '> '
                : prefix,
        ),
      )
  }
  heading(doc.title || doc.name, 1)
  doc.chapters.forEach((c, i) => {
    heading(i + 1 + '. ' + c.title, 2)
    block(c.content)
  })
  if (refs.size) {
    heading('参考文献', 2)
    for (const r of refs.values())
      block({ type: 'paragraph', content: [{ type: 'text', text: '[' + r.num + '] ' + reference(r) }] })
  }
  if (format === 'docx')
    return {
      ext: 'docx',
      buf: Buffer.from(await Packer.toArrayBuffer(new Document({ sections: [{ children }] }))),
    }
  const buf = Buffer.from(md.join('\n\n'))
  if (!assets.size) return { ext: 'md', buf }
  const zip = createZip()
  zip.addFile('全文.md', buf)
  for (const [k, v] of assets) zip.addFile(k, v)
  return { ext: 'zip', buf: zip.toBuffer() }
}
export async function exportDocument(db, { id, format }, reply) {
  const doc = db.state().docs.find((d) => d.id === id)
  check(doc && ['md', 'docx'].includes(format), '未找到文稿')
  const { ext, buf } = await renderDocument(db, doc, format)
  return reply
    .type('application/octet-stream')
    .header(
      'Content-Disposition',
      "attachment; filename*=UTF-8''" + encodeURIComponent(clean(doc.title || doc.name) + '.' + ext),
    )
    .send(buf)
}
