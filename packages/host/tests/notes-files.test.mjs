import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  createVaultNote,
  createVaultNotesFolder,
  deleteVaultNote,
  listPaperNotes,
  listVaultNoteTree,
  readVaultFile,
  renameVaultNote,
  writeVaultNote,
} from '../lib/notes-files.js'

test('writes and reads NOTES.md and additional .md notes nested under papers/', async () => {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-notes-'))
  try {
    await mkdir(path.join(vault, 'papers', '3d-vision', 'paper'), { recursive: true })
    const relative = 'papers/3d-vision/paper/NOTES.md'
    const written = await writeVaultNote(vault, relative, '# Notes\n')
    assert.equal(written.status, 200)
    assert.equal(written.path, relative)
    const read = await readVaultFile(vault, relative)
    assert.equal(read.status, 200)
    if (read.status === 200) assert.equal(read.text, '# Notes\n')

    // Additional .md notes in the same paper folder (Motif 0.20+ multi-note support).
    const extra = await createVaultNote(vault, 'papers/3d-vision/paper/review.md', '---\n# comment in frontmatter\ntitle: ignored\n---\n# Deep Review\n')
    assert.equal(extra.status, 200)
    const conflict = await createVaultNote(vault, 'papers/3d-vision/paper/review.md', 'dup')
    assert.equal(conflict.status, 409)

    // PAPER.md body is excluded from paper notes listing by default, and NOTES.md leads.
    await writeFile(path.join(vault, 'papers/3d-vision/paper/PAPER.md'), '# Extracted Body\n')
    const listed = await listPaperNotes(vault, 'papers/3d-vision/paper')
    assert.equal(listed.status, 200)
    if (listed.status === 200) {
      assert.deepEqual(listed.notes, [
        { path: 'papers/3d-vision/paper/NOTES.md', name: 'NOTES.md', title: 'Notes', isDefault: true },
        { path: 'papers/3d-vision/paper/review.md', name: 'review.md', title: 'Deep Review', isDefault: false },
      ])
    }

    // Rename & delete paper notes while protecting PAPER.md and cross-paper moves.
    const renamed = await renameVaultNote(vault, 'papers/3d-vision/paper/review.md', 'papers/3d-vision/paper/ablation.md')
    assert.equal(renamed.status, 200)
    await mkdir(path.join(vault, 'papers', 'only'), { recursive: true })
    const crossPaper = await renameVaultNote(vault, 'papers/3d-vision/paper/ablation.md', 'papers/only/ablation.md')
    assert.equal(crossPaper.status, 400)
    const bodyDelete = await deleteVaultNote(vault, 'papers/3d-vision/paper/PAPER.md')
    assert.equal(bodyDelete.status, 400)
    const deleted = await deleteVaultNote(vault, 'papers/3d-vision/paper/ablation.md')
    assert.equal(deleted.status, 200)

    const shallow = await writeVaultNote(vault, 'papers/only/NOTES.md', 'flat\n')
    assert.equal(shallow.status, 200)
    const missing = await writeVaultNote(vault, 'papers/missing/NOTES.md', 'no dir')
    assert.equal(missing.status, 404)

    for (const refused of [
      'papers/NOTES.md',
      'papers/../NOTES.md',
      'papers/group/../../NOTES.md',
      'notes/../papers/a/NOTES.md',
      'papers/only/marks/evil.md',
      'papers/only/not-markdown.txt',
    ]) {
      const result = await writeVaultNote(vault, refused, 'no')
      assert.equal(result.status, 400, refused)
    }
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
})

test('vault notes tree supports mkdir, exclusive create, rename and delete inside notes/', async () => {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-vault-notes-'))
  try {
    const folder = await createVaultNotesFolder(vault, 'notes/chemistry/catalysis')
    assert.equal(folder.status, 200)
    const badFolder = await createVaultNotesFolder(vault, 'papers/chemistry')
    assert.equal(badFolder.status, 400)

    const created = await createVaultNote(vault, 'notes/chemistry/rxn.md', '# Reaction $\\ce{H2O}$\n')
    assert.equal(created.status, 200)
    const tree1 = await listVaultNoteTree(vault)
    assert.deepEqual(tree1.folders, ['notes/chemistry', 'notes/chemistry/catalysis'])
    assert.deepEqual(tree1.notes, [{ path: 'notes/chemistry/rxn.md', title: 'Reaction $\\ce{H2O}$' }])

    const moved = await renameVaultNote(vault, 'notes/chemistry/rxn.md', 'notes/chemistry/catalysis/water.md')
    assert.equal(moved.status, 200)
    const removed = await deleteVaultNote(vault, 'notes/chemistry/catalysis/water.md')
    assert.equal(removed.status, 200)
    const tree2 = await listVaultNoteTree(vault)
    assert.deepEqual(tree2.notes, [])
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
})

test('two simultaneous revisions cannot silently replace one another or replay across vaults', async () => {
  const { saveAtRevision, noteRevision } = await import('../lib/notes-files.js')
  const fs = await import('node:fs/promises')
  const root = await fs.mkdtemp(path.join(tmpdir(), 'revision-'))
  try {
    await fs.mkdir(path.join(root, 'notes'))
    const file = 'notes/sample.md'
    await fs.writeFile(path.join(root, file), 'initial')
    const revision = noteRevision(root, 'initial')
    assert.equal((await saveAtRevision(root, file, 'wrong', noteRevision('other', 'initial'))).status, 409)
    const results = await Promise.all(['first', 'second'].map(text => saveAtRevision(root, file, text, revision)))
    assert.deepEqual(results.map(r => r.status), [200, 409])
    assert.equal(await fs.readFile(path.join(root, file), 'utf8'), 'first')
  } finally { await fs.rm(root, { recursive: true, force: true }) }
})
