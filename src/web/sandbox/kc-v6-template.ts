// kc-v6 = the approved kc-v5 template byte for byte, plus block (14) at the end (card 869b949c; card d2c4f99c shared
// PR, decision Klodel 69484). Measured under kc-v5 (Kernel, 2026-12-18): every agent's $TMPDIR was the user's shared
// temporary folder (getconf DARWIN_USER_TEMP_DIR, /private/var/folders/<x>/<y>/T/), and from inside the profile its
// Playwright folders were listable and a Cookies file in one of them could be opened (another agent's logged-in
// browser session); the Claude Code scratchpads and task outputs of every agent's sessions under
// /private/tmp/claude-<uid>/ were listable as well.
// The launcher now gives every sandboxed agent its own TMPDIR, <root>/agents/<agent>/.sbx-tmp (agent-sandbox.ts), and
// this block refuses listing the shared folder and its browser entries, every other agent's own folder and every other
// Claude Code project folder.
// KC_V6_BLOCK is appended to kc-v5 (kc-v6) and to kc-v5-juro (kc-v6-juro): the same text, one hash each.
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V5_TEMPLATE } from './kc-v5-template.js'

export const KC_V6_BLOCK = String.raw`
;; ---- v6 (card 869b949c). Per-agent temporary folders. Rendered per agent: @OWNPROJ@ = the agent folder's Claude Code
;;      project name (its real path, every character but a letter or a digit written as '-'). Deny only, no allow:
;;      the require-not keeps the own folders out of the deny, so every earlier rule (1)-(13) still holds inside them.

;; (14) the user's shared temporary folder (getconf DARWIN_USER_TEMP_DIR). Not refused whole: macOS mktemp (no
;;      template, -d, -t) takes this folder before TMPDIR (man mktemp; measured 2026-12-18), and 261 fleet scripts and
;;      hooks call it. Refused: (a) listing the folder itself, so another agent's randomly named entries are not found
;;      by a directory read; (b) whole, the browser profile, Playwright and Chrome singleton entries by name (cookies,
;;      sockets, traces; the singleton prefixes after Viktor 69495).
;;      The agent's own Playwright and every TMPDIR-aware tool write the own folder (launcher) instead.
(deny file-read-data
  (regex #"^/private/var/folders/[^/]+/[^/]+/T$"))
(deny file-read* file-write*
  (regex #"^/private/var/folders/[^/]+/[^/]+/T/(playwright_chromiumdev_profile-|playwright-artifacts-|pw-|puppeteer_dev_chrome_profile-|com\.google\.chrome\.for\.testing\.|com\.google\.Chrome\.|\.org\.chromium\.Chromium\.)[^/]*(/|$)"))

;; (15) every other sandboxed agent's own temporary folder (the launcher's TMPDIR), the folder entry itself included
(deny file-read* file-write*
  (require-all
    (regex #"^@ROOT@/agents/[^/]+/\.sbx-tmp(/|$)")
    (require-not (regex #"^@ROOT@/agents/@SELF@/\.sbx-tmp(/|$)"))))

;; (16) every other Claude Code project folder of this user (scratchpads, background task outputs of other sessions);
;;      the top-level files of /private/tmp/claude-<uid>/ stay as they are (known limit)
(deny file-read* file-write*
  (require-all
    (regex #"^/private/tmp/claude-[0-9]+/-[^/]*(/|$)")
    (require-not (regex #"^/private/tmp/claude-[0-9]+/@OWNPROJ@(/|$)"))))
`

export const KC_V6_TEMPLATE = KC_V5_TEMPLATE + KC_V6_BLOCK
