import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadHarness } from './bundle.mjs'

const harnessPromise = loadHarness('markdown-harness.ts')

test('KaTeX mhchem renders \\ce and \\pu formulas natively without katex-error (be1678dc2)', async () => {
  const { mathHtml } = await harnessPromise
  for (const formula of ['\\ce{H2O}', '\\ce{CO2 + C -> 2 CO}', '\\pu{123 kJ/mol}', '\\ce{SO4^2- + Ba^2+ -> BaSO4 v}']) {
    const inline = mathHtml(formula, false)
    const display = mathHtml(formula, true)
    assert.equal(inline.includes('<math'), true, `expected <math> for inline ${formula}`)
    assert.equal(inline.includes('katex-error'), false, `unexpected error for inline ${formula}: ${inline}`)
    assert.equal(display.includes('display="block"'), true, `expected block math for ${formula}`)
    assert.equal(display.includes('katex-error'), false, `unexpected error for display ${formula}: ${display}`)
  }
})

test('preserves compact display math, quoted/list math, literal braces, and mhchem on round-trip', async () => {
  const { equations, save } = await harnessPromise

  assert.deepEqual(equations('$$a & b\\\\\nc & d$$\n\nafter'), [
    ['equation', 'a & b\\\\\nc & d'],
  ])
  assert.deepEqual(equations('> $$a\n> b$$\n\n$$\nc\n$$'), [
    ['equation', 'a\nb'],
    ['equation', 'c'],
  ])

  const listWithMath = '* Reaction $\\ce{CO2 + C -> 2 CO}$ and set $\\{x_1, x_2\\}$\n'
  assert.deepEqual(equations(listWithMath), [
    ['inline_equation', '\\ce{CO2 + C -> 2 CO}'],
    ['inline_equation', '\\{x_1, x_2\\}'],
  ])
  const savedList = save(listWithMath)
  assert.equal(savedList.includes('&#123;'), false)
  assert.equal(savedList.includes('$\\ce{CO2 + C -> 2 CO}$'), true)
  assert.equal(savedList.includes('$\\{x_1, x_2\\}$'), true)

  // Display-only TeX inside single dollars promotes to a block equation.
  assert.deepEqual(equations('$x^2 \\tag{1}$'), [
    ['equation', 'x^2 \\tag{1}'],
  ])

  // Historical entity-escaped TeX is repaired once when decoding makes KaTeX succeed.
  assert.deepEqual(equations('$\\mathbf&#123;x&#125;^{&lt;b}$'), [
    ['inline_equation', '\\mathbf{x}^{<b}'],
  ])
})

test('preserves alternate \\(...\\) and \\[...\\] delimiters and leaves code untouched (504ea8e34, fb22d207d)', async () => {
  const { equations, save } = await harnessPromise

  const alt = 'Inline \\(a + b\\) and block:\n\n\\[\n\\ce{2H2 + O2 -> 2H2O}\n\\]\n'
  assert.deepEqual(equations(alt), [
    ['inline_equation', 'a + b'],
    ['equation', '\\ce{2H2 + O2 -> 2H2O}'],
  ])
  const savedAlt = save(alt)
  assert.equal(savedAlt.includes('\\(a + b\\)'), true)
  assert.equal(savedAlt.includes('\\[\n\\ce{2H2 + O2 -> 2H2O}\n\\]'), true)

  const codeSample = [
    '```tex',
    '\\newcommand{\\foo}{bar}',
    '&lt; $not_math$ \\(also_not\\)',
    '[[not_a_wikilink|in_fence]]',
    '```',
    '',
    'Inline `\\(literal\\)` and `&lt;` next to real $\\ce{H2O}$.',
    '',
  ].join('\n')
  assert.deepEqual(equations(codeSample), [['inline_equation', '\\ce{H2O}']])
  const savedCode = save(codeSample)
  assert.equal(savedCode.includes('\\newcommand{\\foo}{bar}'), true)
  assert.equal(savedCode.includes('&lt; $not_math$ \\(also_not\\)'), true)
  assert.equal(savedCode.includes('`\\(literal\\)`'), true)
})

test('preserves wikilinks and pipe-escaped table wikilink aliases without bracket escaping (8c4021da4)', async () => {
  const { save, saveNote } = await harnessPromise

  const prose = 'See [[papers/vaswani_2017/NOTES|Attention Paper]] and ![[fig_1.png|400]].\n'
  const savedProse = save(prose)
  assert.equal(savedProse.includes('[[papers/vaswani_2017/NOTES|Attention Paper]]'), true)
  assert.equal(savedProse.includes('![[fig_1.png|400]]'), true)
  assert.equal(savedProse.includes('\\[\\['), false)

  const table = [
    '| Link | Embed |',
    '| --- | --- |',
    '| [[paper_1\\|Label]] | ![[diagram.png\\|250]] |',
    '',
  ].join('\n')
  const once = save(table)
  assert.equal(once.includes('[[paper_1\\|Label]]'), true)
  assert.equal(once.includes('![[diagram.png\\|250]]'), true)
  assert.equal(save(once), once)

  const fullNote = [
    '---',
    'aliases:',
    '  - "Water Demo"',
    'abstract: |',
    '  ---',
    '  indented fence stays inside frontmatter',
    '---',
    '# Chemistry',
    '',
    'Formula $\\ce{H2O}$ and $\\pu{123 kJ/mol}$.',
    '',
  ].join('\n')
  const roundTripped = saveNote(fullNote)
  assert.equal(roundTripped.startsWith('---\naliases:\n  - "Water Demo"\nabstract: |\n  ---\n  indented fence stays inside frontmatter\n---\n'), true)
  assert.equal(roundTripped.includes('$\\ce{H2O}$'), true)
  assert.equal(roundTripped.includes('$\\pu{123 kJ/mol}$'), true)
})
