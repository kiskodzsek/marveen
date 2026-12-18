// d2c4f99c part 3: GET /api/overview/quota answers the quota fields of /api/overview and nothing else (no activity feed,
// no team, no memory count): the narrow szigma key reads this path, never /api/overview.
import { describe, it, expect } from 'vitest'
import { tryHandleOverview } from '../web/routes/overview.js'

function fakeRes() {
  const r = { status: 0, headers: {} as Record<string, unknown>, body: '' }
  const res = {
    writeHead(s: number, h?: Record<string, unknown>) { r.status = s; Object.assign(r.headers, h ?? {}); return res },
    setHeader(k: string, v: unknown) { r.headers[k] = v },
    getHeader(k: string) { return r.headers[k] },
    end(b?: string | Buffer) { r.body = b === undefined ? '' : String(b) },
    write(b: string | Buffer) { r.body += String(b); return true },
  }
  return { r, res }
}

describe('/api/overview/quota', () => {
  it('answers exactly quota, quotaSeats and quotaFable', async () => {
    const { r, res } = fakeRes()
    const req = { headers: {}, method: 'GET' }
    const handled = await tryHandleOverview({ req, res, path: '/api/overview/quota', method: 'GET', url: new URL('http://localhost:3420/api/overview/quota') } as never)
    expect(handled).toBe(true)
    expect(r.status).toBe(200)
    const body = JSON.parse(r.body) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['quota', 'quotaFable', 'quotaSeats'])
    expect(Array.isArray(body.quotaSeats)).toBe(true)
  })
  it('another method falls through (no handler)', async () => {
    const { res } = fakeRes()
    expect(await tryHandleOverview({ req: { headers: {} }, res, path: '/api/overview/quota', method: 'POST', url: new URL('http://localhost:3420/api/overview/quota') } as never)).toBe(false)
  })
})
