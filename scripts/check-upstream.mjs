#!/usr/bin/env node
/**
 * Check whether the upstream Agentero plugin has moved ahead of this fork.
 *
 * Usage (from the repository root):
 *   node scripts/check-upstream.mjs            # fetch + report
 *   node scripts/check-upstream.mjs --probe    # also trial-apply our commits in a temp worktree
 *   node scripts/check-upstream.mjs --no-fetch # use cached upstream/main
 *
 * This script never changes the working tree. --probe uses a detached,
 * temporary worktree and removes it again, even when cherry-pick conflicts.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const remote = process.env.UPSTREAM_REMOTE || 'upstream'
const options = new Set(process.argv.slice(2))
const gitOptions = { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }

function git(...args) {
  return execFileSync('git', args, gitOptions).trim()
}

function run(...args) {
  return spawnSync('git', args, gitOptions)
}

function lines(value) {
  return (value || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
}

function refExists(ref) {
  return run('rev-parse', '--verify', '--quiet', ref).status === 0
}

function versionAt(ref) {
  const parsed = run('show', `${ref}:package.json`)
  if (parsed.status !== 0) return '未知'
  try {
    return JSON.parse(parsed.stdout).version || '未知'
  } catch {
    return '未知'
  }
}

function commitTitle(ref) {
  return git('show', '-s', '--format=%h %s', ref)
}

if (!options.has('--no-fetch')) {
  const fetched = run('fetch', remote, '--quiet')
  if (fetched.status !== 0) {
    console.warn(`⚠ 无法从 ${remote} 获取更新，先使用本地缓存的 ${remote}/main：${(fetched.stderr || '').trim().split(/\r?\n/)[0] || '网络错误'}`)
  }
}

const upstreamMain = `${remote}/main`
if (!refExists(upstreamMain)) {
  console.error(`找不到 ${upstreamMain}。请确认已经添加远程 ${remote} 并执行过 git fetch ${remote}。`)
  process.exit(2)
}

const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
const forkRef = refExists('refs/heads/ink') ? 'ink' : 'HEAD'
let base = run('merge-base', forkRef, upstreamMain)
base = base.status === 0 ? base.stdout.trim() : ''
if (!base) {
  // A shallow clone can lack the shared history; the original base tag still identifies it.
  base = refExists('refs/tags/v0.2.0') ? git('rev-parse', 'v0.2.0') : ''
}
if (!base) {
  console.error('找不到分叉基线与上游的共同祖先；请先 git fetch --unshallow 或确认分支历史。')
  process.exit(2)
}

const upstreamHead = git('rev-parse', '--short', upstreamMain)
const baseShort = git('rev-parse', '--short', base)
const forkHead = git('rev-parse', '--short', forkRef)
const aheadCount = Number(git('rev-list', '--count', `${base}..${upstreamMain}`))
const forkCommitCount = Number(git('rev-list', '--count', `${base}..${forkRef}`))
const upstreamTag = run('describe', '--tags', '--abbrev=0', upstreamMain)

console.log('=== Agentero 上游更新检查 ===')
console.log(`上游 ${upstreamMain.padEnd(16)} ${upstreamHead}  package.json=${versionAt(upstreamMain)}  ${upstreamTag.status === 0 ? '最近 tag=' + upstreamTag.stdout.trim() : '尚无 tag'}`)
console.log(`当前本地分支 ${branch.padEnd(7)} ${forkHead}  package.json=${versionAt(forkRef)}`)
console.log(`分叉基线 ${baseShort}  package.json=${versionAt(base)}`)
console.log(`上游领先 ${baseShort}：${aheadCount} 个提交；本地自有提交：${forkCommitCount} 个`)
console.log('')

if (aheadCount === 0) {
  console.log('结论：已与上游 main 同步，无需适配。')
  process.exit(0)
}

console.log(`结论：上游有 ${aheadCount} 个新提交，需要适配（不会自动覆盖当前已安装插件）。`)
console.log('')
console.log('上游新增提交（最多显示 12 条）：')
const commits = lines(git('log', '--oneline', '--no-decorate', `${base}..${upstreamMain}`))
for (const line of commits.slice(0, 12)) console.log(`  ${line}`)
if (commits.length > 12) console.log(`  …还有 ${commits.length - 12} 个提交`)

const ourFiles = new Set(lines(git('diff', '--name-only', `${base}..${forkRef}`)))
const upstreamFiles = new Set(lines(git('diff', '--name-only', `${base}..${upstreamMain}`)))
const overlap = [...ourFiles].filter((file) => upstreamFiles.has(file)).sort()
console.log('')
console.log(`上游改动文件 ${upstreamFiles.size} 个；本分叉改动文件 ${ourFiles.size} 个；路径重叠 ${overlap.length} 个：`)
for (const file of overlap) console.log(`  ~ ${file}`)

if (options.has('--probe')) {
  console.log('')
  console.log('=== 试移植（临时 worktree，不改当前分支/文件） ===')
  const probeDir = join(repo, `.sync-probe-${process.pid}`)
  const ourCommits = lines(git('rev-list', '--reverse', `${base}..${forkRef}`))
  const conflicts = new Set()
  let applied = 0
  let failed = null
  let failedSubject = ''
  let addError = ''
  try {
    const added = run('worktree', 'add', '--detach', probeDir, upstreamMain, '--quiet')
    if (added.status !== 0) {
      addError = (added.stderr || added.stdout || '').trim()
    } else {
      for (const sha of ourCommits) {
        const picked = run('-C', probeDir, 'cherry-pick', '--no-commit', sha)
        if (picked.status === 0) {
          applied += 1
          continue
        }
        failed = sha
        failedSubject = git('show', '-s', '--format=%s', sha)
        const unmerged = run('-C', probeDir, 'diff', '--name-only', '--diff-filter=U')
        for (const file of lines(unmerged.stdout)) conflicts.add(file)
        // A failed cherry-pick can stop before reporting unmerged paths in rare cases.
        if (conflicts.size === 0) {
          conflicts.add('(未能列出冲突路径，请手动检查)')
        }
        break
      }
    }
  } finally {
    run('-C', probeDir, 'cherry-pick', '--abort')
    run('worktree', 'remove', '--force', probeDir)
    try { rmSync(probeDir, { recursive: true, force: true }) } catch { /* ignore */ }
    run('worktree', 'prune')
  }

  if (addError) {
    console.log(`无法创建临时 worktree：${addError.split(/\r?\n/)[0]}`)
  } else if (failed === null) {
    console.log(`试移植：${ourCommits.length} 个自有提交全部干净应用（${applied} 个），未发现冲突。`)
    console.log('提示：无文本冲突不等于运行正确，仍需构建、测试并在隔离 profile 验收。')
  } else {
    console.log(`试移植：${ourCommits.length} 个自有提交中，前 ${applied} 个干净应用；在 ${failed.slice(0, 7)}「${failedSubject}」处冲突，共 ${conflicts.size} 个冲突文件：`)
    for (const file of [...conflicts].sort()) console.log(`  ! ${file}`)
    console.log('提示：需要按 docs/UPSTREAM-SYNC.md 的适配清单逐个处理，并重新构建/测试/打包。')
  }
}

console.log('')
console.log(`下一步：阅读 docs/UPSTREAM-SYNC.md，或直接把本报告交给助手说「按报告适配上游」。`)
