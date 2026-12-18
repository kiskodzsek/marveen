// #1305 (ISSUE1305HOOKSCOPE): the tracked .claude/settings.json is the
// AUTHORITATIVE registration surface for the main agent's fleet hooks. The
// scaffold refuses to write them anywhere else (hook-scope-main-refusal
// pins that), so if an entry silently falls out of this file, nothing
// re-adds it -- the hook just stops firing. This anchor makes such a drop
// loud: the full expected set is spelled out, per event.
//
// Portability is part of the contract: every command must resolve through
// $CLAUDE_PROJECT_DIR (the file ships to every install), and the WebFetch
// egress gate must keep its fail-CLOSED preamble -- the user-global variant
// pinned a machine-local node path, which is exactly what broke in the
// owner's own sessions (#1305) and what a "simplifying" edit would
// reintroduce.
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(__dirname, '..', '..')
const SETTINGS_PATH = join(ROOT, '.claude', 'settings.json')

interface HookEntry { matcher?: string; hooks?: Array<{ type?: string; command?: string; timeout?: number }> }
type Hooks = Record<string, HookEntry[]>

const settings = JSON.parse(readFileSync(SETTINGS_PATH, 'utf-8')) as { hooks?: Hooks }
const hooks: Hooks = settings.hooks ?? {}

// The full expected registration: event -> script basenames (order-free).
// A change here is a REVIEWED decision about what runs in the main session,
// never a side effect.
//
// Both channel providers' progress hooks are listed unconditionally. That is
// deliberate: each one is provider-scoped internally and no-ops on the other
// provider's turns, so the cost of the idle set is a process spawn. Only the
// watchdog DAEMON -- which polls on a timer whether or not a turn is in
// flight -- is gated to the active CHANNEL_PROVIDER, by the two
// install-*-progress-hook.sh scripts.
const EXPECTED: Record<string, string[]> = {
  UserPromptSubmit: [
    'ledger-capture.py', 'inbox-drain.py', 'telegram-reply-directive.py',
    'provenance-gate.py', 'staleness-guard.py', 'memory-lookup-nudge.py', 'channel-inbox-drain.py',
    'voice-reply-directive.py', 'telegram_progress.py', 'slack_progress.py',
    'marveen-commands.py',
  ],
  PostToolUse: [
    'ledger-outbound.py', 'tool-log-capture.py',
    'reply-marks-spend.py', // Klodel 41147: a reply mark is spent only once the reply is sent (Telegram reply/edit_message)
    'revocation-evening-note.py', // card 7702bb13: a revocation that may touch the owner goes into his evening block (Bash)
    'telegram_progress_reply_clear.py', 'slack_progress_reply_clear.py',
    'telegram-react-ack.py', // Klodel 34050: a reaction acknowledges a group message (card f6aabc6e)
    'skill-usage-capture.py', 'memory-frontmatter-bash-gate.py',
    // The persona guard watches the main agent's own CLAUDE.md/SOUL.md and
    // every agents/*/ pair, and it must fire on EVERY tool call: the first
    // version filtered on the Write/Edit file_path and a python3 heredoc
    // walked straight past it. PostToolUse is the event that cannot be
    // dodged by choosing a different tool.
    'persona-change-notify.py',
  ],
  // A failed tool call fires PostToolUseFailure, never PostToolUse
  // (TOOLLOGVAKSIKER921): without this entry tool_call_log cannot hold a 0.
  // KAPUEGYUT918: a failed Bash call can still have written a memory file.
  PostToolUseFailure: ['tool-log-capture.py', 'memory-frontmatter-bash-gate.py'],
  PreToolUse: [
    'outgoing-copy-gate.py', 'email-approval-gate.py',
    'private-topic-group-gate.py', // 6dbeadad
    'channel-image-resize.sh', 'egress-gate.mjs', 'ms365-download-gate.mjs', 'memory-frontmatter-gate.py',
    'memory-frontmatter-bash-gate.py', 'image-quarantine-gate.mjs',
    'keychain-read-gate.py', // c1921b55
    'keychain-write-gate.py', // 759161e3
    'credentials-write-gate.py', // a467f621
    'este-blokk-write-gate.py', // 0260694d: the evening block only through its two scripts (Write/Edit/MultiEdit/NotebookEdit/Bash)
    'hex-id-source-gate.py', // 7b2f784f
    'time-claim-gate.py', // Klodel 38401: Write/Edit/MultiEdit of shared/*.md + Bash card comments
    'link-request-reply-gate.py', // #219, card 18b2002b: a reply to "add a linket" carries a URL (Telegram reply/edit_message)
    'patrik-reply-volume-gate.py', // card 9df14a4c: max 6 lines / 600 chars, one reply per owner message (Telegram reply)
    'patrik-mood-reply-gate.py', // Klodel 48551/48590: no laughing in Patrik's chats while he is upset (Telegram reply/edit_message)
    'summary-form-reply-gate.py', // retro R9 (card dddca664): the main agent's summaries to Patrik carry no ┆ line, path or code (Telegram reply)
    'patrik-step-reply-gate.py', // Klodel 41154: a step put on Patrik only with a PATRIK-LEPES mark (Telegram reply)
    'patrik-decision-reply-gate.py', // card dd706ced: a decision asked of Patrik only with a PATRIK-DONTES mark (Telegram reply)
    'patrik-capacity-reply-gate.py', // card 13909285: more AI capacity offered to Patrik only with a BELSO-UT-MERVE mark (Telegram reply)
    // Patrik's-chat reply gates (main agent only): #141, #147, and the three that ran
    // only from the prod checkout's uncommitted settings until fix/ci-red-main-1111.
    'mea-culpa-reply-gate.py', 'render-claim-reply-gate.py',
    'product-image-gate.py', 'mute-video-reply-gate.py', 'claim-source-reply-gate.py',
    'react-emoji-gate.py', 'balazs-task-reply-gate.py', // #185: wired then, never added here
    'pr-kerdes-gate.py', // PRKERDES1111 (Klodel 37320)
    'repo-create-gate.py', // Klodel 40048: GitHub repository creation needs Patrik's verbatim request
    'service-memory-reply-gate.py', // Klodel 40111 (#241): a known service in a main-agent reply needs a memory search first
    'tmux-kill-gate.py', // card ad7edaec (Viktor 43117): no live tmux kill-server / agent session kill, every Bash call
    'proc-env-gate.py', // card b689393d (Klodel 55346): --env-only, no process environment printed (pgrep -l, ps E / e), every Bash call
    'git-token-argv-gate.py', // card c00ecd63 (Klodel 68912, 68984): no git extraheader key in the command text, every Bash call
    'clt-installer-gate.py', // card efeedb88 (Klodel 69603): no unannounced Command Line Developer Tools installer window, every Bash call
    'zsh-trap-gate.py', // retro 2026-11-13 R6 (card cf287c2c): zsh traps + rm -r on a variable, every Bash call
    'prod-tree-write-gate.py', // card aa9363b8 (Klodel 47341): main agent log-only, except a skill-file write with no fresh .bak
  ],
  Stop: ['marveen-commands.py', 'telegram-reply-guard.py', 'telegram_progress_clear.py', 'slack_progress_clear.py'],
  SessionStart: ['ledger-replay.py', 'taskstate-replay.py', 'clear-replay.py', 'marveen-commands.py'],
  SessionEnd: ['clear-capture.py'],
}

function commands(event: string): string[] {
  return (hooks[event] ?? []).flatMap((e) => e.hooks ?? []).map((h) => h.command ?? '')
}

function scriptNames(event: string): Set<string> {
  return new Set(
    commands(event)
      .map((c) => c.match(/scripts\/hooks\/([^/\s'"]+?\.(?:py|sh|mjs))/)?.[1] ?? '')
      .filter(Boolean),
  )
}

describe('tracked .claude/settings.json hook anchor (#1305)', () => {
  it('registers exactly the expected script set per event', () => {
    expect(Object.keys(hooks).sort()).toEqual(Object.keys(EXPECTED).sort())
    for (const [event, expected] of Object.entries(EXPECTED)) {
      expect([...scriptNames(event)].sort(), `event ${event}`).toEqual([...new Set(expected)].sort())
    }
  })

  it('every referenced script exists in scripts/hooks/', () => {
    for (const event of Object.keys(EXPECTED)) {
      for (const name of scriptNames(event)) {
        expect(existsSync(join(ROOT, 'scripts', 'hooks', name)), `missing scripts/hooks/${name}`).toBe(true)
      }
    }
  })

  it('every command is portable: $CLAUDE_PROJECT_DIR, no machine-local paths', () => {
    for (const event of Object.keys(hooks)) {
      for (const cmd of commands(event)) {
        expect(cmd, `event ${event}`).toContain('$CLAUDE_PROJECT_DIR')
        expect(cmd).not.toMatch(/\/(Users|home|opt|var)\//)
      }
    }
  })

  it('the WebFetch egress gate keeps its fail-closed preamble', () => {
    const webfetch = (hooks.PreToolUse ?? []).filter((e) => e.matcher === 'WebFetch')
    expect(webfetch).toHaveLength(1)
    const cmd = webfetch[0].hooks?.[0]?.command ?? ''
    // No node -> BLOCK (exit 2), never fail-open silence.
    expect(cmd).toMatch(/command -v node[^;]*\|\|\s*\{[^}]*exit 2/)
    expect(cmd).toContain('egress-gate.mjs')
  })
})
