// Card cd62fff1 (prerequisite of the write allowlist): under kc-v9 the isolated config folder keeps its own copy of the
// entries Claude Code writes; the shared ~/.claude is never written through a link, and the other links stay.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, lstatSync, readlinkSync, readdirSync, symlinkSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

let SANDBOX = ''
vi.mock('node:os', async (orig) => {
  const actual = await orig<typeof import('node:os')>()
  return { ...actual, homedir: () => join(SANDBOX, 'home') }
})
vi.mock('../web/agent-config.js', async (orig) => {
  const actual = await orig<typeof import('../web/agent-config.js')>()
  return { ...actual, agentDir: (name: string) => join(SANDBOX, 'agents', name) }
})

const { ensureIsolatedChannelConfigDir } = await import('../web/agent-process.js')
const { OWN_CLAUDE_STATE_ENTRIES, needsOwnClaudeState, sandboxLaunchPrefix } = await import('../web/agent-sandbox.js')

const FOLDERS = ['shell-snapshots', 'session-env', 'sessions', 'file-history', 'logs', 'cache', 'backups', 'tmp', 'telemetry', 'state', 'spares', 'bridge-spawn']
const FILES = ['.last-cleanup', '.oauth_refresh.lock.owner', '.tmp-check', 'mcp-needs-auth-cache.json']
const SHARED_STAY = ['skills', 'scheduled-tasks', 'tools', 'ssh']

function seed(home: string) {
  const claude = join(home, '.claude')
  mkdirSync(join(claude, 'projects'), { recursive: true })
  writeFileSync(join(claude, 'settings.json'), '{}')
  for (const f of [...FOLDERS, ...SHARED_STAY]) {
    mkdirSync(join(claude, f), { recursive: true })
    writeFileSync(join(claude, f, 'shared-marker'), 'shared\n')
  }
  for (const f of FILES) writeFileSync(join(claude, f), 'shared\n')
}

beforeEach(() => {
  SANDBOX = mkdtempSync(join(tmpdir(), 'isocfg-own-'))
  seed(join(SANDBOX, 'home'))
  mkdirSync(join(SANDBOX, 'agents', 'testagent'), { recursive: true })
})
afterEach(() => rmSync(SANDBOX, { recursive: true, force: true }))

describe('own Claude Code state under a write-allowlist profile', () => {
  it('the list is exactly the measured entries', () => {
    expect([...OWN_CLAUDE_STATE_ENTRIES].sort()).toEqual([...FOLDERS, ...FILES].sort())
  })
  it('ownClaudeState: folder entries are own 0700 folders, file entries absent (Claude Code writes them), the other links stay', () => {
    const cfg = ensureIsolatedChannelConfigDir('testagent', null, [], true)!
    for (const f of FOLDERS) {
      const st = lstatSync(join(cfg, f))
      expect([f, st.isSymbolicLink(), st.isDirectory(), st.mode & 0o777]).toEqual([f, false, true, 0o700])
      expect([f, readdirSync(join(cfg, f))]).toEqual([f, []])
    }
    for (const f of FILES) expect([f, lstatSync(join(cfg, f), { throwIfNoEntry: false })]).toEqual([f, undefined])
    for (const f of SHARED_STAY) expect([f, readlinkSync(join(cfg, f))]).toEqual([f, join(SANDBOX, 'home', '.claude', f)])
  })
  it('an existing link is replaced, its shared target untouched; an own entry already there is kept', () => {
    const cfg = ensureIsolatedChannelConfigDir('testagent', null)!
    expect(lstatSync(join(cfg, 'shell-snapshots')).isSymbolicLink()).toBe(true)
    writeFileSync(join(cfg, 'sessions', 'through-link'), 'x') // written into the shared folder while it was a link
    ensureIsolatedChannelConfigDir('testagent', null, [], true)
    expect(lstatSync(join(cfg, 'shell-snapshots')).isSymbolicLink()).toBe(false)
    expect(readdirSync(join(SANDBOX, 'home', '.claude', 'shell-snapshots'))).toEqual(['shared-marker'])
    expect(readdirSync(join(SANDBOX, 'home', '.claude', 'sessions')).sort()).toEqual(['shared-marker', 'through-link'])
    writeFileSync(join(cfg, 'sessions', 'own'), 'mine\n')
    ensureIsolatedChannelConfigDir('testagent', null, [], true)
    expect(readdirSync(join(cfg, 'sessions'))).toEqual(['own'])
  })
  it('without ownClaudeState nothing changes: every entry is a link into ~/.claude', () => {
    const cfg = ensureIsolatedChannelConfigDir('testagent', null)!
    for (const f of [...FOLDERS, ...FILES, ...SHARED_STAY]) expect([f, lstatSync(join(cfg, f)).isSymbolicLink()]).toEqual([f, true])
  })
  it('a dangling link (the shared entry is gone): replaced by the own entry, the shared one is not created through it', () => {
    const cfg = ensureIsolatedChannelConfigDir('testagent', null)!
    rmSync(join(SANDBOX, 'home', '.claude', 'telemetry'), { recursive: true })
    rmSync(join(SANDBOX, 'home', '.claude', '.tmp-check'))
    expect(lstatSync(join(cfg, 'telemetry')).isSymbolicLink()).toBe(true)
    ensureIsolatedChannelConfigDir('testagent', null, [], true)
    const st = lstatSync(join(cfg, 'telemetry'))
    expect([st.isSymbolicLink(), st.isDirectory()]).toEqual([false, true])
    expect(lstatSync(join(cfg, '.tmp-check'), { throwIfNoEntry: false })).toBeUndefined()
    expect(lstatSync(join(SANDBOX, 'home', '.claude', 'telemetry'), { throwIfNoEntry: false })).toBeUndefined()
    expect(statSync(join(cfg, 'logs')).isDirectory()).toBe(true)
  })
  it('a planted real folder in place of a FILE entry is kept as found (never removed); a link is never followed', () => {
    const cfg = ensureIsolatedChannelConfigDir('testagent', null)!
    rmSync(join(cfg, 'mcp-needs-auth-cache.json'))
    mkdirSync(join(cfg, 'mcp-needs-auth-cache.json'))
    symlinkSync(join(SANDBOX, 'home', '.claude', 'skills'), join(cfg, 'state-x'))
    ensureIsolatedChannelConfigDir('testagent', null, [], true)
    expect(statSync(join(cfg, 'mcp-needs-auth-cache.json')).isDirectory()).toBe(true)
    expect(readdirSync(join(SANDBOX, 'home', '.claude', 'skills'))).toEqual(['shared-marker'])
  })
})

describe('the launch prefix under kc-v9', () => {
  const q = (s: string) => `'${s}'`
  const on = (profile: string) => ({ kind: 'on' as const, profile, text: 'P', tmpDir: '/r/agents/a/.sbx-tmp' })
  it('kc-v9 and kc-v9-juro: own npm cache in the own TMPDIR, git auto gc off, before sandbox-exec', () => {
    for (const p of ['kc-v9', 'kc-v9-juro']) {
      expect(needsOwnClaudeState(on(p))).toBe(true)
      expect(sandboxLaunchPrefix(on(p), q)).toBe("TMPDIR='/r/agents/a/.sbx-tmp/' npm_config_cache='/r/agents/a/.sbx-tmp/npm-cache' GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=gc.auto GIT_CONFIG_VALUE_0=0 /usr/bin/sandbox-exec -p 'P' ")
    }
  })
  it('older profiles and off: unchanged', () => {
    for (const p of ['kc-v7', 'kc-v7-juro', 'kc-v4']) {
      expect(needsOwnClaudeState(on(p))).toBe(false)
      expect(sandboxLaunchPrefix(on(p), q)).toBe("TMPDIR='/r/agents/a/.sbx-tmp/' /usr/bin/sandbox-exec -p 'P' ")
    }
    expect(sandboxLaunchPrefix({ kind: 'off', downgradedFrom: null, warning: null }, q)).toBe('')
  })
})
