// Card e87fea66 (the narrow BubekAI hook-up; security review conditions 1-5): service key holders. A service key holder
// is NOT an agent: no Claude session ever runs as it. It is a folder under agents/ whose narrow dashboard key a
// separate, non-agent process uses (the BubekAI mediator, a LaunchAgent: its WorkingDirectory is agents/bubek-mediator,
// and scripts/vault-headers-helper.mjs identifies the caller by that folder and reads its agent-api-key per call).
//
// What being on this list means, and where each is enforced:
//   - the dashboard issues the key at every start (service-key-provision.ts, through provisionAgentKey) and revokes the
//     live key of a name that left this list (agent_keys.service = 1);
//   - the name is no agent: listAllAgentNames leaves it out (no context-guard sweep, no hook seeding, no desktop lock,
//     no UI), the agent start / stop / restart functions refuse it, and every /api/agents/<name> route answers 404;
//   - its key reaches GET /api/vault/<id> for its VAULT_IDS_BY_AGENT ids and nothing else (agent-key-gate.ts, checked
//     before the agent rules).
// This file is the trust anchor: a closed list in code. Adding a name is a new review.
export const SERVICE_KEY_AGENTS: readonly string[] = Object.freeze(['bubek-mediator'])

/** True for a service key holder. Case-insensitive on purpose: on the default macOS file system agents/Bubek-Mediator
 * is the same folder, so a case variant must not pass as an agent name either. */
export function isServiceKeyAgent(name: string): boolean {
  return SERVICE_KEY_AGENTS.includes(name.toLowerCase())
}
