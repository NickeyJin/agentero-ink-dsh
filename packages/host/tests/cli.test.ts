import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { updateReadState } from '../lib/catalog.js'
import { compareVersions, isRecommendedVersion, isSupportedVersion, MIN_CLI_VERSION, RECOMMENDED_CLI_VERSION, versionsEqual } from '../lib/cli-version.js'
import { cliFailureOf, cliPageOf, collectPages, type CliCall, type CliJson, type CliRunResult } from '../lib/cli-run.js'
import { collectPaperFolders, queryEnrichedPapers, queryPapers } from '../lib/paper-list.js'

/** A process that failed, with the given output. */
function failed(overrides: Partial<CliRunResult> = {}): CliRunResult {
  return { code: 1, stdout: '', stderr: '', timedOut: false, ...overrides }
}

/** A document the CLI printed on success. */
function document(data: unknown): CliJson {
  return { ok: true, raw: JSON.stringify(data), data }
}

/** An error document the CLI printed on stderr. */
function refused(code: string, message: string): CliJson {
  return { ok: false, failure: { code, message } }
}

/** One `paper list` row as the CLI prints it. */
function brief(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, path: `papers/${id}`, title: `Paper ${id}`, state: 'unread', tags: [], revision: `rev-${id}`, ...extra }
}

/** A CLI that answers the three commands `queryPapers` runs from a script. */
function catalog(script: {
  list?: unknown[]
  details?: Record<string, unknown>
  tags?: unknown[]
  tagListFails?: boolean
}): { call: CliCall, asked: string[][] } {
  const asked: string[][] = []
  const call: CliCall = async (args) => {
    asked.push([...args])
    const [group, action] = args
    if (group === 'paper' && action === 'list') return document({ items: script.list ?? [], next_cursor: null })
    if (group === 'paper' && action === 'get') {
      const detail = script.details?.[args[2] ?? '']
      return detail === undefined ? refused('paper_not_found', `No paper for ref '${args[2] ?? ''}'`) : document(detail)
    }
    if (group === 'paper' && action === 'tag') {
      return script.tagListFails === true ? refused('vault_not_found', 'unknown vault') : document({ items: script.tags ?? [], next_cursor: null })
    }
    return refused('usage', `unexpected ${args.join(' ')}`)
  }
  return { call, asked }
}

test('the version gate accepts the first catalog CLI and orders releases numerically', () => {
  assert.equal(MIN_CLI_VERSION, '0.18.0')
  assert.equal(isSupportedVersion('0.17.0'), false)
  assert.equal(isSupportedVersion('v0.18.0'), true)
  assert.equal(isSupportedVersion('0.18.1-beta.1'), true)
  assert.ok(compareVersions('0.18.10', '0.18.9') > 0)
  assert.ok(compareVersions('0.9.0', '0.18.0') < 0)
  assert.equal(compareVersions('1.0', '1.0.0'), 0)
  assert.equal(versionsEqual('v0.18.1', '0.18.1'), true)
})

test('an error document yields its code and message, with the hint appended', () => {
  const failure = cliFailureOf(failed({
    code: 4,
    stderr: '{"error":{"code":"revision_conflict","message":"The resource has changed; current revision: r2","details":{"expected":"r1","actual":"r2"},"hint":"Read the current revision before retrying."}}',
  }), 'agentero paper update')
  assert.equal(failure.code, 'revision_conflict')
  assert.equal(failure.message, 'The resource has changed; current revision: r2 Read the current revision before retrying.')
})

test('warnings printed above the error document do not hide it', () => {
  const failure = cliFailureOf(failed({
    stderr: 'dbus[12]: Failed to connect to the bus\n{"error":{"code":"vault_not_found","message":"unknown vault lab","hint":"Run agentero vault list or specify --vault."}}',
  }), 'agentero paper list')
  assert.equal(failure.code, 'vault_not_found')
  assert.equal(failure.message, 'unknown vault lab Run agentero vault list or specify --vault.')
})

test('a hint the message already contains is not repeated', () => {
  const failure = cliFailureOf(failed({
    stderr: '{"error":{"code":"usage","message":"Run agentero vault list or specify --vault.","hint":"Run agentero vault list or specify --vault."}}',
  }), 'agentero paper list')
  assert.equal(failure.message, 'Run agentero vault list or specify --vault.')
})

test('clap prose means the CLI predates a command and names the required version', () => {
  for (const stderr of [
    "error: unrecognized subcommand 'annotation'\n\nUsage: agentero [OPTIONS] <COMMAND>\n\nFor more information, try '--help'.\n",
    "error: unexpected argument '--if-revision' found\n",
  ]) {
    const failure = cliFailureOf(failed({ code: 2, stderr }), 'agentero annotation add')
    assert.equal(failure.code, 'outdated')
    assert.match(failure.message, /Agentero CLI 0\.18\.0 or newer is required/)
    assert.ok(failure.message.startsWith(stderr.split('\n')[0] ?? ''))
  }
})

test('other stderr text is passed through as the message', () => {
  const failure = cliFailureOf(failed({ stderr: 'warning: the catalog is busy\n' }), 'agentero paper list')
  assert.equal(failure.code, null)
  assert.equal(failure.message, 'warning: the catalog is busy')
})

test('timeouts, spawn failures, and bare exit codes are reported', () => {
  assert.deepEqual(cliFailureOf(failed({ code: null, timedOut: true }), 'agentero paper list'), {
    code: 'timeout', message: 'agentero paper list timed out',
  })
  assert.deepEqual(cliFailureOf(failed({ code: null, spawnError: 'spawn agentero ENOENT' }), 'agentero paper list'), {
    code: 'spawn', message: 'spawn agentero ENOENT',
  })
  assert.equal(cliFailureOf(failed({ code: 3 }), 'agentero paper list').message, 'agentero exited with code 3')
  assert.equal(cliFailureOf(failed({ code: null }), 'agentero paper list').message, 'agentero paper list failed')
})

test('a listing is followed through every cursor and the rows keep their order', async () => {
  const pages = [
    { items: ['a', 'b'], next_cursor: 'sig.2' },
    { items: ['c'], next_cursor: 'sig.3' },
    { items: ['d'], next_cursor: null },
  ]
  const asked: string[][] = []
  const call: CliCall = async (args) => {
    asked.push([...args])
    return document(pages[asked.length - 1])
  }
  const result = await collectPages(call, ['paper', 'list'], 'agentero paper list')
  assert.deepEqual(result, { ok: true, items: ['a', 'b', 'c', 'd'], more: false })
  assert.deepEqual(asked, [
    ['paper', 'list'],
    ['paper', 'list', '--cursor', 'sig.2'],
    ['paper', 'list', '--cursor', 'sig.3'],
  ])
})

test('the loop stops once enough rows are held and reports that more remain', async () => {
  let calls = 0
  const call: CliCall = async () => {
    calls += 1
    return document({ items: ['a', 'b'], next_cursor: `sig.${calls}` })
  }
  const result = await collectPages(call, ['paper', 'list'], 'agentero paper list', (count) => count >= 3)
  assert.deepEqual(result, { ok: true, items: ['a', 'b', 'a', 'b'], more: true })
  assert.equal(calls, 2)
})

test('a failure on a later page discards the partial listing', async () => {
  let calls = 0
  const call: CliCall = async () => {
    calls += 1
    return calls === 1 ? document({ items: ['a'], next_cursor: 'sig.1' }) : refused('stale_cursor', 'The result set or query changed. Start a fresh query.')
  }
  const result = await collectPages(call, ['paper', 'list'], 'agentero paper list')
  assert.equal(result.ok, false)
  assert.equal(!result.ok && result.failure.message, 'The result set or query changed. Start a fresh query.')
})

test('a cursor that never advances cannot loop forever', async () => {
  let calls = 0
  const call: CliCall = async () => {
    calls += 1
    return document({ items: ['a'], next_cursor: 'sig.0' })
  }
  const result = await collectPages(call, ['paper', 'list'], 'agentero paper list')
  assert.equal(result.ok && result.more, true)
  assert.equal(result.ok && result.items.length, calls)
})

test('a document without items is not a listing', async () => {
  const result = await collectPages(async () => document({ papers: [] }), ['paper', 'list'], 'agentero paper list')
  assert.deepEqual(result, { ok: false, failure: { code: 'invalid_json', message: 'agentero paper list returned an unexpected listing' } })
  assert.deepEqual(cliPageOf({ items: [1], next_cursor: 7 }), { items: [1], next_cursor: null })
  assert.equal(cliPageOf([1, 2]), undefined)
})

test('rows take authors and year from paper get and colors from the tag list', async () => {
  const { call, asked } = catalog({
    list: [
      brief('a', { tags: ['Survey', 'plain'] }),
      brief('b', { state: 'read', tags: 7 }),
      { id: 'c', path: 'papers/c', title: 'Paper c', state: 'unread', tags: [] },
      { id: 'd', state: 'read', revision: 'rev-d' },
    ],
    details: {
      'papers/a': { authors: ['Ada Lovelace', 'Alan Turing', 42, ' '], date: '2026-03-04T04:18:39Z' },
      'papers/b': { authors: [], date: null },
    },
    tags: [{ name: 'survey', color: 'teal', count: 1 }, { name: 'uncolored', color: null, count: 1 }],
  })
  const listed = await queryPapers(call)
  assert.ok(listed.ok)
  assert.equal(listed.truncated, false)
  assert.deepEqual(listed.rows, [
    {
      id: 'a', path: 'papers/a', title: 'Paper a', authors: ['Ada Lovelace', 'Alan Turing'], year: '2026',
      tags: [{ name: 'Survey', color: 'teal' }, { name: 'plain' }], state: 'unread', revision: 'rev-a',
    },
    { id: 'b', path: 'papers/b', title: 'Paper b', authors: [], year: '', tags: [], state: 'read', revision: 'rev-b' },
  ])
  // One `paper get` per listed row, beside the listing and the tag list.
  assert.deepEqual(asked.map((args) => args.slice(0, 3)), [
    ['paper', 'list', '--limit'],
    ['paper', 'get', 'papers/a'],
    ['paper', 'get', 'papers/b'],
    ['paper', 'tag', 'list'],
  ])
})

test('details are fetched once per revision', async () => {
  const { call, asked } = catalog({
    list: [brief('x', { revision: 'rev-cached' })],
    details: { 'papers/x': { authors: ['Grace Hopper'], date: '2020-05' } },
  })
  const first = await queryPapers(call)
  const second = await queryPapers(call)
  assert.deepEqual(first, second)
  assert.equal(asked.filter((args) => args[1] === 'get').length, 1)
})

test('a row whose paper get fails still lists, without authors', async () => {
  const { call } = catalog({ list: [brief('f', { revision: 'rev-unreadable' })] })
  const listed = await queryPapers(call)
  assert.ok(listed.ok)
  assert.equal(listed.rows.length, 1)
  assert.equal(listed.rows[0]?.title, 'Paper f')
  assert.deepEqual(listed.rows[0]?.authors, [])
  assert.equal(listed.rows[0]?.year, '')
})

test('a query is forwarded and a limit stops after the selected rows', async () => {
  const { call, asked } = catalog({
    list: [brief('q1'), brief('q2'), brief('q3')],
    details: { 'papers/q1': { authors: [], date: '2024' }, 'papers/q2': { authors: [], date: '2024' } },
  })
  const listed = await queryPapers(call, { query: '  atlas ', limit: 2 })
  assert.ok(listed.ok)
  assert.deepEqual(asked[0], ['paper', 'list', '--limit', '200', '--query', 'atlas'])
  assert.deepEqual(listed.rows.map((row) => row.id), ['q1', 'q2'])
  assert.equal(listed.truncated, true)
  assert.deepEqual(asked.filter((args) => args[1] === 'get').map((args) => args[2]), ['papers/q1', 'papers/q2'])
})

test('a failed listing is returned as it was', async () => {
  const call: CliCall = async () => refused('vault_not_found', 'unknown vault lab')
  const listed = await queryPapers(call)
  assert.equal(listed.ok, false)
  assert.deepEqual(!listed.ok && listed.failure, { code: 'vault_not_found', message: 'unknown vault lab' })
})

test('a failed tag list only drops the colors', async () => {
  const { call } = catalog({ list: [brief('t', { tags: ['survey'], revision: 'rev-uncolored' })], tags: [], tagListFails: true })
  const listed = await queryPapers(call)
  assert.ok(listed.ok)
  assert.deepEqual(listed.rows[0]?.tags, [{ name: 'survey' }])
})

test('the reading state changes at the listed revision', async () => {
  const asked: string[][] = []
  const call: CliCall = async (args) => {
    asked.push([...args])
    return document({ id: 'a', state: args.includes('unread') ? 'unread' : 'read' })
  }
  const result = await updateReadState(call, 'papers/a', false, 'rev-1')
  assert.deepEqual(asked, [['paper', 'update', 'papers/a', '--state', 'unread', '--if-revision', 'rev-1']])
  assert.equal(result.ok, true)
})

test('a stale revision is re-read and the update retried once', async () => {
  const asked: string[][] = []
  const call: CliCall = async (args) => {
    asked.push([...args])
    if (args[1] === 'get') return document({ id: 'a', revision: 'rev-2' })
    return args.at(-1) === 'rev-2'
      ? document({ id: 'a', state: 'read' })
      : refused('revision_conflict', 'The resource has changed; current revision: rev-2')
  }
  const result = await updateReadState(call, 'papers/a', true, 'rev-1')
  assert.deepEqual(asked, [
    ['paper', 'update', 'papers/a', '--state', 'read', '--if-revision', 'rev-1'],
    ['paper', 'get', 'papers/a'],
    ['paper', 'update', 'papers/a', '--state', 'read', '--if-revision', 'rev-2'],
  ])
  assert.equal(result.ok, true)
})

test('other refusals are not retried', async () => {
  let updates = 0
  const call: CliCall = async () => {
    updates += 1
    return refused('paper_not_found', "No paper for ref 'papers/a'")
  }
  const result = await updateReadState(call, 'papers/a', true, 'rev-1')
  assert.equal(result.ok, false)
  assert.equal(updates, 1)
})

test('an unreadable current revision keeps the first refusal', async () => {
  const call: CliCall = async (args) => args[1] === 'get'
    ? refused('paper_not_found', "No paper for ref 'papers/a'")
    : refused('revision_conflict', 'The resource has changed; current revision: rev-2')
  const result = await updateReadState(call, 'papers/a', true, 'rev-1')
  assert.deepEqual(result, { ok: false, failure: { code: 'revision_conflict', message: 'The resource has changed; current revision: rev-2' } })
})

test('recommended version gate and enriched paper rows expose folders, tags, disk assets and sqlite supplements', async () => {
  assert.equal(RECOMMENDED_CLI_VERSION, '0.20.3')
  assert.equal(isRecommendedVersion('0.20.1'), false)
  assert.equal(isRecommendedVersion('0.20.3'), true)
  assert.deepEqual(collectPaperFolders(['papers/top', 'papers/nlp/rag/p1', 'papers/cv/p2']), [
    'papers/cv',
    'papers/nlp',
    'papers/nlp/rag',
  ])

  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-enriched-'))
  try {
    await mkdir(path.join(vault, '.agentero'), { recursive: true })
    await mkdir(path.join(vault, 'papers/nlp/attention/translations'), { recursive: true })
    await writeFile(path.join(vault, 'papers/nlp/attention/attention.pdf'), '%PDF-1.4')
    await writeFile(path.join(vault, 'papers/nlp/attention/translations/translated.pdf'), '%PDF-1.4')
    await writeFile(path.join(vault, 'papers/nlp/attention/NOTES.md'), '# Summary\n')
    await writeFile(path.join(vault, 'papers/nlp/attention/review.md'), '# Review\n')

    const db = new DatabaseSync(path.join(vault, '.agentero/catalog.sqlite'))
    db.exec(`
      CREATE TABLE papers (
        path TEXT PRIMARY KEY, type TEXT, citation_count INTEGER, added_at TEXT, updated_at TEXT,
        volume TEXT, issue TEXT, pages TEXT, publisher TEXT, place TEXT, series TEXT, language TEXT,
        isbn TEXT, issn TEXT, pmid TEXT, pdf_url TEXT, html_url TEXT, source_url TEXT,
        bibtex_key TEXT, zotero_item_type TEXT, creators_json TEXT
      );
      INSERT INTO papers (path, type, citation_count, added_at, updated_at, bibtex_key, zotero_item_type)
      VALUES ('papers/nlp/attention', 'arxiv', 120000, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 'vaswani2017attention', 'preprint');
    `)
    db.close()

    const { call } = catalog({
      list: [brief('attention', { path: 'papers/nlp/attention', tags: ['Transformers'], revision: 'rev-att-1' })],
      details: {
        'papers/nlp/attention': {
          authors: ['Ashish Vaswani'],
          venue: 'NeurIPS',
          date: '2017-06',
          doi: '10.48550/arXiv.1706.03762',
          arxiv: '1706.03762',
          status: 'active',
          abstract: 'Self-attention transformer.',
        },
      },
      tags: [{ name: 'Transformers', color: 'blue', count: 3 }],
    })

    const enriched = await queryEnrichedPapers(call, vault)
    assert.ok(enriched.ok)
    assert.deepEqual(enriched.folders, ['papers/nlp'])
    assert.deepEqual(enriched.allTags, [{ name: 'Transformers', color: 'blue', count: 3 }])
    const row = enriched.rows[0]!
    assert.equal(row.folder, 'papers/nlp')
    assert.equal(row.venue, 'NeurIPS')
    assert.equal(row.arxivId, '1706.03762')
    assert.equal(row.citationCount, 120000)
    assert.equal(row.addedAt, '2026-01-01T00:00:00Z')
    assert.equal(row.hasPdf, true)
    assert.equal(row.pdfPath, 'papers/nlp/attention/attention.pdf')
    assert.deepEqual(row.translatedPdfs, ['papers/nlp/attention/translations/translated.pdf'])
    assert.equal(row.noteCount, 2)
    assert.equal(row.notesPath, 'papers/nlp/attention/NOTES.md')
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
})
