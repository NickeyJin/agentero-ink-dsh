import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

// Test the publishable artifacts, including pnpm's workspace version rewrite.
const destination = mkdtempSync(resolve('.pack-'))
try {
  execFileSync('pnpm', ['-r', '--include-workspace-root', 'pack', '--pack-destination', destination])
  const packages = new Map()
  for (const name of readdirSync(destination).filter(file => file.endsWith('.tgz'))) {
    const file = join(destination, name)
    const read = path => execFileSync('tar', ['-xOf', file, 'package/' + path], { encoding: 'utf8' })
    const manifest = JSON.parse(read('package.json'))
    const entries = new Set(execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).split('\n'))
    packages.set(manifest.name, { manifest, read, entries })
  }
  assert.equal(packages.size, 5)
  const bundle = packages.get('agentero-dsh')
  const patch = bundle.read('cordis.patch.yml')
  for (const kind of ['host', 'library', 'pdf', 'notes']) {
    const name = 'agentero-dsh-' + kind
    const { manifest, entries } = packages.get(name)
    assert.equal(bundle.manifest.dependencies[name], '^' + manifest.version)
    assert.ok(patch.includes(name), name)
    for (const key of ['.', './client']) {
      for (const field of ['types', 'default']) {
        const path = manifest.exports[key][field].replace(/^\.\//, '')
        assert.ok(entries.has('package/' + path), name + ' missing ' + path)
      }
    }
    if (kind === 'host') assert.ok(entries.has('package/src/translation/MOTIF-LICENSE.txt'))
    console.log(name, manifest.version, 'OK')
  }
} finally {
  rmSync(destination, { recursive: true, force: true })
}
