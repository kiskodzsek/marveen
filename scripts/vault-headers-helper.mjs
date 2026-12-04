#!/usr/bin/env node
// Resolve vault-backed MCP request headers at connection time.
//
// Claude Code runs a remote MCP server's `headersHelper` fresh on every
// connection (and again on 401/403) and uses the JSON object printed to stdout
// as the request headers. This is the remote-server analogue of
// vault-env-wrapper.sh: the secret is resolved from the Vault at connection
// time and NEVER written to .mcp.json -- only the vault secret id is on disk.
//
// Args: one per header, in the form  HeaderName=Scheme:::vaultSecretId
//   - Scheme is optional (may be empty); when present the header value becomes
//     "Scheme <secret>" (e.g. "Bearer <token>"), otherwise the raw secret.
//   - The ":::" separator keeps every argument free of spaces so the string is
//     safe when Claude Code passes headersHelper through a shell.
// Output: a JSON object {HeaderName: "value", ...} on stdout.
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = join(__dirname, '..')

// Same pattern as vault-resolve.mjs: import the compiled vault module.
const { getSecret } = await import(join(projectRoot, 'dist', 'web', 'vault.js'))

// ---- d2c4f99c P4 (decision Klodel 60478; plan review Viktor 60474 F5). Under the kc-v4/kc-v5 sandbox profile the
// vault's master key (macOS Keychain: securityd is refused, block (2)) is out of reach, and getSecret() throws for a
// stored entry. Then, and only then, the dashboard decrypts instead: GET /api/vault/<id> with the CALLER'S OWN narrow
// agent key. src/web/agent-key-gate.ts serves each value to named agents only (exact (agent, id) pairs) and
// logVaultRead writes the audit row. The key file is the fixed path <root>/agents/<name>/.claude-config/agent-api-key,
// <name> taken from the real working folder (the agent's session runs in its own folder; no environment variable or
// argument names the file). Under the profile no other agent's key file can be read (block (7)); without a profile
// the master key is in reach and nothing here runs. The value lives in memory only: never in an error message (an
// HTTP failure names the status), never on stderr. Same block in scripts/vault-resolve.mjs.
const DASHBOARD_VAULT_URL = 'http://127.0.0.1:3420/api/vault/'
const AGENT_KEY_RX = /^mvag_[A-Za-z0-9_-]{43}$/
const AGENT_ID_RX = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MAX_ANSWER_BYTES = 256 * 1024

function ownAgentKey() {
  let root
  let cwd
  try {
    root = realpathSync(projectRoot)
    cwd = realpathSync(process.cwd())
  } catch {
    return { why: 'the working folder is not readable' }
  }
  const base = root + sep + 'agents' + sep
  const name = cwd.startsWith(base) ? cwd.slice(base.length).split(sep)[0] : ''
  if (!AGENT_ID_RX.test(name)) return { why: 'it did not start inside an agent folder' }
  const file = join(root, 'agents', name, '.claude-config', 'agent-api-key')
  let st
  try { st = lstatSync(file) } catch { return { why: 'there is no own agent key' } }
  if (!st.isFile()) return { why: 'the own agent key is not a regular file' }
  let raw
  try { raw = readFileSync(file, 'utf8') } catch { return { why: 'the own agent key is not readable' } }
  const key = raw.trim()
  if (!AGENT_KEY_RX.test(key)) return { why: 'the own agent key file holds no agent key' }
  return { key }
}

async function viaDashboard(key, id) {
  let res
  try {
    res = await fetch(DASHBOARD_VAULT_URL + encodeURIComponent(id), { method: 'GET', headers: { authorization: `Bearer ${key}` }, redirect: 'error' })
  } catch {
    return { why: 'the dashboard did not answer' }
  }
  if (res.status === 404) return { missing: true }
  if (res.status === 401 || res.status === 403) return { refused: true }
  if (res.status !== 200) return { why: `dashboard HTTP ${res.status}` }
  let text
  try { text = await res.text() } catch { return { why: 'the dashboard answer is not readable' } }
  if (text.length > MAX_ANSWER_BYTES) return { why: 'the dashboard answer is too long' }
  let body
  try { body = JSON.parse(text) } catch { return { why: 'the dashboard answer is not JSON' } }
  if (!body || typeof body !== 'object' || body.id !== id || typeof body.value !== 'string') return { why: 'the dashboard answer has another shape' }
  return { value: body.value }
}

// The master key: unknown until the first stored entry is decrypted; once getSecret() throws, every later id goes to
// the dashboard (one failed Keychain attempt per run, not one per id).
let masterKeyOutOfReach = false
let ownKey = null
/** {value} | {missing} | {refused} | {why}: the vault value, through the master key or, out of its reach, the dashboard. */
async function resolveSecret(id) {
  if (!masterKeyOutOfReach) {
    try {
      const v = getSecret(id)
      return v === null ? { missing: true } : { value: v }
    } catch {
      masterKeyOutOfReach = true
    }
  }
  ownKey ??= ownAgentKey()
  if (!ownKey.key) return { why: `the vault master key is out of reach and ${ownKey.why}` }
  return viaDashboard(ownKey.key, id)
}

// APPROVALBOT1013 (Viktor 2384 M2): the approval bot's token is read in-process
// by the dashboard only; no resolver hands it out (same rule as the vault route).
function approvalBotVaultId() {
  try {
    const m = /^APPROVAL_BOT_VAULT_ID=(.*)$/m.exec(readFileSync(join(projectRoot, '.env'), 'utf8'))
    const v = (m?.[1] ?? '').trim().replace(/^["']|["']$/g, '')
    return /^[a-z0-9][a-z0-9_.-]{0,63}$/.test(v) ? v : 'telegram-approval-bot'
  } catch {
    return 'telegram-approval-bot'
  }
}
const APPROVAL_BOT_VAULT_ID = approvalBotVaultId()

const headers = {}
for (const arg of process.argv.slice(2)) {
  const eq = arg.indexOf('=')
  if (eq < 0) continue
  const headerName = arg.slice(0, eq)
  const rest = arg.slice(eq + 1)
  const sep = rest.indexOf(':::')
  const scheme = sep >= 0 ? rest.slice(0, sep) : ''
  const vaultId = sep >= 0 ? rest.slice(sep + 3) : rest
  if (!headerName || !vaultId) continue
  // VAULTSZELES826: an SSH private key never leaves as an HTTP header to a remote server
  // (same rule as isSshPrivateKeyId in vault-acl.ts).
  if (vaultId.trim() === APPROVAL_BOT_VAULT_ID) {
    process.stderr.write(`vault-headers-helper: refused, the approval bot token is not sent as a header: "${vaultId}"\n`)
    continue
  }
  if (vaultId.trim().startsWith('ssh-key-')) {
    process.stderr.write(`vault-headers-helper: refused, SSH private keys are not sent as headers: "${vaultId}"\n`)
    continue
  }
  const r = await resolveSecret(vaultId)
  if (r.refused) {
    process.stderr.write(`vault-headers-helper: refused by the dashboard, not this agent's value: "${vaultId}"\n`)
    continue
  }
  if (r.why) {
    process.stderr.write(`vault-headers-helper: vault secret "${vaultId}" not readable (${r.why})\n`)
    continue
  }
  if (r.missing) {
    process.stderr.write(`vault-headers-helper: vault secret "${vaultId}" not found\n`)
    continue
  }
  headers[headerName] = scheme ? `${scheme} ${r.value}` : r.value
}

process.stdout.write(JSON.stringify(headers))
