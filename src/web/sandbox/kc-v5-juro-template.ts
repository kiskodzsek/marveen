// kc-v5-juro = the approved kc-v5 template byte for byte, plus block (13) at the end: Juro's three connector ports
// (card d2c4f99c P5; decision Klodel 60478; plan review Viktor 60474 F3). Juro's Billingo, Stripe and NAV MCP servers
// are the mcpsvc HTTP services on 127.0.0.1:47811, :47812 and :47813, authenticated by a Bearer token from the vault
// (agents/juro/.claude-config/.claude.json headersHelper -> scripts/vault-headers-helper.mjs). Block (8) refuses every
// localhost port but the dashboard's, so without (13) every connector call of Juro fails under the profile.
// Three literal ports, no range, no wildcard; SBPL: the later rule wins, so these allows come after (8). The profile is
// rendered for agent "juro" only (SANDBOX_PROFILES onlyFor, src/web/agent-sandbox.ts): another agent that names it in
// the opt-in file is refused at start, so the ports cannot be opened to anyone else through the opt-in file.
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V5_TEMPLATE } from './kc-v5-template.js'

export const KC_V5_JURO_TEMPLATE = KC_V5_TEMPLATE + String.raw`
;; ---- kc-v5-juro (card d2c4f99c P5, Viktor 60474 F3). Rendered for juro only.

;; (13) Juro's connector ports (mcpsvc: billingo, stripe, nav), each a literal port, Bearer-authenticated by the service.
(allow network-outbound (remote ip "localhost:47811"))
(allow network-outbound (remote ip "localhost:47812"))
(allow network-outbound (remote ip "localhost:47813"))
`
