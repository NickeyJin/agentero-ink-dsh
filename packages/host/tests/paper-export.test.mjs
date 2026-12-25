import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateLocalExport } from '../lib/paper-export.js'

const journalRecord = {
  id: 'bert',
  path: 'papers/nlp/bert',
  title: 'BERT: Pre-training of Deep Bidirectional Transformers',
  authors: ['Jacob Devlin', 'Ming-Wei Chang', 'Kenton Lee', 'Kristina Toutanova'],
  year: 2019,
  date: '2019-06',
  zoteroItemType: 'journalArticle',
  publication: 'Proceedings of NAACL-HLT',
  volume: '1',
  issue: '1',
  pages: '4171-4186',
  doi: '10.18653/v1/N19-1423',
  tags: [{ name: 'nlp' }, { name: '@arxiv:cs.CL' }],
}

const arxivRecord = {
  id: 'attention',
  path: 'papers/nlp/sub/attention',
  title: 'Attention Is All You Need',
  authors: [
    'Ashish Vaswani', 'Noam Shazeer', 'Niki Parmar', 'Jakob Uszkoreit',
    'Llion Jones', 'Aidan N. Gomez', 'Łukasz Kaiser', 'Illia Polosukhin',
  ],
  year: 2017,
  arxivId: '1706.03762',
  zoteroItemType: 'preprint',
  paperType: 'arxiv',
  tags: [{ name: 'transformers' }],
}

const chineseConferenceRecord = {
  id: 'cjk-survey',
  path: 'papers/cjk/survey',
  title: '基于大模型的检索增强生成方法综述',
  authors: ['张三', '李四', '王五', '赵六'],
  year: 2026,
  zoteroItemType: 'conferencePaper',
  publication: '第二十届全国计算语言学会议',
  place: '哈尔滨',
  publisher: '中国中文信息学会',
  pages: '12-20',
  tags: [{ name: 'nlp' }],
}

test('APA 7, GB/T 7714-2015, MLA 9, IEEE and Chicago citations match Motif conventions', () => {
  assert.equal(
    generateLocalExport([journalRecord], { format: 'apa' }).content,
    'Devlin, J., Chang, M.-W., Lee, K., & Toutanova, K. (2019). BERT: Pre-training of Deep Bidirectional Transformers. Proceedings of NAACL-HLT, 1(1), 4171–4186. https://doi.org/10.18653/v1/N19-1423.',
  )
  assert.equal(
    generateLocalExport([arxivRecord], { format: 'text', style: 'apa' }).content,
    'Vaswani, A., Shazeer, N., Parmar, N., Uszkoreit, J., Jones, L., Gomez, A. N., Kaiser, Ł., & Polosukhin, I. (2017). Attention Is All You Need. arXiv. https://arxiv.org/abs/1706.03762.',
  )
  assert.equal(
    generateLocalExport([journalRecord], { format: 'gb-t-7714' }).content,
    'DEVLIN J, CHANG M-W, LEE K, et al. BERT: Pre-training of Deep Bidirectional Transformers[J]. Proceedings of NAACL-HLT, 2019, 1(1): 4171-4186.',
  )
  assert.equal(
    generateLocalExport([chineseConferenceRecord], { format: 'gbt7714' }).content,
    '张三, 李四, 王五, 等. 基于大模型的检索增强生成方法综述[C]//第二十届全国计算语言学会议. 哈尔滨: 中国中文信息学会, 2026: 12-20.',
  )
  assert.equal(
    generateLocalExport([journalRecord], { format: 'mla' }).content,
    'Devlin, Jacob, et al. "BERT: Pre-training of Deep Bidirectional Transformers." Proceedings of NAACL-HLT, vol. 1, no. 1, 2019, pp. 4171–4186. https://doi.org/10.18653/v1/N19-1423',
  )
  const ieee = generateLocalExport([journalRecord], { format: 'ieee' }).content
  assert.ok(ieee.includes('J. Devlin'))
  assert.ok(ieee.includes('"BERT: Pre-training of Deep Bidirectional Transformers"'))
  assert.ok(ieee.includes('doi: 10.18653/v1/N19-1423'))

  const chicago = generateLocalExport([journalRecord], { format: 'chicago' }).content
  assert.ok(chicago.startsWith('Devlin, Jacob et al. 2019.'))
})

test('BibTeX, RIS and CSL-JSON decode HTML entities, disambiguate citekeys and filter scopes', () => {
  const a = { ...journalRecord, path: 'papers/nlp/a', title: 'R&D &lt;b&gt; 100% &amp; more' }
  const b = { ...journalRecord, path: 'papers/nlp/b', doi: '10.9999/other' }
  const bib = generateLocalExport([a, b], { format: 'bibtex' })
  assert.equal(bib.count, 2)
  assert.equal(bib.ext, 'bib')
  assert.ok(bib.content.includes('@article{devlin2019rd,'))
  assert.ok(bib.content.includes('title = {{R\\&D <b> 100\\% \\& more}}'))
  assert.ok(bib.report.warnings.some((w) => w.code === 'cleaned_field'))

  // Key conflict disambiguation (-a)
  const c1 = { ...journalRecord, path: 'papers/1' }
  const c2 = { ...journalRecord, path: 'papers/2' }
  const dup = generateLocalExport([c1, c2], { format: 'bibtex' })
  assert.ok(dup.content.includes('@article{devlin2019bert,\n'))
  assert.ok(dup.content.includes('@article{devlin2019bert-a,\n'))
  assert.ok(dup.report.warnings.some((w) => w.code === 'key_conflict' && w.renamedKey === 'devlin2019bert-a'))
  assert.ok(dup.report.warnings.some((w) => w.code === 'duplicate'))

  // Folder recursive vs flat + tags + refs
  const allThree = [journalRecord, arxivRecord, chineseConferenceRecord]
  const recFolder = generateLocalExport(allThree, { format: 'ris', folder: 'papers/nlp' })
  assert.equal(recFolder.count, 2)
  assert.ok(recFolder.content.includes('TY  - JOUR'))
  assert.ok(recFolder.content.includes('ER  - '))

  const flatFolder = generateLocalExport(allThree, { format: 'ris', folder: 'papers/nlp', flat: true })
  assert.equal(flatFolder.count, 1)

  const csl = generateLocalExport(allThree, { format: 'csl-json', refs: ['papers/cjk/survey'], tags: ['NLP'] })
  assert.equal(csl.count, 1)
  assert.equal(csl.ext, 'json')
  const parsed = JSON.parse(csl.content)
  assert.equal(parsed.length, 1)
  assert.deepEqual(parsed[0].author[0], { literal: '张三' })
})

test('empty explicit selections never export the entire catalog', () => {
  for (const input of [{ papers: [] }, { refs: [' '] }, { tags: [] }, { folder: ' ' },
    { scope: { kind: 'paths', paths: [] } }, { refs: ['missing'] }]) {
    assert.equal(generateLocalExport([journalRecord], input).count, 0)
  }
  const all = generateLocalExport([journalRecord], {})
  assert.equal(all.count, 1)
  assert.equal(all.backend, 'local')
  assert.equal(all.preflight, true)
})
