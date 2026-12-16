// Klodel 67435/67442 (card 46c66de0): after a context-guard restart Dave and Kernel parked on Claude Code's
// folder-trust dialog ("This folder is part of the repository at: /Users/klodel/marveen. Saying yes trusts that
// whole repository"), because projects["/Users/klodel/marveen"].hasTrustDialogAccepted was false in their
// .claude.json while projects["<repo>/agents/<name>"] was true. stampProjectTrustForDir now stamps the trust flag
// of the git repository root that holds the agent dir as well. These cases run the real function in a child
// (agent-process.ts spawns helpers on import) against throwaway .claude.json files.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const agentProcess = join(here, '..', 'web', 'agent-process.ts')

type Out = { stamped: boolean[]; roots: Record<string, string | null> }

// Calls stampProjectTrustForDir(dotClaude, projectDir) once per entry of `runs`, and gitRepoRootFor for `probe`
// dirs when the export exists (null otherwise, so the red-first run against the old file fails on the trust
// assertions rather than on a missing export).
function run(dotClaude: string, runs: string[], probe: string[] = []): Out {
  const tmp = mkdtempSync(join(tmpdir(), 'ptr-child-'))
  const file = join(tmp, 'child.mjs')
  writeFileSync(file, `
    const proc = await import(${JSON.stringify(agentProcess)})
    const [dotClaude, runs, probe] = [process.argv[2], JSON.parse(process.argv[3]), JSON.parse(process.argv[4])]
    const stamped = runs.map((d) => proc.stampProjectTrustForDir(dotClaude, d))
    const roots = {}
    for (const d of probe) roots[d] = typeof proc.gitRepoRootFor === 'function' ? proc.gitRepoRootFor(d) : 'NO-EXPORT'
    process.stdout.write('\\nRESULT ' + JSON.stringify({ stamped, roots }) + '\\n'); process.exit(0)
  `)
  const r = spawnSync(process.execPath, ['--import', 'tsx', file, dotClaude, JSON.stringify(runs), JSON.stringify(probe)], {
    encoding: 'utf-8',
    timeout: 60000,
  })
  rmSync(tmp, { recursive: true, force: true })
  const line = r.stdout.split('\n').find((l) => l.startsWith('RESULT '))
  if (!line) throw new Error('child gave no RESULT: ' + r.stderr.slice(-800))
  return JSON.parse(line.slice(7)) as Out
}

const projects = (p: string): Record<string, Record<string, unknown>> =>
  (JSON.parse(readFileSync(p, 'utf-8')) as { projects: Record<string, Record<string, unknown>> }).projects

describe('stampProjectTrustForDir: the repository root that holds the agent dir is trusted too', () => {
  let base = ''
  let repo = ''
  let agentDir = ''
  let dot = ''
  beforeEach(() => {
    // realpath: on macOS tmpdir() is under /var, a link to /private/var; the function stamps both spellings.
    base = realpathSync(mkdtempSync(join(tmpdir(), 'ptr-')))
    repo = join(base, 'marveen')
    agentDir = join(repo, 'agents', 'dave')
    mkdirSync(join(repo, '.git'), { recursive: true })
    mkdirSync(agentDir, { recursive: true })
    dot = join(base, 'cfg', '.claude.json')
    mkdirSync(dirname(dot), { recursive: true })
  })
  afterEach(() => { rmSync(base, { recursive: true, force: true }) })

  it('a fresh config gets the repo root trusted and the agent dir fully stamped', () => {
    writeFileSync(dot, '{}\n')
    const out = run(dot, [agentDir])
    expect(out.stamped).toEqual([true])
    const p = projects(dot)
    expect(p[repo]).toEqual({ hasTrustDialogAccepted: true })
    expect(p[agentDir]).toMatchObject({ hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true })
  })

  it('the measured 12-16 state (agent dir true, root false) flips only the root trust flag and keeps its other fields', () => {
    writeFileSync(dot, JSON.stringify({
      hasCompletedOnboarding: true,
      projects: {
        [agentDir]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 3 },
        [repo]: { hasTrustDialogAccepted: false, allowedTools: ['x'], lastCost: 1.5 },
      },
    }))
    const out = run(dot, [agentDir])
    expect(out.stamped).toEqual([true])
    const p = projects(dot)
    expect(p[repo]).toEqual({ hasTrustDialogAccepted: true, allowedTools: ['x'], lastCost: 1.5 })
    expect(p[agentDir]).toEqual({ hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 3 })
  })

  it('an already trusted root and dir is a no-op: false, and the file is not rewritten', () => {
    writeFileSync(dot, '{}\n')
    run(dot, [agentDir])
    const before = readFileSync(dot, 'utf-8')
    const mtime = statSync(dot).mtimeMs
    const out = run(dot, [agentDir])
    expect(out.stamped).toEqual([false])
    expect(readFileSync(dot, 'utf-8')).toBe(before)
    expect(statSync(dot).mtimeMs).toBe(mtime)
  })

  it('a linked worktree (.git is a file) is found as the root', () => {
    rmSync(join(repo, '.git'), { recursive: true, force: true })
    writeFileSync(join(repo, '.git'), 'gitdir: /nowhere\n')
    writeFileSync(dot, '{}\n')
    const out = run(dot, [agentDir], [agentDir])
    expect(out.roots[agentDir]).toBe(repo)
    expect(projects(dot)[repo]).toEqual({ hasTrustDialogAccepted: true })
  })

  it('an agent dir that is its own repository adds no separate root entry', () => {
    mkdirSync(join(agentDir, '.git'))
    writeFileSync(dot, '{}\n')
    const out = run(dot, [agentDir], [agentDir])
    expect(out.roots[agentDir]).toBe(agentDir)
    const p = projects(dot)
    expect(Object.keys(p)).toEqual([agentDir])
    expect(p[agentDir]).toMatchObject({ hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true })
  })

  it('outside any repository nothing but the dir is stamped', () => {
    const lone = join(base, 'lone', 'agent')
    mkdirSync(lone, { recursive: true })
    writeFileSync(dot, '{}\n')
    const out = run(dot, [lone], [lone])
    expect(out.roots[lone]).toBeNull()
    expect(Object.keys(projects(dot))).toEqual([lone])
  })

  it('a parent above the repository is never trusted: only the nearest .git counts', () => {
    mkdirSync(join(base, '.git'))
    writeFileSync(dot, '{}\n')
    run(dot, [agentDir])
    const p = projects(dot)
    expect(p[repo]).toEqual({ hasTrustDialogAccepted: true })
    expect(p[base]).toBeUndefined()
  })
})
