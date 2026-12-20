import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync, symlinkSync, chmodSync, lstatSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  SANDBOX_PROFILES, SandboxRenderError, renderSandboxProfile, kcProfileTail, canonicalPath, readSandboxOptIn, readSandboxState,
  decideAgentSandbox, sandboxLaunchPrefix, recordSandboxStart, type SandboxPaths, type SandboxDecision,
} from '../web/agent-sandbox.js'
import { KC_LAUNCHAGENTS_BLOCK } from '../web/sandbox/kc-launchagents-block.js'
import { shSingleQuote } from '../web/agent-process.js'
import { isConfigStartRefusal } from '../web/schedule-runner.js'
import { agentKeyRule } from '../web/agent-key-gate.js'

// Card 6aa0a853, canary step (security review 54105, 54110). See src/web/agent-sandbox.ts.

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const ROOT_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

// The kernel instance that review 53372 approved (MEHET + HASH-OK): kc-deny-v4-kernel.sb, rendered by render.py from
// the v4 template with root /Users/klodel/marveen, self kernel, home /Users/klodel.
// Card d68500ad: every render ends with the LaunchAgents block; card 1315492b: the BubekAI engine block before it. The
// approved instance is the render without that tail.
const noLA = (r: string, v: { root: string; home: string }): string => {
  expect(r.endsWith(KC_LAUNCHAGENTS_BLOCK.split('@ROOT@').join(v.root).split('@HOME@').join(v.home))).toBe(true)
  const tail = kcProfileTail('kc-v4').split('@ROOT@').join(v.root).split('@HOME@').join(v.home)
  expect(r.endsWith(tail)).toBe(true)
  return r.slice(0, r.length - tail.length)
}
const APPROVED_KERNEL_SHA = 'fc127b73b32aa31463a342b746fd14d23e101c39a1818405db4e0052c213f3a8'
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel', self: 'kernel' }

let tmp: string
let paths: SandboxPaths
beforeEach(() => {
  // The fixture is the install root of the render, which refuses a '.' (a regex metacharacter): a TMPDIR such as
  // /tmp/kt.noindex/... (tools that move TMPDIR out of Spotlight) cannot be one, so the base is /tmp itself.
  tmp = realpathSync(mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'sbx-')))
  paths = { optinPath: join(tmp, 'agent-sandbox.json'), statePath: join(tmp, 'agent-sandbox-state.json') }
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const env = (over: Partial<{ root: string; home: string; isMain: boolean; isRemote: boolean }> = {}) => ({
  root: tmp, home: tmp, isMain: false, isRemote: false, ...over,
})
const writeOptIn = (agents: Record<string, unknown>) => writeFileSync(paths.optinPath, JSON.stringify({ version: 1, agents }))
const writeState = (agents: Record<string, unknown>) => writeFileSync(paths.statePath, JSON.stringify({ version: 1, agents }))

describe('the profile and its render (review 54110 V5-1)', () => {
  it('the template constant is the approved v4 template, by its pinned hash', () => {
    expect(sha(SANDBOX_PROFILES['kc-v4'].template)).toBe(SANDBOX_PROFILES['kc-v4'].sha256)
    expect(SANDBOX_PROFILES['kc-v4'].sha256).toBe('057b2693f5eafc1ae3aa539d8850264ffea9a9d41f23f2ede72128b89c246817')
  })
  it('a fixed input renders byte for byte the approved kernel instance', () => {
    expect(sha(noLA(renderSandboxProfile('kc-v4', FIXED), FIXED))).toBe(APPROVED_KERNEL_SHA)
  })
  it.each([
    ['a dot', '/Users/k.l/marveen'], ['a double quote', '/Users/k"l'], ['a backslash', '/Users/k\\l'], ['a parenthesis', '/Users/k)l'],
    ['a newline', '/Users/k\nl'], ['a space', '/Users/k l'], ['a trailing slash', '/Users/klodel/'], ['a double slash', '/Users//klodel'],
    ['a relative path', 'Users/klodel'], ['an empty string', ''], ['a hash sign', '/Users/k#l'], ['a dollar sign', '/Users/k$l'],
  ])('a root or home with %s is refused', (_w, bad) => {
    expect(() => renderSandboxProfile('kc-v4', { ...FIXED, root: bad })).toThrow(SandboxRenderError)
    expect(() => renderSandboxProfile('kc-v4', { ...FIXED, home: bad })).toThrow(SandboxRenderError)
  })
  it.each([['Kernel'], ['../x'], ['a b'], [''], ['-x'], ['x'.repeat(65)], ['ke"rnel']])('the agent id %j is refused', (self) => {
    expect(() => renderSandboxProfile('kc-v4', { ...FIXED, self })).toThrow(SandboxRenderError)
  })
  it('an unknown profile is refused, and no error message carries profile text', () => {
    expect(() => renderSandboxProfile('kc-v99', FIXED)).toThrow('unknown profile')
    expect(() => renderSandboxProfile('__proto__', FIXED)).toThrow('unknown profile')
    try { renderSandboxProfile('kc-v4', { ...FIXED, root: '/a.b' }) } catch (e) { expect(String(e)).not.toMatch(/deny|allow|version/) }
  })
  it('canonicalPath: a link or a non-canonical form is refused, the real path is kept', () => {
    mkdirSync(join(tmp, 'real'))
    symlinkSync(join(tmp, 'real'), join(tmp, 'link'))
    expect(canonicalPath(join(tmp, 'real'))).toBe(join(tmp, 'real'))
    expect(() => canonicalPath(join(tmp, 'link'))).toThrow('not canonical')
    expect(() => canonicalPath(`${tmp}/real/../real`)).toThrow('not canonical') // a raw string: join() would normalise it
    expect(() => canonicalPath(`${tmp}/real/`)).toThrow('not canonical')
    expect(() => canonicalPath(join(tmp, 'none'))).toThrow('cannot be resolved')
  })
})

describe('the opt-in file (review 54110 M1)', () => {
  it('missing, unreadable, over the cap, not JSON, wrong shape', () => {
    expect(readSandboxOptIn(paths.optinPath)).toEqual({ kind: 'missing' })
    writeFileSync(paths.optinPath, '{')
    expect(readSandboxOptIn(paths.optinPath)).toMatchObject({ kind: 'bad', reason: 'not JSON' })
    writeFileSync(paths.optinPath, 'x'.repeat(64 * 1024 + 1))
    expect(readSandboxOptIn(paths.optinPath)).toMatchObject({ kind: 'bad', reason: 'unreadable' })
    for (const v of [[], { version: 2, agents: {} }, { version: 1 }, { version: 1, agents: [] }]) {
      writeFileSync(paths.optinPath, JSON.stringify(v))
      expect(readSandboxOptIn(paths.optinPath)).toMatchObject({ kind: 'bad', reason: 'bad shape' })
    }
    writeFileSync(paths.optinPath, JSON.stringify({ version: 1, agents: {}, extra: 1 }))
    expect(readSandboxOptIn(paths.optinPath)).toMatchObject({ kind: 'bad', reason: 'unknown key' })
    writeOptIn({ kernel: 1 })
    expect(readSandboxOptIn(paths.optinPath)).toMatchObject({ kind: 'bad', reason: 'bad entry' })
    writeOptIn({ 'Bad Name': 'kc-v4' })
    expect(readSandboxOptIn(paths.optinPath)).toMatchObject({ kind: 'bad', reason: 'bad entry' })
    writeOptIn({ kernel: 'kc-v4' })
    expect(readSandboxOptIn(paths.optinPath)).toEqual({ kind: 'ok', agents: { kernel: 'kc-v4' } })
  })
  it.skipIf(process.platform === 'win32')('a FIFO and a directory are unreadable, and the read does not block', () => {
    expect(spawnSync('mkfifo', [paths.optinPath]).status).toBe(0)
    expect(readSandboxOptIn(paths.optinPath)).toMatchObject({ kind: 'bad', reason: 'unreadable' })
    rmSync(paths.optinPath)
    mkdirSync(paths.optinPath)
    expect(readSandboxOptIn(paths.optinPath)).toMatchObject({ kind: 'bad', reason: 'unreadable' })
  })
})

describe('decideAgentSandbox (fail closed, review 54110 M1)', () => {
  it('nothing opted in, nothing recorded: off, no warning', () => {
    expect(decideAgentSandbox('kernel', paths, env())).toEqual({ kind: 'off', downgradedFrom: null, warning: null })
  })
  it('the opt-in file is gone after a sandboxed start: refused', () => {
    writeState({ kernel: { profile: 'kc-v4', at: 1 } })
    expect(decideAgentSandbox('kernel', paths, env())).toMatchObject({ kind: 'refused', reason: 'opt-in file missing after a sandboxed start' })
    // another agent, never sandboxed, starts as before
    expect(decideAgentSandbox('juro', paths, env())).toMatchObject({ kind: 'off', downgradedFrom: null })
  })
  it('an unreadable opt-in file: refused after a sandboxed start, otherwise off with a warning', () => {
    writeFileSync(paths.optinPath, '{"version":1,')
    expect(decideAgentSandbox('juro', paths, env())).toEqual({ kind: 'off', downgradedFrom: null, warning: 'opt-in file not JSON' })
    writeState({ kernel: { profile: 'kc-v4', at: 1 } })
    expect(decideAgentSandbox('kernel', paths, env())).toMatchObject({ kind: 'refused', reason: 'opt-in file not JSON after a sandboxed start' })
  })
  it('taken out of the opt-in after a sandboxed start: off, reported as a downgrade', () => {
    writeOptIn({})
    writeState({ kernel: { profile: 'kc-v4', at: 1 } })
    expect(decideAgentSandbox('kernel', paths, env())).toEqual({ kind: 'off', downgradedFrom: 'kc-v4', warning: null })
  })
  it('an unknown profile name, the main agent, a remote agent, a non-canonical root: refused', () => {
    writeOptIn({ kernel: 'kc-v99' }) // kc-v9 exists since card cd62fff1
    expect(decideAgentSandbox('kernel', paths, env())).toMatchObject({ kind: 'refused', reason: 'unknown profile' })
    writeOptIn({ kernel: 'kc-v4' })
    expect(decideAgentSandbox('kernel', paths, env({ isMain: true }))).toMatchObject({ kind: 'refused' })
    expect(decideAgentSandbox('kernel', paths, env({ isRemote: true }))).toMatchObject({ kind: 'refused' })
    symlinkSync(tmp, join(tmp, 'rootlink'))
    expect(decideAgentSandbox('kernel', paths, env({ root: join(tmp, 'rootlink') }))).toMatchObject({ kind: 'refused', reason: 'path is not canonical' })
  })
  it.each([['Kernel'], ['KERNEL'], ['kerneL'], ['kernel '], ['kernel/'], ['']])('a name that is not the canonical agent id (%j) is refused, opted in or not (review 54118 B1)', (n) => {
    writeOptIn({ kernel: 'kc-v4' })
    expect(decideAgentSandbox(n, paths, env())).toEqual({ kind: 'refused', reason: 'not a canonical agent id' })
    writeOptIn({})
    expect(decideAgentSandbox(n, paths, env())).toEqual({ kind: 'refused', reason: 'not a canonical agent id' })
  })
  it('a present state entry that is not {profile: string|null} counts as sandboxed (review 54118 B2 (b))', () => {
    for (const bad of [{ profile: 1 }, { profile: {} }, 'kc-v4', null, [], {}]) {
      writeState({ kernel: bad })
      expect(decideAgentSandbox('kernel', paths, env())).toMatchObject({ kind: 'refused' })
      writeOptIn({})
      expect(decideAgentSandbox('kernel', paths, env())).toMatchObject({ kind: 'off', downgradedFrom: '(unreadable state entry)' })
      rmSync(paths.optinPath)
    }
  })
  it('an inherited member is no entry: "constructor" finds nothing in the state or the opt-in (review 54118 B3)', () => {
    expect(decideAgentSandbox('constructor', paths, env())).toEqual({ kind: 'off', downgradedFrom: null, warning: null })
    writeOptIn({})
    expect(decideAgentSandbox('constructor', paths, env())).toEqual({ kind: 'off', downgradedFrom: null, warning: null })
    expect(readSandboxState(paths.statePath)).toEqual({})
    expect(Object.getPrototypeOf(readSandboxState(paths.statePath))).toBeNull()
  })
  it('opted in: on, the rendered profile of this agent', () => {
    writeOptIn({ kernel: 'kc-v4' })
    mkdirSync(join(tmp, 'agents', 'kernel'), { recursive: true })
    const d = decideAgentSandbox('kernel', paths, env())
    expect(d).toMatchObject({ kind: 'on', profile: 'kc-v4' })
    expect((d as { text: string }).text).toBe(renderSandboxProfile('kc-v4', { root: tmp, home: tmp, self: 'kernel' }))
  })
  it('the start mode is recorded atomically and read back; an unwritable store reports false', () => {
    expect(recordSandboxStart('kernel', 'kc-v4', paths, 5000)).toBe(true)
    expect(recordSandboxStart('juro', null, paths, 6000)).toBe(true)
    expect(readSandboxState(paths.statePath)).toEqual({ kernel: 'kc-v4', juro: null })
    expect(JSON.parse(readFileSync(paths.statePath, 'utf8')).agents.kernel.at).toBe(5)
    const ro = join(tmp, 'ro')
    mkdirSync(ro)
    chmodSync(ro, 0o500)
    try {
      expect(recordSandboxStart('kernel', 'kc-v4', { optinPath: paths.optinPath, statePath: join(ro, 's.json') })).toBe(false)
    } finally {
      chmodSync(ro, 0o700)
    }
  })
  it('the state temp file is a fresh random name: a link planted under the old .tmp-<pid> name is not followed', () => {
    const victim = join(tmp, 'victim.txt')
    writeFileSync(victim, 'untouched\n')
    symlinkSync(victim, `${paths.statePath}.tmp-${process.pid}`)
    expect(recordSandboxStart('kernel', 'kc-v7', paths, 7000)).toBe(true)
    expect(readFileSync(victim, 'utf8')).toBe('untouched\n')
    expect(lstatSync(paths.statePath).isSymbolicLink()).toBe(false)
    expect(readSandboxState(paths.statePath)).toEqual({ kernel: 'kc-v7' })
  })
})

describe('the launch prefix', () => {
  it('off: empty, so an agent that is not opted in launches byte for byte as before (review 54105 V5-2)', () => {
    expect(sandboxLaunchPrefix({ kind: 'off', downgradedFrom: null, warning: null }, shSingleQuote)).toBe('')
    expect(sandboxLaunchPrefix({ kind: 'refused', reason: 'x' }, shSingleQuote)).toBe('')
  })
  it('on: the prefix stays far below the tmux command limit (measured 2026-11-26: 16000 characters run, 32000 "command too long"; a live launch line was 1419)', () => {
    const d: SandboxDecision = { kind: 'on', profile: 'kc-v4', text: renderSandboxProfile('kc-v4', FIXED), tmpDir: '/Users/klodel/marveen/agents/kernel/.sbx-tmp' }
    expect(sandboxLaunchPrefix(d, shSingleQuote).length).toBeLessThan(8000)
  })
  it.skipIf(process.platform !== 'darwin')('on: the shell passes the profile as one argument, and the profile holds (own key readable, another agent\'s not)', () => {
    for (const a of ['kernel', 'juro']) {
      mkdirSync(join(tmp, 'agents', a, '.claude-config'), { recursive: true })
      writeFileSync(join(tmp, 'agents', a, '.claude-config', 'agent-api-key'), `k-${a}\n`)
    }
    const d: SandboxDecision = { kind: 'on', profile: 'kc-v4', text: renderSandboxProfile('kc-v4', { root: tmp, home: tmp, self: 'kernel' }), tmpDir: join(tmp, 'agents', 'kernel', '.sbx-tmp') }
    const run = (target: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, shSingleQuote)}/bin/cat ${shSingleQuote(target)}`], { encoding: 'utf8' })
    const own = run(join(tmp, 'agents', 'kernel', '.claude-config', 'agent-api-key'))
    expect(own.status).toBe(0)
    expect(own.stdout).toBe('k-kernel\n')
    const other = run(join(tmp, 'agents', 'juro', '.claude-config', 'agent-api-key'))
    expect(other.status).not.toBe(0)
    expect(other.stdout).toBe('')
  })
})

// kc-v5 (security reviews 58674, 58705 HIGH; decision 58680): kc-v4 byte for byte, plus block (10), the dashboard
// database, and block (11), the folders above path rules cannot be renamed.
describe('kc-v5: kc-v4 plus the dashboard database refused', () => {
  const V5_KERNEL_SHA = 'cf6dfd911f61b0bd5ced13d8bffd857a91f59df093846a0c611f8cf65ae23d3c'
  it('the template is pinned, and it is the approved v4 template byte for byte with two blocks appended', () => {
    expect(sha(SANDBOX_PROFILES['kc-v5'].template)).toBe(SANDBOX_PROFILES['kc-v5'].sha256)
    expect(SANDBOX_PROFILES['kc-v5'].sha256).toBe('132610ca60ca90381a97397ec67a194d3100c5a8a0a45ba240a2422683cc30a4')
    const v4 = SANDBOX_PROFILES['kc-v4'].template
    const v5 = SANDBOX_PROFILES['kc-v5'].template
    expect(v5.startsWith(v4)).toBe(true)
    const added = v5.slice(v4.length)
    // four rules in the added text, all deny, and nothing in it allows (the later rule wins in SBPL)
    expect(added.match(/^\(/gm)).toEqual(['(', '(', '(', '('])
    expect(added).not.toMatch(/\(allow/)
    expect(added).toContain('(deny file-read-data file-write*')
    expect(added).toContain(String.raw`(regex #"^@ROOT@/(store|backups)/(.*/)?claudeclaw\.db(-wal|-shm|-journal)?$"))`)
    // file-read-data, not file-read*: the metadata stays readable (scripts/worktree-add.sh tests -e store/claudeclaw.db)
    expect(added).not.toMatch(/file-read\*/)
    // (11): the folder entries above the path rules, write-denied (review 58705)
    expect(added).toContain('(deny file-write*\n  (literal "@ROOT@/store")\n  (literal "@ROOT@/backups")\n  (literal "@HOME@/.claude"))')
    // (12): no clone anywhere, no folder below store/ or backups/ renamed or removed (review 58735)
    expect(added).toContain('\n(deny file-clone)\n')
    expect(added).toContain('(deny file-write-unlink\n  (require-all (regex #"^@ROOT@/(store|backups)/") (vnode-type DIRECTORY)))')
  })
  it('a fixed input renders the pinned kernel instance; kc-v4 is unchanged', () => {
    expect(sha(noLA(renderSandboxProfile('kc-v5', FIXED), FIXED))).toBe(V5_KERNEL_SHA)
    expect(sha(noLA(renderSandboxProfile('kc-v4', FIXED), FIXED))).toBe(APPROVED_KERNEL_SHA)
    expect(renderSandboxProfile('kc-v5', FIXED)).toContain(String.raw`#"^/Users/klodel/marveen/(store|backups)/(.*/)?claudeclaw\.db(-wal|-shm|-journal)?$"`)
  })
  it('opted in as kc-v5: on, the rendered kc-v5 profile of this agent', () => {
    writeOptIn({ kernel: 'kc-v5' })
    mkdirSync(join(tmp, 'agents', 'kernel'), { recursive: true })
    const d = decideAgentSandbox('kernel', paths, env())
    expect(d).toMatchObject({ kind: 'on', profile: 'kc-v5' })
    expect((d as { text: string }).text).toBe(renderSandboxProfile('kc-v5', { root: tmp, home: tmp, self: 'kernel' }))
  })
  it.skipIf(process.platform !== 'darwin')('on: the database, its side files and a backup copy are refused (read, write, hard link); existence stays visible; other store files and the own key stay readable', () => {
    mkdirSync(join(tmp, 'store'), { recursive: true })
    mkdirSync(join(tmp, 'backups', 'store-x'), { recursive: true })
    mkdirSync(join(tmp, 'agents', 'kernel', '.claude-config'), { recursive: true })
    mkdirSync(join(tmp, 'agents', 'kernel', 'work'), { recursive: true })
    const dbFiles = ['claudeclaw.db', 'claudeclaw.db-wal', 'claudeclaw.db-shm', 'claudeclaw.db-journal'].map(f => join(tmp, 'store', f))
    dbFiles.push(join(tmp, 'backups', 'store-x', 'claudeclaw.db'))
    for (const f of dbFiles) writeFileSync(f, 'db\n')
    writeFileSync(join(tmp, 'store', 'other.json'), 'other\n')
    writeFileSync(join(tmp, 'agents', 'kernel', '.claude-config', 'agent-api-key'), 'k-kernel\n')
    const d: SandboxDecision = { kind: 'on', profile: 'kc-v5', text: renderSandboxProfile('kc-v5', { root: tmp, home: tmp, self: 'kernel' }), tmpDir: join(tmp, 'agents', 'kernel', '.sbx-tmp') }
    const sh = (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, shSingleQuote)}/bin/sh -c ${shSingleQuote(cmd)}`], { encoding: 'utf8' })
    for (const f of dbFiles) {
      const q = shSingleQuote(f)
      const read = sh(`/bin/cat ${q}`)
      expect(read.status).not.toBe(0)
      expect(read.stdout).toBe('')
      expect(sh(`printf x >> ${q}`).status).not.toBe(0)
      expect(sh(`/bin/ln ${q} ${shSingleQuote(join(tmp, 'agents', 'kernel', 'work', 'l'))}`).status).not.toBe(0)
      expect(sh(`test -e ${q}`).status).toBe(0)
    }
    for (const f of dbFiles) expect(readFileSync(f, 'utf8')).toBe('db\n')
    expect(sh(`/bin/cat ${shSingleQuote(join(tmp, 'store', 'other.json'))}`).stdout).toBe('other\n')
    expect(sh(`/bin/cat ${shSingleQuote(join(tmp, 'agents', 'kernel', '.claude-config', 'agent-api-key'))}`).stdout).toBe('k-kernel\n')
  })
  it.skipIf(process.platform !== 'darwin')('on: no ancestor of a path rule can be renamed (review 58705): store, backups and the user-level .claude stay put; new files inside them still go', () => {
    const home = join(tmp, 'home')
    mkdirSync(join(tmp, 'store'), { recursive: true })
    mkdirSync(join(tmp, 'backups', 'store-x'), { recursive: true })
    mkdirSync(join(home, '.claude', 'channels', 'telegram'), { recursive: true })
    writeFileSync(join(tmp, 'store', 'claudeclaw.db'), 'db\n')
    writeFileSync(join(tmp, 'backups', 'store-x', 'claudeclaw.db'), 'db\n')
    writeFileSync(join(home, '.claude', 'channels', 'telegram', '.env'), 'chan\n')
    const d: SandboxDecision = { kind: 'on', profile: 'kc-v5', text: renderSandboxProfile('kc-v5', { root: tmp, home, self: 'kernel' }), tmpDir: join(tmp, 'agents', 'kernel', '.sbx-tmp') }
    const sh = (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, shSingleQuote)}/bin/sh -c ${shSingleQuote(cmd)}`], { encoding: 'utf8' })
    for (const [dir, inner] of [['store', 'claudeclaw.db'], ['backups', 'store-x/claudeclaw.db']] as const) {
      const from = join(tmp, dir)
      const to = join(tmp, `${dir}2`)
      expect(sh(`/bin/mv ${shSingleQuote(from)} ${shSingleQuote(to)}`).status).not.toBe(0)
      expect(sh(`/bin/cat ${shSingleQuote(join(to, inner))}`).stdout).toBe('')
      expect(sh(`/bin/chmod 700 ${shSingleQuote(from)}`).status).not.toBe(0)
      expect(sh(`/usr/bin/touch ${shSingleQuote(join(from, 'new-file'))}`).status).toBe(0)
    }
    const claude = join(home, '.claude')
    expect(sh(`/bin/mv ${shSingleQuote(claude)} ${shSingleQuote(join(home, 'claude2'))}`).status).not.toBe(0)
    expect(sh(`/bin/cat ${shSingleQuote(join(home, 'claude2', 'channels', 'telegram', '.env'))}`).stdout).toBe('')
    expect(sh(`/bin/mkdir ${shSingleQuote(join(claude, 'new-dir'))}`).status).toBe(0)
    expect(readFileSync(join(tmp, 'store', 'claudeclaw.db'), 'utf8')).toBe('db\n')
  })
  it.skipIf(process.platform !== 'darwin')('on: no folder clone and no folder carried out of store/ or backups/ (review 58735); plain copies and file work inside still go', () => {
    const home = join(tmp, 'home')
    const work = join(tmp, 'agents', 'kernel', 'work')
    mkdirSync(join(tmp, 'store', 'sub'), { recursive: true })
    mkdirSync(join(tmp, 'backups', 'store-x'), { recursive: true })
    mkdirSync(join(home, '.claude', 'channels', 'telegram'), { recursive: true })
    mkdirSync(work, { recursive: true })
    writeFileSync(join(tmp, 'store', 'claudeclaw.db'), 'db\n')
    writeFileSync(join(tmp, 'store', 'sub', 'claudeclaw.db'), 'db\n')
    writeFileSync(join(tmp, 'backups', 'store-x', 'claudeclaw.db'), 'db\n')
    writeFileSync(join(tmp, 'backups', 'store-x', '.env'), 'env\n')
    writeFileSync(join(tmp, 'store', 'other.json'), 'other\n')
    writeFileSync(join(home, '.claude', 'channels', 'telegram', '.env'), 'chan\n')
    const d: SandboxDecision = { kind: 'on', profile: 'kc-v5', text: renderSandboxProfile('kc-v5', { root: tmp, home, self: 'kernel' }), tmpDir: join(tmp, 'agents', 'kernel', '.sbx-tmp') }
    const sh = (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, shSingleQuote)}/bin/sh -c ${shSingleQuote(cmd)}`], { encoding: 'utf8' })
    const q = shSingleQuote
    // clonefile(2) on a folder, the call itself (python3 -I + ctypes): refused, and nothing readable comes out of it
    const clone = (from: string, to: string) => sh(`/usr/bin/python3 -I -c ${q(`import ctypes,sys; sys.exit(0 if ctypes.CDLL(None, use_errno=True).clonefile(sys.argv[1].encode(), sys.argv[2].encode(), 0) == 0 else 1)`)} ${q(from)} ${q(to)}`)
    for (const [from, inner] of [
      [join(tmp, 'store'), 'claudeclaw.db'],
      [join(tmp, 'backups'), 'store-x/claudeclaw.db'],
      [join(tmp, 'backups', 'store-x'), '.env'],
      [join(home, '.claude'), 'channels/telegram/.env'],
    ] as const) {
      const to = join(work, `clone-${from.split('/').pop()}`)
      expect(clone(from, to).status).not.toBe(0)
      expect(sh(`/bin/cat ${q(join(to, inner))}`).stdout).toBe('')
    }
    // cp -c (explicit clone) on one file is refused as well
    expect(sh(`/bin/cp -c ${q(join(tmp, 'store', 'other.json'))} ${q(join(work, 'c1'))}`).status).not.toBe(0)
    // a folder below store/ or backups/ carried out: refused, and its database stays unread at both places. The .env
    // copies are not read here: the kc-v4 block (3) binds them to the live root, not @ROOT@, so a tmp root does not
    // match it (review 58746); the live render does.
    for (const [from, inner] of [[join(tmp, 'backups', 'store-x'), 'claudeclaw.db'], [join(tmp, 'store', 'sub'), 'claudeclaw.db']] as const) {
      const to = join(work, `out-${from.split('/').pop()}`)
      expect(sh(`/bin/mv ${q(from)} ${q(to)}`).status).not.toBe(0)
      expect(sh(`/bin/cat ${q(join(to, inner))}`).stdout).toBe('')
      expect(sh(`/bin/cat ${q(join(from, inner))}`).stdout).toBe('')
    }
    // rename in place and rmdir below store/: refused (the measured side effect)
    expect(sh(`/bin/mv ${q(join(tmp, 'store', 'sub'))} ${q(join(tmp, 'store', 'sub2'))}`).status).not.toBe(0)
    expect(sh(`/bin/mkdir ${q(join(tmp, 'store', 'empty'))} && /bin/rmdir ${q(join(tmp, 'store', 'empty'))}`).status).not.toBe(0)
    // still going: a plain copy, cp -R, ditto of a non-database file and folder; a new folder below store/; a file
    // written and removed there
    expect(sh(`/bin/cp ${q(join(tmp, 'store', 'other.json'))} ${q(join(work, 'p1'))} && /bin/cat ${q(join(work, 'p1'))}`).stdout).toBe('other\n')
    expect(sh(`/bin/mkdir ${q(join(work, 'src'))} && /bin/cp ${q(join(tmp, 'store', 'other.json'))} ${q(join(work, 'src', 'o'))} && /bin/cp -R ${q(join(work, 'src'))} ${q(join(work, 'r1'))} && /usr/bin/ditto ${q(join(work, 'src'))} ${q(join(work, 'r2'))}`).status).toBe(0)
    expect(readFileSync(join(work, 'r2', 'o'), 'utf8')).toBe('other\n')
    const nd = join(tmp, 'store', 'new-dir')
    expect(sh(`/bin/mkdir ${q(nd)} && printf x > ${q(join(nd, 'f'))} && /bin/rm ${q(join(nd, 'f'))}`).status).toBe(0)
    for (const f of [join(tmp, 'store', 'claudeclaw.db'), join(tmp, 'backups', 'store-x', 'claudeclaw.db')]) expect(readFileSync(f, 'utf8')).toBe('db\n')
    expect(readFileSync(join(tmp, 'backups', 'store-x', '.env'), 'utf8')).toBe('env\n')
  })
})

describe('the wiring', () => {
  const src = readFileSync(join(ROOT_SRC, 'src/web/agent-process.ts'), 'utf8')
  const fn = src.slice(src.indexOf('export async function startAgentProcess('))
  it('the decision comes before the remote branch and before the launch command; a refusal returns before any launch', () => {
    const decide = fn.indexOf('const sandbox = decideAgentSandbox(')
    expect(decide).toBeGreaterThan(0)
    expect(decide).toBeLessThan(fn.indexOf('if (remote.host && remote.workdir) {'))
    expect(decide).toBeLessThan(fn.indexOf('const buildLaunchCmd'))
    expect(fn.slice(decide, decide + 900)).toMatch(/if \(sandbox\.kind === 'refused'\) \{\n[^\n]*\n\s*return \{ ok: false, error: `agent-sandbox: refused \(\$\{sandbox\.reason\}\)` \}/)
  })
  it('the prefix stands right before the claude binary, after the cd; the mode is recorded before the first new-session', () => {
    expect(fn).toMatch(/cd "\$\{launchCwd\}" && \$\{sandboxPrefix\}\$\{claudeBin\(\)\} /)
    expect(fn.match(/\$\{sandboxPrefix\}/g)).toHaveLength(1)
    const rec = fn.indexOf('recordSandboxStart(')
    expect(rec).toBeGreaterThan(0)
    expect(rec).toBeLessThan(fn.indexOf("runTmux(startTarget, ['new-session'"))
    // review 54118 B2 (a): a sandboxed start whose mode is not recorded returns before the key and the session
    expect(rec).toBeLessThan(fn.indexOf('keyIssued = issueKeyForStart('))
    expect(fn.slice(rec, rec + 400)).toMatch(/if \(sandbox\.kind === 'on'\) return \{ ok: false, error: 'agent-sandbox: refused \(the start mode could not be recorded\)' \}/)
  })
  it('a sandbox refusal is a config refusal for the scheduler (not retried every tick)', () => {
    expect(isConfigStartRefusal('agent-sandbox: refused (unknown profile)')).toBe(true)
    expect(isConfigStartRefusal('agent-sandbox: something else')).toBe(false)
  })
  it('the narrow agent key has no endpoint that changes an agent\'s config or start (deny by default, review 54105 B2)', () => {
    for (const [m, p] of [
      ['PUT', '/api/agents/kernel'], ['PATCH', '/api/agents/kernel'], ['POST', '/api/agents/kernel/remote'], ['PUT', '/api/agents/kernel/remote'],
      ['POST', '/api/agents/kernel/restart'], ['POST', '/api/agents/kernel/start'], ['POST', '/api/agents/kernel/stop'],
      ['POST', '/api/agents/kernel/config-seal/accept'], ['PUT', '/api/agents/kernel/context-guard'], ['POST', '/api/agents/kernel/auto-restart'],
      ['POST', '/api/agents/kernel/sandbox'], ['PUT', '/api/agents/kernel/sandbox'],
    ] as const) expect(agentKeyRule(m, p)).toBeNull()
  })
})
