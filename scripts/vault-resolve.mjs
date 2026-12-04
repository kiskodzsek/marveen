#!/usr/bin/env node
// Resolve vault secret IDs to plaintext values.
// Reads "ENV_VAR=secret_id" lines from stdin, outputs "ENV_VAR=value" lines.
//
// VAULTNEMA912: this script used to close THREE different worlds with the
// same observable outcome -- exit 0 and empty stdout: a correct call, an
// unknown label, and a malformed line (no '='). A caller could not tell them
// apart, and one real round concluded from the silence that "the vault gives
// no output" and reported a nonexistent outage (Orsi, community-watch #261).
// Failures are loud now, and the worlds stay distinguishable:
//   exit 0  every line resolved; stdout carries ENV_VAR=value lines, nothing
//           is ever logged on the success path
//   exit 2  at least one malformed input line (missing '=') -- the CALLER's
//           bug; the offending line is echoed to stderr (caller-provided
//           text, never vault content)
//   exit 3  at least one label had no secret -- stderr names the LABEL only,
//           NEVER the value of any secret
//   exit 4  at least one label was refused (the approval bot token, an SSH
//           private key, or -- through the dashboard -- not this agent's value)
//   exit 5  at least one label could not be read: the master key is out of
//           reach (a sandbox profile) and the dashboard path failed too
//           (d2c4f99c P4); stderr names the label and the reason, never a value
// Malformed input takes precedence over missing labels in the exit code.
// Resolved lines are still printed even when another line fails, so a
// multi-secret caller sees every problem in one run.
import { createRequire } from 'node:module'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = join(__dirname, '..')

// Dynamic import from compiled dist
const { getSecret } = await import(join(projectRoot, 'dist', 'web', 'vault.js'))

// ---- d2c4f99c P4 (decision Klodel 60478; plan review Viktor 60474 F5). Under the kc-v4/kc-v5 sandbox profile the
// vault's master key (macOS Keychain: securityd is refused, block (2)) is out of reach, and getSecret() throws for a
// stored entry. Then, and only then, the dashboard decrypts instead: GET /api/vault/<id> with the CALLER'S OWN narrow
// agent key. src/web/agent-key-gate.ts serves each value to named agents only (exact (agent, id) pairs) and
// logVaultRead writes the audit row. The key file is the fixed path <root>/agents/<name>/.claude-config/agent-api-key,
// <name> taken from the real working folder (the agent's session runs in its own folder; no environment variable or
// argument names the file). Under the profile no other agent's key file can be read (block (7)); without a profile
// the master key is in reach and nothing here runs. The value lives in memory only: never in an error message (an
// HTTP failure names the status), never on stderr. Same block in scripts/vault-headers-helper.mjs.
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

const input = await new Promise(resolve => {
  let data = ''
  process.stdin.setEncoding('utf-8')
  process.stdin.on('data', chunk => { data += chunk })
  process.stdin.on('end', () => resolve(data))
})

let malformed = 0
let refused = 0
let missing = 0
let unavailable = 0
for (const line of input.trim().split('\n')) {
  if (!line.trim()) continue
  const eq = line.indexOf('=')
  if (eq < 0) {
    // The line is caller-provided text (an env var name and/or a label),
    // never a vault value, so echoing it is safe and names the exact bug.
    process.stderr.write(`vault-resolve: malformed line (no '='), expected ENV_VAR=secret_id: ${line}\n`)
    malformed++
    continue
  }
  const envVar = line.slice(0, eq)
  const secretId = line.slice(eq + 1)
  // VAULTSZELES826: SSH private keys are consumed only in-process by the SSH feature;
  // this resolver never hands one out (same rule as isSshPrivateKeyId in vault-acl.ts).
  if (secretId.trim() === APPROVAL_BOT_VAULT_ID) {
    process.stderr.write(`vault-resolve: refused, the approval bot token is not resolvable here: ${secretId}\n`)
    refused++
    continue
  }
  if (secretId.trim().startsWith('ssh-key-')) {
    process.stderr.write(`vault-resolve: refused, SSH private keys are not resolvable here: ${secretId}\n`)
    refused++
    continue
  }
  const r = await resolveSecret(secretId)
  if (r.refused) {
    process.stderr.write(`vault-resolve: refused by the dashboard, not this agent's value: ${secretId}\n`)
    refused++
  } else if (r.why) {
    process.stderr.write(`vault-resolve: not readable (${r.why}): ${secretId}\n`)
    unavailable++
  } else if (!r.missing) {
    process.stdout.write(`${envVar}=${r.value}\n`)
  } else {
    // Label only -- the value does not exist, and even if it did, values
    // must never reach stderr.
    process.stderr.write(`vault-resolve: no secret in the vault for label: ${secretId}\n`)
    missing++
  }
}

if (malformed > 0) process.exit(2)
if (missing > 0) process.exit(3)
if (refused > 0) process.exit(4)
if (unavailable > 0) process.exit(5)
