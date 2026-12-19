// Card f85c23e4 (measured 2026-12-18, store/dashboard.log and the agent's transcript):
// await-handoff lived only in memory. Kernel got its handoff request at 71 % (21:41:30),
// the dashboard restarted 8 s later, and the CLI's own auto-compact (21:44:28, 369 577 ->
// 37 538 tokens) dropped the measured context to 25 %. The new runner, back at 'idle', read
// "below threshold" on every sweep, and the agent, told to stop and wait for its restart,
// waited for 30 minutes (Viktor the same day: 35 minutes, after a bg-deferred-release).
//
// The fix: the await-handoff state is persisted (store/context-guard-pending-handoff.json),
// tied to the pane process it was requested from, and restored at runner start; the fast
// round then restarts the agent once its handoff is written and the pane is idle. Another
// pane process (the agent was restarted meanwhile), a malformed entry or one older than
// PENDING_HANDOFF_MAX_AGE_MS: dropped.
import { describe, it, expect, vi, afterAll, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, symlinkSync, lstatSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const SANDBOX = mkdtempSync(join(tmpdir(), 'cghp-'))
mkdirSync(join(SANDBOX, 'store'), { recursive: true })
mkdirSync(join(SANDBOX, 'agents', 'dave'), { recursive: true })
afterAll(() => rmSync(SANDBOX, { recursive: true, force: true }))
const STORE_FILE = join(SANDBOX, 'store', 'context-guard-pending-handoff.json')
const HANDOFF = join(SANDBOX, 'agents', 'dave', 'HANDOFF.md')
const RESUME_FILE = join(SANDBOX, 'store', 'context-guard-pending-resume.json')
const LIMIT = 500_000

// What the mocks answer; changed by the tests.
const world = { key: '1795200000:4242' as string | null, pane: '', tokens: 0, guardOff: false }
const info = vi.fn()
const restartAgentProcess = vi.fn(async () => ({ ok: true }))
const sendSystemDirective = vi.fn(async () => 'sent')

vi.mock('../config.js', async (orig) => {
  const actual = await orig<typeof import('../config.js')>()
  return { ...actual, MAIN_AGENT_ID: 'marveen', PROJECT_ROOT: SANDBOX, STORE_DIR: join(SANDBOX, 'store') }
})
vi.mock('../logger.js', () => ({
  logger: { info: (...a: unknown[]) => info(...a), warn: (...a: unknown[]) => info(...a), debug: vi.fn(), error: (...a: unknown[]) => info(...a) },
}))
vi.mock('../db.js', () => ({ createAgentMessage: vi.fn() }))
vi.mock('../notify.js', () => ({ notifyChannel: vi.fn() }))
vi.mock('../web/channel-monitor.js', () => ({
  hardRestartMarveenChannels: vi.fn(() => ({ ok: true })),
  lastMainRespawnAt: () => null,
  MARVEEN_POST_RESPAWN_GRACE_MS: 0,
  markAgentRestartPending: vi.fn(),
}))
vi.mock('../web/stuck-tool-call-watcher.js', () => ({ shouldDeferForRecentRespawn: () => false }))
vi.mock('../web/agent-config.js', async (orig) => {
  const actual = await orig<typeof import('../web/agent-config.js')>()
  return {
    ...actual,
    listAgentNames: () => ['dave'],
    listAllAgentNames: () => ['dave'],
    agentDir: (n: string) => join(SANDBOX, 'agents', n),
    readAgentModel: () => null,
    readAgentRemoteHost: () => null,
    readAgentClaudePlan: () => null,
  }
})
vi.mock('../web/context-guard-store.js', async () => {
  const { DEFAULT_CONTEXT_GUARD } = await import('../context-guard.js')
  return {
    readContextGuardConfig: () => (world.guardOff
      ? { ...DEFAULT_CONTEXT_GUARD, enabled: false, saturationRestart: false, idleFlushEnabled: false, dailyHandoffEnabled: false }
      : { ...DEFAULT_CONTEXT_GUARD, enabled: true, actPct: 0.7, limitTokens: LIMIT }),
  }
})
vi.mock('../web/active-model.js', async (orig) => {
  const actual = await orig<typeof import('../web/active-model.js')>()
  return {
    ...actual,
    readContextTokensFromProjectDir: () => world.tokens,
    readActiveModelFromProjectDir: () => null,
    readTranscriptMtimeFromProjectDir: () => null,
  }
})
vi.mock('../web/system-directive.js', () => ({ sendSystemDirective: (...a: unknown[]) => sendSystemDirective(...(a as [])) }))
vi.mock('../web/agent-process.js', () => ({
  clearFeedbackModalAndRecheck: () => false,
  agentRunState: (n: string) => (n === 'dave' ? 'running' : 'stopped'),
  agentSessionName: (n: string) => `agent-${n}`,
  restartAgentProcess: (...a: unknown[]) => restartAgentProcess(...(a as [])),
  capturePane: (s: string) => (s === 'agent-dave' ? world.pane : null),
  paneInstanceKey: (s: string) => (s === 'agent-dave' ? world.key : null),
  sendPromptToSession: vi.fn(),
  isSessionReadyForPrompt: async () => false,
  noteSaturationBannerUntrusted: vi.fn(),
  clearSaturationBannerOverride: vi.fn(),
}))

type Runner = typeof import('../web/context-guard-runner.js')
const first = await import('../web/context-guard-runner.js') as Runner
const { pendingHandoffRestore, PENDING_HANDOFF_MAX_AGE_MS, INTERVAL_MS, FAST_INTERVAL_MS } = first
const { INITIAL_GUARD_STATE } = await import('../context-guard.js')

const SEP = '─'.repeat(100)
const IDLE = ['⏺ Kész.', '', `${SEP} Dave ─`, '❯ ', SEP, '  ⏵⏵ bypass permissions on (shift+tab to cycle)'].join('\n')

const KEY = '1795200000:4242'
const NOW = 2_000_000_000_000
const state = (o: Record<string, unknown> = {}) => ({
  phase: 'await-handoff', handoffMtimeAtRequest: null, deadlineMs: NOW + 20 * 60_000, staleRefreshCount: 0,
  requestReason: 'act threshold (71% >= 70%)', requestUnconfirmed: false, handoffResendCount: 0,
  bgReleased: false, bgRestopSent: false, bgRefreshSent: false, ...o,
})
const entry = (o: Record<string, unknown> = {}, s: Record<string, unknown> = {}) =>
  ({ key: KEY, savedMs: NOW - 60_000, state: state(s), ...o })

describe('pendingHandoffRestore (pure)', () => {
  it('the same pane process, a recent entry: the await-handoff comes back with its fields', () => {
    const r = pendingHandoffRestore(entry({}, { bgReleased: true, handoffMtimeAtRequest: NOW - 5_000, handoffResendCount: 1 }), KEY, NOW)
    expect(r).toEqual({
      ...INITIAL_GUARD_STATE, phase: 'await-handoff', handoffMtimeAtRequest: NOW - 5_000, deadlineMs: NOW + 20 * 60_000,
      staleRefreshCount: 0, requestReason: 'act threshold (71% >= 70%)', requestUnconfirmed: false, handoffResendCount: 1,
      bgReleased: true, bgRestopSent: false, bgRefreshSent: false,
    })
  })
  it('a deadline already passed is kept (a busy pane defers past it, and that wait must survive)', () => {
    expect(pendingHandoffRestore(entry({}, { deadlineMs: NOW - 60 * 60_000 }), KEY, NOW)?.deadlineMs).toBe(NOW - 60 * 60_000)
  })
  it('another pane process or none read: dropped', () => {
    expect(pendingHandoffRestore(entry(), '1795200000:4243', NOW)).toBeNull()
    expect(pendingHandoffRestore(entry(), null, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({ key: undefined }), KEY, NOW)).toBeNull()
  })
  it('the age bound: at it restored, past it dropped; an entry from the future dropped', () => {
    expect(PENDING_HANDOFF_MAX_AGE_MS).toBe(24 * 60 * 60_000)
    expect(pendingHandoffRestore(entry({ savedMs: NOW - PENDING_HANDOFF_MAX_AGE_MS }), KEY, NOW)).not.toBeNull()
    expect(pendingHandoffRestore(entry({ savedMs: NOW - PENDING_HANDOFF_MAX_AGE_MS - 1 }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({ savedMs: NOW + 1 }), KEY, NOW)).toBeNull()
  })
  it('malformed entries and fields: dropped', () => {
    expect(pendingHandoffRestore(null, KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore([entry()], KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({ savedMs: '1' }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({ state: null }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({}, { phase: 'await-ready' }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({}, { deadlineMs: 0 }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({}, { deadlineMs: Number.NaN }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({}, { deadlineMs: '9' }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({}, { handoffMtimeAtRequest: 'x' }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({}, { staleRefreshCount: undefined }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({}, { bgReleased: 'yes' }), KEY, NOW)).toBeNull()
    expect(pendingHandoffRestore(entry({}, { requestReason: 7 }), KEY, NOW)).toBeNull()
  })
  // Viktor 70232: one rule per field. Only undefined is "absent" (where a field may be absent);
  // null only where the GuardState field is nullable; every other type drops the entry.
  const BAD: Array<[string, unknown]> = [['null', null], ['string', '1'], ['boolean', true], ['object', {}], ['array', []], ['Infinity (JSON 1e999)', Infinity], ['NaN', Number.NaN]]
  const FIELDS: Array<{ field: string; absent: 'drop' | 'ok'; nullOk: boolean; kind: 'num' | 'flag' | 'str' }> = [
    { field: 'deadlineMs', absent: 'drop', nullOk: false, kind: 'num' },
    { field: 'handoffMtimeAtRequest', absent: 'drop', nullOk: true, kind: 'num' },
    { field: 'staleRefreshCount', absent: 'drop', nullOk: false, kind: 'num' },
    { field: 'handoffResendCount', absent: 'ok', nullOk: false, kind: 'num' },
    { field: 'requestReason', absent: 'ok', nullOk: true, kind: 'str' },
    { field: 'requestUnconfirmed', absent: 'ok', nullOk: false, kind: 'flag' },
    { field: 'bgReleased', absent: 'ok', nullOk: false, kind: 'flag' },
    { field: 'bgRestopSent', absent: 'ok', nullOk: false, kind: 'flag' },
    { field: 'bgRefreshSent', absent: 'ok', nullOk: false, kind: 'flag' },
  ]
  for (const f of FIELDS) {
    it(`field type axis: ${f.field} (absent ${f.absent}, null ${f.nullOk ? 'ok' : 'drop'}, other types drop)`, () => {
      const withField = (v: unknown) => {
        const e = entry()
        if (v === undefined) delete (e.state as Record<string, unknown>)[f.field]
        else (e.state as Record<string, unknown>)[f.field] = v
        return pendingHandoffRestore(JSON.parse(JSON.stringify(e, (_k, x) => (typeof x === 'number' && !Number.isFinite(x) ? `__${x}` : x)), (_k, x) => (x === '__Infinity' ? Infinity : x === '__NaN' ? Number.NaN : x)), KEY, NOW)
      }
      expect(withField(undefined) === null).toBe(f.absent === 'drop')
      for (const [label, v] of BAD) {
        const accepted = (label === 'null' && f.nullOk) || (label === 'string' && f.kind === 'str') || (label === 'boolean' && f.kind === 'flag')
        expect([label, withField(v) !== null]).toEqual([label, accepted])
      }
    })
  }
  it('a non-finite clock (nowMs NaN or Infinity) restores nothing', () => {
    expect(pendingHandoffRestore(entry(), KEY, NOW)).not.toBeNull()
    expect(pendingHandoffRestore(entry(), KEY, Number.NaN)).toBeNull()
    expect(pendingHandoffRestore(entry(), KEY, Infinity)).toBeNull()
    expect(pendingHandoffRestore(entry(), KEY, -Infinity)).toBeNull()
  })
  it('the JSON text 1e999 (Infinity) in deadlineMs or savedMs drops the entry', () => {
    const text = JSON.stringify(entry()).replace(/"deadlineMs":\d+/, '"deadlineMs":1e999')
    expect(text).toContain('1e999')
    expect(pendingHandoffRestore(JSON.parse(text), KEY, NOW)).toBeNull()
    const text2 = JSON.stringify(entry()).replace(/"savedMs":\d+/, '"savedMs":1e999')
    expect(pendingHandoffRestore(JSON.parse(text2), KEY, NOW)).toBeNull()
  })
  it('a negative or fractional count is clamped, not trusted; a foreign field is not carried', () => {
    const r = pendingHandoffRestore(entry({}, { staleRefreshCount: -2, handoffResendCount: 1.9, cooldownUntilMs: NOW + 1, saturatedStreak: 9 }), KEY, NOW)
    expect(r?.staleRefreshCount).toBe(0)
    expect(r?.handoffResendCount).toBe(1)
    expect(r?.cooldownUntilMs).toBe(0)
    expect(r?.saturatedStreak).toBe(0)
  })
})

// The runner end to end, the measured case: a request at 71 %, the dashboard restarts,
// the CLI compacts to 25 %, the handoff is written and the pane is idle.
describe('await-handoff across a dashboard restart (runner, fake timers)', () => {
  const T0 = NOW
  const INITIAL_DELAY_MS = 270_000
  beforeEach(() => {
    rmSync(STORE_FILE, { force: true })
    rmSync(HANDOFF, { force: true })
    info.mockClear()
    restartAgentProcess.mockClear()
    sendSystemDirective.mockClear()
    world.key = KEY
    world.guardOff = false
    rmSync(RESUME_FILE, { force: true })
    world.pane = IDLE
    world.tokens = Math.round(0.71 * LIMIT)
  })
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })
  const stored = () => JSON.parse(readFileSync(STORE_FILE, 'utf-8')) as Record<string, { key: string; state: Record<string, unknown> }>
  const logged = (msg: string) => info.mock.calls.some((c) => c[1] === msg)
  async function freshRunner(): Promise<Runner> {
    vi.resetModules()
    return await import('../web/context-guard-runner.js') as Runner
  }
  async function startAt(r: Runner, startMs: number, runMs: number): Promise<void> {
    vi.clearAllTimers()
    vi.setSystemTime(startMs)
    r.startContextGuardRunner()
    await vi.advanceTimersByTimeAsync(runMs)
  }
  /** The first runner asks for the handoff; the agent writes it; the CLI compacts. */
  async function requestThenCompact(): Promise<void> {
    vi.useFakeTimers({ now: T0 })
    await startAt(await freshRunner(), T0, INITIAL_DELAY_MS)
    expect(sendSystemDirective).toHaveBeenCalledTimes(1)
    writeFileSync(HANDOFF, '# HANDOFF\n')
    const t = new Date(Date.now()) // the fake clock: the write comes after the request
    utimesSync(HANDOFF, t, t)
    world.tokens = Math.round(0.25 * LIMIT)
  }

  it("the request is persisted with the pane key", async () => {
    vi.useFakeTimers({ now: T0 })
    await startAt(await freshRunner(), T0, INITIAL_DELAY_MS)
    expect(stored().dave).toMatchObject({ key: KEY, state: { phase: 'await-handoff', requestReason: 'act threshold (71% >= 70%)' } })
  })

  it('restored after the restart: the promised restart comes within the fast rounds, then the entry is gone', async () => {
    await requestThenCompact()
    const r2 = await freshRunner()
    info.mockClear()
    // the dashboard restarts 8 s after the request (as measured), runs 2 minutes
    await startAt(r2, Date.now() + 8_000, 2 * 60_000)
    expect(logged('context-guard: pending handoffs restored after a dashboard restart')).toBe(true)
    expect(restartAgentProcess).toHaveBeenCalledTimes(1)
    expect(existsSync(STORE_FILE) && stored().dave !== undefined).toBe(false)
  })

  it('control: without the stored file (main) the new runner reads "below threshold" and never restarts', async () => {
    await requestThenCompact()
    rmSync(STORE_FILE, { force: true })
    const r2 = await freshRunner()
    await startAt(r2, Date.now() + 8_000, INITIAL_DELAY_MS + 6 * INTERVAL_MS)
    expect(restartAgentProcess).not.toHaveBeenCalled()
    expect(sendSystemDirective).toHaveBeenCalledTimes(1) // only the first runner's request
  })

  it('another pane process after the restart (the agent was restarted meanwhile): dropped, no restart', async () => {
    await requestThenCompact()
    world.key = '1795209999:5151'
    const r2 = await freshRunner()
    await startAt(r2, Date.now() + 8_000, INITIAL_DELAY_MS + 2 * INTERVAL_MS)
    expect(restartAgentProcess).not.toHaveBeenCalled()
    expect(existsSync(STORE_FILE) && stored().dave !== undefined).toBe(false)
  })

  it('restored while the handoff is not written yet: no restart before it (the fast round waits for it)', async () => {
    vi.useFakeTimers({ now: T0 })
    await startAt(await freshRunner(), T0, INITIAL_DELAY_MS)
    const r2 = await freshRunner()
    await startAt(r2, Date.now() + 8_000, 10 * FAST_INTERVAL_MS)
    expect(restartAgentProcess).not.toHaveBeenCalled()
    expect(stored().dave).toMatchObject({ key: KEY, state: { phase: 'await-handoff' } })
  })

  it('a request while tmux gives no pane key is never persisted', async () => {
    world.key = null
    vi.useFakeTimers({ now: T0 })
    await startAt(await freshRunner(), T0, INITIAL_DELAY_MS)
    expect(sendSystemDirective).toHaveBeenCalledTimes(1)
    expect(existsSync(STORE_FILE) && stored().dave !== undefined).toBe(false)
  })

  it('the pane key is read once per sequence: a key change mid-sequence does not rewrite the stored key', async () => {
    vi.useFakeTimers({ now: T0 })
    const r = await freshRunner()
    await startAt(r, T0, INITIAL_DELAY_MS)
    expect(stored().dave.key).toBe(KEY)
    world.key = '1795209999:5151'
    // the next sweeps keep dave in await-handoff (no handoff written, still over the threshold)
    await vi.advanceTimersByTimeAsync(2 * INTERVAL_MS)
    expect(stored().dave).toMatchObject({ key: KEY, state: { phase: 'await-handoff' } })
  })

  it('the guard switched off: the disabled path removes the entry', async () => {
    vi.useFakeTimers({ now: T0 })
    const r = await freshRunner()
    await startAt(r, T0, INITIAL_DELAY_MS)
    expect(stored().dave).toBeDefined()
    world.guardOff = true
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(stored().dave).toBeUndefined()
  })

  it('an agent the pending resumes already restored is not overwritten: its handoff entry is dropped', async () => {
    await requestThenCompact()
    const now = Date.now() + 8_000
    writeFileSync(RESUME_FILE, JSON.stringify({ dave: { restartedAtMs: now - 1_000, deadlineMs: now + 60_000, handoffStaleMinutes: null } }))
    const r2 = await freshRunner()
    info.mockClear()
    vi.clearAllTimers()
    vi.setSystemTime(now)
    r2.startContextGuardRunner()
    const call = info.mock.calls.find((c) => c[1] === 'context-guard: pending handoffs restored after a dashboard restart')
    expect(call?.[0]).toEqual({ restored: [], dropped: ['dave'] })
    expect(stored().dave).toBeUndefined()
  })

  it('an array-shaped file is read as empty: nothing restored, the start does not break', async () => {
    writeFileSync(STORE_FILE, JSON.stringify([{ dave: { key: KEY } }]))
    vi.useFakeTimers({ now: T0 })
    const r = await freshRunner()
    info.mockClear()
    await startAt(r, T0, FAST_INTERVAL_MS)
    expect(logged('context-guard: pending handoffs restored after a dashboard restart')).toBe(false)
    expect(restartAgentProcess).not.toHaveBeenCalled()
  })

  it('a link planted at a tmp path is not followed; a garbage file does not break the start', async () => {
    const victim = join(SANDBOX, 'victim.txt')
    writeFileSync(victim, 'untouched')
    const planted = `${STORE_FILE}.tmp`
    symlinkSync(victim, planted)
    try {
      vi.useFakeTimers({ now: T0 })
      await startAt(await freshRunner(), T0, INITIAL_DELAY_MS)
      expect(readFileSync(victim, 'utf-8')).toBe('untouched')
      expect(lstatSync(STORE_FILE).isSymbolicLink()).toBe(false)
    } finally {
      rmSync(planted, { force: true })
      rmSync(victim, { force: true })
    }
    writeFileSync(STORE_FILE, '{not json')
    const r2 = await freshRunner()
    await startAt(r2, Date.now() + 8_000, FAST_INTERVAL_MS)
    expect(restartAgentProcess).not.toHaveBeenCalled()
  })
})
