import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import {
  createWorkspaceVaultResolver,
  decodeWorkspaceHeader,
  findWorkspaceVault,
  resolveVaultForWorkspace,
  selectVault,
} from '../lib/vault.js'

async function makeTempDir(prefix) {
  const raw = await mkdtemp(path.join(tmpdir(), prefix))
  return realpath(raw)
}

async function seedVault(dir) {
  await mkdir(path.join(dir, '.agentero'), { recursive: true })
  await writeFile(path.join(dir, '.agentero', 'catalog.sqlite'), '')
}

test('opens session workspace directly when workspace or ancestor is an Agentero vault', async () => {
  const root = await makeTempDir('agentero-ws-vault-')
  try {
    const vaultA = path.join(root, 'tool-agent')
    const subDir = path.join(vaultA, 'thesis', 'chapters')
    const fallbackVault = path.join(root, 'fallback-vault')
    await mkdir(subDir, { recursive: true })
    await mkdir(fallbackVault, { recursive: true })
    await seedVault(vaultA)
    await seedVault(fallbackVault)

    assert.equal(await findWorkspaceVault(vaultA), vaultA)
    assert.equal(await findWorkspaceVault(subDir), vaultA)

    const info = await resolveVaultForWorkspace(
      { vault: fallbackVault, recentVaults: [], followWorkspace: true },
      subDir,
      true,
    )
    assert.equal(info.path, vaultA)
    assert.equal(info.name, 'tool-agent')
    assert.equal(info.source, 'workspace')
    assert.equal(info.followWorkspace, true)
    assert.equal(info.configuredPath, fallbackVault)
    assert.equal(info.workspacePath, subDir)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('prefers the active session workspace over a configured fallback vault by default', async () => {
  const root = await makeTempDir('agentero-ws-active-')
  try {
    const vaultA = path.join(root, 'session-vault')
    const subDir = path.join(vaultA, 'chapters')
    const fallbackVault = path.join(root, 'fallback-vault')
    await mkdir(subDir, { recursive: true })
    await mkdir(fallbackVault, { recursive: true })
    await seedVault(vaultA)
    await seedVault(fallbackVault)

    const resolver = createWorkspaceVaultResolver({
      async initVault(dir) { return dir },
      async getActiveSessionCwd() { return subDir },
    })
    const info = await resolveVaultForWorkspace(
      { vault: fallbackVault, recentVaults: [], followWorkspace: true },
      undefined,
      true,
      resolver,
    )
    assert.equal(info.path, vaultA)
    assert.equal(info.source, 'workspace')
    assert.equal(info.configuredPath, fallbackVault)
    assert.equal(info.workspacePath, subDir)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('auto-initializes plain workspace directory once across concurrent requests', async () => {
  const root = await makeTempDir('agentero-ws-init-')
  try {
    const plainWs = path.join(root, 'fresh-workspace')
    await mkdir(plainWs, { recursive: true })
    let initCalls = 0
    const resolver = createWorkspaceVaultResolver({
      async initVault(realDir) {
        initCalls += 1
        await seedVault(realDir)
        return realDir
      },
    })

    const [r1, r2] = await Promise.all([
      resolveVaultForWorkspace({ vault: '', recentVaults: [], followWorkspace: true }, plainWs, false, resolver),
      resolveVaultForWorkspace({ vault: '', recentVaults: [], followWorkspace: true }, plainWs, false, resolver),
    ])
    assert.equal(initCalls, 1)
    assert.equal(r1.path, plainWs)
    assert.equal(r1.source, 'workspace')
    assert.equal(r2.path, plainWs)
    assert.equal(r2.source, 'workspace')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('respects followWorkspace=false and falls back to configured vault', async () => {
  const root = await makeTempDir('agentero-ws-fixed-')
  try {
    const vaultA = path.join(root, 'ws-vault')
    const fixedVault = path.join(root, 'fixed-vault')
    await mkdir(vaultA, { recursive: true })
    await mkdir(fixedVault, { recursive: true })
    await seedVault(vaultA)
    await seedVault(fixedVault)

    const resolver = createWorkspaceVaultResolver({
      async initVault(dir) { return dir },
    })
    const info = await resolveVaultForWorkspace(
      { vault: fixedVault, recentVaults: [], followWorkspace: false },
      vaultA,
      false,
      resolver,
    )
    assert.equal(info.path, fixedVault)
    assert.equal(info.source, 'configured')
    assert.equal(info.followWorkspace, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('decodes workspace header and supports clearing configured fallback vault', async () => {
  assert.equal(
    decodeWorkspaceHeader(encodeURIComponent('/Users/philfan/l/tool-agent')),
    '/Users/philfan/l/tool-agent',
  )
  let persisted = null
  const cleared = await selectVault(
    { vault: '/Users/philfan/l/tool-agent', recentVaults: [], followWorkspace: true },
    '   ',
    async (next) => { persisted = next },
  )
  assert.equal(cleared.vault, '')
  assert.deepEqual(cleared.recentVaults, ['/Users/philfan/l/tool-agent'])
  assert.deepEqual(persisted, cleared)
})
