import test from 'node:test'
import assert from 'node:assert/strict'
import { bibliographyFields, readPage } from '../shared/bibliography.js'

function page(...rows) {
  return readPage(
    rows.map(([str, height = 10], i) => ({
      str,
      height,
      hasEOL: true,
      transform: [1, 0, 0, 1, 80, 740 - i * 24],
      width: 300,
    })),
    800,
  )
}
const fields = (data) =>
  Object.fromEntries(bibliographyFields({ total: 1, ...data }).map((v) => [v.k, v.value]))

test('PDF 中文首页重组刊头、作者上标、文章编号和跨行摘要，自动填满十二项', () => {
  const front = page(
    ['第 8 期'],
    ['2024 年 8 月'],
    ['测 试 学 报'],
    ['Vol. 23 No. 8'],
    ['在不同记录之间', 21],
    ['检查一致性的方法', 21],
    ['王 甲 1，李 乙 2，周丙 1', 13],
    ['（1. 某大学，2. 某研究所）'],
    ['摘 要： 本文介绍一种新的方法，'],
    ['并对结果进行逐项核对。'],
    ['关键词： 记录；一致性；方法'],
    ['中图分类号： A10 文献标识码： A 文章编号： 1234-5678(2024)08-0120-05'],
    ['测试学报 URL:http://example.invalid DOI:10.1234/Test.10'],
  )
  const extracted = fields({ front, total: 5, second: page(['121']), last: page(['124']) })
  assert.deepEqual(extracted, {
    title: '在不同记录之间检查一致性的方法',
    authors: '王甲; 李乙; 周丙',
    journal: '测试学报',
    year: '2024',
    volume: '23(8): 120–124',
    doi: '10.1234/test.10',
    url: 'https://doi.org/10.1234/test.10',
    keywords: '记录; 一致性; 方法',
    topic: '记录',
    tags: '记录; 一致性; 方法',
    categories: 'A10',
    abstract: '本文介绍一种新的方法，并对结果进行逐项核对。',
  })
})
test('PDF 英文元数据、出版日期、词组和摘要', () => {
  const front = page(
    ['Journal of Examples, Vol. 12, No. 3, pp. 11-15'],
    ['Study of Examples', 22],
    ['Alex Doe, Beth Roe', 14],
    ['Abstract: This article tests a short'],
    ['abstract on two lines.'],
    ['Keywords: field one, field two'],
    ['Introduction'],
  )
  const xmp = {
    'dc:title': 'Study of Examples',
    'dc:creator': ['Alex Doe', 'Beth Roe'],
    'prism:doi': '10.9999/AbCd',
    'prism:publicationdate': '2023-01-01',
  }
  const result = fields({ front, xmp })
  assert.equal(result.authors, 'Alex Doe; Beth Roe')
  assert.equal(result.journal, 'Journal of Examples')
  assert.equal(result.year, '2023')
  assert.equal(result.volume, '12(3): 11-15')
  assert.equal(result.abstract, 'This article tests a short abstract on two lines.')
  assert.equal(result.keywords, 'field one; field two')
  assert.equal(result.topic, 'field one')
  assert.equal(result.categories, undefined)
})
test('PDF 缺少可读文本时不会把软件名、文件创建时间或页数写成题录', () => {
  const result = fields({
    front: page(),
    info: { Title: 'Microsoft Word - Document', Author: 'Administrator', CreationDate: 'D:20251201' },
  })
  assert.deepEqual(result, {})
})
test('PDF 只有题名与 DOI 时保持其他空项，不拿正文或关键词推测分类', () => {
  const result = fields({
    front: page(
      ['Sample Paper', 19],
      ['DOI: 10.1234/example.123'],
      ['Introduction'],
      ['Prior research in 2017'],
    ),
  })
  assert.deepEqual(result, {
    title: 'Sample Paper',
    doi: '10.1234/example.123',
    url: 'https://doi.org/10.1234/example.123',
  })
})
