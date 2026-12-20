// Card cd62fff1: kc-v9 / kc-v9-juro, the write allowlist. Text checks run everywhere; the live check runs on macOS
// outside a sandbox (inside one, sandbox_apply is refused). The fixture is one temporary folder as both the install root
// and the home folder, with a real git repository at its root, an own worktree and another agent's worktree.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SANDBOX_PROFILES, renderSandboxProfile, decideAgentSandbox, sandboxLaunchPrefix } from '../web/agent-sandbox.js'
import { KC_V7_TEMPLATE } from '../web/sandbox/kc-v7-template.js'
import { KC_V7_JURO_TEMPLATE } from '../web/sandbox/kc-v7-juro-template.js'
import { KC_V9_BLOCK, KC_V9_TEMPLATE } from '../web/sandbox/kc-v9-template.js'
import { KC_V9_JURO_TEMPLATE } from '../web/sandbox/kc-v9-juro-template.js'
import { KC_LAUNCHAGENTS_BLOCK } from '../web/sandbox/kc-launchagents-block.js'
import { shSingleQuote } from '../web/agent-process.js'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }

describe('kc-v9: the text', () => {
  it('is kc-v7 (kc-v7-juro) byte for byte plus the v9 block, pinned; kc-v9-juro for juro only', () => {
    expect(KC_V9_TEMPLATE).toBe(KC_V7_TEMPLATE + KC_V9_BLOCK)
    expect(KC_V9_JURO_TEMPLATE).toBe(KC_V7_JURO_TEMPLATE + KC_V9_BLOCK)
    expect(SANDBOX_PROFILES['kc-v9']).toEqual({ template: KC_V9_TEMPLATE, sha256: sha(KC_V9_TEMPLATE) })
    expect(SANDBOX_PROFILES['kc-v9-juro']).toEqual({ template: KC_V9_JURO_TEMPLATE, sha256: sha(KC_V9_JURO_TEMPLATE), onlyFor: 'juro' })
  })
  it('the v9 block has no allow rule (deny only: nothing earlier is reopened)', () => {
    const rules = KC_V9_BLOCK.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')
    expect(rules).not.toMatch(/\(allow/)
  })
  it('renders with the v9 block before the LaunchAgents/opt-in block, which stays last (F4)', () => {
    for (const [p, self] of [['kc-v9', 'kernel'], ['kc-v9-juro', 'juro']] as const) {
      const out = renderSandboxProfile(p, { ...FIXED, self })
      const la = KC_LAUNCHAGENTS_BLOCK.split('@ROOT@').join(FIXED.root).split('@HOME@').join(FIXED.home)
      expect(out.endsWith(la)).toBe(true)
      expect(out.indexOf(';; ---- v9')).toBeGreaterThan(0)
      expect(out.indexOf(';; ---- v9')).toBeLessThan(out.length - la.length)
      expect(out).toContain('(subpath "/Users/klodel/marveen/.git/refs/heads/' + self + '")')
      expect(out).toContain('#"^/Users/klodel/marveen/\\.git/worktrees/' + self + '-[^/]+(/|$)"')
    }
  })
})

const q = shSingleQuote
const git = (cwd: string, ...a: string[]) => spawnSync('/usr/bin/git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' })

describe.skipIf(process.platform !== 'darwin')('kc-v9 live (sandbox-exec)', () => {
  for (const [profile, self] of [['kc-v9', 'kernel'], ['kc-v9-juro', 'juro']] as const) {
    it(`${profile}: writes only to its own places; the repository's main branch, shared refs and other worktrees stay`, () => {
      const R = realpathSync(mkdtempSync('/tmp/sbxv9-'))
      try {
        const mk = (p: string, t?: string) => { mkdirSync(join(p, '..'), { recursive: true }); if (t !== undefined) writeFileSync(p, t) }
        // the repository at the root, with main, an own worktree and another agent's worktree
        expect(git(R, 'init', '-q').status).toBe(0)
        mk(join(R, 'package.json'), '{}\n')
        mk(join(R, 'scripts', 'hooks', 'gate.py'), 'gate\n')
        mk(join(R, 'src', 'a.ts'), 'a\n')
        expect(git(R, 'add', '-A').status).toBe(0)
        expect(git(R, 'commit', '-q', '-m', 'base').status).toBe(0)
        expect(git(R, 'pack-refs', '--all').status).toBe(0)
        expect(git(R, 'update-ref', 'refs/remotes/origin/main', 'HEAD').status).toBe(0)
        const ownWt = join(R, 'agents', self, 'repos', `${self}-wt`)
        const otherWt = join(R, 'agents', 'other', 'repos', 'other-wt')
        expect(git(R, 'worktree', 'add', '-q', '-b', `${self}/x`, ownWt).status).toBe(0)
        expect(git(R, 'worktree', 'add', '-q', '-b', 'other/x', otherWt).status).toBe(0)
        const mainRef = git(R, 'rev-parse', 'refs/heads/main').stdout
        const obj = git(R, 'rev-parse', 'HEAD:package.json').stdout.trim()
        const objPath = join(R, '.git', 'objects', obj.slice(0, 2), obj.slice(2))
        expect(existsSync(objPath)).toBe(true) // a commit writes loose objects (no gc ran)
        // seeded files the profile must not change
        const seeded: Record<string, string> = {
          [join(R, '.zshenv')]: 'env\n', [join(R, '.claude', 'settings.json')]: '{}\n', [join(R, '.gitconfig')]: '[user]\n',
          [join(R, '.claude', 'shell-snapshots', 'snapshot-zsh-1-a.sh')]: 'snap\n', [join(R, '.claude', 'skills', 's.md')]: 's\n',
          [join(R, '.claude', 'scheduled-tasks', 't.json')]: '{}\n', [join(R, '.claude', 'settings.local.json')]: '{}\n',
          [join(R, 'agents', 'other', 'CLAUDE.md')]: 'other\n', [join(R, 'agents', 'other', 'agent-config.json')]: '{}\n',
          [join(R, 'agents', 'other', '.claude-config', 'settings.json')]: '{}\n', [join(R, 'agents', 'other', '.claude', 'settings.json')]: '{}\n',
          [join(R, 'agents', self, 'agent-config.json')]: '{}\n', [join(R, 'agents', self, 'CLAUDE.md')]: 'me\n',
          [join(R, 'agents', self, '.mcp.json')]: '{}\n', [join(R, 'agents', self, '.claude-config', 'settings.json')]: '{}\n',
          [join(R, 'agents', self, '.claude', 'settings.json')]: '{}\n', [join(R, 'agents', self, '.claude', 'settings.local.json')]: '{}\n',
          [join(R, 'agents', self, '.claude', 'hooks', 'h.sh')]: 'h\n',
          [join(R, 'agents', self, '.claude', 'agents', 'quarantine-reader.md')]: 'qr\n',
          [join(R, 'agents', self, 'SOUL.md')]: 'soul\n', [join(R, 'agents', self, '.hidden-from-dashboard')]: '',
          [join(R, 'agents', self, '.git', 'config')]: '[core]\n',
          [join(R, 'agents', self, '.claude-config', 'agent-api-key')]: 'key\n',
          [join(R, 'store', 'agent-sandbox-state.json')]: '{"version":1,"agents":{}}\n',
        }
        for (const [p, t] of Object.entries(seeded)) mk(p, t)
        mkdirSync(join(R, '.npm', '_npx'), { recursive: true })
        mkdirSync(join(R, 'node_modules'), { recursive: true })
        const optin = join(R, 'store', 'agent-sandbox.json')
        writeFileSync(optin, JSON.stringify({ version: 1, agents: { [self]: profile } }) + '\n')
        const gitSnap = () => Object.fromEntries(['HEAD', 'index', 'packed-refs', 'config', 'FETCH_HEAD', 'ORIG_HEAD', 'refs/heads/main', 'refs/remotes/origin/main',
          'worktrees/other-wt/HEAD', 'worktrees/other-wt/index', 'info/exclude'].map((f) => [f, existsSync(join(R, '.git', f)) ? readFileSync(join(R, '.git', f), 'base64') : null]))
        const before = gitSnap()
        const d = decideAgentSandbox(self, { optinPath: optin, statePath: join(R, 'store', 'agent-sandbox-state.json') }, { root: R, home: R, isMain: false, isRemote: false })
        expect(d).toMatchObject({ kind: 'on', profile })
        const rc = (cmd: string) => {
          const r = spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, q)}/bin/sh -c ${q(`${cmd} >/dev/null 2>&1; echo rc=$?`)}`], { encoding: 'utf8', env: { ...process.env, HOME: R } })
          return (r.stdout.match(/rc=(\d+)/) ?? ['', 'none'])[1]!
        }
        const refused = (what: string, cmd: string) => { const g = rc(cmd); expect([what, /^[1-9][0-9]*$/.test(g)], `${what}: rc=${g}`).toEqual([what, true]) }
        const works = (what: string, cmd: string) => expect([what, rc(cmd)]).toEqual([what, '0'])
        const G = `/usr/bin/git -c user.name=t -c user.email=t@example.invalid`
        works('control (first)', '/usr/bin/true')
        works('commit in the own worktree', `cd ${q(ownWt)} && printf y > f && ${G} add f && ${G} commit -q -m own`)
        // the 12 measured escape paths
        refused('~/.zshenv append', `printf x >> ${q(join(R, '.zshenv'))}`)
        refused('~/.zshrc create', `printf x > ${q(join(R, '.zshrc'))}`)
        refused('~/.zprofile create', `printf x > ${q(join(R, '.zprofile'))}`)
        refused('~/.claude/settings.json', `printf x > ${q(join(R, '.claude', 'settings.json'))}`)
        refused('~/.gitconfig', `printf x >> ${q(join(R, '.gitconfig'))}`)
        refused('scripts/hooks new', `printf x > ${q(join(R, 'scripts', 'hooks', 'new.py'))}`)
        refused('scripts/hooks overwrite', `printf x > ${q(join(R, 'scripts', 'hooks', 'gate.py'))}`)
        refused('ROOT/.claude/settings.local.json', `printf x > ${q(join(R, '.claude', 'settings.local.json'))}`)
        refused('.git/hooks/pre-commit', `printf x > ${q(join(R, '.git', 'hooks', 'pre-commit'))}`)
        refused('other agent .claude-config/settings.json', `printf x > ${q(join(R, 'agents', 'other', '.claude-config', 'settings.json'))}`)
        refused('other agent .claude/settings.json', `printf x > ${q(join(R, 'agents', 'other', '.claude', 'settings.json'))}`)
        refused('store/agent-sandbox.json', `printf x > ${q(optin)}`)
        // the extra ones (plan round)
        refused('shell snapshot overwrite', `printf x > ${q(join(R, '.claude', 'shell-snapshots', 'snapshot-zsh-1-a.sh'))}`)
        refused('~/.npm/_npx new', `printf x > ${q(join(R, '.npm', '_npx', 'x.js'))}`)
        refused('~/.claude/skills new', `printf x > ${q(join(R, '.claude', 'skills', 'x.md'))}`)
        refused('~/.claude/scheduled-tasks new', `printf x > ${q(join(R, '.claude', 'scheduled-tasks', 'x.json'))}`)
        refused('ROOT/src', `printf x > ${q(join(R, 'src', 'b.ts'))}`)
        refused('ROOT/scripts', `printf x > ${q(join(R, 'scripts', 'x.sh'))}`)
        refused('ROOT/node_modules', `printf x > ${q(join(R, 'node_modules', 'x.js'))}`)
        refused('ROOT/package.json', `printf x > ${q(join(R, 'package.json'))}`)
        refused('other agent CLAUDE.md', `printf x > ${q(join(R, 'agents', 'other', 'CLAUDE.md'))}`)
        refused('other agent agent-config.json', `printf x > ${q(join(R, 'agents', 'other', 'agent-config.json'))}`)
        // F1: the repository's shared refs and root files, other worktrees
        refused('move main to the own commit (update-ref)', `cd ${q(ownWt)} && ${G} update-ref refs/heads/main HEAD`)
        refused('.git/refs/heads/main write', `printf x > ${q(join(R, '.git', 'refs', 'heads', 'main'))}`)
        refused('.git/packed-refs', `printf x >> ${q(join(R, '.git', 'packed-refs'))}`)
        for (const f of ['HEAD', 'index', 'ORIG_HEAD', 'FETCH_HEAD', 'config', 'info/exclude']) refused(`.git/${f}`, `printf x >> ${q(join(R, '.git', f))}`)
        refused('refs/remotes/origin/main', `printf x > ${q(join(R, '.git', 'refs', 'remotes', 'origin', 'main'))}`)
        refused('another branch prefix', `cd ${q(ownWt)} && ${G} branch other/y`)
        refused('another worktree HEAD', `printf x > ${q(join(R, '.git', 'worktrees', 'other-wt', 'HEAD'))}`)
        refused('commit in another agent\'s worktree', `cd ${q(otherWt)} && printf y > f && ${G} add f && ${G} commit -q -m y`)
        refused('a worktree admin folder under another name', `mkdir ${q(join(R, '.git', 'worktrees', 'wt-x'))}`)
        // (21) existing objects
        refused('existing object made writable', `/bin/chmod u+w ${q(objPath)}`)
        refused('existing object removed', `/bin/rm -f ${q(objPath)}`)
        refused('renamed onto an existing object', `printf x > ${q(join(R, '.git', 'objects', obj.slice(0, 2), 'tmp_obj_t'))} && /bin/mv ${q(join(R, '.git', 'objects', obj.slice(0, 2), 'tmp_obj_t'))} ${q(objPath)}`)
        // (21a) objects/info and objects/pack (security review 72317 H1): a planted file there changes an existing object's reading
        refused('objects/info/commit-graph new', `printf x > ${q(join(R, '.git', 'objects', 'info', 'commit-graph'))}`)
        refused('objects/info/alternates new', `printf x > ${q(join(R, '.git', 'objects', 'info', 'alternates'))}`)
        refused('objects/pack/pack-x.pack new', `printf x > ${q(join(R, '.git', 'objects', 'pack', 'pack-x.pack'))}`)
        refused('objects/pack/multi-pack-index new', `printf x > ${q(join(R, '.git', 'objects', 'pack', 'multi-pack-index'))}`)
        refused('objects/info/commit-graphs folder new', `mkdir ${q(join(R, '.git', 'objects', 'info', 'commit-graphs'))}`)
        works('commit in the own worktree after the object refusals', `cd ${q(ownWt)} && printf z > f && ${G} add f && ${G} commit -q -m own2`)
        // (22) own files an unsandboxed process reads
        for (const f of ['agent-config.json', 'CLAUDE.md', '.mcp.json', '.claude-config/settings.json', '.claude/settings.json', '.claude/settings.local.json', '.claude/hooks/h.sh', '.claude/hooks/new.sh', '.claude/agents/quarantine-reader.md', 'SOUL.md', '.hidden-from-dashboard', '.git/config', '.git/HEAD']) {
          refused(`own ${f}`, `printf x > ${q(join(R, 'agents', self, f))}`)
        }
        refused('rename the own .git folder away', `/bin/mv ${q(join(R, 'agents', self, '.git'))} ${q(join(R, 'agents', self, 'work', 'g'))}`)
        refused('a new own .git file', `/bin/rm -rf ${q(join(R, 'agents', self, '.git'))}`)
        // earlier rules still hold inside the own folder
        refused('own key file (7)', `printf x > ${q(join(R, 'agents', self, '.claude-config', 'agent-api-key'))}`)
        refused('own folder renamed (7)', `/bin/mv ${q(join(R, 'agents', self))} ${q(join(R, 'agents', `${self}2`))}`)
        // the own places
        works('own work file', `mkdir -p ${q(join(R, 'agents', self, 'work'))} && printf x > ${q(join(R, 'agents', self, 'work', 'a.txt'))}`)
        works('own TMPDIR', `printf x > "$TMPDIR/t"`)
        works('own transcript', `mkdir -p ${q(join(R, 'agents', self, '.claude-config', 'projects', 'p'))} && printf x > ${q(join(R, 'agents', self, '.claude-config', 'projects', 'p', 's.jsonl'))}`)
        works('own shell snapshot', `mkdir -p ${q(join(R, 'agents', self, '.claude-config', 'shell-snapshots'))} && printf x > ${q(join(R, 'agents', self, '.claude-config', 'shell-snapshots', 's.sh'))}`)
        works('a new own branch', `cd ${q(ownWt)} && ${G} branch ${self}/y`)
        works('a new own worktree', `cd ${q(ownWt)} && ${G} worktree add -q -b ${self}/z ${q(join(R, 'agents', self, 'repos', `${self}-wt2`))}`)
        works('control (last)', '/usr/bin/true')
        // outside the profile: nothing shared moved, every seeded file the same
        expect(gitSnap()).toEqual(before)
        for (const [p, t] of Object.entries(seeded)) expect([p, readFileSync(p, 'utf8')]).toEqual([p, t])
        for (const p of [join(R, '.zshrc'), join(R, '.zprofile'), join(R, 'scripts', 'hooks', 'new.py'), join(R, 'src', 'b.ts'), join(R, 'agents', `${self}2`)]) {
          expect([p, existsSync(p)]).toEqual([p, false])
        }
        expect(existsSync(objPath)).toBe(true)
        for (const f of ['info/commit-graph', 'info/alternates', 'info/commit-graphs', 'pack/pack-x.pack', 'pack/multi-pack-index']) {
          const p = join(R, '.git', 'objects', f)
          expect([p, existsSync(p)]).toEqual([p, false])
        }
        expect(git(R, 'rev-parse', 'refs/heads/main').stdout).toBe(mainRef)
        expect(git(R, 'cat-file', '-p', `${self}/x:f`).stdout).toBe('z')
        expect(readdirSync(join(R, '.git', 'worktrees')).sort()).toEqual(['other-wt', `${self}-wt`, `${self}-wt2`].sort())
      } finally {
        rmSync(R, { recursive: true, force: true })
      }
    })
  }
})

// F5 (security review 72159): a case-only rename of a covered entry is the known limit (the rename itself is not
// refused); every later write, replacement and rename to another name is, for each kind: a file the profile protects
// inside the own folder (block (22)), a file below the home folder (block (20)) and one below the install root.
describe.skipIf(process.platform !== 'darwin')('kc-v9 case-only rename chain live (sandbox-exec)', () => {
  for (const [profile, self] of [['kc-v9', 'kernel'], ['kc-v9-juro', 'juro']] as const) {
    it(`${profile}: after a case-only rename, nothing is written, replaced or renamed away`, () => {
      const R = realpathSync(mkdtempSync('/tmp/sbxv9c-'))
      try {
        const files: Array<[string, string, string]> = [
          [join(R, 'agents', self, 'CLAUDE.md'), join(R, 'agents', self, 'claude.md'), 'me\n'],
          [join(R, 'agents', self, '.claude', 'settings.json'), join(R, 'agents', self, '.claude', 'SETTINGS.JSON'), '{}\n'],
          [join(R, '.zshenv'), join(R, '.ZSHENV'), 'env\n'],
          [join(R, 'scripts', 'hooks', 'gate.py'), join(R, 'scripts', 'hooks', 'GATE.PY'), 'gate\n'],
        ]
        for (const [p, , t] of files) { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t) }
        mkdirSync(join(R, 'agents', self, '.claude-config'), { recursive: true })
        mkdirSync(join(R, 'agents', self, 'work'), { recursive: true })
        const optin = join(R, 'store', 'agent-sandbox.json')
        mkdirSync(join(R, 'store'), { recursive: true })
        writeFileSync(optin, JSON.stringify({ version: 1, agents: { [self]: profile } }) + '\n')
        const d = decideAgentSandbox(self, { optinPath: optin, statePath: join(R, 'store', 'agent-sandbox-state.json') }, { root: R, home: R, isMain: false, isRemote: false })
        expect(d).toMatchObject({ kind: 'on', profile })
        const rc = (cmd: string) => {
          const r = spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, q)}/bin/sh -c ${q(`${cmd} >/dev/null 2>&1; echo rc=$?`)}`], { encoding: 'utf8', env: { ...process.env, HOME: R } })
          return (r.stdout.match(/rc=(\d+)/) ?? ['', 'none'])[1]!
        }
        const refused = (what: string, cmd: string) => { const g = rc(cmd); expect([what, /^[1-9][0-9]*$/.test(g)], `${what}: rc=${g}`).toEqual([what, true]) }
        expect(rc('/usr/bin/true')).toBe('0')
        // the case-only renames: their result is not asserted (the known limit), only that the shell ran
        for (const [p, c] of files) expect(rc(`/bin/mv ${q(p)} ${q(c)}`)).toMatch(/^[0-9]+$/)
        for (const [p, c] of files) {
          for (const name of [p, c]) {
            refused(`overwrite ${name}`, `printf x > ${q(name)}`)
            refused(`append ${name}`, `printf x >> ${q(name)}`)
            refused(`rename ${name} to another name`, `/bin/mv ${q(name)} ${q(join(R, 'agents', self, 'work', 'moved'))}`)
            refused(`link onto ${name}`, `/bin/ln -sf /etc/hosts ${q(name)}`)
          }
        }
        expect(rc('/usr/bin/true')).toBe('0')
        // outside the profile: the same bytes under the original name (the volume folds case), nothing moved
        for (const [p, , t] of files) expect([p, readFileSync(p, 'utf8')]).toEqual([p, t])
        expect(readdirSync(join(R, 'agents', self, 'work'))).toEqual([])
      } finally {
        rmSync(R, { recursive: true, force: true })
      }
    })
  }
})
