// BUBEKPROBE1212 (card 46c66de0, Klodel 64816; Viktor 64820): the one-time self-pace exception for the BubekAI V1
// proxy probe. Four exact launchctl commands, only for the dave agent, only until 2026-12-13T06:00:00+01:00. Every
// refusal Klodel and Viktor listed has a case here; the plist checks run against real temp files through the
// decision's test-only ops argument, and the real pins are checked against byte-identical fixtures.
import { describe, it, expect, afterAll } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync, linkSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  gateDecision,
  bubekProbeDecision,
  launchdOpsDecision,
  BUBEK_PROBE_OPS,
  BUBEK_PROBE_EXPIRES,
  BUBEK_PROBE_AGENT,
  LAUNCHD_OPS_AGENTS,
  // @ts-expect-error -- plain .mjs hook script, no types
} from '../../scripts/self-pace-gate.mjs'

const DIR = '/Users/klodel/marveen/agents/dave/work/proxy501-1212'
const TRUE = `${DIR}/com.marveen.a5true454.plist`
const PROXY = `${DIR}/com.marveen.a5proxy501.plist`
const C1 = `/bin/launchctl bootstrap user/454 ${TRUE}`
const C2 = '/bin/launchctl bootout user/454/com.marveen.a5true454'
const C3 = `/bin/launchctl bootstrap user/501 ${PROXY}`
const C4 = '/bin/launchctl bootout user/501/com.marveen.a5proxy501'
const EXP = Date.parse('2026-12-13T06:00:00+01:00')
const BEFORE = EXP - 60_000
const dave = { configDirAgent: 'dave', agent: null, uid: 501, now: BEFORE }
// A direct bubekProbeDecision call carries the raw command the gate would pass (Viktor 64833 raw match).
const raw = (c: string, o: Record<string, unknown> = dave) => ({ ...o, rawCommand: c })
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name))
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

const tmp = mkdtempSync(join(tmpdir(), 'bubek-probe-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

// The same four-entry shape as BUBEK_PROBE_OPS, pointing at temp copies of the fixtures.
function tempOps(dir: string) {
  const t = join(dir, 'com.marveen.a5true454.plist')
  const p = join(dir, 'com.marveen.a5proxy501.plist')
  writeFileSync(t, fixture('com.marveen.a5true454.plist'))
  writeFileSync(p, fixture('com.marveen.a5proxy501.plist'))
  const ops = BUBEK_PROBE_OPS.map((o: Record<string, string>) => {
    if (o.sub !== 'bootstrap') return o
    const path = o.plist === TRUE ? t : p
    return { ...o, plist: path, cmd: o.cmd.replace(o.plist, path) }
  })
  return { ops, t, p, c1: `/bin/launchctl bootstrap user/454 ${t}`, c3: `/bin/launchctl bootstrap user/501 ${p}` }
}

describe('the pins', () => {
  it('exactly four ops, the reviewed commands byte for byte', () => {
    expect(BUBEK_PROBE_OPS.map((o: { cmd: string }) => o.cmd)).toEqual([C1, C2, C3, C4])
  })
  it('the expiry is the fixed instant with an explicit offset', () => {
    expect(BUBEK_PROBE_EXPIRES).toBe('2026-12-13T06:00:00+01:00')
    expect(Date.parse(BUBEK_PROBE_EXPIRES)).toBe(EXP)
  })
  it('the fixtures are byte-identical to the pinned plists', () => {
    expect(sha(fixture('com.marveen.a5true454.plist'))).toBe(BUBEK_PROBE_OPS[0].sha256)
    expect(sha(fixture('com.marveen.a5proxy501.plist'))).toBe(BUBEK_PROBE_OPS[2].sha256)
    expect(BUBEK_PROBE_OPS[0].plist).toBe(TRUE)
    expect(BUBEK_PROBE_OPS[2].plist).toBe(PROXY)
  })
  it('the true-plist runs /usr/bin/true and nothing else; both are Background, no UserName', () => {
    const t = fixture('com.marveen.a5true454.plist').toString()
    expect(t.match(/<string>[^<]*<\/string>/g)).toEqual([
      '<string>com.marveen.a5true454</string>', '<string>/usr/bin/true</string>', '<string>/</string>', '<string>Background</string>'])
    const p = fixture('com.marveen.a5proxy501.plist').toString()
    for (const body of [t, p]) {
      expect(body).toContain('<key>LimitLoadToSessionType</key>')
      expect(body).not.toContain('UserName')
    }
  })
  it('dave is not given the generic launchd exception', () => {
    expect(BUBEK_PROBE_AGENT).toBe('dave')
    expect(LAUNCHD_OPS_AGENTS.has('dave')).toBe(false)
  })
})

describe('allowed: the four commands for dave before the expiry', () => {
  it('both bootouts pass through the whole gate', () => {
    for (const c of [C2, C4]) {
      const r = gateDecision('Bash', { command: c }, dave)
      expect(r.deny, c).toBe(false)
      expect(r.launchdOps?.[0]?.sub).toBe('probe-bootout')
    }
  })
  it('both bootstraps pass on the pinned bytes at a single-link regular file', () => {
    const { ops, c1, c3 } = tempOps(mkdtempSync(join(tmp, 'ok-')))
    // plist_sha256 in the entry feeds the launchd-ops log line (Viktor 64833 A04).
    expect(bubekProbeDecision(c1, raw(c1), ops)).toEqual({ allowed: true, entry: { sub: 'probe-bootstrap', label: 'user/454/com.marveen.a5true454', plist_sha256: BUBEK_PROBE_OPS[0].sha256 } })
    expect(bubekProbeDecision(c3, raw(c3), ops)).toEqual({ allowed: true, entry: { sub: 'probe-bootstrap', label: 'user/501/com.marveen.a5proxy501', plist_sha256: BUBEK_PROBE_OPS[2].sha256 } })
  })
  it('a given --agent dave is accepted too', () => {
    expect(gateDecision('Bash', { command: C2 }, { ...dave, agent: 'dave' }).deny).toBe(false)
  })
})

describe('refused (Klodel 64816, Viktor 64820)', () => {
  it('another agent, by config dir', () => {
    for (const a of ['pulzus', 'kernel', 'viktor', null]) {
      expect(gateDecision('Bash', { command: C2 }, { ...dave, configDirAgent: a }).deny, String(a)).toBe(true)
    }
  })
  it('an --agent that is not dave next to the dave config dir', () => {
    expect(gateDecision('Bash', { command: C2 }, { ...dave, agent: 'pulzus' }).deny).toBe(true)
  })
  it('another uid or none', () => {
    for (const uid of [454, 0, 502, null]) expect(gateDecision('Bash', { command: C2 }, { ...dave, uid }).deny, String(uid)).toBe(true)
  })
  it('at and after the expiry (injected clock), and a missing expiry parse', () => {
    for (const now of [EXP, EXP + 1, EXP + 86_400_000]) {
      expect(gateDecision('Bash', { command: C2 }, { ...dave, now }).deny, String(now)).toBe(true)
    }
    expect(gateDecision('Bash', { command: C2 }, { ...dave, now: EXP - 1 }).deny).toBe(false)
  })
  it('the real clock is past the expiry or before it, never a crash', () => {
    const { now: _drop, ...noClock } = dave
    const r = gateDecision('Bash', { command: C2 }, noClock)
    expect(r.deny).toBe(Date.now() >= EXP)
  })
  it('another plist content (sha) at the pinned path shape', () => {
    const { ops, t, c1 } = tempOps(mkdtempSync(join(tmp, 'sha-')))
    writeFileSync(t, fixture('com.marveen.a5true454.plist').toString().replace('/usr/bin/true', '/usr/bin/false'))
    expect(bubekProbeDecision(c1, raw(c1), ops).allowed).toBe(false)
  })
  it('the pinned path as a symlink to the pinned bytes', () => {
    const d = mkdtempSync(join(tmp, 'link-'))
    const { ops, t, c1 } = tempOps(d)
    const real = join(d, 'real.plist')
    copyFileSync(t, real)
    rmSync(t)
    symlinkSync(real, t)
    expect(bubekProbeDecision(c1, raw(c1), ops).allowed).toBe(false)
  })
  it('the pinned path with a second hard link', () => {
    const d = mkdtempSync(join(tmp, 'hard-'))
    const { ops, t, c1 } = tempOps(d)
    linkSync(t, join(d, 'second.plist'))
    expect(bubekProbeDecision(c1, raw(c1), ops).allowed).toBe(false)
  })
  it('the pinned path missing', () => {
    const d = mkdtempSync(join(tmp, 'gone-'))
    const { ops, t, c1 } = tempOps(d)
    rmSync(t)
    expect(bubekProbeDecision(c1, raw(c1), ops).allowed).toBe(false)
  })
  it('another path with the same bytes', () => {
    const d = mkdtempSync(join(tmp, 'other-'))
    const { ops } = tempOps(d)
    const other = join(d, 'copy.plist')
    writeFileSync(other, fixture('com.marveen.a5true454.plist'))
    expect(bubekProbeDecision(`/bin/launchctl bootstrap user/454 ${other}`, dave, ops)).toBeNull()
    expect(gateDecision('Bash', { command: `/bin/launchctl bootstrap user/454 ${other}` }, dave).deny).toBe(true)
  })
  it('the real pinned path through "..", "//" or "./" spellings', () => {
    for (const p of [`${DIR}/../proxy501-1212/com.marveen.a5true454.plist`, `${DIR}//com.marveen.a5true454.plist`, `${DIR}/./com.marveen.a5true454.plist`]) {
      expect(gateDecision('Bash', { command: `/bin/launchctl bootstrap user/454 ${p}` }, dave).deny, p).toBe(true)
    }
  })
  it('a swapped plist between the two bootstraps (true-plist into user/501, proxy into user/454)', () => {
    expect(gateDecision('Bash', { command: `/bin/launchctl bootstrap user/501 ${TRUE}` }, dave).deny).toBe(true)
    expect(gateDecision('Bash', { command: `/bin/launchctl bootstrap user/454 ${PROXY}` }, dave).deny).toBe(true)
  })
  it('gui/ domain, user/455, another label', () => {
    for (const c of [
      `/bin/launchctl bootstrap gui/501 ${PROXY}`, '/bin/launchctl bootout gui/501/com.marveen.a5proxy501',
      `/bin/launchctl bootstrap user/455 ${TRUE}`, '/bin/launchctl bootout user/455/com.marveen.a5true454',
      '/bin/launchctl bootout user/454/com.marveen.a5proxy501', '/bin/launchctl bootout user/454',
    ]) expect(gateDecision('Bash', { command: c }, dave).deny, c).toBe(true)
  })
  it('submit, load, kickstart, enable, remove, unload', () => {
    for (const c of [
      '/bin/launchctl submit -l com.marveen.a5true454 -- /usr/bin/true', `/bin/launchctl load ${TRUE}`,
      '/bin/launchctl kickstart user/454/com.marveen.a5true454', '/bin/launchctl kickstart -k user/501/com.marveen.a5proxy501',
      '/bin/launchctl enable user/454/com.marveen.a5true454', '/bin/launchctl remove com.marveen.a5true454', `/bin/launchctl unload ${PROXY}`,
    ]) expect(gateDecision('Bash', { command: c }, dave).deny, c).toBe(true)
  })
  it('spelling: no /bin/, upper case, double space, tab, trailing argument', () => {
    for (const c of [
      'launchctl bootout user/454/com.marveen.a5true454', '/bin/launchctl BOOTOUT user/454/com.marveen.a5true454',
      '/bin/Launchctl bootout user/454/com.marveen.a5true454', '/bin/launchctl  bootout user/454/com.marveen.a5true454',
      '/bin/launchctl bootout\tuser/454/com.marveen.a5true454', `${C2} x`, '/bin/launchctl bootout user/454/com.marveen.A5true454',
    ]) expect(gateDecision('Bash', { command: c }, dave).deny, JSON.stringify(c)).toBe(true)
  })
  it('chained or wrapped: the exception holds only for the one whole segment', () => {
    for (const c of [
      `${C2}; true`, `true && ${C2}`, `${C2} | cat`, `env X=1 ${C2}`, `(${C2})`, `bash -c '${C2}'`, `sh -c "${C4}"`,
      `eval '${C2}'`, `cp a b; ${C2}`,
    ]) expect(gateDecision('Bash', { command: c }, dave).deny, c).toBe(true)
  })
  it('the generic launchd path is unchanged for these forms (pulzus gets nothing new)', () => {
    const pulzus = { agent: 'pulzus', configDirAgent: 'pulzus', uid: 501, home: tmp, now: BEFORE }
    for (const c of [C1, C2, C3, C4]) expect(launchdOpsDecision(c, pulzus).allowed, c).toBe(false)
  })
})

describe('raw match and strict types (Viktor 64833)', () => {
  const ALL = [C1, C2, C3, C4]
  it('a trailing separator the segmenter swallows is refused for all four', () => {
    for (const c of ALL) {
      for (const tail of [';', ' &', ' ;', '&', ' ;;', '; ', ' & ']) {
        expect(gateDecision('Bash', { command: c + tail }, dave).deny, JSON.stringify(c + tail)).toBe(true)
      }
    }
  })
  it('the exact command stays allowed, also with trailing spaces or tabs only', () => {
    for (const c of [C2, C4]) {
      for (const tail of ['', ' ', '\t', ' \t ']) {
        expect(gateDecision('Bash', { command: c + tail }, dave).deny, JSON.stringify(c + tail)).toBe(false)
      }
    }
    const { ops, c1, c3 } = tempOps(mkdtempSync(join(tmp, 'tail-')))
    for (const c of [c1, c3]) expect(bubekProbeDecision(c, raw(c + ' \t'), ops).allowed, c).toBe(true)
  })
  it('a trailing CR or LF is refused, as on main (Viktor 64844: regression 0)', () => {
    for (const c of ALL) {
      for (const tail of ['\n', '\r', '\r\n', ' \n', '\t\r']) {
        expect(gateDecision('Bash', { command: c + tail }, dave).deny, JSON.stringify(c + tail)).toBe(true)
        expect(bubekProbeDecision(c, raw(c + tail)), JSON.stringify(c + tail)).toEqual({ allowed: false })
      }
    }
  })
  it('linear time: 200 KB of leading or trailing blanks is decided within 1 s (Viktor 64847)', () => {
    const pad = ' '.repeat(200_000)
    const pulzus = { configDirAgent: 'pulzus', agent: null, uid: 501, now: BEFORE }
    for (const o of [dave, pulzus]) {
      const t0 = Date.now()
      expect(gateDecision('Bash', { command: pad + C2 }, o).deny).toBe(true)
      expect(Date.now() - t0).toBeLessThan(1000)
    }
    const t1 = Date.now()
    expect(gateDecision('Bash', { command: C2 + pad }, dave).deny).toBe(false)
    expect(Date.now() - t1).toBeLessThan(1000)
    const t2 = Date.now()
    expect(bubekProbeDecision(C2, raw(C2 + pad + 'x')).allowed).toBe(false)
    expect(Date.now() - t2).toBeLessThan(1000)
  })
  it('a leading space or any other raw difference is refused', () => {
    for (const c of ALL) expect(gateDecision('Bash', { command: ' ' + c }, dave).deny, c).toBe(true)
    expect(bubekProbeDecision(C2, raw(C2 + ';'))).toEqual({ allowed: false })
    expect(bubekProbeDecision(C2, raw(C4))).toEqual({ allowed: false })
  })
  it('a missing or non-string raw command is refused', () => {
    for (const r of [undefined, null, 1, [C2], { toString: () => C2 }]) {
      expect(bubekProbeDecision(C2, { ...dave, rawCommand: r }), String(r)).toEqual({ allowed: false })
    }
    expect(bubekProbeDecision(C2, dave)).toEqual({ allowed: false })
  })
  it('a caller-supplied rawCommand cannot stand in for the tool input', () => {
    expect(gateDecision('Bash', { command: `${C2};` }, { ...dave, rawCommand: C2 }).deny).toBe(true)
  })
  it('uid: only the integer 501 (no coercion)', () => {
    for (const uid of ['501', [501], BigInt(501), { valueOf: () => 501, toString: () => '501' }, 501.5, NaN]) {
      expect(gateDecision('Bash', { command: C2 }, { ...dave, uid }).deny, String(uid)).toBe(true)
      expect(bubekProbeDecision(C2, raw(C2, { ...dave, uid })), String(uid)).toEqual({ allowed: false })
    }
  })
  it('now: a string, bigint, Date, null or non-finite number is refused, after and before the expiry', () => {
    for (const t of [EXP + 1, BEFORE]) {
      for (const now of [String(t), BigInt(t), new Date(t), null, NaN, Infinity, -Infinity]) {
        expect(gateDecision('Bash', { command: C2 }, { ...dave, now }).deny, `${typeof now} ${String(now)}`).toBe(true)
      }
    }
  })
})
