// kc-v7-mediator = the approved kc-v7 template byte for byte, plus block (M) at the end (card e87fea66; security reviews
// of the plan: the profile is required, network only to the dashboard, the engine API and the Stripe connector, writes
// only to its own folder, the mediator token read only, the LaunchAgents block on top). Rendered for one process only:
// the BubekAI mediator, a LaunchAgent that is no agent (service-keys.ts), with @SELF@ = bubek-mediator (onlyFor). The
// LaunchAgents/opt-in block (kc-launchagents-block.ts) is appended after this one by the render, as for every profile.
// Measured needs (the mediator's author, the process as built): it listens on a unix socket under its own run folder,
// connects to 127.0.0.1:8470 (engine API) and 127.0.0.1:47812 (Stripe connector), appends to its own log, reads its
// config, its code tree and the mediator token, and starts one child per Stripe call: the vault headers helper, run by
// the same bundled node, which calls the dashboard on 3420 with the holder's own key. No shell, no temp file.
// It needs no signal to another process, no native code of its own, and no credential or engine data beyond its token
// and key: (M4)-(M6) refuse those operation types (the base is allow default, so a missing rule is an open type).
// Unlike the agent profiles, writes are refused everywhere (not only below the install root and the home), so the
// case-only rename limit of a literal rule does not arise here: there is no allowed write to rename into.
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V7_TEMPLATE } from './kc-v7-template.js'

export const KC_V7_MEDIATOR_BLOCK = String.raw`
;; ---- mediator (card e87fea66). One process, not an agent; rendered for bubek-mediator only.

;; (M1) network: besides the dashboard (8), only the engine API and the Stripe connector on localhost; no other remote
;;      ip (no internet, no name resolution) and no outbound unix socket at all (the (4) exception for mDNSResponder
;;      is taken back). Its own listening socket lies under its run folder (M3).
(deny network-outbound (remote ip "*:*"))
(deny network-outbound (remote unix-socket))
(allow network-outbound
  (remote ip "localhost:3420")
  (remote ip "localhost:8470")
  (remote ip "localhost:47812"))

;; (M2) programs: only the bundled node binary (the mediator itself and its one child, the vault headers helper); the
;;      runtime folder holds other programs too (the Claude Code runtime), so the rule names the node binary only.
(deny process-exec*)
(allow process-exec* (regex #"^@HOME@/Library/Application Support/bubek/runtime/node-[^/]+/bin/node$"))

;; (M3) writes: none, except its own run folder (the socket) and logs folder, and /dev/null. The mediator token and its
;;      folder, the code tree, the config, its own key and everything else stay read only.
(deny file-write*)
(allow file-write*
  (subpath "@ROOT@/agents/@SELF@/run")
  (subpath "@ROOT@/agents/@SELF@/logs")
  (literal "/dev/null"))

;; (M4) signals: only to its own process group (the vault headers helper it starts); never to another process of the
;;      user (the dashboard, the engine, an agent session). The kc-v4 base is allow default and has no signal rule.
(deny signal (target others))

;; (M5) native code: nothing written by the mediator itself is mapped executable (a prebuilt addon dropped into run/ or
;;      logs/ and loaded with process.dlopen would run native code despite (M2)). Addons of the code tree still load.
(deny file-map-executable
  (subpath "@ROOT@/agents/@SELF@/run")
  (subpath "@ROOT@/agents/@SELF@/logs"))

;; (M6) reads: no credential and no engine data it does not need: the ssh keys, the user-level Claude Code folder, the
;;      engine's secrets and database, the engine's data folder (its operator and core tokens, engine.db) except its
;;      mediator/ folder (the mediator reads only its token there: an lstat of the folder and the token file), and every
;;      agent's Claude config folder (credentials, transcripts). Its own key file and the mediator/ folder are read again
;;      by the allows after it (the earlier (6)/(7) rules keep every other key unreadable). Subpath and regex forms, so
;;      case, // and .. variants of a path land on the same canonical path.
(deny file-read*
  (subpath "@HOME@/.ssh")
  (subpath "@HOME@/.claude")
  (subpath "@HOME@/Library/Application Support/bubek/secrets")
  (subpath "@HOME@/Library/Application Support/bubek/engine")
  (regex #"^@HOME@/Library/Application Support/bubek/store\.db")
  (regex #"^@ROOT@/agents/[^/]+/\.claude-config(/|$)"))
(allow file-read* (literal "@ROOT@/agents/@SELF@/.claude-config/agent-api-key"))
(allow file-read* (subpath "@HOME@/Library/Application Support/bubek/engine/mediator"))
`

export const KC_V7_MEDIATOR_TEMPLATE = KC_V7_TEMPLATE + KC_V7_MEDIATOR_BLOCK
