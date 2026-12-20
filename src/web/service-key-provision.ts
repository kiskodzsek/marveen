// Card e87fea66: at dashboard start, the service key holders' keys (service-keys.ts). Never throws, never blocks the
// start. Order: first every live service key of a name that is no longer on the list is revoked (condition 4: nobody
// stops a service, so without this its key would live on), then each listed name gets a fresh key through the same
// provisionAgentKey path as an agent start (link-checked config folder, O_CREAT|O_EXCL|O_NOFOLLOW, 0600, the earlier
// key revoked in the same transaction). Its own folder under agents/ is made 0700 when missing; a link or a
// non-directory there: no key, and any live key of the name is revoked (fail closed).
// The client reads the key file per call, so the new key after a restart is transparent; a 401 is retried once with a
// fresh read and then fails closed (the client's side, security review condition 1).
import { lstatSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { revokeAgentKeys, revokeRetiredServiceKeys } from './auth-agent-keys.js'
import { provisionAgentKey, type AgentKeyProvision } from './agent-key-provision.js'
import { SERVICE_KEY_AGENTS } from './service-keys.js'

export type ServiceKeyResult = { readonly name: string } & (AgentKeyProvision | { readonly state: 'failed'; readonly reason: string })

const LOCAL = { isMainAgent: false, isRemote: false, runAsUser: null } as const

export function provisionServiceKeys(agentsBase: string, now: number = Date.now()): { retired: number; results: ServiceKeyResult[] } {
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
      results.push({ name, ...provisionAgentKey(name, dir, LOCAL, now, { service: true }) })
    } catch (e) {
      try { revokeAgentKeys(name, now) } catch { /* the database itself failed; nothing more to do */ }
      results.push({ name, state: 'failed', reason: (e as NodeJS.ErrnoException)?.code ?? 'error' })
    }
  }
  return { retired, results }
}
