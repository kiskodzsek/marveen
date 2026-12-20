// d2c4f99c P4 (decision Klodel 60478; plan review Viktor 60474 F5): when the vault's master key is out of reach (a
// kc-v4/kc-v5 sandbox profile refuses the Keychain), vault-resolve.mjs and vault-headers-helper.mjs ask the dashboard
// with the caller's OWN agent key: <root>/agents/<name>/.claude-config/agent-api-key, <name> from the real working
// folder. The REAL scripts run as child processes in a temp layout (they derive the root from their own path), against
// a stubbed dist/web/vault.js whose getSecret throws for a stored "locked" entry, and a preloaded fetch stub (no
// network, no port): it records every request and answers as the env says.
//
// Under a sandbox profile a file named agent-api-key of another agent cannot be created (block (7)); then the cases
// that need one are skipped here, and in CI (no profile) a skip fails the run.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync, readFileSync, existsSync, symlinkSync, realpathSync, linkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { SERVICE_KEY_AGENTS } from '../web/service-keys.js'

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vault-agentkey-test-')))
const VALUE = 'sv-9a1c-not-a-real-secret-value'
const KEY = 'mvag_' + 'A'.repeat(43)
const LOG = join(ROOT, 'fetch.log')
const AGENT = join(ROOT, 'agents', 'radar')
const HOLDER = join(ROOT, 'agents', 'bubek-mediator')
const GS_LOG = join(ROOT, 'getsecret.log')

function run(script: string, args: string[], stdin: string, cwd: string, env: Record<string, string>): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, ['--import', join(ROOT, 'fetch-stub.mjs'), join(ROOT, 'scripts', script), ...args],
      { cwd, env: { PATH: process.env.PATH ?? '', STUB_LOG: LOG, ...env }, timeout: 10_000, killSignal: 'SIGKILL' },
      (error, stdout, stderr) => {
        const code = error && typeof (error as unknown as { code?: unknown }).code === 'number' ? (error as unknown as { code: number }).code : error ? 1 : 0
        resolve({ code, stdout, stderr })
      })
    child.stdin!.end(stdin)
  })
}
const resolveRun = (stdin: string, env: Record<string, string> = {}, cwd = AGENT) => run('vault-resolve.mjs', [], stdin, cwd, env)
const requests = (): { url: string; auth: string }[] => (existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const clearLog = () => writeFileSync(LOG, '')

// Can a file named agent-api-key be made here? Not under a sandbox profile (block (7)).
const canFake = (() => {
  const d = mkdtempSync(join(tmpdir(), 'vault-agentkey-probe-'))
  try {
    writeFileSync(join(d, 'agent-api-key'), 'x')
    return true
  } catch {
    return false
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})()
if (!canFake && process.env.CI) throw new Error('under CI the fake agent key must be writable (a skip here would be a vacuous pass)')
// every case is skipped then, and the hooks do not run: the temp root goes now
if (!canFake) rmSync(ROOT, { recursive: true, force: true })

beforeAll(() => {
  mkdirSync(join(ROOT, 'scripts'), { recursive: true })
  mkdirSync(join(ROOT, 'dist', 'web'), { recursive: true })
  for (const f of ['vault-resolve.mjs', 'vault-headers-helper.mjs']) copyFileSync(join(process.cwd(), 'scripts', f), join(ROOT, 'scripts', f))
  // stored entries: LOCKED-* (decrypting needs the master key: out of reach -> throws), OPEN (resolves locally),
  // anything else: no entry (null, no master key needed) -- the real getSecret's order
  writeFileSync(join(ROOT, 'dist', 'web', 'vault.js'),
    `import { appendFileSync } from 'node:fs'\nexport function getSecret(id) { if (process.env.GS_LOG) appendFileSync(process.env.GS_LOG, id + '\\n'); if (id.startsWith('LOCKED')) throw new Error('master key out of reach'); return id === 'OPEN' ? 'local-${VALUE}' : null }\n`)
  writeFileSync(join(ROOT, 'fetch-stub.mjs'), `
import { appendFileSync } from 'node:fs'
globalThis.fetch = async (url, init) => {
  appendFileSync(process.env.STUB_LOG, JSON.stringify({ url: String(url), auth: init?.headers?.authorization ?? '' }) + '\\n')
  const status = Number(process.env.STUB_STATUS ?? 200)
  const id = decodeURIComponent(String(url).split('/api/vault/')[1] ?? '')
  const body = process.env.STUB_BODY === 'wrong-id' ? { id: id + 'x', value: '${VALUE}' } : process.env.STUB_BODY === 'not-json' ? null : { id, value: '${VALUE}' }
  return { status, text: async () => (body === null ? 'nope' : JSON.stringify(body)) }
}
`)
  mkdirSync(join(AGENT, '.claude-config'), { recursive: true })
  mkdirSync(join(ROOT, 'agents', 'mira', '.claude-config'), { recursive: true })
  mkdirSync(join(HOLDER, '.claude-config'), { recursive: true })
  if (canFake) writeFileSync(join(AGENT, '.claude-config', 'agent-api-key'), KEY + '\n')
})
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

const it2 = (name: string, fn: () => Promise<void>) =>
  it.skipIf(!canFake)(name, async () => {
    clearLog()
    await fn()
  })

describe('vault-resolve.mjs: master key out of reach -> the dashboard with the own agent key', () => {
  it2('200: the value on stdout, the exact URL and the own key in the header, nothing on stderr', async () => {
    const r = await resolveRun('A=LOCKED-1\nB=ads-keyword-reader@x.iam.gserviceaccount.com\n')
    expect(r.code).toBe(0)
    expect(r.stdout).toBe(`A=${VALUE}\nB=${VALUE}\n`)
    expect(r.stderr).toBe('')
    expect(requests()).toEqual([
      { url: 'http://127.0.0.1:3420/api/vault/LOCKED-1', auth: `Bearer ${KEY}` },
      { url: 'http://127.0.0.1:3420/api/vault/ads-keyword-reader%40x.iam.gserviceaccount.com', auth: `Bearer ${KEY}` },
    ])
  })
  it2('the master key in reach: the old path, the dashboard never asked', async () => {
    const r = await resolveRun('A=OPEN\nB=NO-SUCH\n')
    expect(r.code).toBe(3)
    expect(r.stdout).toBe(`A=local-${VALUE}\n`)
    expect(requests()).toEqual([])
  })
  it2('once out of reach, every later id goes to the dashboard (one failed Keychain attempt per run)', async () => {
    const r = await resolveRun('A=LOCKED-1\nB=OPEN\n')
    expect(r.code).toBe(0)
    expect(requests().map((q) => q.url)).toEqual(['http://127.0.0.1:3420/api/vault/LOCKED-1', 'http://127.0.0.1:3420/api/vault/OPEN'])
  })
  it2('403 = refused (exit 4), 404 = missing (exit 3), 500 / wrong id / not JSON = not readable (exit 5); never the value on stderr', async () => {
    for (const [env, code] of [[{ STUB_STATUS: '403' }, 4], [{ STUB_STATUS: '401' }, 4], [{ STUB_STATUS: '404' }, 3], [{ STUB_STATUS: '500' }, 5], [{ STUB_BODY: 'wrong-id' }, 5], [{ STUB_BODY: 'not-json' }, 5]] as const) {
      const r = await resolveRun('A=LOCKED-1\n', env)
      expect(r.code).toBe(code)
      expect(r.stdout).toBe('')
      expect(r.stderr).not.toContain(VALUE)
      expect(r.stderr).not.toContain(KEY)
    }
  })
  it2('outside an agent folder, in an agent folder without a key, with a bad or linked key file: exit 5, nothing asked', async () => {
    for (const cwd of [ROOT, join(ROOT, 'scripts'), join(ROOT, 'agents'), join(ROOT, 'agents', 'mira')]) {
      clearLog()
      const r = await resolveRun('A=LOCKED-1\n', {}, cwd)
      expect(r.code).toBe(5)
      expect(requests()).toEqual([])
      expect(r.stderr).not.toContain(KEY)
    }
    writeFileSync(join(ROOT, 'agents', 'mira', '.claude-config', 'agent-api-key'), 'not-a-key\n')
    clearLog()
    expect((await resolveRun('A=LOCKED-1\n', {}, join(ROOT, 'agents', 'mira'))).code).toBe(5)
    rmSync(join(ROOT, 'agents', 'mira', '.claude-config', 'agent-api-key'))
    symlinkSync(join(AGENT, '.claude-config', 'agent-api-key'), join(ROOT, 'agents', 'mira', '.claude-config', 'agent-api-key'))
    expect((await resolveRun('A=LOCKED-1\n', {}, join(ROOT, 'agents', 'mira'))).code).toBe(5)
    expect(requests()).toEqual([])
  })
  // review Viktor 60550 class (1): the key file behind a link. Each shape gets its own agent folder with another
  // agent's key behind it; the dashboard is never asked.
  it2('a hard link to another agent\'s key, a linked .claude-config, a linked agent folder: exit 5, nothing asked', async () => {
    const other = join(ROOT, 'agents', 'kern1', '.claude-config')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'agent-api-key'), 'mvag_' + 'K'.repeat(43) + '\n')
    // hard link
    mkdirSync(join(ROOT, 'agents', 'hl', '.claude-config'), { recursive: true })
    linkSync(join(other, 'agent-api-key'), join(ROOT, 'agents', 'hl', '.claude-config', 'agent-api-key'))
    // .claude-config is a link
    mkdirSync(join(ROOT, 'agents', 'cfg'), { recursive: true })
    symlinkSync(other, join(ROOT, 'agents', 'cfg', '.claude-config'))
    // the agent folder is a link (its realpath is kern1: the logical folder shows the link)
    symlinkSync(join(ROOT, 'agents', 'kern1'), join(ROOT, 'agents', 'adl'))
    for (const [cwd, env] of [
      [join(ROOT, 'agents', 'hl'), {}],
      [join(ROOT, 'agents', 'cfg'), {}],
      [join(ROOT, 'agents', 'adl'), { PWD: join(ROOT, 'agents', 'adl') }],
    ] as const) {
      clearLog()
      const r = await resolveRun('A=LOCKED-1\n', env, cwd)
      expect(r.code).toBe(5)
      expect(requests()).toEqual([])
      expect(r.stderr).not.toContain('K'.repeat(43))
      // the hard link goes right after its own row: kern1's key has one name again, so the linked .claude-config and
      // the linked agent folder rows are refused by the resolved-path check alone, not by nlink (review Viktor 65067)
      if (cwd === join(ROOT, 'agents', 'hl')) rmSync(join(ROOT, 'agents', 'hl', '.claude-config', 'agent-api-key'))
    }
    // the own key file itself too long (a longer file's head is never sent)
    mkdirSync(join(ROOT, 'agents', 'big', '.claude-config'), { recursive: true })
    writeFileSync(join(ROOT, 'agents', 'big', '.claude-config', 'agent-api-key'), KEY + '\n' + 'x'.repeat(5000))
    clearLog()
    expect((await resolveRun('A=LOCKED-1\n', {}, join(ROOT, 'agents', 'big'))).code).toBe(5)
    expect(requests()).toEqual([])
  })
  it2('the working folder reached through a link inside the own folder into another agent\'s folder: exit 5 (with $PWD)', async () => {
    symlinkSync(join(ROOT, 'agents', 'kern1'), join(AGENT, 'to-kern1'))
    const r = await resolveRun('A=LOCKED-1\n', { PWD: join(AGENT, 'to-kern1') }, join(AGENT, 'to-kern1'))
    expect(r.code).toBe(5)
    expect(requests()).toEqual([])
    // the same folder entered directly (no link in $PWD) is the kern1 agent's folder: its own key, asked once
    clearLog()
    const r2 = await resolveRun('A=LOCKED-1\n', { PWD: join(ROOT, 'agents', 'kern1') }, join(ROOT, 'agents', 'kern1'))
    expect(r2.code).toBe(0)
    expect(requests()).toEqual([{ url: 'http://127.0.0.1:3420/api/vault/LOCKED-1', auth: 'Bearer mvag_' + 'K'.repeat(43) }])
  })
  it2('a linked install root above the agents folder is fine: $PWD through the alias, the own key used', async () => {
    const alias = ROOT + '-alias'
    symlinkSync(ROOT, alias)
    try {
      const r = await resolveRun('A=LOCKED-1\n', { PWD: join(alias, 'agents', 'radar') }, join(alias, 'agents', 'radar'))
      expect(r.code).toBe(0)
      expect(requests()).toEqual([{ url: 'http://127.0.0.1:3420/api/vault/LOCKED-1', auth: `Bearer ${KEY}` }])
    } finally { rmSync(alias, { force: true }) }
  })
  // review Viktor 60550 class (2): one id = one path segment of the fixed URL
  it2('an empty id, "." or "..": never sent (the URL parser would fold them into /api/vault/ or /api/)', async () => {
    for (const id of ['', '.', '..']) {
      clearLog()
      const r = await resolveRun(`A=LOCKED-1\nB=${id}\n`)
      expect(r.code).toBe(5)
      expect(requests().map((q) => q.url)).toEqual(['http://127.0.0.1:3420/api/vault/LOCKED-1'])
    }
    clearLog()
    const r = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::LOCKED-tok', 'X-Two=Bearer:::..'], '', AGENT, {})
    expect(requests().map((q) => q.url)).toEqual(['http://127.0.0.1:3420/api/vault/LOCKED-tok'])
    expect(JSON.parse(r.stdout)).toEqual({ Authorization: `Bearer ${VALUE}` })
  })
  it2('a subfolder of the agent folder is still the agent', async () => {
    mkdirSync(join(AGENT, 'tools', 'x'), { recursive: true })
    const r = await resolveRun('A=LOCKED-1\n', {}, join(AGENT, 'tools', 'x'))
    expect(r.code).toBe(0)
    expect(requests()).toHaveLength(1)
  })
  it2('the approval bot token and SSH keys stay refused before any lookup', async () => {
    const r = await resolveRun('A=telegram-approval-bot\nB=ssh-key-1\n')
    expect(r.code).toBe(4)
    expect(requests()).toEqual([])
  })
})

describe('vault-headers-helper.mjs: the same path', () => {
  it2('200: the Bearer header from the dashboard value; a refused id gives no header', async () => {
    const r = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::LOCKED-tok'], '', AGENT, {})
    expect(JSON.parse(r.stdout)).toEqual({ Authorization: `Bearer ${VALUE}` })
    expect(r.stderr).toBe('')
    const r2 = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::LOCKED-tok'], '', AGENT, { STUB_STATUS: '403' })
    expect(JSON.parse(r2.stdout)).toEqual({})
    expect(r2.stderr).toContain('refused by the dashboard')
    expect(r2.stderr).not.toContain(VALUE)
  })
  it2('outside an agent folder: no header, nothing asked', async () => {
    const r = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::LOCKED-tok'], '', ROOT, {})
    expect(JSON.parse(r.stdout)).toEqual({})
    expect(requests()).toEqual([])
  })
})

// ONE fixed own-key reader rule (decision Klodel (A), review Viktor 60550 and 60558), the same rule as
// scripts/agent-msg.sh read_own_key: every shape below runs against BOTH scripts, each in its own agent folder.
// ok = the key is used (resolve exit 0 with one request, helper gives the header); otherwise exit 5 / no header and
// the dashboard is never asked.
describe('one own-key reader rule, both scripts', () => {
  const KEY2 = 'mvag_' + 'B'.repeat(43)
  const shapes: [string, (f: string) => void, boolean][] = [
    ['k4096', (f) => writeFileSync(f, KEY + ' '.repeat(4096 - KEY.length)), true],
    ['crlf', (f) => writeFileSync(f, KEY + '\r\n'), true],
    ['k4097', (f) => writeFileSync(f, KEY + ' '.repeat(4097 - KEY.length)), false],
    ['empty', (f) => writeFileSync(f, ''), false],
    ['word', (f) => writeFileSync(f, 'not-a-key\n'), false],
    ['lead', (f) => writeFileSync(f, ' ' + KEY + '\n'), false],
    ['nul', (f) => writeFileSync(f, Buffer.concat([Buffer.from(KEY), Buffer.from([0]), Buffer.from('x\n')])), false],
    ['nonascii', (f) => writeFileSync(f, Buffer.concat([Buffer.from(KEY.slice(0, -1)), Buffer.from([0xc3, 0xa9]), Buffer.from('\n')])), false],
    ['two', (f) => writeFileSync(f, KEY + '\n' + KEY2 + '\n'), false],
    ['fifo', (f) => execFileSync('mkfifo', [f]), false],
    ['hlout', (f) => {
      const out = join(ROOT + '-outside', 'k')
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, KEY + '\n')
      linkSync(out, f)
    }, false],
  ]
  for (const [shape, make, ok] of shapes) {
    it2(`${shape}: ${ok ? 'the key is used' : 'exit 5 / no header, nothing asked'}`, async () => {
      const dir = join(ROOT, 'agents', `rule-${shape}`)
      mkdirSync(join(dir, '.claude-config'), { recursive: true })
      make(join(dir, '.claude-config', 'agent-api-key'))
      const r = await resolveRun('A=LOCKED-1\n', {}, dir)
      const h = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::LOCKED-tok'], '', dir, {})
      if (ok) {
        expect(r.code).toBe(0)
        expect(JSON.parse(h.stdout)).toEqual({ Authorization: `Bearer ${VALUE}` })
        expect(requests().map((q) => q.auth)).toEqual([`Bearer ${KEY}`, `Bearer ${KEY}`])
      } else {
        expect(r.code).toBe(5)
        expect(JSON.parse(h.stdout)).toEqual({})
        expect(requests()).toEqual([])
      }
      expect(r.stderr + h.stderr).not.toContain(KEY)
    })
  }
  afterAll(() => rmSync(ROOT + '-outside', { recursive: true, force: true }))
})

// Card e87fea66, security decision (2): in a service key holder's folder neither script ever calls getSecret (the stub
// logs every call to GS_LOG); the positive control is an agent folder, where it is called. The first group needs no
// key file, so it runs under the sandbox profile too; the full dashboard path with the holder's own key is in it2.
describe('service key holder folder: never the master key, only the dashboard', () => {
  const gsCalls = (): string[] => (existsSync(GS_LOG) ? readFileSync(GS_LOG, 'utf8').split('\n').filter(Boolean) : [])
  const fresh = () => { writeFileSync(GS_LOG, ''); writeFileSync(LOG, '') }

  it('the scripts carry the same SERVICE_KEY_AGENTS list as src/web/service-keys.ts', () => {
    for (const f of ['vault-headers-helper.mjs', 'vault-resolve.mjs']) {
      const m = /^const SERVICE_KEY_AGENTS = Object\.freeze\((\[[^\]]*\])\)$/m.exec(readFileSync(join(process.cwd(), 'scripts', f), 'utf8'))
      expect(m, f).not.toBeNull()
      expect(JSON.parse(m![1].replace(/'/g, '"')), f).toEqual([...SERVICE_KEY_AGENTS])
    }
  })
  it('positive control: in an agent folder an open entry is decrypted locally (getSecret called, dashboard not asked)', async () => {
    fresh()
    const h = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::OPEN'], '', AGENT, { GS_LOG })
    expect(JSON.parse(h.stdout)).toEqual({ Authorization: `Bearer local-${VALUE}` })
    const r = await run('vault-resolve.mjs', [], 'A=OPEN\n', AGENT, { GS_LOG })
    expect(r.stdout).toBe(`A=local-${VALUE}\n`)
    expect(gsCalls()).toEqual(['OPEN', 'OPEN'])
    expect(requests()).toEqual([])
  })
  it('holder folder without a key file: getSecret never called, no header, nothing asked, the reason named', async () => {
    fresh()
    const h = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::OPEN'], '', HOLDER, { GS_LOG })
    expect(JSON.parse(h.stdout)).toEqual({})
    expect(h.stderr).toContain('a service key holder never uses the vault master key')
    const r = await run('vault-resolve.mjs', [], 'A=OPEN\n', join(HOLDER, '.claude-config'), { GS_LOG })
    expect(r.code).toBe(5)
    expect(r.stdout).toBe('')
    expect(gsCalls()).toEqual([])
    expect(requests()).toEqual([])
  })
  it('a case variant of the holder folder is a holder too: getSecret never called', async () => {
    const variant = join(ROOT, 'agents', 'Bubek-Mediator')
    mkdirSync(variant, { recursive: true })  // the same folder on a case-insensitive volume, its own folder elsewhere
    fresh()
    const h = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::OPEN'], '', variant, { GS_LOG })
    expect(JSON.parse(h.stdout)).toEqual({})
    const r = await run('vault-resolve.mjs', [], 'A=OPEN\n', variant, { GS_LOG })
    expect(r.stdout).toBe('')
    expect(gsCalls()).toEqual([])
  })
  it2('holder folder with its own key: the value only through the dashboard with that key, getSecret never called', async () => {
    writeFileSync(join(HOLDER, '.claude-config', 'agent-api-key'), KEY + '\n')
    try {
      fresh()
      const h = await run('vault-headers-helper.mjs', ['Authorization=Bearer:::OPEN'], '', HOLDER, { GS_LOG })
      expect(JSON.parse(h.stdout)).toEqual({ Authorization: `Bearer ${VALUE}` })
      const r = await run('vault-resolve.mjs', [], 'A=OPEN\n', HOLDER, { GS_LOG })
      expect(r.stdout).toBe(`A=${VALUE}\n`)
      expect(gsCalls()).toEqual([])
      expect(requests()).toEqual([
        { url: 'http://127.0.0.1:3420/api/vault/OPEN', auth: `Bearer ${KEY}` },
        { url: 'http://127.0.0.1:3420/api/vault/OPEN', auth: `Bearer ${KEY}` },
      ])
    } finally {
      rmSync(join(HOLDER, '.claude-config', 'agent-api-key'), { force: true })
    }
  })
})
