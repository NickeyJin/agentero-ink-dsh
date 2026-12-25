import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countChars, countWords, plateDocumentText, textStats } from '../src/client/stats.ts'

test('counts CJK characters and adjacent Latin/number runs accurately (6878ead79)', () => {
  assert.equal(countWords(''), 0)
  assert.equal(countWords('   \n\t  '), 0)
  // "使", "用", "Python", "编", "程" => 5
  assert.equal(countWords('使用Python编程'), 5)
  // "2024", "年" => 2
  assert.equal(countWords('2024年'), 2)
  // "在", "2026", "年", "训", "练", "GPT4o", "模", "型" => 8
  assert.equal(countWords('在2026年训练GPT4o模型'), 8)
  assert.equal(countWords('Hello world from Agentero'), 4)
})

test('plateDocumentText includes void equation TeX expressions in word and char stats', () => {
  const nodes = [
    {
      type: 'p',
      children: [
        { text: '水分子 ' },
        { type: 'inline_equation', texExpression: '\\ce{H2O}', children: [{ text: '' }] },
      ],
    },
    {
      type: 'equation',
      texExpression: 'E = mc^2',
      children: [{ text: '' }],
    },
  ]
  const docText = plateDocumentText(nodes)
  assert.equal(docText, '水分子 \\ce{H2O}\nE = mc^2')
  const stats = textStats(docText)
  assert.equal(stats.words > 3, true)
  assert.equal(countChars('a\r\nb\nc'), 3)
})
