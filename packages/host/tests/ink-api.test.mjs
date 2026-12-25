import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { apply } from '../lib/index.js'
import { writeMark } from '../lib/marks-store.js'
import { vaultScope } from '../lib/vault.js'

const require = createRequire(import.meta.url)
const { PDFDocument, StandardFonts } = require('pdf-lib')

/** Register the real host route on a fake Cordis context and serve it on loopback. */
async function withHost(vault, run) {
  let route
  let dispose
  const ctx = {
    agents: {},
    tools: { register: () => () => {} },
    webServer: {
      host: '127.0.0.1',
      register: (value) => {
        route = value
        return () => {}
      },
    },
    get: () => undefined,
    effect: (fn) => {
      dispose = fn()
    },
  }
  apply(ctx, { vault })
  assert.ok(route, 'web route registered')
  const server = createServer((req, res) => {
    route.handler(req, res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const scope = vaultScope(vault)
  const call = (pathname, init = {}) => fetch(`http://127.0.0.1:${port}${pathname}`, {
    ...init,
    headers: { 'x-agentero-vault': scope, ...(init.headers ?? {}) },
  })
  try {
    await run({ call, port })
  } finally {
    await new Promise(resolve => server.close(resolve))
    if (dispose !== undefined) dispose()
  }
}

/** Point `os.homedir()` at a throwaway directory so exports never reach the real Downloads. */
async function withFakeHome(run) {
  const home = await mkdtemp(path.join(tmpdir(), 'agentero-home-'))
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  process.env.HOME = home
  process.env.USERPROFILE = home
  try {
    await run(home)
  } finally {
    if (before.HOME === undefined) delete process.env.HOME
    else process.env.HOME = before.HOME
    if (before.USERPROFILE === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = before.USERPROFILE
    await rm(home, { recursive: true, force: true })
  }
}

async function makeSourcePdf() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([600, 800])
  page.drawText('Ink API test page', { x: 60, y: 700, size: 18, font })
  return Buffer.from(await doc.save())
}

const STROKE = {
  id: 'stroke-1',
  page: 1,
  color: '#1f2937',
  width: 6,
  points: [{ x: 0.2, y: 0.3, p: 0.8 }, { x: 0.3, y: 0.35, p: 0.2 }, { x: 0.4, y: 0.36 }],
}

test('GET/PUT /agentero/api/ink round-trips and validates the body', async () => {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-ink-api-'))
  const paper = path.join(vault, 'papers', 'group', 'paper')
  await mkdir(paper, { recursive: true })
  await writeFile(path.join(paper, 'paper.pdf'), await makeSourcePdf())
  try {
    await withHost(vault, async ({ call }) => {
      const ref = encodeURIComponent('papers/group/paper')
      const missing = await call(`/agentero/api/ink?ref=${ref}`)
      assert.equal(missing.status, 200)
      assert.deepEqual(await missing.json(), { strokes: [], path: 'papers/group/paper/marks/ink.json' })

      const saved = await call('/agentero/api/ink', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ref: 'papers/group/paper/paper.pdf', strokes: [STROKE] }),
      })
      assert.equal(saved.status, 200)
      const savedBody = await saved.json()
      assert.equal(savedBody.ok, true)
      assert.equal(savedBody.path, 'papers/group/paper/marks/ink.json')
      // Large strokes are not echoed back; the client already has them.
      assert.equal('strokes' in savedBody, false)
      const savedStrokes = JSON.parse(await readFile(path.join(paper, 'marks', 'ink.json'), 'utf8')).strokes
      assert.equal(savedStrokes.length, 1)
      // Default pressure 0.5 filled in for the third point.
      assert.deepEqual(savedStrokes[0].points[2], { x: 0.4, y: 0.36, p: 0.5 })

      const read = await call(`/agentero/api/ink?ref=${ref}`)
      assert.equal(read.status, 200)
      const readBody = await read.json()
      assert.deepEqual(readBody, { strokes: savedStrokes, path: 'papers/group/paper/marks/ink.json' })
      // Stored on disk under marks/ink.json, 2-space JSON + trailing newline.
      const raw = await readFile(path.join(paper, 'marks', 'ink.json'), 'utf8')
      assert.equal(raw.endsWith('\n'), true)
      assert.deepEqual(JSON.parse(raw), { version: 2, strokes: savedStrokes })
      // A legacy stroke without widthNorm is stored with its 500% baseline width.
      assert.equal(savedStrokes[0].widthNorm, 6 / 3060)

      // A new PUT replaces the whole array (client erases by omitting strokes).
      const replaced = await call('/agentero/api/ink', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ref: 'papers/group/paper', strokes: [] }),
      })
      assert.equal(replaced.status, 200)
      assert.deepEqual(await replaced.json(), { ok: true, path: 'papers/group/paper/marks/ink.json' })
      assert.deepEqual(JSON.parse(await readFile(path.join(paper, 'marks', 'ink.json'), 'utf8')).strokes, [])

      // Invalid bodies: 400 {error:'invalid body'}.
      const badBodies = [
        JSON.stringify({ ref: 'papers/group/paper', strokes: 'nope' }),
        JSON.stringify({ ref: 'papers/group/paper', strokes: [{ ...STROKE, width: 0.24 }] }),
        JSON.stringify({ ref: 'papers/group/paper', strokes: [{ ...STROKE, width: 65 }] }),
        JSON.stringify({ ref: 'papers/group/paper', strokes: [{ ...STROKE, color: 'red' }] }),
        JSON.stringify({ ref: 'papers/group/paper', strokes: [{ ...STROKE, points: [] }] }),
        JSON.stringify({ ref: '', strokes: [] }),
        JSON.stringify([]),
        '{broken json',
      ]
      for (const body of badBodies) {
        const response = await call('/agentero/api/ink', { method: 'PUT', headers: { 'content-type': 'application/json' }, body })
        assert.equal(response.status, 400, body)
        assert.deepEqual(await response.json(), { error: 'invalid body' }, body)
      }
      // Rejected writes did not touch the stored (empty) stroke list.
      assert.deepEqual(JSON.parse(await readFile(path.join(paper, 'marks', 'ink.json'), 'utf8')).strokes, [])

      // Path safety and existence reuse the paper rules.
      for (const bad of ['../outside', 'papers/../outside']) {
        const response = await call(`/agentero/api/ink?ref=${encodeURIComponent(bad)}`)
        assert.equal(response.status, 400, bad)
        assert.deepEqual(await response.json(), { error: 'invalid path' }, bad)
        const write = await call('/agentero/api/ink', {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ref: bad, strokes: [STROKE] }),
        })
        assert.equal(write.status, 400, bad)
        assert.deepEqual(await write.json(), { error: 'invalid path' }, bad)
      }
      const missingPaper = await call(`/agentero/api/ink?ref=${encodeURIComponent('papers/group/missing')}`)
      assert.equal(missingPaper.status, 404)
      assert.deepEqual(await missingPaper.json(), { error: 'not found' })
      const emptyRef = await call('/agentero/api/ink?ref=')
      assert.equal(emptyRef.status, 400)
      assert.deepEqual(await emptyRef.json(), { error: 'invalid path' })

      // Method handling mirrors the other routes.
      const wrong = await call('/agentero/api/ink', { method: 'DELETE' })
      assert.equal(wrong.status, 405)
      assert.equal(wrong.headers.get('allow'), 'GET, PUT')
      const post = await call('/agentero/api/ink', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      assert.equal(post.status, 405)
      assert.equal(post.headers.get('allow'), 'GET, PUT')
    })
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
})

test('GET/POST /agentero/api/export/pdf saves a scanned PDF under the home Downloads folder', async () => {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-export-api-'))
  const paper = path.join(vault, 'papers', 'group', 'paper')
  await mkdir(paper, { recursive: true })
  await writeFile(path.join(paper, 'paper.pdf'), await makeSourcePdf())
  try {
    await withFakeHome(async (home) => {
      await withHost(vault, async ({ call, port }) => {
        const downloads = path.join(home, 'Downloads')
        const ref = encodeURIComponent('papers/group/paper')
        // Save a highlight and a stroke through the real APIs first.
        const markResponse = await writeMark(vault, {
          ref: 'papers/group/paper', kind: 'highlight', quote: 'Ink API test page', page: 1,
          rects: [{ x: 60, y: 84, w: 200, h: 22 }], pageSize: { width: 600, height: 800 }, color: 'yellow',
        })
        assert.equal(markResponse.ok, true)
        const inkResponse = await call('/agentero/api/ink', {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ref: 'papers/group/paper', strokes: [STROKE] }),
        })
        assert.equal(inkResponse.status, 200)

        // GET with ?ref= writes the file and answers JSON.
        const response = await call(`/agentero/api/export/pdf?ref=${ref}`)
        assert.equal(response.status, 200)
        assert.match(response.headers.get('content-type') ?? '', /application\/json/)
        const body = await response.json()
        const firstPath = path.join(downloads, 'paper-annotated.pdf')
        assert.equal(body.ok, true)
        assert.equal(body.filename, 'paper-annotated.pdf')
        assert.equal(body.path, firstPath)
        assert.equal(body.pages, 1)
        const bytes = await readFile(firstPath)
        assert.equal(body.bytes, bytes.length)
        assert.equal((await stat(firstPath)).size, bytes.length)
        assert.equal(bytes.subarray(0, 5).toString('latin1'), '%PDF-')
        const doc = await PDFDocument.load(bytes)
        assert.equal(doc.getPageCount(), 1)
        assert.deepEqual(doc.getPage(0).getSize(), { width: 600, height: 800 })

        // POST { ref } addresses the same paper and never overwrites the first file.
        const viaPost = await call('/agentero/api/export/pdf', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ref: 'papers/group/paper/paper.pdf' }),
        })
        assert.equal(viaPost.status, 200)
        const postBody = await viaPost.json()
        assert.equal(postBody.ok, true)
        assert.equal(postBody.filename, 'paper-annotated (2).pdf')
        assert.equal(postBody.path, path.join(downloads, 'paper-annotated (2).pdf'))
        assert.equal(postBody.pages, 1)
        assert.equal((await PDFDocument.load(await readFile(postBody.path))).getPageCount(), 1)
        assert.equal((await readdir(downloads)).length, 2)
        assert.deepEqual((await readFile(firstPath)).subarray(0, 5).toString('latin1'), '%PDF-')

        // Unknown paper and bad refs answer JSON errors and write nothing.
        const missing = await call(`/agentero/api/export/pdf?ref=${encodeURIComponent('papers/group/missing')}`)
        assert.equal(missing.status, 404)
        assert.match(missing.headers.get('content-type') ?? '', /application\/json/)
        assert.deepEqual(await missing.json(), { error: 'not found' })
        const bad = await call(`/agentero/api/export/pdf?ref=${encodeURIComponent('../outside')}`)
        assert.equal(bad.status, 400)
        assert.deepEqual(await bad.json(), { error: 'invalid path' })
        const noRef = await call('/agentero/api/export/pdf')
        assert.equal(noRef.status, 400)
        assert.deepEqual(await noRef.json(), { error: 'invalid path' })
        const badPostRef = await call('/agentero/api/export/pdf', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ref: '../outside' }),
        })
        assert.equal(badPostRef.status, 400)
        assert.deepEqual(await badPostRef.json(), { error: 'invalid path' })

        // Invalid POST bodies.
        for (const body of ['{broken', '[]', '{}', JSON.stringify({ ref: '' }), JSON.stringify({ ref: 42 })]) {
          const badBody = await call('/agentero/api/export/pdf', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body,
          })
          assert.equal(badBody.status, 400, body)
          assert.deepEqual(await badBody.json(), { error: 'invalid body' }, body)
        }
        // Oversized bodies are rejected before parsing (limit 16 KB).
        const huge = await call('/agentero/api/export/pdf', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ref: 'papers/group/paper', pad: 'x'.repeat(20_000) }),
        })
        assert.equal(huge.status, 413)

        // A paper with no annotations still exports as scanned pages.
        const plain = path.join(vault, 'papers', 'group', 'plain')
        await mkdir(plain, { recursive: true })
        await writeFile(path.join(plain, 'plain.pdf'), await makeSourcePdf())
        const plainResponse = await call('/agentero/api/export/pdf', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ref: 'papers/group/plain' }),
        })
        assert.equal(plainResponse.status, 200)
        const plainBody = await plainResponse.json()
        assert.equal(plainBody.filename, 'plain-annotated.pdf')
        assert.equal(plainBody.path, path.join(downloads, 'plain-annotated.pdf'))
        assert.equal((await PDFDocument.load(await readFile(plainBody.path))).getPageCount(), 1)

        // Method handling.
        for (const method of ['DELETE', 'PUT']) {
          const wrong = await call('/agentero/api/export/pdf', { method })
          assert.equal(wrong.status, 405, method)
          assert.equal(wrong.headers.get('allow'), 'GET, POST')
        }

        // Missing vault scope header keeps the existing guard.
        const noScope = await fetch(`http://127.0.0.1:${port}/agentero/api/export/pdf?ref=${ref}`)
        assert.equal(noScope.status, 409)

        // Nothing besides the three exports was written.
        assert.deepEqual((await readdir(downloads)).sort(), ['paper-annotated (2).pdf', 'paper-annotated.pdf', 'plain-annotated.pdf'])
      })
    })
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
})

test('non-ASCII paper names keep their name in the saved export path', async () => {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-export-name-'))
  const dirName = '注意力 论文'
  const fileBase = '注意力 论文'
  const paper = path.join(vault, 'papers', 'group', dirName)
  await mkdir(paper, { recursive: true })
  await writeFile(path.join(paper, `${fileBase}.pdf`), await makeSourcePdf())
  try {
    await withFakeHome(async (home) => {
      await withHost(vault, async ({ call }) => {
        const response = await call('/agentero/api/export/pdf', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ref: `papers/group/${dirName}` }),
        })
        assert.equal(response.status, 200)
        const body = await response.json()
        assert.equal(body.ok, true)
        assert.equal(body.filename, '注意力 论文-annotated.pdf')
        assert.equal(body.path, path.join(home, 'Downloads', '注意力 论文-annotated.pdf'))
        const saved = await readFile(body.path)
        assert.equal(saved.subarray(0, 5).toString('latin1'), '%PDF-')
        assert.equal((await PDFDocument.load(saved)).getPageCount(), 1)
      })
    })
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
})
