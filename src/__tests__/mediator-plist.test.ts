// Card e87fea66: the mediator plist has one accepted form; the checker re-renders and compares bytes.
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkMediatorPlist, renderMediatorPlist, mediatorInputProblem, MEDIATOR_LABEL, MEDIATOR_PROFILE } from '../web/mediator-plist.js'
import { renderSandboxProfile } from '../web/agent-sandbox.js'

const ROOT = '/Users/klodel/marveen'
const HOME = '/Users/klodel'
const SUP = `${HOME}/Library/Application Support/bubek`
const V = { root: ROOT, home: HOME, node: `${SUP}/runtime/node-22.23.5-darwin-arm64/bin/node`, codeTree: `${HOME}/bubekai-poc/engine-run-7734e543`, config: `${SUP}/mediator-config.json` }
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

describe('mediator plist', () => {
  it('renders sandbox-exec with the kc-v7-mediator-r3 profile first, PATH and HOME only, the holder folder as working folder', () => {
    expect(MEDIATOR_PROFILE).toBe('kc-v7-mediator-r3')
    const t = renderMediatorPlist(V)
    const strings = [...t.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1])
    expect(strings.slice(0, 3)).toEqual([MEDIATOR_LABEL, '/usr/bin/sandbox-exec', '-p'])
    expect(strings[3]).toBe(xml(renderSandboxProfile('kc-v7-mediator-r3', { root: ROOT, home: HOME, self: 'bubek-mediator' })))
    expect(strings.slice(4)).toEqual([V.node, '--disable-warning=ExperimentalWarning', '--disallow-code-generation-from-strings',
      `${V.codeTree}/ops/mediator/mediator.ts`, '--config', V.config, `${ROOT}/agents/bubek-mediator`, HOME, '/usr/bin:/bin',
      `${ROOT}/agents/bubek-mediator/logs/mediator.log`, `${ROOT}/agents/bubek-mediator/logs/mediator.log`])
    expect([...t.matchAll(/<key>([^<]*)<\/key>/g)].map((m) => m[1])).toEqual(['Label', 'ProgramArguments', 'WorkingDirectory',
      'EnvironmentVariables', 'HOME', 'PATH', 'RunAtLoad', 'KeepAlive', 'Umask', 'StandardOutPath', 'StandardErrorPath'])
    expect(renderMediatorPlist(V)).toBe(t)
  })
  it.skipIf(process.platform !== 'darwin')('is a valid property list (plutil -lint)', () => {
    const d = mkdtempSync('/tmp/medpl-')
    try {
      const f = join(d, 'x.plist')
      writeFileSync(f, renderMediatorPlist(V))
      expect(spawnSync('/usr/bin/plutil', ['-lint', f], { encoding: 'utf8' }).status).toBe(0)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })
  it('the checker accepts its own render and returns the variable parts', () => {
    expect(checkMediatorPlist(renderMediatorPlist(V), { root: ROOT, home: HOME })).toEqual({ ok: true, input: V })
  })
  it('the checker refuses every other form', () => {
    const good = renderMediatorPlist(V)
    const profile = xml(renderSandboxProfile('kc-v7-mediator-r3', { root: ROOT, home: HOME, self: 'bubek-mediator' }))
    const other = xml(renderSandboxProfile('kc-v7', { root: ROOT, home: HOME, self: 'kernel' }))
    // the earlier mediator profile (card e87fea66, 6(a) of 2026-12-21): its plist is no longer the accepted form
    const previous = xml(renderSandboxProfile('kc-v7-mediator', { root: ROOT, home: HOME, self: 'bubek-mediator' }))
    // the r2 profile (card e87fea66, the mail archive slice): its plist (0ba1ac1b) is no longer the accepted form either
    const r2 = xml(renderSandboxProfile('kc-v7-mediator-r2', { root: ROOT, home: HOME, self: 'bubek-mediator' }))
    const bad: Array<[string, string]> = [
      ['another profile text', good.replace(profile, other)],
      ['the previous mediator profile (kc-v7-mediator)', good.replace(profile, previous)],
      ['the r2 profile without its (M7) rule', good.replace(xml('(allow file-read-metadata (literal "' + ROOT + '/agents/bubek-mediator/.claude-config"))\n'), '')],
      ['the r2 profile (kc-v7-mediator-r2)', good.replace(profile, r2)],
      ['the r3 profile without its (M8) deny', good.replace(xml('(deny file-read* (subpath "' + HOME + '/archivum"))\n'), '')],
      ['the r3 profile without its (M8) folder metadata', good.replace(xml('(allow file-read-metadata (literal "' + HOME + '/archivum"))\n'), '')],
      ['the r3 profile with the archive folder read in full', good.replace(xml('(allow file-read-metadata (literal "' + HOME + '/archivum"))'), xml('(allow file-read* (subpath "' + HOME + '/archivum"))'))],
      ['a profile with one rule less', good.replace(xml('(deny process-exec*)\n'), '')],
      ['no sandbox-exec', good.replace('    <string>/usr/bin/sandbox-exec</string>\n    <string>-p</string>\n', '')],
      ['another sandbox-exec path', good.replace('<string>/usr/bin/sandbox-exec</string>', '<string>/tmp/sandbox-exec</string>')],
      ['an extra environment variable', good.replace('    <key>PATH</key>', '    <key>DYLD_INSERT_LIBRARIES</key>\n    <string>/tmp/x.dylib</string>\n    <key>PATH</key>')],
      ['another PATH', good.replace('<string>/usr/bin:/bin</string>', '<string>/tmp:/usr/bin:/bin</string>')],
      ['another working folder', good.replace(`<string>${ROOT}/agents/bubek-mediator</string>`, `<string>${ROOT}/agents/kernel</string>`)],
      ['an extra key', good.replace('  <key>RunAtLoad</key>', '  <key>UserName</key>\n  <string>root</string>\n  <key>RunAtLoad</key>')],
      ['node outside the runtime', good.split(V.node).join('/opt/homebrew/bin/node')],
      ['a code tree with ..', good.split(V.codeTree).join(`${HOME}/bubekai-poc/engine-run-7734e543/../x`)],
      ['a code tree elsewhere', good.split(V.codeTree).join(`${HOME}/Downloads/engine-run-7734e543`)],
      ['another config', good.split(V.config).join(`${SUP}/engine-config.json`)],
      ['a trailing space', good + ' '],
      ['CRLF', good.replace(/\n/g, '\r\n')],
    ]
    for (const [what, t] of bad) {
      expect([what, t !== good]).toEqual([what, true])
      expect([what, checkMediatorPlist(t, { root: ROOT, home: HOME }).ok]).toEqual([what, false])
    }
    // the same file for another root or home is not this host's
    expect(checkMediatorPlist(good, { root: '/Users/other/marveen', home: HOME }).ok).toBe(false)
  })
  it('the input shapes are strict', () => {
    expect(mediatorInputProblem(V)).toBeNull()
    expect(mediatorInputProblem({ ...V, node: `${SUP}/runtime/node-22.23.5-darwin-arm64/bin/nodex` })).not.toBeNull()
    expect(mediatorInputProblem({ ...V, codeTree: `${HOME}/bubekai-poc/engine-run-XYZ` })).not.toBeNull()
    expect(() => renderMediatorPlist({ ...V, config: '/tmp/c.json' })).toThrow('config is not the mediator config')
    // '..' anywhere, also where no later shape check would catch it (the root is only joined, never matched)
    expect(() => renderMediatorPlist({ ...V, root: '/Users/klodel/x/../marveen' })).toThrow(/^mediator plist: unsafe root$/)
    expect(() => renderMediatorPlist({ ...V, root: '/Users/klodel//marveen' })).toThrow(/^mediator plist: unsafe root$/)
  })
})
