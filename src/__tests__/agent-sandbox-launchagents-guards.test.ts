// Card d68500ad, two guards the security review's mutants found unpinned (second head): the render refuses a block
// whose text does not match its pinned hash, and the state temp file is opened exclusively, so a file or link planted
// under the exact temp name is not written through. Module mocks: the block text is replaced, and the random part of
// the temp name is fixed so the test can plant at that exact name.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

vi.mock('../web/sandbox/kc-launchagents-block.js', () => ({ KC_LAUNCHAGENTS_BLOCK: '\n;; a changed block\n(allow file-write*)\n' }))
vi.mock('node:crypto', async (importOriginal) => {
  const orig = await importOriginal<typeof import('node:crypto')>()
  return { ...orig, randomBytes: () => Buffer.from('0011223344556677', 'hex') }
})

const { renderSandboxProfile, recordSandboxStart } = await import('../web/agent-sandbox.js')

let tmp: string
beforeEach(() => { tmp = realpathSync(mkdtempSync('/tmp/sbxg-')) })
afterEach(() => { rmSync(tmp, { recursive: true, force: true }) })

describe('LaunchAgents block guards', () => {
  it('a block whose text does not match the pinned hash refuses the render, for every profile', () => {
    for (const [profile, self] of [['kc-v4', 'kernel'], ['kc-v7', 'kernel'], ['kc-v7-juro', 'juro']] as const) {
      expect(() => renderSandboxProfile(profile, { root: '/Users/klodel/marveen', home: '/Users/klodel', self })).toThrow('launchagents block hash mismatch')
    }
  })
  it('a link planted under the exact temp name is not written through: the start record fails closed', () => {
    const statePath = join(tmp, 'agent-sandbox-state.json')
    const victim = join(tmp, 'victim.txt')
    writeFileSync(victim, 'untouched\n')
    symlinkSync(victim, `${statePath}.tmp-${process.pid}-0011223344556677`)
    expect(recordSandboxStart('kernel', 'kc-v7', { optinPath: join(tmp, 'o.json'), statePath }, 7000)).toBe(false)
    expect(readFileSync(victim, 'utf8')).toBe('untouched\n')
    expect(existsSync(statePath)).toBe(false)
  })
  it('a plain file planted under the exact temp name is not overwritten either', () => {
    const statePath = join(tmp, 'agent-sandbox-state.json')
    const planted = `${statePath}.tmp-${process.pid}-0011223344556677`
    writeFileSync(planted, 'planted\n')
    expect(recordSandboxStart('kernel', 'kc-v7', { optinPath: join(tmp, 'o.json'), statePath }, 7000)).toBe(false)
    expect(readFileSync(planted, 'utf8')).toBe('planted\n')
    expect(lstatSync(planted).isFile()).toBe(true)
    expect(existsSync(statePath)).toBe(false)
  })
})
