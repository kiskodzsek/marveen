// Card e87fea66 (the narrow BubekAI hook-up; security review conditions 1-5): the service key holder bubek-mediator.
// Contract under test (the review's negative probes a, b, c, e, f; d is the kc-v8 profile's own test, g is the client's):
//   (a) its key reaches GET /api/vault/juro-mcpsvc-token-stripe and nothing else: another vault id, the roster, the
//       schedule list, messages, memories, kanban are refused (the roster is open to every agent key, so dropping the
//       service branch fails this test);
//   (b) the other agents' vault ids are unchanged; nobody else gets the Stripe id but juro;
//   (c) the start pass issues a key only to the listed name: 0600, resolving to it, marked service = 1; a link or a
//       non-directory at its folder gives no key; no other folder gets a key;
//   (e) the name is no agent: listAllAgentNames, the context-guard sweep and the desktop lock leave it out even with
//       its folder present; start, stop, restart are refused before anything runs (the key id stays the same, no tmux);
//       every /api/agents/<name> route answers 404 and the name cannot be created; the scheduler takes the refusal for
//       a config state;
//   (f) a live service key of a name that left the list is revoked by the next start pass; an agent's key is not.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { Readable } from 'node:stream'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type http from 'node:http'
import { initDatabase, getDb } from '../db.js'
import { issueAgentKey, resolveAgentKey } from '../web/auth-agent-keys.js'
import { agentKeyGateDecision, vaultIdsFor, type AgentGateDeps } from '../web/agent-key-gate.js'
import { SERVICE_KEY_AGENTS, isServiceKeyAgent } from '../web/service-keys.js'
import { provisionServiceKeys, servicePlistRefusal, type ServiceKeyGateEnv } from '../web/service-key-provision.js'
import { renderMediatorPlist, MEDIATOR_RELEASED_PLIST_SHA256 } from '../web/mediator-plist.js'
import { renderSandboxProfile } from '../web/agent-sandbox.js'
import { AGENTS_BASE_DIR, agentConfigRefusal, listAllAgentNames, listAgentNames } from '../web/agent-config.js'
import { guardSweepAgentNames } from '../web/context-guard-runner.js'
import { isRegisteredLockOwner } from '../web/routes/desktop-lock.js'
import { startAgentProcess, stopAgentProcess, restartAgentProcess, SERVICE_KEY_HOLDER_REFUSAL } from '../web/agent-process.js'
import { isConfigStartRefusal } from '../web/schedule-runner.js'
import { tryHandleAgents } from '../web/routes/agents.js'
// @ts-expect-error -- plain .mjs hook script, no type declarations
import { LAUNCHD_APPROVED_PLIST_SHA256 } from '../../scripts/self-pace-gate.mjs'

const SVC = 'bubek-mediator'
const STRIPE = 'juro-mcpsvc-token-stripe'
// The install root of the release gate's render: canonical and without a '.', so under /tmp itself (card e87fea66).
const ROOT = realpathSync(mkdtempSync('/tmp/svc-keys-'))
// A home with the mediator's plist in the one accepted form (the release gate passes); the (g) cases break it.
// The accepted plist's hash is "released" for the fixture (the L1 pin); runTree changes the code tree of the render.
function gateEnv(tag: string, plist?: (good: string) => string, runTree = 'engine-run-7734e543'): ServiceKeyGateEnv {
  const home = join(ROOT, `home-${tag}`)
  const la = join(home, 'Library', 'LaunchAgents')
  mkdirSync(la, { recursive: true, mode: 0o700 })
  chmodSync(la, 0o700)
  const sup = `${home}/Library/Application Support/bubek`
  const good = renderMediatorPlist({ root: ROOT, home, node: `${sup}/runtime/node-22.23.5-darwin-arm64/bin/node`,
    codeTree: `${home}/bubekai-poc/${runTree}`, config: `${sup}/mediator-config.json` })
  writeFileSync(join(la, 'local.bubek.mediator.plist'), plist ? plist(good) : good, { mode: 0o600 })
  const released = renderMediatorPlist({ root: ROOT, home, node: `${sup}/runtime/node-22.23.5-darwin-arm64/bin/node`,
    codeTree: `${home}/bubekai-poc/engine-run-7734e543`, config: `${sup}/mediator-config.json` })
  return { home, launchAgentsDir: la, releasedPlistSha256: [createHash('sha256').update(released, 'utf8').digest('hex')] }
}
const GATE = gateEnv('ok')
let n = 0
const base = (): string => {
  const d = join(ROOT, `agents-${++n}`)
  mkdirSync(d)
  return d
}
const liveRows = (agent: string) =>
  getDb().prepare('SELECT id, service FROM agent_keys WHERE agent_id = ? AND revoked_at IS NULL').all(agent) as { id: number; service: number }[]

beforeAll(() => {
  process.env.NODE_ENV = 'test'
  initDatabase(':memory:')
})
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))
beforeEach(() => {
  getDb().prepare('DELETE FROM agent_keys').run()
})

const DEPS: AgentGateDeps = {
  message: () => ({ from_agent: SVC, to_agent: 'klodel' }),
  memory: () => ({ agent_id: SVC, category: 'hot' }),
  card: () => ({ assignee: SVC }),
  approval: () => ({ agent_id: SVC }),
  ownerNames: ['Patrik'],
}
const judge = (method: string, pathAndQuery: string, body?: unknown, agent = SVC) => {
  const url = new URL(`http://localhost:3420${pathAndQuery}`)
  const raw = body === undefined ? null : Buffer.from(JSON.stringify(body))
  return agentKeyGateDecision(agent, method, url.pathname, url, raw, DEPS)
}

describe('the list', () => {
  it('holds exactly bubek-mediator; the check is case-insensitive and exact otherwise', () => {
    expect([...SERVICE_KEY_AGENTS]).toEqual([SVC])
    expect(isServiceKeyAgent(SVC)).toBe(true)
    expect(isServiceKeyAgent('Bubek-Mediator')).toBe(true)
    for (const x of ['bubek-mediator2', 'bubek', 'xbubek-mediator', 'juro', 'kernel', '']) expect(isServiceKeyAgent(x), x).toBe(false)
  })
})

describe('(a) the service key: its vault value and nothing else', () => {
  it('reads the Stripe connector token, in the one spelling', () => {
    expect(judge('GET', `/api/vault/${STRIPE}`)).toEqual({ ok: true })
    for (const p of [`/api/vault/${STRIPE}?x=1`, `/api/vault/${STRIPE}/`, `/api/vault/${STRIPE.toUpperCase()}`]) {
      expect(judge('GET', p), p).toMatchObject({ ok: false, status: 403 })
    }
  })
  it('no other vault value: Juro\'s other two tokens, the GSC key, any other id', () => {
    for (const id of ['juro-mcpsvc-token', 'juro-mcpsvc-token-nav', 'gsc-readonly-sa', 'FAL_KEY', 'metricool-password', 'STRIPE_KEY']) {
      expect(judge('GET', `/api/vault/${id}`), id).toMatchObject({ ok: false, status: 403 })
    }
  })
  it('no agent route, even the ones every agent key reaches (roster, schedules) and its "own" rows', () => {
    for (const [m, p, b] of [
      ['GET', '/api/agents'], ['GET', '/api/schedules'], ['GET', '/api/owner-outbound/last'],
      ['POST', '/api/messages', { from: SVC, to: 'klodel', content: 'x' }], ['GET', `/api/messages?agent=${SVC}`],
      ['POST', '/api/memories', { agent_id: SVC, content: 'x', category: 'hot' }], ['GET', `/api/memories?agent=${SVC}`],
      ['GET', '/api/kanban'], ['POST', '/api/kanban/c1/comments', { author: SVC, content: 'x' }],
      ['POST', '/api/daily-log', { agent_id: SVC, content: 'x' }], ['PUT', `/api/vault/${STRIPE}`], ['POST', `/api/vault/${STRIPE}`],
    ] as [string, string, unknown?][]) {
      expect(judge(m, p, b), `${m} ${p}`).toMatchObject({ ok: false, status: 403 })
    }
  })
  it('an agent key still reaches the roster (the control for the probe above)', () => {
    expect(judge('GET', '/api/agents', undefined, 'kernel')).toEqual({ ok: true })
  })
})

describe('(b) the other agents\' vault ids', () => {
  it('are unchanged, and only juro and the mediator get the Stripe id', () => {
    expect(vaultIdsFor(SVC)).toEqual([STRIPE])
    expect(vaultIdsFor('juro')).toEqual(['juro-mcpsvc-token', STRIPE, 'juro-mcpsvc-token-nav'])
    for (const a of ['kernel', 'radar', 'magnes', 'szigma', 'mira', 'dave', 'viktor', 'pulzus', 'klodel', 'majsztro', 'lex']) {
      expect(vaultIdsFor(a), a).not.toContain(STRIPE)
      expect(judge('GET', `/api/vault/${STRIPE}`, undefined, a), a).toMatchObject({ ok: false, status: 403 })
    }
  })
})

describe('(c) the start pass issues the key to the listed name only', () => {
  it('a fresh folder: made 0700, key file 0600 resolving to the mediator, marked service = 1; no other folder touched', () => {
    const b = base()
    mkdirSync(join(b, 'other'))
    const r = provisionServiceKeys(b, Date.now(), GATE)
    expect(r.results).toHaveLength(1)
    expect(r.results[0], JSON.stringify(r)).toMatchObject({ name: SVC, state: 'issued' })
    expect(lstatSync(join(b, SVC)).mode & 0o777).toBe(0o700)
    const f = join(b, SVC, '.claude-config', 'agent-api-key')
    expect(lstatSync(f).mode & 0o777).toBe(0o600)
    expect(resolveAgentKey(readFileSync(f, 'utf8'))?.agent).toBe(SVC)
    expect(liveRows(SVC)).toEqual([expect.objectContaining({ service: 1 })])
    expect(existsSync(join(b, 'other', '.claude-config'))).toBe(false)
  })
  it('every start: a new key, the earlier one revoked (one live key)', () => {
    const b = base()
    provisionServiceKeys(b, Date.now(), GATE)
    const first = readFileSync(join(b, SVC, '.claude-config', 'agent-api-key'), 'utf8')
    provisionServiceKeys(b, Date.now(), GATE)
    expect(resolveAgentKey(first)).toBeNull()
    expect(liveRows(SVC)).toHaveLength(1)
  })
  it('a link or a file at its folder: no key, nothing written through the link', () => {
    for (const kind of ['link', 'file'] as const) {
      getDb().prepare('DELETE FROM agent_keys').run()
      const b = base()
      const target = join(b, 'target')
      mkdirSync(target)
      if (kind === 'link') symlinkSync(target, join(b, SVC))
      else writeFileSync(join(b, SVC), 'x')
      const r = provisionServiceKeys(b, Date.now(), GATE)
      expect(r.results[0], kind).toMatchObject({ name: SVC, state: 'failed' })
      expect(liveRows(SVC), kind).toHaveLength(0)
      expect(existsSync(join(target, '.claude-config')), kind).toBe(false)
    }
  })
})

describe('(g) the release gate: the key only with the plist in its one accepted form', () => {
  const refused = (env: ServiceKeyGateEnv, reason: string) => {
    getDb().prepare('DELETE FROM agent_keys').run()
    const earlier = join(ROOT, `earlier-${++n}`)
    issueAgentKey(SVC, earlier, Date.now(), { service: true })
    const r = provisionServiceKeys(base(), Date.now(), env)
    expect(r.results[0], reason).toEqual({ name: SVC, state: 'failed', reason })
    expect(liveRows(SVC), reason).toHaveLength(0)
    expect(resolveAgentKey(readFileSync(earlier, 'utf8')), reason).toBeNull()
  }
  it('no plist: no key, the live key revoked', () => {
    const env = gateEnv('missing')
    rmSync(join(env.launchAgentsDir, 'local.bubek.mediator.plist'))
    refused(env, 'plist-missing')
  })
  it('a link in the plist\'s place, even to the accepted text: refused (not followed)', () => {
    const env = gateEnv('link')
    const f = join(env.launchAgentsDir, 'local.bubek.mediator.plist')
    const real = join(ROOT, `real-${n}.plist`)
    writeFileSync(real, readFileSync(f))
    rmSync(f)
    symlinkSync(real, f)
    refused(env, 'plist-unreadable')
  })
  it('a group or world writable plist, or LaunchAgents folder: refused', () => {
    const a = gateEnv('gw')
    chmodSync(join(a.launchAgentsDir, 'local.bubek.mediator.plist'), 0o620)
    refused(a, 'plist-owner-or-mode')
    const b = gateEnv('ow')
    chmodSync(join(b.launchAgentsDir, 'local.bubek.mediator.plist'), 0o602)
    refused(b, 'plist-owner-or-mode')
    const c = gateEnv('dirgw')
    chmodSync(c.launchAgentsDir, 0o770)
    refused(c, 'launchagents-dir')
  })
  it('another text: another profile, no sandbox-exec, an extra environment variable: refused', () => {
    refused(gateEnv('noexec', (g) => g.replace('    <string>/usr/bin/sandbox-exec</string>\n    <string>-p</string>\n', '')), 'plist-entry')
    refused(gateEnv('env', (g) => g.replace('    <key>PATH</key>', '    <key>NODE_OPTIONS</key>\n    <string>--require /tmp/x.js</string>\n    <key>PATH</key>')), 'plist-mismatch')
    refused(gateEnv('rule', (g) => g.replace('(deny file-write*)\n', '')), 'plist-mismatch')
  })
  it('L1: an accepted-form plist for an unreleased run tree gets no key (the code tree is pinned, not only its shape)', () => {
    refused(gateEnv('unreleased', undefined, 'engine-run-deadbeef'), 'plist-not-released')
  })
  it('L1: without a fixture set the pinned set decides; the fixture plist is not in it, so no key', () => {
    const { releasedPlistSha256: fixture, ...pinned } = gateEnv('pinned')
    for (const h of fixture!) expect(MEDIATOR_RELEASED_PLIST_SHA256.includes(h)).toBe(false)
    refused(pinned, 'plist-not-released')
  })
  it('an override that is not an array (a string holding the hash, a Set of it) is refused, never matched (7d180eed r2)', () => {
    const { releasedPlistSha256: fixture } = gateEnv('override-kind')
    const h = fixture![0]!
    for (const bad of [`x${h}y`, h, new Set([h]), { includes: () => true }]) {
      const env = { ...gateEnv('override-kind'), releasedPlistSha256: bad as unknown as readonly string[] }
      refused(env, 'plist-not-released')
    }
  })
  it('the control: the accepted plist passes the gate (the key itself is the (c) cases)', () => {
    const r = provisionServiceKeys(base(), Date.now(), GATE)
    expect(r.results[0]?.state === 'failed' ? (r.results[0] as { reason: string }).reason : 'passed').not.toMatch(/^(plist-|launchagents-dir|no-plist-check|root-not-canonical)/)
  })
})

// Card e87fea66 (Klodel 72696): PR 541 pinned the mediator plist of engine-run-4b4b1fc0 in the self-pace gate only; the
// released set stayed empty and the dashboard gave no key ("plist-not-released"). The released set and the gate's pin
// are one decision: the same bytes, the same hash. PROD_V is the live plist's variable parts on the mini (measured
// 2026-12-21 with plutil -p ~/Library/LaunchAgents/local.bubek.mediator.plist). A change of the MEDIATOR_PROFILE
// profile or of the render changes these bytes: this test then fails, as the live plist would then get plist-mismatch
// from the gate; the run tree needs a new plist and a new pin in both places.
// Re-pinned 2026-12-21 (card e87fea66, runbook 6(a)): the same variable parts rendered with kc-v7-mediator-r2 hash to
// 0ba1ac1b; the earlier pin 4962fb89 (the kc-v7-mediator render, under which the vault headers helper fails) is no
// longer released.
// Re-pinned 2026-12-21 (card e87fea66, the mail archive slice): the same variable parts rendered with kc-v7-mediator-r3
// hash to dd2f3ce9; the r2 pin 0ba1ac1b (the live plist before the slice, which reads the whole archive folder) is no
// longer released.
// Re-pinned 2026-12-21 (cards e87fea66 + 1e5c17fe, the decddb4b window): the run tree engine-run-decddb4b renders to
// 6c25b732 (only the mediator.ts path differs); dd2f3ce9 (engine-run-4b4b1fc0, the same r3 profile) stays released as
// the rollback, so the old plist put back still gets its key.
// Re-pinned 2026-12-22 (card 1e5c17fe, the a735975e window): the run tree engine-run-a735975e renders to 07a2376e (only
// the mediator.ts path differs); 6c25b732 (engine-run-decddb4b) stays released as the rollback; dd2f3ce9
// (engine-run-4b4b1fc0) is no longer released.
// Re-pinned 2026-12-22 (card 1e5c17fe, the 56a1005e window): the run tree engine-run-56a1005e renders to f7cc8a6e (only
// the mediator.ts path differs); 07a2376e (engine-run-a735975e) stays released as the rollback; 6c25b732
// (engine-run-decddb4b) is no longer released.
describe('the released pins: engine-run-56a1005e with kc-v7-mediator-r3 (f7cc8a6e), engine-run-a735975e (07a2376e) its rollback', () => {
  const PIN = 'f7cc8a6e4b091631ac68d73f9df394273e8ea877768abde59b556a01aad4f6c8'
  const ROLLBACK = '07a2376e4233ebfa658695c47ebc0f93f6b75d167e98f80234ec4ca97b820663'
  const R3_DECD = '6c25b732e5a3485ce8faef5586518094757a33677ab492a7121c090f1bc62e58'
  const R3_4B4B = 'dd2f3ce9650a549b56ba4009b23e9631fe4bd2fa044d80405b9d2408c9b5c92c'
  const R2_PIN = '0ba1ac1bb9ea5e0aaba31238e2d57fcf7ca15cf99e8efbbe340faba0eb9b8777'
  const EARLIER = '4962fb89b20e403f68f5b97ba01bd4901fd87cf8a72ade11783c9643bc95ae9d'
  const PROD_ROOT = '/Users/klodel/marveen'
  const PROD_HOME = '/Users/klodel'
  const PROD_SUP = `${PROD_HOME}/Library/Application Support/bubek`
  const PROD_V = { root: PROD_ROOT, home: PROD_HOME, node: `${PROD_SUP}/runtime/node-22.23.5-darwin-arm64/bin/node`,
    codeTree: `${PROD_HOME}/bubekai-poc/engine-run-56a1005e`, config: `${PROD_SUP}/mediator-config.json` }
  const PROD_V_BACK = { ...PROD_V, codeTree: `${PROD_HOME}/bubekai-poc/engine-run-a735975e` }
  // The run tree of the rollback kept by PR 552 (6c25b732).
  const PROD_V_DECD = { ...PROD_V, codeTree: `${PROD_HOME}/bubekai-poc/engine-run-decddb4b` }
  // The run tree of the earlier pins (4962fb89, 0ba1ac1b, dd2f3ce9).
  const PROD_V_4B4B = { ...PROD_V, codeTree: `${PROD_HOME}/bubekai-poc/engine-run-4b4b1fc0` }
  const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
  // One byte off, still in the accepted form: another run tree, another bundled node.
  const OFF_BY_ONE = [{ ...PROD_V, codeTree: `${PROD_HOME}/bubekai-poc/engine-run-56a1005f` },
    { ...PROD_V, node: `${PROD_SUP}/runtime/node-22.23.6-darwin-arm64/bin/node` }]

  it('the released set is exactly the pin and its rollback, and the prod renders of the two run trees hash to them', () => {
    expect([...MEDIATOR_RELEASED_PLIST_SHA256]).toEqual([PIN, ROLLBACK])
    expect(sha(renderMediatorPlist(PROD_V))).toBe(PIN)
    expect(sha(renderMediatorPlist(PROD_V_BACK))).toBe(ROLLBACK)
  })
  // An earlier released plist: the same render with an earlier mediator profile's text in place of the r3 one.
  const earlierPlist = (profile = 'kc-v7-mediator') => {
    const x = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const p = (name: string) => x(renderSandboxProfile(name, { root: PROD_ROOT, home: PROD_HOME, self: 'bubek-mediator' }))
    const parts = renderMediatorPlist(PROD_V_4B4B).split(p('kc-v7-mediator-r3'))
    expect(parts).toHaveLength(2)
    return parts.join(p(profile))
  }
  it('the earlier pin (4962fb89, the kc-v7-mediator render) is no longer released, nor pinned in the gate', () => {
    expect(sha(earlierPlist())).toBe(EARLIER)
    expect(MEDIATOR_RELEASED_PLIST_SHA256.includes(EARLIER)).toBe(false)
    expect(LAUNCHD_APPROVED_PLIST_SHA256['local.bubek.mediator'].has(EARLIER)).toBe(false)
  })
  it('the r3 pin of engine-run-4b4b1fc0 (dd2f3ce9, the rollback kept by PR 550) is no longer released, nor pinned in the gate', () => {
    expect(sha(renderMediatorPlist(PROD_V_4B4B))).toBe(R3_4B4B)
    expect(MEDIATOR_RELEASED_PLIST_SHA256.includes(R3_4B4B)).toBe(false)
    expect(LAUNCHD_APPROVED_PLIST_SHA256['local.bubek.mediator'].has(R3_4B4B)).toBe(false)
  })
  it('the r3 pin of engine-run-decddb4b (6c25b732, the rollback kept by PR 552) is no longer released, nor pinned in the gate', () => {
    expect(sha(renderMediatorPlist(PROD_V_DECD))).toBe(R3_DECD)
    expect(MEDIATOR_RELEASED_PLIST_SHA256.includes(R3_DECD)).toBe(false)
    expect(LAUNCHD_APPROVED_PLIST_SHA256['local.bubek.mediator'].has(R3_DECD)).toBe(false)
  })
  it('the r2 pin (0ba1ac1b, the kc-v7-mediator-r2 render) is no longer released, nor pinned in the gate', () => {
    expect(sha(earlierPlist('kc-v7-mediator-r2'))).toBe(R2_PIN)
    expect(MEDIATOR_RELEASED_PLIST_SHA256.includes(R2_PIN)).toBe(false)
    expect(LAUNCHD_APPROVED_PLIST_SHA256['local.bubek.mediator'].has(R2_PIN)).toBe(false)
  })
  it('a plist one byte off (another run tree, another node) is not released', () => {
    for (const v of OFF_BY_ONE) {
      const t = renderMediatorPlist(v)
      expect(t.length).toBe(renderMediatorPlist(PROD_V).length)
      expect(MEDIATOR_RELEASED_PLIST_SHA256.includes(sha(t)), v.codeTree + v.node).toBe(false)
    }
  })
  it('the released set and the self-pace gate\'s pin of local.bubek.mediator are the same set', () => {
    expect([...MEDIATOR_RELEASED_PLIST_SHA256].sort()).toEqual([...LAUNCHD_APPROVED_PLIST_SHA256['local.bubek.mediator']].sort())
  })
  // Card 7d180eed (security review INFO of the pin): the released set was a Set, add() released another plist at run
  // time. Every in-place change is refused, and the gate still refuses an unreleased plist after the tries.
  it('the released set takes no change at run time: push, index write, length, defineProperty, a Set\'s add', () => {
    const set = MEDIATOR_RELEASED_PLIST_SHA256 as string[]
    const other = '0'.repeat(64)
    expect(Object.isFrozen(set)).toBe(true)
    expect(() => set.push(other)).toThrow(TypeError)
    expect(() => { set[1] = other }).toThrow(TypeError)
    expect(() => { set[0] = other }).toThrow(TypeError)
    expect(() => { set.length = 0 }).toThrow(TypeError)
    expect(() => Object.defineProperty(set, '1', { value: other })).toThrow(TypeError)
    expect(() => set.splice(0, 1, other)).toThrow(TypeError)
    expect(typeof (set as unknown as { add?: unknown }).add).toBe('undefined')
    expect([...MEDIATOR_RELEASED_PLIST_SHA256]).toEqual([PIN, ROLLBACK])
  })
  it('after a try to release the fixture plist\'s hash, the gate on the pinned set still refuses it', () => {
    const { releasedPlistSha256: fixture, ...pinned } = gateEnv('frozen-try')
    // Whatever the set's kind, every way in: push and an index write (an array), add (a Set, the earlier kind).
    const set = MEDIATOR_RELEASED_PLIST_SHA256 as unknown as { push?: (h: string) => void; add?: (h: string) => void; [i: number]: string }
    for (const h of fixture!) {
      for (const tryIt of [() => set.push?.(h), () => set.add?.(h), () => { set[1] = h }]) {
        try { tryIt() } catch { /* refused: the point */ }
      }
    }
    expect([...MEDIATOR_RELEASED_PLIST_SHA256]).toEqual([PIN, ROLLBACK])
    getDb().prepare('DELETE FROM agent_keys').run()
    const r = provisionServiceKeys(base(), Date.now(), pinned)
    expect(r.results[0]).toEqual({ name: SVC, state: 'failed', reason: 'plist-not-released' })
    expect(liveRows(SVC)).toHaveLength(0)
  })
  // The gate itself on the pinned set (no fixture set): the install root must be the canonical prod root, so this runs
  // on the mini only (CI has no /Users/klodel/marveen). Only reads: the plist from a fixture LaunchAgents folder.
  const onProdHost = (() => { try { return realpathSync(PROD_ROOT) === PROD_ROOT } catch { return false } })()
  it.skipIf(!onProdHost)('the gate on the pinned set: the prod plist passes, a plist one byte off gets plist-not-released, the earlier pins plist-mismatch', () => {
    const la = join(ROOT, 'prod-pin-la')
    mkdirSync(la, { mode: 0o700 })
    chmodSync(la, 0o700)
    const f = join(la, 'local.bubek.mediator.plist')
    const env: ServiceKeyGateEnv = { home: PROD_HOME, launchAgentsDir: la }
    writeFileSync(f, renderMediatorPlist(PROD_V), { mode: 0o600 })
    expect(servicePlistRefusal(SVC, `${PROD_ROOT}/agents`, env)).toBeNull()
    // the rollback plist (engine-run-a735975e, r3) passes too: putting it back gets its key
    writeFileSync(f, renderMediatorPlist(PROD_V_BACK), { mode: 0o600 })
    expect(servicePlistRefusal(SVC, `${PROD_ROOT}/agents`, env), 'the rollback').toBeNull()
    // the earlier pin is refused one step before the released set: it is no longer the accepted form (the gate
    // re-renders with MEDIATOR_PROFILE kc-v7-mediator-r3), so a revert of the pin alone cannot bring it back
    writeFileSync(f, earlierPlist(), { mode: 0o600 })
    expect(servicePlistRefusal(SVC, `${PROD_ROOT}/agents`, env), 'the earlier pin').toBe('plist-mismatch')
    writeFileSync(f, earlierPlist('kc-v7-mediator-r2'), { mode: 0o600 })
    expect(servicePlistRefusal(SVC, `${PROD_ROOT}/agents`, env), 'the r2 pin').toBe('plist-mismatch')
    // the plist two windows back (engine-run-4b4b1fc0, r3): the accepted form, but no longer released
    writeFileSync(f, renderMediatorPlist(PROD_V_4B4B), { mode: 0o600 })
    expect(servicePlistRefusal(SVC, `${PROD_ROOT}/agents`, env), 'the 4b4b1fc0 plist').toBe('plist-not-released')
    // the plist of the previous rollback (engine-run-decddb4b, r3): the accepted form, but no longer released
    writeFileSync(f, renderMediatorPlist(PROD_V_DECD), { mode: 0o600 })
    expect(servicePlistRefusal(SVC, `${PROD_ROOT}/agents`, env), 'the decddb4b plist').toBe('plist-not-released')
    for (const v of OFF_BY_ONE) {
      writeFileSync(f, renderMediatorPlist(v), { mode: 0o600 })
      expect(servicePlistRefusal(SVC, `${PROD_ROOT}/agents`, env), v.codeTree + v.node).toBe('plist-not-released')
    }
  })
})

describe('(f) a name that left the list', () => {
  it('its live service key is revoked by the next start pass; an agent\'s key (service = 0) is untouched', () => {
    const f1 = join(ROOT, `old-${++n}`)
    const f2 = join(ROOT, `kern-${++n}`)
    const old = issueAgentKey('old-service', f1, Date.now(), { service: true })
    issueAgentKey('kernel', f2)
    const r = provisionServiceKeys(base(), Date.now(), GATE)
    expect(r.retired).toBe(1)
    expect(resolveAgentKey(readFileSync(f1, 'utf8'))).toBeNull()
    expect(resolveAgentKey(readFileSync(f2, 'utf8'))?.agent).toBe('kernel')
    expect(old.id).toBeGreaterThan(0)
  })
})

describe('(e) the name is no agent', () => {
  it('the agent list, the context-guard sweep and the desktop lock leave it out, with its folder present', () => {
    const made = !existsSync(AGENTS_BASE_DIR)
    const dir = join(AGENTS_BASE_DIR, SVC)
    const hadDir = existsSync(dir)
    mkdirSync(dir, { recursive: true })
    try {
      expect(listAllAgentNames()).not.toContain(SVC)
      expect(listAgentNames()).not.toContain(SVC)
      expect(guardSweepAgentNames()).not.toContain(SVC)
      expect(isRegisteredLockOwner(SVC)).toBe(false)
    } finally {
      if (!hadDir) rmSync(dir, { recursive: true, force: true })
      if (made) rmSync(AGENTS_BASE_DIR, { recursive: true, force: true })
    }
  })
  it('start, stop and restart are refused before anything runs; the key stays the same', async () => {
    const b = base()
    provisionServiceKeys(b, Date.now(), GATE)
    const before = liveRows(SVC)
    for (const r of [await startAgentProcess(SVC), await startAgentProcess(SVC, { fresh: true }), await stopAgentProcess(SVC),
      await restartAgentProcess(SVC), await startAgentProcess('Bubek-Mediator')]) {
      expect(r).toEqual({ ok: false, error: SERVICE_KEY_HOLDER_REFUSAL })
    }
    expect(liveRows(SVC)).toEqual(before)
    expect(isConfigStartRefusal(SERVICE_KEY_HOLDER_REFUSAL)).toBe(true)
  })
  // Review 72066 V13: restart has its own guard; without it the restart still ended in the start guard, so nothing
  // pinned that the refusal comes BEFORE the config check, the restart slot and the stop. A sentinel: an unsafe
  // agent-config.json (a folder in its place) that the config check refuses first when the guard is gone.
  it('restart refuses on its own guard, before the config check and any stop (an unsafe agent-config.json sentinel)', async () => {
    const made = !existsSync(AGENTS_BASE_DIR)
    const dir = join(AGENTS_BASE_DIR, SVC)
    const hadDir = existsSync(dir)
    mkdirSync(join(dir, 'agent-config.json'), { recursive: true })
    try {
      expect(agentConfigRefusal(SVC)).not.toBeNull() // the control: the sentinel is seen by the config check
      for (const r of [await restartAgentProcess(SVC), await restartAgentProcess(SVC, { fresh: true }), await restartAgentProcess('Bubek-Mediator')]) {
        expect(r).toEqual({ ok: false, error: SERVICE_KEY_HOLDER_REFUSAL })
      }
    } finally {
      if (hadDir) rmSync(join(dir, 'agent-config.json'), { recursive: true, force: true })
      else rmSync(dir, { recursive: true, force: true })
      if (made) rmSync(AGENTS_BASE_DIR, { recursive: true, force: true })
    }
  })
  it('every /api/agents/<name> route answers 404, and the name cannot be created', async () => {
    const call = async (method: string, path: string, body?: unknown) => {
      let status = 0
      let out = ''
      const res = {
        writeHead: (s: number) => { status = s; return res },
        setHeader: () => res,
        end: (d?: string) => { out = d ?? '' },
      } as unknown as http.ServerResponse
      const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
      const req = Object.assign(Readable.from(chunks), {
        headers: { 'content-type': 'application/json' }, method, url: path,
      }) as unknown as http.IncomingMessage
      const handled = await tryHandleAgents({ req, res, path, method, url: new URL(`http://localhost:3420${path}`) }, '/nonexistent')
      return { handled, status, out }
    }
    // with its folder present, so a 404 cannot come from the handlers' own "no such folder" answer
    const made = !existsSync(AGENTS_BASE_DIR)
    const dir = join(AGENTS_BASE_DIR, SVC)
    const hadDir = existsSync(dir)
    mkdirSync(dir, { recursive: true })
    try {
      for (const [m, p] of [['POST', `/api/agents/${SVC}/start`], ['POST', `/api/agents/${SVC}/stop`], ['POST', `/api/agents/${SVC}/restart`],
        ['DELETE', `/api/agents/${SVC}`], ['GET', `/api/agents/${SVC}`], ['GET', '/api/agents/Bubek-Mediator/status'],
        ['POST', '/api/agents/bubek%2Dmediator/start']]) {
        const r = await call(m!, p!)
        expect([m, p, r.handled, r.status, r.out], `${m} ${p}`).toEqual([m, p, true, 404, JSON.stringify({ error: 'Agent not found' })])
      }
      expect(existsSync(dir)).toBe(true)
      // the create route: the name is reserved, in any case, before the model check (an invalid model would answer 400)
      for (const n of [SVC, 'Bubek-Mediator']) {
        const r = await call('POST', '/api/agents', { name: n, description: 'x', model: 'not a model id' })
        expect([n, r.handled, r.status, r.out]).toEqual([n, true, 409, JSON.stringify({ error: 'Name is reserved for a service key holder' })])
      }
    } finally {
      if (!hadDir) rmSync(dir, { recursive: true, force: true })
      if (made) rmSync(AGENTS_BASE_DIR, { recursive: true, force: true })
    }
  })
})
