import { randomUUID } from 'node:crypto'
import { logger } from '../logger.js'
import { MAIN_AGENT_ID, VOICE_TRANSCRIBE_INBOUND } from '../config.js'
import { resolveAgentChannelStateDir } from './voice-directive.js'
import {
  getPendingMessages,
  getMessageStatus,
  markMessageDelivered,
  markMessageDone,
  markMessageFailed,
  requeueAbandonedForAgent,
  listAgentsWithFailedReason,
  markPendingFederatedFailed,
  setMessageResult,
  createSystemMessage,
  countNewerMessagesFromSameSender,
  stampMessageTrace,
  upsertOtelSpan,
  type AgentMessage,
} from '../db.js'
import { isQualifiedId } from './federation/address.js'
import { sendFederatedMessage } from './federation/bridge.js'
import { getFederationConfig, abandonWindowMsForPeer } from './federation/config.js'
import { scheduleDeliveryTurnCheck, snapshotTranscriptOffsets } from './delivery-turn-check.js'
import { readAgentRemoteHost, readAgentVoiceConfig, readAgentWorksourceChannel, type AgentVoiceConfig } from './agent-config.js'
import { enqueueWorksourceItem, worksourceItemId } from './worksource-queue.js'
import {
  agentSessionName,
  isSessionReadyForPrompt,
  clearStaleParkedInput,
  sendPromptToSession,
  sessionExistsOnHost,
  capturePane,
  clearFeedbackModalAndRecheck,
} from './agent-process.js'
import { detectPaneState, detectQuotaWall, detectsAutocompactOffer, detectsBlockingMenu, detectsFirstRunGate, detectsPermissionDialog, permissionPromptSummary, type FirstRunGateKind, type PaneState, type PermissionPromptSummary, type QuotaWall } from '../pane-state.js'
import { setLastInboundModality } from './voice-modality.js'
import { classifyAgentMessage, wrapAgentMessageForDelivery } from './agent-message-wrap.js'
import { composeBatchInjection, batchInjectCapFor } from './batch-inject.js'
import { maybeWakeSubAgentsForTelegram } from './telegram-inbox-wake.js'
import { selectTickWindow } from './message-router-window.js'

// A message that cannot be delivered within this window (target session never
// exists / stays busy) is marked failed so it stops clogging the pending
// queue and we stop re-scanning it forever. Matches the scheduled-task retry
// window so a long turn that ate one also eats the other.
const MESSAGE_ABANDON_WINDOW_MS = 60 * 60 * 1000
// The window above is "the target was ABSENT for the full window", so it must be
// counted from when THIS router first saw the session gone, not from the row's
// created_at. Measured 2026-11-13 (card 6a9c1cc0, Klodel 39907): the machine went
// down at 09:15 and was force-restarted at 10:07; the router's first tick at 10:08
// saw two 09:07 rows (39893, 39894) at age 61 min with the agents not yet started
// and failed them at once -- an absence nobody had observed. If the router's own
// ticks stop for longer than this gap (process down, machine asleep), every
// absence clock starts over: during the gap nothing was watching.
const ROUTER_OBSERVATION_GAP_MS = 5 * 60 * 1000
// The two terminal reasons for an absent target. The first is re-sent ONCE when
// the session comes back (requeueAbandonedForAgent); the second is final. The
// first deliberately differs from the pre-6a9c1cc0 text ('Abandoned: target
// session absent for full retry window'): rows failed before this change were
// already re-sent by hand, and must not go out a second time on deploy.
export const ABANDON_REASON_ABSENT = 'Abandoned, re-sent once when the target session returns: target session absent for full retry window'
export const ABANDON_REASON_ABSENT_AGAIN = 'Abandoned again after one automatic re-send: target session absent for full retry window'
export const REQUEUED_AFTER_ABSENCE_MARKER = 'Re-queued once: the target session returned after an abandon for absence'
// Only a recent abandon is re-sent: a week-old failure to an agent that was
// switched off on purpose must not come alive with it.
const REQUEUE_MAX_AGE_MS = 24 * 60 * 60 * 1000
// The return check reads the DB, not the tick's receiver set: an agent whose
// only rows were abandoned has nothing pending, so the per-tick presence scan
// never looks at it. It also survives a router restart. Throttled: one indexed
// query (idx_agent_messages_status) plus one session check per such agent.
const REQUEUE_SCAN_INTERVAL_MS = 30 * 1000
let lastRequeueScanAt = 0
// agent -> first tick (ms) at which the router saw its session absent while a
// message to it was waiting; deleted as soon as it is present or unobserved.
const agentAbsentSince = new Map<string, number>()
let lastRouterTickAt: number | null = null
// How long a message must have waited before the stale-parked-input janitor is
// allowed to clear the receiver's input box. Long enough that a brief, genuine
// "agent parked a draft it is about to submit" never gets clobbered; short
// enough that a wedged channel recovers within ~a minute instead of forever.
const JANITOR_PARKED_MIN_AGE_MS = 45 * 1000
// Log "skipping, target not ready" at most once per message id so a busy
// receiver over many 5s ticks does not spam the log.
const routerLoggedMisses: Set<number> = new Set()
// Per-message consecutive tmux-inject-failure counter. A send that THROWS
// (send-keys hit the pane at a bad instant -- e.g. the receiver was mid-turn /
// momentarily un-ready despite passing the readiness check) used to instant-
// fail the message with NO retry and NO signal: the sender believed it handed
// off, the target never got it, and inter-agent comms silently wedged (2026-07-13
// incident: FXShark->DrCode collector finding lost). Now an inject throw is
// treated as transient -- retry across ticks -- and only a message that fails
// MAX_INJECT_FAILURES times in a row is finally marked failed AND surfaced to
// the orchestrator, so a handoff failure is never silent.
const routerInjectFailures: Map<number, number> = new Map()
const MAX_INJECT_FAILURES = 3

/**
 * Pure decision: has a message exhausted its tmux-inject retries?
 *
 * A single inject throw is usually transient (the pane briefly un-ready); we
 * retry it across router ticks like a busy target, instead of the old instant-
 * fail-with-no-retry. Only give up after failCount reaches maxFailures.
 */
export function shouldGiveUpOnInject(failCount: number, maxFailures: number): boolean {
  return failCount >= maxFailures
}

/**
 * Never-silent handoff-failure signal. When a sub-agent message is finally
 * abandoned (target gone for the full window) or exhausts its inject retries,
 * enqueue a note to the MAIN agent (the orchestrator) so the failure surfaces
 * for re-send / investigation instead of vanishing. Safe against recursion: the
 * note is addressed to the main agent, which drains via the pull model and
 * never hits this inject path.
 */
// A stuck session blocks EVERY pending message to that agent, silently. The
// warn log above never reached anyone on 2026-07-27 (2.5h stall found by hand),
// so the stall goes to the main agent's inbox too. Rate limit comes from the
// caller: it fires at most once per STUCK_ESCALATE_MS window per agent, and a
// quota wall at most once per wall (quotaWallEscalation below).
//
// Pure part exported for tests: returns the alert text, or null when no alert
// may be sent (the main agent must never alert itself about itself).
export function formatStuckSessionAlert(
  agent: string,
  mainAgentId: string,
  session: string,
  stuckMs: number,
  pendingCount: number,
  paneState: PaneState | null = null,
  awaitingPermission = false,
  permissionAsk: PermissionPromptSummary | null = null,
  quotaWall: QuotaWall | null = null,
  autocompactOffer = false,
): string | null {
  if (agent === mainAgentId) return null
  const min = Math.round(stuckMs / 60000)
  const queue = `${pendingCount} pending message(s) queued`
  // An unanswered tool-permission prompt looks EXACTLY like a wedged session
  // from the queue side, and the not-ready text below tells the reader to
  // restart. On 2026-09-03 that framing was one step away from throwing out
  // two running sub-agents (~165k tokens) whose only problem was a question
  // nobody had answered. A prompt needs an ANSWER, not a restart, so it gets
  // its own sentence -- and the alert says who has to act.
  if (awaitingPermission) {
    // Carry WHAT is being asked. The orchestrator answered two of these by
    // hand on 2026-09-03 and both times the deciding step was opening the
    // pane to read the question; an alert that quotes it saves that step.
    const ask = permissionAsk ? ` It asks: ${permissionAsk.title} -- ${permissionAsk.reason}` : ''
    return `[session-stuck] Agent '${agent}' (tmux ${session}) is parked on a TOOL-PERMISSION PROMPT for ${min} min with ${queue}.${ask} This is NOT a wedged session: a tool call is waiting for a yes/no answer, and only a person can give it. Do NOT restart (that discards the running work and leaves the question unanswered) and do NOT send a blind Escape (that answers "no" on the asker's behalf). Answer it in the pane: tmux attach -t ${session}`
  }
  // A busy pane means the session is working, so the alert must not read like
  // "wedged, restart it" -- that framing is what turned the earlier busy-pane
  // alerts into wasted restarts-in-waiting. It says what it is: a long turn,
  // worth a look, not a restart on sight.
  if (paneState === 'busy') {
    return `[session-stuck] Agent '${agent}' (tmux ${session}) has been BUSY (actively working, spinner up) for ${min} min with ${queue}. Not a stall by itself -- check whether the turn is progressing or a tool call is wedged. Do NOT restart on this alert alone.`
  }
  // Card 41a0c3a3: a plan usage limit is neither a wedge nor a question. The
  // CLI resumes by itself at the reset, and a restart on the same key does not
  // lift the limit, so the not-ready text below ("restart the agent if it is
  // wedged") would send the reader the wrong way. The alert names the class it
  // saw, so the diagnosis does not start from a guess about the pane.
  if (quotaWall) {
    const resume = quotaWall.resetsAt ? `The CLI resumes by itself at ${quotaWall.resetsAt} (as the pane prints it).` : 'The banner does not say when it resets.'
    return `[session-stuck] Agent '${agent}' (tmux ${session}) is at the PLAN USAGE LIMIT (quota wall) for ${min} min with ${queue}. ${resume} Banner: "${quotaWall.banner}". Not wedged and not a question: a restart on the same key does not lift the limit, only the reset or a key switch does. One alert per wall: the same banner is not alerted again for 5 h.`
  }
  // Card e9989124: Claude Code's autocompact offer is a PROMPT, not a wedge. Messages typed into it are swallowed,
  // so the queue stalls, but a restart throws the context away for nothing. Escape answers it "not now" (nothing is
  // saved); the channel monitor sends that itself, so the alert says what is going on and what not to do.
  if (autocompactOffer) {
    return `[session-stuck] Agent '${agent}' (tmux ${session}) is parked on the Claude Code AUTOCOMPACT OFFER ("Want to autocompact at ... tokens instead?") for ${min} min with ${queue}. Not wedged: an interactive question that swallows typed messages. The channel monitor answers it with Escape ("not now": the setting and the model stay unchanged); if it is still up, send one Escape yourself: tmux send-keys -t ${session} Escape. Do NOT press Enter (that saves a smaller window) and do NOT restart.`
  }
  return `[session-stuck] Agent '${agent}' (tmux ${session}) has been not-ready for ${min} min with ${queue}. Run the delivery-stall diagnosis: check the pane (busy vs idle vs full context) and restart the agent if it is wedged.`
}

function notifyOrchestratorOfStuckSession(agent: string, session: string, stuckMs: number, pendingCount: number, paneState: PaneState | null, awaitingPermission = false, permissionAsk: PermissionPromptSummary | null = null, quotaWall: QuotaWall | null = null, autocompactOffer = false): void {
  try {
    const alert = formatStuckSessionAlert(agent, MAIN_AGENT_ID, session, stuckMs, pendingCount, paneState, awaitingPermission, permissionAsk, quotaWall, autocompactOffer)
    if (!alert) return
    createSystemMessage(MAIN_AGENT_ID, alert)
    logger.info({ agent, session, stuckMs, pendingCount, paneState, awaitingPermission, quotaWall: quotaWall != null, resetsAt: quotaWall?.resetsAt ?? null, autocompactOffer }, 'session-stuck surfaced to orchestrator')
  } catch (err) {
    logger.warn({ err, agent }, 'Failed to enqueue session-stuck notification')
  }
}

// Klodel 39907: a row abandoned because its target was absent goes out once
// more when the target's session is back. Exported for the unit test; the
// session check is injected so the test needs no tmux.
export function requeueAbandonedOnReturn(now: number, sessionIsUp: (agent: string) => boolean): number[] {
  const requeued: number[] = []
  try {
    const sinceSec = Math.floor((now - REQUEUE_MAX_AGE_MS) / 1000)
    for (const agent of listAgentsWithFailedReason(ABANDON_REASON_ABSENT, sinceSec)) {
      if (agent === MAIN_AGENT_ID || isQualifiedId(agent)) continue
      if (!sessionIsUp(agent)) continue
      const ids = requeueAbandonedForAgent(agent, ABANDON_REASON_ABSENT, REQUEUED_AFTER_ABSENCE_MARKER, sinceSec)
      if (ids.length > 0) {
        logger.info({ agent, ids }, 'message-router: target session returned -- abandoned message(s) re-queued once')
        requeued.push(...ids)
      }
    }
  } catch (err) {
    logger.warn({ err }, 'message-router: re-queue of abandoned messages failed')
  }
  return requeued
}

function notifyOrchestratorOfFailedHandoff(msg: AgentMessage, reason: string): void {
  try {
    // A failed message to the main agent can't happen (pull model), but guard
    // anyway so we never loop a notification back onto itself.
    if (msg.to_agent === MAIN_AGENT_ID) return
    const preview = (msg.content ?? '').slice(0, 220)
    createSystemMessage(
      MAIN_AGENT_ID,
      `[handoff-failure] Inter-agent message (id ${msg.id}) ${msg.from_agent} -> ${msg.to_agent} could NOT be delivered: ${reason}. Consider re-sending or checking the target agent. Content preview: ${preview}`,
    )
    logger.info({ id: msg.id, from: msg.from_agent, to: msg.to_agent, reason }, 'handoff-failure surfaced to orchestrator')
  } catch (err) {
    logger.warn({ err, id: msg.id }, 'Failed to enqueue handoff-failure notification')
  }
}
// Bounce a terminal federated-delivery failure back to the SENDER's inbox as
// a local 'system' notice, so a delegating agent learns its task never
// arrived (otherwise the failure only flips a DB row nobody reads, and the
// delegation directive's "the answer will arrive on your inbox" waits
// forever). The notice is always LOCAL (from_agent is slash-free -- bridge.ts
// refuses to forward a qualified sender), so it can never cross the bridge or
// loop. Fired only once, right after the terminal markMessageFailed.
function notifyDelegationFailed(msg: AgentMessage, error: string): void {
  try {
    createSystemMessage(
      msg.from_agent,
      `A(z) ${msg.to_agent} címre küldött föderált üzeneted (#${msg.id}) véglegesen meghiúsult: ${error.slice(0, 200)}. ` +
      'Ne delegáld újra automatikusan — jelezd a tulajdonosnak, vagy válaszolj magad a kérőnek.',
    )
  } catch (err) {
    logger.warn({ err, id: msg.id }, 'federated failure notice could not be created')
  }
}

// ---- session-stuck detection (card 2922e380 thread a) ------------------------
// When a session EXISTS but is never ready (menu-blocked / context-saturated /
// parked input the janitor can't clear), track how long it has been continuously
// stuck. After STUCK_ESCALATE_MS, escalate to warning-level logs so the existing
// revival tooling (channel-monitor, stuck-input-watcher) can act before the
// message backlog grows large. State cleared when session becomes ready or absent.
const STUCK_ESCALATE_MS = 10 * 60 * 1000  // 10 min continuously stuck -> escalate
const agentStuckSince = new Map<string, number>()  // agent -> first tick stuck (Date.now)

// A session in the middle of a long turn is NOT ready for a prompt, which is
// exactly what a wedged session looks like from the queue side. On 2026-07-31
// that produced three false alarms in one day (atlas 18:56, prisma 19:27, and
// an earlier pair): busy pane, spinner and `esc to interrupt` visible, one or
// two messages queued behind a turn that was working fine. Each one spent a
// main-agent LLM round on a diagnosis whose answer was "it is working".
//
// The delivery-stall runbook's first pane rule -- "esc to interrupt = still
// working, leave it alone" -- is mechanical, so the router applies it itself:
// a busy pane does not escalate at the normal threshold. It still escalates
// eventually, because a tool call CAN wedge with the spinner up, and a session
// that has been busy for half an hour with mail queued behind it is worth a
// look either way.
const BUSY_STUCK_ESCALATE_MS = 30 * 60 * 1000  // busy pane: only after a much longer watchdog

/**
 * Pure decision: may a continuously not-ready session escalate now?
 *
 * `paneState` is what the pane showed at the escalation check, or null when it
 * could not be read (remote host down, tmux gone). Unreadable is NOT treated as
 * busy: a pane we cannot see is a reason to look sooner, not later.
 */
export function shouldEscalateStuckSession(paneState: PaneState | null, stuckMs: number): boolean {
  return stuckMs > (paneState === 'busy' ? BUSY_STUCK_ESCALATE_MS : STUCK_ESCALATE_MS)
}

// A quota wall does not change between two escalation windows: the CLI waits
// for the reset (a five-hour window resets within five hours by definition),
// so repeating the alert every STUCK_ESCALATE_MS would be one message every ten
// minutes about the same fact (card 41a0c3a3). One alert per wall: the same
// banner (keyed by the printed reset time) stays quiet for QUOTA_WALL_SILENCE_MS,
// and even a changed banner waits QUOTA_WALL_MIN_GAP_MS after the last wall alert.
// The state is keyed by agent and only ever read through the time rules, so it
// is deliberately NOT cleared when the session turns ready: a walled pane can
// flip between ready and not-ready, and clearing would re-arm the alert.
const QUOTA_WALL_MIN_GAP_MS = 30 * 60 * 1000
const QUOTA_WALL_SILENCE_MS = 5 * 60 * 60 * 1000
const agentQuotaWallAlerted = new Map<string, QuotaWallAlertRecord>()

export interface QuotaWallAlertRecord {
  /** The wall's key: the reset time as printed, lower-cased ('?' when the banner has none). */
  key: string
  /** When that wall was last alerted (Date.now()). */
  at: number
}

export type QuotaWallStep =
  | { kind: 'none' }
  | { kind: 'alert'; key: string }
  | { kind: 'silent'; key: string }

/**
 * Pure decision for the quota-wall class at a stuck escalation.
 *
 *   - 'none': the wall rule does not apply -- no wall on the pane, or a
 *     permission prompt / busy pane, which keep today's cadence (a permission
 *     prompt is a real stall that only a person can clear, so it is NOT
 *     rate-limited by this rule).
 *   - 'alert': a wall not alerted recently; the caller records `key` + now.
 *   - 'silent': the same wall was alerted less than QUOTA_WALL_SILENCE_MS ago,
 *     or any wall less than QUOTA_WALL_MIN_GAP_MS ago.
 */
export function quotaWallEscalation(
  wall: QuotaWall | null,
  awaitingPermission: boolean,
  paneState: PaneState | null,
  prev: QuotaWallAlertRecord | undefined,
  now: number,
): QuotaWallStep {
  if (!wall || awaitingPermission || paneState === 'busy') return { kind: 'none' }
  const key = (wall.resetsAt ?? '?').toLowerCase()
  if (prev) {
    const since = now - prev.at
    if (since < QUOTA_WALL_MIN_GAP_MS) return { kind: 'silent', key }
    if (prev.key === key && since < QUOTA_WALL_SILENCE_MS) return { kind: 'silent', key }
  }
  return { kind: 'alert', key }
}

// ---- the last look before a guarded send (71263d15 C) -----------------------------
// Backported from #1809 (only the emit-guard primitive, not its STOP path or restart
// wake): the context guard's directives use it. A pane parked on a permission prompt,
// a first-run gate or the plan usage limit is not "busy", it is asking a question:
// text + Enter typed into a permission prompt APPROVES the pending tool call, and the
// message is lost (reproduced live on Claude Code 2.1.294). Escape is no way out
// either, it answers "no" on the asker's behalf. So such a pane gets no keystroke.

export type UrgentPaneHold =
  | { kind: 'permission-prompt'; ask: PermissionPromptSummary | null }
  | { kind: 'first-run'; gate: FirstRunGateKind }
  | { kind: 'quota-wall'; wall: QuotaWall }

/** Pure: is the pane asking something that only a person (or the reset) can answer? null = no such surface seen. */
export function detectUrgentPaneHold(pane: string | null): UrgentPaneHold | null {
  if (pane == null || !pane.trim()) return null
  if (detectsPermissionDialog(pane)) return { kind: 'permission-prompt', ask: permissionPromptSummary(pane) }
  const gate = detectsFirstRunGate(pane)
  if (gate) return { kind: 'first-run', gate }
  const wall = detectQuotaWall(pane)
  if (wall) return { kind: 'quota-wall', wall }
  return null
}

/**
 * Pure: the last look at the pane inside the send lane, right before the first key
 * (sendPromptToSession's emitGuard). Stricter than detectUrgentPaneHold: any blocking
 * menu, and a pane that cannot be read, refuse too -- here no later step could undo an
 * Enter that landed in the wrong place. null = type.
 */
export function urgentEmitRefusal(pane: string | null): string | null {
  if (pane == null || !pane.trim()) return 'pane unreadable'
  const hold = detectUrgentPaneHold(pane)
  if (hold) return hold.kind
  if (detectsBlockingMenu(pane)) return 'blocking-menu'
  return null
}

// ---- urgent inter-agent messages (Klodel 35737, Patrik group TG 4465 "mehet") ---------------------------------
// Measured cause: Patrik's baby-film fixes (35704/35705) waited 13.5 min in Dave's queue, behind a busy pane and
// older rows. An urgent row (agent_messages.priority = 'urgent', `agent-msg.sh --urgent`) therefore
//   1. goes first in its recipient's queue (orderPendingByPriority), and
//   2. is typed into a BUSY pane at once instead of waiting for an idle gap. Claude Code takes text typed while
//      it works as a queued command and hands it to the model at the running turn's next step: measured on
//      2026-10-08 (delivery-turn-check.ts) 41 of 5038 deliveries landed exactly so, none lost. Escape is not
//      used: it aborts the running tool call (work lost), and on a permission prompt it answers "no".
// Never typed into a pane that asks something (permission prompt, first-run gate, usage limit, a blocking menu,
// an unreadable pane: urgentEmitRefusal), and never into an idle-but-not-ready pane (parked input, an unknown
// surface): those keep the normal path. Normal rows keep waiting for an idle gap, as before.

/** Pure: urgent rows first, each group in its original (oldest-first) order. */
export function orderPendingByPriority(rows: readonly AgentMessage[]): AgentMessage[] {
  return [...rows.filter((m) => m.priority === 'urgent'), ...rows.filter((m) => m.priority !== 'urgent')]
}

/** Pure: may an urgent row be typed into this not-ready pane now? Only a plainly busy pane that asks nothing. */
export function urgentTypeIntoBusyPane(pane: string | null): boolean {
  if (urgentEmitRefusal(pane) != null) return false
  return detectPaneState(pane as string) === 'busy'
}

// ---- reconnect-backlog batching (card 2922e380 thread b) --------------------
// When a session was absent and reconnects, old pending messages are summarized
// into ONE batch delivery instead of FIFO-bursting them one by one (the pattern
// that made the Mason incident read like churn). Only triggers when there are
// more than BATCH_THRESHOLD messages and the oldest is > BATCH_AGE_MS old.
const RECONNECT_BATCH_THRESHOLD = 5
const RECONNECT_BATCH_AGE_MS = 30 * 60 * 1000    // oldest > 30 min
// Agents that were absent on the previous tick. When they reappear, check for
// old backlog and batch it on the first delivery attempt.
const agentWasAbsent = new Set<string>()
// Agents we already batched this reconnect (one-shot per reconnect cycle).
const agentBatchedThisReconnect = new Set<string>()

/**
 * Pure decision: should a pending inter-agent message be abandoned?
 *
 * Abandon ONLY when the target session has been ABSENT for the full retry
 * window. A session that EXISTS (even if busy or mid-turn) is never hard-
 * abandoned -- it keeps retrying until an idle gap delivers the message.
 *
 * The previous inline code checked `ageMs > window` BEFORE the session-
 * existence check, which abandoned messages to an alive-but-busy main
 * session at the 1h mark even though the session was continuously running
 * (incident: two reports lost while the session was busy).
 *
 * @param sessionExists Whether the target tmux session is currently alive.
 * @param ageMs         How long the message has been pending (ms).
 * @param windowMs      The abandon window threshold (ms).
 */
export function shouldAbandon(sessionExists: boolean, ageMs: number, windowMs: number, observedAbsentMs: number): boolean {
  return !sessionExists && ageMs > windowMs && observedAbsentMs > windowMs
}

/**
 * Pure: the terminal reason for a row abandoned because its target was absent.
 * A row that was already re-queued once after an abandon gets the final reason,
 * which requeueAbandonedForAgent never matches -- so the re-send happens once.
 */
export function absentAbandonReason(currentResult: string | null | undefined): string {
  return currentResult === REQUEUED_AFTER_ABSENCE_MARKER ? ABANDON_REASON_ABSENT_AGAIN : ABANDON_REASON_ABSENT
}

/**
 * Pure: update the per-agent absence clocks for one tick. A clock starts at the
 * first tick the session is seen absent and is dropped when the agent is present
 * or no longer observed; all clocks restart after a gap in the router's own
 * ticks longer than gapMs (nobody was watching during it).
 */
export function updateAbsenceClocks(
  clocks: Map<string, number>,
  absentNow: ReadonlySet<string>,
  now: number,
  lastTickAt: number | null,
  gapMs: number,
): void {
  if (lastTickAt !== null && now - lastTickAt > gapMs) clocks.clear()
  for (const agent of [...clocks.keys()]) {
    if (!absentNow.has(agent)) clocks.delete(agent)
  }
  for (const agent of absentNow) {
    if (!clocks.has(agent)) clocks.set(agent, now)
  }
}

// ---- Hold delivery while the context-guard waits for a handoff (GUARDHOLD1013) ----
// The hard context-guard asks a near-full agent to write HANDOFF.md and then waits
// (await-handoff) for an idle pane before restarting it; neither the hard threshold
// nor the handoff timeout may cut a live turn. This router did not know about that
// phase and kept injecting new inter-agent messages, so the agent never went idle:
// measured 2026-10-13, Dave wrote his handoff within a minute, then worked 7 more
// prompts for 14 minutes (84% -> 131% of limitTokens); Pixel took 14 prompts over
// 25 minutes (72% -> 149%). Every extra turn re-reads the whole saturated context,
// and the work done after the handoff is exactly what the handoff does not cover.
//
// While the phase is await-handoff, a message stays PENDING and the fresh session
// gets it after the restart -- which also closes the restart-window loss (a message
// delivered into the dying session's last minutes). `system` rows are exempt: the
// guard's own directives (handoff refresh, resume) ride that sender.
// ROUTERHOLD1028: not while the guard has released the main thread for its
// background agents (guardDeliveryHold returns no hold then), and a hold that
// outlives GUARD_HOLD_ALERT_MS is told to the main agent ([delivery-held]).
//
// The guard registers the check (setDeliveryHoldCheck) instead of this module
// importing the guard runner: the runner already imports this module, and an
// unregistered check means no hold -- today's behavior, never a stuck queue.
// The fail-open cap for a phase that never ends (a bug, or a guard that died
// mid-sequence) comes WITH the hold from the guard, per agent: C106C3FF (Viktor
// 2659) -- a fixed 30 minutes neither followed a changed handoffTimeoutMinutes
// nor said where the number came from. See guardHoldCapMs in
// context-guard-runner.ts; a held row is delivered rather than lost after it.
export interface DeliveryHold {
  reason: string
  /** Fail-open cap for this hold (ms), counted from the first held tick. */
  maxMs: number
  /** ROUTERHOLD1028: optional detail for the [delivery-held] alert (which STOP
   *  the hold serves), so the router never reads the guard's state itself. */
  detail?: string
}
let deliveryHoldCheck: ((agent: string) => DeliveryHold | null) | null = null
// msg id -> first tick it was held, the cap in force at the last look, and the
// recipient (ROUTERHOLD1028: the per-agent count and age of the alert).
const guardHeldSince = new Map<number, { since: number; maxMs: number; agent: string }>()
const guardHoldCapLogged = new Set<number>()
// ROUTERHOLD1028: agents whose current hold episode was already alerted. An
// episode lasts while the guard keeps a hold on the agent (await-handoff on
// through await-ready is ONE episode); it ends when the check returns no hold.
const guardHoldAlerted = new Set<string>()

// Drop bookkeeping for rows that left the queue while held or over the cap (they
// never come back to the check that would delete them). Called once per tick.
function pruneGuardHolds(nowMs: number): void {
  for (const [id, h] of guardHeldSince) {
    if (nowMs - h.since > 2 * h.maxMs) {
      guardHeldSince.delete(id)
      guardHoldCapLogged.delete(id)
    }
  }
  // ROUTERHOLD1028: an episode can end with no row left to notice it (every
  // held row went out at the cap), so the alert flag is re-checked here too.
  for (const agent of guardHoldAlerted) {
    if (!deliveryHoldCheck || deliveryHoldCheck(agent) == null) guardHoldAlerted.delete(agent)
  }
}

// ---- [delivery-held] escalation (ROUTERHOLD1028) ----
// card d480512c, Patrik TG 9207 ("ez soha többet ne forduljon elő"): on
// 2026-10-28 six rows to dave were held for the whole background-agent wait and
// nobody was told -- the hold sits BEFORE the readiness gate on purpose, so the
// [session-stuck] escalation never sees a held row. A hold that outlives
// GUARD_HOLD_ALERT_MS therefore goes to the main agent's inbox, once per agent
// per hold episode (guardHoldAlerted), through the same createSystemMessage
// path as [session-stuck].
export const GUARD_HOLD_ALERT_MS = 10 * 60_000

/**
 * Pure: the [delivery-held] alert text, or null when none is due (nothing
 * held, the oldest row not yet past GUARD_HOLD_ALERT_MS, or the main agent
 * itself). The once-per-episode rule is the caller's (guardHoldAlerted).
 *
 * @param heldSinceMs First-held tick of every row currently held for `agent`.
 */
export function formatDeliveryHeldAlert(
  agent: string,
  mainAgentId: string,
  heldSinceMs: number[],
  nowMs: number,
  hold: DeliveryHold,
): string | null {
  if (agent === mainAgentId || heldSinceMs.length === 0) return null
  const oldestMs = nowMs - Math.min(...heldSinceMs)
  if (oldestMs <= GUARD_HOLD_ALERT_MS) return null
  const why = hold.detail ? `${hold.reason} (${hold.detail})` : hold.reason
  return `[delivery-held] Agent '${agent}': ${heldSinceMs.length} message(s) held by the router, the oldest for ${Math.round(oldestMs / 60_000)} min. ` +
    `Hold reason: ${why}. Each held row goes out when the hold ends, or at the fail-open cap (${Math.round(hold.maxMs / 60_000)} min per row). ` +
    `Not a wedged session: do not restart on this alert alone. One alert per hold episode.`
}

export function setDeliveryHoldCheck(check: ((agent: string) => DeliveryHold | null) | null): void {
  deliveryHoldCheck = check
}

// A Marabel watchdog alert (ops/marabel-watchdog.sh: from klodel, "[WATCHDOG] "
// prefix) is not held either. The KIESÉS runbook needs Klodel and Pulzus in the
// first minutes, and a hold can add up to the phase deadline (await-handoff up
// to handoffTimeoutMinutes, await-ready about 10 min). If the row lands in a
// session that is about to restart, the restart prompt's RESTART-ABLAK read-back
// picks it up again. The prefix is not authentication (the dashboard token is
// shared): a forged row only gets the normal, pre-hold delivery back.
const WATCHDOG_FROM = 'klodel'
const WATCHDOG_PREFIX = '[WATCHDOG] '

// An urgent row (agent_messages.priority = 'urgent', `agent-msg.sh --urgent`) is not held by the await-handoff
// hold either. Measured 2026-12-22: Dave's handoff was written at 12:31, but a background shell kept his pane
// counted busy (bgShells 1, 45-minute cap), so the restart and with it the hold lasted until 12:45, and two rows of
// an urgent release waited 13 minutes. The release rows now go out --urgent; a row that lands in a session about to
// restart is picked up again by the restart prompt's RESTART-ABLAK read-back, as for the watchdog above.
// The await-ready hold stays for urgent rows too: it is short (the ready window) and keeps the resume prompt first
// in the fresh session (CGHOLDREADY1021).
const AWAIT_HANDOFF_HOLD = 'context-guard await-handoff'

export function shouldHoldForGuard(
  holdReason: string | null, fromAgent: string, heldSinceMs: number | undefined, nowMs: number, maxMs: number,
  content = '', priority: string | null | undefined = undefined,
): boolean {
  if (holdReason == null || fromAgent === 'system') return false
  if (fromAgent === WATCHDOG_FROM && content.startsWith(WATCHDOG_PREFIX)) return false
  if (priority === 'urgent' && holdReason === AWAIT_HANDOFF_HOLD) return false
  return heldSinceMs === undefined || nowMs - heldSinceMs < maxMs
}

// ---- Distributed trace context (card def5a189) ------------------------------
// In-memory map of the last trace context delivered TO each agent. When the
// agent subsequently sends a new message (no explicit trace_id), the router
// stamps it with this context so the whole chain shares one root trace_id.
// Reset on restart (acceptable -- traces only split across restarts, not within).
const deliveredTraceCtx = new Map<string, { trace_id: string; span_id: string }>()

function generateTraceId(): string { return randomUUID() }
function generateSpanId(): string { return randomUUID().replace(/-/g, '').slice(0, 16) }

// Stamps a trace context onto an unstamped pending message, using either an
// inherited context (propagation) or a freshly generated root trace.
function stampTraceOnMessage(msg: AgentMessage, nowMs: number): { trace_id: string; span_id: string; parent_span_id: string | null } {
  const inherited = deliveredTraceCtx.get(msg.from_agent)
  const trace_id = inherited?.trace_id ?? generateTraceId()
  const span_id  = generateSpanId()
  const parent_span_id = inherited?.span_id ?? null
  const stamped = stampMessageTrace(msg.id, trace_id, span_id, parent_span_id)
  if (stamped) {
    const operation = `${msg.from_agent}->${msg.to_agent}`
    upsertOtelSpan({ trace_id, span_id, parent_span_id, agent_id: msg.from_agent, operation, start_ms: nowMs, attributes: null })
  }
  return { trace_id, span_id, parent_span_id }
}

// Checks for pending messages every 5 seconds and injects them into target
// agent tmux sessions.
let _tickRunning = false

// Max messages drained per 5s tick; a larger backlog rolls to the next tick.
export const MAX_MESSAGES_PER_TICK = 25
// Federated (slash-qualified to_agent) messages get their own, smaller
// per-tick budget: each attempt is an HTTPS round-trip with a 5s timeout
// inside the serialized tick, so the cap bounds how long federation can hold
// the tick (~15s worst case). Backoff-skipped messages don't count.
const MAX_FEDERATED_PER_TICK = 3

// Deliver pending FEDERATED messages over the HTTPS bridge. Kept separate
// from the local queue on purpose: qualified rows never consume the local
// 25-message budget (and vice versa), so a down peer cannot starve local
// tmux delivery -- and a local backlog cannot starve the bridge.
export async function deliverFederatedBatch(federated: AgentMessage[], now: number): Promise<void> {
  let attempts = 0
  let abandons = 0
  const fedCfg = getFederationConfig()
  for (const msg of federated) {
    const ageMs = now - msg.created_at * 1000
    // The local queue's shouldAbandon() is session-existence-based and
    // meaningless here; mirror its window against wall-clock age instead.
    // The window is PER PEER (config abandonWindowMinutes, default 60): a
    // laptop peer that sleeps for hours can be given a longer patience.
    const abandonMs = abandonWindowMsForPeer(fedCfg, msg.to_agent.split('/')[0])
    if (ageMs > abandonMs) {
      // Cap abandon+notify actions per tick like the send budget: a large
      // backlog to a long-down peer must not fail+bounce hundreds of rows
      // (and fan out hundreds of notices) in a single tick. The rest roll to
      // the next tick.
      if (abandons >= MAX_FEDERATED_PER_TICK) continue
      abandons++
      logger.warn({ id: msg.id, from: msg.from_agent, to: msg.to_agent, ageMs }, 'Federated message abandoned: peer unreachable for full retry window')
      // Status-guarded: only bounce a notice when THIS call closed a still-
      // pending row (a concurrent disable/removal purge may have failed it).
      if (markPendingFederatedFailed(msg.id, 'Abandoned: peer unreachable for full retry window')) {
        notifyDelegationFailed(msg, 'a társ a teljes türelmi ablakban elérhetetlen volt')
      } else {
        logger.warn({ id: msg.id }, 'markPendingFederatedFailed affected 0 rows (already closed concurrently)')
      }
      routerLoggedMisses.delete(msg.id)
      continue
    }
    if (attempts >= MAX_FEDERATED_PER_TICK) continue
    let result: Awaited<ReturnType<typeof sendFederatedMessage>>
    try {
      result = await sendFederatedMessage(msg, now)
    } catch (err) {
      // sendFederatedMessage classifies its own errors; this is a belt for
      // the unexpected -- never let one row kill the batch.
      result = { kind: 'retry', error: String(err) }
    }
    if (result.kind === 'skipped') continue // peer in backoff: no network attempt made
    attempts++
    if (result.kind === 'delivered') {
      const marked = markMessageDelivered(msg.id)
      if (marked && result.remoteId) {
        setMessageResult(msg.id, `fed:${msg.to_agent.split('/')[0]}:${result.remoteId}`)
      }
      if (!marked) {
        // The row was concurrently closed (bulk-fail on disable/removal, or
        // a manual PUT) while the send was in flight. The peer DID accept it
        // -- at-least-once semantics; the receiver's ref-dedup absorbs any
        // replay. Do NOT overwrite the closer's result text.
        logger.warn({ fedOut: true, id: msg.id, to: msg.to_agent }, 'Federated message concurrently closed during send; peer accepted (at-least-once)')
      }
      routerLoggedMisses.delete(msg.id)
      logger.info({ fedOut: true, id: msg.id, from: msg.from_agent, to: msg.to_agent, remoteId: result.remoteId }, 'Federated message delivered to peer inbox')
    } else if (result.kind === 'failed') {
      logger.warn({ fedOut: true, id: msg.id, to: msg.to_agent, error: result.error }, 'Federated message failed (terminal)')
      // Status-guarded: bounce the failure notice only if this call closed a
      // still-pending row (not a row a concurrent purge already failed).
      if (markPendingFederatedFailed(msg.id, result.error)) {
        notifyDelegationFailed(msg, result.error)
      } else {
        logger.warn({ id: msg.id }, 'markPendingFederatedFailed affected 0 rows (already closed concurrently)')
      }
      routerLoggedMisses.delete(msg.id)
    } else {
      // retry: row stays pending; log once per message id, not per tick.
      if (!routerLoggedMisses.has(msg.id)) {
        logger.warn({ fedOut: true, id: msg.id, to: msg.to_agent, error: result.error }, 'Federated message delivery failed, will retry')
        routerLoggedMisses.add(msg.id)
      }
    }
  }
}

export function startMessageRouter(): NodeJS.Timeout {
  return setInterval(async () => {
    // Re-entrancy guard: STT can hold a tick for up to 65s; skip new ticks
    // while the previous one is still in flight to prevent double-delivery.
    if (_tickRunning) return
    _tickRunning = true
    try {
      await runMessageRouterTick()
    } finally {
      _tickRunning = false
    }
  }, 5000)
}

// Per-receiver batched-message-id set for the CURRENT tick. Built by the
// pre-pass reconnect detector; consumed by the main loop to skip messages
// that were already summarized into a batch delivery.
let batchedMsgIdsThisTick: Set<number> = new Set()

/**
 * Summarize old pending messages for a reconnected agent into one batch delivery.
 * Marks the batched messages as 'done' and creates a single summary message that
 * the router will deliver on the next tick.
 *
 * Only called from the reconnect pre-pass, once per reconnect cycle per agent.
 */
function batchDeliverBacklog(agent: string, agentPending: AgentMessage[], now: number): void {
  // Split: messages older than BATCH_AGE_MS get batched; recent ones stay for
  // individual delivery. The age threshold is measured against the message's
  // own created_at, not the youngest in the batch.
  const old: typeof agentPending = []
  const recent: typeof agentPending = []
  for (const m of agentPending) {
    const age = now - m.created_at * 1000
    if (age > RECONNECT_BATCH_AGE_MS) {
      old.push(m)
    } else {
      recent.push(m)
    }
  }
  if (old.length === 0) return

  // Build a summary: who sent what, when (oldest first).
  const lines: string[] = [
    `[BACKLOG-SUMMARY] ${old.length} inter-agent message(s) received while you were away:`,
    '',
  ]
  const senders = new Map<string, number>()
  for (const m of old) {
    const sender = m.from_agent || 'unknown'
    senders.set(sender, (senders.get(sender) ?? 0) + 1)
    const dt = new Date(m.created_at * 1000).toISOString().replace('T', ' ').slice(0, 19)
    const preview = m.content.length > 120 ? m.content.slice(0, 120) + '…' : m.content
    lines.push(`[${dt}] ${sender}: ${preview}`)
  }
  lines.push('')
  const senderSummary = Array.from(senders.entries())
    .map(([s, n]) => `${s} (${n})`)
    .join(', ')
  lines.push(`Summary: ${old.length} old message(s) from ${senderSummary}. Check the message log for full details.`)

  const summaryContent = lines.join('\n')
  // Mark all batched messages as done. Use markMessageDone so they transition
  // cleanly (with COALESCE backfill for delivered_at if needed).
  for (const m of old) {
    markMessageDone(m.id, `batched into backlog summary for ${agent}`)
    batchedMsgIdsThisTick.add(m.id)
  }
  // Create ONE new pending message with the summary. It will be picked up by
  // the router on the next tick and delivered normally (or via PULL if main agent).
  createSystemMessage(agent, summaryContent)
  logger.info({
    agent,
    batchedCount: old.length,
    recentRemaining: recent.length,
    oldestBatched: old[0]?.created_at,
  }, 'message-router: reconnect-backlog batched — summary message created')
}

// One router pass: drain up to MAX_MESSAGES_PER_TICK pending inter-agent
// messages and inject each into its target tmux session. Extracted from the
// setInterval body so it can be exercised directly in unit tests (the
// _tickRunning re-entrancy guard stays in startMessageRouter, around the call).
export async function runMessageRouterTick(): Promise<void> {
    // Reset per-tick batched-message tracker.
    batchedMsgIdsThisTick = new Set()
    // Cap work per tick: process at most MAX_MESSAGES_PER_TICK messages, the
    // rest roll to the next 5s tick. Bounds a single tick's wall-time so a
    // backlog (e.g. after a delivery stall) can never make one tick run long
    // and starve the event loop -- the slow-tick half of the progressive-hang
    // pattern. The window is chosen FAIRLY across recipients (selectTickWindow,
    // card fc5748f5): the globally oldest rows of busy recipients used to fill it
    // and starve every other recipient, idle ones included. Each recipient's own
    // rows stay oldest first.
    //
    // Federated (slash-qualified) recipients are split out FIRST: they must
    // never reach the local path (agentSessionName / readAgentRemoteHost would
    // treat "sys/agent" as a nested filesystem path) and they have their own
    // budget so neither queue can starve the other.
    const allPending = getPendingMessages()
    const localPending: AgentMessage[] = []
    const federatedPending: AgentMessage[] = []
    for (const m of allPending) (isQualifiedId(m.to_agent) ? federatedPending : localPending).push(m)
    // Klodel 35737: urgent rows first in every recipient's queue (selectTickWindow keeps each recipient's order),
    // and a recipient with an urgent row is visited first in the round-robin, so a full window never leaves it out.
    const pending = selectTickWindow(orderPendingByPriority(localPending), MAX_MESSAGES_PER_TICK, MAIN_AGENT_ID)
    const now = Date.now()
    pruneGuardHolds(now)
    // ROUTERHOLD1028: a held row still counts only while it is still queued.
    const localPendingIds = new Set(localPending.map((m) => m.id))
    // ---- update absent/present tracking for all receivers in this tick ----
    // Rebuild the stuck-detector's view of which agents are absent RIGHT NOW.
    // Shared across all messages to the same agent (one sessionExistsOnHost call
    // per unique receiver per tick, not per message). Cache the results so the
    // main loop can reuse them instead of re-calling sessionExistsOnHost.
    const receiversInTick = new Set<string>()
    for (const m of pending) {
      if (m.to_agent !== MAIN_AGENT_ID) receiversInTick.add(m.to_agent)
    }
    const absentNow = new Set<string>()
    const presentNow = new Set<string>()
    // agent -> {exists: bool, host, session} cached lookup for the main loop.
    const agentSessionCache = new Map<string, {host: string | null, session: string, exists: boolean, worksource: boolean}>()
    for (const agent of receiversInTick) {
      const host = readAgentRemoteHost(agent)
      const session = agentSessionName(agent)
      const exists = sessionExistsOnHost(host, session)
      // Read once per receiver per tick, not once per message: the flag decides
      // the whole delivery path below and a per-message read would re-open the
      // same config file for every queued item.
      agentSessionCache.set(agent, { host, session, exists, worksource: readAgentWorksourceChannel(agent) })
      if (exists) {
        presentNow.add(agent)
      } else {
        absentNow.add(agent)
      }
    }
    // Reconnect detection: agent was absent on the last tick, now present.
    for (const agent of presentNow) {
      // Worksource agents are exempt: backlog batching exists because a tmux
      // pane that was gone missed everything and typing 40 messages in a row
      // would wedge it. A queue directory misses nothing -- the items are still
      // in pending/ and get handed over one at a time, acknowledged one at a
      // time. Summarising them away would DISCARD work that was never lost.
      if (agentSessionCache.get(agent)?.worksource) continue
      if (agentWasAbsent.has(agent) && !agentBatchedThisReconnect.has(agent)) {
        // Check if this agent qualifies for backlog batching.
        const agentPending = getPendingMessages(agent)
        if (agentPending.length > RECONNECT_BATCH_THRESHOLD) {
          const oldestAge = now - agentPending[0].created_at * 1000
          if (oldestAge > RECONNECT_BATCH_AGE_MS) {
            logger.warn({ agent, pendingCount: agentPending.length, oldestAgeMs: oldestAge },
              'message-router: reconnect-backlog batch — summarizing old messages')
            batchDeliverBacklog(agent, agentPending, now)
            agentBatchedThisReconnect.add(agent)
          }
        }
      }
    }
    // Maintain absent-set: agents absent now will be checked next tick for reconnect.
    for (const agent of absentNow) {
      agentWasAbsent.add(agent)
      agentBatchedThisReconnect.delete(agent) // reset batched flag on new absence
      agentStuckSince.delete(agent)           // absent = not stuck, just gone
    }
    for (const agent of presentNow) {
      agentWasAbsent.delete(agent)
    }
    updateAbsenceClocks(agentAbsentSince, absentNow, now, lastRouterTickAt, ROUTER_OBSERVATION_GAP_MS)
    lastRouterTickAt = now
    if (now - lastRequeueScanAt >= REQUEUE_SCAN_INTERVAL_MS) {
      lastRequeueScanAt = now
      // Re-queued rows are picked up from the next tick on (this tick's window is fixed).
      requeueAbandonedOnReturn(now, (agent) => sessionExistsOnHost(readAgentRemoteHost(agent), agentSessionName(agent)))
    }

    // Federated (slash-qualified) recipients delivered over the HTTPS bridge,
    // on their own budget so neither queue starves the other.
    await deliverFederatedBatch(federatedPending, now)

    for (const msg of pending) {
      // Skip messages already batched by the reconnect pre-pass: they are
      // 'done' in the DB now but still appear in our snapshot slice.
      if (batchedMsgIdsThisTick.has(msg.id)) continue
      // Per-message fault isolation: a throw from any helper (e.g. safeJoin
      // on a '..'-bearing to_agent) previously escaped the whole tick through
      // the catch-less try/finally, aborting delivery for every younger
      // message and retrying the same poison row forever -- permanent
      // head-of-line blockage of ALL local delivery. Mark it failed instead.
      try {
      const ageMs = now - msg.created_at * 1000
      // The main agent runs in `${MAIN_AGENT_ID}-channels`, not `agent-${name}`,
      // so agentSessionName() would miss it and strand every sub-agent → main
      // message as pending forever. Mirror the scheduler's session resolution.
      const isMainAgent = msg.to_agent === MAIN_AGENT_ID
      // PULL MODEL: the main agent drains its OWN inbox each turn (the
      // drain-inbox endpoint + UserPromptSubmit hook), so the router does NOT
      // tmux-inject into its perpetually-busy channel session -- that race is
      // what stalled inter-agent delivery to the main agent for ~1h on a busy
      // day. Leave the message pending; the next main-agent turn claims it
      // atomically. Sub-agents keep the tmux-inject path (they have idle gaps).
      //
      // WAKEUP: owned by the inbox-nudge-watcher, NOT by this router. The
      // wakeup that used to live here (#538) predates that watcher (#557)
      // and was never removed, so two engines nudged the
      // same pane -- and this one fired BLIND: waitForIdle:false, no readiness
      // check, no staleness tracking, once per 45s cooldown for as long as the
      // row stayed pending. Against a mid-turn pane that lands as a queued
      // mid-turn message, not a prompt submit: no UserPromptSubmit, so no
      // drain-inbox call, so no claim -- the row stays pending and the cooldown
      // re-arms -- observed as four such injections in three minutes for a
      // single message, five main-agent turns burned, nothing delivered.
      // The watcher does the same job correctly (double-capture-confirmed idle,
      // abort-on-busy send, stale-spell escalation, owner alert, hourly budget),
      // so the router simply leaves the row for the PULL path to claim.
      if (isMainAgent) continue
      // Use cached session data from the pre-pass (one sessionExistsOnHost call
      // per unique receiver per tick). Fall back to a direct call for agents not
      // in the pending set (shouldn't happen, but safe).
      const cached = agentSessionCache.get(msg.to_agent)
      const session = cached?.session ?? agentSessionName(msg.to_agent)
      const host = isMainAgent ? null : cached?.host ?? readAgentRemoteHost(msg.to_agent)
      const sessionExists = cached?.exists ?? sessionExistsOnHost(host, session)
      // Opt-in queue delivery. EVERY tmux-shaped gate below is skipped for these
      // agents, and that is the point rather than a shortcut: "session absent",
      // "session busy" and "session stuck" are all statements about a KEYBOARD.
      // An item written into the queue directory waits there for an agent that
      // is busy, and is still there for an agent that has not started yet -- so
      // abandoning it, or counting the wait as a stall, would invent a failure
      // the queue does not have. The stuck escalation is the sharpest case: it
      // tells the operator to consider a restart, and firing it at a merely busy
      // worksource agent would be a false alarm with a destructive suggestion.
      const usesWorksource = cached?.worksource ?? readAgentWorksourceChannel(msg.to_agent)

      // ...BUT the carve-out needs POSITIVE EVIDENCE that the queue is actually
      // being served, not just that the agent opted in (2026-09-03, PR #1099
      // review). The reviewer measured the hole: a worksource agent parks on
      // the MCP server-approval dialog at startup, the router keeps writing to
      // pending/, and every stall gate is already switched off underneath it --
      // so from the outside the item looks delivered and nobody is working on
      // it. That is the exact failure this PR set out to remove.
      //
      // Evidence, in the weakest form that still closes the hole: the session
      // must EXIST and must not be parked on a first-run/approval dialog. A
      // parked pane means the channel is not up, so the tmux-shaped gates
      // (abandon / not-running / not-ready) must apply again -- they are the
      // only thing that will report it.
      const parkedGate = usesWorksource && sessionExists
        ? detectsFirstRunGate(capturePane(session, host) ?? '')
        : null
      const worksourceServing = usesWorksource && sessionExists && parkedGate == null
      if (usesWorksource && !worksourceServing) {
        logger.warn({ id: msg.id, to: msg.to_agent, session, sessionExists, parkedGate },
          'worksource agent is not serving its queue (session absent or parked on a startup dialog) -- keeping the tmux stall gates armed')
      }

      const absentSince = agentAbsentSince.get(msg.to_agent)
      const observedAbsentMs = absentSince === undefined ? 0 : now - absentSince
      if (!worksourceServing && shouldAbandon(sessionExists, ageMs, MESSAGE_ABANDON_WINDOW_MS, observedAbsentMs)) {
        const reason = absentAbandonReason(msg.result)
        logger.warn({ id: msg.id, from: msg.from_agent, to: msg.to_agent, ageMs, observedAbsentMs, final: reason === ABANDON_REASON_ABSENT_AGAIN }, 'Agent message abandoned: target session absent for full retry window')
        if (!markMessageFailed(msg.id, reason)) {
          logger.warn({ id: msg.id }, 'markMessageFailed affected 0 rows (deleted concurrently?)')
        }
        notifyOrchestratorOfFailedHandoff(msg, reason === ABANDON_REASON_ABSENT
          ? 'target session was absent for the entire retry window. It is re-sent automatically ONCE when the session returns (within 24 h) -- do NOT re-send it by hand'
          : 'target session was absent for the entire retry window AGAIN, after one automatic re-send. No further automatic re-send')
        routerInjectFailures.delete(msg.id)
        routerLoggedMisses.delete(msg.id)
        continue
      }

      if (!worksourceServing && !sessionExists) {
        if (!routerLoggedMisses.has(msg.id)) {
          logger.warn({ id: msg.id, to: msg.to_agent, session }, 'Agent message target session not running, will retry')
          routerLoggedMisses.add(msg.id)
        }
        continue
      }

      // GUARDHOLD1013: see shouldHoldForGuard. Placed after the absent-session
      // gates (a held row's session exists: await-handoff stands down when the
      // agent stops) and before the readiness gate, so a held row does not feed
      // the stuck-session escalation either.
      {
        const hold = deliveryHoldCheck ? deliveryHoldCheck(msg.to_agent) : null
        const holdReason = hold?.reason ?? null
        const held = guardHeldSince.get(msg.id)
        const heldSince = held?.since
        if (hold && shouldHoldForGuard(holdReason, msg.from_agent, heldSince, now, hold.maxMs, msg.content ?? '', msg.priority)) {
          if (held === undefined) {
            guardHeldSince.set(msg.id, { since: now, maxMs: hold.maxMs, agent: msg.to_agent })
            logger.info({ id: msg.id, from: msg.from_agent, to: msg.to_agent, holdReason, capMs: hold.maxMs },
              'message-router: holding delivery until the context-guard restart')
          } else {
            held.maxMs = hold.maxMs
          }
          // ROUTERHOLD1028: see formatDeliveryHeldAlert. Rows past the cap are
          // being delivered, not held, so they do not count.
          if (!guardHoldAlerted.has(msg.to_agent)) {
            const heldSinceMs: number[] = []
            for (const [id, h] of guardHeldSince) {
              if (h.agent === msg.to_agent && localPendingIds.has(id) && !guardHoldCapLogged.has(id)) heldSinceMs.push(h.since)
            }
            const alert = formatDeliveryHeldAlert(msg.to_agent, MAIN_AGENT_ID, heldSinceMs, now, hold)
            if (alert) {
              guardHoldAlerted.add(msg.to_agent)
              try {
                createSystemMessage(MAIN_AGENT_ID, alert)
                logger.warn({ to: msg.to_agent, heldCount: heldSinceMs.length, oldestHeldMs: now - Math.min(...heldSinceMs), holdReason, detail: hold.detail ?? null },
                  'delivery-held surfaced to orchestrator')
              } catch (err) {
                logger.warn({ err, agent: msg.to_agent }, 'Failed to enqueue delivery-held notification')
              }
            }
          }
          continue
        }
        if (holdReason == null) {
          guardHeldSince.delete(msg.id)
          guardHoldAlerted.delete(msg.to_agent)
        } else if (heldSince !== undefined && !guardHoldCapLogged.has(msg.id)) {
          // Over the cap: the entry is KEPT, so a row that is still not deliverable
          // (busy pane) is not re-held for another full cap on the next tick.
          guardHoldCapLogged.add(msg.id)
          logger.warn({ id: msg.id, to: msg.to_agent, holdReason, heldMs: now - heldSince },
            'message-router: guard hold exceeded its cap -- delivering anyway')
        }
      }

      const ready = worksourceServing || (await isSessionReadyForPrompt(session, host))
      // Klodel 35737: an urgent row does not wait for the busy pane's idle gap (see urgentTypeIntoBusyPane).
      const urgentIntoBusy = !ready && msg.priority === 'urgent' && urgentTypeIntoBusyPane(capturePane(session, host))
      if (urgentIntoBusy) {
        logger.info({ id: msg.id, from: msg.from_agent, to: msg.to_agent, session },
          'message-router: urgent message -- typing into the busy pane (queued command), not waiting for idle')
      }
      if (!ready && !urgentIntoBusy) {
        // A self-drafted feedback modal ("Bug report drafted ... 0 to dismiss")
        // holds the pane in a not-ready state, and the pre-flight dismissal in
        // sendPromptToSession never runs because this gate short-circuits
        // first. Measured twice on 2026-08-31 on agent-samu: 10 minutes
        // not-ready, 10 queued messages, the second time AFTER the pre-flight
        // dismissal had shipped -- the fix was in the wrong place for this
        // path. Clear it here and re-read readiness ONCE; only a still-held
        // pane falls through to the stuck bookkeeping below.
        if (await clearFeedbackModalAndRecheck(session, host)) {
          agentStuckSince.delete(msg.to_agent)
          routerLoggedMisses.delete(msg.id)
          continue // cleared; deliver on the next tick
        }
        // ---- session-stuck detection (card 2922e380 thread a) ----
        // Track how long this session has been continuously not-ready.
        const stuckStart = agentStuckSince.get(msg.to_agent)
        if (!stuckStart) {
          agentStuckSince.set(msg.to_agent, now)
        } else if (now - stuckStart > STUCK_ESCALATE_MS) {
          // Past the normal threshold -- now, and only now, read the pane. A
          // session mid-turn is not-ready for the same reason a wedged one is,
          // so the queue side alone cannot tell them apart; the pane can.
          // Capturing here (rather than every tick) keeps the healthy path at
          // zero extra tmux calls.
          const stuckMs = now - stuckStart
          const pane = capturePane(session, host)
          const paneState = pane != null ? detectPaneState(pane) : null
          if (shouldEscalateStuckSession(paneState, stuckMs)) {
            // Session has been continuously stuck past the escalation threshold.
            // Log at warn level so monitoring/revival tooling can act — the
            // stuck-input-watcher and channel-monitor pick these patterns up.
            const pendingMsgCount = pending.filter(m => m.to_agent === msg.to_agent).length
            logger.warn({
              to: msg.to_agent, session,
              stuckDurationMs: stuckMs,
              pendingMsgCount,
              paneState,
            }, 'message-router: session STUCK — continuously not-ready past escalation threshold')
            // Card 0a641b52: a log line nobody reads is not an alert. Surface the
            // stall to the main agent's inbox so it can run the delivery-stall
            // diagnosis (pane state, full context, restart). The escalation-window
            // reset below doubles as the notification cooldown.
            // The pane is already in hand; ask it whether the "stall" is in
            // fact an unanswered permission prompt, so the alert can say what
            // the reader has to DO (answer it) instead of what would destroy
            // the work (restart it).
            const awaitingPermission = pane != null && detectsPermissionDialog(pane)
            const permissionAsk = awaitingPermission && pane != null ? permissionPromptSummary(pane) : null
            // Card 41a0c3a3: a plan usage limit gets its own sentence (the reset
            // time, "not a restart") and ONE alert per wall instead of one per
            // escalation window.
            const quotaWall = pane != null ? detectQuotaWall(pane) : null
            const wallStep = quotaWallEscalation(quotaWall, awaitingPermission, paneState, agentQuotaWallAlerted.get(msg.to_agent), now)
            if (wallStep.kind === 'silent') {
              logger.info({
                to: msg.to_agent, session, stuckDurationMs: stuckMs, resetsAt: quotaWall?.resetsAt ?? null,
              }, 'message-router: session at the plan usage limit -- this wall was already alerted, staying quiet')
            } else {
              if (wallStep.kind === 'alert') agentQuotaWallAlerted.set(msg.to_agent, { key: wallStep.key, at: now })
              notifyOrchestratorOfStuckSession(msg.to_agent, session, stuckMs, pendingMsgCount, paneState, awaitingPermission, permissionAsk, wallStep.kind === 'alert' ? quotaWall : null, pane != null && detectsAutocompactOffer(pane))
            }
            // Reset timer so we don't spam every tick; re-escalate after another window.
            agentStuckSince.set(msg.to_agent, now)
          } else {
            // Busy pane before the long watchdog: working, not wedged. The timer
            // is deliberately NOT reset -- it has to keep running so a turn that
            // never ends still reaches BUSY_STUCK_ESCALATE_MS.
            logger.debug({
              to: msg.to_agent, session, stuckDurationMs: stuckMs, paneState,
            }, 'message-router: not-ready but pane is busy — deferring stuck escalation')
          }
        }
        // Stale-parked-input janitor: a non-submitted line stuck in the input
        // box (e.g. a weak local model that typed its heartbeat reply into the
        // box instead of ending the turn) keeps isSessionReadyForPrompt false
        // forever, so this message -- and every later one -- strands as pending
        // and the channel silently wedges. Once a message has waited long enough,
        // clear a STABLE parked input so delivery resumes next tick. clearStale
        // ParkedInput only fires on the idle 'typing' state with text unchanged
        // across a settle, so it never clobbers a session that is actually
        // processing or input a human/agent is mid-typing.
        if (ageMs > JANITOR_PARKED_MIN_AGE_MS && await clearStaleParkedInput(session, host)) {
          routerLoggedMisses.delete(msg.id)
          continue // input cleared; deliver on the next tick
        }
        if (!routerLoggedMisses.has(msg.id)) {
          logger.warn({ id: msg.id, to: msg.to_agent, session }, 'Agent message target session busy, will retry')
          routerLoggedMisses.add(msg.id)
        }
        continue
      }

      // Session is ready — clear stuck tracking.
      agentStuckSince.delete(msg.to_agent)

      // Classify (channel-inbound / trusted-peer / untrusted) + reject an empty
      // from_agent -- SINGLE SOURCE in agent-message-wrap so the router and the
      // main-agent pull endpoint frame messages identically (no security drift).
      // Trace context (card def5a189): stamp if not yet set. channel-inbound
      // messages (user → agent) are excluded -- only inter-agent spans.
      const cls = classifyAgentMessage(msg.from_agent, msg.to_agent)
      if (!cls) {
        logger.warn({ id: msg.id, rawFrom: msg.from_agent }, 'Agent message rejected: from_agent empty after sanitize')
        if (!markMessageFailed(msg.id, 'Invalid or empty from_agent')) {
          logger.warn({ id: msg.id }, 'markMessageFailed affected 0 rows (deleted concurrently?)')
        }
        routerLoggedMisses.delete(msg.id)
        continue
      }
      const { category, safeFrom: safeFromAgent } = cls
      const isChannelInbound = category === 'channel-inbound'
      const trusted = category === 'trusted-peer'

      // Stamp trace context onto inter-agent messages (not channel-inbound).
      // Uses the in-memory deliveredTraceCtx to inherit from the last delivered
      // message's span -- this is the middleware propagation (no agent-side protocol).
      let traceCtx: { trace_id: string; span_id: string } | null = null
      if (!isChannelInbound) {
        const effective = msg.trace_id && msg.span_id
          ? { trace_id: msg.trace_id, span_id: msg.span_id }
          : stampTraceOnMessage(msg, now)
        traceCtx = effective
      }

      // Voice auto-mode: if this is a channel-inbound voice message, run STT
      // and update the last-inbound-modality flag. The decision (STT or not)
      // lives HERE so both the inbound transcript injection and the modality
      // flag are set in one place, with full knowledge of agent-id + chat-id.
      let deliveryContent = msg.content
      if (isChannelInbound) {
        const voiceFileId = extractVoiceFileId(msg.content)
        const chatId = extractChatId(msg.content)
        if (voiceFileId && chatId) {
          // Always record modality so auto-mode TTS can fire on reply.
          setLastInboundModality(msg.to_agent, chatId, 'voice')
          // Inbound STT runs when the agent speaks back (responseMode voice/auto,
          // the historical path) or when transcription was switched on
          // explicitly (per-agent voice.transcribeInbound, or the install-wide
          // VOICE_TRANSCRIBE_INBOUND default). Off by default for text-mode
          // agents, so an existing install does not start running
          // faster-whisper on every inbound voice note after an update.
          if (shouldTranscribeInboundVoice(readAgentVoiceConfig(msg.to_agent), VOICE_TRANSCRIBE_INBOUND)) {
            // Attempt STT; on failure fall through to raw voice block.
            const transcript = await callVoiceSTT(voiceFileId, msg.to_agent)
            if (transcript) {
              deliveryContent = injectTranscript(msg.content, transcript)
              logger.info({ id: msg.id, agent: msg.to_agent }, 'message-router: voice STT applied')
              // TTS directive is injected by the UserPromptSubmit hook (voice-reply-directive.py)
              // which fires on every delivery path, not just coordinator-relay.
            } else {
              logger.warn({ id: msg.id, agent: msg.to_agent }, 'message-router: STT failed, delivering raw voice block')
            }
          }
        } else if (chatId) {
          // Text message: record modality so a previous voice flag is cleared.
          setLastInboundModality(msg.to_agent, chatId, 'text')
        }
      }

      try {
        // RE-READ before sending. The work set of this tick is a SNAPSHOT taken
        // at the top (getPendingMessages into an array), and everything below
        // has been working from that copy: session lookups, the readiness gate,
        // voice STT -- which the re-entrancy guard notes can hold a tick for up
        // to 65 seconds on its own. With up to MAX_MESSAGES_PER_TICK rows sent
        // serially, the gap between reading a row and sending it is the length
        // of the tick, not an instant.
        //
        // Anything that closed the row in that gap is invisible to the snapshot:
        // a sender withdrawing its own queued message, an operator fixing a row,
        // a concurrent path closing it. The message goes out regardless, which
        // is the one outcome nobody asked for -- the row already says it should
        // not be delivered.
        //
        // One indexed lookup of one column, placed as late as possible (after
        // STT, immediately before the send) so the blind window it leaves is as
        // small as the code allows. A row that is no longer 'pending' -- or no
        // longer there at all -- is skipped and NOT re-closed: it already has a
        // terminal state and, usually, a reason; overwriting that would erase
        // who closed it and why.
        const liveStatus = getMessageStatus(msg.id)
        if (liveStatus !== 'pending') {
          logger.info(
            { id: msg.id, from: msg.from_agent, to: msg.to_agent, liveStatus },
            'message-router: row is no longer pending at send time, skipping delivery',
          )
          continue
        }
        // channel-inbound carries the STT-applied deliveryContent; the agent
        // wrap (trusted/untrusted) carries the raw content. Single-source frame.
        // msgId passed so receiving agents can write back via PUT /api/messages/:id.
        const content = isChannelInbound ? deliveryContent : msg.content
        // Freshness/supersession signal: only meaningful for inter-agent
        // messages (channel-inbound are user messages with no sender-supersede
        // concept). Skip the DB count for channel-inbound to avoid needless work.
        const freshness = isChannelInbound
          ? undefined
          : { ageMs, newerFromSameSender: countNewerMessagesFromSameSender(msg.from_agent, msg.to_agent, msg.id) }
        const { prefix, wrapped } = wrapAgentMessageForDelivery(category, safeFromAgent, msg.from_agent, content, msg.id, msg.origin_note, freshness)
        // What the recipient inherits as trace context after this delivery:
        // the head's, unless a multi-envelope batch below ends on a later row.
        let traceCtxToRecord: { trace_id: string; span_id: string } | null = traceCtx
        // Set only on the keyboard (tmux) path: when the keys started going out,
        // and which batch mates rode along with the head row.
        let turnCheckSentAt: number | null = null
        const turnCheckIds: number[] = []
        // C106C3FF: transcript sizes at that moment, so the check reads from
        // here instead of a fixed tail that later output can push it out of.
        let turnCheckOffsets: Map<string, number> | null = null
        // Inline preamble so a fresh session (post hard-restart) doesn't miss
        // the context that explains the tag semantics.
        if (usesWorksource) {
          // Hand it to the queue instead of the keyboard. The reader turns the
          // file into a real turn and takes an acknowledgment back.
          //
          // WHAT 'delivered' MEANS HERE, stated plainly because it is weaker
          // than it sounds and stronger than what it replaces: it means the item
          // is durably queued, NOT that the agent has processed it. That is a
          // strict improvement on the tmux path, where 'delivered' has always
          // meant "we pressed some keys at a pane" -- which is exactly the claim
          // that turned out to be false on the two cortex-router wedges. An item
          // the agent never acknowledges is re-offered by the reader after its
          // ack timeout, so a lost hand-off self-heals; the DB row does not have
          // to model that.
          //
          // enqueue returns false when the id is already in pending/active/done.
          // That is not an error: a tick that could not confirm its own write
          // retries, and re-queueing would hand the agent the same work twice.
          const itemId = worksourceItemId(msg.id)
          const queued = enqueueWorksourceItem(msg.to_agent, itemId, prefix + wrapped, {
            from: safeFromAgent,
            category,
            message_id: msg.id,
            ...(traceCtx ?? {}),
          })
          logger.info({ id: msg.id, to: msg.to_agent, itemId, queued }, queued
            ? 'message-router: queued to worksource'
            : 'message-router: worksource item already present, not re-queued')
        } else {
          turnCheckSentAt = Date.now()
          if (!isChannelInbound) turnCheckOffsets = snapshotTranscriptOffsets(msg.to_agent, host)
          // MULTI-ENVELOPE INJECTION (B1F38C8C): while the pane is free, take the
          // OTHER pending inter-agent rows for this same recipient from the
          // tick's snapshot and send them in this one injection, each with its
          // own envelope. Opt-in per recipient (ROUTER_BATCH_INJECT_AGENTS), so
          // it is measured on one agent before it is widened. Channel-inbound
          // rows (user messages, possibly voice/STT) stay on the serial path.
          // An urgent row typed into a busy pane goes alone: its batch mates are normal rows that wait for idle.
          const mates = urgentIntoBusy ? { items: [], rows: [], remaining: 0, lastTraceCtx: null } : collectBatchMates(pending, msg, now, agentSessionCache)
          if (urgentIntoBusy) {
            // The last look happens inside the send lane, right before the first key: a pane that turned into a
            // permission prompt meanwhile gets nothing, and the row stays pending for the next tick.
            const sent = await sendPromptToSession(session, prefix + wrapped, host, { waitForIdle: false, emitGuard: urgentEmitRefusal })
            if (sent !== 'sent') {
              logger.warn({ id: msg.id, to: msg.to_agent, sent }, 'message-router: urgent busy-pane send refused at the last look; will retry')
              continue
            }
          } else if (mates.items.length > 0) {
            const text = composeBatchInjection([{ prefix, wrapped }, ...mates.items], mates.remaining)
            await sendPromptToSession(session, text, host)
            // The head row is marked delivered by the shared code below; the
            // mates are marked here and skipped by the loop via
            // batchedMsgIdsThisTick, exactly like the reconnect batch.
            for (const mate of mates.rows) {
              if (!markMessageDelivered(mate.id)) {
                logger.warn({ id: mate.id }, 'markMessageDelivered affected 0 rows (deleted concurrently?)')
              }
              batchedMsgIdsThisTick.add(mate.id)
              turnCheckIds.push(mate.id)
              routerInjectFailures.delete(mate.id)
              routerLoggedMisses.delete(mate.id)
              logger.info({ id: mate.id, from: mate.from_agent, to: mate.to_agent, batchHead: msg.id }, 'Agent message delivered (multi-envelope batch)')
            }
            // The recipient inherits the LAST message's trace, as it would after
            // a serial delivery of the same rows (each of which overwrote the
            // previous). Recorded via traceCtxToRecord so the shared line below
            // does not put the head's context back on top of it.
            if (mates.lastTraceCtx) traceCtxToRecord = mates.lastTraceCtx
            logger.info({ head: msg.id, to: msg.to_agent, batchSize: mates.items.length + 1, remaining: mates.remaining }, 'message-router: multi-envelope injection')
          } else {
            await sendPromptToSession(session, prefix + wrapped, host)
          }
        }
        if (!markMessageDelivered(msg.id)) {
          logger.warn({ id: msg.id }, 'markMessageDelivered affected 0 rows (deleted concurrently?)')
        }
        // ROUTERSAWTURN824: 'delivered' above means "keys were pressed". Look in
        // the recipient's transcript a grace period later and tell the main
        // agent if the prompt never arrived. Keyboard deliveries only (the
        // worksource path has its own ack), and only rows that carry an
        // envelope msg_id (channel-inbound has none to look for). Async and
        // fire-and-forget: it neither delays nor blocks this loop.
        if (turnCheckSentAt != null && !isChannelInbound) {
          scheduleDeliveryTurnCheck({ toAgent: msg.to_agent, msgIds: [msg.id, ...turnCheckIds], sentAtMs: turnCheckSentAt, host, offsets: turnCheckOffsets })
        }
        // Propagate trace context: the receiving agent inherits this trace_id
        // and span_id so its next outbound message continues the same chain.
        if (traceCtxToRecord) {
          deliveredTraceCtx.set(msg.to_agent, traceCtxToRecord)
        }
        routerInjectFailures.delete(msg.id)
        routerLoggedMisses.delete(msg.id)
        logger.info({ id: msg.id, from: msg.from_agent, to: msg.to_agent, category, traceId: traceCtx?.trace_id }, 'Agent message delivered')
      } catch (err) {
        // An inject throw is usually transient (pane un-ready at the instant of
        // send-keys). Retry across ticks instead of the old silent instant-fail;
        // only give up after MAX_INJECT_FAILURES consecutive throws, and then
        // surface the failure to the orchestrator so it is never silent.
        const failCount = (routerInjectFailures.get(msg.id) ?? 0) + 1
        routerInjectFailures.set(msg.id, failCount)
        if (!shouldGiveUpOnInject(failCount, MAX_INJECT_FAILURES)) {
          logger.warn({ err, id: msg.id, failCount }, 'Failed to inject agent message, will retry next tick')
          continue
        }
        logger.error({ err, id: msg.id, failCount }, 'Failed to inject agent message after retries, giving up')
        if (!markMessageFailed(msg.id, `Failed to inject into tmux session after ${failCount} attempts`)) {
          logger.warn({ id: msg.id }, 'markMessageFailed affected 0 rows (deleted concurrently?)')
        }
        notifyOrchestratorOfFailedHandoff(msg, `tmux inject failed ${failCount}x`)
        routerInjectFailures.delete(msg.id)
        routerLoggedMisses.delete(msg.id)
      }
      } catch (err) {
        logger.warn({ err, id: msg.id, to: msg.to_agent }, 'Agent message processing threw; marking failed so the queue cannot wedge')
        if (!markMessageFailed(msg.id, `Delivery error: ${String(err).slice(0, 200)}`)) {
          logger.warn({ id: msg.id }, 'markMessageFailed affected 0 rows (deleted concurrently?)')
        }
        routerLoggedMisses.delete(msg.id)
      }
    }

    // Independently of the inter-agent queue above: wake idle sub-agents whose
    // Telegram inbox (inbox-pending.jsonl) has stuck inbound messages the drain
    // hook cannot pull without a turn. No-op unless SUBAGENT_TELEGRAM_WAKE_ENABLED
    // (default off); when enabled it is cheap statSync-gated so an empty fleet
    // costs one stat per agent and no tmux I/O.
    void maybeWakeSubAgentsForTelegram(now)
}

// ---- multi-envelope batch mates (B1F38C8C) ---------------------------------
// From the tick's snapshot, the OTHER pending inter-agent rows addressed to
// the head row's recipient, in ascending id, up to the recipient's cap. Each
// mate is re-read for liveness (same rule as the head: a row that is no longer
// pending at send time is not sent), classified and wrapped with its own
// envelope, trace-stamped, and given its OWN freshness suffix computed now --
// so an older row whose newer sibling rides in the same batch is annotated.
// `remaining` is the recipient's REAL pending count beyond this batch, read
// from the DB at compose time -- NOT the snapshot's leftover. The snapshot is
// the tick window (selectTickWindow), capped at MAX_MESSAGES_PER_TICK rows across
// every recipient, so a recipient whose rows fit the batch cap inside the
// snapshot can still have more rows beyond it; a snapshot-local count
// would then say "nothing else waits" from a truncated view. Measured by the
// reviewer (#1415): the pending set exceeded 25 in 38 separate episodes over
// 30 days, peak 43, i.e. exactly in the congested moments this feature is
// for. The DB count includes every still-pending row for the recipient
// (channel-inbound ones too: they wait in the same queue and arrive serially),
// and excludes rows that are no longer pending, so a mate skipped by the
// liveness check below is not counted as waiting either.
function collectBatchMates(
  pending: AgentMessage[],
  head: AgentMessage,
  now: number,
  agentSessionCache: Map<string, {host: string | null, session: string, exists: boolean, worksource: boolean}>,
): { items: { prefix: string; wrapped: string }[]; rows: AgentMessage[]; remaining: number; lastTraceCtx: { trace_id: string; span_id: string } | null } {
  const empty = { items: [], rows: [], remaining: 0, lastTraceCtx: null }
  const cap = batchInjectCapFor(head.to_agent)
  if (cap < 2) return empty
  if (agentSessionCache.get(head.to_agent)?.worksource) return empty
  const items: { prefix: string; wrapped: string }[] = []
  const rows: AgentMessage[] = []
  let lastTraceCtx: { trace_id: string; span_id: string } | null = null
  const start = pending.indexOf(head) + 1
  for (let i = start; i < pending.length; i++) {
    const m = pending[i]
    if (m.to_agent !== head.to_agent) continue
    if (m.id <= head.id) continue                 // ascending only
    if (batchedMsgIdsThisTick.has(m.id)) continue
    const cls = classifyAgentMessage(m.from_agent, m.to_agent)
    if (!cls || cls.category === 'channel-inbound' || cls.category === 'federated') continue
    if (items.length >= cap - 1) break
    if (getMessageStatus(m.id) !== 'pending') continue
    const effective = m.trace_id && m.span_id
      ? { trace_id: m.trace_id, span_id: m.span_id }
      : stampTraceOnMessage(m, now)
    const freshness = { ageMs: now - m.created_at * 1000, newerFromSameSender: countNewerMessagesFromSameSender(m.from_agent, m.to_agent, m.id) }
    const { prefix, wrapped } = wrapAgentMessageForDelivery(cls.category, cls.safeFrom, m.from_agent, m.content, m.id, m.origin_note, freshness)
    items.push({ prefix, wrapped })
    rows.push(m)
    if (effective) lastTraceCtx = effective
  }
  if (items.length === 0) return empty
  // Real count, at compose time: everything still pending for this recipient
  // that is not in this injection. The head and the mates are still 'pending'
  // in the DB here (they are marked delivered only after the send succeeds).
  const inBatch = new Set<number>([head.id, ...rows.map((r) => r.id)])
  const remaining = getPendingMessages(head.to_agent).filter((r) => !inBatch.has(r.id)).length
  return { items, rows, remaining, lastTraceCtx }
}

// ---- voice helpers (message-router level) ----------------------------------

// Should the router transcribe an inbound voice note for this agent?
// - responseMode 'voice' / 'auto': always (unchanged historical behaviour --
//   an agent that answers with speech has to understand speech).
// - responseMode 'text': only when opted in. The per-agent
//   voice.transcribeInbound wins when set (true or false); otherwise the
//   install-wide default (VOICE_TRANSCRIBE_INBOUND, off unless configured).
export function shouldTranscribeInboundVoice(
  voiceCfg: Pick<AgentVoiceConfig, 'responseMode' | 'transcribeInbound'>,
  installDefault: boolean,
): boolean {
  if (voiceCfg.responseMode !== 'text') return true
  return voiceCfg.transcribeInbound ?? installDefault
}

// Extract attachment_file_id from a <channel ... attachment_kind="voice" attachment_file_id="..."> block.
function extractVoiceFileId(content: string): string | null {
  if (!content.includes('attachment_kind="voice"')) return null
  const m = content.match(/attachment_file_id="([^"]+)"/)
  return m ? m[1] : null
}

// Extract chat_id from a <channel chat_id="..."> block.
function extractChatId(content: string): string | null {
  const m = content.match(/chat_id="([^"]+)"/)
  return m ? m[1] : null
}

// Replace the voice attachment block with a transcript prefix.
// Removes attachment_kind and attachment_file_id attributes; prepends [Hang átirat]:.
function injectTranscript(content: string, transcript: string): string {
  // Strip the attachment attributes from the opening tag
  let result = content
    .replace(/\s*attachment_kind="voice"/, '')
    .replace(/\s*attachment_file_id="[^"]*"/, '')
  // Replace the body with the transcript unconditionally (handles empty, "(empty message)", and caption).
  // Replacer function avoids $1/$& special-pattern interpretation in the transcript string.
  result = result.replace(
    /(<channel[^>]*>)[\s\S]*?(<\/channel>)/,
    (_m, open: string, close: string) => `${open}\n[Hang átirat]: ${transcript}\n${close}`,
  )
  return result
}

// Transcribe an inbound voice message. Calls transcribeVoiceFile() DIRECTLY
// (in-process) instead of self-HTTP'ing to /api/voice/stt: the old fetch to
// the same process's dashboard (65s AbortSignal) ran on the tick and coupled
// delivery to the HTTP server -- under sustained voice traffic it progressively
// throttled the event loop (/api/agents 73ms -> 12s -> timeout). The whisper
// subprocess keeps its own 60s timeout inside transcribeVoiceFile, so this can
// never hang the tick beyond that. Returns the transcript, or null on failure.
async function callVoiceSTT(fileId: string, agentId: string): Promise<string | null> {
  try {
    const { existsSync } = await import('node:fs')
    const { join } = await import('node:path')

    // Resolve the agent's channel state_dir using the canonical helper so
    // sub-agents (whose .env lives under AGENTS_BASE_DIR) are found correctly.
    const resolvedDir = resolveAgentChannelStateDir(agentId, 'telegram')
    if (!existsSync(join(resolvedDir, '.env'))) return null

    const { transcribeVoiceFile } = await import('./routes/voice.js')
    return await transcribeVoiceFile(fileId, resolvedDir)
  } catch (err) {
    logger.warn({ err }, 'message-router: callVoiceSTT error')
    return null
  }
}

