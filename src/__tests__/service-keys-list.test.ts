// Card e87fea66, review 72066 V10: every guard must read SERVICE_KEY_AGENTS, not the one name it holds today. With a
// second name added in this test only (the module is mocked; isServiceKeyAgent keeps the real rule), that name is
// refused by the create route (409, before the model check), by start / stop / restart, and by every
// /api/agents/<name> route (404), exactly as bubek-mediator is.
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { Readable } from 'node:stream'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type http from 'node:http'

vi.mock('../web/service-keys.js', () => {
  const SERVICE_KEY_AGENTS: readonly string[] = Object.freeze(['bubek-mediator', 'svc-probe-two'])
  return { SERVICE_KEY_AGENTS, isServiceKeyAgent: (name: string) => SERVICE_KEY_AGENTS.includes(name.toLowerCase()) }
})

import { initDatabase } from '../db.js'
import { AGENTS_BASE_DIR, agentConfigRefusal } from '../web/agent-config.js'
import { startAgentProcess, stopAgentProcess, restartAgentProcess, SERVICE_KEY_HOLDER_REFUSAL } from '../web/agent-process.js'
import { tryHandleAgents } from '../web/routes/agents.js'
import { SERVICE_KEY_AGENTS } from '../web/service-keys.js'

const TWO = 'svc-probe-two'

beforeAll(() => {
  process.env.NODE_ENV = 'test'
  initDatabase(':memory:')
})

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

describe('a second, test-only service key name is refused by every guard', () => {
  it('the mock is in place (the control)', () => {
    expect([...SERVICE_KEY_AGENTS]).toEqual(['bubek-mediator', TWO])
  })
  it('the create route answers 409 before the model check, in any case', async () => {
    for (const n of [TWO, 'Svc-Probe-Two']) {
      const r = await call('POST', '/api/agents', { name: n, description: 'x', model: 'not a model id' })
      expect([n, r.handled, r.status, r.out]).toEqual([n, true, 409, JSON.stringify({ error: 'Name is reserved for a service key holder' })])
    }
  })
  // restart with the same sentinel as in service-keys.test.ts: an unsafe agent-config.json would answer first if the
  // restart's own guard did not know the name (it would otherwise fall through to the start guard and look the same)
  it('start, stop and restart are refused; restart before the config check', async () => {
    const made = !existsSync(AGENTS_BASE_DIR)
    const dir = join(AGENTS_BASE_DIR, TWO)
    const hadDir = existsSync(dir)
    mkdirSync(join(dir, 'agent-config.json'), { recursive: true })
    try {
      expect(agentConfigRefusal(TWO)).not.toBeNull()
      for (const r of [await startAgentProcess(TWO), await stopAgentProcess(TWO), await restartAgentProcess(TWO), await restartAgentProcess(TWO, { fresh: true })]) {
        expect(r).toEqual({ ok: false, error: SERVICE_KEY_HOLDER_REFUSAL })
      }
    } finally {
      if (hadDir) rmSync(join(dir, 'agent-config.json'), { recursive: true, force: true })
      else rmSync(dir, { recursive: true, force: true })
      if (made) rmSync(AGENTS_BASE_DIR, { recursive: true, force: true })
    }
  })
  it('every /api/agents/<name> route answers 404 with its folder present', async () => {
    const made = !existsSync(AGENTS_BASE_DIR)
    const dir = join(AGENTS_BASE_DIR, TWO)
    const hadDir = existsSync(dir)
    mkdirSync(dir, { recursive: true })
    try {
      for (const [m, p] of [['POST', `/api/agents/${TWO}/start`], ['POST', `/api/agents/${TWO}/restart`], ['DELETE', `/api/agents/${TWO}`], ['GET', `/api/agents/${TWO}`]]) {
        const r = await call(m!, p!)
        expect([m, p, r.handled, r.status, r.out], `${m} ${p}`).toEqual([m, p, true, 404, JSON.stringify({ error: 'Agent not found' })])
      }
    } finally {
      if (!hadDir) rmSync(dir, { recursive: true, force: true })
      if (made) rmSync(AGENTS_BASE_DIR, { recursive: true, force: true })
    }
  })
})
