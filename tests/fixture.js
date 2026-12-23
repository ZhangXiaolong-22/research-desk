import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { openStore } from '../server/store.js'
import { uid, citation, snapshot } from '../shared/logic.js'
export const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'research-test-'))
export async function pdf({ blankCover = false } = {}) {
  const p = await PDFDocument.create()
  p.setTitle('A Two Page Study')
  p.setAuthor('First Writer')
  const font = await p.embedFont(StandardFonts.Helvetica)
  for (const line of [
    blankCover ? 'DOI: 10.1234/Example.123' : 'A Two Page Study\nDOI: 10.1234/Example.123',
    'Conclusions\nThis is the first line of the conclusion.\nHere is the second line of the conclusion.',
  ]) {
    p.addPage([540, 700]).drawText(line, { x: 60, y: 600, size: 16, lineHeight: 24, font })
  }
  return { name: 'study.pdf', buf: Buffer.from(await p.save()) }
}
export function fixture(dir, source, { writing = false } = {}) {
  const db = openStore(dir)
  const project = db.execute('project', { name: '隔离测试课题' })
  const run = (op, d, files = []) => db.execute(op, { ...d, _project: project.id }, files)
  const f = {
    id: uid(),
    name: '参数 A',
    type: '数字',
    scope: 'input',
    unit: 'cm',
    visible: true,
    filter: true,
  }
  run('fields', { fields: [...db.list('fields'), f] })
  const ps = Array.from({ length: 13 }, (_, i) =>
    run(
      'paper',
      {
        title: '中文题录 ' + (i + 1),
        topic: i % 2 ? '主题甲' : '主题乙',
        authors: '作者 ' + (i + 1),
        year: '2025',
        journal: '来源',
        tags: '标签,文字',
        status: '未读',
      },
      !i ? [source] : [],
    ),
  )
  const es = Array.from({ length: 9 }, (_, i) =>
    run('record', {
      date: '2025-05-0' + (i + 1),
      goal: '目标' + (i + 1),
      result: '测试结果',
      issue: '待核对',
      papers: [ps[0].id],
      values: { [f.id]: 10 },
      units: { [f.id]: 'cm' },
    }),
  )
  const plan = run('plan', {
    source: es[8].id,
    original: es[8],
    title: '已有计划',
    values: es[8].values,
  })
  const docs = ['开题报告', '小论文', '学位论文'].map((name) =>
    run('document', { name, title: '标题' + name, sections: ['第一章', '第二章'] }),
  )
  run('scheme', {
    name: '测试方案',
    groups: [
      { id: uid(), enabled: true, en: 'concept one,A1', zh: '概念甲，甲一' },
      { id: uid(), enabled: true, en: 'concept two,B1', zh: '概念乙，乙一' },
    ],
    drafts: {},
    target: 0,
  })
  if (writing) {
    const mark = run('mark', {
      file: ps[0].pdfId,
      page: 2,
      rects: [[0.1, 0.2, 0.3, 0.4]],
      text: '摘录',
      color: 'yellow',
      use: true,
    })
    const chapter = db.one('chapters', docs[0].order[0])
    run('chapter', {
      ...chapter,
      outline: '不导出提纲',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: '正文中文' },
              { type: 'cite', attrs: { data: citation(ps[0], 2, { markId: mark.id }) } },
            ],
          },
          { type: 'result', attrs: { data: snapshot(es[8], [f], [f.id, 'result']) } },
        ],
      },
    })
  }
  return { db, ps, es, docs, plan, run, f }
}
export function zotero(dir, source) {
  const file = path.join(dir, 'zotero.sqlite'),
    sql = new DatabaseSync(file)
  sql.exec(
    "CREATE TABLE version(schema,version);INSERT INTO version VALUES('userdata',120);" +
      "CREATE TABLE itemTypes(itemTypeID,typeName);INSERT INTO itemTypes VALUES(1,'journalArticle'),(2,'attachment');" +
      "CREATE TABLE items(itemID,key,libraryID,itemTypeID);INSERT INTO items VALUES(1,'DOC1',1,1),(2,'DOC2',1,1),(3,'DOC3',1,1),(4,'PDF1',1,2),(5,'PDF2',1,2),(6,'DELETED',1,1);" +
      "CREATE TABLE fields(fieldID,fieldName);INSERT INTO fields VALUES(1,'title'),(2,'DOI'),(3,'date');" +
      'CREATE TABLE itemData(itemID,fieldID,valueID);INSERT INTO itemData VALUES(1,1,1),(1,2,2),(2,1,3),(2,2,4),(3,1,5),(3,3,6);' +
      "CREATE TABLE itemDataValues(valueID,value);INSERT INTO itemDataValues VALUES(1,'第一篇'),(2,' https://doi.org/10.1234/XYZ '),(3,'重复篇'),(4,'10.1234/xyz'),(5,'缺附件篇'),(6,'2023-03-01');" +
      "CREATE TABLE creators(creatorID,firstName,lastName);INSERT INTO creators VALUES(1,'One','Z'),(2,'Two','A');" +
      'CREATE TABLE itemCreators(itemID,creatorID,orderIndex);INSERT INTO itemCreators VALUES(1,2,1),(1,1,0);' +
      "CREATE TABLE tags(tagID,name);INSERT INTO tags VALUES(1,'自定义');CREATE TABLE itemTags(itemID,tagID);INSERT INTO itemTags VALUES(1,1);" +
      "CREATE TABLE collections(collectionID,collectionName,parentCollectionID);INSERT INTO collections VALUES(1,'甲',null),(2,'子类',1),(3,'乙',null),(4,'子类',3);" +
      'CREATE TABLE collectionItems(collectionID,itemID);INSERT INTO collectionItems VALUES(2,1),(4,1);' +
      "CREATE TABLE itemAttachments(itemID,parentItemID,path,contentType);INSERT INTO itemAttachments VALUES(4,1,'storage:original.pdf','application/pdf'),(5,3,'storage:missing.pdf','application/pdf');" +
      'CREATE TABLE deletedItems(itemID);INSERT INTO deletedItems VALUES(6);',
  )
  sql.close()
  const zip = new AdmZip()
  zip.addFile('storage/PDF1/original.pdf', source.buf)
  return [
    { name: 'zotero.sqlite', buf: fs.readFileSync(file) },
    { name: 'storage.zip', buf: zip.toBuffer() },
  ]
}

import { DatabaseSync } from 'node:sqlite'
import AdmZip from 'adm-zip'
