// Card d68500ad (security review 72070, HIGH; decision Klodel 72075): an agent under any kc profile could write a plist
// into the user's LaunchAgents folder, and launchd runs it with no profile at the next login or bootstrap: the agent's
// way out of its sandbox. This block is appended LAST to every rendered profile (renderSandboxProfile), so it holds for
// kc-v4 to kc-v7 and their -juro variants alike (the opt-in file can name an older profile) and no later rule in a
// template can reopen it (the later rule wins in SBPL). The approved templates and their hashes stay byte for byte; the
// block has its own pinned hash (KC_LAUNCHAGENTS_SHA256 in agent-sandbox.ts).
// Deny only. Nothing below @HOME@/Library/LaunchAgents is created, written, replaced, linked, renamed or removed; the
// folder itself and @HOME@/Library cannot be renamed, removed or replaced (swapping Library or LaunchAgents for a link
// would steer the write into a folder the agent owns, and launchd would read it through the link). Reading stays
// possible; new files and folders elsewhere in Library stay possible.
// Not covered: agents without a sandbox profile (they are not held by any profile), and other autostart places (login
// items, cron and at are refused by binary in block (6), launchctl too).
// Do not edit by hand: a change is a new hash review.
export const KC_LAUNCHAGENTS_BLOCK = String.raw`
;; ---- LaunchAgents (card d68500ad). Deny only, appended last to every profile.

;; (LA) the user's launchd agents: no plist is written, replaced, linked, renamed or removed in the LaunchAgents
;;      folder, and neither that folder nor Library itself can be renamed, removed or replaced.
(deny file-write*
  (literal "@HOME@/Library")
  (literal "@HOME@/Library/LaunchAgents")
  (subpath "@HOME@/Library/LaunchAgents"))
`
