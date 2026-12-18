// Card efeedb88 (Klodel 69603; hibanapló 2026-12-18, Viktor): the CLT-installer gate reaches every sub-agent, and the
// main agent through the repo-shipped project settings. The hook's own behaviour is tested in
// scripts/hooks/clt-installer-gate_test.py; here: the wiring, and that the command the scaffold writes really blocks
// the 2026-12-18 command when Claude Code runs it. Nothing here runs a shim or an installer: the commands are TEXT on
// the hook's stdin.
import { describe, it, expect, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  agentGetsCltInstallerGate,
  ensureCltInstallerGate,
  injectCltInstallerGate,
} from '../web/agent-scaffold.js'
import { MAIN_AGENT_ID, PROJECT_ROOT } from '../config.js'

type Entry = { matcher?: string; hooks: { command: string; timeout?: number }[] }
const ptu = (s: { hooks?: { PreToolUse?: Entry[] } }): Entry[] => s.hooks?.PreToolUse ?? []
const mine = (entries: Entry[]) => entries.filter((e) => JSON.stringify(e).includes('clt-installer-gate.py'))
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

describe('CLT-installer gate wiring (efeedb88)', () => {
  const TEST_AGENT = 'clt-installer-gate-test-agent'
  const testAgentDir = join(PROJECT_ROOT, 'agents', TEST_AGENT)
  const settingsPath = join(testAgentDir, '.claude', 'settings.json')

  afterEach(() => {
    rmSync(testAgentDir, { recursive: true, force: true })
  })

  it('every sub-agent gets it, the main agent does not (it has the project-settings hook)', () => {
    expect(agentGetsCltInstallerGate(TEST_AGENT)).toBe(true)
    expect(agentGetsCltInstallerGate(MAIN_AGENT_ID)).toBe(false)
  })

  it('inject writes one Bash entry, idempotently, and drops a stale one', () => {
    const settings = { hooks: { PreToolUse: [
      { matcher: 'Read', hooks: [{ command: 'python3 /x/other-hook.py' }] },
      { matcher: 'Edit', hooks: [{ command: 'python3 /old/clt-installer-gate.py' }] },
    ] } }
    injectCltInstallerGate(settings as unknown as Record<string, unknown>)
    injectCltInstallerGate(settings as unknown as Record<string, unknown>)
    const entries = ptu(settings)
    expect(mine(entries)).toHaveLength(1)
    expect(mine(entries)[0].matcher).toBe('Bash')
    expect(mine(entries)[0].hooks[0].timeout).toBe(10)
    expect(firesFor(entries, 'Bash')).toBe(true)
    expect(entries.some((e) => JSON.stringify(e).includes('other-hook.py'))).toBe(true)
  })

  it('the written command blocks the incident and the installer calls, and allows the cleanup (run as Claude Code does)', () => {
    const settings = {}
    injectCltInstallerGate(settings)
    const command = mine(ptu(settings))[0].hooks[0].command
    // platform-independent shapes: CI is not macOS, and a variable source counts as a shim there too
    expect(runHook(command, 'ln -sf /usr/bin/git "$S/foo" && "$S/foo" --version')).toBe(2)
    expect(runHook(command, 'xcode-select --install')).toBe(2)
    // not a bare "git": its PATH lookup decides, and a git hook runs with git's exec-path (a real, non-shim git) first
    // on PATH, and on ubuntu CI /usr/bin/git is no shim; an unknown name in a shim folder is a possible shim anywhere
    expect(runHook(command, 'bash -c "exec -a foo /usr/bin/$T --version"')).toBe(2)
    expect(runHook(command, `osascript -e 'tell application "Install Command Line Developer Tools" to quit'`)).toBe(0)
    expect(runHook(command, 'xcode-select -p')).toBe(0)
    expect(runHook(command, '/usr/bin/git status')).toBe(0)
  })

  it('ensureCltInstallerGate wires an existing sub-agent once, replaces a wrong matcher, then settles', () => {
    mkdirSync(join(testAgentDir, '.claude'), { recursive: true })
    const wrong = { matcher: 'Read', hooks: [{ type: 'command', command: `python3 "${join(PROJECT_ROOT, 'scripts', 'hooks', 'clt-installer-gate.py')}"`, timeout: 10 }] }
    writeFileSync(settingsPath, JSON.stringify({ hooks: { PreToolUse: [wrong] } }, null, 2))
    expect(ensureCltInstallerGate(TEST_AGENT)).toBe(true)
    expect(ensureCltInstallerGate(TEST_AGENT)).toBe(false)
    const entries = ptu(JSON.parse(readFileSync(settingsPath, 'utf-8')))
    expect(mine(entries)).toHaveLength(1)
    expect(firesFor(entries, 'Bash')).toBe(true)
  })

  it('ensureCltInstallerGate writes back an entry taken out of a sub-agent settings file', () => {
    mkdirSync(join(testAgentDir, '.claude'), { recursive: true })
    writeFileSync(settingsPath, JSON.stringify({ permissions: { allow: [] } }, null, 2))
    expect(ensureCltInstallerGate(TEST_AGENT)).toBe(true)
    const s = JSON.parse(readFileSync(settingsPath, 'utf-8'))
    expect(s.permissions).toEqual({ allow: [] })
    expect(firesFor(ptu(s), 'Bash')).toBe(true)
  })

  it('leaves the main agent and a never-spawned agent alone', () => {
    expect(ensureCltInstallerGate(MAIN_AGENT_ID)).toBe(false)
    expect(ensureCltInstallerGate(TEST_AGENT)).toBe(false)
  })

  it('the spawn path and the boot migration both call it', () => {
    const scaffold = readFileSync(join(PROJECT_ROOT, 'src', 'web', 'agent-scaffold.ts'), 'utf-8')
    expect(scaffold).toContain('if (agentGetsCltInstallerGate(name)) injectCltInstallerGate(existing)')
    const web = readFileSync(join(PROJECT_ROOT, 'src', 'web.ts'), 'utf-8')
    expect(web).toMatch(/if \(ensureCltInstallerGate\(agentName\)\) cltGatePatched\.push\(agentName\)/)
  })

  it('the main agent carries it in the repo-shipped project settings, on Bash', () => {
    const settings = JSON.parse(readFileSync(join(PROJECT_ROOT, '.claude', 'settings.json'), 'utf-8'))
    expect(firesFor(ptu(settings), 'Bash')).toBe(true)
  })
})
