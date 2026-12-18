// kc-v6-mira and kc-v6-pulzus = the approved kc-v6 template byte for byte, plus block (17) at the end (card d2c4f99c
// shared PR part 2; conditions of security review Viktor 69435, kept as written). One template, rendered per agent, two
// names in SANDBOX_PROFILES, each bound to its one agent (onlyFor).
// Measured (Kernel, kc-v5, 2026-12-18): @playwright/mcp@0.0.83 with --executable-path on the headless shell starts the
// browser, then connects to its own unix socket $TMPDIR/pw-<8 hex>/browser/browser-<6 hex>.sock, which kc-v4 block (4)
// refuses (connect EPERM), so the MCP server's every browser call fails. With the launcher's own TMPDIR (card 869b949c)
// that socket lies below the agent's own folder; block (17) opens exactly that path shape for this agent, and nothing
// else: kc-v4 (4) (every other unix socket, tmux included) stays as it is.
// Do not edit by hand: a change is a new profile, a new name in SANDBOX_PROFILES and a new hash review.
import { KC_V6_TEMPLATE } from './kc-v6-template.js'

export const KC_V6_PWMCP_TEMPLATE = KC_V6_TEMPLATE + String.raw`
;; ---- kc-v6-mira / kc-v6-pulzus (card d2c4f99c part 2, Viktor 69435). Rendered for that one agent only.

;; (17) the agent's own Playwright MCP browser socket. The allow is anchored on the own TMPDIR and the measured shape
;;      (pw-<8 hex>/browser/browser-<6 hex>.sock). Around it, so that the allowed name cannot be made to lead elsewhere:
;;      the own TMPDIR folder entry cannot be renamed, removed or replaced (new files inside it still go), and below its
;;      pw- entries no symbolic link and no hard link can be made.
(deny file-write*
  (literal "@ROOT@/agents/@SELF@/.sbx-tmp"))
(deny file-write-create
  (require-all (regex #"^@ROOT@/agents/@SELF@/\.sbx-tmp/pw-") (vnode-type SYMLINK)))
(deny file-link
  (regex #"^@ROOT@/agents/@SELF@/\.sbx-tmp/pw-"))
(allow network-outbound
  (remote unix-socket (regex #"^@ROOT@/agents/@SELF@/\.sbx-tmp/pw-[0-9a-f]{8}/browser/browser-[0-9a-f]{6}\.sock$")))
`
