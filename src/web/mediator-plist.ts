// Card e87fea66: the BubekAI mediator's LaunchAgent plist (label local.bubek.mediator). One writer, one checker:
// renderMediatorPlist makes the only accepted form, and checkMediatorPlist accepts a text only when re-rendering it
// from its three variable parts (the bundled node, the engine run tree, the config) gives the same bytes. So the
// checker never has to parse a plist: anything else (another profile text, a missing sandbox-exec, an extra key or
// environment variable, another working folder) is a mismatch.
// The program runs as `/usr/bin/sandbox-exec -p <MEDIATOR_PROFILE rendered for this host> <node> ... mediator.ts`, so
// the profile holds from the first instruction of the mediator (security review of the plan: the profile is required).
// Environment: PATH and HOME only. The plist's hash is pinned in the self-pace gate when a run tree that holds the
// mediator is released (the run tree is part of the text), as for the engine plist.
import { renderSandboxProfile } from './agent-sandbox.js'

export const MEDIATOR_LABEL = 'local.bubek.mediator'
export const MEDIATOR_HOLDER = 'bubek-mediator'
// kc-v7-mediator-r2 (card e87fea66, runbook 6(a) of 2026-12-21): under kc-v7-mediator the vault headers helper could not
// resolve its own key path and the mediator got no Stripe header (fail closed); r2 adds only that folder's metadata.
// kc-v7-mediator-r3 (card e87fea66, the mail archive slice of 2026-12-21): r2 plus block (M8), the mail archive folder
// refused for reading except its database, its rollback journal and the folder's own metadata.
export const MEDIATOR_PROFILE = 'kc-v7-mediator-r3'
export const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

// Released plists (security review L1): the sha256 of the exact plist bytes of a released run tree. The release gate
// (service-key-provision.ts) gives the key only to a plist in the accepted form AND in this set, so a valid-looking plist
// for an unreleased engine-run-<hex> folder gets no key. The pin PR of a run tree that holds the mediator adds its hash
// here AND to the self-pace gate's LAUNCHD_APPROVED_PLIST_SHA256 (same bytes, same hash); a test holds the two equal.
// 4962fb89: the plist of the run tree engine-run-4b4b1fc0 (prod root /Users/klodel/marveen, bundled node 22.23.5),
// pinned in the self-pace gate by PR 541; PR 541 left this set empty, so after the dashboard restart of 2026-12-21
// 02:45 the service keys line said "bubek-mediator failed, reason plist-not-released" (Klodel, card e87fea66).
// A frozen array, not a Set (card 7d180eed, security review INFO of the 4962fb89 pin): ReadonlySet is a type only, the
// Set itself took add() at run time, so code running in the dashboard process could release another plist; a frozen
// array takes no push, no index write and no length change (TypeError in strict mode).
// 0ba1ac1b (card e87fea66, runbook 6(a) of 2026-12-21): the same run tree's plist with MEDIATOR_PROFILE kc-v7-mediator-r2;
// it differs from 4962fb89 only in the inline profile text. 4962fb89 is no longer released: under the new
// MEDIATOR_PROFILE it is not the accepted form any more (checkMediatorPlist re-renders with r2), and its profile is
// the one the helper fails under. The way back is reverting this change, not bootstrapping the old plist.
// dd2f3ce9 (card e87fea66, the mail archive slice of 2026-12-21): the same run tree's plist with MEDIATOR_PROFILE
// kc-v7-mediator-r3; it differs from 0ba1ac1b only in the inline profile text (block (M8)). 0ba1ac1b is no longer
// released, for the same reason as 4962fb89 before it: checkMediatorPlist re-renders with r3.
// 6c25b732 (cards e87fea66 + 1e5c17fe, the second install window of 2026-12-21): the plist of the run tree
// engine-run-decddb4b (bubek main decddb4b, the mediator code of PR 321), the same r3 render; it differs from dd2f3ce9
// only in the mediator.ts path. dd2f3ce9 STAYS released as the rollback (still the accepted form under r3): the way back
// is putting the old plist back and bootstrapping it, and it must then get its key.
// 07a2376e (card 1e5c17fe, the a735975e install window of 2026-12-22): the plist of the run tree engine-run-a735975e
// (bubek main a735975e, PR 324), the same r3 render; it differs from 6c25b732 only in the mediator.ts path. 6c25b732
// STAYS released as the rollback (putting it back gets its key); dd2f3ce9 (engine-run-4b4b1fc0) is no longer released.
// f7cc8a6e (card 1e5c17fe, the 56a1005e install window of 2026-12-22): the plist of the run tree engine-run-56a1005e
// (bubek main 56a1005e, PR 325), the same r3 render; it differs from 07a2376e only in the mediator.ts path. 07a2376e
// STAYS released as the rollback (putting it back gets its key); 6c25b732 (engine-run-decddb4b) is no longer released.
export const MEDIATOR_RELEASED_PLIST_SHA256: readonly string[] = Object.freeze([
  'f7cc8a6e4b091631ac68d73f9df394273e8ea877768abde59b556a01aad4f6c8',
  '07a2376e4233ebfa658695c47ebc0f93f6b75d167e98f80234ec4ca97b820663',
])

export type MediatorPlistInput = { root: string; home: string; node: string; codeTree: string; config: string }

const SAFE_PATH = /^\/[A-Za-z0-9_./ -]+$/

function xml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// The three variable parts, each by a strict shape for this host's layout (no '..', no other folder).
export function mediatorInputProblem(v: MediatorPlistInput): string | null {
  const support = `${v.home}/Library/Application Support/bubek`
  for (const [k, x] of [['root', v.root], ['home', v.home], ['node', v.node], ['codeTree', v.codeTree], ['config', v.config]] as const) {
    if (typeof x !== 'string' || !SAFE_PATH.test(x) || x.split('/').includes('..') || x.includes('//')) return `unsafe ${k}`
  }
  const nodeRx = /^node-[0-9]+\.[0-9]+\.[0-9]+-darwin-(arm64|x64)$/
  const parts = v.node.startsWith(`${support}/runtime/`) ? v.node.slice(`${support}/runtime/`.length).split('/') : []
  if (parts.length !== 3 || !nodeRx.test(parts[0]!) || parts[1] !== 'bin' || parts[2] !== 'node') return 'node is not the bundled runtime'
  if (!/^engine-run-[0-9a-f]{8,40}$/.test(v.codeTree.slice(`${v.home}/bubekai-poc/`.length)) || !v.codeTree.startsWith(`${v.home}/bubekai-poc/`)) return 'code tree is not an engine run tree'
  if (v.config !== `${support}/mediator-config.json`) return 'config is not the mediator config'
  return null
}

export function renderMediatorPlist(v: MediatorPlistInput): string {
  const problem = mediatorInputProblem(v)
  if (problem !== null) throw new Error(`mediator plist: ${problem}`)
  const profile = renderSandboxProfile(MEDIATOR_PROFILE, { root: v.root, home: v.home, self: MEDIATOR_HOLDER })
  const dir = `${v.root}/agents/${MEDIATOR_HOLDER}`
  const s = (x: string) => `<string>${xml(x)}</string>`
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  ${s(MEDIATOR_LABEL)}`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    `    ${s(SANDBOX_EXEC)}`,
    `    ${s('-p')}`,
    `    ${s(profile)}`,
    `    ${s(v.node)}`,
    `    ${s('--disable-warning=ExperimentalWarning')}`,
    `    ${s('--disallow-code-generation-from-strings')}`,
    `    ${s(`${v.codeTree}/ops/mediator/mediator.ts`)}`,
    `    ${s('--config')}`,
    `    ${s(v.config)}`,
    '  </array>',
    '  <key>WorkingDirectory</key>',
    `  ${s(dir)}`,
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    '    <key>HOME</key>',
    `    ${s(v.home)}`,
    '    <key>PATH</key>',
    `    ${s('/usr/bin:/bin')}`,
    '  </dict>',
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <true/>',
    '  <key>Umask</key>',
    '  <integer>63</integer>',
    '  <key>StandardOutPath</key>',
    `  ${s(`${dir}/logs/mediator.log`)}`,
    '  <key>StandardErrorPath</key>',
    `  ${s(`${dir}/logs/mediator.log`)}`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n')
}

// Accepts the text only if it is exactly the render of its own variable parts for this root and home.
export function checkMediatorPlist(text: string, env: { root: string; home: string }): { ok: true; input: MediatorPlistInput } | { ok: false; reason: string } {
  if (typeof text !== 'string' || text.length > 256 * 1024) return { ok: false, reason: 'not a plist text' }
  const strings = [...text.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]!)
  // Label, sandbox-exec, -p, profile, node, two flags, entry, --config, config, ...
  if (strings.length < 10) return { ok: false, reason: 'shape' }
  const entry = strings[7]!
  const suffix = '/ops/mediator/mediator.ts'
  if (!entry.endsWith(suffix)) return { ok: false, reason: 'entry' }
  const input: MediatorPlistInput = { root: env.root, home: env.home, node: strings[4]!, codeTree: entry.slice(0, -suffix.length), config: strings[9]! }
  if (mediatorInputProblem(input) !== null) return { ok: false, reason: 'input' }
  let expected: string
  try {
    expected = renderMediatorPlist(input)
  } catch {
    return { ok: false, reason: 'render' }
  }
  return expected === text ? { ok: true, input } : { ok: false, reason: 'mismatch' }
}
