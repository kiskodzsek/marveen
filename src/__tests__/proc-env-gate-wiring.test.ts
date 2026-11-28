// Card b689393d (Klodel 55342, Viktor 51181): the process-environment gate reaches every sub-agent, and the main
// agent its environment branch (Klodel 55346). The hook's own
// behaviour is tested in scripts/hooks/proc-env-gate_test.py; here: the wiring, and that the command the scaffold
// writes really blocks when Claude Code runs it -- the 2026-11-24 / 2026-11-28 shape `pgrep -fl` included.
import { describe, it, expect, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  agentGetsProcEnvGate,
  ensureProcEnvGate,
  injectProcEnvGate,
} from '../web/agent-scaffold.js'
import { MAIN_AGENT_ID, PROJECT_ROOT } from '../config.js'

type Entry = { matcher?: string; hooks: { command: string; timeout?: number }[] }
const ptu = (s: { hooks?: { PreToolUse?: Entry[] } }): Entry[] => s.hooks?.PreToolUse ?? []
const mine = (entries: Entry[]) => entries.filter((e) => JSON.stringify(e).includes('proc-env-gate.py'))
const firesFor = (entries: Entry[], tool: string) =>
  mine(entries).some((e) => new RegExp(`^(?:${e.matcher ?? '.*'})$`).test(tool))

// Run a hook command the way Claude Code does: a shell, the PreToolUse JSON on stdin.
function runHook(command: string, bashCommand: string): number {
  const p = spawnSync('bash', ['-c', command], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: bashCommand } }),
    encoding: 'utf-8',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', CLAUDE_PROJECT_DIR: PROJECT_ROOT },
    timeout: 20000,
  })
  return p.status ?? -1
}

describe('proc env gate wiring (b689393d)', () => {
  const TEST_AGENT = 'proc-env-gate-test-agent'
  const testAgentDir = join(PROJECT_ROOT, 'agents', TEST_AGENT)
  const settingsPath = join(testAgentDir, '.claude', 'settings.json')

  afterEach(() => {
    rmSync(testAgentDir, { recursive: true, force: true })
  })

  it('every sub-agent gets it, the main agent does not', () => {
    expect(agentGetsProcEnvGate(TEST_AGENT)).toBe(true)
    expect(agentGetsProcEnvGate(MAIN_AGENT_ID)).toBe(false)
  })

  it('inject writes one Bash entry, idempotently, and drops a stale one', () => {
    const settings = { hooks: { PreToolUse: [
      { matcher: 'Read', hooks: [{ command: 'python3 /x/other-hook.py' }] },
      { matcher: 'Edit', hooks: [{ command: 'python3 /old/proc-env-gate.py' }] },
    ] } }
    injectProcEnvGate(settings as unknown as Record<string, unknown>)
    injectProcEnvGate(settings as unknown as Record<string, unknown>)
    const entries = ptu(settings)
    expect(mine(entries)).toHaveLength(1)
    expect(mine(entries)[0].matcher).toBe('Bash')
    expect(mine(entries)[0].hooks[0].timeout).toBe(10)
    expect(firesFor(entries, 'Bash')).toBe(true)
    expect(entries.some((e) => JSON.stringify(e).includes('other-hook.py'))).toBe(true)
  })

  it('the written command blocks the incident shapes and allows the replacements (run as Claude Code does)', () => {
    const settings = {}
    injectProcEnvGate(settings)
    const command = mine(ptu(settings))[0].hooks[0].command
    expect(runHook(command, 'pgrep -fl vitest')).toBe(2)
    expect(runHook(command, 'ps eww -p 123')).toBe(2)
    expect(runHook(command, 'ps aux')).toBe(2)
    expect(runHook(command, 'pgrep -f vitest')).toBe(0)
    expect(runHook(command, 'ps -o pid,etime,comm -p 123')).toBe(0)
    expect(runHook(command, 'ps -axo pid,etime,command | grep codex')).toBe(0)
    expect(runHook(command, 'git status')).toBe(0)
  })

  it('ensureProcEnvGate wires an existing sub-agent once, replaces a wrong matcher, then settles', () => {
    mkdirSync(join(testAgentDir, '.claude'), { recursive: true })
    const wrong = { matcher: 'Read', hooks: [{ type: 'command', command: `python3 "${join(PROJECT_ROOT, 'scripts', 'hooks', 'proc-env-gate.py')}"`, timeout: 10 }] }
    writeFileSync(settingsPath, JSON.stringify({ hooks: { PreToolUse: [wrong] } }, null, 2))
    expect(ensureProcEnvGate(TEST_AGENT)).toBe(true)
    expect(ensureProcEnvGate(TEST_AGENT)).toBe(false)
    const entries = ptu(JSON.parse(readFileSync(settingsPath, 'utf-8')))
    expect(mine(entries)).toHaveLength(1)
    expect(firesFor(entries, 'Bash')).toBe(true)
  })

  it('ensureProcEnvGate writes back an entry taken out of a sub-agent settings file', () => {
    mkdirSync(join(testAgentDir, '.claude'), { recursive: true })
    writeFileSync(settingsPath, JSON.stringify({ permissions: { allow: [] } }, null, 2))
    expect(ensureProcEnvGate(TEST_AGENT)).toBe(true)
    const s = JSON.parse(readFileSync(settingsPath, 'utf-8'))
    expect(s.permissions).toEqual({ allow: [] })
    expect(firesFor(ptu(s), 'Bash')).toBe(true)
  })

  it('leaves the main agent and a never-spawned agent alone', () => {
    expect(ensureProcEnvGate(MAIN_AGENT_ID)).toBe(false)
    expect(ensureProcEnvGate(TEST_AGENT)).toBe(false)
  })

  it('the main agent: the repo-shipped project settings carry the environment branch only (Klodel 55346)', () => {
    const project = JSON.parse(readFileSync(join(PROJECT_ROOT, '.claude', 'settings.json'), 'utf-8'))
    const entries = mine(ptu(project))
    expect(entries).toHaveLength(1)
    expect(entries[0].matcher).toBe('Bash')
    expect(entries[0].hooks[0].timeout).toBe(10)
    const command = entries[0].hooks[0].command
    expect(command).toBe('python3 "$CLAUDE_PROJECT_DIR/scripts/hooks/proc-env-gate.py" --env-only')
    expect(runHook(command, 'pgrep -fl vitest')).toBe(2)
    expect(runHook(command, 'ps eww -p 123')).toBe(2)
    expect(runHook(command, 'ps aux')).toBe(0)
    expect(runHook(command, 'ps -p 123 -o pid=,etime=,comm=')).toBe(0)
  })

  it('the spawn path and the boot migration both call it', () => {
    const scaffold = readFileSync(join(PROJECT_ROOT, 'src', 'web', 'agent-scaffold.ts'), 'utf-8')
    expect(scaffold).toContain('if (agentGetsProcEnvGate(name)) injectProcEnvGate(existing)')
    const web = readFileSync(join(PROJECT_ROOT, 'src', 'web.ts'), 'utf-8')
    expect(web).toMatch(/if \(ensureProcEnvGate\(agentName\)\) procEnvGatePatched\.push\(agentName\)/)
  })
})
