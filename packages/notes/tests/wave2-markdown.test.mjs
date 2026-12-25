import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadHarness } from './bundle.mjs'

const harnessPromise = loadHarness('markdown-harness.ts')

test('wikilinks and embeds deserialize into structured wikiLink nodes and round-trip cleanly', async () => {
  const { read, save, parseWikiLinkMarkdown, wikiLinkFullTarget } = await harnessPromise

  const md = [
    'Read [[papers/Transformers/attention-is-all-you-need#page=2|Attention (p.2)]] and [[notes/catalysis-kinetics|催化专题]].',
    '',
    '![[papers/Transformers/attention-is-all-you-need@vis_fig1_demo]]',
    '',
    '![[notes/catalysis-kinetics]]',
    '',
    '![[assets/attention-flow.png|420]]',
    '',
  ].join('\n')

  const ast = read(md)
  const wikiNodes = []
  const walk = (nodes) => {
    for (const node of nodes) {
      if (node && typeof node === 'object') {
        if (node.type === 'wikiLink') wikiNodes.push(node)
        if (Array.isArray(node.children)) walk(node.children)
      }
    }
  }
  walk(ast)

  assert.equal(wikiNodes.length, 5)
  assert.equal(wikiNodes[0].value, 'papers/Transformers/attention-is-all-you-need')
  assert.equal(wikiNodes[0].heading, 'page=2')
  assert.equal(wikiNodes[0].alias, 'Attention (p.2)')
  assert.equal(Boolean(wikiNodes[0].embed), false)

  assert.equal(wikiNodes[2].value, 'papers/Transformers/attention-is-all-you-need')
  assert.equal(wikiNodes[2].heading, '@vis_fig1_demo')
  assert.equal(wikiNodes[2].embed, true)
  assert.equal(wikiLinkFullTarget(wikiNodes[2]), 'papers/Transformers/attention-is-all-you-need@vis_fig1_demo')

  assert.equal(wikiNodes[4].value, 'assets/attention-flow.png')
  assert.equal(wikiNodes[4].alias, '420')
  assert.equal(wikiNodes[4].embed, true)

  const saved = save(md)
  assert.equal(saved.includes('[[papers/Transformers/attention-is-all-you-need#page=2|Attention (p.2)]]'), true)
  assert.equal(saved.includes('![[papers/Transformers/attention-is-all-you-need@vis_fig1_demo]]'), true)
  assert.equal(saved.includes('![[notes/catalysis-kinetics]]'), true)
  assert.equal(saved.includes('![[assets/attention-flow.png|420]]'), true)
  assert.equal(save(saved), saved)

  const parsedMark = parseWikiLinkMarkdown('[[papers/10_1007_demo#mark=hl_01|Highlight 1]]')
  assert.equal(parsedMark?.value, 'papers/10_1007_demo')
  assert.equal(parsedMark?.heading, 'mark=hl_01')
  assert.equal(parsedMark?.alias, 'Highlight 1')
})

test('GFM/Obsidian callouts (> [!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION]) round-trip with math and marks', async () => {
  const { read, save } = await harnessPromise

  const md = [
    '> [!NOTE] 关键结构洞察',
    '> 缩放点积注意力通过除以 $\\sqrt{d_k}$ 防止梯度饱和，保持 ==稳定训练==。',
    '',
    '> [!WARNING]',
    '> Check temperature bounds before running $\\ce{CO2 + 3 H2 <=> CH3OH + H2O}$.',
    '',
    '> [!CAUTION] Safety Check',
    '> High pressure reactor required.',
    '',
  ].join('\n')

  const ast = read(md)
  const callouts = ast.filter(node => node.type === 'callout')
  assert.equal(callouts.length, 3)
  assert.equal(callouts[0].calloutType, 'note')
  assert.equal(callouts[0].calloutTypeRaw, 'NOTE')
  assert.equal(callouts[0].title, '关键结构洞察')

  assert.equal(callouts[1].calloutType, 'warning')
  assert.equal(callouts[1].calloutTypeRaw, 'WARNING')
  assert.equal(callouts[1].title, undefined)

  assert.equal(callouts[2].calloutType, 'caution')
  assert.equal(callouts[2].title, 'Safety Check')

  const saved = save(md)
  assert.equal(saved.includes('> [!NOTE] 关键结构洞察'), true)
  assert.equal(saved.includes('$\\sqrt{d_k}$'), true)
  assert.equal(saved.includes('==稳定训练=='), true)
  assert.equal(saved.includes('> [!WARNING]'), true)
  assert.equal(saved.includes('> [!CAUTION] Safety Check'), true)
  assert.equal(save(saved), saved)
})

test('==highlight== leaf syntax parses CJK/Latin runs, ignores === or padded ==, and round-trips', async () => {
  const { read, save, splitHighlightText } = await harnessPromise

  assert.deepEqual(splitHighlightText('前面==多头自注意力==后面'), [
    { text: '前面', highlight: false },
    { text: '多头自注意力', highlight: true },
    { text: '后面', highlight: false },
  ])
  assert.deepEqual(splitHighlightText('a === b and == padded == stay literal'), [
    { text: 'a === b and == padded == stay literal', highlight: false },
  ])

  const md = '结论：前面==多头自注意力机制==显著缩短路径，而 `==code==` 保持原样。\n'
  const ast = read(md)
  const leaves = ast[0].children
  assert.equal(leaves.some(leaf => leaf.highlight === true && leaf.text === '多头自注意力机制'), true)
  assert.equal(leaves.some(leaf => leaf.code === true && leaf.text === '==code=='), true)

  const saved = save(md)
  assert.equal(saved.includes('==多头自注意力机制=='), true)
  assert.equal(saved.includes('`==code==`'), true)
  assert.equal(save(saved), saved)
})

test('multi-column containers (::::columns and :::columns) parse inner math/wikilinks and round-trip', async () => {
  const { read, save } = await harnessPromise

  const md = [
    '::::columns',
    ':::col',
    '**序列注意力计算**',
    '',
    '缩放点积：$\\text{softmax}(QK^\\top / \\sqrt{d_k})V$。',
    ':::',
    ':::col',
    '**催化表面反应**',
    '',
    '主反应：$\\ce{CO2 + 3 H2 <=> CH3OH + H2O}$，参考 [[notes/catalysis-kinetics|动力学]]。',
    ':::',
    '::::',
    '',
  ].join('\n')

  const ast = read(md)
  assert.equal(ast.length, 1)
  assert.equal(ast[0].type, 'column_group')
  assert.equal(ast[0].children.length, 2)
  assert.equal(ast[0].children[0].type, 'column')
  assert.equal(ast[0].children[1].type, 'column')

  const saved = save(md)
  assert.equal(saved.includes('::::columns'), true)
  assert.equal(saved.includes(':::col'), true)
  assert.equal(saved.includes('$\\ce{CO2 + 3 H2 <=> CH3OH + H2O}$'), true)
  assert.equal(saved.includes('[[notes/catalysis-kinetics|动力学]]'), true)
  assert.equal(save(saved), saved)

  // Also accepts 3-colon :::columns shorthand and normalizes cleanly to ::::columns
  const shorthand = [
    ':::columns',
    ':::col',
    'Column One',
    ':::',
    ':::col',
    'Column Two',
    ':::',
    ':::col',
    'Column Three',
    ':::',
    ':::',
  ].join('\n')
  const shorthandAst = read(shorthand)
  assert.equal(shorthandAst[0].type, 'column_group')
  assert.equal(shorthandAst[0].children.length, 3)
  assert.equal(save(save(shorthand)), save(shorthand))
})

test('local image asset resolution, width syntax, and Wave-2 editor triggers work accurately', async () => {
  const {
    read,
    save,
    resolveNoteAssetCandidates,
    parseImageAltAndWidth,
    findWikiTriggerInText,
    findSlashTriggerInText,
    filterSlashItems,
    extractTocHeadings,
    computeBlockMoveIndex,
  } = await harnessPromise

  assert.deepEqual(
    resolveNoteAssetCandidates('notes/wave2-overview.md', 'assets/attention-flow.png').slice(0, 2),
    ['notes/assets/attention-flow.png', 'assets/attention-flow.png'],
  )
  assert.deepEqual(
    resolveNoteAssetCandidates('papers/Transformers/attention/NOTES.md', './assets/crop.png').slice(0, 2),
    ['papers/Transformers/attention/assets/crop.png', 'assets/crop.png'],
  )
  assert.deepEqual(parseImageAltAndWidth('架构图|480'), { caption: '架构图', widthPx: 480 })

  const imgMd = '![架构图|480](assets/attention-flow.png)\n'
  const imgAst = read(imgMd)
  assert.equal(imgAst[0].type, 'img')
  assert.equal(imgAst[0].width, 480)
  assert.equal(save(imgMd).trim(), '![架构图|480](assets/attention-flow.png)')

  // Wiki [[ and ![[ trigger detection
  const wikiTrig = findWikiTriggerInText('See ![[papers/1706|Att', 22)
  assert.equal(wikiTrig?.embed, true)
  assert.equal(wikiTrig?.targetQuery, 'papers/1706')
  assert.equal(wikiTrig?.aliasQuery, 'Att')

  // Slash / command trigger & filter
  const slashTrig = findSlashTriggerInText('Hello /merm', 11)
  assert.equal(slashTrig?.query, 'merm')
  const matched = filterSlashItems(
    [
      { id: 'mermaid', keywords: ['mermaid', 'diagram', '流程图'] },
      { id: 'table', keywords: ['table', '表格'] },
    ],
    '流程图',
    cmd => cmd.id,
  )
  assert.equal(matched.some(cmd => cmd.id === 'mermaid'), true)

  // TOC heading extraction & DnD block reorder math
  const toc = extractTocHeadings(read('# Intro\n\n## Methods\n\n### Ablation\n'))
  assert.deepEqual(toc.map(h => [h.depth, h.title]), [
    [1, 'Intro'],
    [2, 'Methods'],
    [3, 'Ablation'],
  ])
  assert.equal(computeBlockMoveIndex(0, 2, 'bottom'), 2)
  assert.equal(computeBlockMoveIndex(3, 1, 'top'), 1)
  assert.equal(computeBlockMoveIndex(1, 1, 'bottom'), null)
})

test('CJK emphasis adjacent to punctuation survives editing alongside math and code', async () => {
  const { save, read } = await harnessPromise
  const input = '**定义：**中文🙂\n\n`**代码：**原文`\n\n$E=mc^2$'
  assert.match(JSON.stringify(read(input)), /"bold":true/)
  const saved = save(input)
  assert.equal(saved.trim(), input)
  assert.equal(save(saved), saved)
})
