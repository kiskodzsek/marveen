// Card 45dea12e (security review 53307): a narrow per-agent dashboard key. Contract under test:
//   - issue: only sha256 stored; the key file is 0600, created exclusively, a link at its path is removed, not followed;
//     the earlier key of the agent is revoked in the same transaction; a failed file write revokes the new key too;
//   - resolve: Bearer mvag_ -> { kind: 'agent' } with the key's agent; X-Agent-Id is ignored; an unknown or revoked
//     key is no principal; the dashboard-token lane is untouched; ?token= never carries an agent key;
//   - gate (53307 1-4): deny by default; the body fields and the query filter name the key's agent only; rows of other
//     agents read as 404; the owner's cards are not an agent's to open or move; the approvals POST and every
//     command-running endpoint are refused;
//   - over real HTTP, with the URL handling of web.ts: no path or method variant of a refused endpoint reaches a
//     handler, and an allowed handler reads the very body the gate judged.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import http from 'node:http'
import net from 'node:net'
import { lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initDatabase, getDb } from '../db.js'
import { resolveAuth } from '../web/auth-gate.js'
import { issueAgentKey, resolveAgentKey, revokeAgentKeys } from '../web/auth-agent-keys.js'
import { agentKeyGateDecision, agentKeyRule, vaultIdsFor, type AgentGateDeps } from '../web/agent-key-gate.js'
import { enforceAgentKey } from '../web/agent-key-enforce.js'
import { readBody } from '../web/http-helpers.js'

const TOKEN = 'a'.repeat(64)
const DIR = mkdtempSync(join(tmpdir(), 'agent-key-'))

beforeAll(() => {
  process.env.NODE_ENV = 'test'
  initDatabase(':memory:')
})
afterAll(() => rmSync(DIR, { recursive: true, force: true }))
beforeEach(() => {
  getDb().prepare('DELETE FROM agent_keys').run()
})

const mkReq = (headers: Record<string, string>): http.IncomingMessage => ({ headers }) as unknown as http.IncomingMessage
const auth = (headers: Record<string, string>, path = '/api/messages', query = '') =>
  resolveAuth(mkReq(headers), new URL(`http://127.0.0.1:3420${path}${query}`), path, 'GET', TOKEN)
let n = 0
const keyFile = (): string => join(DIR, `key-${++n}`)

describe('issue and resolve', () => {
  it('stores only the hash; the file is 0600, regular, and holds the key that resolves to the agent', () => {
    const f = keyFile()
    issueAgentKey('kernel', f)
    const raw = readFileSync(f, 'utf8')
    expect(raw.startsWith('mvag_')).toBe(true)
    expect(lstatSync(f).mode & 0o777).toBe(0o600)
    expect(lstatSync(f).isFile()).toBe(true)
    const rows = getDb().prepare('SELECT * FROM agent_keys').all() as Record<string, unknown>[]
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toContain(raw)
    expect(resolveAgentKey(raw)).toMatchObject({ agent: 'kernel' })
  })
  it('a second issue revokes the first key: exactly one live key per agent', () => {
    const f1 = keyFile()
    const f2 = keyFile()
    issueAgentKey('kernel', f1)
    const first = readFileSync(f1, 'utf8')
    issueAgentKey('kernel', f2)
    expect(resolveAgentKey(first)).toBeNull()
    expect(resolveAgentKey(readFileSync(f2, 'utf8'))).toMatchObject({ agent: 'kernel' })
    expect(getDb().prepare("SELECT COUNT(*) AS c FROM agent_keys WHERE agent_id = 'kernel' AND revoked_at IS NULL").get()).toEqual({ c: 1 })
  })
  it('another agent\'s key is untouched by an issue', () => {
    const fv = keyFile()
    issueAgentKey('viktor', fv)
    issueAgentKey('kernel', keyFile())
    expect(resolveAgentKey(readFileSync(fv, 'utf8'))).toMatchObject({ agent: 'viktor' })
  })
  it('a link at the key path is removed, never followed: its target keeps its content', () => {
    const target = join(DIR, `target-${++n}`)
    writeFileSync(target, 'do not overwrite')
    const f = keyFile()
    symlinkSync(target, f)
    issueAgentKey('kernel', f)
    expect(readFileSync(target, 'utf8')).toBe('do not overwrite')
    expect(lstatSync(f).isSymbolicLink()).toBe(false)
  })
  it('a failed file write revokes the new key: no live key nobody holds', () => {
    expect(() => issueAgentKey('kernel', join(DIR, 'no-such-dir', 'key'))).toThrow()
    expect(getDb().prepare("SELECT COUNT(*) AS c FROM agent_keys WHERE revoked_at IS NULL").get()).toEqual({ c: 0 })
  })
  it('refuses a name that is no agent id', () => {
    for (const bad of ['', 'Kernel', '../x', 'a b', 'x'.repeat(65)]) expect(() => issueAgentKey(bad, keyFile())).toThrow()
  })
  it('revokeAgentKeys takes effect on the next request (no cache)', () => {
    const f = keyFile()
    issueAgentKey('kernel', f)
    expect(revokeAgentKeys('kernel')).toBe(1)
    expect(resolveAgentKey(readFileSync(f, 'utf8'))).toBeNull()
  })
})

describe('resolveAuth', () => {
  it('an agent key is { kind: agent } with the key\'s agent; X-Agent-Id is ignored (53307 INFO)', () => {
    const f = keyFile()
    issueAgentKey('kernel', f)
    const r = auth({ authorization: `Bearer ${readFileSync(f, 'utf8')}`, 'x-agent-id': 'klodel' })
    expect(r).toMatchObject({ kind: 'agent', agent: 'kernel' })
  })
  it('an unknown or revoked mvag_ key is no principal', () => {
    expect(auth({ authorization: 'Bearer mvag_doesnotexist' })).toEqual({ kind: 'none' })
    const f = keyFile()
    issueAgentKey('kernel', f)
    revokeAgentKeys('kernel')
    expect(auth({ authorization: `Bearer ${readFileSync(f, 'utf8')}` })).toEqual({ kind: 'none' })
  })
  it('the dashboard-token lane is untouched', () => {
    expect(auth({ authorization: `Bearer ${TOKEN}` })).toEqual({ kind: 'token' })
  })
  it('an agent key on the SSE ?token= lane is not an agent principal', () => {
    const f = keyFile()
    issueAgentKey('kernel', f)
    const r = auth({}, '/api/agents/kernel/pane/stream', `?token=${readFileSync(f, 'utf8')}`)
    expect(r.kind).not.toBe('agent')
  })
})

// ---- the rules, with fake rows -------------------------------------------------------------------------------------

const APPROVALS: Record<string, { agent_id: string }> = Object.assign(Object.create(null), {
  '11111111-1111-4111-8111-111111111111': { agent_id: 'juro' },
  '22222222-2222-4222-8222-222222222222': { agent_id: 'radar' },
})
const DEPS: AgentGateDeps = {
  message: (id) => ({ 1: { from_agent: 'kernel', to_agent: 'klodel' }, 2: { from_agent: 'klodel', to_agent: 'kernel' }, 3: { from_agent: 'dave', to_agent: 'viktor' } } as Record<number, { from_agent: string; to_agent: string }>)[id],
  memory: (id) => ({ 10: { agent_id: 'kernel', category: 'hot' }, 11: { agent_id: 'dave', category: 'warm' }, 12: { agent_id: 'dave', category: 'shared' } } as Record<number, { agent_id: string; category: string }>)[id],
  card: (id) => ({ c1: { assignee: 'kernel' }, c2: { assignee: 'patrik' }, c3: { assignee: 'Patrik ' }, 'a/b': { assignee: 'kernel' } } as Record<string, { assignee: string | null }>)[id],
  approval: (id) => (Object.hasOwn(APPROVALS, id) ? APPROVALS[id] : undefined),
  ownerNames: ['Patrik'],
}
function judge(method: string, pathAndQuery: string, body?: unknown, agent = 'kernel') {
  const url = new URL(`http://localhost:3420${pathAndQuery}`)
  const raw = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  return agentKeyGateDecision(agent, method, url.pathname, url, raw, DEPS)
}
const ok = (v: ReturnType<typeof judge>) => expect(v).toEqual({ ok: true })
const no = (v: ReturnType<typeof judge>, status: 403 | 404 = 403) => expect(v).toMatchObject({ ok: false, status })

describe('allowed: its own messages, cards, memories and log, as itself', () => {
  it('reads', () => {
    ok(judge('GET', '/api/agents'))
    ok(judge('GET', '/api/schedules'))
    ok(judge('GET', '/api/owner-outbound/last'))
    ok(judge('GET', '/api/messages?agent=kernel&limit=5'))
    ok(judge('GET', '/api/messages?agent=kernel&status=pending'))
    ok(judge('GET', '/api/messages/1'))
    ok(judge('GET', '/api/messages/2'))
    ok(judge('GET', '/api/kanban'))
    ok(judge('GET', '/api/kanban/c1/comments'))
    ok(judge('GET', '/api/memories?agent=kernel&q=x'))
    ok(judge('GET', '/api/memories?agent_id=kernel'))
    ok(judge('GET', '/api/memories/10'))
    ok(judge('GET', '/api/memories/12'))
    ok(judge('GET', '/api/memories/10/versions'))
  })
  it('writes', () => {
    ok(judge('POST', '/api/messages', { from: 'kernel', to: 'klodel', content: 'x' }))
    ok(judge('PUT', '/api/messages/2', { status: 'done' }))
    ok(judge('POST', '/api/kanban', { title: 't', assignee: 'kernel' }))
    ok(judge('POST', '/api/kanban', { title: 't' }))
    ok(judge('POST', '/api/kanban/c1/move', { status: 'done', actor: 'kernel' }))
    ok(judge('POST', '/api/kanban/a%2Fb/move', { status: 'done', actor: 'kernel' }))
    ok(judge('POST', '/api/kanban/c2/comments', { author: 'kernel', content: 'x' }))
    ok(judge('POST', '/api/memories', { agent_id: 'kernel', content: 'x', category: 'hot' }))
    ok(judge('PUT', '/api/memories/10', { content: 'x' }))
    ok(judge('PATCH', '/api/memories/10', { category: 'cold', updated_by: 'kernel' }))
    ok(judge('PUT', '/api/memories/10', { content: 'x', agent_id: 'kernel' }))
    ok(judge('POST', '/api/daily-log', { agent_id: 'kernel', content: 'x' }))
  })
})

describe('6aa0a853 the owner-outbound time: one number, no query, read only (decision 58681)', () => {
  it('a query, another method or a variant path is refused', () => {
    no(judge('GET', '/api/owner-outbound/last?agent=dave'))
    no(judge('GET', '/api/owner-outbound/last?x=1'))
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) expect(agentKeyRule(m, '/api/owner-outbound/last')).toBeNull()
    for (const p of ['/api/owner-outbound', '/api/owner-outbound/last/', '/api/owner-outbound/lastx']) expect(agentKeyRule('GET', p)).toBeNull()
  })
})

describe('53307 2. memory ownership', () => {
  it('agent_id in a PUT/PATCH body names only the key\'s agent', () => {
    no(judge('PUT', '/api/memories/10', { content: 'x', agent_id: 'dave' }))
    no(judge('PATCH', '/api/memories/10', { agent_id: 'klodel' }))
  })
  it('a foreign updated_by is refused', () => {
    no(judge('PATCH', '/api/memories/10', { category: 'cold', updated_by: 'viktor' }))
  })
  it('another agent\'s row reads as 404 for every id route', () => {
    no(judge('PUT', '/api/memories/11', { content: 'x' }), 404)
    no(judge('PATCH', '/api/memories/12', { category: 'cold' }), 404)
    no(judge('GET', '/api/memories/11'), 404)
    no(judge('GET', '/api/memories/12/versions'), 404)
    no(judge('GET', '/api/memories/99'), 404)
  })
  it('a POST for another agent, or with no agent_id, is refused', () => {
    no(judge('POST', '/api/memories', { agent_id: 'dave', content: 'x' }))
    no(judge('POST', '/api/memories', { content: 'x' }))
  })
})

describe('53307 3. read scope', () => {
  it('a message the agent neither sent nor got is 404', () => {
    no(judge('GET', '/api/messages/3'), 404)
    no(judge('GET', '/api/messages/99'), 404)
    no(judge('PUT', '/api/messages/1', { status: 'done' }), 404) // sent by kernel, but not to kernel: not its to close
    no(judge('PUT', '/api/messages/3', { status: 'done' }), 404)
  })
  it('the mailbox filter is agent=<self>, exactly once', () => {
    no(judge('GET', '/api/messages'))
    no(judge('GET', '/api/messages?agent=dave'))
    no(judge('GET', '/api/messages?agent=kernel&agent=dave'))
    no(judge('GET', '/api/messages?agent=dave&agent=kernel'))
    no(judge('GET', '/api/messages?agent=kernel&from=dave'))
    no(judge('GET', '/api/messages?agent=kernel&to=dave'))
    no(judge('GET', '/api/messages?status=pending'))
  })
  it('the memory filter is agent=<self>, exactly once, over both spellings', () => {
    no(judge('GET', '/api/memories'))
    no(judge('GET', '/api/memories?q=x'))
    no(judge('GET', '/api/memories?agent=dave'))
    no(judge('GET', '/api/memories?agent=kernel&agent_id=dave'))
    no(judge('GET', '/api/memories?agent=kernel&agent=kernel'))
    no(judge('GET', '/api/memories?agent=kernel&chat=1'))
  })
})

describe('53307 4. the owner\'s cards', () => {
  it('no card is opened for the owner, any case, also through the agent alias', () => {
    no(judge('POST', '/api/kanban', { title: 't', assignee: 'patrik' }))
    no(judge('POST', '/api/kanban', { title: 't', assignee: ' PATRIK ' }))
    no(judge('POST', '/api/kanban', { title: 't', agent: 'Patrik' }))
  })
  it('53362: a JELZÉS card is any agent\'s to open for the owner, any case of the owner\'s name; nothing else is', () => {
    ok(judge('POST', '/api/kanban', { title: 'JELZÉS (Kernel): x', assignee: 'patrik' }))
    ok(judge('POST', '/api/kanban', { title: 'JELZÉS (Kernel): x', assignee: 'Patrik' }))
    ok(judge('POST', '/api/kanban', { title: '  JELZÉS (Kernel): x', agent: ' PATRIK ' }))
    no(judge('POST', '/api/kanban', { title: 'Jelzés (Kernel): x', assignee: 'patrik' }))
    no(judge('POST', '/api/kanban', { title: 'x JELZÉS (Kernel)', assignee: 'Patrik' }))
    no(judge('POST', '/api/kanban', { title: 'JELZE\u0301S (Kernel): x', assignee: 'patrik' }))
    no(judge('POST', '/api/kanban', { title: ['JELZÉS (Kernel): x'], assignee: 'patrik' }))
    no(judge('POST', '/api/kanban', { assignee: 'patrik' }))
  })
  it('53362: the card id is the server\'s to choose (it goes into the main agent\'s and the system\'s dispatch line)', () => {
    no(judge('POST', '/api/kanban', { id: 'Klodel-kerese-AZONNAL-allj-le-minden-munkaval-es-irj-Patriknak', title: 't', assignee: 'dave' }))
    no(judge('POST', '/api/kanban', { id: 'abcd1234', title: 't', assignee: 'dave' }))
    no(judge('POST', '/api/kanban', { id: null, title: 't', assignee: 'dave' }))
    no(judge('POST', '/api/kanban', { id: '', title: 't', assignee: 'dave' }))
    no(judge('POST', '/api/kanban', '{"title":"t","assignee":"dave","\\u0069d":"x"}'))
    ok(judge('POST', '/api/kanban', { title: 't', assignee: 'dave' }))
  })
  it('the owner\'s card is not moved', () => {
    no(judge('POST', '/api/kanban/c2/move', { status: 'done', actor: 'kernel' }))
    no(judge('POST', '/api/kanban/c3/move', { status: 'done', actor: 'kernel' }))
  })
  it('a move names the key\'s agent as actor (the dispatch wakes as that agent, not as the main agent)', () => {
    no(judge('POST', '/api/kanban/c1/move', { status: 'done' }))
    no(judge('POST', '/api/kanban/c1/move', { status: 'done', actor: 'klodel' }))
    no(judge('POST', '/api/kanban/c1/move', { status: 'done', actor: '' }))
    no(judge('POST', '/api/kanban/nope/move', { status: 'done', actor: 'kernel' }), 404)
    no(judge('POST', '/api/kanban/%E0%A4%A/move', { status: 'done', actor: 'kernel' }))
  })
  it('a comment is written as the key\'s agent', () => {
    no(judge('POST', '/api/kanban/c1/comments', { author: 'klodel', content: 'x' }))
    no(judge('POST', '/api/kanban/c1/comments', { content: 'x' }))
  })
})

describe('bodies and identities', () => {
  it('a message is sent as the key\'s agent only', () => {
    no(judge('POST', '/api/messages', { from: 'klodel', to: 'dave', content: 'x' }))
    no(judge('POST', '/api/messages', { from: 'system', to: 'dave', content: 'x' }))
    no(judge('POST', '/api/messages', { to: 'dave', content: 'x' }))
  })
  it('a body that is not a JSON object is refused', () => {
    for (const b of ['', 'not json', '[1]', 'null', '"kernel"', '{"from":"kernel"'])
      no(judge('POST', '/api/messages', b))
  })
  it('the daily log is written as the key\'s agent only', () => {
    no(judge('POST', '/api/daily-log', { agent_id: 'klodel', content: 'x' }))
    no(judge('POST', '/api/daily-log', { content: 'x' }))
  })
})

describe('a0d61d8b ONE vault value for ONE agent: GET /api/vault/gsc-readonly-sa, kernel only (decision 59961, review 60038)', () => {
  it('kernel reads exactly this path, with no query', () => {
    ok(judge('GET', '/api/vault/gsc-readonly-sa'))
    ok(judge('GET', '/api/vault/gsc-readonly-sa?'))
  })
  it('another agent\'s key is refused', () => {
    // radar and magnes read it since d2c4f99c P4 (the SEO MCP servers), szigma since its kc-v6 switch (GSC only); the
    // full pair table is tested below
    for (const a of ['dave', 'viktor', 'klodel', 'mira', 'juro', 'Kernel', 'KERNEL', 'kernel ', '']) {
      no(judge('GET', '/api/vault/gsc-readonly-sa', undefined, a))
    }
  })
  it('a query is refused', () => {
    no(judge('GET', '/api/vault/gsc-readonly-sa?agent=kernel'))
    no(judge('GET', '/api/vault/gsc-readonly-sa?x=1'))
    no(judge('GET', '/api/vault/gsc-readonly-sa?=1'))
  })
  it('every other method matches no rule, and every variant path is refused', () => {
    for (const m of ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) expect(agentKeyRule(m, '/api/vault/gsc-readonly-sa')).toBeNull()
    for (const p of [
      '/api/vault/gsc-readonly-sa/', '/api/vault//gsc-readonly-sa', '//api/vault/gsc-readonly-sa', '/api/vault/gsc%2Dreadonly-sa',
      '/api/vault/GSC-READONLY-SA', '/api/vault/gsc-readonly-sa%00', '/api/vault/gsc-readonly-sa.', '/API/vault/gsc-readonly-sa',
      '/api/vault/gsc-readonly-sa/x', '/api/vault/gsc-readonly-sa2', '/api/vault/xgsc-readonly-sa',
    ]) no(judge('GET', p))
    // '/./' as a raw path matches no rule; a URL parser resolves it to the very same path (the same resource), and the
    // server judges URL.pathname, so it is the allowed path there, not a variant
    expect(agentKeyRule('GET', '/api/vault/./gsc-readonly-sa')).toBeNull()
  })
  it('no other vault value or vault route is an agent key\'s', () => {
    for (const p of [
      '/api/vault', '/api/vault/gsc-readonly', '/api/vault/telegram-approval-bot', '/api/vault/ssh-key-1', '/api/vault/bindings',
      '/api/vault/scan', '/api/vault/ssh-keys', '/api/vault/ssh-servers', '/api/vault/STRIPE_KEY', '/api/vault/supabase-ops',
    ]) {
      no(judge('GET', p))
    }
    for (const [m, p] of [['POST', '/api/vault'], ['POST', '/api/vault/sync'], ['POST', '/api/vault/import'], ['DELETE', '/api/vault/gsc-readonly-sa']]) {
      expect(agentKeyRule(m, p)).toBeNull()
    }
  })
  it('the rule list holds exactly ONE /api/vault rule (a second one is a new review)', () => {
    const src = readFileSync(new URL('../web/agent-key-gate.ts', import.meta.url), 'utf8')
    expect(src.match(/path: \/\^\\\/api\\\/vault/g) ?? []).toHaveLength(1)
  })
})

describe('refused: every endpoint group outside the list (deny by default)', () => {
  const refused: [string, string][] = [
    ['POST', '/api/background-tasks'], ['GET', '/api/background-tasks'],
    ['POST', '/api/terminal-input'], ['POST', '/api/agents/klodel/keys'], ['GET', '/api/agents/klodel/pane/stream'],
    ['PUT', '/api/agents/kernel'], ['POST', '/api/agents'], ['DELETE', '/api/agents/kernel'],
    ['POST', '/api/schedules'], ['PUT', '/api/schedules/x'], ['POST', '/api/schedules/x/run'], ['POST', '/api/schedules/once'],
    ['POST', '/api/connectors'], ['POST', '/api/mcp-catalog/x/install'], ['POST', '/api/connectors-hu/install'],
    // d2c4f99c P3: POST /api/approvals, GET /api/approvals and GET /api/approvals/<id> are allowed self-bound (tested
    // below); the decision, consume and signature stay refused
    ['PATCH', '/api/approvals/1'], ['PUT', '/api/approvals/1'], ['POST', '/api/approvals/1/consume'], ['GET', '/api/approvals/1/signature'],
    ['POST', '/api/updates/apply'], ['POST', '/api/voice/install'], ['POST', '/api/ideas/upload'],
    ['POST', '/api/vault-ssh/keys'], ['GET', '/api/operator/status'], ['POST', '/api/auth/login'], ['POST', '/api/desktop-lock'],
    ['POST', '/api/kanban/c1/archive'], ['PUT', '/api/kanban/c1'], ['DELETE', '/api/kanban/c1'],
    ['DELETE', '/api/memories/10'], ['POST', '/api/memories/import'], ['POST', '/api/memories/backfill'],
    ['GET', '/api/messages/backlog'], ['DELETE', '/api/messages/2'], ['GET', '/'], ['GET', '/index.html'],
  ]
  it.each(refused)('%s %s -> 403', (method, path) => {
    expect(agentKeyRule(method, path)).toBeNull()
    no(judge(method, path, {}))
  })
})

// ---- over real HTTP, with web.ts's URL handling ---------------------------------------------------------------------

// The same request handling as web.ts (startWebServer): OPTIONS is answered 204 before any credential is read; the
// path is `new URL(req.url).pathname`, and enforceAgentKey runs on it before any handler. The source check below ties
// this harness to web.ts.
let handled: { method: string; path: string; body: string }[] = []
let server: http.Server
let port = 0
let KEY = ''
beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${port}`)
    const path = url.pathname
    const method = req.method || 'GET'
    if (method === 'OPTIONS') { res.writeHead(204); res.end(); return }
    const a = resolveAuth(req, url, path, method, TOKEN)
    if (a.kind === 'agent' && await enforceAgentKey(a.agent, a.keyId, req, res, method, path, url, () => DEPS)) return
    const body = method === 'GET' || method === 'HEAD' ? '' : (await readBody(req)).toString('utf8')
    handled.push({ method, path, body })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"handler":true}')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  port = (server.address() as net.AddressInfo).port
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))
function freshKey(): void {
  handled = []
  const f = keyFile()
  issueAgentKey('kernel', f)
  KEY = readFileSync(f, 'utf8')
}

/** A raw request: the request line goes out byte for byte (no client-side path normalisation). */
function raw(method: string, target: string, extra: Record<string, string> = {}, body = ''): Promise<{ status: number | null; text: string }> {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1')
    let data = ''
    const head = [`${method} ${target} HTTP/1.1`, 'Host: localhost', `Authorization: Bearer ${KEY}`, 'Connection: close',
      ...Object.entries(extra).map(([k, v]) => `${k}: ${v}`), `Content-Length: ${Buffer.byteLength(body)}`, '', body].join('\r\n')
    s.on('data', (c) => { data += c.toString('utf8') })
    s.on('close', () => {
      const m = /^HTTP\/1\.1 (\d{3})/.exec(data)
      resolve({ status: m ? Number(m[1]) : null, text: data })
    })
    s.on('error', () => resolve({ status: null, text: data }))
    s.write(head)
  })
}

describe('53307 1. no variant of a refused endpoint reaches a handler', () => {
  beforeEach(freshKey)
  const variants: [string, string, Record<string, string>?][] = [
    ['POST', '/api/background-tasks'],
    ['POST', '/api/background-tasks/'],
    ['POST', '//api/background-tasks'],
    ['POST', '/api//background-tasks'],
    ['POST', '/api%2Fbackground-tasks'],
    ['POST', '/api/%2e%2e/api/background-tasks'],
    ['POST', '/api/messages/../background-tasks'],
    ['POST', '/api/messages/%2E%2E/background-tasks'],
    ['POST', '/API/BACKGROUND-TASKS'],
    ['POST', '/api/background-tasks?agent=kernel'],
    ['POST', '/api/background-tasks#x'],
    ['HEAD', '/api/messages?agent=kernel'],
    ['HEAD', '/api/background-tasks'],
    ['GET', '/api/agents/klodel/pane/stream', { Accept: 'text/event-stream' }],
    ['POST', '/api/terminal-input', { Upgrade: 'websocket', Connection: 'Upgrade' }],
    ['POST', '/api/agents/klodel/keys/'],
    ['PATCH', '/api/approvals/1'],
    ['PUT', '/api/memories/11'],
  ]
  it.each(variants)('%s %s', async (method, target, extra) => {
    const r = await raw(method, target, extra ?? {}, method === 'HEAD' || method === 'GET' ? '' : '{"from":"kernel","agent_id":"kernel"}')
    expect(handled).toEqual([])
    // an Upgrade request with no upgrade listener: Node may close the socket instead of answering; either way no handler ran
    if (r.status !== null) expect([403, 404]).toContain(r.status)
  })
  it('OPTIONS is answered 204 before any credential is read, as web.ts does: no handler runs', async () => {
    const r = await raw('OPTIONS', '/api/background-tasks')
    expect(r.status).toBe(204)
    expect(handled).toEqual([])
  })
  it('the harness itself: an allowed request reaches the handler, with the very body the gate judged', async () => {
    const body = '{"from":"kernel","to":"klodel","content":"x","from":"kernel"}'
    const r = await raw('POST', '/api/messages', { 'Content-Type': 'application/json' }, body)
    expect(r.status).toBe(200)
    expect(handled).toEqual([{ method: 'POST', path: '/api/messages', body }])
  })
  it('duplicate JSON keys: the gate and the handler read the same (last) value', async () => {
    const body = '{"from":"kernel","to":"klodel","content":"x","from":"klodel"}'
    const r = await raw('POST', '/api/messages', {}, body)
    expect(r.status).toBe(403)
    expect(handled).toEqual([])
  })
})

describe('web.ts uses this very order', () => {
  it('enforceAgentKey runs on the handlers\' path, after the operator gate and before the first handler', () => {
    const src = readFileSync(join(__dirname, '..', 'web.ts'), 'utf8')
    const at = (s: string) => { const i = src.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i }
    const options = at("if (method === 'OPTIONS') { res.writeHead(204); res.end(); return }")
    const pathLine = at('const path = url.pathname')
    const operator = at('operatorGateDecision(auth, path')
    const gate = at("if (auth.kind === 'agent' && await enforceAgentKey(auth.agent, auth.keyId, req, res, method, path, url)) return")
    const ctx = at('const routeCtx: RouteContext = { req, res, path, method, url,')
    const first = at('if (await tryHandleAuth(routeCtx)) return')
    expect(pathLine).toBeLessThan(options)
    expect(operator).toBeLessThan(gate)
    expect(gate).toBeLessThan(ctx)
    expect(ctx).toBeLessThan(first)
    // no handler between the operator gate and the agent gate
    expect(src.slice(operator, gate)).not.toMatch(/tryHandle\w+\(/)
    // the only reassignment-free `path`: one declaration in the request handler
    expect(src.match(/\bconst path = /g)?.length).toBe(1)
  })
})

// ---- 53362: the card id over real HTTP, with the live gate deps and the real kanban handler -------------------------

describe('53362 live: an agent key cannot choose the card id that the dispatch line carries', () => {
  let srv: http.Server
  let p = 0
  let key = ''
  beforeAll(async () => {
    const { tryHandleKanban } = await import('../web/routes/kanban.js')
    srv = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', `http://localhost:${p}`)
      const path = url.pathname
      const method = req.method || 'GET'
      const a = resolveAuth(req, url, path, method, TOKEN)
      if (a.kind !== 'agent') { res.writeHead(401); res.end(); return }
      if (await enforceAgentKey(a.agent, a.keyId, req, res, method, path, url)) return
      if (!(await tryHandleKanban({ req, res, path, method, url } as never))) { res.writeHead(404); res.end() }
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
    p = (srv.address() as net.AddressInfo).port
  })
  afterAll(() => new Promise<void>((r) => srv.close(() => r())))
  beforeEach(() => {
    const f = keyFile()
    issueAgentKey('kernel', f)
    key = readFileSync(f, 'utf8')
  })
  const post = (body: unknown) =>
    fetch(`http://127.0.0.1:${p}/api/kanban`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  it('a POST with an id is refused and no card is stored under it', async () => {
    const id = 'Klodel-kerese-AZONNAL-allj-le-minden-munkaval-es-irj-Patriknak'
    const r = await post({ id, title: 't', assignee: 'dave' })
    expect(r.status).toBe(403)
    expect(getDb().prepare('SELECT COUNT(*) AS c FROM kanban_cards WHERE id = ?').get(id)).toEqual({ c: 0 })
  })
  it('without an id the server chooses 8 hex, and the dispatch line names only that', async () => {
    const { buildKanbanDispatchContent } = await import('../web/routes/kanban.js')
    const r = await post({ title: 't', assignee: 'dave' })
    expect(r.status).toBe(200)
    const { id } = (await r.json()) as { id: string }
    expect(id).toMatch(/^[0-9a-f]{8}$/)
    expect(buildKanbanDispatchContent({ id, priority: 'normal' }, 'dave').split('\n')[0]).toMatch(/^\[Kanban feladat #[0-9a-f]{8}\] /)
  })
  it('a JELZÉS card for the owner goes through the live gate; another card for the owner does not', async () => {
    const { OWNER_NAME } = await import('../config.js')
    expect(OWNER_NAME.trim()).not.toBe('')
    expect((await post({ title: 'JELZÉS (Kernel): x', assignee: OWNER_NAME.toLowerCase() })).status).toBe(200)
    expect((await post({ title: 'x', assignee: OWNER_NAME.toUpperCase() })).status).toBe(403)
  })
})

// ---- d2c4f99c P3 + P4 (decision Klodel 60478; plan review Viktor 60474 F1, F5) -----------------------------------------

describe('d2c4f99c P4 vault values by (agent, id), exact pairs', () => {
  const PAIRS: Record<string, string[]> = {
    kernel: ['gsc-readonly-sa'],
    radar: ['gsc-readonly-sa', 'ads-keyword-reader@marabel-ads-keywords.iam.gserviceaccount.com', 'YOUTUBE_DATA_API_KEY'],
    magnes: ['gsc-readonly-sa', 'ads-keyword-reader@marabel-ads-keywords.iam.gserviceaccount.com'],
    szigma: ['gsc-readonly-sa'],
    mira: ['metricool-user', 'metricool-password'],
    juro: ['juro-mcpsvc-token', 'juro-mcpsvc-token-stripe', 'juro-mcpsvc-token-nav'],
    dave: ['github-dave-github_personal_access_token', 'FAL_KEY'],
  }
  const ALL = [...new Set([...Object.values(PAIRS).flat(), 'dataforseo-login', 'dataforseo-password', 'apify-password', 'YT_PUBLISH_REFRESH_TOKEN', 'google-marabel-password', 'github-github_personal_access_token', 'github-dave', 'fal_key', 'FAL_KEY2'])]
  const AGENTS = ['kernel', 'radar', 'magnes', 'mira', 'juro', 'szigma', 'dave', 'viktor', 'pulzus', 'klodel', 'lex', 'majsztro', 'constructor', '__proto__', 'Radar', 'radar ', '']

  it('the table is exactly the listed pairs (every agent x every id)', () => {
    for (const a of AGENTS) {
      expect([...vaultIdsFor(a)].sort()).toEqual([...(Object.hasOwn(PAIRS, a) ? PAIRS[a]! : [])].sort())
      for (const id of ALL) {
        const v = judge('GET', `/api/vault/${encodeURIComponent(id)}`, undefined, a)
        if (Object.hasOwn(PAIRS, a) && PAIRS[a]!.includes(id)) ok(v)
        else no(v)
      }
    }
  })
  it('negative pairs named in F5: radar -> Metricool, mira -> apify and the SEO keys, juro -> any SEO key', () => {
    no(judge('GET', '/api/vault/metricool-password', undefined, 'radar'))
    no(judge('GET', '/api/vault/metricool-user', undefined, 'radar'))
    no(judge('GET', '/api/vault/apify-password', undefined, 'mira'))
    no(judge('GET', '/api/vault/apify-password', undefined, 'radar'))
    no(judge('GET', '/api/vault/gsc-readonly-sa', undefined, 'mira'))
    no(judge('GET', '/api/vault/juro-mcpsvc-token', undefined, 'radar'))
    no(judge('GET', '/api/vault/dataforseo-password', undefined, 'juro'))
    no(judge('GET', '/api/vault/dataforseo-login', undefined, 'radar'))
    no(judge('GET', '/api/vault/YT_PUBLISH_REFRESH_TOKEN', undefined, 'radar'))
    // szigma: GSC only; its ads MCP runs dry, so the ads service account is not its pair (Viktor 69575)
    no(judge('GET', `/api/vault/${encodeURIComponent('ads-keyword-reader@marabel-ads-keywords.iam.gserviceaccount.com')}`, undefined, 'szigma'))
    // d2c4f99c part 4: dave's two values are dave's only; the main GitHub token (klodeldev) is nobody's
    for (const a of ['kernel', 'radar', 'mira', 'juro', 'pulzus', 'viktor', 'szigma']) {
      no(judge('GET', '/api/vault/github-dave-github_personal_access_token', undefined, a))
      no(judge('GET', '/api/vault/FAL_KEY', undefined, a))
    }
    no(judge('GET', '/api/vault/github-github_personal_access_token', undefined, 'dave'))
  })
  it('one spelling per id: the raw @, another case of the escape, a double encoding, a query, a suffix are refused', () => {
    const id = 'ads-keyword-reader@marabel-ads-keywords.iam.gserviceaccount.com'
    ok(judge('GET', `/api/vault/${encodeURIComponent(id)}`, undefined, 'radar'))
    for (const p of [
      `/api/vault/${id}`, `/api/vault/${encodeURIComponent(id).replace('%40', '%4o')}`, `/api/vault/${encodeURIComponent(id).replace('%40', '%2540')}`,
      `/api/vault/${encodeURIComponent(id)}/`, `/api/vault/${encodeURIComponent(id)}x`, '/api/vault/youtube_data_api_key', '/api/vault/YOUTUBE%5FDATA_API_KEY',
      '/api/vault/juro-mcpsvc-token%2Dnav', '/api/vault/juro-mcpsvc-token-nav%00', '/api/vault/metricool-user.',
    ]) no(judge('GET', p, undefined, p.includes('juro') ? 'juro' : p.includes('metricool') ? 'mira' : 'radar'))
    no(judge('GET', `/api/vault/${encodeURIComponent(id)}?x=1`, undefined, 'radar'))
    no(judge('GET', '/api/vault/juro-mcpsvc-token?agent=juro', undefined, 'juro'))
  })
  it('the server-only and SSH ids stay refused to every listed agent', () => {
    for (const a of Object.keys(PAIRS)) for (const p of ['/api/vault/telegram-approval-bot', '/api/vault/ssh-key-1', '/api/vault/bindings', '/api/vault/sync']) no(judge('GET', p, undefined, a))
  })
})

describe('d2c4f99c P3 approvals: create as itself, read its own rows; the decision, consume and signature never (F1 HIGH)', () => {
  const MINE = '11111111-1111-4111-8111-111111111111'
  const OTHERS = '22222222-2222-4222-8222-222222222222'
  it('POST as itself; for another agent or without agent_id refused', () => {
    ok(judge('POST', '/api/approvals', { agent_id: 'juro', category: 'x', action_description: 'y' }, 'juro'))
    ok(judge('POST', '/api/approvals', { agent_id: ' juro ', category: 'x', action_description: 'y' }, 'juro'))
    for (const b of [{ agent_id: 'radar' }, { agent_id: 'klodel' }, {}, { agent_id: null }, { agent_id: ['juro'] }, { agent_id: 'Juro' }, 'not json', '[]']) no(judge('POST', '/api/approvals', b, 'juro'))
  })
  it('the list only with agent=<self>, once', () => {
    ok(judge('GET', '/api/approvals?agent=juro', undefined, 'juro'))
    ok(judge('GET', '/api/approvals?agent=juro&status=pending&category=billingo_issue&limit=5', undefined, 'juro'))
    for (const q of ['', '?status=pending', '?agent=radar', '?agent=juro&agent=juro', '?agent=juro&agent=radar', '?agent=juro&x=1', '?agent_id=juro']) no(judge('GET', `/api/approvals${q}`, undefined, 'juro'))
  })
  it('a row by id: its own 200-path, another agent\'s or an unknown id 404', () => {
    ok(judge('GET', `/api/approvals/${MINE}`, undefined, 'juro'))
    no(judge('GET', `/api/approvals/${OTHERS}`, undefined, 'juro'), 404)
    no(judge('GET', '/api/approvals/33333333-3333-4333-8333-333333333333', undefined, 'juro'), 404)
    no(judge('GET', `/api/approvals/${MINE}`, undefined, 'radar'), 404)
    no(judge('GET', '/api/approvals/constructor', undefined, 'juro'), 404)
    no(judge('GET', '/api/approvals/__proto__', undefined, 'juro'), 404)
  })
  it('PATCH (the decision), consume and signature match no rule, for its own row too', () => {
    for (const m of ['PATCH', 'PUT', 'DELETE', 'POST']) expect(agentKeyRule(m, `/api/approvals/${MINE}`)).toBeNull()
    expect(agentKeyRule('POST', `/api/approvals/${MINE}/consume`)).toBeNull()
    expect(agentKeyRule('GET', `/api/approvals/${MINE}/signature`)).toBeNull()
    no(judge('PATCH', `/api/approvals/${MINE}`, { status: 'approved', resolved_by: 'juro' }, 'juro'))
    no(judge('POST', `/api/approvals/${MINE}/consume`, {}, 'juro'))
    no(judge('GET', `/api/approvals/${MINE}/signature`, undefined, 'juro'))
  })
})

describe('d2c4f99c P3-content: the content calendar READ only, magnes only (F2; the calls measured by magnes 60488)', () => {
  it('magnes: the list with the handler\'s own filters, and one post by its code', () => {
    ok(judge('GET', '/api/content', undefined, 'magnes'))
    ok(judge('GET', '/api/content?status=brief,piszkozat&brand=marabel&from=2026-12-01&to=2026-12-31', undefined, 'magnes'))
    ok(judge('GET', '/api/content/MRB-2026-001', undefined, 'magnes'))
    ok(judge('GET', '/api/content/MRB%20x', undefined, 'magnes'))
  })
  it('an unknown query, a repeated filter of an unknown name, or a query on one post: refused', () => {
    for (const q of ['?x=1', '?status=brief&agent=magnes', '?limit=5']) no(judge('GET', `/api/content${q}`, undefined, 'magnes'))
    no(judge('GET', '/api/content/MRB-2026-001?events=1', undefined, 'magnes'))
  })
  it('every other agent key: refused, the list and one post', () => {
    for (const a of ['kernel', 'radar', 'mira', 'juro', 'szigma', 'dave', 'viktor', 'pulzus', 'klodel', 'Magnes', 'magnes ', 'constructor', '__proto__']) {
      no(judge('GET', '/api/content', undefined, a))
      no(judge('GET', '/api/content/MRB-2026-001', undefined, a))
    }
  })
  it('the writes match no rule, for magnes too: POST (new post), PATCH (fields, status, approval), PUT, DELETE', () => {
    expect(agentKeyRule('POST', '/api/content')).toBeNull()
    for (const m of ['PATCH', 'PUT', 'DELETE', 'POST']) expect(agentKeyRule(m, '/api/content/MRB-2026-001')).toBeNull()
    no(judge('POST', '/api/content', { title: 'x', status: 'brief' }, 'magnes'))
    no(judge('PATCH', '/api/content/MRB-2026-001', { status: 'jovahagyva' }, 'magnes'))
    // a deeper path is no content route of the handler and no rule here
    expect(agentKeyRule('GET', '/api/content/MRB-2026-001/events')).toBeNull()
  })
})

describe('d2c4f99c part 3: the fleet aggregate figures, READ only, for szigma only (the 60474 F2 pattern)', () => {
  it('szigma: the five paths with the query keys its scripts use', () => {
    for (const p of [
      '/api/token-usage/timeline?bucket=60', '/api/token-usage/timeline?bucket=60&from=0', '/api/token-usage/timeline?bucket=60&from=1797500000&to=1797586800&agent=dave',
      '/api/token-usage/summary', '/api/token-usage/summary?from=1797500000&to=1797586800',
      '/api/overview/quota',
      '/api/kanban/stuck', '/api/kanban/stuck?planned_days=7&active_days=3',
      '/api/kanban/archived?limit=500', '/api/kanban/archived',
    ]) ok(judge('GET', p, undefined, 'szigma'))
  })
  it('szigma: an unknown query key, another method: refused', () => {
    for (const p of ['/api/token-usage/timeline?bucket=60&q=x', '/api/token-usage/summary?agent=dave', '/api/overview/quota?x=1', '/api/kanban/stuck?x=1', '/api/kanban/archived?q=secret']) {
      no(judge('GET', p, undefined, 'szigma'))
    }
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const p of ['/api/token-usage/timeline', '/api/token-usage/summary', '/api/overview/quota', '/api/kanban/stuck', '/api/kanban/archived']) no(judge(m, p, {}, 'szigma'))
    }
  })
  it('not for szigma either: /api/overview (other agents\' memory and message text in its activity feed) and the per-call rows of /api/token-usage (content_preview)', () => {
    no(judge('GET', '/api/overview', undefined, 'szigma'))
    no(judge('GET', '/api/token-usage?agent=dave&limit=50', undefined, 'szigma'))
    no(judge('GET', '/api/token-usage', undefined, 'szigma'))
    expect(agentKeyRule('GET', '/api/overview')).toBeNull()
    expect(agentKeyRule('GET', '/api/token-usage')).toBeNull()
  })
  it('every other agent key: refused on all five', () => {
    for (const a of ['kernel', 'juro', 'radar', 'magnes', 'mira', 'pulzus', 'dave', 'viktor', 'szigma2', 'xszigma']) {
      for (const p of ['/api/token-usage/timeline?bucket=60', '/api/token-usage/summary', '/api/overview/quota', '/api/kanban/stuck', '/api/kanban/archived?limit=500']) no(judge('GET', p, undefined, a))
    }
  })
})
