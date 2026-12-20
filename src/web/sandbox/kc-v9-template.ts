// Card cd62fff1 (security review 72106/72159, decision Klodel 72114/72161): the write allowlist. Under kc-v7 an agent
// could write almost anything of the user's: a file that an UNSANDBOXED process later reads as code or configuration
// (the shell startup files, the user-level Claude Code settings and hooks, the repository's hooks and settings,
// another agent's configuration, the shared Claude Code state the main agent loads). kc-v9 = kc-v7 + block (20)-(22) with (21a).
// Deny only, no allow (the kc-v6 pattern): the own places are kept out of the deny by require-not, so every earlier
// rule (1)-(18) still holds inside them (an allow here would reopen, for example, the own key file (7) or the rename of
// the own folder entry (7)). The LaunchAgents/opt-in block is appended after this one by the render, as for every kc
// profile (card d68500ad), so it stays the last block.
// What stays writable below the install root and the home folder (everything outside both is as under kc-v7):
// - the agent's own folder, except the files an unsandboxed process reads (block (22), the list is in the PR with its
//   sources), and the folder entries block (7) already protects;
// - in the repository's .git: new loose objects (no overwrite, rename onto, removal or mode change of an existing
//   object; nothing new in objects/info or objects/pack, where a planted commit-graph, multi-pack-index, alternates
//   file or pack changes what a reader sees for an existing object without overwriting it),
//   the agent's own branch prefix refs/heads/@SELF@/ and its reflog, and its own worktrees' admin folders, named
//   @SELF@-<anything> (the worktree folder's name decides it: git names the admin folder after it). Refused: HEAD,
//   index, ORIG_HEAD, FETCH_HEAD, packed-refs, config, hooks, info, every other branch and remote ref, every other
//   worktree (moving the main checkout's branch would bring the agent's commit into the next unsandboxed checkout).
// Known limits: (a) the case-only rename of a covered entry is not refused (as in the LaunchAgents block); every later
// write, replacement, link or rename to another name is. (b) Reads are as under kc-v7. (c) Paths outside the install
// root and the home folder (the shared temporary folder, /private/tmp) are as under kc-v7: kc-v6 (14)-(16) holds there.
// Do not edit by hand: a change is a new hash review.
import { KC_V7_TEMPLATE } from './kc-v7-template.js'

export const KC_V9_BLOCK = String.raw`
;; ---- v9 (card cd62fff1). The write allowlist. Deny only: the require-not keeps the own places out, so every earlier
;;      rule still holds inside them.

;; (20) no write below the install root or the home folder, except the agent's own places
(deny file-write*
  (require-all
    (require-any (subpath "@ROOT@") (subpath "@HOME@"))
    (require-not
      (require-any
        (subpath "@ROOT@/agents/@SELF@")
        (subpath "@ROOT@/.git/objects")
        (subpath "@ROOT@/.git/refs/heads/@SELF@")
        (subpath "@ROOT@/.git/logs/refs/heads/@SELF@")
        (regex #"^@ROOT@/\.git/worktrees/@SELF@-[^/]+(/|$)")))))

;; (21) the repository's objects: new ones only. An existing object is not overwritten, renamed onto, removed or made
;;      writable (an unsandboxed checkout would write a replaced object's content into the main tree). Git's own temporary
;;      object files stay removable (they are renamed to their final name); pack files cannot be written at all (21a).
(deny file-write-unlink file-write-mode
  (require-all
    (subpath "@ROOT@/.git/objects")
    (require-not
      (require-any
        (regex #"^@ROOT@/\.git/objects/(pack/)?tmp_[^/]*$")
        (regex #"^@ROOT@/\.git/objects/[0-9a-f][0-9a-f]/tmp_obj_[^/]*$")))))

;; (21a) nothing new, changed or removed in objects/info or objects/pack. A new file there replaces what a reader sees
;;      for an EXISTING object without touching it: a planted commit-graph changes log, merge-base, rev-list and diff; a
;;      new pack or multi-pack-index serves other content for a loose object's id; alternates adds an object source.
;;      A commit writes loose objects only (gc.auto=0 is set for the agent, fetch does not run under this profile).
(deny file-write*
  (subpath "@ROOT@/.git/objects/info")
  (subpath "@ROOT@/.git/objects/pack"))

;; (22) inside the own folder: the files an unsandboxed process reads as configuration, code, a hook or instructions
(deny file-write*
  (literal "@ROOT@/agents/@SELF@/agent-config.json")
  (literal "@ROOT@/agents/@SELF@/CLAUDE.md")
  (literal "@ROOT@/agents/@SELF@/.mcp.json")
  (regex #"^@ROOT@/agents/@SELF@/\.claude-config/settings[^/]*\.json$")
  (regex #"^@ROOT@/agents/@SELF@/\.claude/settings[^/]*\.json$")
  (subpath "@ROOT@/agents/@SELF@/.claude/hooks")
  (subpath "@ROOT@/agents/@SELF@/.claude/agents")
  (literal "@ROOT@/agents/@SELF@/SOUL.md")
  (literal "@ROOT@/agents/@SELF@/.hidden-from-dashboard")
  (literal "@ROOT@/agents/@SELF@/.git")
  (subpath "@ROOT@/agents/@SELF@/.git"))
`

export const KC_V9_TEMPLATE = KC_V7_TEMPLATE + KC_V9_BLOCK
