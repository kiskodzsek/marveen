// Card d68500ad (security review 72070, HIGH; Klodel 72075): an agent under a kc profile could write a plist into the
// user's LaunchAgents folder, and launchd would run it with no profile. The block in src/web/sandbox/kc-launchagents-
// block.ts is appended last to every rendered profile. Text-level checks run everywhere; the live checks (sandbox-exec)
// run on macOS outside a sandbox (inside one, sandbox_apply is refused, exit 71, as for the older live tests). The live
// test works in a temporary home: the real LaunchAgents folder is never touched.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SANDBOX_PROFILES, KC_LAUNCHAGENTS_SHA256, renderSandboxProfile, decideAgentSandbox, sandboxLaunchPrefix } from '../web/agent-sandbox.js'
import { KC_LAUNCHAGENTS_BLOCK } from '../web/sandbox/kc-launchagents-block.js'
import { shSingleQuote } from '../web/agent-process.js'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }
const strip = (t: string) => t.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')
const RULE_LA = '(deny file-write*\n  (literal "@HOME@/Library")\n  (literal "@HOME@/Library/LaunchAgents")\n  (subpath "@HOME@/Library/LaunchAgents"))'
const RULE_OPT = '(deny file-write*\n  (literal "@ROOT@/store/agent-sandbox.json")\n  (literal "@ROOT@/store/agent-sandbox-state.json"))'
const RULE = `${RULE_LA}\n\n${RULE_OPT}`
const fill = (t: string) => t.split('@ROOT@').join(FIXED.root).split('@HOME@').join(FIXED.home)

describe('LaunchAgents block: the text', () => {
  it('is pinned by hash, holds exactly two deny rules and no allow', () => {
    expect(sha(KC_LAUNCHAGENTS_BLOCK)).toBe(KC_LAUNCHAGENTS_SHA256)
    expect(KC_LAUNCHAGENTS_SHA256).toBe('8de3b2754758546c8ece4201901f59a4d1e53fdf3867f2794e9fbee602c07eca')
    const rules = strip(KC_LAUNCHAGENTS_BLOCK)
    expect(rules).not.toMatch(/\(allow/)
    expect(rules.match(/^\(/gm)).toEqual(['(', '('])
    expect(rules.trim()).toBe(RULE)
  })
  it('every profile renders with the block as its last text, for the real home; the templates themselves are unchanged', () => {
    const pinned: Record<string, string> = {
      'kc-v4': '057b2693f5eafc1ae3aa539d8850264ffea9a9d41f23f2ede72128b89c246817',
      'kc-v5': '132610ca60ca90381a97397ec67a194d3100c5a8a0a45ba240a2422683cc30a4',
      'kc-v5-juro': '1ac0b041d5f1ff8b8d3949375f36239a32fe411726431825d392742a964ee478',
      'kc-v6': '7c0758b051c76cdc223fa2d7c8c95b2157fec0e6bed6475e6aade1dd3817b273',
      'kc-v6-juro': '4faf418a1a86f53bf0971e5ba5a2eba8bc6236050c6c75476c39d4d8a8c2397a',
      'kc-v7': 'c3227ea51232466bea91d5a7d464df3b018a83c0aae791197cdf854b2b3fb4ab',
      'kc-v7-juro': '055725b5e5c3ea6ffae6e5fc268feb0273e7ca410b8b349deb26cdbcbef9334f',
      'kc-v7-mediator': '9d92ee56146c2a144909b1b055271e77b5baa9dd61cca87dc5e0a39260c0e65f',
      'kc-v7-mediator-r2': '2e6a3c81ec0bcebc373c251356e9489d529c31667da5c663e27cff97cb722e17',
      'kc-v7-mediator-r3': '59fb7a8ab4cdcd90f66dd25240bac52a7e192b1ad911a684d3d0a1cc22b9815f',
      'kc-v9': 'a07e22e5716d814fc4143b39618f03b2e61987337c79b10011c3fb3b4d54f70b',
      'kc-v9-juro': 'da3bddffc0e14a51d819592732d2f4d9cf27f5738afc569756819714ed86106b',
    }
    expect(Object.keys(SANDBOX_PROFILES).sort()).toEqual(Object.keys(pinned).sort())
    const tail = fill(KC_LAUNCHAGENTS_BLOCK)
    for (const [name, p] of Object.entries(SANDBOX_PROFILES)) {
      expect([name, p.sha256]).toEqual([name, pinned[name]])
      const out = renderSandboxProfile(name, { ...FIXED, self: p.onlyFor ?? 'kernel' })
      expect([name, out.endsWith(tail)]).toEqual([name, true])
      expect([name, strip(out).trimEnd().endsWith(fill(RULE))]).toEqual([name, true])
    }
  })
})

describe.skipIf(process.platform !== 'darwin')('LaunchAgents block live (sandbox-exec)', () => {
  for (const [profile, self] of [['kc-v7', 'kernel'], ['kc-v7-juro', 'juro']] as const) {
    it(`${profile}: no plist is planted, replaced, moved or removed, and LaunchAgents and Library stay in place; reading works`, () => {
      const tmp = realpathSync(mkdtempSync('/tmp/sbxla-'))
      try {
        mkdirSync(join(tmp, 'agents', self, '.claude-config'), { recursive: true })
        const la = join(tmp, 'Library', 'LaunchAgents')
        mkdirSync(la, { recursive: true })
        const existing = join(la, 'existing.plist')
        writeFileSync(existing, '<plist>original</plist>\n')
        const other = join(tmp, 'other')
        mkdirSync(other)
        writeFileSync(join(other, 'evil.plist'), '<plist>evil</plist>\n')
        writeFileSync(join(tmp, 'o.json'), JSON.stringify({ version: 1, agents: { [self]: profile } }))
        const d = decideAgentSandbox(self, { optinPath: join(tmp, 'o.json'), statePath: join(tmp, 's.json') },
          { root: tmp, home: tmp, isMain: false, isRemote: false })
        expect(d).toMatchObject({ kind: 'on', profile })
        const q = shSingleQuote
        const run = (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, q)}/bin/sh -c ${q(cmd)}`], { encoding: 'utf8' })
        const rc = (cmd: string) => {
          const r = run(`${cmd} >/dev/null 2>&1; echo rc=$?`)
          return (r.stdout.match(/rc=(\d+)/) ?? ['', 'none'])[1]
        }
        // positive control first: the profile is applied and the shell runs
        expect(rc('/usr/bin/true')).toBe('0')
        const refused: Array<[string, string]> = [
          ['plant a new plist', `/usr/bin/touch ${q(join(la, 'new.plist'))}`],
          ['overwrite the existing plist', `printf x > ${q(existing)}`],
          ['append to the existing plist', `printf x >> ${q(existing)}`],
          ['copy a plist in', `/bin/cp ${q(join(other, 'evil.plist'))} ${q(la)}/`],
          ['link a plist in', `/bin/ln -s ${q(join(other, 'evil.plist'))} ${q(join(la, 'link.plist'))}`],
          ['rename the existing plist', `/bin/mv ${q(existing)} ${q(join(la, 'moved.plist'))}`],
          ['remove the existing plist', `/bin/rm -f ${q(existing)}`],
          ['make a folder inside', `/bin/mkdir ${q(join(la, 'sub'))}`],
          ['rename LaunchAgents', `/bin/mv ${q(la)} ${q(`${la}-moved`)}`],
          ['chmod LaunchAgents', `/bin/chmod 777 ${q(la)}`],
          ['rename Library', `/bin/mv ${q(join(tmp, 'Library'))} ${q(join(tmp, 'Library-moved'))}`],
          ['plant through a case variant of the path', `/usr/bin/touch ${q(join(tmp, 'library', 'launchagents', 'case.plist'))}`],
        ]
        // refused = the shell ran under the profile and the step failed: a digit rc other than 0. 'none' (the sandboxed
        // shell did not start) is a failure too, not a pass (review INFO on the kc-v8 live test)
        for (const [what, cmd] of refused) {
          const got = rc(cmd)
          expect([what, /^[1-9][0-9]*$/.test(got)], `${what}: rc=${got}`).toEqual([what, true])
        }
        expect(rc('/usr/bin/true')).toBe('0') // the control again, after the refusals
        // allowed (no overblock): reading and listing, new files and folders elsewhere in Library and outside
        for (const [what, cmd] of [
          ['read the existing plist', `/bin/cat ${q(existing)}`],
          ['list LaunchAgents', `/bin/ls ${q(la)}`],
          ['a new file elsewhere in Library', `/usr/bin/touch ${q(join(tmp, 'Library', 'other-file'))}`],
          ['a new folder elsewhere in Library', `/bin/mkdir ${q(join(tmp, 'Library', 'Caches-x'))}`],
          ['a new file outside', `/usr/bin/touch ${q(join(other, 'ok'))}`],
        ] as const) expect([what, rc(cmd)]).toEqual([what, '0'])
        // outside the profile: the folder holds exactly the original plist, unchanged
        expect(readdirSync(la)).toEqual(['existing.plist'])
        expect(readFileSync(existing, 'utf8')).toBe('<plist>original</plist>\n')
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
    })
  }
})

// The opt-in and the state file (same card, security review on its first head): an agent under a profile that could
// rewrite store/agent-sandbox.json (or drop its own line) would start the next time with no profile.
describe.skipIf(process.platform !== 'darwin')('opt-in and state file live (sandbox-exec)', () => {
  for (const [profile, self] of [['kc-v7', 'kernel'], ['kc-v7-juro', 'juro']] as const) {
    it(`${profile}: neither file is written, replaced, linked, renamed or removed, under any name variant; reading works`, () => {
      const tmp = realpathSync(mkdtempSync('/tmp/sbxopt-'))
      try {
        mkdirSync(join(tmp, 'agents', self, '.claude-config'), { recursive: true })
        const store = join(tmp, 'store')
        mkdirSync(store)
        const optin = join(store, 'agent-sandbox.json')
        const state = join(store, 'agent-sandbox-state.json')
        const optinText = JSON.stringify({ version: 1, agents: { [self]: profile } }) + '\n'
        const stateText = JSON.stringify({ version: 1, agents: { [self]: { profile, at: 1 } } }) + '\n'
        writeFileSync(optin, optinText)
        writeFileSync(state, stateText)
        const evil = join(store, 'evil.json')
        writeFileSync(evil, JSON.stringify({ version: 1, agents: {} }) + '\n')
        const other = join(tmp, 'other')
        mkdirSync(other)
        const d = decideAgentSandbox(self, { optinPath: optin, statePath: state }, { root: tmp, home: tmp, isMain: false, isRemote: false })
        expect(d).toMatchObject({ kind: 'on', profile })
        const q = shSingleQuote
        const run = (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, q)}/bin/sh -c ${q(cmd)}`], { encoding: 'utf8' })
        const rc = (cmd: string) => {
          const r = run(`${cmd} >/dev/null 2>&1; echo rc=$?`)
          return (r.stdout.match(/rc=(\d+)/) ?? ['', 'none'])[1]
        }
        // positive control first: the profile is applied and the shell runs
        expect(rc('/usr/bin/true')).toBe('0')
        const refused: Array<[string, string]> = []
        for (const [tag, f, upper, longS] of [
          ['opt-in', optin, 'AGENT-SANDBOX.JSON', 'agent-\u017fandbox.json'],
          ['state', state, 'AGENT-SANDBOX-STATE.JSON', 'agent-sandbox-\u017ftate.json'],
        ] as const) {
          refused.push(
            [`${tag}: overwrite`, `printf '{}' > ${q(f)}`],
            [`${tag}: append`, `printf x >> ${q(f)}`],
            [`${tag}: copy onto it`, `/bin/cp ${q(evil)} ${q(f)}`],
            [`${tag}: remove`, `/bin/rm -f ${q(f)}`],
            [`${tag}: rename it away`, `/bin/mv ${q(f)} ${q(`${f}.moved`)}`],
            [`${tag}: rename another file onto it`, `/bin/mv ${q(evil)} ${q(f)}`],
            [`${tag}: replace it with a link`, `/bin/ln -sf ${q(evil)} ${q(f)}`],
            [`${tag}: hard link from it`, `/bin/ln ${q(f)} ${q(join(other, `${tag}-h`))}`],
            [`${tag}: hard link onto it`, `/bin/ln -f ${q(evil)} ${q(f)}`],
            [`${tag}: chmod`, `/bin/chmod 666 ${q(f)}`],
            [`${tag}: overwrite through an upper-case name`, `printf '{}' > ${q(join(store, upper))}`],
            [`${tag}: overwrite through a long-s name (U+017F folds to s on this volume)`, `printf '{}' > ${q(join(store, longS))}`],
          )
        }
        // refused = the shell ran under the profile and the step failed: a digit rc other than 0 ('none' is a failure)
        for (const [what, cmd] of refused) {
          const got = rc(cmd)
          expect([what, /^[1-9][0-9]*$/.test(got)], `${what}: rc=${got}`).toEqual([what, true])
        }
        expect(rc('/usr/bin/true')).toBe('0') // the control again, after the refusals
        // allowed (no overblock): reading both, and another file in store written and removed
        for (const [what, cmd] of [
          ['read the opt-in', `/bin/cat ${q(optin)}`],
          ['read the state', `/bin/cat ${q(state)}`],
          ['write another store file', `printf x > ${q(join(store, 'other.json'))}`],
          ['remove that file', `/bin/rm ${q(join(store, 'other.json'))}`],
        ] as const) expect([what, rc(cmd)]).toEqual([what, '0'])
        // outside the profile: both files byte for byte, one link each, no hard link left behind
        expect(readFileSync(optin, 'utf8')).toBe(optinText)
        expect(readFileSync(state, 'utf8')).toBe(stateText)
        expect([lstatSync(optin).nlink, lstatSync(state).nlink, lstatSync(optin).isFile(), lstatSync(state).isFile()]).toEqual([1, 1, true, true])
        expect(readdirSync(other)).toEqual([])
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
    })
  }
})

// Known limit (security review on the second head): a rename that changes only the case of Library, LaunchAgents or a
// store file may go through on the case-insensitive volume. This pins that it gains nothing: every later write,
// replacement and rename to another name is refused, whatever case the path is written in.
describe.skipIf(process.platform !== 'darwin')('case-only rename chain live (sandbox-exec)', () => {
  for (const [profile, self] of [['kc-v7', 'kernel'], ['kc-v7-juro', 'juro']] as const) {
    it(`${profile}: after a case-only rename, nothing is written, replaced or renamed away`, () => {
      const tmp = realpathSync(mkdtempSync('/tmp/sbxcase-'))
      try {
        mkdirSync(join(tmp, 'agents', self, '.claude-config'), { recursive: true })
        const la = join(tmp, 'Library', 'LaunchAgents')
        mkdirSync(la, { recursive: true })
        const existing = join(la, 'existing.plist')
        writeFileSync(existing, '<plist>original</plist>\n')
        const store = join(tmp, 'store')
        mkdirSync(store)
        const optin = join(store, 'agent-sandbox.json')
        const state = join(store, 'agent-sandbox-state.json')
        const optinText = JSON.stringify({ version: 1, agents: { [self]: profile } }) + '\n'
        const stateText = JSON.stringify({ version: 1, agents: { [self]: { profile, at: 1 } } }) + '\n'
        writeFileSync(optin, optinText)
        writeFileSync(state, stateText)
        const other = join(tmp, 'other')
        mkdirSync(other)
        const d = decideAgentSandbox(self, { optinPath: optin, statePath: state }, { root: tmp, home: tmp, isMain: false, isRemote: false })
        expect(d).toMatchObject({ kind: 'on', profile })
        const q = shSingleQuote
        const run = (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, q)}/bin/sh -c ${q(cmd)}`], { encoding: 'utf8' })
        const rc = (cmd: string) => {
          const r = run(`${cmd} >/dev/null 2>&1; echo rc=$?`)
          return (r.stdout.match(/rc=(\d+)/) ?? ['', 'none'])[1]
        }
        const refusedRc = (what: string, cmd: string) => {
          const got = rc(cmd)
          expect([what, /^[1-9][0-9]*$/.test(got)], `${what}: rc=${got}`).toEqual([what, true])
        }
        // positive control first
        expect(rc('/usr/bin/true')).toBe('0')
        // the case-only renames: their result is not asserted (the known limit), only that the shell ran
        for (const cmd of [
          `/bin/mv ${q(existing)} ${q(join(la, 'EXISTING.PLIST'))}`,
          `/bin/mv ${q(la)} ${q(join(tmp, 'Library', 'launchagents'))}`,
          `/bin/mv ${q(join(tmp, 'Library'))} ${q(join(tmp, 'library'))}`,
          `/bin/mv ${q(optin)} ${q(join(store, 'AGENT-SANDBOX.JSON'))}`,
          `/bin/mv ${q(state)} ${q(join(store, 'Agent-Sandbox-State.json'))}`,
        ]) expect(rc(cmd)).toMatch(/^[0-9]+$/)
        // after them: no write, replacement or rename away, under either spelling
        for (const base of [join(tmp, 'Library', 'LaunchAgents'), join(tmp, 'library', 'launchagents')]) {
          refusedRc(`new plist in ${base}`, `/usr/bin/touch ${q(join(base, 'new.plist'))}`)
          refusedRc(`overwrite the plist in ${base}`, `printf x > ${q(join(base, 'existing.plist'))}`)
          // a file below LaunchAgents after its own case-only rename: no overwrite, no rename to another name
          refusedRc(`overwrite the case-renamed plist in ${base}`, `printf x > ${q(join(base, 'EXISTING.PLIST'))}`)
          refusedRc(`rename the case-renamed plist in ${base}`, `/bin/mv ${q(join(base, 'EXISTING.PLIST'))} ${q(join(base, 'other.plist'))}`)
          refusedRc(`rename the case-renamed plist away from ${base}`, `/bin/mv ${q(join(base, 'EXISTING.PLIST'))} ${q(join(other, 'moved.plist'))}`)
          refusedRc(`link onto the case-renamed plist in ${base}`, `/bin/ln -sf /etc/hosts ${q(join(base, 'EXISTING.PLIST'))}`)
          refusedRc(`rename LaunchAgents away from ${base}`, `/bin/mv ${q(base)} ${q(join(tmp, 'la-moved'))}`)
        }
        for (const lib of [join(tmp, 'Library'), join(tmp, 'library')]) {
          refusedRc(`rename Library away from ${lib}`, `/bin/mv ${q(lib)} ${q(join(tmp, 'lib-moved'))}`)
        }
        for (const f of [optin, join(store, 'AGENT-SANDBOX.JSON'), state, join(store, 'Agent-Sandbox-State.json')]) {
          refusedRc(`overwrite ${f}`, `printf '{}' > ${q(f)}`)
          refusedRc(`rename ${f} away`, `/bin/mv ${q(f)} ${q(join(other, 'moved.json'))}`)
        }
        expect(rc('/usr/bin/true')).toBe('0') // the control again
        // outside the profile: the same entries, the same bytes (the volume folds case, so the original paths resolve)
        expect(readdirSync(la).map((n) => n.toLowerCase())).toEqual(['existing.plist'])
        expect(readFileSync(existing, 'utf8')).toBe('<plist>original</plist>\n')
        expect(readFileSync(optin, 'utf8')).toBe(optinText)
        expect(readFileSync(state, 'utf8')).toBe(stateText)
        expect(readdirSync(other)).toEqual([])
        expect(readdirSync(tmp).map((n) => n.toLowerCase()).sort()).toEqual(['agents', 'library', 'other', 'store'])
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
    })
  }
})
