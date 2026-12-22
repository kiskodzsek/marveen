// GUARDHOLD1013: while the hard context-guard waits for a handoff
// (await-handoff), the router keeps new inter-agent messages PENDING so the
// agent's pane can go idle and the restart can happen. Measured 2026-10-13:
// Dave worked 7 more prompts for 14 minutes after writing his handoff (84% ->
// 131% of limitTokens), Pixel 14 prompts over 25 minutes (72% -> 149%), because
// the router kept injecting.
//
// Pinned here:
//   1. the pure decision (shouldHoldForGuard): hold only with a reason, never a
//      `system` row, and never past the fail-open cap;
//   2. the tick: a held row never reaches the readiness gate or the pane, is not
//      failed, and is delivered normally once the phase ends;
//   3. no registered check = today's behavior.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mockGetPendingMessages = vi.fn()
const mockIsReady = vi.fn(async (..._a: unknown[]) => false)
const mockMarkFailed = vi.fn((..._a: unknown[]) => true)
const mockCreateSystemMessage = vi.fn((..._a: unknown[]) => ({ id: 998 }))

vi.mock('../logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
}))

vi.mock('../config.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config.js')>()),
  MAIN_AGENT_ID: 'orin',
  SUBAGENT_TELEGRAM_WAKE_ENABLED: false,
}))

vi.mock('../db.js', () => ({
  getPendingMessages: (toAgent?: string) => {
    if (toAgent) return []
    return mockGetPendingMessages()
  },
  getMessageStatus: (..._a: unknown[]) => 'pending',
  markMessageDelivered: (..._a: unknown[]) => true,
  markMessageFailed: (...a: unknown[]) => mockMarkFailed(...a),
  markMessageDone: (..._a: unknown[]) => true,
  markPendingFederatedFailed: (..._a: unknown[]) => true,
  setMessageResult: (..._a: unknown[]) => true,
  createAgentMessage: (..._a: unknown[]) => ({ id: 999 }),
  createSystemMessage: (...a: unknown[]) => mockCreateSystemMessage(...a),
  stampMessageTrace: (..._a: unknown[]) => false,
  upsertOtelSpan: (..._a: unknown[]) => undefined,
  closeOtelSpan: (..._a: unknown[]) => false,
}))

vi.mock('../web/voice-directive.js', () => ({
  resolveAgentChannelStateDir: () => '/tmp/none',
}))

vi.mock('../web/agent-config.js', () => ({
  readAgentRemoteHost: () => null,
  readAgentVoiceConfig: () => ({ responseMode: 'text' }),
  readAgentWorksourceChannel: () => false,
}))

vi.mock('../web/agent-process.js', () => ({
  agentSessionName: (name: string) => `agent-${name}`,
  // Not ready: a row that passes the hold stops at the readiness gate, so
  // "the readiness gate was asked" is the observable for "not held".
  isSessionReadyForPrompt: (...a: unknown[]) => mockIsReady(...a),
  clearStaleParkedInput: vi.fn(async () => false),
  clearFeedbackModalAndRecheck: vi.fn(async () => false),
  sendPromptToSession: vi.fn(async () => {}),
  sessionExistsOnHost: vi.fn(() => true),
  capturePane: vi.fn(() => ''),
}))

vi.mock('../web/voice-modality.js', () => ({
  setLastInboundModality: vi.fn(),
}))

vi.mock('../web/main-agent.js', () => ({
  MAIN_CHANNELS_SESSION: 'orin-channels',
}))

const { runMessageRouterTick, setDeliveryHoldCheck, shouldHoldForGuard, formatDeliveryHeldAlert, GUARD_HOLD_ALERT_MS } =
  await import('../web/message-router.js')

// The cap now comes with the hold (C106C3FF); any value works for the tick tests.
const GUARD_HOLD_MAX_MS = 27 * 60_000

const row = (id: number, from: string) => ({
  id, from_agent: from, to_agent: 'dex', content: 'ping', created_at: Math.floor(Date.now() / 1000),
})

describe('shouldHoldForGuard (pure)', () => {
  const MAX = 30 * 60_000
  it('no reason -> no hold', () => {
    expect(shouldHoldForGuard(null, 'pixel', undefined, 0, MAX)).toBe(false)
  })
  it('a system row is never held: the guard directives ride it', () => {
    expect(shouldHoldForGuard('await-handoff', 'system', undefined, 0, MAX)).toBe(false)
  })
  it('holds a first-seen row and a row inside the cap', () => {
    expect(shouldHoldForGuard('await-handoff', 'pixel', undefined, 0, MAX)).toBe(true)
    expect(shouldHoldForGuard('await-handoff', 'pixel', 1_000, 1_000 + MAX - 1, MAX)).toBe(true)
  })
  it('fails open at the cap', () => {
    expect(shouldHoldForGuard('await-handoff', 'pixel', 1_000, 1_000 + MAX, MAX)).toBe(false)
  })
  it('a Marabel watchdog alert is never held (from klodel, "[WATCHDOG] " prefix)', () => {
    for (const phase of ['context-guard await-handoff', 'context-guard await-ready']) {
      expect(shouldHoldForGuard(phase, 'klodel', undefined, 0, MAX, '[WATCHDOG] 🔴 A Marabel nem elérhető')).toBe(false)
      expect(shouldHoldForGuard(phase, 'klodel', 1_000, 2_000, MAX, '[WATCHDOG] ✅ helyreállt')).toBe(false)
    }
  })
  it('an urgent row is not held by await-handoff (2026-12-22, Klodel 74095 (a))', () => {
    const p = 'context-guard await-handoff'
    expect(shouldHoldForGuard(p, 'klodel', undefined, 0, MAX, 'kiadas', 'urgent')).toBe(false)
    expect(shouldHoldForGuard(p, 'viktor', 1_000, 2_000, MAX, 'x', 'urgent')).toBe(false)
  })
  it('await-ready still holds an urgent row (resume first, CGHOLDREADY1021)', () => {
    expect(shouldHoldForGuard('context-guard await-ready', 'klodel', undefined, 0, MAX, 'x', 'urgent')).toBe(true)
  })
  it('only the exact urgent value lifts the hold', () => {
    const p = 'context-guard await-handoff'
    for (const pr of ['normal', 'URGENT', 'urgent ', '', null, undefined]) {
      expect([pr, shouldHoldForGuard(p, 'klodel', undefined, 0, MAX, 'x', pr)]).toEqual([pr, true])
    }
  })
  it('anything else that looks like it is still held', () => {
    const p = 'context-guard await-handoff'
    expect(shouldHoldForGuard(p, 'pulzus', undefined, 0, MAX, '[WATCHDOG] x')).toBe(true)   // not the watchdog's sender
    expect(shouldHoldForGuard(p, 'klodel', undefined, 0, MAX, 'Fwd: [WATCHDOG] x')).toBe(true)   // prefix only
    expect(shouldHoldForGuard(p, 'klodel', undefined, 0, MAX, '[WATCHDOG]x')).toBe(true)
    expect(shouldHoldForGuard(p, 'klodel', undefined, 0, MAX, '[watchdog] x')).toBe(true)
    expect(shouldHoldForGuard(p, 'klodel', undefined, 0, MAX, 'ping')).toBe(true)
    expect(shouldHoldForGuard(p, 'klodel', undefined, 0, MAX)).toBe(true)
  })
})

describe('router tick under a guard hold', () => {
  let phase: string | null = null
  beforeEach(() => {
    vi.clearAllMocks()
    phase = null
    setDeliveryHoldCheck((agent) => (agent === 'dex' && phase ? { reason: phase, maxMs: GUARD_HOLD_MAX_MS } : null))
  })
  afterEach(() => setDeliveryHoldCheck(null))

  it('control: without a hold the row reaches the readiness gate', async () => {
    mockGetPendingMessages.mockReturnValue([row(1, 'pixel')])
    await runMessageRouterTick()
    expect(mockIsReady).toHaveBeenCalledTimes(1)
  })

  it('await-handoff: a peer row is held (no readiness check, no pane, not failed)', async () => {
    phase = 'context-guard await-handoff'
    mockGetPendingMessages.mockReturnValue([row(2, 'pixel')])
    await runMessageRouterTick()
    await runMessageRouterTick()
    expect(mockIsReady).not.toHaveBeenCalled()
    expect(mockMarkFailed).not.toHaveBeenCalled()
  })

  it('await-handoff: a system row still goes through', async () => {
    phase = 'context-guard await-handoff'
    mockGetPendingMessages.mockReturnValue([row(3, 'system')])
    await runMessageRouterTick()
    expect(mockIsReady).toHaveBeenCalledTimes(1)
  })

  it('a watchdog alert goes through in both phases; the same text from a peer is held', async () => {
    for (const p of ['context-guard await-handoff', 'context-guard await-ready']) {
      vi.clearAllMocks()
      phase = p
      mockGetPendingMessages.mockReturnValue([{ ...row(31, 'klodel'), content: '[WATCHDOG] 🔴 A Marabel nem elérhető' }])
      await runMessageRouterTick()
      expect([p, mockIsReady.mock.calls.length]).toEqual([p, 1])
      vi.clearAllMocks()
      mockGetPendingMessages.mockReturnValue([{ ...row(32, 'pixel'), content: '[WATCHDOG] 🔴 A Marabel nem elérhető' }])
      await runMessageRouterTick()
      expect([p, mockIsReady.mock.calls.length]).toEqual([p, 0])
    }
  })

  it('await-handoff: an urgent row goes through; await-ready holds it', async () => {
    phase = 'context-guard await-handoff'
    mockGetPendingMessages.mockReturnValue([{ ...row(741, 'klodel'), priority: 'urgent' }])
    await runMessageRouterTick()
    expect(mockIsReady).toHaveBeenCalledTimes(1)
    vi.clearAllMocks()
    phase = 'context-guard await-ready'
    mockGetPendingMessages.mockReturnValue([{ ...row(742, 'klodel'), priority: 'urgent' }])
    await runMessageRouterTick()
    expect(mockIsReady).not.toHaveBeenCalled()
  })

  it('the held row is delivered normally once the phase ends', async () => {
    phase = 'context-guard await-handoff'
    mockGetPendingMessages.mockReturnValue([row(4, 'pixel')])
    await runMessageRouterTick()
    expect(mockIsReady).not.toHaveBeenCalled()
    phase = null
    await runMessageRouterTick()
    expect(mockIsReady).toHaveBeenCalledTimes(1)
  })

  it('a phase that never ends fails open after the cap, and stays released', async () => {
    phase = 'context-guard await-handoff'
    const t0 = Date.now()
    mockGetPendingMessages.mockReturnValue([row(5, 'pixel')])
    vi.useFakeTimers()
    try {
      vi.setSystemTime(t0)
      await runMessageRouterTick()
      expect(mockIsReady).not.toHaveBeenCalled()
      vi.setSystemTime(t0 + GUARD_HOLD_MAX_MS)
      await runMessageRouterTick()
      expect(mockIsReady).toHaveBeenCalledTimes(1)
      // Still not deliverable (busy pane): it must not be re-held for a new cap.
      vi.setSystemTime(t0 + GUARD_HOLD_MAX_MS + 5_000)
      await runMessageRouterTick()
      expect(mockIsReady).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('no registered check = no hold', async () => {
    setDeliveryHoldCheck(null)
    mockGetPendingMessages.mockReturnValue([row(6, 'pixel')])
    await runMessageRouterTick()
    expect(mockIsReady).toHaveBeenCalledTimes(1)
  })
})

describe('C106C3FF: the cap rides with the hold', () => {
  let cap = 10 * 60_000
  beforeEach(() => {
    vi.clearAllMocks()
    setDeliveryHoldCheck((agent) => (agent === 'dex' ? { reason: 'context-guard await-handoff', maxMs: cap } : null))
  })
  afterEach(() => setDeliveryHoldCheck(null))

  it('CGHOLDREADY1021: a row held since await-handoff stays held into await-ready, under the larger cap', async () => {
    let reason = 'context-guard await-handoff'
    setDeliveryHoldCheck((agent) => (agent === 'dex' && reason ? { reason, maxMs: cap } : null))
    const t0 = Date.now()
    mockGetPendingMessages.mockReturnValue([row(8, 'pixel')])
    vi.useFakeTimers()
    try {
      vi.setSystemTime(t0)
      await runMessageRouterTick()
      // The restart ran: await-ready, and its cap is the handoff cap plus the ready window.
      reason = 'context-guard await-ready'
      cap = cap + 10 * 60_000
      vi.setSystemTime(t0 + 10 * 60_000)
      await runMessageRouterTick()
      expect(mockIsReady).not.toHaveBeenCalled()
      // The resume is in (cooldown): no hold, the row goes to the readiness gate.
      reason = ''
      await runMessageRouterTick()
      expect(mockIsReady).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
      cap = 10 * 60_000
    }
  })

  it('the router fails open at the cap the guard hands it, not at a fixed constant', async () => {
    const t0 = Date.now()
    mockGetPendingMessages.mockReturnValue([row(7, 'pixel')])
    vi.useFakeTimers()
    try {
      vi.setSystemTime(t0)
      await runMessageRouterTick()
      vi.setSystemTime(t0 + cap - 1)
      await runMessageRouterTick()
      expect(mockIsReady).not.toHaveBeenCalled()
      vi.setSystemTime(t0 + cap)
      await runMessageRouterTick()
      expect(mockIsReady).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a longer cap from the config keeps holding past the old fixed value', async () => {
    cap = 60 * 60_000
    const t0 = Date.now()
    mockGetPendingMessages.mockReturnValue([row(8, 'pixel')])
    vi.useFakeTimers()
    try {
      vi.setSystemTime(t0)
      await runMessageRouterTick()
      vi.setSystemTime(t0 + 45 * 60_000)
      await runMessageRouterTick()
      expect(mockIsReady).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

// ROUTERHOLD1028 (card d480512c, Patrik TG 9207): six rows to dave were held for
// the whole background-agent wait on 2026-10-28 and nobody was told; the hold
// sits before the readiness gate, so [session-stuck] never saw them.
describe('ROUTERHOLD1028: a long hold is told to the main agent, once per episode', () => {
  const HOLD = { reason: 'context-guard await-handoff', maxMs: GUARD_HOLD_MAX_MS, detail: 'main thread re-stopped at the background-release cap' }

  describe('formatDeliveryHeldAlert (pure)', () => {
    it('nothing before the oldest row passes GUARD_HOLD_ALERT_MS', () => {
      expect(GUARD_HOLD_ALERT_MS).toBe(10 * 60_000)
      expect(formatDeliveryHeldAlert('eve', 'orin', [0, 5_000], GUARD_HOLD_ALERT_MS, HOLD)).toBeNull()
      expect(formatDeliveryHeldAlert('eve', 'orin', [], GUARD_HOLD_ALERT_MS * 3, HOLD)).toBeNull()
    })
    it('names the agent, the count, the oldest age and the reason', () => {
      const t = formatDeliveryHeldAlert('eve', 'orin', [60_000, 0], 12 * 60_000 + 1, HOLD)
      expect(t).not.toBeNull()
      expect(t!.startsWith('[delivery-held] ')).toBe(true)
      expect(t).toContain("Agent 'eve'")
      expect(t).toContain('2 message(s) held')
      expect(t).toContain('the oldest for 12 min')
      expect(t).toContain('context-guard await-handoff (main thread re-stopped at the background-release cap)')
      expect(t).toContain('27 min per row')
    })
    it('never about the main agent itself', () => {
      expect(formatDeliveryHeldAlert('orin', 'orin', [0], GUARD_HOLD_ALERT_MS * 2, HOLD)).toBeNull()
    })
  })

  describe('the tick', () => {
    let holding = true
    const erow = (id: number) => ({ id, from_agent: 'pixel', to_agent: 'eve', content: 'ping', created_at: Math.floor(Date.now() / 1000) })
    const alerts = () => mockCreateSystemMessage.mock.calls.filter((c) => String(c[1]).startsWith('[delivery-held]'))
    beforeEach(() => {
      vi.clearAllMocks()
      holding = true
      setDeliveryHoldCheck((agent) => (agent === 'eve' && holding ? HOLD : null))
    })
    // End the episode, so the next test starts with the alert re-armed.
    afterEach(async () => {
      holding = false
      mockGetPendingMessages.mockReturnValue([])
      await runMessageRouterTick()
      setDeliveryHoldCheck(null)
      vi.useRealTimers()
    })

    it('alerts once past 10 minutes, not twice in the same episode, and again in a new one', async () => {
      const t0 = Date.now()
      vi.useFakeTimers()
      vi.setSystemTime(t0)
      mockGetPendingMessages.mockReturnValue([erow(41)])
      await runMessageRouterTick()
      vi.setSystemTime(t0 + 5 * 60_000)
      mockGetPendingMessages.mockReturnValue([erow(41), erow(42)])
      await runMessageRouterTick()
      vi.setSystemTime(t0 + GUARD_HOLD_ALERT_MS)
      await runMessageRouterTick()
      expect(alerts()).toHaveLength(0)

      vi.setSystemTime(t0 + GUARD_HOLD_ALERT_MS + 1_000)
      await runMessageRouterTick()
      expect(alerts()).toHaveLength(1)
      const [to, text] = alerts()[0]!
      expect(to).toBe('orin')
      expect(text).toContain("Agent 'eve': 2 message(s) held")
      expect(text).toContain('the oldest for 10 min')
      // Still held: the rows are not delivered and the alert is not repeated.
      expect(mockIsReady).not.toHaveBeenCalled()
      vi.setSystemTime(t0 + 20 * 60_000)
      await runMessageRouterTick()
      expect(alerts()).toHaveLength(1)

      // The hold ends (e.g. the guard releases the main thread): the rows go on
      // to the readiness gate, and the episode is over.
      holding = false
      await runMessageRouterTick()
      expect(mockIsReady).toHaveBeenCalled()

      // A new episode (the re-stop): a new row, a new alert after 10 minutes.
      holding = true
      const t1 = t0 + 21 * 60_000
      vi.setSystemTime(t1)
      mockGetPendingMessages.mockReturnValue([erow(43)])
      await runMessageRouterTick()
      vi.setSystemTime(t1 + GUARD_HOLD_ALERT_MS + 1_000)
      await runMessageRouterTick()
      expect(alerts()).toHaveLength(2)
      expect(alerts()[1]![1]).toContain('1 message(s) held')
    })

    it('an episode that ends with no row left to notice it still re-arms the alert', async () => {
      const t0 = Date.now()
      vi.useFakeTimers()
      vi.setSystemTime(t0)
      mockGetPendingMessages.mockReturnValue([erow(51)])
      await runMessageRouterTick()
      vi.setSystemTime(t0 + GUARD_HOLD_ALERT_MS + 1_000)
      await runMessageRouterTick()
      expect(alerts()).toHaveLength(1)
      // The row leaves the queue (delivered elsewhere), then the hold ends with
      // nothing pending for eve.
      mockGetPendingMessages.mockReturnValue([])
      holding = false
      await runMessageRouterTick()
      holding = true
      const t1 = t0 + 15 * 60_000
      vi.setSystemTime(t1)
      mockGetPendingMessages.mockReturnValue([erow(52)])
      await runMessageRouterTick()
      vi.setSystemTime(t1 + GUARD_HOLD_ALERT_MS + 1_000)
      await runMessageRouterTick()
      expect(alerts()).toHaveLength(2)
    })

    it('a row that left the queue is not counted', async () => {
      const t0 = Date.now()
      vi.useFakeTimers()
      vi.setSystemTime(t0)
      mockGetPendingMessages.mockReturnValue([erow(61), erow(62)])
      await runMessageRouterTick()
      mockGetPendingMessages.mockReturnValue([erow(62)])
      vi.setSystemTime(t0 + GUARD_HOLD_ALERT_MS + 1_000)
      await runMessageRouterTick()
      expect(alerts()).toHaveLength(1)
      expect(alerts()[0]![1]).toContain('1 message(s) held')
    })
  })
})
