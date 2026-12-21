// Card e87fea66: at dashboard start, the service key holders' keys (service-keys.ts). Never throws, never blocks the
// start. Order: first every live service key of a name that is no longer on the list is revoked (condition 4: nobody
// stops a service, so without this its key would live on), then each listed name gets a fresh key through the same
// provisionAgentKey path as an agent start (link-checked config folder, O_CREAT|O_EXCL|O_NOFOLLOW, 0600, the earlier
// key revoked in the same transaction). Its own folder under agents/ is made 0700 when missing; a link or a
// non-directory there: no key, and any live key of the name is revoked (fail closed).
// Release gate (security review of the mediator plan, (c)): a holder gets its key only while its LaunchAgent plist
// is in the one accepted form (src/web/mediator-plist.ts: sandbox-exec with its profile first, PATH and HOME only), a
// regular file of this user, opened without following a link, neither it nor the LaunchAgents folder group or world
// writable, and its sha256 is a released one (mediator-plist.ts MEDIATOR_RELEASED_PLIST_SHA256, security review L1:
// the code tree is pinned, not only its shape). Otherwise no key, and its live key is revoked. A holder without a plist
// checker gets no key (fail closed).
// Not checked here: the job launchd has loaded from an earlier file (the operator's live probe reads it).
// The client reads the key file per call, so the new key after a restart is transparent; a 401 is retried once with a
// fresh read and then fails closed (the client's side, security review condition 1).
import { createHash } from 'node:crypto'
import { closeSync, constants as fsc, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { canonicalPath } from './agent-sandbox.js'
import { checkMediatorPlist, MEDIATOR_HOLDER, MEDIATOR_LABEL, MEDIATOR_RELEASED_PLIST_SHA256 } from './mediator-plist.js'
import { revokeAgentKeys, revokeRetiredServiceKeys } from './auth-agent-keys.js'
import { provisionAgentKey, type AgentKeyProvision } from './agent-key-provision.js'
import { SERVICE_KEY_AGENTS } from './service-keys.js'

export type ServiceKeyResult = { readonly name: string } & (AgentKeyProvision | { readonly state: 'failed'; readonly reason: string })

const LOCAL = { isMainAgent: false, isRemote: false, runAsUser: null } as const

// releasedPlistSha256: the tests' fixture hashes; absent = the pinned MEDIATOR_RELEASED_PLIST_SHA256 (the dashboard).
export type ServiceKeyGateEnv = { readonly home: string; readonly launchAgentsDir: string; readonly releasedPlistSha256?: readonly string[] }

const PLIST_MAX_BYTES = 256 * 1024
const PLIST_LABELS: Readonly<Record<string, string>> = Object.freeze({ [MEDIATOR_HOLDER]: MEDIATOR_LABEL })

function defaultGateEnv(): ServiceKeyGateEnv {
  const home = realpathSync(homedir())
  return { home, launchAgentsDir: join(home, 'Library', 'LaunchAgents') }
}

function ownedNotShared(st: { uid: number; mode: number }): boolean {
  return st.uid === process.getuid?.() && (st.mode & 0o022) === 0
}

// null = the holder may get its key; otherwise the refusal reason.
export function servicePlistRefusal(name: string, agentsBase: string, env: ServiceKeyGateEnv): string | null {
  const label = Object.hasOwn(PLIST_LABELS, name) ? PLIST_LABELS[name] : undefined
  if (label === undefined) return 'no-plist-check'
  let root: string
  try {
    root = canonicalPath(dirname(agentsBase))
  } catch {
    return 'root-not-canonical'
  }
  const dir = lstatSync(env.launchAgentsDir, { throwIfNoEntry: false })
  if (dir === undefined || dir.isSymbolicLink() || !dir.isDirectory() || !ownedNotShared(dir)) return 'launchagents-dir'
  let fd: number
  try {
    fd = openSync(join(env.launchAgentsDir, `${label}.plist`), fsc.O_RDONLY | fsc.O_NOFOLLOW | fsc.O_NONBLOCK)
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'plist-missing' : 'plist-unreadable'
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) return 'plist-not-a-file'
    if (!ownedNotShared(st)) return 'plist-owner-or-mode'
    if (st.size > PLIST_MAX_BYTES) return 'plist-too-large'
    const buf = Buffer.alloc(st.size)
    let off = 0
    while (off < buf.length) {
      const k = readSync(fd, buf, off, buf.length - off, off)
      if (k <= 0) break
      off += k
    }
    if (off !== st.size) return 'plist-short-read'
    const r = checkMediatorPlist(buf.toString('utf8'), { root, home: env.home })
    if (!r.ok) return `plist-${r.reason}`
    // The tests' override is an array or nothing (security review of eee22cf5, LOW): a string would answer includes by a
    // substring match, a Set would throw; anything not an array is refused here, never read.
    const override = env.releasedPlistSha256
    if (override !== undefined && !Array.isArray(override)) return 'plist-not-released'
    const released = override ?? MEDIATOR_RELEASED_PLIST_SHA256
    return released.includes(createHash('sha256').update(buf).digest('hex')) ? null : 'plist-not-released'
  } finally {
    closeSync(fd)
  }
}

export function provisionServiceKeys(agentsBase: string, now: number = Date.now(), gateEnv?: ServiceKeyGateEnv): { retired: number; results: ServiceKeyResult[] } {
  let retired = 0
  try {
    retired = revokeRetiredServiceKeys(SERVICE_KEY_AGENTS, now)
  } catch {
    retired = -1
  }
  const results: ServiceKeyResult[] = []
  for (const name of SERVICE_KEY_AGENTS) {
    try {
      const dir = join(agentsBase, name)
      let st = lstatSync(dir, { throwIfNoEntry: false })
      if (st === undefined) {
        mkdirSync(dir, { mode: 0o700 })
        st = lstatSync(dir)
      }
      if (st.isSymbolicLink() || !st.isDirectory()) {
        revokeAgentKeys(name, now)
        results.push({ name, state: 'failed', reason: 'service-dir-not-a-directory' })
        continue
      }
      const refusal = servicePlistRefusal(name, agentsBase, gateEnv ?? defaultGateEnv())
      if (refusal !== null) {
        revokeAgentKeys(name, now)
        results.push({ name, state: 'failed', reason: refusal })
        continue
      }
      results.push({ name, ...provisionAgentKey(name, dir, LOCAL, now, { service: true }) })
    } catch (e) {
      try { revokeAgentKeys(name, now) } catch { /* the database itself failed; nothing more to do */ }
      results.push({ name, state: 'failed', reason: (e as NodeJS.ErrnoException)?.code ?? 'error' })
    }
  }
  return { retired, results }
}
