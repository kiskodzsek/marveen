// Card 869b949c (d2c4f99c shared PR, decision Klodel 69484): every sandboxed agent gets its own TMPDIR, and kc-v6
// (kc-v5 + blocks (14)-(16)) refuses the user's shared temporary folder, every other agent's own TMPDIR and every other
// Claude Code project folder. Text-level checks run everywhere; the live checks (sandbox-exec) run on macOS outside a
// sandbox (inside one, sandbox_apply is refused, exit 71, as for the older live tests of agent-sandbox.test.ts).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync, symlinkSync, chmodSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import {
  SANDBOX_PROFILES, SANDBOX_TMP_DIRNAME, SandboxRenderError, renderSandboxProfile, claudeProjectName, prepareSandboxTmpDir,
  decideAgentSandbox, sandboxLaunchPrefix, type SandboxDecision,
} from '../web/agent-sandbox.js'
import { KC_LAUNCHAGENTS_BLOCK } from '../web/sandbox/kc-launchagents-block.js'
import { shSingleQuote } from '../web/agent-process.js'
import { KC_V5_TEMPLATE } from '../web/sandbox/kc-v5-template.js'
import { KC_V5_JURO_TEMPLATE } from '../web/sandbox/kc-v5-juro-template.js'
import { KC_V6_BLOCK, KC_V6_TEMPLATE } from '../web/sandbox/kc-v6-template.js'
import { KC_V6_JURO_TEMPLATE } from '../web/sandbox/kc-v6-juro-template.js'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }
const strip = (t: string) => t.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')
const q = shSingleQuote

let tmp: string
beforeEach(() => {
  tmp = realpathSync(mkdtempSync('/tmp/sbxt-'))
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('kc-v6: the profile text', () => {
  it('is kc-v5 (and kc-v5-juro) byte for byte plus one block, pinned by hash; the older profiles are unchanged', () => {
    expect(KC_V6_TEMPLATE).toBe(KC_V5_TEMPLATE + KC_V6_BLOCK)
    expect(KC_V6_JURO_TEMPLATE).toBe(KC_V5_JURO_TEMPLATE + KC_V6_BLOCK)
    expect(SANDBOX_PROFILES['kc-v6']!.sha256).toBe(sha(KC_V6_TEMPLATE))
    expect(SANDBOX_PROFILES['kc-v6-juro']!.sha256).toBe(sha(KC_V6_JURO_TEMPLATE))
    expect(SANDBOX_PROFILES['kc-v6']!.onlyFor).toBeUndefined()
    expect(SANDBOX_PROFILES['kc-v6-juro']!.onlyFor).toBe('juro')
    expect(SANDBOX_PROFILES['kc-v5']!.sha256).toBe('132610ca60ca90381a97397ec67a194d3100c5a8a0a45ba240a2422683cc30a4')
    expect(SANDBOX_PROFILES['kc-v5-juro']!.sha256).toBe('1ac0b041d5f1ff8b8d3949375f36239a32fe411726431825d392742a964ee478')
  })

  it('the block holds four deny rules and no allow (the own folders are kept out by require-not)', () => {
    const rules = strip(KC_V6_BLOCK)
    expect(rules).not.toMatch(/\(allow/)
    expect(rules.match(/^\(deny/gm)).toEqual(['(deny', '(deny', '(deny', '(deny'])
    // (14): the shared folder itself not listable (file-read-data on the folder only, so mktemp still creates there),
    // and its browser entries refused whole
    expect(rules).toContain(String.raw`(deny file-read-data
  (regex #"^/private/var/folders/[^/]+/[^/]+/T$"))`)
    expect(rules).toContain(String.raw`(regex #"^/private/var/folders/[^/]+/[^/]+/T/(playwright_chromiumdev_profile-|playwright-artifacts-|pw-|puppeteer_dev_chrome_profile-|com\.google\.chrome\.for\.testing\.|com\.google\.Chrome\.|\.org\.chromium\.Chromium\.)[^/]*(/|$)"))`)
    expect(rules).toContain(String.raw`(regex #"^@ROOT@/agents/[^/]+/\.sbx-tmp(/|$)")`)
    expect(rules).toContain(String.raw`(require-not (regex #"^@ROOT@/agents/@SELF@/\.sbx-tmp(/|$)"))))`)
    expect(rules).toContain(String.raw`(regex #"^/private/tmp/claude-[0-9]+/-[^/]*(/|$)")`)
    expect(rules).toContain(String.raw`(require-not (regex #"^/private/tmp/claude-[0-9]+/@OWNPROJ@(/|$)"))))`)
    // the folder name in the profile is the launcher's
    expect(SANDBOX_TMP_DIRNAME).toBe('.sbx-tmp')
  })

  it('renders the own Claude Code project name and the own folder; no placeholder is left', () => {
    expect(claudeProjectName('/Users/klodel/marveen/agents/kernel')).toBe('-Users-klodel-marveen-agents-kernel')
    expect(claudeProjectName('/Users/klodel/marveen/agents/a_b')).toBe('-Users-klodel-marveen-agents-a-b')
    const t = renderSandboxProfile('kc-v6', { ...FIXED, self: 'kernel' })
    expect(t).toContain(String.raw`(require-not (regex #"^/private/tmp/claude-[0-9]+/-Users-klodel-marveen-agents-kernel(/|$)"))))`)
    expect(t).toContain(String.raw`(require-not (regex #"^/Users/klodel/marveen/agents/kernel/\.sbx-tmp(/|$)"))))`)
    expect(strip(t)).not.toContain('@')
    // kc-v5 renders as before for the same input (the new placeholder changes nothing there)
    expect(sha(renderSandboxProfile('kc-v5', { ...FIXED, self: 'kernel' }).slice(0, -KC_LAUNCHAGENTS_BLOCK.split('@ROOT@').join(FIXED.root).split('@HOME@').join(FIXED.home).length))).toBe('cf6dfd911f61b0bd5ced13d8bffd857a91f59df093846a0c611f8cf65ae23d3c')
  })

  it('kc-v6-juro renders for juro only', () => {
    expect(renderSandboxProfile('kc-v6-juro', { ...FIXED, self: 'juro' })).toContain('localhost:47811')
    for (const self of ['kernel', 'radar', 'mira', 'xjuro']) {
      expect(() => renderSandboxProfile('kc-v6-juro', { ...FIXED, self })).toThrow('profile is not for this agent')
    }
  })
})

// Viktor 69516 (1): the SBPL regex has no counted repetition. `[0-9a-f]{8}` compiles, but the rule then matches
// nothing, silently (an allow that never opens, a deny that never refuses). Measured twice (12-04 and 12-18), so a gate.
const SBPL_REGEX = /#"((?:[^"\\]|\\.)*)"/g
const countedRepetition = (template: string): string[] =>
  [...template.matchAll(SBPL_REGEX)].map((m) => m[1]!).filter((rx) => /\{\s*\d/.test(rx))

describe('SBPL regexes: no counted repetition {n}', () => {
  it('the check finds the form that failed live (positive control)', () => {
    expect(countedRepetition('(allow x (regex #"^/a/pw-[0-9a-f]{8}/b$"))')).toEqual(['^/a/pw-[0-9a-f]{8}/b$'])
    expect(countedRepetition('(deny x (regex #"^/a/(b|c)(/|$)"))')).toEqual([])
  })
  it('no profile template has one', () => {
    for (const [name, p] of Object.entries(SANDBOX_PROFILES)) expect([name, countedRepetition(p.template)]).toEqual([name, []])
  })
})

describe('the own TMPDIR (prepareSandboxTmpDir, fail closed)', () => {
  it('created 0700 below the agent folder; an existing folder is set to 0700', () => {
    mkdirSync(join(tmp, 'agents', 'kernel'), { recursive: true })
    const dir = prepareSandboxTmpDir(tmp, 'kernel')
    expect(dir).toBe(join(tmp, 'agents', 'kernel', '.sbx-tmp'))
    expect(statSync(dir).mode & 0o7777).toBe(0o700)
    chmodSync(dir, 0o755)
    expect(prepareSandboxTmpDir(tmp, 'kernel')).toBe(dir)
    expect(statSync(dir).mode & 0o7777).toBe(0o700)
  })

  it('refused: a link, a file, no agent folder, a non-canonical id', () => {
    mkdirSync(join(tmp, 'agents', 'kernel'), { recursive: true })
    mkdirSync(join(tmp, 'elsewhere'))
    symlinkSync(join(tmp, 'elsewhere'), join(tmp, 'agents', 'kernel', '.sbx-tmp'))
    expect(() => prepareSandboxTmpDir(tmp, 'kernel')).toThrow(SandboxRenderError)
    expect(statSync(join(tmp, 'elsewhere')).mode & 0o7777).not.toBe(0o700) // the link target untouched
    mkdirSync(join(tmp, 'agents', 'radar'), { recursive: true })
    writeFileSync(join(tmp, 'agents', 'radar', '.sbx-tmp'), 'x')
    expect(() => prepareSandboxTmpDir(tmp, 'radar')).toThrow(SandboxRenderError)
    expect(() => prepareSandboxTmpDir(tmp, 'nobody')).toThrow(SandboxRenderError)
    expect(existsSync(join(tmp, 'agents', 'nobody'))).toBe(false)
    expect(() => prepareSandboxTmpDir(tmp, '../x')).toThrow('not an agent id')
  })

  it('decideAgentSandbox: on carries the own TMPDIR; an unusable one refuses the start (never off)', () => {
    const paths = { optinPath: join(tmp, 'agent-sandbox.json'), statePath: join(tmp, 'agent-sandbox-state.json') }
    writeFileSync(paths.optinPath, JSON.stringify({ version: 1, agents: { kernel: 'kc-v6', radar: 'kc-v5' } }))
    const env = { root: tmp, home: tmp, isMain: false, isRemote: false }
    mkdirSync(join(tmp, 'agents', 'kernel'), { recursive: true })
    expect(decideAgentSandbox('kernel', paths, env)).toMatchObject({ kind: 'on', profile: 'kc-v6', tmpDir: join(tmp, 'agents', 'kernel', '.sbx-tmp') })
    // every profile gets the own TMPDIR, kc-v5 included
    mkdirSync(join(tmp, 'agents', 'radar'), { recursive: true })
    expect(decideAgentSandbox('radar', paths, env)).toMatchObject({ kind: 'on', profile: 'kc-v5', tmpDir: join(tmp, 'agents', 'radar', '.sbx-tmp') })
    rmSync(join(tmp, 'agents', 'radar', '.sbx-tmp'), { recursive: true })
    symlinkSync(tmp, join(tmp, 'agents', 'radar', '.sbx-tmp'))
    expect(decideAgentSandbox('radar', paths, env)).toMatchObject({ kind: 'refused' })
  })

  it('the launch prefix: TMPDIR, then sandbox-exec, each one quoted argument; off stays empty', () => {
    const d: SandboxDecision = { kind: 'on', profile: 'kc-v6', text: renderSandboxProfile('kc-v6', { ...FIXED, self: 'kernel' }), tmpDir: '/Users/klodel/marveen/agents/kernel/.sbx-tmp' }
    expect(sandboxLaunchPrefix(d, q).startsWith(`TMPDIR='/Users/klodel/marveen/agents/kernel/.sbx-tmp/' /usr/bin/sandbox-exec -p '`)).toBe(true)
    expect(sandboxLaunchPrefix({ kind: 'off', downgradedFrom: null, warning: null }, q)).toBe('')
  })
})

// The live profile. The shared temporary folder is the real one of this user (getconf), the Claude Code folder the real
// /private/tmp/claude-<uid>/; the test writes only below fresh, uniquely named folders there and removes them.
describe.skipIf(process.platform !== 'darwin')('kc-v6 live (sandbox-exec)', () => {
  let made: string[] = []
  afterEach(() => {
    for (const p of made) rmSync(p, { recursive: true, force: true })
    made = []
  })
  const setup = () => {
    for (const a of ['kernel', 'juro', 'kernel2']) mkdirSync(join(tmp, 'agents', a, '.claude-config'), { recursive: true })
    writeFileSync(join(tmp, 'agents', 'juro', '.claude-config', 'agent-api-key'), 'k-juro\n')
    const own = prepareSandboxTmpDir(tmp, 'kernel')
    const other = prepareSandboxTmpDir(tmp, 'juro')
    writeFileSync(join(other, 'cookie'), 'other-agent\n')
    const userT = realpathSync(execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim())
    const shared = mkdtempSync(join(userT, 'playwright_chromiumdev_profile-sbxt'))
    made.push(shared)
    writeFileSync(join(shared, 'Cookies'), 'shared\n')
    const plain = mkdtempSync(join(userT, 'sbxt-plain-'))
    made.push(plain)
    writeFileSync(join(plain, 'f'), 'plain\n')
    const claudeBase = `/private/tmp/claude-${process.getuid!()}`
    mkdirSync(claudeBase, { recursive: true, mode: 0o700 })
    const ownProj = join(claudeBase, claudeProjectName(join(tmp, 'agents', 'kernel')))
    const otherProj = join(claudeBase, claudeProjectName(join(tmp, 'agents', 'kernel2')))
    for (const p of [ownProj, otherProj]) {
      mkdirSync(join(p, 'tasks'), { recursive: true })
      writeFileSync(join(p, 'tasks', 'x.output'), 'out\n')
      made.push(p)
    }
    const d = decideAgentSandbox('kernel', { optinPath: join(tmp, 'o.json'), statePath: join(tmp, 's.json') }, { root: tmp, home: tmp, isMain: false, isRemote: false })
    return { own, other, shared, plain, userT, ownProj, otherProj, d }
  }
  const runner = (d: SandboxDecision) => (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, q)}/bin/sh -c ${q(cmd)}`], { encoding: 'utf8' })

  it('the shared folder, another agent\'s TMPDIR and another project folder: no read, no list, no write; the own ones work', () => {
    writeFileSync(join(tmp, 'o.json'), JSON.stringify({ version: 1, agents: { kernel: 'kc-v6' } }))
    const { own, other, shared, plain, userT, ownProj, otherProj, d } = setup()
    expect(d.kind).toBe('on')
    const sh = runner(d)
    // (14): the shared folder cannot be listed; a new file still goes there (macOS mktemp takes it before TMPDIR); an entry
    // known by name and not a browser entry stays readable (known limit, the names are random)
    const ls = sh(`/bin/ls ${q(userT)}`)
    expect(ls.status).not.toBe(0)
    expect(ls.stdout).toBe('')
    const mk = sh('/usr/bin/mktemp')
    expect(mk.status).toBe(0)
    made.push(mk.stdout.trim())
    expect(realpathSync(mk.stdout.trim()).startsWith(`${userT}/`)).toBe(true)
    expect(sh(`/bin/cat ${q(join(plain, 'f'))}`).stdout).toBe('plain\n')
    for (const f of [join(shared, 'Cookies'), join(other, 'cookie'), join(otherProj, 'tasks', 'x.output')]) {
      const r = sh(`/bin/cat ${q(f)}`)
      expect(r.status).not.toBe(0)
      expect(r.stdout).toBe('')
      expect(sh(`printf x >> ${q(f)}`).status).not.toBe(0)
    }
    for (const dir of [shared, other, otherProj]) {
      expect(sh(`/bin/ls ${q(dir)}`).stdout).toBe('')
      expect(sh(`/usr/bin/touch ${q(join(dir, 'new'))}`).status).not.toBe(0)
    }
    expect(sh(`/bin/mv ${q(other)} ${q(join(own, 'took'))}`).status).not.toBe(0)
    // a link from the own folder does not open the refused file (the rule is on the resolved path); a hard link is refused
    expect(sh(`/bin/ln -s ${q(join(shared, 'Cookies'))} ${q(join(own, 's'))} && /bin/cat ${q(join(own, 's'))}`).stdout).toBe('')
    expect(sh(`/bin/ln ${q(join(other, 'cookie'))} ${q(join(own, 'h'))}`).status).not.toBe(0)
    // the earlier rules hold inside the own folder: another agent's key hard-linked or linked there stays unread
    const key = join(tmp, 'agents', 'juro', '.claude-config', 'agent-api-key')
    expect(sh(`/bin/ln ${q(key)} ${q(join(own, 'k'))}`).status).not.toBe(0)
    expect(sh(`/bin/ln -s ${q(key)} ${q(join(own, 'k2'))} && /bin/cat ${q(join(own, 'k2'))}`).stdout).toBe('')
    // a missing TMPDIR of another agent cannot be created for it
    mkdirSync(join(tmp, 'agents', 'radar'))
    expect(sh(`/bin/mkdir ${q(join(tmp, 'agents', 'radar', '.sbx-tmp'))}`).status).not.toBe(0)
    // the own folders: TMPDIR is set and inherited, temp files land there, the own project folder is readable
    expect(sh('printf %s "$TMPDIR"').stdout).toBe(`${own}/`)
    expect(sh(`/usr/bin/python3 -I -c 'import tempfile; print(tempfile.mkstemp()[1])'`).stdout.startsWith(`${own}/`)).toBe(true)
    expect(sh(`printf ok > ${q(join(own, 'f'))} && /bin/cat ${q(join(own, 'f'))}`).stdout).toBe('ok')
    expect(sh(`/bin/cat ${q(join(ownProj, 'tasks', 'x.output'))}`).stdout).toBe('out\n')
    // the same names in another letter case (the volume here is case-insensitive): still refused
    const up = (p: string, base: string) => join(base, p.slice(base.length + 1).toUpperCase())
    expect(sh(`/bin/cat ${q(join(up(shared, userT), 'COOKIES'))}`).stdout).toBe('')
    expect(sh(`/bin/cat ${q(join(tmp, 'agents', 'JURO', '.SBX-TMP', 'COOKIE'))}`).stdout).toBe('')
    expect(sh(`/bin/cat ${q(join(tmp, 'agents', 'juro', '.Sbx-Tmp', 'cookie'))}`).stdout).toBe('')
    expect(sh(`/bin/cat ${q(join(otherProj.toUpperCase(), 'TASKS', 'X.OUTPUT'))}`).stdout).toBe('')
    // a Chrome singleton entry of the shared folder (Viktor 69495): refused whole
    const singleton = mkdtempSync(join(userT, 'com.google.chrome.for.testing.sbxt'))
    made.push(singleton)
    writeFileSync(join(singleton, 'SingletonCookie'), 's\n')
    expect(sh(`/bin/cat ${q(join(singleton, 'SingletonCookie'))}`).stdout).toBe('')
    // nothing outside was changed
    expect(readFileSync(join(shared, 'Cookies'), 'utf8')).toBe('shared\n')
    expect(readFileSync(join(other, 'cookie'), 'utf8')).toBe('other-agent\n')
  })

  it('kc-v5 with the own TMPDIR: the shared folder stays open there (kc-v6 is the profile that closes its browser entries)', () => {
    writeFileSync(join(tmp, 'o.json'), JSON.stringify({ version: 1, agents: { kernel: 'kc-v5' } }))
    const { own, shared, d } = setup()
    const sh = runner(d)
    expect(sh('printf %s "$TMPDIR"').stdout).toBe(`${own}/`)
    expect(sh(`/bin/cat ${q(join(shared, 'Cookies'))}`).stdout).toBe('shared\n')
  })
})
