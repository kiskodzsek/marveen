// d2c4f99c P2 (Klodel 60478, Viktor 60474 F4): the generated recipes of a sandboxed sub-agent read its own agent key,
// because the kc-v4/kc-v5 profile refuses it the shared token. Everyone else, and the main agent, keeps the shared
// token. The opt-in file is the dashboard's store/agent-sandbox.json; here a temp copy.
import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const tmpRoot = mkdtempSync(join(tmpdir(), 'marveen-bearer-test-'))
const store = join(tmpRoot, 'store')
mkdirSync(store)

vi.mock('../config.js', () => ({
  STORE_DIR: store,
  PROJECT_ROOT: tmpRoot,
  OWNER_NAME: 'TestOwner',
  MAIN_AGENT_ID: 'agent-a',
  BOT_NAME: 'agent-a',
  CHANNEL_PROVIDER: 'telegram',
  WEB_PORT: 3420,
  OWNER_DRIVE_FOLDER: '',
  DASHBOARD_PUBLIC_URL: '',
  AGENT_API_ORIGIN: '',
  APP_TZ: 'Europe/Budapest',
}))

vi.mock('../web/agent-config.js', () => ({
  agentDir: (name: string) => join(tmpRoot, 'agents', name),
  agentConfigRoot: () => join(tmpRoot, 'agents'),
  listAgentNames: () => ['agent-a', 'radar', 'mira'],
  readAgentCapabilities: () => [],
}))

vi.mock('../web/atomic-write.js', () => ({
  atomicWriteFileSync: (path: string, content: string) => writeFileSync(path, content, 'utf-8'),
}))

const { bearerFileFor, buildMessageCloseBody, buildSystemDirectiveAuthBody, buildMemorySearchLabelBody, ensureAutonomySection, ensureAgentIdHeaderSection } = await import('../web/agent-scaffold.js')
const { AGENT_KEY_DIRNAME, AGENT_KEY_FILENAME } = await import('../web/agent-key-provision.js')

const SHARED = join(tmpRoot, 'store', '.dashboard-token')
const OPTIN = join(store, 'agent-sandbox.json')
const own = (n: string) => join(tmpRoot, 'agents', n, '.claude-config', 'agent-api-key')
const writeOptin = (v: unknown) => writeFileSync(OPTIN, typeof v === 'string' ? v : JSON.stringify(v))

describe('bearerFileFor', () => {
  it('the key file name is the one the dashboard writes', () => {
    expect(own('radar')).toBe(join(tmpRoot, 'agents', 'radar', AGENT_KEY_DIRNAME, AGENT_KEY_FILENAME))
  })

  it('an opted-in sub-agent reads its own key; another agent and a missing entry keep the shared token', () => {
    writeOptin({ version: 1, agents: { radar: 'kc-v5' } })
    expect(bearerFileFor('radar')).toBe(own('radar'))
    expect(bearerFileFor('mira')).toBe(SHARED)
    expect(bearerFileFor('constructor')).toBe(SHARED)
    expect(bearerFileFor('__proto__')).toBe(SHARED)
  })

  it('the main agent keeps the shared token even when listed (it gets no agent key)', () => {
    writeOptin({ version: 1, agents: { 'agent-a': 'kc-v5' } })
    expect(bearerFileFor('agent-a')).toBe(SHARED)
  })

  it('a missing, malformed or bad-shaped opt-in file keeps the shared token for everyone', () => {
    for (const v of ['{', '[]', { version: 2, agents: { radar: 'kc-v5' } }, { version: 1, agents: { radar: 5 } }, { version: 1, agents: { radar: 'kc-v5' }, extra: 1 }]) {
      writeOptin(v)
      expect(bearerFileFor('radar')).toBe(SHARED)
    }
    expect(bearerFileFor('radar', join(store, 'missing.json'))).toBe(SHARED)
  })

  it('the path is never taken from the agent name beyond the agent folder (the opt-in keys are canonical ids)', () => {
    writeOptin({ version: 1, agents: { '../x': 'kc-v5' } })
    expect(bearerFileFor('../x')).toBe(SHARED)
  })
})

describe('generated recipes', () => {
  it('an opted-in agent: every generated Bearer names its own key, none the shared token', () => {
    writeOptin({ version: 1, agents: { radar: 'kc-v5' } })
    for (const body of [buildMessageCloseBody('radar'), buildSystemDirectiveAuthBody('radar'), buildMemorySearchLabelBody('radar')]) {
      expect(body).toContain(`Bearer $(cat ${own('radar')})`)
      expect(body).not.toContain('.dashboard-token')
    }
  })

  it('an agent not opted in: the recipes are the old text with the shared token', () => {
    writeOptin({ version: 1, agents: { radar: 'kc-v5' } })
    for (const body of [buildMessageCloseBody('mira'), buildSystemDirectiveAuthBody('mira'), buildMemorySearchLabelBody('mira'), buildMessageCloseBody()]) {
      expect(body).toContain(`Bearer $(cat ${SHARED})`)
      expect(body).not.toContain('agent-api-key')
    }
  })
})

describe('the blocks rewritten at every agent start', () => {
  const claudeMd = (n: string) => join(tmpRoot, 'agents', n, 'CLAUDE.md')
  const fresh = (n: string) => { mkdirSync(join(tmpRoot, 'agents', n), { recursive: true }); writeFileSync(claudeMd(n), '# x\n') }

  it('autonomy and X-Agent-Id blocks: the opted-in agent gets its own key, the other the shared token', () => {
    writeOptin({ version: 1, agents: { radar: 'kc-v5' } })
    for (const n of ['radar', 'mira']) {
      fresh(n)
      ensureAutonomySection(n)
      ensureAgentIdHeaderSection(n)
    }
    const r = readFileSync(claudeMd('radar'), 'utf-8')
    const m = readFileSync(claudeMd('mira'), 'utf-8')
    expect(r.split(`Bearer $(cat ${own('radar')})`).length - 1).toBeGreaterThanOrEqual(4)
    expect(r).not.toContain('Bearer $(cat ' + SHARED)
    expect(m).toContain(`Bearer $(cat ${SHARED})`)
    expect(m).not.toContain('agent-api-key')
  })

  it('opting out at the next start puts the shared token back', () => {
    writeOptin({ version: 1, agents: {} })
    ensureAutonomySection('radar')
    ensureAgentIdHeaderSection('radar')
    const r = readFileSync(claudeMd('radar'), 'utf-8')
    expect(r).toContain(`Bearer $(cat ${SHARED})`)
    expect(r).not.toContain('agent-api-key')
  })
})
