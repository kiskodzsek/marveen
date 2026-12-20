// Card 21c1ad5e (P0): bot.pid sits in the agent's own channel folder, which a sandboxed agent can write. Before the
// fix, the dashboard reaped whatever pid it named, with no runtime check, at every agent start -- so an agent could
// make the next restart SIGTERM/SIGKILL any process of the user's (the dashboard, a guard, another agent's poller).
// Now a bot.pid pid is a candidate only when its own environment carries <PROVIDER>_STATE_DIR=<this chanDir> exactly.
//
// Real processes against a fake tmux (the pattern of channel-poller-reap-live-pane.test.ts); a real tmux server is
// never touched. The forged victims are JS runtimes on purpose: a runtime check alone would let them through.
import { describe, it, expect, afterAll } from 'vitest'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { confirmBotPid, reapChannelOrphans } from '../web/channel-poller-reap.js'
import { channelStateDir } from '../channel-provider.js'

const tmp = mkdtempSync(join(tmpdir(), 'reap-botpid-'))
const agentDir = join(tmp, 'agent')
const otherAgentDir = join(tmp, 'other')
const chanDir = channelStateDir('telegram', agentDir)
const otherChanDir = channelStateDir('telegram', otherAgentDir)
mkdirSync(chanDir, { recursive: true })
mkdirSync(otherChanDir, { recursive: true })
const fakeTmux = join(tmp, 'fake-tmux')
writeFileSync(fakeTmux, '#!/bin/sh\necho 4242\n') // one unrelated pane; server pid 4242
chmodSync(fakeTmux, 0o755)
const kids: number[] = []

function nodeProc(env: Record<string, string>): number {
  const base = { ...process.env }
  delete base.TELEGRAM_STATE_DIR
  const p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)'], { detached: true, stdio: 'ignore', env: { ...base, ...env } })
  p.unref()
  kids.push(p.pid!)
  return p.pid!
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

afterAll(() => {
  for (const k of kids) { try { process.kill(k, 'SIGKILL') } catch { /* gone */ } }
  rmSync(tmp, { recursive: true, force: true })
})

describe('confirmBotPid (pure)', () => {
  const V = 'TELEGRAM_STATE_DIR'
  const row = (pid: number | string, env: string) => `${pid} ??  S  0:00.01 node server.ts HOME=/h ${env} PATH=/usr/bin`
  it('keeps the pid when its own row carries the exact state-dir token', () => {
    expect(confirmBotPid(70, row(70, `${V}=/a/chan`), V, '/a/chan')).toBe(70)
    expect(confirmBotPid(70, `${row(70, '')}\n70 ?? S 0:00 x ${V}=/a/chan`, V, '/a/chan')).toBe(null) // first row of the pid decides
    expect(confirmBotPid(70, `70 ?? S 0:00 node x ${V}=/a/chan`, V, '/a/chan')).toBe(70) // token at the end of the row
  })
  it('drops it otherwise', () => {
    expect(confirmBotPid(70, row(70, ''), V, '/a/chan')).toBe(null) // no state dir
    expect(confirmBotPid(70, row(70, `${V}=/a/chan-x`), V, '/a/chan')).toBe(null) // a longer path is not this dir
    expect(confirmBotPid(70, row(70, `${V}=/b/chan`), V, '/a/chan')).toBe(null) // another agent's dir
    expect(confirmBotPid(70, row(70, `SLACK_STATE_DIR=/a/chan`), V, '/a/chan')).toBe(null) // another provider's var
    expect(confirmBotPid(70, row(71, `${V}=/a/chan`), V, '/a/chan')).toBe(null) // another pid carries it
    expect(confirmBotPid(70, row(170, `${V}=/a/chan`), V, '/a/chan')).toBe(null) // pid prefix is not the pid
    expect(confirmBotPid(70, null, V, '/a/chan')).toBe(null) // ps failed: nothing confirmed
    // the pid is matched as text, and only a safe integer above 1 is taken
    expect(confirmBotPid(123, row('0123', `${V}=/a/chan`), V, '/a/chan')).toBe(null) // leading zero
    expect(confirmBotPid(123, row('000123', `${V}=/a/chan`), V, '/a/chan')).toBe(null) // padded
    expect(confirmBotPid(2 ** 53 + 1, row('9007199254740992', `${V}=/a/chan`), V, '/a/chan')).toBe(null) // unsafe integer
    expect(confirmBotPid(0, row(0, `${V}=/a/chan`), V, '/a/chan')).toBe(null) // pid 0: the caller's process group
    expect(confirmBotPid(0, row('00000', `${V}=/a/chan`), V, '/a/chan')).toBe(null)
    expect(confirmBotPid(1, row(1, `${V}=/a/chan`), V, '/a/chan')).toBe(null) // launchd
    expect(confirmBotPid(70.5, row(70, `${V}=/a/chan`), V, '/a/chan')).toBe(null) // not an integer
    expect(confirmBotPid(null, row(70, `${V}=/a/chan`), V, '/a/chan')).toBe(null)
    // only an ASCII space or a tab ends the token: a control or Unicode space character after it is part of it
    for (const c of ['\u00a0', '\u3000', '\u2028', '\ufeff', '\r', '\v', '\f']) {
      expect(confirmBotPid(70, row(70, `${V}=/a/chan${c}X`), V, '/a/chan')).toBe(null)
      expect(confirmBotPid(70, `70 ?? S 0:00 node x ${V}=/a/chan${c}`, V, '/a/chan')).toBe(null)
    }
    expect(confirmBotPid(70, `70 ?? S 0:00 node x\t${V}=/a/chan\tPATH=/usr/bin`, V, '/a/chan')).toBe(70) // tab separates
  })
})

// The live cases below need /bin/ps; inside an agent sandbox it is refused and the reap stops at its fail-safe, so
// they pass there without proving anything. This source check holds in every environment: the reap's bot.pid
// candidate is the confirmed one, never the raw file value.
describe('reapChannelOrphans takes bot.pid only through confirmBotPid (source)', () => {
  it('the reap assigns fromBotPid from confirmBotPid and nowhere else', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../web/channel-poller-reap.ts'), 'utf-8')
    const body = src.slice(src.indexOf('export function reapChannelOrphans('))
    const fn = body.slice(0, body.indexOf('\n}\n'))
    expect(fn.match(/const fromBotPid = [^\n]*/g)).toEqual(['const fromBotPid = confirmBotPid(botPidRaw, psOut, envVar, chanDir)'])
    expect(fn).not.toMatch(/fromBotPid\s*=\s*readBotPid/)
  })
})

describe('reapChannelOrphans with a forged bot.pid (live)', () => {
  it('control: a poller carrying this state dir is still reaped through bot.pid', async () => {
    const c = nodeProc({ TELEGRAM_STATE_DIR: chanDir }); await sleep(200)
    writeFileSync(join(chanDir, 'bot.pid'), String(c))
    const r = reapChannelOrphans('telegram', agentDir, { tmuxPath: fakeTmux })
    await sleep(800)
    expect(r.reaped).toContain(c)
    expect(alive(c)).toBe(false)
  })

  const forged: Array<[string, Record<string, string>]> = [
    ['a node process without any state dir (the dashboard, a guard)', {}],
    ["another agent's poller (its own state dir)", { TELEGRAM_STATE_DIR: otherChanDir }],
    ['a process whose state dir only starts with this one', { TELEGRAM_STATE_DIR: `${chanDir}-x` }],
    ["another provider's state dir with this path", { SLACK_STATE_DIR: chanDir }],
  ]
  for (const [what, env] of forged) {
    it(`never kills ${what}`, async () => {
      const v = nodeProc(env); await sleep(200)
      writeFileSync(join(chanDir, 'bot.pid'), String(v))
      const r = reapChannelOrphans('telegram', agentDir, { tmuxPath: fakeTmux })
      await sleep(800)
      expect(r.reaped).not.toContain(v)
      expect(r.source.fromBotPid).toBe(null)
      expect(alive(v)).toBe(true)
    })
  }
})
