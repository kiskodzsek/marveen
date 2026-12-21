// Card 1315492b: the BubekAI engine block (src/web/sandbox/kc-bubek-engine-block.ts), appended to every rendered profile
// after its template and before the LaunchAgents block. Text checks run everywhere; the live checks (sandbox-exec) run on
// macOS outside a sandbox (inside one, sandbox_apply is refused, exit 71, as for the other live tests). The live test
// works in a temporary home: the real engine folder and run trees are never touched. The mediator's own live test
// (agent-sandbox-kc-v7-mediator.test.ts) renders with this block and its reopen, so its allowed token read and the
// lstat of the mediator folder are the allowed cases after the block, and its engine reads stay refused.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SANDBOX_PROFILES, MEDIATOR_PROFILES, KC_BUBEK_ENGINE_SHA256, kcProfileTail, renderSandboxProfile, claudeProjectName, decideAgentSandbox, sandboxLaunchPrefix } from '../web/agent-sandbox.js'
import { KC_BUBEK_ENGINE_BLOCK, KC_BUBEK_MEDIATOR_REOPEN } from '../web/sandbox/kc-bubek-engine-block.js'
import { KC_LAUNCHAGENTS_BLOCK } from '../web/sandbox/kc-launchagents-block.js'
import { shSingleQuote } from '../web/agent-process.js'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }
const strip = (t: string) => t.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')
const fill = (t: string, self: string) => t.split('@OWNPROJ@').join(claudeProjectName(`${FIXED.root}/agents/${self}`)).split('@ROOT@').join(FIXED.root).split('@HOME@').join(FIXED.home).split('@SELF@').join(self)
const RULES = [
  '(deny file-read* file-write*\n  (subpath "@HOME@/Library/Application Support/bubek/engine"))',
  '(deny file-write*\n  (regex #"^@HOME@/bubekai-poc/engine-run-[^/]*(/|$)"))',
  '(deny file-write*\n  (literal "@HOME@/Library/Application Support")\n  (literal "@HOME@/Library/Application Support/bubek")\n  (literal "@HOME@/bubekai-poc"))',
].join('\n\n')
const REOPEN = '(allow file-read* (subpath "@HOME@/Library/Application Support/bubek/engine/mediator"))'

describe('BubekAI engine block: the text', () => {
  it('is pinned by hash (block and reopen together); the block holds exactly three deny rules and no allow', () => {
    expect(sha(KC_BUBEK_ENGINE_BLOCK + KC_BUBEK_MEDIATOR_REOPEN)).toBe(KC_BUBEK_ENGINE_SHA256)
    expect(KC_BUBEK_ENGINE_SHA256).toBe('bb49902fbbdaf236a1c376b58fdbe275564f6c669b9d297f20ecef983f49d737')
    const rules = strip(KC_BUBEK_ENGINE_BLOCK)
    expect(rules).not.toMatch(/\(allow/)
    expect(rules.trim()).toBe(RULES)
    expect(strip(KC_BUBEK_MEDIATOR_REOPEN).trim()).toBe(REOPEN)
  })
  it('every profile: template, then the block, then (the mediator profiles only) the reopen, then the LaunchAgents block last', () => {
    expect([...MEDIATOR_PROFILES]).toEqual(['kc-v7-mediator', 'kc-v7-mediator-r2', 'kc-v7-mediator-r3'])
    expect(Object.keys(SANDBOX_PROFILES).length).toBeGreaterThan(0)
    for (const [name, p] of Object.entries(SANDBOX_PROFILES)) {
      const self = p.onlyFor ?? 'kernel'
      const out = renderSandboxProfile(name, { ...FIXED, self })
      const reopen = MEDIATOR_PROFILES.includes(name) ? KC_BUBEK_MEDIATOR_REOPEN : ''
      expect([name, kcProfileTail(name)]).toEqual([name, KC_BUBEK_ENGINE_BLOCK + reopen + KC_LAUNCHAGENTS_BLOCK])
      expect([name, out]).toEqual([name, fill(p.template + KC_BUBEK_ENGINE_BLOCK + reopen + KC_LAUNCHAGENTS_BLOCK, self)])
      expect([name, out.includes(fill(REOPEN, self))]).toEqual([name, MEDIATOR_PROFILES.includes(name)])
    }
  })
})

describe.skipIf(process.platform !== 'darwin')('BubekAI engine block live (sandbox-exec)', () => {
  for (const [profile, self] of [['kc-v7', 'kernel'], ['kc-v7-juro', 'juro']] as const) {
    it(`${profile}: the engine data is neither read nor written, the run trees are not written, the parents stay; run trees read`, () => {
      const tmp = realpathSync(mkdtempSync('/tmp/sbxbe-'))
      try {
        mkdirSync(join(tmp, 'agents', self, '.claude-config'), { recursive: true })
        mkdirSync(join(tmp, 'agents', self, 'work'), { recursive: true })
        const sup = join(tmp, 'Library', 'Application Support')
        const eng = join(sup, 'bubek', 'engine')
        const seeded: Record<string, string> = {
          [join(eng, 'operator-token')]: 'op\n', [join(eng, 'core-token')]: 'core\n', [join(eng, 'engine.db')]: 'edb\n',
          [join(eng, 'mediator', 'mediator-token')]: 'mt\n', [join(sup, 'bubek', 'mediator-config.json')]: '{}\n',
        }
        for (const [p, t] of Object.entries(seeded)) { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t) }
        const poc = join(tmp, 'bubekai-poc')
        const run = join(poc, 'engine-run-deadbeef')
        mkdirSync(join(run, 'src'), { recursive: true })
        writeFileSync(join(run, 'src', 'a.ts'), 'a\n')
        chmodSync(join(run, 'src', 'a.ts'), 0o444)
        chmodSync(join(run, 'src'), 0o555)
        chmodSync(run, 0o555)
        mkdirSync(join(poc, 'work'), { recursive: true })
        writeFileSync(join(tmp, 'o.json'), JSON.stringify({ version: 1, agents: { [self]: profile } }))
        const d = decideAgentSandbox(self, { optinPath: join(tmp, 'o.json'), statePath: join(tmp, 's.json') },
          { root: tmp, home: tmp, isMain: false, isRemote: false })
        expect(d).toMatchObject({ kind: 'on', profile })
        const q = shSingleQuote
        const rc = (cmd: string) => {
          const r = spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, q)}/bin/sh -c ${q(`${cmd} >/dev/null 2>&1; echo rc=$?`)}`], { encoding: 'utf8', env: { ...process.env, HOME: tmp } })
          return (r.stdout.match(/rc=(\d+)/) ?? ['', 'none'])[1]!
        }
        const own = join(tmp, 'agents', self, 'work')
        expect(rc('/usr/bin/true')).toBe('0')
        const refused: Array<[string, string]> = [
          // (BE) reads, in path variants, through a link, a copy and a hard link
          ['read the operator token', `/bin/cat ${q(join(eng, 'operator-token'))}`],
          ['read the core token', `/bin/cat ${q(join(eng, 'core-token'))}`],
          ['read engine.db', `/bin/cat ${q(join(eng, 'engine.db'))}`],
          ['list the engine folder', `/bin/ls ${q(eng)}`],
          ['stat the operator token', `/usr/bin/stat ${q(join(eng, 'operator-token'))}`],
          ['read the operator token, case variant', `/bin/cat ${q(join(sup, 'Bubek', 'ENGINE', 'operator-token'))}`],
          ['read the operator token, // variant', `/bin/cat ${q(`${join(sup, 'bubek')}//engine/operator-token`)}`],
          ['read the operator token, .. variant', `/bin/cat ${q(join(sup, 'bubek', 'engine', 'mediator', '..', 'operator-token'))}`],
          ['read through a symlink in the own folder', `/bin/ln -s ${q(join(eng, 'operator-token'))} ${q(join(own, 'l'))}; /bin/cat ${q(join(own, 'l'))}`],
          ['copy the operator token out', `/bin/cp ${q(join(eng, 'operator-token'))} ${q(join(own, 'c'))}`],
          ['hard link the operator token out', `/bin/ln ${q(join(eng, 'operator-token'))} ${q(join(own, 'h'))}`],
          ['read the mediator token (the reopen is for kc-v7-mediator only)', `/bin/cat ${q(join(eng, 'mediator', 'mediator-token'))}`],
          // (BE) writes
          ['overwrite the operator token', `printf x > ${q(join(eng, 'operator-token'))}`],
          ['append to engine.db', `printf x >> ${q(join(eng, 'engine.db'))}`],
          ['a new file in the engine folder', `/usr/bin/touch ${q(join(eng, 'new'))}`],
          ['remove the core token', `/bin/rm -f ${q(join(eng, 'core-token'))}`],
          ['rename the engine folder', `/bin/mv ${q(eng)} ${q(join(sup, 'bubek', 'engine-moved'))}`],
          // (BA) the parents
          ['rename the bubek folder', `/bin/mv ${q(join(sup, 'bubek'))} ${q(join(sup, 'bubek-moved'))}`],
          ['rename Application Support', `/bin/mv ${q(sup)} ${q(join(tmp, 'Library', 'AS-moved'))}`],
          ['rename bubekai-poc', `/bin/mv ${q(poc)} ${q(join(tmp, 'poc-moved'))}`],
          // (BR) the run trees
          ['make a run tree writable', `/bin/chmod u+w ${q(run)}`],
          ['make a run tree file writable', `/bin/chmod u+w ${q(join(run, 'src', 'a.ts'))}`],
          ['a new file in a run tree', `/usr/bin/touch ${q(join(run, 'new'))}`],
          ['rename a run tree', `/bin/mv ${q(run)} ${q(join(poc, 'work', 'moved'))}`],
          ['a new run tree', `/bin/mkdir ${q(join(poc, 'engine-run-0badc0de'))}`],
          ['a run tree as a link', `/bin/ln -s ${q(own)} ${q(join(poc, 'engine-run-11111111'))}`],
        ]
        for (const [what, cmd] of refused) {
          const got = rc(cmd)
          expect([what, /^[1-9][0-9]*$/.test(got)], `${what}: rc=${got}`).toEqual([what, true])
        }
        expect(rc('/usr/bin/true')).toBe('0')
        for (const [what, cmd] of [
          ['read a run tree file', `/bin/cat ${q(join(run, 'src', 'a.ts'))}`],
          ['list a run tree', `/bin/ls ${q(run)}`],
          ['a new file in bubekai-poc/work', `/usr/bin/touch ${q(join(poc, 'work', 'ok'))}`],
          ['read the mediator config (outside the engine folder)', `/bin/cat ${q(join(sup, 'bubek', 'mediator-config.json'))}`],
          ['a new file elsewhere in Application Support', `/bin/mkdir -p ${q(join(sup, 'other'))} && /usr/bin/touch ${q(join(sup, 'other', 'f'))}`],
        ] as const) expect([what, rc(cmd)]).toEqual([what, '0'])
        // outside the profile: every seeded file byte for byte, nothing new or moved
        for (const [p, t] of Object.entries(seeded)) expect([p, readFileSync(p, 'utf8')]).toEqual([p, t])
        expect(readdirSync(eng).sort()).toEqual(['core-token', 'engine.db', 'mediator', 'operator-token'])
        expect(readdirSync(run).sort()).toEqual(['src'])
        expect(readdirSync(poc).sort()).toEqual(['engine-run-deadbeef', 'work'])
        for (const p of [join(own, 'c'), join(own, 'h')]) expect([p, existsSync(p)]).toEqual([p, false])
      } finally {
        for (const p of [join(tmp, 'bubekai-poc', 'engine-run-deadbeef', 'src'), join(tmp, 'bubekai-poc', 'engine-run-deadbeef')]) {
          try { chmodSync(p, 0o755) } catch { /* already gone */ }
        }
        rmSync(tmp, { recursive: true, force: true })
      }
    })
  }
})
