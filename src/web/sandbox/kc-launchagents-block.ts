// Card d68500ad (security review 72070, HIGH; decision Klodel 72075): an agent under any kc profile could write a plist
// into the user's LaunchAgents folder, and launchd runs it with no profile at the next login or bootstrap: the agent's
// way out of its sandbox. This block is appended LAST to every rendered profile (renderSandboxProfile), so it holds for
// kc-v4 to kc-v7 and their -juro variants alike (the opt-in file can name an older profile) and no later rule in a
// template can reopen it (the later rule wins in SBPL). The approved templates and their hashes stay byte for byte; the
// block has its own pinned hash (KC_LAUNCHAGENTS_SHA256 in agent-sandbox.ts).
// Deny only. Nothing below @HOME@/Library/LaunchAgents is created, written, replaced, linked, renamed to another name
// or removed; the folder itself and @HOME@/Library cannot be removed, replaced or renamed to another name (swapping
// Library or LaunchAgents for a link would steer the write into a folder the agent owns, and launchd would read it
// through the link). Reading stays possible; new files and folders elsewhere in Library stay possible.
// Known limits (security review on the second and third head), read from the rules, not from the measured cases: on
// the case-insensitive volume a rename that changes ONLY the case of a name is not refused for ANY entry the block
// covers: @HOME@/Library and @HOME@/Library/LaunchAgents (the two folder literals), every entry below LaunchAgents
// (the subpath rule), and the two store files (the two file literals). The rename itself is not denied; every later
// step is: the path still names the same entry, and a later write, replacement, link or rename to another name is
// refused. A live test runs that chain for each kind (a folder, a file below LaunchAgents, a store file). The ";;"
// comments inside the block say "renamed" without this exception: they are kept byte for byte so the block's pinned
// hash stays the reviewed one.
// Not covered: agents without a sandbox profile (they are not held by any profile), and other autostart places (login
// items, cron and at are refused by binary in block (6), launchctl too).
// Also here (security review on this card, same PR): the opt-in file store/agent-sandbox.json and the state file
// store/agent-sandbox-state.json. The opt-in comment says every agent may write it, so an agent under a profile could
// drop its own line and start the next time unsandboxed. Only the dashboard writes them (the opt-in by hand, the state
// through recordSandboxStart, whose temp file is opened exclusively under a random name, so no planted name is used).
// Do not edit by hand: a change is a new hash review.
export const KC_LAUNCHAGENTS_BLOCK = String.raw`
;; ---- LaunchAgents (card d68500ad). Deny only, appended last to every profile.

;; (LA) the user's launchd agents: no plist is written, replaced, linked, renamed or removed in the LaunchAgents
;;      folder, and neither that folder nor Library itself can be renamed, removed or replaced.
(deny file-write*
  (literal "@HOME@/Library")
  (literal "@HOME@/Library/LaunchAgents")
  (subpath "@HOME@/Library/LaunchAgents"))

;; (OPT) the sandbox opt-in and the last-start state: an agent that rewrites the opt-in (or drops its own line) starts
;;      the next time with no profile; neither file is written, replaced, linked, renamed (to or from) or removed.
(deny file-write*
  (literal "@ROOT@/store/agent-sandbox.json")
  (literal "@ROOT@/store/agent-sandbox-state.json"))
`
