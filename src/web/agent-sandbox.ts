import { createHash, randomBytes } from 'node:crypto'
import { realpathSync, writeFileSync, renameSync, mkdirSync, openSync, fstatSync, fchmodSync, closeSync, constants as fsc } from 'node:fs'
import { join } from 'node:path'
import { STORE_DIR } from '../config.js'
import { readRegularFileSync } from './safe-read.js'
import { KC_V4_TEMPLATE } from './sandbox/kc-v4-template.js'
import { KC_LAUNCHAGENTS_BLOCK } from './sandbox/kc-launchagents-block.js'
import { KC_BUBEK_ENGINE_BLOCK, KC_BUBEK_MEDIATOR_REOPEN } from './sandbox/kc-bubek-engine-block.js'
import { KC_V5_TEMPLATE } from './sandbox/kc-v5-template.js'
import { KC_V5_JURO_TEMPLATE } from './sandbox/kc-v5-juro-template.js'
import { KC_V6_TEMPLATE } from './sandbox/kc-v6-template.js'
import { KC_V6_JURO_TEMPLATE } from './sandbox/kc-v6-juro-template.js'
import { KC_V7_TEMPLATE } from './sandbox/kc-v7-template.js'
import { KC_V7_JURO_TEMPLATE } from './sandbox/kc-v7-juro-template.js'
import { KC_V7_MEDIATOR_TEMPLATE } from './sandbox/kc-v7-mediator-template.js'
import { KC_V7_MEDIATOR_R2_TEMPLATE } from './sandbox/kc-v7-mediator-r2-template.js'
import { KC_V7_MEDIATOR_R3_TEMPLATE } from './sandbox/kc-v7-mediator-r3-template.js'
import { KC_V9_TEMPLATE } from './sandbox/kc-v9-template.js'
import { KC_V9_JURO_TEMPLATE } from './sandbox/kc-v9-juro-template.js'

// Card 6aa0a853 (keychain read refused at the OS level), canary step (security review 54105, 54110): an agent can be
// started under a macOS sandbox profile (sandbox-exec), opted in one by one.
//
// - The opt-in lives in the dashboard's store (store/agent-sandbox.json: {"version":1,"agents":{"<agent>":"kc-v4"}}),
//   never in the agent's own agent-config.json, which the agent writes itself (review 54105 B2). Klodel or the owner
//   writes it; the narrow agent key has no endpoint for it (deny by default, #456).
// - There is no rendered profile file: the template is a constant in the code (kc-v4-template.ts), its sha256 is pinned
//   here, and the rendered text goes to `sandbox-exec -p` as one argument, so no file can be swapped (review 54110
//   V5-1). The inputs (install root, home, agent id) are canonical real paths with a strict character allowlist,
//   because they are written into the profile's SBPL strings and regexes (rule injection).
// - Fail closed (review 54110 M1): an opted-in agent whose profile cannot be rendered does not start; an agent that ran
//   sandboxed at its last start does not start when the opt-in file is gone or unreadable. An agent that ran sandboxed
//   last time and is no longer opted in starts without it, and that is reported (logger.error + a kanban card).
// - The last start's mode per agent is kept in store/agent-sandbox-state.json (written by the dashboard).
// - Under any profile neither file can be written (the LaunchAgents block, card d68500ad); an agent without a profile
//   can still write them, as it can write anything of the user's.

// onlyFor: the one agent the profile may be rendered for (a profile that opens something for one agent only).
// Frozen in depth (card e87fea66, security review of the r2 head): the table AND every entry. With the table frozen
// only, code running in the dashboard process could delete or rewrite an entry's onlyFor (or its template and hash
// together), and a one-agent profile then rendered for any agent. An entry holds strings only, so freezing the entry
// freezes all of it; a non-string field added later would need its own freeze (the test checks every field's kind).
type SandboxProfile = Readonly<{ template: string; sha256: string; onlyFor?: string }>
function freezeProfiles(t: Record<string, { template: string; sha256: string; onlyFor?: string }>): Readonly<Record<string, SandboxProfile>> {
  for (const e of Object.values(t)) Object.freeze(e)
  return Object.freeze(t)
}
export const SANDBOX_PROFILES: Readonly<Record<string, SandboxProfile>> = freezeProfiles({
  'kc-v4': { template: KC_V4_TEMPLATE, sha256: '057b2693f5eafc1ae3aa539d8850264ffea9a9d41f23f2ede72128b89c246817' },
  // kc-v4 + blocks (10), (11): the dashboard database refused, its ancestors not renamable (reviews 58674, 58705; decision 58680).
  'kc-v5': { template: KC_V5_TEMPLATE, sha256: '132610ca60ca90381a97397ec67a194d3100c5a8a0a45ba240a2422683cc30a4' },
  // kc-v5 + block (13): Juro's three connector ports (card d2c4f99c P5, Viktor 60474 F3), rendered for juro only.
  'kc-v5-juro': { template: KC_V5_JURO_TEMPLATE, sha256: '1ac0b041d5f1ff8b8d3949375f36239a32fe411726431825d392742a964ee478', onlyFor: 'juro' },
  // kc-v5 + blocks (14)-(16): the shared temporary folder not listable and its browser entries refused, other agents' own
  // TMPDIR and other Claude Code project folders refused (card 869b949c). kc-v6-juro: the same block on kc-v5-juro.
  'kc-v6': { template: KC_V6_TEMPLATE, sha256: '7c0758b051c76cdc223fa2d7c8c95b2157fec0e6bed6475e6aade1dd3817b273' },
  'kc-v6-juro': { template: KC_V6_JURO_TEMPLATE, sha256: '4faf418a1a86f53bf0971e5ba5a2eba8bc6236050c6c75476c39d4d8a8c2397a', onlyFor: 'juro' },
  // kc-v6 + blocks (17)-(18): the installer's on-demand service refused the lookup; xcode-select, softwareupdate, the
  // installer app and the debuggers not started (cards efeedb88, 0031d482). kc-v7-juro: the same block on kc-v6-juro.
  'kc-v7': { template: KC_V7_TEMPLATE, sha256: 'c3227ea51232466bea91d5a7d464df3b018a83c0aae791197cdf854b2b3fb4ab' },
  'kc-v7-juro': { template: KC_V7_JURO_TEMPLATE, sha256: '055725b5e5c3ea6ffae6e5fc268feb0273e7ca410b8b349deb26cdbcbef9334f', onlyFor: 'juro' },
  // kc-v7 + block (M): the BubekAI mediator, a LaunchAgent that is no agent (card e87fea66). Network only to 3420, 8470
  // and 47812 on localhost, only the bundled node runs, no write outside its own run and logs folders.
  'kc-v7-mediator': { template: KC_V7_MEDIATOR_TEMPLATE, sha256: '9d92ee56146c2a144909b1b055271e77b5baa9dd61cca87dc5e0a39260c0e65f', onlyFor: 'bubek-mediator' },
  // kc-v7-mediator + block (M7): the metadata of the mediator's own .claude-config folder, so the vault headers helper's
  // realpath of its key resolves (card e87fea66, runbook 6(a) of 2026-12-21: under kc-v7-mediator the helper fails closed).
  'kc-v7-mediator-r2': { template: KC_V7_MEDIATOR_R2_TEMPLATE, sha256: '2e6a3c81ec0bcebc373c251356e9489d529c31667da5c663e27cff97cb722e17', onlyFor: 'bubek-mediator' },
  // kc-v7-mediator-r2 + block (M8): the mail archive folder refused for reading, except its database, the database's
  // rollback journal and the folder's own metadata (card e87fea66, the mail archive slice: header-level queries only).
  'kc-v7-mediator-r3': { template: KC_V7_MEDIATOR_R3_TEMPLATE, sha256: '59fb7a8ab4cdcd90f66dd25240bac52a7e192b1ad911a684d3d0a1cc22b9815f', onlyFor: 'bubek-mediator' },
  // kc-v7 + blocks (20)-(22) with (21a): the write allowlist (card cd62fff1): no write below the install root or the home folder
  // except the own folder (minus the files unsandboxed processes read), new git objects, the own branch prefix and the own
  // worktrees. kc-v9-juro: the same block on kc-v7-juro. Deny only; the LaunchAgents block stays last.
  'kc-v9': { template: KC_V9_TEMPLATE, sha256: 'a07e22e5716d814fc4143b39618f03b2e61987337c79b10011c3fb3b4d54f70b' },
  'kc-v9-juro': { template: KC_V9_JURO_TEMPLATE, sha256: 'da3bddffc0e14a51d819592732d2f4d9cf27f5738afc569756819714ed86106b', onlyFor: 'juro' },
})

// Card d68500ad (security review 72070, HIGH; Klodel 72075): appended last to EVERY rendered profile, whatever its
// name (the opt-in file can name an older profile): the user's LaunchAgents folder is not written, and it and Library
// cannot be renamed or replaced. The templates above and their hashes are unchanged; the block is pinned here.
export const KC_LAUNCHAGENTS_SHA256 = '8de3b2754758546c8ece4201901f59a4d1e53fdf3867f2794e9fbee602c07eca'

// Card 1315492b (a condition before the mediator's live key): appended to EVERY rendered profile after its template and
// before the LaunchAgents block: the BubekAI engine data folder is neither read nor written, the engine run trees are
// not written, and their parent folders are not renamed. For the mediator's profiles only (MEDIATOR_PROFILES), its token
// folder is read again right after. Pinned over the block and the reopen together.
export const KC_BUBEK_ENGINE_SHA256 = 'bb49902fbbdaf236a1c376b58fdbe275564f6c669b9d297f20ecef983f49d737'

// The text every render appends to the template, in order (the LaunchAgents block last).
// The mediator's profiles: the token folder reopen follows the engine block for these names only. The list is kept for
// documentation and tests; the decision below compares the names with ===, so no built-in method looked up at call time
// (Array.prototype.includes, which code in the process could rewrite) can open the reopen for another profile.
export const MEDIATOR_PROFILES: readonly string[] = Object.freeze(['kc-v7-mediator', 'kc-v7-mediator-r2', 'kc-v7-mediator-r3'])
export function kcProfileTail(profile: string): string {
  return KC_BUBEK_ENGINE_BLOCK + ((profile === 'kc-v7-mediator' || profile === 'kc-v7-mediator-r2' || profile === 'kc-v7-mediator-r3') ? KC_BUBEK_MEDIATOR_REOPEN : '') + KC_LAUNCHAGENTS_BLOCK
}

// Card 869b949c: every sandboxed agent gets its own TMPDIR, this folder below its agent folder (0700, owned by the
// dashboard's user), whatever its profile; kc-v6 and later refuse the shared one. The launcher sets it right before
// sandbox-exec, so the claude process and everything it runs inherits it.
export const SANDBOX_TMP_DIRNAME = '.sbx-tmp'

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

// Card cd62fff1 (prerequisite of the write allowlist): under these profiles the agent's isolated Claude Code config
// folder keeps its OWN copy of every entry Claude Code writes, instead of the symlink into the user-level ~/.claude
// that the unsandboxed main agent shares (kc-v9 refuses writes there). The rest of the symlinks stay, read only by
// the profile. Measured 2026-12-20 on kernel's config folder: the targets with fresh writes or Claude Code's write
// pattern. The npm cache moves to the own temporary folder (npx runs code from it), and git's automatic gc is off (it
// would rewrite packed-refs and remove objects, both refused).
export const OWN_CLAUDE_STATE_PROFILES: ReadonlySet<string> = new Set(['kc-v9', 'kc-v9-juro'])
export const OWN_CLAUDE_STATE_FOLDERS: ReadonlySet<string> = new Set([
  'shell-snapshots', 'session-env', 'sessions', 'file-history', 'logs', 'cache', 'backups', 'tmp', 'telemetry', 'state',
  'spares', 'bridge-spawn',
])
export const OWN_CLAUDE_STATE_FILES: ReadonlySet<string> = new Set([
  '.last-cleanup', '.oauth_refresh.lock.owner', '.tmp-check', 'mcp-needs-auth-cache.json',
])
export const OWN_CLAUDE_STATE_ENTRIES: ReadonlySet<string> = new Set([...OWN_CLAUDE_STATE_FOLDERS, ...OWN_CLAUDE_STATE_FILES])
export function needsOwnClaudeState(d: SandboxDecision): boolean {
  return d.kind === 'on' && OWN_CLAUDE_STATE_PROFILES.has(d.profile)
}
export const SANDBOX_OPTIN_MAX_BYTES = 64 * 1024

export interface SandboxPaths {
  optinPath: string
  statePath: string
}
// Getters, read lazily: tests that mock ../config.js without STORE_DIR still import this module.
export const DEFAULT_SANDBOX_PATHS: SandboxPaths = {
  get optinPath() { return join(STORE_DIR, 'agent-sandbox.json') },
  get statePath() { return join(STORE_DIR, 'agent-sandbox-state.json') },
}

export type SandboxDecision =
  | { kind: 'off'; downgradedFrom: string | null; warning: string | null }
  | { kind: 'on'; profile: string; text: string; tmpDir: string }
  | { kind: 'refused'; reason: string }

const AGENT_ID_RX = /^[a-z0-9][a-z0-9_-]{0,63}$/
// No regex metacharacter (the template inlines the root and the home into regexes), no quote, backslash, parenthesis,
// white space or newline (SBPL strings), no '.' (a regex metacharacter, and it keeps '..' out).
const PATH_RX = /^\/[A-Za-z0-9_/-]+$/

export class SandboxRenderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SandboxRenderError'
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

// The profile of one agent. `root` and `home` must already be canonical (see canonicalPath); the error messages never
// carry the template or the rendered text.
// The Claude Code project folder name of a path: every character but a letter or a digit written as '-' (measured on
// this host: /Users/klodel/marveen/agents/kernel -> -Users-klodel-marveen-agents-kernel under /private/tmp/claude-501/).
export function claudeProjectName(path: string): string {
  return path.replace(/[^A-Za-z0-9]/g, '-')
}

export function renderSandboxProfile(profile: string, v: { root: string; home: string; self: string }): string {
  const p = Object.hasOwn(SANDBOX_PROFILES, profile) ? SANDBOX_PROFILES[profile] : undefined
  if (p === undefined) throw new SandboxRenderError('unknown profile')
  if (sha256(p.template) !== p.sha256) throw new SandboxRenderError('template hash mismatch')
  if (sha256(KC_LAUNCHAGENTS_BLOCK) !== KC_LAUNCHAGENTS_SHA256) throw new SandboxRenderError('launchagents block hash mismatch')
  if (sha256(KC_BUBEK_ENGINE_BLOCK + KC_BUBEK_MEDIATOR_REOPEN) !== KC_BUBEK_ENGINE_SHA256) throw new SandboxRenderError('bubek engine block hash mismatch')
  for (const [k, x] of [['root', v.root], ['home', v.home]] as const) {
    if (typeof x !== 'string' || !PATH_RX.test(x) || x.endsWith('/') || x.includes('//')) throw new SandboxRenderError(`unsafe ${k} path`)
  }
  if (typeof v.self !== 'string' || !AGENT_ID_RX.test(v.self)) throw new SandboxRenderError('not an agent id')
  // A one-agent profile for anyone else is refused (the opt-in file is writable by an agent without a profile).
  if (p.onlyFor !== undefined && v.self !== p.onlyFor) throw new SandboxRenderError('profile is not for this agent')
  const ownProj = claudeProjectName(`${v.root}/agents/${v.self}`)
  const out = (p.template + kcProfileTail(profile)).split('@OWNPROJ@').join(ownProj).split('@ROOT@').join(v.root).split('@SELF@').join(v.self).split('@HOME@').join(v.home)
  if (out.replace(/;;[^\n]*/g, '').includes('@')) throw new SandboxRenderError('placeholder left')
  return out
}

// The real path, and only when it is already the canonical form (a /var vs /private/var difference would silently
// leave the profile's rules unmatched: fail open). Throws SandboxRenderError otherwise.
export function canonicalPath(path: string): string {
  let real: string
  try {
    real = realpathSync(path)
  } catch {
    throw new SandboxRenderError('path cannot be resolved')
  }
  if (real !== path) throw new SandboxRenderError('path is not canonical')
  return real
}

// The agent's own TMPDIR (card 869b949c): created when missing, then opened without following a link and checked on the
// open descriptor (a folder, owned by this user, its real path the expected one), and set to 0700 on that descriptor.
// Anything else throws SandboxRenderError: the start is refused (fail closed), never launched with the shared TMPDIR.
// The agent folder itself is canonical (root canonical, the agent id a plain name) and cannot be renamed from inside a
// sandbox (kc-v4 block (7)).
export function prepareSandboxTmpDir(root: string, self: string): string {
  if (!AGENT_ID_RX.test(self)) throw new SandboxRenderError('not an agent id')
  const dir = `${root}/agents/${self}/${SANDBOX_TMP_DIRNAME}`
  try {
    mkdirSync(dir, { mode: 0o700 })
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw new SandboxRenderError('tmpdir cannot be created')
  }
  let fd: number
  try {
    fd = openSync(dir, fsc.O_RDONLY | fsc.O_DIRECTORY | fsc.O_NOFOLLOW)
  } catch {
    throw new SandboxRenderError('tmpdir is not a plain folder')
  }
  try {
    const st = fstatSync(fd)
    const uid = typeof process.getuid === 'function' ? process.getuid() : -1
    if (!st.isDirectory() || st.uid !== uid) throw new SandboxRenderError('tmpdir is not a folder of this user')
    if (realpathSync(dir) !== dir) throw new SandboxRenderError('tmpdir path is not canonical')
    if ((st.mode & 0o7777) !== 0o700) fchmodSync(fd, 0o700)
    if ((fstatSync(fd).mode & 0o7777) !== 0o700) throw new SandboxRenderError('tmpdir mode cannot be set')
  } catch (err) {
    throw err instanceof SandboxRenderError ? err : new SandboxRenderError('tmpdir check failed')
  } finally {
    closeSync(fd)
  }
  return dir
}

type OptIn = { kind: 'missing' } | { kind: 'bad'; reason: string } | { kind: 'ok'; agents: Readonly<Record<string, string>> }

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function readSandboxOptIn(path: string): OptIn {
  let raw: string
  try {
    raw = readRegularFileSync(path, SANDBOX_OPTIN_MAX_BYTES)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return { kind: 'missing' }
    return { kind: 'bad', reason: 'unreadable' }
  }
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return { kind: 'bad', reason: 'not JSON' }
  }
  if (!isPlainObject(v) || v.version !== 1 || !isPlainObject(v.agents)) return { kind: 'bad', reason: 'bad shape' }
  if (Object.keys(v).some((k) => k !== 'version' && k !== 'agents')) return { kind: 'bad', reason: 'unknown key' }
  const agents: Record<string, string> = Object.create(null) // no prototype (review 54118 B3)
  for (const [name, prof] of Object.entries(v.agents)) {
    if (!AGENT_ID_RX.test(name) || typeof prof !== 'string') return { kind: 'bad', reason: 'bad entry' }
    agents[name] = prof
  }
  return { kind: 'ok', agents: Object.freeze(agents) }
}

// The last start's profile per agent (null = not sandboxed). A missing or unreadable state is {}: nothing is known.
// An entry that is present but cannot be read as {profile: string|null} counts as sandboxed (review 54118 B2 (b)):
// fail closed, the next start without an opt-in is refused instead of silently off.
export const UNREADABLE_STATE_PROFILE = '(unreadable state entry)'

// A dictionary without a prototype (review 54118 B3): an agent id such as "constructor" finds nothing inherited.
export function readSandboxState(path: string): Readonly<Record<string, string | null>> {
  const out: Record<string, string | null> = Object.create(null)
  try {
    const v: unknown = JSON.parse(readRegularFileSync(path, SANDBOX_OPTIN_MAX_BYTES))
    if (!isPlainObject(v) || !isPlainObject(v.agents)) return out
    for (const [name, e] of Object.entries(v.agents)) {
      out[name] = isPlainObject(e) && (typeof e.profile === 'string' || e.profile === null) ? (e.profile as string | null) : UNREADABLE_STATE_PROFILE
    }
    return out
  } catch {
    return out
  }
}

export function decideAgentSandbox(
  name: string,
  paths: SandboxPaths,
  env: { root: string; home: string; isMain: boolean; isRemote: boolean },
): SandboxDecision {
  // Review 54118 B1: the start route passes the name as the caller wrote it, and a case-insensitive volume finds the
  // agent's folder for "Kernel" as well; the opt-in keys are exact. A name that is not the canonical agent id (lower
  // case, the roster shape) is refused for every agent, opted in or not.
  if (!AGENT_ID_RX.test(name)) return { kind: 'refused', reason: 'not a canonical agent id' }
  const optin = readSandboxOptIn(paths.optinPath)
  const state = readSandboxState(paths.statePath)
  const last = Object.hasOwn(state, name) ? state[name] : null
  if (optin.kind !== 'ok') {
    if (last !== null) return { kind: 'refused', reason: `opt-in file ${optin.kind === 'missing' ? 'missing' : optin.reason} after a sandboxed start` }
    return { kind: 'off', downgradedFrom: null, warning: optin.kind === 'bad' ? `opt-in file ${optin.reason}` : null }
  }
  const wanted = Object.hasOwn(optin.agents, name) ? optin.agents[name] : undefined
  if (wanted === undefined) return { kind: 'off', downgradedFrom: last, warning: null }
  if (env.isMain || env.isRemote) return { kind: 'refused', reason: 'only a local sub-agent can be sandboxed' }
  try {
    const root = canonicalPath(env.root)
    const text = renderSandboxProfile(wanted, { root, home: canonicalPath(env.home), self: name })
    const tmpDir = prepareSandboxTmpDir(root, name)
    return { kind: 'on', profile: wanted, text, tmpDir }
  } catch (err) {
    return { kind: 'refused', reason: err instanceof SandboxRenderError ? err.message : 'render failed' }
  }
}

// The launch prefix: empty, or the agent's own TMPDIR (card 869b949c) and sandbox-exec with the profile, each one
// single-quoted argument. The assignment stands right before sandbox-exec, so it holds for that command and everything
// it starts, and nothing else in the launch line.
export function sandboxLaunchPrefix(d: SandboxDecision, quote: (s: string) => string): string {
  if (d.kind !== 'on') return ''
  const own = needsOwnClaudeState(d)
    ? `npm_config_cache=${quote(`${d.tmpDir}/npm-cache`)} GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=gc.auto GIT_CONFIG_VALUE_0=0 `
    : ''
  return `TMPDIR=${quote(`${d.tmpDir}/`)} ${own}${SANDBOX_EXEC} -p ${quote(d.text)} `
}

// Records the mode of this start (atomic: temp file + rename). A failure is reported to the caller, never thrown.
export function recordSandboxStart(name: string, profile: string | null, paths: SandboxPaths, now: number = Date.now()): boolean {
  try {
    let agents: Record<string, unknown> = {}
    try {
      const v: unknown = JSON.parse(readRegularFileSync(paths.statePath, SANDBOX_OPTIN_MAX_BYTES))
      if (isPlainObject(v) && isPlainObject(v.agents)) agents = { ...v.agents }
    } catch {
      // missing or unreadable: start over
    }
    agents[name] = { profile, at: Math.floor(now / 1000) }
    // A random name opened exclusively (O_CREAT|O_EXCL, a link is not followed): a file or link planted under a
    // guessable name (the old .tmp-<pid>) can neither steer this write to another file nor be renamed into place.
    const tmp = `${paths.statePath}.tmp-${process.pid}-${randomBytes(8).toString('hex')}`
    writeFileSync(tmp, JSON.stringify({ version: 1, agents }, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    renameSync(tmp, paths.statePath)
    return true
  } catch {
    return false
  }
}
