// The server-side fence around a narrow per-agent key (card 45dea12e; security review 53307).
//
// Decided BEFORE any route handler runs, on the very `path` (URL.pathname) and `method` the router matches: an agent
// key reaches the rules below and nothing else. Deny by default: a route added later, a trailing slash, a doubled
// slash, an upper-case /API/, a HEAD or an SSE request matches no rule and is refused. The agent is the key's
// (src/web/auth-agent-keys.ts); X-Agent-Id is not read. Where a rule names a field of the body, the gate reads the
// body once (web.ts pre-reads it for readBody, so the handler parses the very same bytes) and refuses when the field
// names anyone but the key's agent. An unreadable body (not a JSON object) is refused, not passed on.
//
// Every other principal (token, device, session, federation) never reaches this file.

import { isServiceKeyAgent } from './service-keys.js'

export type AgentGateVerdict = { ok: true } | { ok: false; status: 403 | 404; reason: string }

export interface AgentGateDeps {
  message(id: number): { from_agent: string; to_agent: string } | undefined
  memory(id: number): { agent_id: string; category: string } | undefined
  card(id: string): { assignee: string | null } | undefined
  /** The approval row the handler of the same request reads (GET /api/approvals/<id>), by the raw path segment. */
  approval(id: string): { agent_id: string } | undefined
  /** The owner's names, any case (an owner's card is not an agent's to move; an agent opens one only as a JELZÉS card). */
  ownerNames: readonly string[]
}

type Body = Record<string, unknown>
interface Rule {
  method: string
  path: RegExp
  /** Whether the check reads the body (web.ts pre-reads it only then). */
  body: boolean
  check(agent: string, m: RegExpMatchArray, url: URL, body: Body | null, deps: AgentGateDeps): AgentGateVerdict
}

const OK: AgentGateVerdict = { ok: true }
const deny = (reason: string): AgentGateVerdict => ({ ok: false, status: 403, reason })
const notFound = (reason: string): AgentGateVerdict => ({ ok: false, status: 404, reason })

/** Every query key is one of `known`. */
function onlyKeys(url: URL, known: readonly string[]): boolean {
  return [...url.searchParams.keys()].every((k) => known.includes(k))
}

/** The values the request gives for the agent filter (every repeat of every alias), exactly [agent]. */
function filterIsSelf(url: URL, agent: string, aliases: readonly string[]): boolean {
  const values = aliases.flatMap((k) => url.searchParams.getAll(k))
  return values.length === 1 && values[0] === agent
}

const isSelf = (v: unknown, agent: string): boolean => typeof v === 'string' && v.trim() === agent
const absentOrSelf = (v: unknown, agent: string): boolean => v === undefined || v === null || isSelf(v, agent)
/** A signal card for the owner: "JELZÉS (<name>): ..." (the fleet rule's title shape). */
const isJelzesTitle = (v: unknown): boolean => typeof v === 'string' && v.trimStart().startsWith('JELZÉS (')
const isOwner = (v: unknown, deps: AgentGateDeps): boolean =>
  typeof v === 'string' && deps.ownerNames.some((o) => o.trim().toLowerCase() === v.trim().toLowerCase() && o.trim() !== '')

function decodeId(raw: string): string | null {
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

// The vault values each agent's key may read (P4). kernel: its daily GSC index round (a0d61d8b). radar, magnes: the
// SEO MCP servers' keys (agents/kernel/tools gsc-reader and ads-mcp read them through scripts/vault-resolve.mjs)
// and, for radar, the YouTube Data API key (yt-kilogo-kutatas, through vault-env-wrapper). mira: the Metricool login
// (the CLAUDE.md gives Metricool to Mira only). juro: the three Bearer tokens of the mcpsvc connectors
// (vault-headers-helper.mjs). dave (card d2c4f99c part 4, decision Klodel re 69476): the GitHub token of its own
// github-dave MCP server (agents/dave/.mcp.json, vault-env-wrapper) and the fal.ai key of tools/fal/fal-gen.mjs
// (vault-env-wrapper); nothing else of the vault. szigma (card d2c4f99c, its kc-v6 switch, Szigma 69568): the GSC
// service account only, as kernel; without it gsc_search_analytics stops with "the vault has no usable
// gsc-readonly-sa" under the profile. Its ads MCP runs dry (tools/ads-mcp/ads-mcp.mjs reads the ads key only with
// ADS_MODE=live, which no .mcp.json sets; Viktor 69575), so the ads id is not listed; live ads is a new pair and a new
// review.
// dataforseo-login/-password (dfs-mcp) are NOT listed: measured 12-04, the vault holds no entry with those ids (the
// DataForSEO MCP has no credentials, with or without a profile); a value added later is a new pair and a new review.
const SEO_MCP_VAULT_IDS = ['gsc-readonly-sa', 'ads-keyword-reader@marabel-ads-keywords.iam.gserviceaccount.com'] as const
const VAULT_IDS_BY_AGENT: Readonly<Record<string, readonly string[]>> = Object.freeze(Object.assign(Object.create(null) as Record<string, readonly string[]>, {
  kernel: Object.freeze(['gsc-readonly-sa']),
  radar: Object.freeze([...SEO_MCP_VAULT_IDS, 'YOUTUBE_DATA_API_KEY']),
  magnes: Object.freeze([...SEO_MCP_VAULT_IDS]),
  szigma: Object.freeze(['gsc-readonly-sa']),
  mira: Object.freeze(['metricool-user', 'metricool-password']),
  juro: Object.freeze(['juro-mcpsvc-token', 'juro-mcpsvc-token-stripe', 'juro-mcpsvc-token-nav']),
  dave: Object.freeze(['github-dave-github_personal_access_token', 'FAL_KEY']),
  // Card e87fea66 (decision Klodel 71928): the BubekAI mediator, a service key holder (service-keys.ts), reads the
  // Stripe connector's Bearer token only, through vault-headers-helper.mjs run in its own folder. Juro's key is not
  // copied; Juro keeps its own three ids.
  'bubek-mediator': Object.freeze(['juro-mcpsvc-token-stripe']),
}))
/** The vault ids an agent's key may read; none for an agent not listed (a dictionary without a prototype). */
export function vaultIdsFor(agent: string): readonly string[] {
  return Object.hasOwn(VAULT_IDS_BY_AGENT, agent) ? VAULT_IDS_BY_AGENT[agent]! : []
}

/** The agents whose key may READ the content calendar (P3-content). */
const CONTENT_READERS: ReadonlySet<string> = new Set(['magnes'])

/** The agents whose key may READ the fleet's aggregate usage figures (card d2c4f99c part 3: szigma, the BI agent). */
const FLEET_STATS_READERS: ReadonlySet<string> = new Set(['szigma'])
const statsRead = (keys: readonly string[]) => (a: string, _m: RegExpMatchArray, url: URL): AgentGateVerdict =>
  FLEET_STATS_READERS.has(a) && onlyKeys(url, keys) ? OK : deny('agent key: the fleet figures are not this agent\'s, or an unknown query')

const VAULT_RULE: Rule = {
  method: 'GET', path: /^\/api\/vault\/([^/]+)$/, body: false,
  check: (a, m, url) => (onlyKeys(url, []) && vaultIdsFor(a).some((id) => encodeURIComponent(id) === m[1]) ? OK : deny('agent key: this vault value is not this agent\'s')),
}

const RULES: readonly Rule[] = [
  // Reads the fleet tools need: the roster (agent-msg.sh sends only to a running agent) and the schedule list.
  { method: 'GET', path: /^\/api\/agents$/, body: false, check: (_a, _m, url) => (onlyKeys(url, []) ? OK : deny('agent key: no query on this endpoint')) },
  { method: 'GET', path: /^\/api\/schedules$/, body: false, check: (_a, _m, url) => (onlyKeys(url, []) ? OK : deny('agent key: no query on this endpoint')) },
  // The time of the main agent's latest line to the owner, one number (card 6aa0a853, decision 58681): the owner-silence
  // guards read it here, because the kc-v5 profile refuses them the database file.
  { method: 'GET', path: /^\/api\/owner-outbound\/last$/, body: false, check: (_a, _m, url) => (onlyKeys(url, []) ? OK : deny('agent key: no query on this endpoint')) },

  // Messages: its own mailbox, its own rows, sent as itself.
  {
    method: 'GET', path: /^\/api\/messages$/, body: false,
    check: (a, _m, url) => (onlyKeys(url, ['agent', 'status', 'limit', 'before']) && filterIsSelf(url, a, ['agent']) ? OK : deny('agent key: the mailbox filter must be agent=<self>, once')),
  },
  { method: 'POST', path: /^\/api\/messages$/, body: true, check: (a, _m, _u, b) => (isSelf(b!.from, a) ? OK : deny('agent key: from must be the key\'s agent')) },
  {
    method: 'GET', path: /^\/api\/messages\/(\d+)$/, body: false,
    check: (a, m, _u, _b, d) => {
      const row = d.message(Number(m[1]))
      return row && (row.from_agent === a || row.to_agent === a) ? OK : notFound('Message not found')
    },
  },
  {
    method: 'PUT', path: /^\/api\/messages\/(\d+)$/, body: false,
    check: (a, m, _u, _b, d) => (d.message(Number(m[1]))?.to_agent === a ? OK : notFound('Message not found')),
  },

  // Kanban: read the board, open a card (not for the owner), move a card (not the owner's) as itself, comment as itself.
  { method: 'GET', path: /^\/api\/kanban$/, body: false, check: (_a, _m, url) => (onlyKeys(url, ['agent', 'assignee', 'includeArchived']) ? OK : deny('agent key: unknown query on the board')) },
  {
    method: 'POST', path: /^\/api\/kanban$/, body: true,
    check: (_a, _m, _u, b, d) => {
      // The id is the server's to choose (review 53362 MEDIUM): a caller-chosen id is written into the dispatch line
      // the main agent and the system send ("[Kanban feladat #<id>]"), so it would put the key holder's words there.
      if (b!.id !== undefined) return deny('agent key: the card id is the server\'s to choose')
      const assignee = b!.assignee === undefined ? b!.agent : b!.assignee
      // A JELZÉS card is any agent's to open for the owner (Patrik's rule, no approval needed; review 53362).
      if (isOwner(assignee, d) && !isJelzesTitle(b!.title)) return deny('agent key: a card for the owner is only a JELZÉS card')
      return OK
    },
  },
  {
    method: 'POST', path: /^\/api\/kanban\/([^/]+)\/move$/, body: true,
    check: (a, m, _u, b, d) => {
      const id = decodeId(m[1]!)
      if (id === null) return deny('agent key: the card id is not readable')
      const card = d.card(id)
      if (!card) return notFound('Kártya nem található')
      if (isOwner(card.assignee, d)) return deny('agent key: the owner\'s card is not an agent\'s to move')
      return isSelf(b!.actor, a) ? OK : deny('agent key: actor must be the key\'s agent')
    },
  },
  { method: 'GET', path: /^\/api\/kanban\/([^/]+)\/comments$/, body: false, check: () => OK },
  { method: 'POST', path: /^\/api\/kanban\/([^/]+)\/comments$/, body: true, check: (a, _m, _u, b) => (isSelf(b!.author, a) ? OK : deny('agent key: author must be the key\'s agent')) },

  // Memories: its own rows (and the shared tier by id), written as itself, never handed to another agent.
  {
    method: 'GET', path: /^\/api\/memories$/, body: false,
    check: (a, _m, url) =>
      onlyKeys(url, ['agent', 'agent_id', 'q', 'tier', 'category', 'limit', 'mode', 'strict', 'offset']) && filterIsSelf(url, a, ['agent', 'agent_id'])
        ? OK : deny('agent key: the memory filter must be agent=<self>, once'),
  },
  { method: 'POST', path: /^\/api\/memories$/, body: true, check: (a, _m, _u, b) => (isSelf(b!.agent_id, a) ? OK : deny('agent key: agent_id must be the key\'s agent')) },
  {
    method: 'GET', path: /^\/api\/memories\/(\d+)$/, body: false,
    check: (a, m, _u, _b, d) => {
      const row = d.memory(Number(m[1]))
      return row && (row.agent_id === a || row.category === 'shared') ? OK : notFound('Memory not found')
    },
  },
  {
    method: 'GET', path: /^\/api\/memories\/(\d+)\/versions$/, body: false,
    check: (a, m, _u, _b, d) => (d.memory(Number(m[1]))?.agent_id === a ? OK : notFound('Memory not found')),
  },
  ...(['PUT', 'PATCH'] as const).map((method): Rule => ({
    method, path: /^\/api\/memories\/(\d+)$/, body: true,
    check: (a, m, _u, b, d) => {
      if (d.memory(Number(m[1]))?.agent_id !== a) return notFound('Memory not found')
      if (!absentOrSelf(b!.agent_id, a)) return deny('agent key: agent_id would hand the row to another agent')
      return absentOrSelf(b!.updated_by, a) ? OK : deny('agent key: updated_by must be the key\'s agent')
    },
  })),

  // The daily log, as itself.
  { method: 'POST', path: /^\/api\/daily-log$/, body: true, check: (a, _m, _u, b) => (isSelf(b!.agent_id, a) ? OK : deny('agent key: agent_id must be the key\'s agent')) },

  // Approvals (card d2c4f99c P3, security review 60474 F1 HIGH): a level-2 request as itself, and its own rows read
  // back. Nothing else: PATCH /api/approvals/<id> is the DECISION (an agent would approve its own request), and
  // POST .../consume and GET .../signature stay refused with every other path. The id is the raw path segment, the
  // one the handler reads (routes/approvals.ts), so the row checked is the row served.
  { method: 'POST', path: /^\/api\/approvals$/, body: true, check: (a, _m, _u, b) => (isSelf(b!.agent_id, a) ? OK : deny('agent key: agent_id must be the key\'s agent')) },
  {
    method: 'GET', path: /^\/api\/approvals$/, body: false,
    check: (a, _m, url) =>
      onlyKeys(url, ['agent', 'category', 'status', 'limit']) && filterIsSelf(url, a, ['agent'])
        ? OK : deny('agent key: the approvals filter must be agent=<self>, once'),
  },
  {
    method: 'GET', path: /^\/api\/approvals\/([^/]+)$/, body: false,
    check: (a, m, _u, _b, d) => (d.approval(m[1]!)?.agent_id === a ? OK : notFound('Not found')),
  },

  // Vault values, each for named agents only (cards a0d61d8b, d2c4f99c P4; security reviews 60038, 60474 F5). Under the
  // kc-v4/kc-v5 profile the vault's master key (macOS Keychain) is out of reach, so the dashboard decrypts instead and
  // logVaultRead writes the audit row. The pairs are fixed in code on purpose: store/vault-acl.json is writable by
  // every agent (its own header says so), this file is not. GET only, no query, and the path segment must be exactly
  // encodeURIComponent(<id>) of a listed id: one spelling per id, so an upper-case, doubled-slash, trailing-slash or
  // other encoding of it matches nothing. Every other /api/vault path stays refused to every agent key.
  VAULT_RULE,

  // The content calendar, READ only, for magnes only (card d2c4f99c P3-content; security review 60474 F2: only the
  // methods the agent uses). Measured by its owner (magnes 60488): post_qa.py calls GET /api/content (--all) and
  // GET /api/content/<code> (--row), nothing else. POST (new post) and PATCH (fields, status, approval binding) stay
  // refused to every agent key; there is no DELETE route. The list takes only the handler's own filters.
  {
    method: 'GET', path: /^\/api\/content$/, body: false,
    check: (a, _m, url) => (CONTENT_READERS.has(a) && onlyKeys(url, ['status', 'brand', 'from', 'to']) ? OK : deny('agent key: the content calendar is not this agent\'s, or an unknown query')),
  },
  {
    method: 'GET', path: /^\/api\/content\/([^/]+)$/, body: false,
    check: (a, _m, url) => (CONTENT_READERS.has(a) && onlyKeys(url, []) ? OK : deny('agent key: the content calendar is not this agent\'s')),
  },

  // The fleet's aggregate figures, READ only, for szigma only (card d2c4f99c part 3; the 60474 F2 pattern: only the paths
  // and the query keys its scripts use, measured by call site in agents/szigma/scripts). Counts and token sums per
  // agent and model; the board views add nothing the board itself (GET /api/kanban, above) does not show. NOT here:
  // /api/overview (its activity feed carries the first characters of other agents' memories and messages; the quota
  // fields alone are /api/overview/quota) and the per-call rows of /api/token-usage (content_preview: the first 200
  // characters of each turn's text or tool input, every agent's).
  { method: 'GET', path: /^\/api\/token-usage\/timeline$/, body: false, check: statsRead(['bucket', 'from', 'to', 'agent']) },
  { method: 'GET', path: /^\/api\/token-usage\/summary$/, body: false, check: statsRead(['from', 'to']) },
  { method: 'GET', path: /^\/api\/overview\/quota$/, body: false, check: statsRead([]) },
  { method: 'GET', path: /^\/api\/kanban\/stuck$/, body: false, check: statsRead(['planned_days', 'active_days']) },
  { method: 'GET', path: /^\/api\/kanban\/archived$/, body: false, check: statsRead(['limit']) },
]

/** The rule a request falls under, or null (refused). Exported for web.ts: it pre-reads the body only for these. */
export function agentKeyRule(method: string, path: string): { needsBody: boolean } | null {
  const r = RULES.find((x) => x.method === method && x.path.test(path))
  return r ? { needsBody: r.body } : null
}

/**
 * null-free verdict for an agent key. `body` is the raw request body when agentKeyRule said it is needed (else
 * ignored); a needed body that is not a JSON object is refused.
 */
export function agentKeyGateDecision(agent: string, method: string, path: string, url: URL, body: Buffer | null, deps: AgentGateDeps): AgentGateVerdict {
  // Card e87fea66 (security review condition 3): a service key holder's key reaches its own vault values and nothing
  // else, decided BEFORE the agent rules (no roster, schedules, messages, memories, kanban). The vault rule below is the
  // same one the agents use (one rule, one spelling per id).
  if (isServiceKeyAgent(agent)) {
    if (method !== VAULT_RULE.method) return deny('service key: only its vault value')
    const m = path.match(VAULT_RULE.path)
    return m === null ? deny('service key: only its vault value') : VAULT_RULE.check(agent, m, url, null, deps)
  }
  for (const r of RULES) {
    if (r.method !== method) continue
    const m = path.match(r.path)
    if (m === null) continue
    let parsed: Body | null = null
    if (r.body) {
      try {
        const v: unknown = JSON.parse((body ?? Buffer.alloc(0)).toString('utf8'))
        if (v === null || typeof v !== 'object' || Array.isArray(v)) return deny('agent key: the body is not a JSON object')
        parsed = v as Body
      } catch {
        return deny('agent key: the body is not a JSON object')
      }
    }
    return r.check(agent, m, url, parsed, deps)
  }
  return deny('agent key: endpoint not allowed')
}
