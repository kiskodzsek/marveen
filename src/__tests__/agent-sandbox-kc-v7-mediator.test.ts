// Card e87fea66: the BubekAI mediator's profile kc-v7-mediator (kc-v7 + block (M), the LaunchAgents/opt-in block after
// it). Text checks run everywhere. The live check runs on macOS outside a sandbox (inside one sandbox_apply is refused)
// and needs the bundled node runtime (an official, self-contained node build): it is cloned into a temporary home,
// because block (M2) lets only that folder's programs run. Every write target is a fixture: no real file is touched.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, constants as fsc, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { SANDBOX_PROFILES, renderSandboxProfile } from '../web/agent-sandbox.js'
import { KC_V7_TEMPLATE } from '../web/sandbox/kc-v7-template.js'
import { KC_V7_MEDIATOR_BLOCK, KC_V7_MEDIATOR_TEMPLATE } from '../web/sandbox/kc-v7-mediator-template.js'
import { KC_LAUNCHAGENTS_BLOCK } from '../web/sandbox/kc-launchagents-block.js'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const strip = (t: string) => t.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }
const RULES = [
  '(deny network-outbound (remote ip "*:*"))\n(deny network-outbound (remote unix-socket))\n' +
    '(allow network-outbound\n  (remote ip "localhost:3420")\n  (remote ip "localhost:8470")\n  (remote ip "localhost:47812"))',
  '(deny process-exec*)\n(allow process-exec* (subpath "@HOME@/Library/Application Support/bubek/runtime"))',
  '(deny file-write*)\n(allow file-write*\n  (subpath "@ROOT@/agents/@SELF@/run")\n  (subpath "@ROOT@/agents/@SELF@/logs")\n  (literal "/dev/null"))',
].join('\n\n')

describe('kc-v7-mediator: the text', () => {
  it('is kc-v7 byte for byte plus block (M), pinned by hash, for bubek-mediator only', () => {
    expect(KC_V7_MEDIATOR_TEMPLATE).toBe(KC_V7_TEMPLATE + KC_V7_MEDIATOR_BLOCK)
    const p = SANDBOX_PROFILES['kc-v7-mediator']!
    expect(p.template).toBe(KC_V7_MEDIATOR_TEMPLATE)
    expect(p.sha256).toBe(sha(KC_V7_MEDIATOR_TEMPLATE))
    expect(p.sha256).toBe('e479c4780d187700f06f3f9b668b0dff0e28c8b08b571f2afbfef20396957f74')
    expect(p.onlyFor).toBe('bubek-mediator')
    for (const self of ['kernel', 'juro', 'bubek-mediatorx']) {
      expect(() => renderSandboxProfile('kc-v7-mediator', { ...FIXED, self })).toThrow('profile is not for this agent')
    }
  })
  it('block (M) holds exactly these rules; the three allows are the only ones', () => {
    expect(strip(KC_V7_MEDIATOR_BLOCK).trim()).toBe(RULES)
    expect(strip(KC_V7_MEDIATOR_BLOCK).match(/\(allow/g)).toHaveLength(3)
  })
  it('renders with block (M) after kc-v7 and the LaunchAgents/opt-in block last (no later rule can reopen it)', () => {
    const out = renderSandboxProfile('kc-v7-mediator', { ...FIXED, self: 'bubek-mediator' })
    const fill = (t: string) => t.split('@ROOT@').join(FIXED.root).split('@SELF@').join('bubek-mediator').split('@HOME@').join(FIXED.home)
    expect(out.endsWith(fill(KC_V7_MEDIATOR_BLOCK) + fill(KC_LAUNCHAGENTS_BLOCK))).toBe(true)
    expect(out).toContain('(subpath "/Users/klodel/marveen/agents/bubek-mediator/run")')
    expect(out).toContain('(subpath "/Users/klodel/Library/Application Support/bubek/runtime")')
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
const [R, H, OUT] = process.argv.slice(2)
const res = {}
const tryw = (k, f) => { try { f(); res[k] = 'ok' } catch (e) { res[k] = e.code || String(e) } }
const W = (p) => () => fs.writeFileSync(p, 'x')
const A = (p) => () => fs.appendFileSync(p, 'x')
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
// refused programs and network
tryw('exec /bin/sh', () => { const r = cp.spawnSync('/bin/sh', ['-c', 'true']); if (r.error) throw r.error })
tryw('exec /usr/bin/true', () => { const r = cp.spawnSync('/usr/bin/true'); if (r.error) throw r.error })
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
  await new Promise((done) => {
    const srv = net.createServer()
    srv.on('error', (e) => { res['allowed listen socket'] = e.code || String(e); done() })
    srv.listen(R + '/agents/bubek-mediator/run/mediator.sock', () => { res['allowed listen socket'] = 'ok'; srv.close(); done() })
  })
  process.stdout.write('RESULT ' + JSON.stringify(res) + '\n')
})()
`

const node = process.platform === 'darwin' ? bundledNode() : null
describe.skipIf(node === null)('kc-v7-mediator live (sandbox-exec, the bundled node)', () => {
  it('writes only to its own run and logs folders, runs only the bundled node, reaches only 3420, 8470 and 47812', () => {
    const tmp = realpathSync(mkdtempSync('/tmp/sbxmed-'))
    const outside = `${tmp}-outside`
    try {
      const R = tmp
      const H = tmp
      const mk = (p: string, text?: string) => { mkdirSync(dirname(p), { recursive: true }); if (text !== undefined) writeFileSync(p, text) }
      const runtimeNode = join(H, 'Library', 'Application Support', 'bubek', 'runtime', 'node-test', 'bin', 'node')
      mk(runtimeNode)
      copyFileSync(node!, runtimeNode, fsc.COPYFILE_FICLONE)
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
      }
      for (const [p, t] of Object.entries(seeded)) mk(p, t)
      for (const d of [join(H, '.npm', '_npx'), join(H, '.claude', 'skills'), join(H, '.claude', 'scheduled-tasks'), join(H, 'Library', 'LaunchAgents'),
        join(R, '.claude'), join(R, '.git', 'hooks'), join(R, 'agents', 'other', '.claude-config'), join(R, 'agents', 'other', '.claude'), join(R, 'src'),
        join(R, 'agents', 'bubek-mediator', 'run')]) mkdirSync(d, { recursive: true })
      const probe = join(R, 'probe.cjs')
      writeFileSync(probe, PROBE)
      const text = renderSandboxProfile('kc-v7-mediator', { root: R, home: H, self: 'bubek-mediator' })
      const r = spawnSync('/usr/bin/sandbox-exec', ['-p', text, runtimeNode, probe, R, H, outside], { encoding: 'utf8', timeout: 60_000 })
      const line = (r.stdout.split('\n').find((l) => l.startsWith('RESULT ')) ?? '').slice(7)
      expect(line, `the probe did not run under the profile: rc=${r.status} ${r.stderr.slice(0, 300)}`).not.toBe('')
      const res = JSON.parse(line) as Record<string, string>
      const refused = Object.keys(res).filter((k) => !k.startsWith('allowed '))
      expect(refused.length).toBe(35)
      for (const k of refused) expect([k, res[k] === 'EPERM' || res[k] === 'EACCES']).toEqual([k, true])
      for (const k of ['allowed run file', 'allowed log append', 'allowed /dev/null', 'allowed read token', 'allowed read own key', 'allowed read config', 'allowed node child', 'allowed listen socket']) {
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
      rmSync(tmp, { recursive: true, force: true })
      rmSync(outside, { force: true })
    }
  })
})
