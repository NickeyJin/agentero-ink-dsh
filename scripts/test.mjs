import { build } from 'esbuild'
import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

// Node skips test files inside node_modules. Compile browser-only TypeScript
// tests into a disposable directory alongside the workspace packages.
const outdir = mkdtempSync('.test-')
try {
  await build({
    entryPoints: globSync('packages/pdf/tests/*.test.ts'),
    platform: 'node', bundle: true, format: 'esm', outdir,
    outExtension: { '.js': '.mjs' },
  })
  const result = spawnSync(process.execPath, ['--test',
    ...globSync('packages/*/tests/*.test.mjs'),
    'packages/host/tests/cli.test.ts',
    ...globSync(join(outdir, '*.mjs')),
  ], { stdio: 'inherit' })
  process.exitCode = result.status ?? 1
} finally {
  rmSync(outdir, { recursive: true, force: true })
}
