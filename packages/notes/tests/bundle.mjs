/** Bundle a TypeScript test harness with esbuild and import it in Node. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { after } from 'node:test'

const here = dirname(fileURLToPath(import.meta.url))

export async function loadHarness(entry) {
  const { build } = await import('esbuild')
  const dir = await mkdtemp(join(tmpdir(), 'agentero-notes-tests-'))
  after(() => rm(dir, { recursive: true, force: true }))
  const outfile = join(dir, 'harness.mjs')
  await build({
    entryPoints: [join(here, entry)],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
    // Mirrors scripts/build-client.mjs: MathML output does not need KaTeX CSS.
    // React is provided by the DSH host at runtime; the pure modules under
    // test never render, so a stub keeps Plate's React entry points loadable.
    plugins: [{
      name: 'test-stubs',
      setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /\.css$/ }, args => ({ path: args.path, namespace: 'css-stub' }))
        pluginBuild.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({ contents: '', loader: 'js' }))
        pluginBuild.onResolve({ filter: /^react(?:-dom)?(?:\/.*)?$/ }, args => ({ path: args.path, namespace: 'react-stub' }))
        pluginBuild.onLoad({ filter: /.*/, namespace: 'react-stub' }, () => ({
          contents: 'const noop = () => undefined; module.exports = new Proxy(noop, { get: (_t, key) => key === "__esModule" ? false : noop });',
          loader: 'js',
        }))
      },
    }],
  })
  return import(pathToFileURL(outfile).href)
}
