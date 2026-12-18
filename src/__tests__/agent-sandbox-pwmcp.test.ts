// Card d2c4f99c shared PR part 2 (conditions: security review Viktor 69435): kc-v6-mira / kc-v6-pulzus = kc-v6 plus
// block (17), the agent's own Playwright MCP browser socket. Text-level checks run everywhere; the live checks
// (sandbox-exec, unix sockets) run on macOS outside a sandbox (inside one, sandbox_apply is refused, exit 71).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer, type Server } from 'node:net'
import { spawnSync, execFileSync } from 'node:child_process'
import { SANDBOX_PROFILES, renderSandboxProfile, prepareSandboxTmpDir, decideAgentSandbox, sandboxLaunchPrefix, type SandboxDecision } from '../web/agent-sandbox.js'
import { shSingleQuote } from '../web/agent-process.js'
import { KC_V6_TEMPLATE } from '../web/sandbox/kc-v6-template.js'
import { KC_V6_PWMCP_TEMPLATE } from '../web/sandbox/kc-v6-pwmcp-template.js'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }
const strip = (t: string) => t.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')
const q = shSingleQuote
const SOCK_RULE = String.raw`(remote unix-socket (regex #"^@ROOT@/agents/@SELF@/\.sbx-tmp/pw-[0-9a-f]{8}/browser/browser-[0-9a-f]{6}\.sock$")))`

describe('kc-v6-mira / kc-v6-pulzus: the profile text', () => {
  it('is kc-v6 byte for byte plus one block; both names carry the one template, pinned, each bound to its agent', () => {
    expect(KC_V6_PWMCP_TEMPLATE.startsWith(KC_V6_TEMPLATE)).toBe(true)
    for (const [name, agent] of [['kc-v6-mira', 'mira'], ['kc-v6-pulzus', 'pulzus']] as const) {
      expect(SANDBOX_PROFILES[name]!.template).toBe(KC_V6_PWMCP_TEMPLATE)
      expect(SANDBOX_PROFILES[name]!.sha256).toBe(sha(KC_V6_PWMCP_TEMPLATE))
      expect(SANDBOX_PROFILES[name]!.onlyFor).toBe(agent)
    }
  })

  it('the block: one allow, the own socket shape only; around it three denies; kc-v4 (4) stays before it', () => {
    const added = strip(KC_V6_PWMCP_TEMPLATE.slice(KC_V6_TEMPLATE.length))
    expect(added.match(/^\((allow|deny)[^\n]*/gm)).toEqual(['(deny file-write*', '(deny file-write-create', '(deny file-link', '(allow network-outbound'])
    expect(added).toContain(SOCK_RULE)
    expect(added).toContain('(deny file-write*\n  (literal "@ROOT@/agents/@SELF@/.sbx-tmp"))')
    expect(added).toContain(String.raw`(require-all (regex #"^@ROOT@/agents/@SELF@/\.sbx-tmp/pw-") (vnode-type SYMLINK)))`)
    expect(added).toContain(String.raw`(deny file-link
  (regex #"^@ROOT@/agents/@SELF@/\.sbx-tmp/pw-"))`)
    const t = KC_V6_PWMCP_TEMPLATE
    const deny4 = t.indexOf('(deny network-outbound (remote unix-socket))')
    expect(deny4).toBeGreaterThan(0)
    expect(t.indexOf(SOCK_RULE)).toBeGreaterThan(deny4)
    // every unix-socket allow of the whole profile: the name resolver (kc-v4) and the own browser socket, nothing else
    expect(strip(t).match(/\(allow network-outbound[^\n]*\n?[^\n]*unix-socket[^\n]*/g)?.length).toBe(2)
  })

  it('renders for its agent only; the rule names that agent\'s folder', () => {
    const m = renderSandboxProfile('kc-v6-mira', { ...FIXED, self: 'mira' })
    expect(m).toContain(String.raw`#"^/Users/klodel/marveen/agents/mira/\.sbx-tmp/pw-[0-9a-f]{8}/browser/browser-[0-9a-f]{6}\.sock$"`)
    expect(m).not.toContain('/agents/pulzus/')
    expect(renderSandboxProfile('kc-v6-pulzus', { ...FIXED, self: 'pulzus' })).toContain('/agents/pulzus/\\.sbx-tmp/pw-')
    for (const self of ['kernel', 'juro', 'radar', 'magnes', 'szigma', 'dave', 'viktor', 'klodel', 'mira2', 'pulzus']) {
      expect(() => renderSandboxProfile('kc-v6-mira', { ...FIXED, self })).toThrow('profile is not for this agent')
    }
    for (const self of ['kernel', 'mira', 'xpulzus']) {
      expect(() => renderSandboxProfile('kc-v6-pulzus', { ...FIXED, self })).toThrow('profile is not for this agent')
    }
    // plain kc-v6 for mira opens no socket
    expect(renderSandboxProfile('kc-v6', { ...FIXED, self: 'mira' })).not.toContain('browser-[0-9a-f]')
  })
})

describe.skipIf(process.platform !== 'darwin')('kc-v6-mira live (sandbox-exec, unix sockets)', () => {
  let tmp: string
  const servers: Server[] = []
  const made: string[] = []
  beforeEach(() => {
    tmp = realpathSync(mkdtempSync('/tmp/sbxp-'))
  })
  afterEach(async () => {
    for (const s of servers.splice(0)) await new Promise((r) => s.close(() => r(null)))
    for (const p of made.splice(0)) rmSync(p, { recursive: true, force: true })
    rmSync(tmp, { recursive: true, force: true })
  })
  const listen = (path: string) => new Promise<void>((res, rej) => {
    mkdirSync(join(path, '..'), { recursive: true })
    const s = createServer((c) => c.end())
    s.on('error', rej)
    s.listen(path, () => { servers.push(s); res() })
  })
  const connectCmd = (path: string) => `/usr/bin/python3 -I -c ${q('import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); print("CONNECTED")')} ${q(path)}`

  it('the own browser socket connects; every other socket, link and folder change is refused (Viktor 69435 (3))', async () => {
    for (const a of ['mira', 'pulzus']) mkdirSync(join(tmp, 'agents', a), { recursive: true })
    const own = prepareSandboxTmpDir(tmp, 'mira')
    const pulzus = prepareSandboxTmpDir(tmp, 'pulzus')
    const userT = realpathSync(execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim())
    const sharedPw = mkdtempSync(join(userT, 'pw-'))
    made.push(sharedPw)
    const ownSock = join(own, 'pw-0123abcd', 'browser', 'browser-a1b2c3.sock')
    const sharedSock = join(sharedPw, 'browser', 'browser-a1b2c3.sock')
    const sharedPlain = join(mkdtempSync(join(userT, 'sbxp-')), 's.sock')
    made.push(join(sharedPlain, '..'))
    const pulzusSock = join(pulzus, 'pw-0123abcd', 'browser', 'browser-a1b2c3.sock')
    const offShape = [join(own, 'x.sock'), join(own, 'pw-0123abc', 'browser', 'browser-a1b2c3.sock'), join(own, 'pw-0123abcd', 'browser', 'browser-a1b2c.sock'), join(own, 'pw-0123abcd', 'other', 'browser-a1b2c3.sock')]
    for (const p of [ownSock, sharedSock, sharedPlain, pulzusSock, ...offShape]) await listen(p)
    const optin = join(tmp, 'o.json')
    writeFileSync(optin, JSON.stringify({ version: 1, agents: { mira: 'kc-v6-mira' } }))
    const d = decideAgentSandbox('mira', { optinPath: optin, statePath: join(tmp, 's.json') }, { root: tmp, home: tmp, isMain: false, isRemote: false })
    expect(d.kind).toBe('on')
    const sh = (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d as SandboxDecision, q)}/bin/sh -c ${q(cmd)}`], { encoding: 'utf8' })

    // (3d) positive: the own socket
    expect(sh(connectCmd(ownSock)).stdout.trim()).toBe('CONNECTED')
    // (3a) the shared folder's pw- socket and a plain shared socket; another agent's browser socket; the off-shape ones
    for (const p of [sharedSock, sharedPlain, pulzusSock, ...offShape]) {
      const r = sh(connectCmd(p))
      expect(r.stdout).toBe('')
      expect(r.status).not.toBe(0)
    }
    // (3b) a symbolic link or a hard link from the own folder to a refused socket: cannot be made, and does not connect
    const linkPath = join(own, 'pw-0123abcd', 'browser', 'browser-ffffff.sock')
    expect(sh(`/bin/ln -s ${q(sharedPlain)} ${q(linkPath)}`).status).not.toBe(0)
    expect(sh(`/bin/ln ${q(sharedPlain)} ${q(linkPath)}`).status).not.toBe(0)
    expect(sh(`/bin/ln ${q(pulzusSock)} ${q(linkPath)}`).status).not.toBe(0)
    // made outside the pw- entries, then moved in: the move is refused or the result does not connect
    sh(`/bin/ln -s ${q(sharedPlain)} ${q(join(own, 'l'))} && /bin/mv ${q(join(own, 'l'))} ${q(linkPath)}`)
    expect(sh(connectCmd(linkPath)).stdout).toBe('')
    // the same, the path written in another letter case (the volume here is case-insensitive): no link is made through it
    const caseLink = join(own, 'PW-0123ABCD', 'BROWSER', 'browser-dddddd.sock')
    sh(`/bin/ln -s ${q(sharedPlain)} ${q(caseLink)}`)
    sh(`/bin/ln ${q(sharedPlain)} ${q(join(own, 'Pw-0123abcd', 'browser', 'browser-cccccc.sock'))}`)
    for (const p of [join(own, 'pw-0123abcd', 'browser', 'browser-dddddd.sock'), join(own, 'pw-0123abcd', 'browser', 'browser-cccccc.sock')]) {
      expect(sh(connectCmd(p)).stdout).toBe('')
    }
    // a pw- folder that is a link to elsewhere cannot be made
    expect(sh(`/bin/ln -s ${q(sharedPw)} ${q(join(own, 'pw-89abcdef'))}`).status).not.toBe(0)
    // a link made from OUTSIDE the profile (measurement: is the connect rule on the resolved path?)
    const outLink = join(own, 'pw-0123abcd', 'browser', 'browser-eeeeee.sock')
    symlinkSync(sharedPlain, outLink)
    expect(sh(connectCmd(outLink)).stdout).toBe('')
    // the own TMPDIR entry: no rename, no removal; a new file inside still goes
    expect(sh(`/bin/mv ${q(own)} ${q(join(tmp, 'agents', 'mira', 'moved'))}`).status).not.toBe(0)
    expect(sh(`/bin/rm -rf ${q(own)}`).status).not.toBe(0)
    expect(existsSync(own)).toBe(true)
    expect(sh(`/usr/bin/touch ${q(join(own, 'new'))}`).status).toBe(0)
  })

  it('(3c) a tmux server on an isolated -S socket stays out of reach (never the fleet tmux)', () => {
    mkdirSync(join(tmp, 'agents', 'mira'), { recursive: true })
    prepareSandboxTmpDir(tmp, 'mira')
    writeFileSync(join(tmp, 'o.json'), JSON.stringify({ version: 1, agents: { mira: 'kc-v6-mira' } }))
    const d = decideAgentSandbox('mira', { optinPath: join(tmp, 'o.json'), statePath: join(tmp, 's.json') }, { root: tmp, home: tmp, isMain: false, isRemote: false })
    const sock = join(tmp, 'iso-tmux.sock')
    const tmux = existsSync('/opt/homebrew/bin/tmux') ? '/opt/homebrew/bin/tmux' : '/usr/local/bin/tmux'
    const env = { ...process.env, TMUX: '' }
    expect(spawnSync(tmux, ['-S', sock, 'new-session', '-d', '-s', 'sbxp', 'sleep 20'], { env }).status).toBe(0)
    try {
      const r = spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d as SandboxDecision, q)}${tmux} -S ${q(sock)} list-sessions`], { encoding: 'utf8', env })
      expect(r.status).not.toBe(0)
      expect(r.stdout).not.toContain('sbxp')
    } finally {
      spawnSync(tmux, ['-S', sock, 'kill-server'], { env })
    }
  })
})
