// Card 1315492b (security finding on card e87fea66, decision on the mediator review; a condition before the live Stripe
// key): under every kc profile an agent could open the BubekAI engine's data folder, the operator token, the core token
// and engine.db among it, with no escape needed (the base of every kc profile is allow default and no template names
// the folder), and write it and the engine run trees (dr-xr-xr-x, but the same user can chmod them). The full answer is
// the kc-v9 write allowlist (card cd62fff1); this block closes the engine paths for every profile in the meantime.
// It is appended to every rendered profile (renderSandboxProfile), after the template and before the LaunchAgents/
// opt-in block, which stays last. The approved templates and their hashes stay byte for byte; the block has its own
// pinned hash (KC_BUBEK_ENGINE_SHA256 in agent-sandbox.ts, over this block and the mediator reopen together).
// Deny only:
// - (BE) the engine data folder: nothing below it is read (data or metadata, so no listing either), written, created,
//   linked, renamed or removed, and the folder itself is not renamed, removed or replaced;
// - (BR) the engine run trees: nothing below ~/bubekai-poc/engine-run-* is written, created, linked, renamed, removed
//   or made writable, and no new engine-run-* entry appears; reading stays (the operators' tools read the run trees);
// - (BA) the ancestors a rename would carry the two places out from under these paths: the bubek support folder,
//   Application Support and ~/bubekai-poc cannot be renamed, removed or replaced (~/Library is the LaunchAgents
//   block's). New entries inside them stay possible, as everywhere else.
// The mediator (kc-v7-mediator, one process, no agent) reads its token below the engine folder: for that profile only,
// the render appends KC_BUBEK_MEDIATOR_REOPEN right after this block (the later rule wins in SBPL), the same allow its
// own block (M6) already has; nothing else of the engine folder is reopened.
// Known limits: (a) on the case-insensitive volume a rename that changes only the case of a covered entry is not
// refused (as for the LaunchAgents block); every later read, write, replacement or rename to another name is. (b) A
// process without a profile (the main agent, Dave, Pulzus, the operator) is not held by any profile.
// Do not edit by hand: a change is a new hash review.
export const KC_BUBEK_ENGINE_BLOCK = String.raw`
;; ---- BubekAI engine (card 1315492b). Deny only, appended to every profile before the LaunchAgents block.

;; (BE) the engine data folder (operator and core tokens, engine.db, gates, spool): not read, listed, written, linked,
;;      renamed or removed.
(deny file-read* file-write*
  (subpath "@HOME@/Library/Application Support/bubek/engine"))

;; (BR) the engine run trees: nothing written, created, linked, renamed, removed or made writable; reading stays.
(deny file-write*
  (regex #"^@HOME@/bubekai-poc/engine-run-[^/]*(/|$)"))

;; (BA) the folders above them: not renamed, removed or replaced, so neither place moves out from under the rules.
(deny file-write*
  (literal "@HOME@/Library/Application Support")
  (literal "@HOME@/Library/Application Support/bubek")
  (literal "@HOME@/bubekai-poc"))
`

// For kc-v7-mediator only (renderSandboxProfile): its token folder, read again after (BE).
export const KC_BUBEK_MEDIATOR_REOPEN = String.raw`
;; (BE-M) kc-v7-mediator only: the mediator reads its token below the engine folder; read only, nothing else reopened.
(allow file-read* (subpath "@HOME@/Library/Application Support/bubek/engine/mediator"))
`
