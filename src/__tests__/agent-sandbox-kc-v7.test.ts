// Cards efeedb88 and 0031d482 (decision Klodel 69813/69818): kc-v7 = kc-v6 + blocks (17)-(18). The installer's
// on-demand mach service is refused, and xcode-select, softwareupdate, the installer app and the debuggers are not
// started. Text-level checks run everywhere; the live checks (sandbox-exec) run on macOS outside a sandbox (inside one,
// sandbox_apply is refused, exit 71, as for the older live tests). The live check never opens the installer window:
// sandbox_check() answers for the profile WITHOUT doing the operation, and the one program really started under the
// profile is "xcode-select -p" (prints a path, harmless when allowed).
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { SANDBOX_PROFILES, renderSandboxProfile, decideAgentSandbox, sandboxLaunchPrefix } from '../web/agent-sandbox.js'
import { shSingleQuote } from '../web/agent-process.js'
import { KC_V6_TEMPLATE } from '../web/sandbox/kc-v6-template.js'
import { KC_V6_JURO_TEMPLATE } from '../web/sandbox/kc-v6-juro-template.js'
import { KC_V7_BLOCK, KC_V7_TEMPLATE } from '../web/sandbox/kc-v7-template.js'
import { KC_V7_JURO_TEMPLATE } from '../web/sandbox/kc-v7-juro-template.js'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const FIXED = { root: '/Users/klodel/marveen', home: '/Users/klodel' }
const strip = (t: string) => t.split('\n').filter((l) => !l.trimStart().startsWith(';;')).join('\n')
const SERVICE = 'com.apple.dt.CommandLineTools.installondemand'
const APP_BIN = '/System/Library/CoreServices/Install Command Line Developer Tools.app/Contents/MacOS/Install Command Line Developer Tools'

describe('kc-v7: the profile text', () => {
  it('is kc-v6 (and kc-v6-juro) byte for byte plus one block, pinned by hash; the older profiles are unchanged', () => {
    expect(KC_V7_TEMPLATE).toBe(KC_V6_TEMPLATE + KC_V7_BLOCK)
    expect(KC_V7_JURO_TEMPLATE).toBe(KC_V6_JURO_TEMPLATE + KC_V7_BLOCK)
    expect(SANDBOX_PROFILES['kc-v7']!.sha256).toBe(sha(KC_V7_TEMPLATE))
    expect(SANDBOX_PROFILES['kc-v7-juro']!.sha256).toBe(sha(KC_V7_JURO_TEMPLATE))
    expect(SANDBOX_PROFILES['kc-v7']!.onlyFor).toBeUndefined()
    expect(SANDBOX_PROFILES['kc-v7-juro']!.onlyFor).toBe('juro')
    expect(SANDBOX_PROFILES['kc-v6']!.sha256).toBe('7c0758b051c76cdc223fa2d7c8c95b2157fec0e6bed6475e6aade1dd3817b273')
    expect(SANDBOX_PROFILES['kc-v6-juro']!.sha256).toBe('4faf418a1a86f53bf0971e5ba5a2eba8bc6236050c6c75476c39d4d8a8c2397a')
  })

  it('the block holds two deny rules and no allow: the service lookup and the programs', () => {
    const rules = strip(KC_V7_BLOCK)
    expect(rules).not.toMatch(/\(allow/)
    expect(rules.match(/^\(deny/gm)).toEqual(['(deny', '(deny'])
    expect(rules).toContain(`(deny mach-lookup\n  (global-name "${SERVICE}"))`)
    expect(rules).toContain('(deny process-exec*\n')
    expect(rules).toContain('(literal "/usr/bin/xcode-select")')
    expect(rules).toContain('(literal "/usr/sbin/softwareupdate")')
    expect(rules).toContain('(subpath "/System/Library/CoreServices/Install Command Line Developer Tools.app")')
    expect(rules).toContain(String.raw`(regex #"/(lldb|lldb-[^/]+|gdb|debugserver|dtruss|dtrace|DevToolsSecurity)$")`)
  })

  it('the debugger regex matches the tools by file name and not their look-alikes', () => {
    const rx = /\/(lldb|lldb-[^/]+|gdb|debugserver|dtruss|dtrace|DevToolsSecurity)$/
    for (const p of ['/usr/bin/lldb', '/Library/Developer/CommandLineTools/usr/bin/lldb', '/opt/homebrew/bin/gdb', '/usr/bin/dtruss',
      '/usr/sbin/dtrace', '/usr/sbin/DevToolsSecurity', '/usr/bin/lldb-dap',
      '/Library/Developer/CommandLineTools/Library/PrivateFrameworks/LLDB.framework/Versions/A/Resources/debugserver']) {
      expect(rx.test(p), p).toBe(true)
    }
    for (const p of ['/usr/bin/git', '/usr/bin/make', '/opt/homebrew/bin/node', '/usr/bin/lldbx', '/usr/bin/dtrace.d', '/x/gdbserver']) {
      expect(rx.test(p), p).toBe(false)
    }
  })

  it('renders for every agent; kc-v7-juro for juro only; no placeholder is left', () => {
    const t = renderSandboxProfile('kc-v7', { ...FIXED, self: 'kernel' })
    expect(t).not.toMatch(/@[A-Z]+@/)
    expect(t).toContain(SERVICE)
    expect(renderSandboxProfile('kc-v7-juro', { ...FIXED, self: 'juro' })).toContain('localhost:47811')
    expect(() => renderSandboxProfile('kc-v7-juro', { ...FIXED, self: 'kernel' })).toThrow('profile is not for this agent')
  })
})

// sandbox_check is variadic; on Apple arm64 a variadic argument goes on the stack, so five dummy register arguments
// (x3..x7) push the filter argument there. 1 = denied, 0 = allowed; filter 1 = path, 2 = mach global name.
const CHECK_PY = String.raw`
import ctypes, os, platform, sys
f = ctypes.CDLL('/usr/lib/system/libsystem_sandbox.dylib').sandbox_check
f.restype = ctypes.c_int
arm = platform.machine() == 'arm64'
f.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int] + ([ctypes.c_void_p] * 5 if arm else []) + [ctypes.c_char_p]
for a in sys.argv[1:]:
    op, ft, arg = a.split('|')
    print(f(os.getpid(), op.encode(), int(ft), *([None] * 5 if arm else []), arg.encode()))
`

describe.skipIf(process.platform !== 'darwin')('kc-v7 live (sandbox-exec)', () => {
  it('refuses the installer service and the programs without running them; git, make and node stay allowed', () => {
    const tmp = realpathSync(mkdtempSync('/tmp/sbxt7-'))
    try {
      mkdirSync(join(tmp, 'agents', 'kernel', '.claude-config'), { recursive: true })
      writeFileSync(join(tmp, 'o.json'), JSON.stringify({ version: 1, agents: { kernel: 'kc-v7' } }))
      const d = decideAgentSandbox('kernel', { optinPath: join(tmp, 'o.json'), statePath: join(tmp, 's.json') },
        { root: tmp, home: tmp, isMain: false, isRemote: false })
      expect(d).toMatchObject({ kind: 'on', profile: 'kc-v7' })
      const q = shSingleQuote
      const run = (cmd: string) => spawnSync('/bin/sh', ['-c', `${sandboxLaunchPrefix(d, q)}/bin/sh -c ${q(cmd)}`], { encoding: 'utf8' })
      const denied = [`mach-lookup|2|${SERVICE}`, 'process-exec*|1|/usr/bin/xcode-select', 'process-exec*|1|/usr/sbin/softwareupdate',
        `process-exec*|1|${APP_BIN}`, 'process-exec*|1|/usr/bin/lldb', 'process-exec*|1|/usr/sbin/dtrace']
      const allowed = ['process-exec*|1|/usr/bin/git', 'process-exec*|1|/usr/bin/make', 'process-exec*|1|/usr/bin/python3']
      const r = run(`/usr/bin/python3 -I -c ${q(CHECK_PY)} ${[...denied, ...allowed].map(q).join(' ')}`)
      expect(r.status, r.stderr).toBe(0)
      expect(r.stdout.trim().split('\n')).toEqual([...denied.map(() => '1'), ...allowed.map(() => '0')])
      // the one real start: xcode-select -p is refused by the kernel (EPERM), git runs
      const x = run('/usr/bin/xcode-select -p; echo rc=$?')
      expect(x.stdout + x.stderr).toMatch(/Operation not permitted|rc=126/)
      expect(run('/usr/bin/git --version').stdout).toMatch(/^git version/)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
