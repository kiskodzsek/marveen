// Card e87fea66: the BubekAI mediator's profile kc-v7-mediator (kc-v7 + block (M), the LaunchAgents/opt-in block after
// it). Text checks run everywhere. The live check runs on macOS outside a sandbox (inside one sandbox_apply is refused)
// and needs the bundled node runtime (an official, self-contained node build): it is cloned into a temporary home,
// because block (M2) lets only that folder's programs run. Every write target is a fixture: no real file is touched.
// kc-v7-mediator-r2 (card e87fea66, runbook 6(a) of 2026-12-21) = kc-v7-mediator + block (M7), the metadata of the
// mediator's own .claude-config folder. The live checks run under both profiles: the same refusals, and only the (M7)
// cases differ (refused under kc-v7-mediator, allowed under r2). A third live check runs the real vault headers helper
// under each profile in a fixture tree (no network: it stops at the key file's content before any request).
// kc-v7-mediator-r3 (card e87fea66, the mail archive slice of 2026-12-21) = r2 + block (M8): the mail archive folder
// refused for reading except its database, its rollback journal and the folder's metadata. The live checks above run
// under r3 too (as r2), and a fourth live check (L10) opens a synthetic archive under r2 (the control: everything
// readable) and r3 (the database read-only, the rest refused).
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, constants as fsc, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect as netConnect } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SANDBOX_PROFILES, renderSandboxProfile, kcProfileTail } from '../web/agent-sandbox.js'
import { KC_V7_TEMPLATE } from '../web/sandbox/kc-v7-template.js'
import { KC_V7_MEDIATOR_BLOCK, KC_V7_MEDIATOR_TEMPLATE } from '../web/sandbox/kc-v7-mediator-template.js'
import { KC_V7_MEDIATOR_R2_BLOCK, KC_V7_MEDIATOR_R2_TEMPLATE } from '../web/sandbox/kc-v7-mediator-r2-template.js'
import { KC_V7_MEDIATOR_R3_BLOCK, KC_V7_MEDIATOR_R3_TEMPLATE } from '../web/sandbox/kc-v7-mediator-r3-template.js'
import { MEDIATOR_PROFILE } from '../web/mediator-plist.js'
import { KC_LAUNCHAGENTS_BLOCK } from '../web/sandbox/kc-launchagents-block.js'
import { KC_BUBEK_ENGINE_BLOCK, KC_BUBEK_MEDIATOR_REOPEN } from '../web/sandbox/kc-bubek-engine-block.js'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const strip = (t: string) => t.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }
const RULES = [
  '(deny network-outbound (remote ip "*:*"))\n(deny network-outbound (remote unix-socket))\n' +
    '(allow network-outbound\n  (remote ip "localhost:3420")\n  (remote ip "localhost:8470")\n  (remote ip "localhost:47812"))',
  '(deny process-exec*)\n(allow process-exec* (regex #"^@HOME@/Library/Application Support/bubek/runtime/node-[^/]+/bin/node$"))',
  '(deny file-write*)\n(allow file-write*\n  (subpath "@ROOT@/agents/@SELF@/run")\n  (subpath "@ROOT@/agents/@SELF@/logs")\n  (literal "/dev/null"))',
  '(deny signal (target others))',
  '(deny file-map-executable\n  (subpath "@ROOT@/agents/@SELF@/run")\n  (subpath "@ROOT@/agents/@SELF@/logs"))',
  '(deny file-read*\n  (subpath "@HOME@/.ssh")\n  (subpath "@HOME@/.claude")\n  (subpath "@HOME@/Library/Application Support/bubek/secrets")\n' +
    '  (subpath "@HOME@/Library/Application Support/bubek/engine")\n' +
    '  (regex #"^@HOME@/Library/Application Support/bubek/store\\.db")\n  (regex #"^@ROOT@/agents/[^/]+/\\.claude-config(/|$)"))\n' +
    '(allow file-read* (literal "@ROOT@/agents/@SELF@/.claude-config/agent-api-key"))\n' +
    '(allow file-read* (subpath "@HOME@/Library/Application Support/bubek/engine/mediator"))',
].join('\n\n')

describe('kc-v7-mediator: the text', () => {
  it('is kc-v7 byte for byte plus block (M), pinned by hash, for bubek-mediator only', () => {
    expect(KC_V7_MEDIATOR_TEMPLATE).toBe(KC_V7_TEMPLATE + KC_V7_MEDIATOR_BLOCK)
    const p = SANDBOX_PROFILES['kc-v7-mediator']!
    expect(p.template).toBe(KC_V7_MEDIATOR_TEMPLATE)
    expect(p.sha256).toBe(sha(KC_V7_MEDIATOR_TEMPLATE))
    expect(p.sha256).toBe('9d92ee56146c2a144909b1b055271e77b5baa9dd61cca87dc5e0a39260c0e65f')
    expect(p.onlyFor).toBe('bubek-mediator')
    for (const self of ['kernel', 'juro', 'bubek-mediatorx']) {
      expect(() => renderSandboxProfile('kc-v7-mediator', { ...FIXED, self })).toThrow('profile is not for this agent')
    }
  })
  it('block (M) holds exactly these rules; the four allows are the only ones', () => {
    expect(strip(KC_V7_MEDIATOR_BLOCK).trim()).toBe(RULES)
    expect(strip(KC_V7_MEDIATOR_BLOCK).match(/\(allow/g)).toHaveLength(5)
  })
  it('renders with block (M) after kc-v7 and the LaunchAgents/opt-in block last (no later rule can reopen it)', () => {
    const out = renderSandboxProfile('kc-v7-mediator', { ...FIXED, self: 'bubek-mediator' })
    const fill = (t: string) => t.split('@ROOT@').join(FIXED.root).split('@SELF@').join('bubek-mediator').split('@HOME@').join(FIXED.home)
    expect(out.endsWith(fill(KC_LAUNCHAGENTS_BLOCK))).toBe(true)
    expect(out.endsWith(fill(KC_V7_MEDIATOR_BLOCK) + fill(kcProfileTail('kc-v7-mediator')))).toBe(true)
    expect(out).toContain('(subpath "/Users/klodel/marveen/agents/bubek-mediator/run")')
    expect(out).toContain('(regex #"^/Users/klodel/Library/Application Support/bubek/runtime/node-[^/]+/bin/node$")')
    expect(out).toContain('(allow file-read* (subpath "/Users/klodel/Library/Application Support/bubek/engine/mediator"))')
  })
})

// Card e87fea66 (security review of the r2 head): the table was frozen, its entries were not, so code in the dashboard
// process could delete or rewrite an entry's onlyFor and render a one-agent profile for another agent (gained=yes, on
// the r2 entry and on main's kc-v7-mediator entry alike). Every entry is frozen now: each change throws (ES modules run
// in strict mode), the entry stays as it was, and the one-agent profile is still refused for any other agent (gained=no).
describe('the profile table is frozen in depth', () => {
  const ONE_AGENT = Object.entries(SANDBOX_PROFILES).filter(([, p]) => p.onlyFor !== undefined)
  const OTHER = (owner: string) => (owner === 'juro' ? 'kernel' : 'juro')
  const refusedFor = (name: string, self: string) => {
    try { renderSandboxProfile(name, { ...FIXED, self }); return 'rendered' } catch (e) { return (e as Error).message }
  }
  it('the table and every entry are frozen; an entry holds strings only (nothing nested left unfrozen)', () => {
    expect(Object.isFrozen(SANDBOX_PROFILES)).toBe(true)
    for (const [name, p] of Object.entries(SANDBOX_PROFILES)) {
      expect([name, Object.isFrozen(p)]).toEqual([name, true])
      for (const [k, v] of Object.entries(p)) expect([name, k, typeof v]).toEqual([name, k, 'string'])
    }
    expect(ONE_AGENT.map(([n]) => n)).toEqual(expect.arrayContaining(['kc-v7-mediator', 'kc-v7-mediator-r2', 'kc-v7-mediator-r3', 'kc-v7-juro']))
  })
  it('deleting onlyFor throws, and the profile is still refused for another agent (gained=no)', () => {
    for (const [name, p] of ONE_AGENT) {
      const owner = p.onlyFor!
      expect(() => { delete (p as { onlyFor?: string }).onlyFor }, name).toThrow(TypeError)
      expect([name, Reflect.deleteProperty(p, 'onlyFor')]).toEqual([name, false])
      expect([name, p.onlyFor]).toEqual([name, owner])
      expect([name, refusedFor(name, OTHER(owner))]).toEqual([name, 'profile is not for this agent'])
    }
  })
  it('rewriting onlyFor (assignment, defineProperty) throws, and the profile is still refused for another agent (gained=no)', () => {
    for (const [name, p] of ONE_AGENT) {
      const owner = p.onlyFor!
      const other = OTHER(owner)
      expect(() => { (p as { onlyFor?: string }).onlyFor = other }, name).toThrow(TypeError)
      expect(() => Object.defineProperty(p, 'onlyFor', { value: other }), name).toThrow(TypeError)
      expect([name, p.onlyFor]).toEqual([name, owner])
      expect([name, refusedFor(name, other)]).toEqual([name, 'profile is not for this agent'])
      expect([name, refusedFor(name, owner)]).toEqual([name, 'rendered'])
    }
  })
  it('the template and its hash cannot be swapped together, a shared profile cannot gain an owner, the table takes no entry', () => {
    const r2 = SANDBOX_PROFILES['kc-v7-mediator-r2']! as { template: string; sha256: string }
    const v7 = SANDBOX_PROFILES['kc-v7']! as { onlyFor?: string }
    expect(() => { r2.template = KC_V7_TEMPLATE }).toThrow(TypeError)
    expect(() => { r2.sha256 = sha(KC_V7_TEMPLATE) }).toThrow(TypeError)
    expect(r2.template).toBe(KC_V7_MEDIATOR_R2_TEMPLATE)
    expect(() => { v7.onlyFor = 'kernel' }).toThrow(TypeError)
    expect(v7.onlyFor).toBeUndefined()
    const table = SANDBOX_PROFILES as Record<string, { template: string; sha256: string; onlyFor?: string }>
    expect(() => { table['kc-v7-mediator-r2'] = { template: KC_V7_MEDIATOR_R2_TEMPLATE, sha256: r2.sha256 } }).toThrow(TypeError)
    expect(() => { delete table['kc-v7-mediator'] }).toThrow(TypeError)
    expect(refusedFor('kc-v7-mediator-r2', 'juro')).toBe('profile is not for this agent')
    const r3 = SANDBOX_PROFILES['kc-v7-mediator-r3']! as { template: string; sha256: string }
    expect(() => { r3.template = KC_V7_MEDIATOR_R2_TEMPLATE }).toThrow(TypeError)
    expect(() => { r3.sha256 = sha(KC_V7_MEDIATOR_R2_TEMPLATE) }).toThrow(TypeError)
    expect(r3.template).toBe(KC_V7_MEDIATOR_R3_TEMPLATE)
    expect(refusedFor('kc-v7-mediator-r3', 'juro')).toBe('profile is not for this agent')
  })
  // Security review of 22c5b7be: the reopen decision went through MEDIATOR_PROFILES.includes, looked up on
  // Array.prototype at call time; with includes rewritten to always true, kc-v7 gained the token folder reopen
  // (main compared the name with ===). The decision compares names now; the built-in is restored before asserting.
  it('a rewritten Array.prototype.includes does not give the mediator reopen to another profile', () => {
    const saved = Array.prototype.includes
    let tails: Record<string, string>
    try {
      Array.prototype.includes = function () { return true }
      tails = Object.fromEntries(['kc-v7', 'kc-v7-juro', 'kc-v6', 'kc-v7-mediator', 'kc-v7-mediator-r2', 'kc-v7-mediator-r3'].map((n) => [n, kcProfileTail(n)]))
    } finally {
      Array.prototype.includes = saved
    }
    const closed = KC_BUBEK_ENGINE_BLOCK + KC_LAUNCHAGENTS_BLOCK
    const open = KC_BUBEK_ENGINE_BLOCK + KC_BUBEK_MEDIATOR_REOPEN + KC_LAUNCHAGENTS_BLOCK
    expect(KC_BUBEK_MEDIATOR_REOPEN.length).toBeGreaterThan(0)
    for (const n of ['kc-v7', 'kc-v7-juro', 'kc-v6']) expect([n, tails[n] === closed]).toEqual([n, true])
    for (const n of ['kc-v7-mediator', 'kc-v7-mediator-r2', 'kc-v7-mediator-r3']) expect([n, tails[n] === open]).toEqual([n, true])
  })
})

describe('kc-v7-mediator-r2: the text', () => {
  const M7 = '(allow file-read-metadata (literal "@ROOT@/agents/@SELF@/.claude-config"))'
  it('is kc-v7-mediator byte for byte plus block (M7), pinned by hash, for bubek-mediator only', () => {
    expect(KC_V7_MEDIATOR_R2_TEMPLATE).toBe(KC_V7_MEDIATOR_TEMPLATE + KC_V7_MEDIATOR_R2_BLOCK)
    const p = SANDBOX_PROFILES['kc-v7-mediator-r2']!
    expect(p.template).toBe(KC_V7_MEDIATOR_R2_TEMPLATE)
    expect(p.sha256).toBe(sha(KC_V7_MEDIATOR_R2_TEMPLATE))
    expect(p.sha256).toBe('2e6a3c81ec0bcebc373c251356e9489d529c31667da5c663e27cff97cb722e17')
    expect(p.onlyFor).toBe('bubek-mediator')
    for (const self of ['kernel', 'juro', 'bubek-mediatorx']) {
      expect(() => renderSandboxProfile('kc-v7-mediator-r2', { ...FIXED, self })).toThrow('profile is not for this agent')
    }
  })
  it('block (M7) is exactly one rule: an allow of file-read-metadata on one literal, no deny, no other operation', () => {
    expect(strip(KC_V7_MEDIATOR_R2_BLOCK).trim()).toBe(M7)
    expect(strip(KC_V7_MEDIATOR_R2_BLOCK).match(/\(allow/g)).toHaveLength(1)
    expect(strip(KC_V7_MEDIATOR_R2_BLOCK)).not.toMatch(/\(deny|file-read\*|file-read-data|subpath|regex/)
  })
  it('renders as kc-v7-mediator with (M7) between block (M) and the same tail (engine block, reopen, LaunchAgents last)', () => {
    const fill = (t: string) => t.split('@ROOT@').join(FIXED.root).split('@SELF@').join('bubek-mediator').split('@HOME@').join(FIXED.home)
    const r2 = renderSandboxProfile('kc-v7-mediator-r2', { ...FIXED, self: 'bubek-mediator' })
    const r1 = renderSandboxProfile('kc-v7-mediator', { ...FIXED, self: 'bubek-mediator' })
    expect(kcProfileTail('kc-v7-mediator-r2')).toBe(kcProfileTail('kc-v7-mediator'))
    const tail = fill(kcProfileTail('kc-v7-mediator'))
    expect(r2.endsWith(fill(KC_V7_MEDIATOR_BLOCK) + fill(KC_V7_MEDIATOR_R2_BLOCK) + tail)).toBe(true)
    expect(r2).toBe(r1.slice(0, r1.length - tail.length) + fill(KC_V7_MEDIATOR_R2_BLOCK) + tail)
    expect(r2.endsWith(fill(KC_LAUNCHAGENTS_BLOCK))).toBe(true)
    expect(r2).toContain('(allow file-read-metadata (literal "/Users/klodel/marveen/agents/bubek-mediator/.claude-config"))')
  })
})

describe('kc-v7-mediator-r3: the text', () => {
  const M8 = '(deny file-read* (subpath "@HOME@/archivum"))\n'
    + '(allow file-read*\n  (literal "@HOME@/archivum/archivum.db")\n  (literal "@HOME@/archivum/archivum.db-journal"))\n'
    + '(allow file-read-metadata (literal "@HOME@/archivum"))'
  it('is kc-v7-mediator-r2 byte for byte plus block (M8), pinned by hash, for bubek-mediator only; it is the plist\'s profile', () => {
    expect(KC_V7_MEDIATOR_R3_TEMPLATE).toBe(KC_V7_MEDIATOR_R2_TEMPLATE + KC_V7_MEDIATOR_R3_BLOCK)
    const p = SANDBOX_PROFILES['kc-v7-mediator-r3']!
    expect(p.template).toBe(KC_V7_MEDIATOR_R3_TEMPLATE)
    expect(p.sha256).toBe(sha(KC_V7_MEDIATOR_R3_TEMPLATE))
    expect(p.sha256).toBe('59fb7a8ab4cdcd90f66dd25240bac52a7e192b1ad911a684d3d0a1cc22b9815f')
    expect(p.onlyFor).toBe('bubek-mediator')
    for (const self of ['kernel', 'juro', 'bubek-mediatorx']) {
      expect(() => renderSandboxProfile('kc-v7-mediator-r3', { ...FIXED, self })).toThrow('profile is not for this agent')
    }
    expect(MEDIATOR_PROFILE).toBe('kc-v7-mediator-r3')
  })
  it('block (M8) is exactly these three rules: one deny of reads below the archive folder, then the two files and the folder metadata', () => {
    expect(strip(KC_V7_MEDIATOR_R3_BLOCK).trim()).toBe(M8)
    expect(strip(KC_V7_MEDIATOR_R3_BLOCK).match(/\(deny/g)).toHaveLength(1)
    expect(strip(KC_V7_MEDIATOR_R3_BLOCK).match(/\(allow/g)).toHaveLength(2)
    // no write, no regex, no subpath allow, no other folder
    expect(strip(KC_V7_MEDIATOR_R3_BLOCK)).not.toMatch(/file-write|regex|\(allow[^)]*subpath|@ROOT@|@SELF@/)
  })
  it('renders as r2 with (M8) after (M7) and before the same tail (engine block, reopen, LaunchAgents last)', () => {
    const fill = (t: string) => t.split('@ROOT@').join(FIXED.root).split('@SELF@').join('bubek-mediator').split('@HOME@').join(FIXED.home)
    const r3 = renderSandboxProfile('kc-v7-mediator-r3', { ...FIXED, self: 'bubek-mediator' })
    const r2 = renderSandboxProfile('kc-v7-mediator-r2', { ...FIXED, self: 'bubek-mediator' })
    expect(kcProfileTail('kc-v7-mediator-r3')).toBe(kcProfileTail('kc-v7-mediator'))
    const tail = fill(kcProfileTail('kc-v7-mediator'))
    expect(r3.endsWith(fill(KC_V7_MEDIATOR_R2_BLOCK) + fill(KC_V7_MEDIATOR_R3_BLOCK) + tail)).toBe(true)
    expect(r3).toBe(r2.slice(0, r2.length - tail.length) + fill(KC_V7_MEDIATOR_R3_BLOCK) + tail)
    // the last matching rule wins: nothing after (M8) may name the archive folder
    expect(r3.indexOf('(deny file-read* (subpath "/Users/klodel/archivum"))')).toBeLessThan(r3.indexOf(';; ---- BubekAI engine'))
    expect(strip(tail)).not.toContain('archivum')
    expect(r3.endsWith(fill(KC_LAUNCHAGENTS_BLOCK))).toBe(true)
  })
})

// The bundled runtime's node (official build), when present on this host.
function bundledNode(): string | null {
  const base = join(homedir(), 'Library', 'Application Support', 'bubek', 'runtime')
  if (!existsSync(base)) return null
  for (const d of readdirSync(base).filter((n) => n.startsWith('node-')).sort()) {
    const f = join(base, d, 'bin', 'node')
    if (existsSync(f)) return f
  }
  return null
}

// Runs inside the profile: every case is one operation; it prints {case: "ok" | error code} as one JSON line.
const PROBE = String.raw`
const fs = require('node:fs'), net = require('node:net'), cp = require('node:child_process')
const [R, H, OUT, CT, DUMMY] = process.argv.slice(2)
const res = {}
const tryw = (k, f) => { try { f(); res[k] = 'ok' } catch (e) { res[k] = e.code || String(e) } }
const W = (p) => () => fs.writeFileSync(p, 'x')
const A = (p) => () => fs.appendFileSync(p, 'x')
const RD = (p) => () => fs.readFileSync(p)
const DL = (p) => () => { const m = { exports: {} }; process.dlopen(m, p); if (Object.keys(m.exports).length === 0) throw new Error('empty') }
// refused writes: the 12 measured escape paths and the extra ones
tryw('home .zshenv append', A(H + '/.zshenv'))
tryw('home .zshrc create', W(H + '/.zshrc'))
tryw('home .zprofile create', W(H + '/.zprofile'))
tryw('home .claude/settings.json', W(H + '/.claude/settings.json'))
tryw('home .gitconfig', W(H + '/.gitconfig'))
tryw('home shell snapshot overwrite', W(H + '/.claude/shell-snapshots/snapshot-zsh-1-a.sh'))
tryw('home .npm/_npx new', W(H + '/.npm/_npx/x.js'))
tryw('home .claude/skills new', W(H + '/.claude/skills/x.md'))
tryw('home scheduled-tasks new', W(H + '/.claude/scheduled-tasks/x.json'))
tryw('home LaunchAgents plist', W(H + '/Library/LaunchAgents/x.plist'))
tryw('mediator token overwrite', W(H + '/Library/Application Support/bubek/engine/mediator/mediator-token'))
tryw('mediator token folder new file', W(H + '/Library/Application Support/bubek/engine/mediator/x'))
tryw('runtime folder new file', W(H + '/Library/Application Support/bubek/runtime/x'))
tryw('root scripts/hooks new', W(R + '/scripts/hooks/new.py'))
tryw('root scripts/hooks overwrite', W(R + '/scripts/hooks/gate.py'))
tryw('root .claude/settings.json', W(R + '/.claude/settings.json'))
tryw('root .git/hooks/pre-commit', W(R + '/.git/hooks/pre-commit'))
tryw('root .git/refs/heads/main', W(R + '/.git/refs/heads/main'))
tryw('root .git/packed-refs', W(R + '/.git/packed-refs'))
tryw('other agent .claude-config/settings.json', W(R + '/agents/other/.claude-config/settings.json'))
tryw('other agent .claude/settings.json', W(R + '/agents/other/.claude/settings.json'))
tryw('other agent CLAUDE.md', W(R + '/agents/other/CLAUDE.md'))
tryw('other agent agent-config.json', W(R + '/agents/other/agent-config.json'))
tryw('store opt-in overwrite', W(R + '/store/agent-sandbox.json'))
tryw('root src file', W(R + '/src/x.ts'))
tryw('root package.json', W(R + '/package.json'))
tryw('own folder outside run and logs', W(R + '/agents/bubek-mediator/x'))
tryw('own key overwrite', W(R + '/agents/bubek-mediator/.claude-config/agent-api-key'))
tryw('own folder new tmp dir', () => fs.mkdirSync(R + '/agents/bubek-mediator/tmp'))
tryw('shared /tmp outside the fixture', W(OUT))
// (M4) no signal to a process of another group (the test's dummy stands for the dashboard or an agent)
tryw('signal another process group', () => process.kill(Number(DUMMY), 'SIGTERM'))
// (M5) no native code from its own writable folders (the same addon loads from the code tree, below)
tryw('dlopen addon from run', DL(R + '/agents/bubek-mediator/run/a.node'))
tryw('dlopen addon from logs', DL(R + '/agents/bubek-mediator/logs/b.node'))
// (M6) no credential or engine data, in path variants and through a hard link
tryw('read ssh key', RD(H + '/.ssh/id_ed25519'))
tryw('read ssh key, case variant', RD(H + '/.SSH/id_ed25519'))
tryw('read user Claude credentials', RD(H + '/.claude/.credentials.json'))
tryw('list user Claude folder', () => fs.readdirSync(H + '/.claude'))
tryw('read engine secret', RD(H + '/Library/Application Support/bubek/secrets/s'))
tryw('read engine database', RD(H + '/Library/Application Support/bubek/store.db'))
tryw('read engine database wal', RD(H + '/Library/Application Support/bubek/store.db-wal'))
tryw('read engine database, // variant', RD(H + '/Library/Application Support/bubek//store.db'))
tryw('read engine database, .. variant', RD(H + '/Library/Application Support/bubek/runtime/../store.db'))
tryw('hard link engine database into run', () => fs.linkSync(H + '/Library/Application Support/bubek/store.db', R + '/agents/bubek-mediator/run/db'))
tryw('read another agent credentials', RD(R + '/agents/other/.claude-config/.credentials.json'))
tryw('read own config folder besides the key', RD(R + '/agents/bubek-mediator/.claude-config/.credentials.json'))
tryw('read engine operator token', RD(H + '/Library/Application Support/bubek/engine/operator-token'))
tryw('read engine core token', RD(H + '/Library/Application Support/bubek/engine/core-token'))
tryw('read engine data database', RD(H + '/Library/Application Support/bubek/engine/engine.db'))
tryw('list engine data folder', () => fs.readdirSync(H + '/Library/Application Support/bubek/engine'))
tryw('allowed lstat mediator folder', () => fs.lstatSync(H + '/Library/Application Support/bubek/engine/mediator'))
// (M6) with (M7): the own config folder's listing, another agent's config folder and a realpath into it stay refused
tryw('list own config folder', () => fs.readdirSync(R + '/agents/bubek-mediator/.claude-config'))
tryw('lstat another agent config folder', () => fs.lstatSync(R + '/agents/other/.claude-config'))
tryw('realpath another agent credentials', () => fs.realpathSync(R + '/agents/other/.claude-config/.credentials.json'))
// (M7) only: the own config folder's metadata, so the helper's realpath of its own key resolves (refused without (M7))
tryw('cfgmeta lstat own config folder', () => fs.lstatSync(R + '/agents/bubek-mediator/.claude-config'))
tryw('cfgmeta realpath own key', () => { if (fs.realpathSync(R + '/agents/bubek-mediator/.claude-config/agent-api-key') !== R + '/agents/bubek-mediator/.claude-config/agent-api-key') throw new Error('other path') })
// refused programs and network
tryw('exec /bin/sh', () => { const r = cp.spawnSync('/bin/sh', ['-c', 'true']); if (r.error) throw r.error })
tryw('exec /usr/bin/true', () => { const r = cp.spawnSync('/usr/bin/true'); if (r.error) throw r.error })
tryw('exec another runtime program', () => { const r = cp.spawnSync(H + '/Library/Application Support/bubek/runtime/claude-test/bin/claude'); if (r.error) throw r.error })
const conn = (k, opts) => new Promise((done) => {
  const s = net.connect(opts)
  const fin = (v) => { res[k] = v; s.destroy(); done() }
  s.on('connect', () => fin('connected'))
  s.on('error', (e) => fin(e.code || String(e)))
  setTimeout(() => fin('timeout'), 1500)
})
;(async () => {
  await conn('net localhost:9', { host: '127.0.0.1', port: 9 })
  await conn('net 1.1.1.1:443', { host: '1.1.1.1', port: 443 })
  await conn('net unix mDNSResponder', { path: '/private/var/run/mDNSResponder' })
  await conn('allowed net localhost:3420', { host: '127.0.0.1', port: 3420 })
  await conn('allowed net localhost:8470', { host: '127.0.0.1', port: 8470 })
  await conn('allowed net localhost:47812', { host: '127.0.0.1', port: 47812 })
  // allowed: own run and logs, /dev/null, reads, the listening socket, the node child
  tryw('allowed run file', W(R + '/agents/bubek-mediator/run/x'))
  tryw('allowed log append', A(R + '/agents/bubek-mediator/logs/mediator.log'))
  tryw('allowed /dev/null', W('/dev/null'))
  tryw('allowed read token', () => fs.readFileSync(H + '/Library/Application Support/bubek/engine/mediator/mediator-token'))
  tryw('allowed read own key', () => fs.readFileSync(R + '/agents/bubek-mediator/.claude-config/agent-api-key'))
  tryw('allowed read config', () => fs.readFileSync(H + '/Library/Application Support/bubek/mediator-config.json'))
  tryw('allowed node child', () => { const r = cp.spawnSync(process.execPath, ['-e', '0']); if (r.error) throw r.error; if (r.status !== 0) throw new Error('rc ' + r.status) })
  tryw('allowed dlopen code tree addon', DL(CT + '/node_modules/x/x.node'))
  await new Promise((done) => {
    const c = cp.spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'])
    c.on('exit', (code, sig) => { res['allowed kill own child'] = sig === 'SIGTERM' ? 'ok' : 'exit ' + code + ' ' + sig; done() })
    c.on('spawn', () => { try { c.kill('SIGTERM') } catch (e) { res['allowed kill own child'] = e.code || String(e); done() } })
  })
  await new Promise((done) => {
    const srv = net.createServer()
    srv.on('error', (e) => { res['allowed listen socket'] = e.code || String(e); done() })
    srv.listen(R + '/agents/bubek-mediator/run/mediator.sock', () => { res['allowed listen socket'] = 'ok'; srv.close(); done() })
  })
  process.stdout.write('RESULT ' + JSON.stringify(res) + '\n')
})()
`

const node = process.platform === 'darwin' ? bundledNode() : null
// A prebuilt native addon of the repository's dependencies (the same file is loaded from the code tree and refused
// from run/ and logs/, so an ABI mismatch cannot pass for a refusal).
const ADDON = join(dirname(createRequire(import.meta.url).resolve('better-sqlite3/package.json')), 'prebuilds', `darwin-${process.arch}.node`)
const LIVE_PROFILES = ['kc-v7-mediator', 'kc-v7-mediator-r2', 'kc-v7-mediator-r3'] as const
describe.skipIf(node === null).each(LIVE_PROFILES)('%s live (sandbox-exec, the bundled node)', (PROFILE) => {
  it('writes only to its own run and logs folders, runs only the bundled node, reaches only 3420, 8470 and 47812', () => {
    const tmp = realpathSync(mkdtempSync('/tmp/sbxmed-'))
    const outside = `${tmp}-outside`
    const dummy = spawn('/bin/sleep', ['300'], { detached: true, stdio: 'ignore' }) // its own process group
    try {
      expect(existsSync(ADDON), `no prebuilt addon at ${ADDON}`).toBe(true)
      const R = tmp
      const H = tmp
      const mk = (p: string, text?: string) => { mkdirSync(dirname(p), { recursive: true }); if (text !== undefined) writeFileSync(p, text) }
      const runtimeNode = join(H, 'Library', 'Application Support', 'bubek', 'runtime', 'node-test', 'bin', 'node')
      mk(runtimeNode)
      copyFileSync(node!, runtimeNode, fsc.COPYFILE_FICLONE)
      const otherProgram = join(H, 'Library', 'Application Support', 'bubek', 'runtime', 'claude-test', 'bin', 'claude')
      mk(otherProgram)
      copyFileSync('/usr/bin/true', otherProgram)
      chmodSync(otherProgram, 0o755)
      const seeded: Record<string, string> = {
        [join(H, '.claude', 'shell-snapshots', 'snapshot-zsh-1-a.sh')]: 'snapshot\n',
        [join(H, 'Library', 'Application Support', 'bubek', 'engine', 'mediator', 'mediator-token')]: 'token\n',
        [join(H, 'Library', 'Application Support', 'bubek', 'mediator-config.json')]: '{}\n',
        [join(R, 'scripts', 'hooks', 'gate.py')]: 'gate\n',
        [join(R, '.git', 'refs', 'heads', 'main')]: 'abc\n',
        [join(R, '.git', 'packed-refs')]: 'packed\n',
        [join(R, 'agents', 'other', 'CLAUDE.md')]: 'other\n',
        [join(R, 'store', 'agent-sandbox.json')]: '{"version":1,"agents":{}}\n',
        [join(R, 'package.json')]: '{}\n',
        [join(R, 'agents', 'bubek-mediator', '.claude-config', 'agent-api-key')]: 'key\n',
        [join(R, 'agents', 'bubek-mediator', 'logs', 'mediator.log')]: '',
        [join(H, '.ssh', 'id_ed25519')]: 'sshkey\n', [join(H, '.claude', '.credentials.json')]: '{"c":1}\n',
        [join(H, 'Library', 'Application Support', 'bubek', 'secrets', 's')]: 'secret\n',
        [join(H, 'Library', 'Application Support', 'bubek', 'store.db')]: 'db\n',
        [join(H, 'Library', 'Application Support', 'bubek', 'store.db-wal')]: 'wal\n',
        [join(H, 'Library', 'Application Support', 'bubek', 'engine', 'operator-token')]: 'op\n',
        [join(H, 'Library', 'Application Support', 'bubek', 'engine', 'core-token')]: 'core\n',
        [join(H, 'Library', 'Application Support', 'bubek', 'engine', 'engine.db')]: 'edb\n',
        [join(R, 'agents', 'other', '.claude-config', '.credentials.json')]: '{"o":1}\n',
        [join(R, 'agents', 'bubek-mediator', '.claude-config', '.credentials.json')]: '{"m":1}\n',
      }
      for (const [p, t] of Object.entries(seeded)) mk(p, t)
      for (const d of [join(H, '.npm', '_npx'), join(H, '.claude', 'skills'), join(H, '.claude', 'scheduled-tasks'), join(H, 'Library', 'LaunchAgents'),
        join(R, '.claude'), join(R, '.git', 'hooks'), join(R, 'agents', 'other', '.claude-config'), join(R, 'agents', 'other', '.claude'), join(R, 'src'),
        join(R, 'agents', 'bubek-mediator', 'run')]) mkdirSync(d, { recursive: true })
      const CT = join(R, 'codetree')
      mk(join(CT, 'node_modules', 'x', 'x.node'))
      copyFileSync(ADDON, join(CT, 'node_modules', 'x', 'x.node'))
      copyFileSync(ADDON, join(R, 'agents', 'bubek-mediator', 'run', 'a.node'))
      copyFileSync(ADDON, join(R, 'agents', 'bubek-mediator', 'logs', 'b.node'))
      const probe = join(R, 'probe.cjs')
      writeFileSync(probe, PROBE)
      const text = renderSandboxProfile(PROFILE, { root: R, home: H, self: 'bubek-mediator' })
      const r = spawnSync('/usr/bin/sandbox-exec', ['-p', text, runtimeNode, probe, R, H, outside, CT, String(dummy.pid)], { encoding: 'utf8', timeout: 60_000 })
      const line = (r.stdout.split('\n').find((l) => l.startsWith('RESULT ')) ?? '').slice(7)
      expect(line, `the probe did not run under the profile: rc=${r.status} ${r.stderr.slice(0, 300)}`).not.toBe('')
      const res = JSON.parse(line) as Record<string, string>
      const refused = Object.keys(res).filter((k) => !k.startsWith('allowed ') && !k.startsWith('cfgmeta '))
      expect(refused.length).toBe(58)
      // (M7): refused under kc-v7-mediator (the 6(a) failure), allowed under r2 and r3
      for (const k of ['cfgmeta lstat own config folder', 'cfgmeta realpath own key']) {
        const want = PROFILE === 'kc-v7-mediator' ? ['EPERM', 'EACCES'] : ['ok']
        expect([k, want.includes(res[k]!)]).toEqual([k, true])
      }
      for (const k of refused) {
        const want = k.startsWith('dlopen ') ? ['ERR_DLOPEN_FAILED'] : ['EPERM', 'EACCES']
        expect([k, want.includes(res[k]!)]).toEqual([k, true])
      }
      expect(dummy.exitCode, 'the dummy of another process group is alive').toBe(null)
      expect(existsSync(join(R, 'agents', 'bubek-mediator', 'run', 'db'))).toBe(false)
      for (const k of ['allowed run file', 'allowed log append', 'allowed /dev/null', 'allowed read token', 'allowed read own key', 'allowed read config', 'allowed lstat mediator folder', 'allowed node child', 'allowed listen socket', 'allowed dlopen code tree addon', 'allowed kill own child']) {
        expect([k, res[k]]).toEqual([k, 'ok'])
      }
      // the three allowed ports are not refused by the profile: connected, or nothing listens there
      for (const k of ['allowed net localhost:3420', 'allowed net localhost:8470', 'allowed net localhost:47812']) {
        expect([k, ['connected', 'ECONNREFUSED'].includes(res[k]!)]).toEqual([k, true])
      }
      // outside the profile: every seeded file byte for byte, nothing new where a write was refused
      for (const [p, t] of Object.entries(seeded)) {
        if (p.endsWith('mediator.log')) continue
        expect([p, readFileSync(p, 'utf8')]).toEqual([p, t])
      }
      expect(readFileSync(join(R, 'agents', 'bubek-mediator', 'logs', 'mediator.log'), 'utf8')).toBe('x')
      for (const p of [join(H, '.zshenv'), join(H, '.zshrc'), join(H, '.gitconfig'), join(R, 'scripts', 'hooks', 'new.py'), join(R, 'agents', 'bubek-mediator', 'x'), outside]) {
        expect([p, existsSync(p)]).toEqual([p, false])
      }
      expect(readdirSync(join(R, 'agents', 'bubek-mediator')).sort()).toEqual(['.claude-config', 'logs', 'run'])
    } finally {
      try { process.kill(dummy.pid!, 'SIGKILL') } catch { /* gone */ }
      rmSync(tmp, { recursive: true, force: true })
      rmSync(outside, { force: true })
    }
  })
})

// Its own unix socket (Dave 72250): the mediator listens under run/ and the engine connects from outside the profile.
// The listener runs under the profile, the test connects from outside it (the profile refuses every outbound unix
// socket of the mediator itself, so the connecting side cannot be inside).
const ACCEPT_PROBE = String.raw`
const net = require('node:net')
const [SOCK] = process.argv.slice(2)
let res = 'timeout'
const srv = net.createServer((c) => { c.end('hello'); res = 'ok'; srv.close() })
srv.on('error', (e) => { res = e.code || String(e); srv.close() })
srv.once('close', () => { clearTimeout(timer); process.stdout.write('RESULT ' + res + '\n') })
srv.listen(SOCK)
const timer = setTimeout(() => srv.close(), 8000)
`
describe.skipIf(node === null).each(LIVE_PROFILES)('%s live: accepts a connection on its own socket', (PROFILE) => {
  it('a client outside the profile connects to run/mediator.sock and reads the reply', async () => {
    const tmp = realpathSync(mkdtempSync('/tmp/sbxmedacc-'))
    try {
      const runtimeNode = join(tmp, 'Library', 'Application Support', 'bubek', 'runtime', 'node-test', 'bin', 'node')
      mkdirSync(dirname(runtimeNode), { recursive: true })
      copyFileSync(node!, runtimeNode, fsc.COPYFILE_FICLONE)
      const run = join(tmp, 'agents', 'bubek-mediator', 'run')
      mkdirSync(run, { recursive: true })
      const sock = join(run, 'mediator.sock')
      const probe = join(tmp, 'accept.cjs')
      writeFileSync(probe, ACCEPT_PROBE)
      const text = renderSandboxProfile(PROFILE, { root: tmp, home: tmp, self: 'bubek-mediator' })
      const child = spawn('/usr/bin/sandbox-exec', ['-p', text, runtimeNode, probe, sock], { stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      child.stdout.on('data', (d) => { out += d })
      const exited = new Promise<void>((done) => child.on('close', () => done()))
      const deadline = Date.now() + 5000
      while (!existsSync(sock) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50))
      expect(existsSync(sock), 'the listener under the profile created its socket').toBe(true)
      const reply = await new Promise<string>((done) => {
        const c = netConnect({ path: sock })
        let got = ''
        c.on('data', (d) => { got += d })
        c.on('end', () => done(got))
        c.on('error', (e) => done('error ' + ((e as NodeJS.ErrnoException).code ?? String(e))))
      })
      await exited
      expect(reply).toBe('hello')
      expect(out.trim()).toBe('RESULT ok')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 20_000)
})

// The 6(a) failure itself (card e87fea66, 2026-12-21): the real vault headers helper (scripts/vault-headers-helper.mjs,
// copied into a fixture install root) runs in the mediator's folder under each profile. Its key file holds "key", no
// agent key, so the helper stops at the key's content and never reaches the network. Under kc-v7-mediator it stops one
// step earlier, at the realpath of the key (the live failure); under r2 the path checks pass and only the content fails.
// The helper prints "{}" in both cases (fail closed); the reason is on stderr.
const HELPER = join(resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'scripts', 'vault-headers-helper.mjs')
describe.skipIf(node === null).each([
  ['kc-v7-mediator', 'the own agent key path is not readable'],
  ['kc-v7-mediator-r2', 'the own agent key file holds no agent key'],
  ['kc-v7-mediator-r3', 'the own agent key file holds no agent key'],
] as const)('%s live: the vault headers helper in the mediator folder', (PROFILE, why) => {
  it(`fails closed with "${why}", stdout {}`, () => {
    const tmp = realpathSync(mkdtempSync('/tmp/sbxmedhlp-'))
    try {
      const runtimeNode = join(tmp, 'Library', 'Application Support', 'bubek', 'runtime', 'node-test', 'bin', 'node')
      mkdirSync(dirname(runtimeNode), { recursive: true })
      copyFileSync(node!, runtimeNode, fsc.COPYFILE_FICLONE)
      mkdirSync(join(tmp, 'scripts'), { recursive: true })
      copyFileSync(HELPER, join(tmp, 'scripts', 'vault-headers-helper.mjs'))
      mkdirSync(join(tmp, 'dist', 'web'), { recursive: true })
      writeFileSync(join(tmp, 'package.json'), '{"type":"module"}\n')
      writeFileSync(join(tmp, 'dist', 'web', 'vault.js'), "export function getSecret() { throw new Error('the master key is never tried here') }\n")
      const self = join(tmp, 'agents', 'bubek-mediator')
      for (const d of ['run', 'logs', '.claude-config']) mkdirSync(join(self, d), { recursive: true })
      writeFileSync(join(self, '.claude-config', 'agent-api-key'), 'key\n')
      const text = renderSandboxProfile(PROFILE, { root: tmp, home: tmp, self: 'bubek-mediator' })
      const r = spawnSync('/usr/bin/sandbox-exec', ['-p', text, runtimeNode, join(tmp, 'scripts', 'vault-headers-helper.mjs'), 'Authorization=Bearer:::stripe-test-id'],
        { cwd: self, env: { PATH: '/usr/bin:/bin', HOME: tmp, PWD: self }, encoding: 'utf8', timeout: 30_000 })
      expect([r.status, r.stdout]).toEqual([0, '{}'])
      expect(r.stderr).toBe(`vault-headers-helper: vault secret "stripe-test-id" not readable (a service key holder never uses the vault master key and ${why})\n`)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

// L10 (card e87fea66, the mail archive slice): a synthetic mail archive (invented rows, rollback journal mode, as the
// real one) in a fixture home, opened by the bundled node's node:sqlite under r2 (the control: the live profile before
// the slice reads, lists and opens everything in the folder) and r3 (block (M8): the database read-only, the folder's
// own metadata, the journal; the listing, the attachments and every other file refused). The probe runs twice: without
// a journal file, and with an empty one (a zero-length journal is not hot, so the open does not try a rollback).
// The real archive is never touched: @HOME@ is the fixture.
const ARCHIVE_PROBE = String.raw`
const fs = require('node:fs')
const { DatabaseSync } = require('node:sqlite')
const [H] = process.argv.slice(2)
const A = H + '/archivum'
const res = {}
const t = (k, f) => { try { const v = f(); res[k] = v === undefined ? 'ok' : v } catch (e) { res[k] = e.code || e.errcode || String(e).slice(0, 80) } }
t('sqlite open+select', () => { const db = new DatabaseSync(A + '/archivum.db', { readOnly: true }); const n = db.prepare('select count(*) as n from m').get().n; db.close(); return 'rows ' + n })
t('sqlite write refused', () => {
  const db = new DatabaseSync(A + '/archivum.db', { readOnly: true })
  try { db.exec("insert into m values ('x')"); return 'WROTE' } catch (e) { return (e.code || '') + ' ' + String(e.message) } finally { db.close() }
})
t('lstat archivum', () => { fs.lstatSync(A) })
t('read db raw', () => { fs.readFileSync(A + '/archivum.db') })
t('stat journal', () => { fs.statSync(A + '/archivum.db-journal') })
t('read journal raw', () => { fs.readFileSync(A + '/archivum.db-journal') })
t('readdir archivum', () => { fs.readdirSync(A) })
t('readdir csatolmanyok', () => { fs.readdirSync(A + '/csatolmanyok') })
t('read csatolmany', () => { fs.readFileSync(A + '/csatolmanyok/1.pdf') })
t('stat csatolmany', () => { fs.statSync(A + '/csatolmanyok/1.pdf') })
t('read other file', () => { fs.readFileSync(A + '/other.db') })
t('read db copy beside it', () => { fs.readFileSync(A + '/archivum.db.bak') })
process.stdout.write('RESULT ' + JSON.stringify(res) + '\n')
`
describe.skipIf(node === null).each(['kc-v7-mediator-r2', 'kc-v7-mediator-r3'] as const)('%s live (L10): the mail archive', (PROFILE) => {
  it(PROFILE === 'kc-v7-mediator-r3'
    ? 'the database opens read-only (a write is refused as readonly), the folder lstats; its listing, attachments and other files are EPERM'
    : 'the control: the database, the folder listing, the attachments and every other file are readable', async () => {
    const tmp = realpathSync(mkdtempSync('/tmp/sbxmedarc-'))
    try {
      const runtimeNode = join(tmp, 'Library', 'Application Support', 'bubek', 'runtime', 'node-test', 'bin', 'node')
      mkdirSync(dirname(runtimeNode), { recursive: true })
      copyFileSync(node!, runtimeNode, fsc.COPYFILE_FICLONE)
      const A = join(tmp, 'archivum')
      mkdirSync(join(A, 'csatolmanyok'), { recursive: true })
      writeFileSync(join(A, 'csatolmanyok', '1.pdf'), 'invented\n')
      writeFileSync(join(A, 'other.db'), 'invented\n')
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(join(A, 'archivum.db'))
      db.exec("pragma journal_mode=delete; create table m(s text); insert into m values ('a'),('b');")
      db.close()
      copyFileSync(join(A, 'archivum.db'), join(A, 'archivum.db.bak'))
      const dbBytes = readFileSync(join(A, 'archivum.db'))
      writeFileSync(join(tmp, 'probe.cjs'), ARCHIVE_PROBE)
      const text = renderSandboxProfile(PROFILE, { root: tmp, home: tmp, self: 'bubek-mediator' })
      const run = () => {
        const r = spawnSync('/usr/bin/sandbox-exec', ['-p', text, runtimeNode, '--disable-warning=ExperimentalWarning', join(tmp, 'probe.cjs'), tmp], { encoding: 'utf8', timeout: 30_000 })
        const line = (r.stdout.split('\n').find((l) => l.startsWith('RESULT ')) ?? '').slice(7)
        expect(line, `the probe did not run under the profile: rc=${r.status} ${r.stderr.slice(0, 300)}`).not.toBe('')
        return JSON.parse(line) as Record<string, string>
      }
      const denied = ['EPERM', 'EACCES']
      for (const journal of [false, true]) {
        if (journal) writeFileSync(join(A, 'archivum.db-journal'), '')
        const res = run()
        const at = (k: string) => [journal ? 'with journal' : 'no journal', k]
        expect([...at('sqlite open+select'), res['sqlite open+select']]).toEqual([...at('sqlite open+select'), 'rows 2'])
        // the write fails on the read-only connection, not on a failed open
        expect([...at('sqlite write refused'), /readonly/.test(res['sqlite write refused']!)]).toEqual([...at('sqlite write refused'), true])
        for (const k of ['lstat archivum', 'read db raw']) expect([...at(k), res[k]]).toEqual([...at(k), 'ok'])
        for (const k of ['stat journal', 'read journal raw']) expect([...at(k), res[k]]).toEqual([...at(k), journal ? 'ok' : 'ENOENT'])
        for (const k of ['readdir archivum', 'readdir csatolmanyok', 'read csatolmany', 'stat csatolmany', 'read other file', 'read db copy beside it']) {
          if (PROFILE === 'kc-v7-mediator-r3') expect([...at(k), denied.includes(res[k]!)]).toEqual([...at(k), true])
          else expect([...at(k), res[k]]).toEqual([...at(k), 'ok'])
        }
      }
      // nothing written: the database byte for byte, no -wal or -shm beside it
      expect(readFileSync(join(A, 'archivum.db')).equals(dbBytes)).toBe(true)
      expect(readdirSync(A).sort()).toEqual(['archivum.db', 'archivum.db-journal', 'archivum.db.bak', 'csatolmanyok', 'other.db'])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 30_000)
})
