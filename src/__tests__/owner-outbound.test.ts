import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import type http from 'node:http'

// Card 6aa0a853, decision 58681: GET /api/owner-outbound/last gives one number, the time of the main agent's latest
// line to the owner (private chat or a group), for the two owner-silence guards that kc-v5 keeps off the database.

const owner = vi.hoisted(() => ({ id: '111222333' as string | null }))
vi.mock('../owner-chat.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../owner-chat.js')>()
  return { ...real, resolveOwnerChatId: () => owner.id }
})

import { initDatabase, getDb, lastOwnerOutboundAt } from '../db.js'
import { MAIN_AGENT_ID } from '../config.js'
import { tryHandleOwnerOutbound } from '../web/routes/owner-outbound.js'
import type { RouteContext } from '../web/routes/types.js'

let seq = 0
function row(agent: string, chat: string, direction: 'in' | 'out', at: number, text = 'SECRET-TEXT') {
  getDb().prepare(
    `INSERT INTO conversation_log (agent_id, chat_id, direction, message_id, text, ts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(agent, chat, direction, `m${++seq}`, text, new Date(at * 1000).toISOString(), at)
}

beforeAll(() => {
  process.env.NODE_ENV = 'test'
  initDatabase(':memory:')
})
beforeEach(() => {
  getDb().prepare('DELETE FROM conversation_log').run()
  owner.id = '111222333'
})

describe('lastOwnerOutboundAt', () => {
  it('the latest out row of the agent to the owner chat or a group; nothing else counts', () => {
    expect(lastOwnerOutboundAt('klodel', '111222333')).toBeNull()
    row('klodel', '111222333', 'out', 100)
    row('klodel', '-1001234', 'out', 200)
    row('klodel', '555666777', 'out', 300) // another private chat (not the owner)
    row('klodel', '111222333', 'in', 400) // the owner wrote, no answer
    row('dave', '111222333', 'out', 500) // another agent
    expect(lastOwnerOutboundAt('klodel', '111222333')).toBe(200)
    row('klodel', '111222333', 'out', 250)
    expect(lastOwnerOutboundAt('klodel', '111222333')).toBe(250)
  })
  it('the owner id is a bound parameter, never a pattern', () => {
    row('klodel', '555666777', 'out', 300)
    expect(lastOwnerOutboundAt('klodel', '%')).toBeNull()
  })
})

function call(method: string, pathAndQuery: string) {
  const url = new URL(`http://localhost:3420${pathAndQuery}`)
  const out: { status?: number; body?: string } = {}
  const res = {
    writeHead(s: number) { out.status = s; return this },
    setHeader() { return this },
    end(b?: string) { out.body = b ?? '' },
  } as unknown as http.ServerResponse
  const ctx = { req: {} as http.IncomingMessage, res, path: url.pathname, method, url } as RouteContext
  return tryHandleOwnerOutbound(ctx).then((handled) => ({ handled, ...out }))
}

describe('GET /api/owner-outbound/last', () => {
  it('one number and nothing else: no text, no chat id', async () => {
    row(MAIN_AGENT_ID, '111222333', 'out', 1796106000, 'SECRET-TEXT')
    row(MAIN_AGENT_ID, '555666777', 'out', 1796107000)
    const r = await call('GET', '/api/owner-outbound/last')
    expect(r.handled).toBe(true)
    expect(r.status).toBe(200)
    expect(JSON.parse(r.body!)).toEqual({ at: 1796106000 })
    expect(r.body).not.toContain('SECRET')
    expect(r.body).not.toContain('111222333')
  })
  it('no line yet: at null', async () => {
    const r = await call('GET', '/api/owner-outbound/last')
    expect(JSON.parse(r.body!)).toEqual({ at: null })
  })
  it('the owner chat not resolvable: 503, so a guard fails closed', async () => {
    owner.id = null
    row(MAIN_AGENT_ID, '-1001234', 'out', 200)
    const r = await call('GET', '/api/owner-outbound/last')
    expect(r.status).toBe(503)
    expect(r.body).not.toContain('"at"')
  })
  it('any query parameter: 400; another method: 405', async () => {
    for (const q of ['?agent=dave', '?chat=1', '?x']) expect((await call('GET', `/api/owner-outbound/last${q}`)).status).toBe(400)
    expect((await call('POST', '/api/owner-outbound/last')).status).toBe(405)
  })
  it('other paths are not this handler\'s', async () => {
    for (const p of ['/api/owner-outbound', '/api/owner-outbound/last/', '/api/owner-outbound/lastx']) {
      expect((await call('GET', p)).handled).toBe(false)
    }
  })
})
