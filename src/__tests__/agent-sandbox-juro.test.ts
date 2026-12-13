// d2c4f99c P5 (decision Klodel 60478; plan review Viktor 60474 F3): kc-v5-juro = kc-v5 + Juro's three connector ports,
// rendered for juro only. Text-level checks; the profile's live effect (sandbox-exec) is measured on the host before the
// switch (another sandboxed agent EPERM on 47811, juro EPERM on 47814 and 55226, juro OK on 3420 and 47811).
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { SANDBOX_PROFILES, SandboxRenderError, renderSandboxProfile, decideAgentSandbox } from '../web/agent-sandbox.js'
import { KC_V5_TEMPLATE } from '../web/sandbox/kc-v5-template.js'
import { KC_V5_JURO_TEMPLATE } from '../web/sandbox/kc-v5-juro-template.js'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }
const strip = (t: string) => t.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')

describe('kc-v5-juro', () => {
  it('is kc-v5 byte for byte plus one appended block, pinned by hash', () => {
    expect(KC_V5_JURO_TEMPLATE.startsWith(KC_V5_TEMPLATE)).toBe(true)
    expect(SANDBOX_PROFILES['kc-v5-juro']!.sha256).toBe(sha(KC_V5_JURO_TEMPLATE))
    expect(SANDBOX_PROFILES['kc-v5-juro']!.onlyFor).toBe('juro')
    // kc-v5 itself is unchanged and bound to no agent
    expect(SANDBOX_PROFILES['kc-v5']!.sha256).toBe('132610ca60ca90381a97397ec67a194d3100c5a8a0a45ba240a2422683cc30a4')
    expect(SANDBOX_PROFILES['kc-v5']!.onlyFor).toBeUndefined()
    expect(SANDBOX_PROFILES['kc-v4']!.onlyFor).toBeUndefined()
  })

  it('the appended block holds exactly three allow rules, the three literal ports, and nothing else', () => {
    const added = strip(KC_V5_JURO_TEMPLATE.slice(KC_V5_TEMPLATE.length)).split('\n').map((l) => l.trim()).filter(Boolean)
    expect(added).toEqual([
      '(allow network-outbound (remote ip "localhost:47811"))',
      '(allow network-outbound (remote ip "localhost:47812"))',
      '(allow network-outbound (remote ip "localhost:47813"))',
    ])
  })

  it('the allows come after block (8), so the later rule wins only for these three ports', () => {
    const t = KC_V5_JURO_TEMPLATE
    const deny8 = t.indexOf('(deny network-outbound (remote ip "localhost:*"))')
    expect(deny8).toBeGreaterThan(0)
    for (const port of ['47811', '47812', '47813']) expect(t.indexOf(`(remote ip "localhost:${port}")`)).toBeGreaterThan(deny8)
    // no other allow of network-outbound appears after (8) but the dashboard's and these three
    const after = strip(t.slice(deny8)).match(/\(allow network-outbound[^\n]*/g) ?? []
    expect(after).toEqual([
      '(allow network-outbound (remote ip "localhost:3420"))',
      '(allow network-outbound (remote ip "localhost:47811"))',
      '(allow network-outbound (remote ip "localhost:47812"))',
      '(allow network-outbound (remote ip "localhost:47813"))',
    ])
  })

  it('renders for juro; for every other agent it is refused', () => {
    expect(renderSandboxProfile('kc-v5-juro', { ...FIXED, self: 'juro' })).toContain('localhost:47811')
    for (const self of ['kernel', 'radar', 'mira', 'magnes', 'szigma', 'dave', 'viktor', 'pulzus', 'klodel', 'juro2', 'xjuro']) {
      expect(() => renderSandboxProfile('kc-v5-juro', { ...FIXED, self })).toThrow(SandboxRenderError)
      expect(() => renderSandboxProfile('kc-v5-juro', { ...FIXED, self })).toThrow('profile is not for this agent')
    }
  })

  it('kc-v5 for juro has no connector port (the port allow is the new profile only)', () => {
    const t = renderSandboxProfile('kc-v5', { ...FIXED, self: 'juro' })
    expect(t).not.toContain('47811')
  })

  it('an agent that names kc-v5-juro in the opt-in file is refused at start (not started without a profile)', () => {
    const tmp = realpathSync(mkdtempSync('/tmp/sbxj-'))
    const paths = { optinPath: join(tmp, 'agent-sandbox.json'), statePath: join(tmp, 'agent-sandbox-state.json') }
    writeFileSync(paths.optinPath, JSON.stringify({ version: 1, agents: { radar: 'kc-v5-juro', juro: 'kc-v5-juro' } }))
    const env = { root: '/Users/klodel/marveen', home: '/Users/klodel', isMain: false, isRemote: false }
    const r = decideAgentSandbox('radar', paths, env)
    expect(r.kind).toBe('refused')
    // juro itself: on (when the root is canonical on this host) or refused for the root, never off
    expect(decideAgentSandbox('juro', paths, env).kind).not.toBe('off')
  })
})
