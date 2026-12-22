#!/usr/bin/env node
// PreToolUse hard-gate: blocks SELF-PACE for sub-agents.
//
// Governance control (2026-06-26, after the autonom-kor incident: a sub-agent
// scheduled its own wakeups via ScheduleWakeup, fed itself prompts, and acted
// on a SELF-GENERATED "A) zárjuk le" decision -- dispatching real development
// -- while the operator slept. Two independent adversarial audits confirmed the
// root cause is the agent's own self-pace loop, not an external vector).
//
// A sub-agent must be INPUT-DRIVEN: it acts on operator / peer messages, never
// on prompts it scheduled for itself. This gate blocks every self-pace path:
//   - the Claude Code runtime tools ScheduleWakeup / CronCreate / CronList /
//     CronDelete / RemoteTrigger (the autonomous-loop machinery), AND
//   - the Bash escape routes that achieve the same self-injection: writing the
//     Claude scheduled_tasks.json directly, tmux send-keys into a session, or
//     POSTing a new schedule to the dashboard.
//
// Why a hook and not only a permissions deny-list: permissive profiles launch
// with --dangerously-skip-permissions. A whole-tool-name deny DOES survive that
// (deny is checked before the bypass allow), so the scaffold also adds these
// names to permissions.deny -- but the Bash-command routes can ONLY be caught
// by a PreToolUse hook, which runs regardless of permission mode. Defense in
// depth: deny-list for the tool names, this hook for the Bash routes (+ the
// names again, redundantly fail-closed).
//
// Wired into every sub-agent's .claude/settings.json by
// writeAgentSettingsFromProfile() (agent-scaffold.ts), guarded by
// name !== MAIN_AGENT_ID, re-applied on every spawn (respawn-safe).

import { createHash } from 'node:crypto'
import { appendFileSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The allowlist this install's egress-gate.mjs reads (scripts/ -> repo root -> store/).
const DEFAULT_ALLOWLIST_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'store', 'egress-allowlist.json')

// Claude Code runtime self-pace / scheduling tools. A sub-agent has no
// legitimate need to schedule its own future turns -- it is input-driven.
const SELF_PACE_TOOLS = new Set([
  'ScheduleWakeup',
  'CronCreate',
  'CronDelete',
  'CronList',
  'RemoteTrigger',
])

// Bash command patterns that achieve self-pace by another route. These are
// tested per COMMAND SEGMENT (see splitSegments), so a token in one part of a
// compound command never trips a pattern that belongs to another part.
const SELF_PACE_BASH_PATTERNS = [
  // tmux pane injection -- every write-subcommand that can push keys/text/commands
  // into a pane (the actual incident vector), not just send-keys. [\s\S] (not
  // [^\n]) so an intra-segment newline cannot split the match.
  /\btmux\b[\s\S]*\b(send-keys|paste-buffer|run-shell|set-buffer)\b/i,
  // self-backgrounding that relaunches claude (nohup/setsid/disown + claude)
  /\b(nohup|setsid|disown)\b[\s\S]*\bclaude\b/i,
  // the loop slash-skill driven from a shell. `/loop` must be in SLASH-COMMAND
  // position -- a standalone token (segment-start / whitespace / quote before it,
  // whitespace / quote / end after it) -- never a PATH segment. The old
  // `\/loop\b` fired on any `loop`-prefixed path component whenever `.claude` was
  // in the same command (\bclaude\b matches the `.claude` in every memory/skill
  // path), so reading `.../memory/loop-stop-...md` or `~/.claude/skills/loop/...`
  // was denied (measured 2026-07-26, found by pg: Heli denied a harmless memory
  // read). Same bug class as the at/batch and launchctl fixes below: a keyword in
  // a PATH collided with a call pattern; the fix is to match the invocation SHAPE.
  // Every real form stays denied: `claude /loop 5m`, `claude -p "/loop x"`,
  // `claude '/loop'`, bare `claude /loop`.
  /\bclaude\b[\s\S]*(?:^|[\s'"])\/loop(?=[\s'"]|$)/i,
]

// OS-level schedulers + delayed exec (cron / launchd / systemd / at / batch): the
// shell route to the same self-pace the CronCreate tool-deny blocks at the runtime
// layer. Anchored to command position (segment start), but a leading wrapper is
// allowed before the binary -- sudo/env/command/nice, a VAR=val environment, and
// an absolute/relative path -- so `sudo crontab -r`, `/usr/bin/at now`,
// `PATH=/bin crontab -` are all caught. Trailing \b(?!-) so it never fires on
// "netstat" / "crontab-helper.sh"; (?!\s*=) so a bare NAME=value assignment
// (`at=$(...)`) is not mistaken for the `at` binary.
// The path part stops at a separator (Viktor 64964 timing class, as SHELL_C_RX): \S* read a run of ( from every
// start after one, quadratic (64 KB of nested subshells 1.3 s). An unquoted path holds no separator.
const SCHED_PREFIX = String.raw`(?:(?:[A-Za-z_]\w*=\S*|sudo|env|command|exec|nice|builtin|time)\s+)*(?:[^\s;&|(\`]*/)?`
// The command-boundary anchor includes `(` so a $(...) command substitution
// (`X=$(crontab -)`) is caught, AND a backtick so a legacy `...` substitution
// (`X=`crontab -r``) is caught too -- both run the enclosed command in a shell
// context, so a scheduler binary immediately inside either is a real self-pace.
const SCHED_BOUNDARY = '[;&|(`]'
// `at` and `batch` are also ordinary English words, and splitSegments splits on
// NEWLINES -- so a PROSE line inside a multi-line commit body ("at least 80% of
// entries", "batch size is 50") lands at a segment start and looked exactly like
// the at(1)/batch(1) binaries. Measured 2026-07-25 (found by JogAsz): a heredoc
// commit message was denied for the words "at least"; the identical command
// passed after rewording that one line. The `-m "$(...)"` form is deliberately
// NOT blanked by stripGitCommitMessages (a real substitution could hide there),
// so the body does reach the splitter -- the fix belongs here, not there.
//
// For these two words ONLY, also require something that looks like an actual
// invocation: end of segment (a bare `batch` reads stdin -- still a real vector),
// a flag, an input redirect, or an at(1) TIMESPEC (which at(1) requires anyway,
// so a real submit can never omit it). crontab/launchctl/systemd-run keep the
// plain match: they are not English words, so prose cannot collide with them.
const AT_INVOCATION = String.raw`(?=\s*$|\s+-|\s*<|\s+(?:now|noon|midnight|teatime|today|tomorrow|next\b|\+\s*\d|\d{1,2}:\d{2}|\d{3,4}\b|\d{1,2}\s*(?:am|pm)\b|\d{1,2}[./]\d{1,2}|(?:mon|tue|wed|thu|fri|sat|sun)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)))`
// `launchctl` needed the SAME narrowing, for a different reason than at/batch, and
// the comment above ("not English words, so prose cannot collide") was measured
// wrong on 2026-07-26 (found by Hacker). It is not an English word -- but the
// fleet's own heartbeats ORDER every agent to report `launchctl list | grep
// com.jarvis.channels` output, so a launchd JOB LABEL appears in prose constantly.
// splitSegments splits on `;`, so a report line "...; launchctl com.jarvis.channels
// PID 555" put `launchctl <label>` at a segment start and it read as a real
// invocation. His status message was denied; the finding is systemic, not his.
//
// The narrowing mirrors AT_INVOCATION: instead of enumerating dangerous
// subcommands (a denylist -- miss one and it is a hole), require the SHAPE of a
// real invocation. Every launchctl self-pace vector (load/bootstrap/submit/
// kickstart/start/enable/...) takes a SUBCOMMAND word first, so demand that the
// next token could be one: a bare lowercase word, no dot and no slash. A job
// label (`com.jarvis.channels`) and a path both fail that and pass through as
// prose. End-of-segment and a flag stay DENIED -- a bare `launchctl` is
// interactive, still a real vector.
const LAUNCHCTL_SUBCOMMAND = String.raw`(?=\s*$|\s+-|\s+[a-z][a-z-]*(?:\s|$))`
const SCHEDULER_RX = new RegExp(
  String.raw`(^|${SCHED_BOUNDARY}\s*)${SCHED_PREFIX}(?:(?:crontab|systemd-run)\b(?!-)(?!\s*=)|launchctl\b(?!-)(?!\s*=)${LAUNCHCTL_SUBCOMMAND}|(?:batch|at)\b(?!-)(?!\s*=)${AT_INVOCATION})`,
  'i',
)
// ...but allow a pure READ-listing of one's own schedule (parity with the store /
// schedule-API read exemptions): crontab -l, launchctl list/print, atq.
const SCHEDULER_READ_RX = new RegExp(String.raw`(^|${SCHED_BOUNDARY}\s*)${SCHED_PREFIX}(crontab\s+-l\b|launchctl\s+(?:list|print|dumpstate|blame|examine)\b|atq\b)`, 'i')

// LAUNCHDOPS1013 (Klodel 2233 B; Viktor 2275/2338): Pulzus runs releases and the
// outage runbook, which restart a few of OUR launchd jobs. A narrow, exact
// exception, never a pattern:
//   - only the agents below, and only when the --agent the scaffold wrote into
//     the hook command equals the agent named by CLAUDE_CONFIG_DIR, which the
//     dashboard sets at spawn and a Bash call cannot rewrite in its parent;
//   - only these three whole-segment shapes, the plain or /bin/ binary, no
//     prefix (sudo, env, VAR=), no extra argument, and a LITERAL uid equal to
//     the hook's own (a $(id -u) substitution is refused);
//   - per-subcommand label sets (M1): kickstart may restart the dashboard, but
//     bootout only what bootstrap can load back, so a bootout can never leave
//     the dashboard (and the fleet's message bus) down;
//   - bootstrap only a plist whose sha256 is approved in code (M2): ~/Library/
//     LaunchAgents is klodel-owned, so root ownership there would not hold;
//     a new hash comes only through a PR and Viktor's review;
//   - every use is logged to store/launchd-ops.log (M4), never silently.
//   - only when the WHOLE command is that one segment (L1, Viktor 2414): no
//     `cp ...; <bootstrap>` chaining, since the plist hash is read before a
//     preceding segment would run.
// Boundary, stated: an agent that rewrites its OWN settings.json hook command
// can forge both identity checks; this stops a prompt-injected agent issuing
// commands, not one rewriting its own config (that needs a separate uid).
// Boundary, stated (Viktor 2414): the scheduler check matches TEXT. It stops an
// accidental call, not a deceived agent: these forms still reach launchd
// unseen, on this branch and on develop alike -- bash -c $'...', an unquoted
// -c payload, concatenated quotes ("l""aunchctl"), a backslash inside the word,
// a variable ($X), a `bash <<EOF` body, `... | sh`, a script file run by a
// shell, python -c os.system, osascript "do shell script", xargs. They are
// pinned as known-uncovered in self-pace-launchd-ops.test.ts; the real
// boundary is a separate uid (H1).
export const LAUNCHD_OPS_AGENTS = new Set(['pulzus'])
export const LAUNCHD_KICKSTART_LABELS = new Set(['com.klodel.dashboard', 'hu.myshp.szamla.worker', 'hu.myshp.marabel-watchdog', 'hu.myshp.marabel-incident-passziv', 'hu.myshp.szamla.mozgato'])
export const LAUNCHD_BOOT_LABELS = new Set(['hu.myshp.szamla.worker', 'hu.myshp.marabel-incident-passziv', 'hu.myshp.szamla.mozgato', 'hu.myshp.vesz-kapcsolo', 'com.marveen.host-restart-watchdog', 'com.marveen.host-monitor', 'com.marveen.daily-cleanup', 'com.marveen.mem-relief', 'com.marveen.konyveles-hydrate', 'local.bubek', 'local.bubek.health', 'local.bubek.engine', 'local.bubek.mediator'])
export const LAUNCHD_APPROVED_PLIST_SHA256 = {
  // K1 (Viktor 3423, card ad7d3eaa): the worker runs under sandbox-exec denying writes under
  // ~/Library/CloudStorage, plus the ~/Library and ~ directory nodes so a parent rename cannot
  // bypass it (M1, Viktor 3466; ops/szamla da507bb). The unwrapped plist and the subpath-only
  // profile (b3ee60d) are not approved.
  'hu.myshp.szamla.worker': new Set(['d0e12365783f35abdbffaa1d936610a1999e8d47201e1836fdf2e85d7bce38fc']),
  // Pulzus 2369 (Patrik 1668): the outage runbook's passive checker, RunAtLoad false.
  'hu.myshp.marabel-incident-passziv': new Set(['db0ea0696233fcdad1ab701962f872ede30721e8a12db7e17a76831d1ef5d249']),
  // Kernel/Pulzus 2864 (card daef6926, Viktor 2832): the invoice mover v3, ops/szamla
  // deploy/hu.myshp.szamla.mozgato.plist; kickstart is the first, Patrik-attended run.
  'hu.myshp.szamla.mozgato': new Set(['f59a3a05f411075c00370d875b60ddbf7a94682eaa389534c7420102dc223d66']),
  // Klodel 6082 (shared/vesz-atvetel.md): the LLM-free takeover switch ops/vesz/kapcsolo.py,
  // every 5 minutes. A command task would run inside the dashboard process (Viktor M2/L2), so
  // launchd it is. Bootstrap and bootout only; StartInterval runs it, nothing kickstarts it.
  'hu.myshp.vesz-kapcsolo': new Set(['b6ab84e961ebe53b3b5b6d6703c427d9ca82dc52bb5626e0bdee587b2a41586f']),
  // Patrik TG 3775 (card 1c58f629): the macOS host-restart notice, the plist that
  // scripts/install-host-restart-watchdog.sh writes for this install. RunAtLoad + every
  // 5 minutes; bootstrap and bootout only, nothing kickstarts it.
  'com.marveen.host-restart-watchdog': new Set(['3dfbb205197cf973fcf578cf6033a15ecb1687157cf403a31f7160a000d8413a']),
  // Card 1c58f629: the macOS host health check, the plist that scripts/install-host-monitor.sh
  // writes for this install. RunAtLoad + every 60 s; bootstrap and bootout only, nothing
  // kickstarts it.
  'com.marveen.host-monitor': new Set(['b78d3543c82c1c5f12287ae7b15c1cf59d00b2bd393a2f1d25fd463f2a303086']),
  // Card 1c58f629 (Klodel 9767): the daily cache cleanup, the plist that
  // scripts/install-daily-cleanup.sh writes for this install. RunAtLoad + a 2-minute tick,
  // 10-minute disk gate, 1-day worktree age (card 024b8ac4, the 2026-10-31 full disk);
  // bootstrap and bootout only, nothing kickstarts it.
  'com.marveen.daily-cleanup': new Set(['cb3687ae1864abe8557a04143571a9ff32fe09c13972f1b387898c782346f70a']),
  // Card 1c58f629 (Klodel 25411, the 2026-11-03 16:56:57 panic): the memory-critical guard, the
  // plist that scripts/install-mem-relief.sh writes for this install (#104, 319c5425). RunAtLoad
  // + every 60 s; it stops the Colima VM and next dev servers on a critical host. Bootstrap and
  // bootout only, nothing kickstarts it. Viktor 25470/25476: the scripts it runs are pinned at
  // bootstrap: scripts/launchd-pins/com.marveen.mem-relief.sha256 (`shasum -a 256 -c` from the repo
  // root), kept in step by src/__tests__/launchd-script-pins.test.ts (LAUNCHDPIN1111).
  'com.marveen.mem-relief': new Set(['50d2f3a54bce7dc12bc0243030fd07d7337957b5ba8503fc3b017aef454e9572']),
  // Card 7b30ebe5 (Klodel 27133/27138, 2026-11-05: the accounting folder was found cloud-only while
  // the owner waited at the bank): the plist that scripts/install-konyveles-hydrate.sh writes for
  // this install. RunAtLoad + every hour; read-only towards OneDrive (downloads dataless files under
  // Könyvelés, never writes there). Bootstrap and bootout only, nothing kickstarts it.
  'com.marveen.konyveles-hydrate': new Set(['3c907d97d24bfa6fe7415ad2fd2c92f7f131fd27fccce3f872ba9fa4fc545e5d']),
  // Card 8bd6d7b9 (Viktor 41744 4. and the sequence conditions; team decision 11-20, Klodel 48239: a TRIAL install on
  // this machine, Viktor 48236 N1-N5): the Bubek core, the LaunchAgent that bubekai/bubek tools/install/cli.ts
  // --apply --no-start writes for the release fe5f4210 (tree c88ea126, Node.js 22.23.5 darwin-arm64) for the user
  // klodel with the default data directory. It starts the read-only app copy app-c88ea1260bce, not the checkout.
  // RunAtLoad + KeepAlive; bootstrap and bootout only, nothing kickstarts it. Before the bootstrap Pulzus checks that
  // the written plist's sha256 equals this one and the dry run's. A new release (another tree or Node.js) changes
  // the plist, so it needs a new hash here; the 67e40495 release's hash (a9db2508) is no longer approved.
  // Re-pinned 2026-12-16 (Klodel 67280): the core plist of the app tree a5e9bdb84651 (bubek main 1e1926d8, #243),
  // placed 12-15 19:00 by Klodel's core_health_install.zsh run (67082) from Pulzus's package core-health-1e1926d8,
  // SHA256SUMS c764fa84 (Viktor MEHET + HASH-OK 67075, card comment 33342); Pulzus's after-check 19:00:33 measured the
  // placed plist = the package (card comment 33343). The c88ea126 tree's hash (2480d72e) is no longer approved.
  // Re-pinned 2026-12-17 (Klodel 68406, Pulzus 68404, card e2288b84): the core plist of the app tree 322065ed9f3e,
  // byte-identical to local.bubek.plist.new of Pulzus's package agents/pulzus/work/core-health-11d54074. The
  // a5e9bdb84651 tree's hash (d23a7fa2) and the b46cea0179c6 one placed on the host before (885612fb) are not approved.
  // Re-pinned 2026-12-17 11:25 (Klodel 68528, card e2288b84): the core plist of the app tree 85b7fc78fc55, placed by
  // the core-health-efdb74c2 install, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-efdb74c2. The 322065ed9f3e tree's hash (4119b2c9) is no longer approved.
  // Re-pinned 2026-12-17 (Klodel 68714, Pulzus 68712, cards 29a9e412 + d87940aa): the core plist of the app tree
  // 2f161bb3e777 (bubek main a6b1e930), byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-a6b1e930 (SHA256SUMS 90f6f288). The 85b7fc78fc55 tree's hash (82907f3e) is no
  // longer approved.
  // Re-pinned 2026-12-17 (Klodel 68916, Pulzus 68934, card ab27d163): the core plist of the app tree
  // 38ff099c6e76 (bubek main 68b6428e), byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-68b6428e (SHA256SUMS e0844977 at pin time). The 2f161bb3e777 tree's hash (b32be456,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Pulzus 69044, card ab27d163): the core plist of the app tree
  // ceaea176e478, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-e54e1c37 (SHA256SUMS b9eb2c08 at pin time). The 38ff099c6e76 tree's hash (8d3fbab4,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Pulzus 69319, Klodel 69313, card ab27d163): the core plist of the app tree
  // 93e28c923d71, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-3b769313 (SHA256SUMS 55d5e0ad at pin time). The ceaea176e478 tree's hash (af78b49d,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Pulzus 70078, Klodel 70084, card 4da53b17): the core plist of the app tree
  // 386d7880147d, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-007afa2d (SHA256SUMS 1a0984f7 at pin time). The 93e28c923d71 tree's hash (3fdd265d,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-19 (Pulzus 70120, card 37cc046e): the core plist of the app tree
  // da5f32731e43, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-2aade34b (SHA256SUMS 0a931f3d at pin time). The 386d7880147d tree's hash (0cd8c10f,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-20 (Pulzus 71810, Klodel 71813, card fe4460da): the core plist of the app tree
  // a3dd6ecb54f4, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-866eff9e (SHA256SUMS 5ceb5220 at pin time). The da5f32731e43 tree's hash (ed6df579,
  // on the host until this window) STAYS approved as the package's rollback; the set holds at most two
  // (Klodel 71813, Viktor 70765, as for the engine).
  // Re-pinned 2026-12-20 (Pulzus 71943, Klodel 71930, card 0300dcc2): the core plist of the app tree
  // 3b07100e3378, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-557a2537 (no SHA256SUMS at pin time). The a3dd6ecb54f4 tree's hash (e9bffc37,
  // on the host until this window) STAYS approved as the package's rollback; the da5f32731e43 tree's hash (ed6df579, PR 512)
  // is no longer approved (at most two, Viktor 70765).
  // Re-pinned 2026-12-20 (Pulzus 72564, Klodel 72553, card e87fea66): the core plist of the app tree
  // e0a66d769322, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-4b4b1fc0 (SHA256SUMS f2f8c36f at pin time). The 3b07100e3378 tree's hash (16bad0d5,
  // on the host until this window) STAYS approved as the package's rollback; the a3dd6ecb54f4 tree's hash (e9bffc37, PR 530)
  // is no longer approved (at most two, Viktor 70765).
  // Re-pinned 2026-12-21 (Pulzus 73100, Klodel 73106, card 1e5c17fe): the core plist of the app tree
  // 5a3d9834c8df, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-7777891f (SHA256SUMS 799c2c45 at pin time). The e0a66d769322 tree's hash (42cf04c3,
  // on the host until this window) STAYS approved as the package's rollback; the 3b07100e3378 tree's hash (16bad0d5, PR 531)
  // is no longer approved (at most two, Viktor 70765).
  // Re-pinned 2026-12-21 (Pulzus 73364, Klodel 73325, card 1e5c17fe): the core plist of the app tree
  // 306beab10c4c, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-ff58b1c8 (no SHA256SUMS at pin time). The 5a3d9834c8df tree's hash (4eeaba8a,
  // on the host until this window) STAYS approved as the package's rollback; the e0a66d769322 tree's hash (42cf04c3, PR 539)
  // is no longer approved (at most two, Viktor 70765).
  // Re-pinned 2026-12-21 (Pulzus 73570, Klodel 73543, card 1e5c17fe): the core plist of the app tree
  // fd3620077216, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-c29a551d (SHA256SUMS b345b6c2 at pin time). The 306beab10c4c tree's hash (c5dffc13,
  // on the host until this window) STAYS approved as the package's rollback; the 5a3d9834c8df tree's hash (4eeaba8a, PR 548)
  // is no longer approved (at most two, Viktor 70765).
  // Re-pinned 2026-12-22 (Pulzus 73722, Klodel 73682, card 1e5c17fe): the core plist of the app tree
  // 09cff13ee860, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-a735975e (SHA256SUMS 5867216f at pin time). The fd3620077216 tree's hash (b1d9948d,
  // on the host until this window) STAYS approved as the package's rollback; the 306beab10c4c tree's hash (c5dffc13, PR 550)
  // is no longer approved (at most two, Viktor 70765).
  // Re-pinned 2026-12-22 (Pulzus 73981, Klodel 73949, card 1e5c17fe): the core plist of the app tree
  // dcd4c56437b6, byte-identical to local.bubek.plist.new of Pulzus's package
  // agents/pulzus/work/core-health-56a1005e (SHA256SUMS 079e9e74 at pin time). The 09cff13ee860 tree's hash (9b98488f,
  // on the host until this window) STAYS approved as the package's rollback; the fd3620077216 tree's hash (b1d9948d, PR 551)
  // is no longer approved (at most two, Viktor 70765).
  'local.bubek': new Set(['bc476cdee1791663464fd08f0d7244a6d36d22907555f13d55df8d058261166e', '9b98488fffa98917ced4eca78096abde52bf559948dc2a5081de31d54733b85a']),
  // Card 46c66de0 (V1 M4/E5c; Klodel 63114 decision (b), Dave 63116): the core's health watcher, the LaunchAgent that
  // ops/health-watch/health-watch.ts --print-plist writes (README "Install") for the installed app app-6f5458116767
  // (tree 6f545811, Node.js 22.23.5 darwin-arm64, user klodel, port 8460, core plist sha256 f683e4bf). StartInterval
  // 60, RunAtLoad, no KeepAlive; bootstrap and bootout only, nothing kickstarts it. Before the bootstrap Pulzus checks
  // that the placed plist's sha256 is this one (README: set -C copy, hash, bootstrap). Another app tree, Node.js, port
  // or core plist changes the text, so it needs a new hash here.
  // Re-pinned 2026-12-16 (Klodel 67280), the same package and run as local.bubek above: the watcher of the app tree
  // a5e9bdb84651, pinning the core plist d23a7fa2. The 6f545811 tree's hash (04594117) is no longer approved.
  // Re-pinned 2026-12-17 (Klodel 68406), the same package as local.bubek above: the watcher of the app tree
  // 322065ed9f3e, pinning the core plist 4119b2c9 (local.bubek.health.plist.new). The a5e9bdb8 watcher (c7c63338) and
  // the b46cea01 one placed on the host before (b6107cbf) are not approved.
  // Re-pinned 2026-12-17 11:25 (Klodel 68528), the same package as local.bubek above: the watcher of the app tree
  // 85b7fc78fc55, pinning the core plist 82907f3e (local.bubek.health.plist.new). The 322065ed watcher (14fc07a0) is
  // no longer approved.
  // Re-pinned 2026-12-17 (Klodel 68714), the same package as local.bubek above: the watcher of the app tree
  // 2f161bb3e777, pinning the core plist b32be456 (local.bubek.health.plist.new). The 85b7fc78 watcher (af8a3e34) is
  // no longer approved.
  // Re-pinned 2026-12-17 (Klodel 68916), the same package as local.bubek above: the watcher of the app tree
  // 38ff099c6e76, pinning the core plist 8d3fbab4 (local.bubek.health.plist.new). The 2f161bb3 watcher (d79d966d,
  // the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Pulzus 69044), the same package as local.bubek above: the watcher of the app tree
  // ceaea176e478, pinning the core plist af78b49d (local.bubek.health.plist.new). The 38ff099c watcher (48f2021d,
  // the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Pulzus 69319, Klodel 69313), the same package as local.bubek above: the watcher of the app tree
  // 93e28c923d71, pinning the core plist 3fdd265d (local.bubek.health.plist.new). The ceaea176 watcher (52f772c2,
  // the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Pulzus 70078, Klodel 70084), the same package as local.bubek above: the watcher of the app tree
  // 386d7880147d, pinning the core plist 0cd8c10f (local.bubek.health.plist.new). The 93e28c92 watcher (4b58a79e,
  // the package's rollback) is no longer approved.
  // Re-pinned 2026-12-19 (Pulzus 70120), the same package as local.bubek above: the watcher of the app tree
  // da5f32731e43, pinning the core plist ed6df579 (local.bubek.health.plist.new). The 386d7880 watcher (fc050323,
  // the package's rollback) is no longer approved.
  // Re-pinned 2026-12-20 (Pulzus 71810, Klodel 71813), the same package as local.bubek above: the watcher of the app tree
  // a3dd6ecb54f4, pinning the core plist e9bffc37 (local.bubek.health.plist.new). The da5f3273 watcher (7690187e,
  // on the host until this window) STAYS approved as the package's rollback; the set holds at most two.
  // Re-pinned 2026-12-20 (Pulzus 71943, Klodel 71930), the same package as local.bubek above: the watcher of the app tree
  // 3b07100e3378, pinning the core plist 16bad0d5 (local.bubek.health.plist.new). The a3dd6ecb watcher (ecc78d1d,
  // on the host until this window) STAYS approved as the package's rollback; the da5f3273 watcher (7690187e, PR 512) is
  // no longer approved.
  // Re-pinned 2026-12-20 (Pulzus 72564, Klodel 72553), the same package as local.bubek above: the watcher of the app tree
  // e0a66d769322, pinning the core plist 42cf04c3 (local.bubek.health.plist.new). The 3b07100e watcher (30c4f3bd,
  // on the host until this window) STAYS approved as the package's rollback; the a3dd6ecb watcher (ecc78d1d, PR 530) is
  // no longer approved.
  // Re-pinned 2026-12-21 (Pulzus 73100, Klodel 73106), the same package as local.bubek above: the watcher of the app tree
  // 5a3d9834c8df, pinning the core plist 4eeaba8a (local.bubek.health.plist.new). The e0a66d76 watcher (8d1dc5b4,
  // on the host until this window) STAYS approved as the package's rollback; the 3b07100e watcher (30c4f3bd, PR 531) is
  // no longer approved.
  // Re-pinned 2026-12-21 (Pulzus 73364, Klodel 73325), the same package as local.bubek above: the watcher of the app tree
  // 306beab10c4c, pinning the core plist c5dffc13 (local.bubek.health.plist.new). The 5a3d9834 watcher (b7da4897,
  // on the host until this window) STAYS approved as the package's rollback; the e0a66d76 watcher (8d1dc5b4, PR 539) is
  // no longer approved.
  // Re-pinned 2026-12-21 (Pulzus 73570, Klodel 73543), the same package as local.bubek above: the watcher of the app tree
  // fd3620077216, pinning the core plist b1d9948d (local.bubek.health.plist.new). The 306beab1 watcher (f8c546fb,
  // on the host until this window) STAYS approved as the package's rollback; the 5a3d9834 watcher (b7da4897, PR 548) is
  // no longer approved.
  // Re-pinned 2026-12-22 (Pulzus 73722, Klodel 73682), the same package as local.bubek above: the watcher of the app tree
  // 09cff13ee860, pinning the core plist 9b98488f (local.bubek.health.plist.new). The fd362007 watcher (9b0030d6,
  // on the host until this window) STAYS approved as the package's rollback; the 306beab1 watcher (f8c546fb, PR 550) is
  // no longer approved.
  // Re-pinned 2026-12-22 (Pulzus 73981, Klodel 73949), the same package as local.bubek above: the watcher of the app tree
  // dcd4c56437b6, pinning the core plist bc476cde (local.bubek.health.plist.new). The 09cff13e watcher (82439e8d,
  // on the host until this window) STAYS approved as the package's rollback; the fd362007 watcher (9b0030d6, PR 551) is
  // no longer approved.
  'local.bubek.health': new Set(['2706a6adea77f4ce6d6a67e1bf7c04fea843ece5703f9b999d799deab04cdb7c', '82439e8dadbbf7462120c57d3c5c20f4ff29ca7ff87faed991bcb5f4246ebb8a']),
  // Card 46c66de0 (Klodel 67269; Pulzus 67210/67252: every engine restart waited on Klodel by hand): the BubekAI
  // engine, the LaunchAgent placed 2026-12-15 18:35 (mode 0444) by Klodel's INSTALL STEP 1-7 run from Pulzus's package
  // engine-2c-1e1926d8, SHA256SUMS 6a240552 (Viktor MEHET + HASH-OK 67043, card comment 33334; Pulzus post-check PASS,
  // card comment 33335), byte-identical to the package's local.bubek.engine.plist.new: the bundled Node.js 22.23.5 darwin-arm64 runs ops/engine-env/run-engine.ts of the engine run
  // tree engine-run-1e1926d8 with the token FILE path and engine-config.json as arguments (no value in the plist, no
  // EnvironmentVariables). RunAtLoad + KeepAlive; bootstrap and bootout only, nothing kickstarts it. Unlike local.bubek
  // the program is a run tree, not a read-only app copy: this hash pins the plist text, not the files it runs. Another
  // run tree, Node.js, token or config path changes the text, so it needs a new hash here.
  // Re-pinned 2026-12-17 (Klodel 68550, card e2288b84): the engine plist placed 08:06 by the engine-2c-b7d51975
  // install, byte-identical to local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-b7d51975
  // (SHA256SUMS dd001a92): the same text with the run tree engine-run-b7d51975. Neither the 1e1926d8 run tree's hash
  // (ff793d03) nor the e533ee01 one placed on the host before (afb9c737, the package's rollback) is approved.
  // Re-pinned 2026-12-17 (Klodel 68714, Pulzus 68712, cards 29a9e412 + d87940aa): the engine plist of the run tree
  // engine-run-a6b1e930, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-a6b1e930 (SHA256SUMS cb7dafa0). Neither the b7d51975 run tree's hash (08e04d40) nor
  // the 628cd28d one placed on the host before (43fa91df, the package's rollback) is approved.
  // Re-pinned 2026-12-17 (Klodel 68787, Pulzus 68794, cards ab27d163 + 29a9e412): the engine plist of the run tree
  // engine-run-6761cd81, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-6761cd81 (SHA256SUMS 21ac7d41 at pin time). The a6b1e930 run tree's hash (cdd37771,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-17 (Klodel 68873, Pulzus 68893, card ab27d163): the engine plist of the run tree
  // engine-run-7893da3a, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-7893da3a (SHA256SUMS fd102210 at pin time). The 6761cd81 run tree's hash (814976ac,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-17 (Klodel 68916, Pulzus 68934, card ab27d163): the engine plist of the run tree
  // engine-run-68b6428e, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-68b6428e (SHA256SUMS 6cb08882 at pin time). The 7893da3a run tree's hash (d12062cd,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Pulzus 69044, card ab27d163): the engine plist of the run tree
  // engine-run-e54e1c37, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-e54e1c37 (SHA256SUMS 3f7043f5 at pin time). The 68b6428e run tree's hash (0bbb5080,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Klodel 69075, Pulzus 69081, card ab27d163): the engine plist of the run tree
  // engine-run-46f3f85d, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-46f3f85d (SHA256SUMS 8c680cf1 at pin time). The e54e1c37 run tree's hash (955b7e49,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Pulzus 69319, Klodel 69313, card ab27d163): the engine plist of the run tree
  // engine-run-3b769313, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-3b769313 (SHA256SUMS 06b74f0b at pin time). The 46f3f85d run tree's hash (1acfa124,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Klodel 69624, Pulzus 69661, card 4da53b17): the engine plist of the run tree
  // engine-run-ce8db434, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-ce8db434 (SHA256SUMS efe9dc89 at pin time). The 3b769313 run tree's hash (17cab682,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Klodel 69713, Pulzus 69739, card 4da53b17): the engine plist of the run tree
  // engine-run-64d28780, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-64d28780 (SHA256SUMS 049aaf29 at pin time). The ce8db434 run tree's hash (5f19818e,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-18 (Klodel 70016, Pulzus 70029, card 4da53b17): the engine plist of the run tree
  // engine-run-5b2f2fd0, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-5b2f2fd0 (SHA256SUMS 9a42a3a2 at pin time). The 64d28780 run tree's hash (e4aa6653,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-19 (Klodel card comment 34921, Pulzus 70196, card 55428b73): the engine plist of the run tree
  // engine-run-c1bee10c, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-c1bee10c (SHA256SUMS e717d082 at pin time). The 5b2f2fd0 run tree's hash (4a3dfa18,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-19 (Klodel 70275, Pulzus 70297, card 4da53b17): the engine plist of the run tree
  // engine-run-2d6611dc, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-2d6611dc (SHA256SUMS 40f0c1ab at pin time). The c1bee10c run tree's hash (95f4a7b8,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-19 (Klodel 70516, Pulzus 70515, card 0595b858): the engine plist of the run tree
  // engine-run-976dc673, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-976dc673 (SHA256SUMS 3e43e0dd at pin time). The 2d6611dc run tree's hash (f903d32e,
  // on the host until this window: the package's rollback) is no longer approved.
  // Re-pinned 2026-12-19 (Klodel 70744, Pulzus 70742, card 0595b858): the engine plist of the run tree
  // engine-run-d0eb909a, byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-d0eb909a (SHA256SUMS d4af06f3 at pin time). The 976dc673 run tree's hash (b1ced9ce,
  // on the host until this window) STAYS approved as the package's rollback (Pulzus 70742: Pulzus, a sub-agent, can
  // bootstrap the old plist again if the new run tree fails); the next re-pin drops it.
  // Re-pinned 2026-12-19 (Pulzus 70797, Klodel 70752 and card comment 14:21, card 0595b858): the engine plist of the
  // run tree engine-run-9fdc8890 (bubek main 9fdc8890, PR 292, migration 29), byte-identical to
  // local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-9fdc8890 (SHA256SUMS not yet sealed at
  // pin time). The d0eb909a run tree's hash (1e465b72, on the host until this window) STAYS approved as the package's
  // rollback; the 976dc673 one (b1ced9ce, the rollback kept by PR 522) is no longer approved (Viktor 70764: the set
  // holds at most two).
  // Re-pinned 2026-12-19 (Pulzus 70940, Klodel 70925 as Pulzus quotes it, card 0595b858): the engine plist of
  // the run tree engine-run-3f95bfd7 (bubek main 3f95bfd7, PR 293 + 294 + 295, migration 30), byte-identical to
  // local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-3f95bfd7 (SHA256SUMS not yet
  // built at pin time). The 9fdc8890 run tree's hash (2d951d04, on the host until this window) STAYS approved as
  // the package's rollback; the d0eb909a one (1e465b72, the rollback kept by PR 523) is no longer approved (Viktor
  // 70764: the set holds at most two).
  // Re-pinned 2026-12-20 (Pulzus 71752, Klodel 71729 as Pulzus quotes it, card fe4460da): the engine plist of the run
  // tree engine-run-866eff9e (bubek main 866eff9e, PR 304, PR 305 and 8 engine commits since 3f95bfd7, migration 31),
  // byte-identical to local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-866eff9e
  // (SHA256SUMS not yet built at pin time). The 3f95bfd7 run tree's hash (f6acf400, on the host until this window)
  // STAYS approved as the package's rollback; the 9fdc8890 one (2d951d04, the rollback kept by PR 526) is no longer
  // approved (Viktor 70764: the set holds at most two).
  // Re-pinned 2026-12-20 (Pulzus 71943, Klodel 71930, card 0300dcc2): the engine plist of the run tree
  // engine-run-557a2537 (bubek main 557a2537, PR 306 + PR 307, no migration), byte-identical to
  // local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-557a2537 (SHA256SUMS not yet built
  // at pin time). The 866eff9e run tree's hash (83004ea8, on the host until this window) STAYS approved as the
  // package's rollback; the 3f95bfd7 one (f6acf400, the rollback kept by PR 529) is no longer approved (Viktor 70764:
  // the set holds at most two).
  // Re-pinned 2026-12-20 (Pulzus 72107, Klodel 72012 and 72080, as Pulzus quotes them, card fce93ac5): the engine
  // plist of the run tree engine-run-7734e543 (bubek main 7734e543, PR 308 anchor-reap, engine-only, no migration),
  // byte-identical to local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-7734e543
  // (SHA256SUMS d2fef55e at pin time). The 557a2537 run tree's hash (e0f7bd67, on the host until this window) STAYS
  // approved as the package's rollback; the 866eff9e one (83004ea8, the rollback kept by PR 531) is no longer
  // approved (Viktor 70764: the set holds at most two).
  // Re-pinned 2026-12-20 (Pulzus 72564, Klodel 72553 as Pulzus quotes it; the install itself waits for the window
  // go-ahead, card e87fea66): the engine plist of the run tree engine-run-4b4b1fc0 (bubek main 4b4b1fc0, PR 312,
  // migration 32 and api.mediator), byte-identical to local.bubek.engine.plist.new of Pulzus's package
  // agents/pulzus/work/engine-2c-4b4b1fc0 (SHA256SUMS 92c53035 at pin time). The 7734e543 run tree's hash (ea0771e2,
  // on the host until this window) STAYS approved as the package's rollback; the 557a2537 one (e0f7bd67, the rollback
  // kept by PR 533) is no longer approved (Viktor 70764: the set holds at most two).
  // Re-pinned 2026-12-21 (Pulzus 72871, Klodel 72861, card 32ca007a): the engine plist of the run tree
  // engine-run-6709cae9 (bubek main 6709cae9, PR 314, no migration), byte-identical to local.bubek.engine.plist.new
  // of Pulzus's package agents/pulzus/work/engine-2c-6709cae9 (SHA256SUMS 290498ab at pin time). The 4b4b1fc0 run
  // tree's hash (0c91ca43, on the host until this window) STAYS approved as the package's rollback; the 7734e543 one
  // (ea0771e2, the rollback kept by PR 539) is no longer approved (Viktor 70764: the set holds at most two).
  // Re-pinned 2026-12-21 (Pulzus 72957, Klodel 72949, card 665f1c9e): the engine plist of the run tree
  // engine-run-52e8608b (bubek main 52e8608b, PR 315 + PR 313, no migration), byte-identical to
  // local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-52e8608b (SHA256SUMS not yet built
  // at pin time). The 6709cae9 run tree's hash (5c109ba3, on the host until this window) STAYS approved as the
  // package's rollback; the 4b4b1fc0 one (0c91ca43, the rollback kept by PR 545) is no longer approved (Viktor 70764:
  // the set holds at most two).
  // Re-pinned 2026-12-21 (Pulzus 73343, Klodel 73325, card 1e5c17fe): the engine plist of the run tree
  // engine-run-ff58b1c8 (bubek main ff58b1c8: PR 319 (web reader), migration 33), byte-identical to
  // local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-ff58b1c8 (SHA256SUMS not yet built
  // at pin time). The 52e8608b run tree's hash (d5c0ad4b, on the host until this window) STAYS approved as the
  // package's rollback; the 6709cae9 one (5c109ba3, the rollback kept by PR 547) is no longer approved (Viktor 70764:
  // the set holds at most two).
  // Re-pinned 2026-12-21 (Pulzus 73570, Klodel 73543, card 1e5c17fe): the engine plist of the run tree
  // engine-run-c29a551d (bubek main c29a551d, PR 322 and PR 323, no migration, schema 33), byte-identical to
  // local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-c29a551d (SHA256SUMS not yet built
  // at pin time). The ff58b1c8 run tree's hash (ae2a65f5, on the host until this window) STAYS approved as the
  // package's rollback; the 52e8608b one (d5c0ad4b, the rollback kept by PR 549) is no longer approved (Viktor 70764:
  // the set holds at most two).
  // Re-pinned 2026-12-22 (Pulzus 73722, Klodel 73682, card 1e5c17fe): the engine plist of the run tree
  // engine-run-a735975e (bubek main a735975e, PR 324, no migration, schema 33), byte-identical to
  // local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-a735975e (SHA256SUMS not yet built
  // at pin time). The c29a551d run tree's hash (195cc53a, on the host until this window) STAYS approved as the
  // package's rollback; the ff58b1c8 one (ae2a65f5, the rollback kept by PR 551) is no longer approved (Viktor 70764:
  // the set holds at most two).
  // Re-pinned 2026-12-22 (Pulzus 73951, Klodel 73949, card 1e5c17fe): the engine plist of the run tree
  // engine-run-56a1005e (bubek main 56a1005e, PR 325, migration 33 unchanged), byte-identical to
  // local.bubek.engine.plist.new of Pulzus's package agents/pulzus/work/engine-2c-56a1005e (SHA256SUMS not yet built
  // at pin time). The a735975e run tree's hash (7be344ce, on the host until this window) STAYS approved as the
  // package's rollback; the c29a551d one (195cc53a, the rollback kept by PR 552) is no longer approved (Viktor 70764:
  // the set holds at most two).
  'local.bubek.engine': new Set(['b31e0624563ea493973f42f7cebbfc5fbf2417846de64d671a595b52960fe695', '7be344ce8c4747a61cb48fa4649784a1e726a3777cb4d02458a52f8d22daf6bb']),
  // Card e87fea66 (runbook mediator-elesites-runbook-1220 step 5.3; Pulzus 72618, the window MEHET Klodel 72608 as
  // Pulzus quotes it): the BubekAI mediator, a new LaunchAgent. The plist is the only form the dashboard's release
  // gate accepts (src/web/mediator-plist.ts, PR 536), printed by scripts/mediator-plist.ts from the prod checkout for
  // the engine run tree engine-run-4b4b1fc0, byte-identical to local.bubek.mediator.plist.new of Pulzus's package
  // agents/pulzus/work/mediator-1221 (re-rendered independently from this tree's module with the prod root: the same
  // bytes). The mediator runs under sandbox-exec with the kc-v7-mediator profile inline, RunAtLoad + KeepAlive;
  // bootstrap and bootout only, nothing kickstarts it. A new service: no rollback hash (the way back is bootout and
  // setting the plist aside). Another run tree, install root, Node.js or config path changes the text: a new hash.
  // Re-pinned 2026-12-21 (card e87fea66, runbook 6(a); Klodel 72789 decision (A)): the same run tree's plist rendered
  // with MEDIATOR_PROFILE kc-v7-mediator-r2 (block (M7): the metadata of the mediator's own .claude-config folder, so
  // the vault headers helper resolves its key path). It differs from 4962fb89 only in the inline profile text. No
  // rollback hash: the old plist is no longer the release form (no key) and its profile is the failing one.
  // Re-pinned 2026-12-21 (card e87fea66, the mail archive slice): the same run tree's plist rendered with MEDIATOR_PROFILE
  // kc-v7-mediator-r3 (block (M8): the mail archive folder refused for reading except its database, its rollback journal
  // and the folder's metadata). It differs from 0ba1ac1b only in the inline profile text. No rollback hash, as with
  // r2: the dashboard no longer releases the 0ba1ac1b plist (plist-mismatch), so it would run without its key.
  // Re-pinned 2026-12-21 (cards e87fea66 + 1e5c17fe, the second install window with core-health-ff58b1c8): the plist of
  // the run tree engine-run-decddb4b (bubek main decddb4b: the mediator code of PR 321), byte-identical to
  // local.bubek.mediator.plist.new of Pulzus's package agents/pulzus/work/mediator-decddb4b. It differs from dd2f3ce9
  // only in the mediator.ts path (the run tree); same profile (r3), config path, PATH and HOME. dd2f3ce9 (the
  // engine-run-4b4b1fc0 plist, on the host until this window) STAYS approved as the rollback: it is still the accepted
  // form (r3), and mediator-plist.ts keeps it released too, so putting the old plist back runs with its key.
  // Re-pinned 2026-12-22 (card 1e5c17fe, the a735975e install window with core-health-a735975e and engine-2c-a735975e):
  // the plist of the run tree engine-run-a735975e (bubek main a735975e, PR 324: acceptance.ts and task-class.ts are in
  // the mediator's closure), byte-identical to local.bubek.mediator.plist.new of Pulzus's package
  // agents/pulzus/work/mediator-a735975e. It differs from 6c25b732 only in the mediator.ts path (the run tree); same
  // profile (r3), config path, PATH and HOME. 6c25b732 (the engine-run-decddb4b plist, on the host until this window)
  // STAYS approved as the rollback, and mediator-plist.ts keeps it released too. dd2f3ce9 (the engine-run-4b4b1fc0 plist,
  // the rollback kept by PR 550) is no longer approved: the host left it in the decddb4b window.
  // Re-pinned 2026-12-22 (card 1e5c17fe, Pulzus 73951, the 56a1005e install window with engine-2c-56a1005e): the plist
  // of the run tree engine-run-56a1005e (bubek main 56a1005e, PR 325), byte-identical to Pulzus's
  // agents/pulzus/work/scratch/pr325/med-56a1005e.plist. It differs from 07a2376e only in the mediator.ts path (the run
  // tree); same profile (r3), config path, PATH and HOME. 07a2376e (the engine-run-a735975e plist, on the host until this
  // window) STAYS approved as the rollback, and mediator-plist.ts keeps it released too. 6c25b732 (the
  // engine-run-decddb4b plist, the rollback kept by PR 552) is no longer approved: the host left it in the a735975e window.
  'local.bubek.mediator': new Set(['f7cc8a6e4b091631ac68d73f9df394273e8ea877768abde59b556a01aad4f6c8', '07a2376e4233ebfa658695c47ebc0f93f6b75d167e98f80234ec4ca97b820663']),
}
const LAUNCHD_BIN = String.raw`(?:/bin/)?launchctl`
const LAUNCHD_KICKSTART_RX = new RegExp(String.raw`^${LAUNCHD_BIN}\s+kickstart(?:\s+-k)?\s+gui/(\d{1,10})/([A-Za-z0-9.-]{1,100})$`)
const LAUNCHD_BOOTOUT_RX = new RegExp(String.raw`^${LAUNCHD_BIN}\s+bootout\s+gui/(\d{1,10})/([A-Za-z0-9.-]{1,100})$`)
const LAUNCHD_BOOTSTRAP_RX = new RegExp(String.raw`^${LAUNCHD_BIN}\s+bootstrap\s+gui/(\d{1,10})\s+(\S{1,400})$`)

/** The agent a CLAUDE_CONFIG_DIR belongs to (agents/<name>/.claude-config), or null. */
export function agentFromConfigDir(dir) {
  const m = /\/agents\/([a-z0-9][a-z0-9_-]{0,63})\/\.claude-config\/?$/.exec(String(dir ?? ''))
  return m ? m[1] : null
}

function sha256OfRegularFile(path) {
  try {
    const st = lstatSync(path)
    if (st.isSymbolicLink() || !st.isFile() || st.size > 1024 * 1024) return null
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch {
    return null
  }
}

/**
 * Is this ONE segment an allowed launchd operation for this caller?
 * opts: { agent, configDirAgent, uid, home }. Returns { allowed, entry?, mismatch? }.
 */
export function launchdOpsDecision(seg, opts = {}) {
  const s = String(seg ?? '').trim()
  let sub = null
  let m = LAUNCHD_KICKSTART_RX.exec(s)
  if (m) sub = 'kickstart'
  else if ((m = LAUNCHD_BOOTOUT_RX.exec(s))) sub = 'bootout'
  else if ((m = LAUNCHD_BOOTSTRAP_RX.exec(s))) sub = 'bootstrap'
  if (!sub) return { allowed: false }
  const agent = opts.agent ?? null
  if (!agent || !LAUNCHD_OPS_AGENTS.has(agent)) return { allowed: false }
  if (agent !== (opts.configDirAgent ?? null)) return { allowed: false, mismatch: true }
  if (opts.uid == null || m[1] !== String(opts.uid)) return { allowed: false }
  if (sub === 'kickstart') {
    return LAUNCHD_KICKSTART_LABELS.has(m[2]) ? { allowed: true, entry: { sub, label: m[2] } } : { allowed: false }
  }
  if (sub === 'bootout') {
    return LAUNCHD_BOOT_LABELS.has(m[2]) ? { allowed: true, entry: { sub, label: m[2] } } : { allowed: false }
  }
  // bootstrap: the plist must be <home>/Library/LaunchAgents/<label>.plist, an
  // approved label, a regular file (no symlink) with an approved sha256.
  const home = opts.home ?? homedir()
  // Plain concatenation, never join/normalize (Viktor 63119 MEDIUM): join drops "lnk/.." as text, but the kernel
  // resolves the link BEFORE the "..", so "~/lnk/../Library/LaunchAgents/<label>.plist" passed the hash check on the
  // approved file while launchctl opened another one. Unnormalized, the exact comparison below refuses every "..",
  // "//", "./" and trailing-slash form, as the absolute branch already did.
  const given = m[2].startsWith('~/') ? `${home}/${m[2].slice(2)}` : m[2]
  const label = basename(given).replace(/\.plist$/, '')
  if (!LAUNCHD_BOOT_LABELS.has(label) || given !== join(home, 'Library', 'LaunchAgents', `${label}.plist`)) return { allowed: false }
  const sha = sha256OfRegularFile(given)
  if (!sha || !(LAUNCHD_APPROVED_PLIST_SHA256[label]?.has(sha))) return { allowed: false }
  return { allowed: true, entry: { sub, label, plist_sha256: sha } }
}

// LAUNCHDSHAPE1217 (card 94819eed, Klodel 68767): on 12-17 Pulzus chained the engine restart into one Bash call
// (cd && bootout; echo rc; sleep; bootstrap $HOME/...; echo rc), the gate refused it as it must, but with the
// generic self-pace text, so nothing said what shape would pass, and the step went back to Klodel by hand. This
// names the near miss ONLY; it never allows anything: the caller is a launchd-ops agent whose identity checks out
// (the same two checks launchdOpsDecision makes), at the top level, and a refused scheduler segment names one of
// the three subcommands and an approved label. Every other refusal keeps the generic text. Plain token scan, no
// regex over the segment (linear).
// Leading quotes and trailing quotes/semicolons off one token, by index: an end-anchored character-class regex
// rescans a long run of them from every start (quadratic on ";;;...;a").
function trimShapeToken(t) {
  let a = 0
  let b = t.length
  while (a < b && (t[a] === "'" || t[a] === '"')) a++
  while (b > a && (t[b - 1] === "'" || t[b - 1] === '"' || t[b - 1] === ';')) b--
  return t.slice(a, b)
}

// A shell redirection word: optional fd digits or &, then < or >. 'operator' when nothing but the operator
// characters follow (its file is the next word), 'redirection' when the file is in the same word, null otherwise.
// Index scan, no regex.
function redirectionShape(t) {
  let i = 0
  while (i < t.length && t[i] >= '0' && t[i] <= '9') i++
  if (t[i] === '&') i++
  if (t[i] !== '<' && t[i] !== '>') return null
  while (i < t.length && (t[i] === '<' || t[i] === '>' || t[i] === '&' || t[i] === '|')) i++
  return i === t.length ? 'operator' : 'redirection'
}

export function launchdShapeNearMiss(seg, opts = {}) {
  if ((opts.depth ?? 0) !== 0) return null
  const agent = opts.agent ?? null
  if (!agent || !LAUNCHD_OPS_AGENTS.has(agent) || agent !== (opts.configDirAgent ?? null) || opts.uid == null) return null
  const tokens = String(seg ?? '').split(/\s+/).map(trimShapeToken)
  const at = tokens.findIndex((t) => t === 'bootout' || t === 'bootstrap' || t === 'kickstart')
  if (at < 0) return null
  const sub = tokens[at]
  // The target (Viktor 68789 c/d, 68799): the LAST token after the subcommand that holds a "/" -- gui/<uid>/<label>
  // or the plist path; a $(id -u) split by the whitespace still ends in /<label>, a stray word has no "/". A
  // redirection (2>/dev/null, > /tmp/x.log with its file word, >>log, < /dev/null, <<<) is not the target, and a
  // word starting with # ends the scan (a comment). Its last path element is the label, checked against the set of
  // THIS subcommand only.
  let target = '' // no "/" token after the subcommand: an empty label, which no set holds
  for (let i = at + 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.startsWith('#')) break
    const r = redirectionShape(t)
    if (r === 'operator') { i++; continue } // the operator alone: the next word is its file
    if (r === 'redirection') continue
    if (t.includes('/')) target = t
  }
  const label = target.slice(target.lastIndexOf('/') + 1).replace(/\.plist$/, '')
  const labels = sub === 'kickstart' ? LAUNCHD_KICKSTART_LABELS : LAUNCHD_BOOT_LABELS
  return labels.has(label) ? { sub, label } : null
}

// The payload of `sh|bash|zsh|dash|ksh -c '<cmd>'` and of `eval '<cmd>'`: a real
// command the quote-aware scheduler scan would otherwise treat as an inert
// literal (Kernel 2371: `bash -c "<scheduler> bootstrap ..."` passed). Each
// payload is decided as its own command, recursively, with NO launchd exception.
// The path part stops at a separator (Viktor 64964 timing class): \S* read a whole run of ( or ; from every start
// after one of them, quadratic (64 KB of nested subshells 1.3 s, 256 KB 20 s). An unquoted path holds no separator.
const SHELL_C_RX = /(?:^|[\s;&|(`])(?:[^\s;&|(`]*\/)?(?:ba|z|da|k)?sh\s+(?:-[A-Za-z]*\s+)*-[A-Za-z]*c[A-Za-z]*\s+(['"])([\s\S]*?)\1/g
const EVAL_RX = /(?:^|[\s;&|(`])eval\s+(['"])([\s\S]*?)\1/g
export const MAX_WRAP_DEPTH = 3
export function wrappedPayloads(command) {
  const out = []
  for (const rx of [SHELL_C_RX, EVAL_RX]) {
    rx.lastIndex = 0
    let m
    while ((m = rx.exec(String(command ?? '')))) out.push(m[2])
  }
  return out
}

// The Claude self-schedule store. Blocked for WRITE on any route (a Bash write,
// or the native Write/Edit/NotebookEdit tool); a read/grep is legit diagnostics.
// Viktor 38943 #5: the once-task anchor ledger is a store of the same kind --
// rewriting it would reset "one message, one wake-up" and the daily caps.
const SCHEDULE_STORE_RX = /scheduled_tasks\.json|once-schedule-anchors\.jsonl/i
// Write-intent shell tokens (redirect / tee / in-place edit / dd / copy-move).
const WRITE_INTENT_RX = /(>>?|\btee\b|\bsed\b[\s\S]*\s-i|\bdd\b|\bcp\b|\bmv\b)/i
// Dashboard schedule API. A WRITE method (POST/PUT/PATCH/DELETE) creates/edits a
// self-paced cron; a GET (list / pending / agents) is legit diagnostics -> allowed.
const SCHEDULE_API_RX = /\/api\/schedules\b/i
// Viktor 38943 #1: curl merges short flags (`-sXPUT`) and accepts a unique
// long-option prefix (`--requ PUT`), so the method may hide in either form.
const HTTP_WRITE_RX = /((^|\s)-[A-Za-z]*X\s*['"]?(POST|PUT|PATCH|DELETE)|--req[a-z]*(\s+|=)['"]?(POST|PUT|PATCH|DELETE)|(^|\s)(--data\b|--data-\w+\b|-d\b))/i

// ONCE (card fd941954, Viktor 38878 #4): the ONE schedule write a sub-agent may
// make -- a POST to exactly /api/schedules/once. It is not a self-pace door
// because the dashboard ties every once-task to a fresh inter-agent message
// from ANOTHER agent, one message one wake-up, with daily ceilings, and the
// task carries no text of its own (src/web/once-schedule.ts). That server check
// is the real gate; this is depth.
//
// The exception is decided on the WHOLE raw command, never per segment, and
// only at the top level (not inside sh -c / eval): ONE curl invocation and
// nothing else. Allowed noise is exactly two things, removed before the test:
// the token read `$(cat <path>/.dashboard-token)` and ONE trailing heredoc with
// a QUOTED delimiter (its body is literal, never expanded) that names no API
// path. What remains may not hold a separator (; & | newline), a backtick, a
// backslash, any `$`, `..` or `%`.
//
// Then a POSITIVE list of curl arguments (Viktor 38943 #1: a denylist missed
// `-sXPUT`, `--requ PUT`, `--conf`, `--nex`, `-o` and a foreign host, because
// curl merges short flags and accepts unique long-option prefixes). Allowed,
// and nothing else: short flags made only of s S f i; -H with a Content-Type,
// `Authorization: Bearer <token>` or X-Agent-Id header; -X POST; --max-time N;
// -d / --data / --data-raw / --data-binary with `@-` (the heredoc) or an inline
// `{...}` JSON literal; and exactly ONE URL, http(s) on localhost or 127.0.0.1,
// with the path exactly /api/schedules/once.
const ONCE_TOKEN_SUBST_RX = /\$\(cat [^\s()$`;|&<>'"]+\/\.dashboard-token\)/g
const ONCE_QUOTED_HEREDOC_RX = /<<-?[ \t]*'([A-Za-z_][A-Za-z0-9_]*)'[ \t]*\n([\s\S]*?)\n\1[ \t]*\n?$/
const ONCE_FORBIDDEN_RX = /[;&|`\n\r%$\\]|\.\./
const ONCE_URL_RX = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/api\/schedules\/once$/
const ONCE_HEADER_RX = /^(?:Content-Type:\s*application\/json|Authorization:\s*Bearer TOKEN|X-Agent-Id:\s*[A-Za-z0-9_-]+)$/i
const ONCE_DATA_FLAGS = new Set(['-d', '--data', '--data-raw', '--data-binary'])

// Shell words of an already-screened command (no $, backslash or backtick left):
// single and double quotes group, nothing else is special. null on an open quote.
function onceShellWords(c) {
  const words = []
  let cur = ''
  let has = false
  let q = null
  for (const ch of c) {
    if (q) { if (ch === q) q = null; else cur += ch; continue }
    if (ch === "'" || ch === '"') { q = ch; has = true; continue }
    if (/\s/.test(ch)) { if (has) { words.push(cur); cur = ''; has = false } continue }
    cur += ch
    has = true
  }
  if (q) return null
  if (has) words.push(cur)
  return words
}

export function onceCommandAllowed(command) {
  let c = String(command ?? '')
  const h = c.match(ONCE_QUOTED_HEREDOC_RX)
  if (h) {
    if (/\/api\//i.test(h[2])) return false
    c = c.slice(0, h.index)
  }
  // A quoted heredoc opener whose body is not in this string (a recipe line).
  c = c.replace(/<<-?[ \t]*'[A-Za-z_][A-Za-z0-9_]*'[ \t]*$/, '')
  c = c.replace(ONCE_TOKEN_SUBST_RX, 'TOKEN').trim()
  if (ONCE_FORBIDDEN_RX.test(c)) return false
  const w = onceShellWords(c)
  if (!w || w[0] !== 'curl') return false
  let urls = 0
  for (let i = 1; i < w.length; i++) {
    const a = w[i]
    if (/^-[sSfi]+$/.test(a)) continue
    if (a === '-H') { if (!ONCE_HEADER_RX.test(w[++i] ?? '')) return false; continue }
    if (a === '-X') { if (w[++i] !== 'POST') return false; continue }
    if (a === '--max-time') { if (!/^\d{1,3}$/.test(w[++i] ?? '')) return false; continue }
    if (ONCE_DATA_FLAGS.has(a)) {
      const v = w[++i] ?? ''
      if (v !== '@-' && !/^\{[^@]*\}$/.test(v)) return false
      continue
    }
    if (ONCE_URL_RX.test(a)) { urls++; continue }
    return false
  }
  return urls === 1
}

// THE EGRESS ALLOWLIST IS A GATE ON THE SUB-AGENT ITSELF (EGRESSSELFEDIT824).
// store/egress-allowlist.json decides which hosts egress-gate.mjs lets through, and it
// was a plain writable file in the sub-agent's own tree: on 2026-08-24 a nested
// sub-agent added a domain to reach it and removed it afterwards. Its legitimate
// writers are the MAIN agent (on the owner's go) and the owner by hand -- neither runs
// this gate (it is wired for sub-agents only), so neither is affected.
//
// Native file tools: denied on the file name AND on the resolved real path, so a
// relative path or a symlink created earlier does not walk past the name check.
// Bash: FAIL-CLOSED. A segment that mentions the file may only be a plain READ
// (cat/grep/jq/...), and an output redirect in it may not point at the file. An
// interpreter (python/node/...), cp/mv/tee/sed/ln/... or anything else that names the
// file is denied, because whether it writes cannot be read off the command string.
//
// What this gate CANNOT see -- a script that builds the path at runtime, a glob that
// does not spell the name -- is written down, not hidden: the dashboard keeps a hash
// baseline of the file and reports every change, whoever made it, by whatever route
// (src/egress-allowlist-baseline.ts). This gate narrows the casual route; that one
// catches the rest after the fact.
const ALLOWLIST_BASENAME = 'egress-allowlist.json'
// The STORE objects, not the concept: the file and its history directory, or a glob that
// starts on the name (egress-allow*, egress-allowlist.*). A plain /egress[-_]?allow/ also
// matched this gate's own source and test names (egress-allowlist-baseline.ts), so no
// sub-agent could run, stage or diff them -- review on #1678.
const ALLOWLIST_MENTION_RX = /egress[-_]?allowlist(?:\.json|\.history)|egress[-_]?allow[\w.]*[*?[]/i
const ALLOWLIST_READERS = new Set([
  'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'jq', 'wc', 'ls', 'stat',
  'file', 'shasum', 'sha256sum', 'md5', 'md5sum', 'diff', 'cmp', 'echo', 'printf',
])
// Output redirects: `>`, `>>`, `>|`, `&>`, `&>>`, `N>`. The target is the next word.
const OUTPUT_REDIRECT_RX = /(?:&>>?|\d*>>?\|?)\s*([^\s;&|<>]+)/g

export function allowlistBashSegmentAllowed(seg) {
  const s = String(seg ?? '').trim()
  if (!ALLOWLIST_MENTION_RX.test(s)) return true
  const words = s.split(/\s+/)
  let i = 0
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++ // leading VAR=x
  const cmd = (words[i] ?? '').replace(/^.*\//, '')
  if (!ALLOWLIST_READERS.has(cmd)) return false
  for (const m of s.matchAll(OUTPUT_REDIRECT_RX)) {
    const target = m[1]
    if (/^&?\d+$/.test(target) || target === '/dev/null') continue // 2>&1, >/dev/null
    if (ALLOWLIST_MENTION_RX.test(target) || /[$`]/.test(target)) return false
  }
  return true
}

// SCHEDDIR1118 (card a74793b8, Klodel 47370; system 47365, first case 42457): the task
// store moved from the one scheduled_tasks.json to a directory per task,
// ~/.claude/scheduled-tasks/<name>/{SKILL.md,task-config.json}, and SCHEDULE_STORE_RX
// never followed: a Write of a SKILL.md, an Edit of a task-config.json, a cp or a python
// open() into it all passed (measured 2026-11-18 on the production gate). The runner
// fires a file-written task with the agent framing (src/web/schedule-trust.ts), but it
// fires it -- so a sub-agent could pace its own future turns by file. Every agent's
// .claude-config/scheduled-tasks is a symlink to the same directory.
//
// The same shape as the egress allowlist above. Native file tools: denied on the path
// text AND on the real path of the nearest existing ancestor (a symlink, a relative path,
// a new task directory). Bash: FAIL-CLOSED. A segment that names the store may only be a
// plain READ, and its output redirect may not point into the store; a `cd` into the
// store makes every later segment of the command count as inside it.
// Not seen, written down: a path built at run time, or a relative path after a cd to
// ~/.claude. The schedule-trust alarm catches those after the fact.
// The repository's own scheduled-tasks/ templates (no .claude in the path) stay free.
const SCHEDULE_DIR_RX = /(?:\.claude(?:-config)?\}?|CLAUDE_CONFIG_DIR(?::?[-=+?][^\s/}]*(?:\/[^\s/}]*)*)?\}?)\/scheduled-tasks(?![\w.-])/i
// What bash resolves before the path is used: quotes, a backslash escape, // and /./ (Viktor 47414 L1); the
// ${CLAUDE_CONFIG_DIR:-x} default form counts too.
export function namesScheduleDir(text) {
  const t = String(text ?? '').replace(/\\(.)/g, '$1').replace(/["']/g, '').replace(/\/(?:\.?\/)+/g, '/')
  return SCHEDULE_DIR_RX.test(t)
}
const SCHEDULE_DIR_READERS = new Set([...ALLOWLIST_READERS, 'ls', 'du', 'find', 'readlink'])
// find can write or run: -delete, -exec*, -ok*, -fprint*, -fls.
const FIND_ACTION_RX = /\s-(?:delete|exec\w*|ok\w*|fprint\w*|fls)\b/i

// Shell grammar words that run nothing themselves; the command after them is judged
// (`do cat x`), or the segment is only a list / a test (`for d in <store>/*`, `[ -d x ]`).
const SHELL_LEAD_RX = /^(?:(?:do|then|else|elif|if|while|until|!|\{|\()\s+)+/
// The fleet's text senders (a message, a card comment, a shared-file line): their
// arguments are text, so naming the store there writes nothing into it.
const TEXT_TOOL_RX = /(?:^|\/)(?:agent-msg|kernel-msg|msg-close|card-comment|shared-append)\.sh$/
// Inside the store (after a cd / for / variable): these write or run code.
const IN_DIR_WRITER_RX = /^(?:cp|mv|tee|sed|dd|ln|touch|mkdir|rm|rmdir|install|rsync|truncate|chmod|chown|patch|ed|ex|vi|vim|nano|perl|ruby|python[\d.]*|node|deno|bun|bash|sh|zsh|osascript|awk|gawk|xargs|env|find|tar|unzip|git)$/
const SHELL_NEUTRAL = new Set(['for', 'done', 'fi', '[', '[[', 'test', 'true', ':', 'select', 'case', 'esac'])

export function scheduleDirBashSegmentAllowed(seg, inDir = false, tainted = false) {
  // `f=$(ls -d <store>/x*)`: the substitution's command is the command
  const s = String(seg ?? '').trim().replace(SHELL_LEAD_RX, '').replace(/^[A-Za-z_][A-Za-z0-9_]*=\$\(\s*/, '')
  if (!s) return true
  const named = namesScheduleDir(s)
  if (!inDir && !tainted && !named) return true
  // A substitution's command is a command too, also inside double quotes (masked for the split) (Viktor 47414 M1)
  for (const m of s.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) {
    const inner = (m[1] ?? m[2] ?? '').trim()
    if (inner && !scheduleDirBashSegmentAllowed(inner, inDir, true)) return false
  }
  const words = s.split(/\s+/)
  let i = 0
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++ // leading VAR=x
  if (i >= words.length && !/\$\(|`/.test(s)) return true // a bare assignment runs nothing (it may carry the store, see below)
  let cmd = (words[i] ?? '').replace(/^.*\//, '')
  if (cmd === 'cd' || cmd === 'pushd' || cmd === 'popd') return true
  if (SHELL_NEUTRAL.has(cmd)) cmd = 'echo' // judged on its redirects below
  // Carried in (cd / for / variable) but not naming the store: an unrelated command
  // (curl to the dashboard, git elsewhere) is not denied blind; a writer, an
  // interpreter or a redirect is.
  if ((inDir || tainted) && !named && !TEXT_TOOL_RX.test(cmd) && !(/^(?:ba)?sh$/.test(cmd) && TEXT_TOOL_RX.test(words[i + 1] ?? ''))) {
    // An ALLOWLIST, not a writer list: command cp, \cp, "cp", nohup, ditto, wget all write (Viktor 47414 M2)
    let ok = SCHEDULE_DIR_READERS.has(cmd) || cmd === 'echo'
    // pure text filters (they print to stdout; sort -o and a second uniq operand write a file)
    if (/^(?:cut|tr|nl|basename|dirname|realpath|column|true|test|\[)$/.test(cmd)) ok = true
    if (cmd === 'sort') ok = !words.some((w) => /^['"]?(?:-[A-Za-z]*o|--output)/.test(w))
    // a lone '-' is stdin, an operand: uniq - out writes out
    if (cmd === 'uniq') ok = words.slice(i + 1).filter((w) => w === '-' || !w.startsWith('-')).length <= 1
    if (cmd === 'git') {
      let sub = ''
      for (let k = i + 1; k < words.length; k++) {
        if (/^(?:-C|-c|--git-dir|--work-tree|--namespace)$/.test(words[k])) { k++; continue }
        if (!words[k].startsWith('-')) { sub = words[k]; break }
      }
      ok = GIT_READONLY_SUBCOMMANDS.has(sub) && !words.some((w) => /^['"]?--out/i.test(w))
    }
    if (cmd === 'curl') ok = !/\s(?:-[A-Za-z]*[oOcD]\b|--(?:output|output-dir|remote-name|remote-name-all|dump-header|cookie-jar|trace|trace-ascii|stderr|etag-save|hsts|alt-svc)\b)/.test(s)
    if (cmd === 'find' && FIND_ACTION_RX.test(s)) ok = false
    if (!ok) return false
    for (const m of s.matchAll(OUTPUT_REDIRECT_RX)) {
      const t = m[1]
      if (/^&?\d+$/.test(t) || t === '/dev/null') continue
      if (inDir || /[$`]/.test(t) || namesScheduleDir(t)) return false
    }
    return true
  }
  // The path as TEXT: a message (`bash .../agent-msg.sh ... "<text>"`) or a read-only
  // git subcommand over source that names it (the same exemptions as the screening rule).
  if (/^(?:ba)?sh$/.test(cmd) && TEXT_TOOL_RX.test(words[i + 1] ?? '')) cmd = 'agent-msg.sh'
  if (TEXT_TOOL_RX.test(cmd)) cmd = 'agent-msg.sh'
  if (cmd === 'git' && !inDir) {
    const sub = words.slice(i + 1).find((w) => !w.startsWith('-'))
    if (!GIT_READONLY_SUBCOMMANDS.has(sub ?? '')) return false
    if (words.some((w) => /^['"]?--out/i.test(w))) return false // `git diff --output=<file>` writes
    cmd = 'cat' // judged on its redirects below like any reader
  }
  if (cmd === 'agent-msg.sh' && !inDir) cmd = 'echo'
  if (!SCHEDULE_DIR_READERS.has(cmd)) return false
  if (cmd === 'find' && FIND_ACTION_RX.test(s)) return false
  for (const m of s.matchAll(OUTPUT_REDIRECT_RX)) {
    const target = m[1]
    if (/^&?\d+$/.test(target) || target === '/dev/null') continue // 2>&1, >/dev/null
    // inside the store a relative target lands in it too
    if (inDir || namesScheduleDir(target) || /[$`]/.test(target)) return false
  }
  return true
}

// Split on the real separators only: their positions come from maskInertLiterals (which
// keeps the length), the TEXT from the command, so a quoted path stays visible while a
// `;` or `|` inside a quoted grep pattern or message no longer cuts a fake segment.
// Unparseable quoting falls back to the naive split (more segments, more scanning).
// A text sender's heredoc body (`bash .../kernel-msg.sh klodel - <<'MSG'`) is the message:
// blanked to the same length, so naming the store in a message is no write. Only a QUOTED
// tag (the shell expands nothing in it) on a line whose command is a text sender.
export function blankTextToolHeredocs(command) {
  return String(command ?? '').replace(
    /(<<-?\s*(['"])([A-Za-z_][A-Za-z0-9_]*)\2)([\s\S]*?)(^\s*\3\s*$)/gm,
    (full, open, _q, _tag, body, close, offset, string) => {
      // the command that owns the redirect: after the last separator on the opener line
      const line = string.slice(string.lastIndexOf('\n', offset - 1) + 1, offset).split(/[;&|(]/).pop()
      const lead = line.trim().replace(SHELL_LEAD_RX, '').split(/\s+/)
      const first = (lead[0] ?? '').replace(/^.*\//, '')
      const owner = /^(?:ba)?sh$/.test(first) ? (lead[1] ?? '') : first
      if (!TEXT_TOOL_RX.test(owner)) return full
      const nl = body.indexOf('\n')
      // the rest of the opener line is shell and stays; line breaks stay, so the tag line still closes it
      return open + body.slice(0, nl + 1) + body.slice(nl + 1).replace(/[^\n]/g, ' ') + close
    },
  )
}

export function splitSegmentsKeepQuotes(command) {
  const src = blankTextToolHeredocs(String(command ?? '')).replace(/\\\r?\n/g, ' ')
  const m = maskInertLiterals(src)
  if (m == null || m.length !== src.length) return splitSegments(src)
  const out = []
  let start = 0
  for (let i = 0; i < m.length; i++) {
    const two = m.slice(i, i + 2)
    if (two === '&&' || two === '||') { out.push(src.slice(start, i)); start = i + 2; i++; continue }
    if (m[i] === ';' || m[i] === '&' || m[i] === '|' || m[i] === '\n' || m[i] === '`' || m[i] === ')') { out.push(src.slice(start, i)); start = i + 1; continue }
    if (two === '$(' || two === '<(' || two === '>(') { out.push(src.slice(start, i)); start = i + 2; i++ }
  }
  out.push(src.slice(start))
  return out.map((x) => x.trim())
}

// A segment that names the store other than as a text sender's text.
function segmentNamesStoreAsPath(x) {
  return namesScheduleDir(x) && !TEXT_TOOL_RX.test(x.split(/\s+/).find((w) => !/^(?:ba)?sh$/.test(w)) ?? '')
}

// Does a segment carry the store into the rest of the command? A `cd` / `pushd` into it,
// a `for` over it, or a variable set from it (`f=$(ls -d <store>/x*)`): a later
// `cp a $d/SKILL.md` no longer spells the path.
export function segmentEntersScheduleDir(seg) {
  const s = String(seg ?? '').trim().replace(SHELL_LEAD_RX, '')
  return /^(?:cd\s|pushd\s|for\s|[A-Za-z_][A-Za-z0-9_]*=)/.test(s) && namesScheduleDir(s)
}

// Viktor 47811 L1 (card 291bd837): the store named RELATIVELY. A bare `scheduled-tasks` path segment names the
// store when the command runs where that relative path IS the store: the cwd's scheduled-tasks resolves to it
// (~/.claude, or an agent's .claude-config whose scheduled-tasks is a symlink to it), or the text names a .claude
// directory (`cd ~/.claude && find scheduled-tasks ... | xargs sed -i`). Then the bare word is anchored to
// `.claude/scheduled-tasks` and the rules above judge it like the spelled-out path. The repository's own
// scheduled-tasks/ templates and a `grep scheduled-tasks notes.md` elsewhere stay unnamed.
// Viktor 48057 LOW (card 62d0caef): a `../` prefix counts too (`cd ~/.claude/skills && cp x ../scheduled-tasks/...`),
// CLAUDE_CONFIG_DIR is a .claude mention (`cd "$CLAUDE_CONFIG_DIR"`, a sub-agent's natural spelling), and a
// here-string (`<<<`) opens no heredoc, so it does not blank the lines after it.
const BARE_SCHEDULE_DIR_RX = /(^|[\s=(<>|;&:"'])(?:\.\.?\/)*scheduled-tasks(?![\w.-])/gi
// CLAUDE_CONFIG_DIR only as a variable ($X, ${X}): the bare name in prose (a verdict text naming the rows, 2026-11-19
// replay: 1 of 66973 calls) is no directory.
const CLAUDE_DIR_MENTION_RX = /(?:\.claude(?:-config)?|\$\{?CLAUDE_CONFIG_DIR\}?)(?=$|[\s/;&|),'"])/i
// The .claude mention counts in the SHELL text only: a heredoc body is data (2026-11-19 replay: Viktor writing gate
// probe rows that spell `cd ~/.claude && find scheduled-tasks ...` into a file, 3 of 66632 calls). A cwd or a
// shell-level `cd ~/.claude` still anchors a bare word inside an interpreter's heredoc.
export function blankHeredocBodies(command) {
  const lines = String(command ?? '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    for (const m of lines[i].matchAll(/(?<!<)<<(?!<)-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g)) {
      while (++i < lines.length && lines[i].trim() !== m[2]) lines[i] = ''
    }
  }
  return lines.join('\n')
}
export function anchorBareScheduleDir(command, opts = {}) {
  const s = String(command ?? '')
  BARE_SCHEDULE_DIR_RX.lastIndex = 0
  if (!BARE_SCHEDULE_DIR_RX.test(s)) return s
  let rel = CLAUDE_DIR_MENTION_RX.test(blankHeredocBodies(s).replace(/\\(.)/g, '$1'))
  if (!rel && opts.cwd) {
    // each match with its own ./ ../ prefix: from a cwd of ~/.claude/skills, ../scheduled-tasks is the store
    const store = realViaAncestor(resolve(scheduleDirOf(opts))).toLowerCase()
    BARE_SCHEDULE_DIR_RX.lastIndex = 0      // matchAll starts at the global regex's lastIndex, which test() moved
    for (const m of s.matchAll(BARE_SCHEDULE_DIR_RX)) {
      if (realViaAncestor(resolve(opts.cwd, m[0].slice(m[1].length))).toLowerCase() === store) { rel = true; break }
    }
  }
  return rel ? s.replace(BARE_SCHEDULE_DIR_RX, '$1.claude/scheduled-tasks') : s
}

// The real path of `p`, resolving the nearest existing ancestor (a new file or a new task
// directory does not exist yet, but its parent's symlink still counts).
function realViaAncestor(p) {
  let head = p
  const rest = []
  for (let n = 0; n < 64; n++) {
    try { return join(realpathSync(head), ...rest.reverse()) } catch { /* climb */ }
    const up = dirname(head)
    if (up === head) break
    rest.push(basename(head))
    head = up
  }
  return p
}

// The task store this install's runner reads: opts.scheduleDir (tests), else <home>/.claude/scheduled-tasks.
export function scheduleDirOf(opts = {}) {
  return opts.scheduleDir ?? join(opts.home ?? homedir(), '.claude', 'scheduled-tasks')
}

// Does a native file-tool call write into the task store? `scheduleDir` is the real
// store; tests pass a tmp one. Compared case-insensitively (APFS).
export function fileToolTargetsScheduleDir(toolInput, scheduleDir, cwd = process.cwd()) {
  const raw = String(toolInput?.file_path ?? toolInput?.notebook_path ?? '')
  if (!raw) return false
  if (SCHEDULE_DIR_RX.test(raw)) return true
  const real = realViaAncestor(resolve(cwd, expandHome(raw))).toLowerCase()
  const root = realViaAncestor(resolve(scheduleDir)).toLowerCase()
  return real === root || real.startsWith(root + '/')
}

// IMAGESAFETY1020 (card 1a4fe725, Viktor 9018 F3): generated images wait in an
// `_unscreened/` directory until scripts/image-safety/check.py screens them, and a
// flagged one goes to `_quarantine/` with mode 000. Mode 000 is no boundary -- every
// agent runs as the same uid and could chmod it back -- so this gate is the layer
// that keeps an agent from opening one by accident: whatever an agent reads also
// leaves for the model provider.
//   - Case-insensitive, because APFS is: `_Quarantine/a.png` opens the same file
//     (review B2).
//   - Bash and file-tool paths match the directory as a bare TOKEN too, not only
//     with a slash: `cd _unscreened`, `cp -R _unscreened /tmp`, `chmod -R 755
//     _quarantine` all reach the files (review B3). The price is a false deny on a
//     plain `grep _quarantine x.py`; read-only git subcommands are exempt (agents/
//     is git-ignored, so git never reads the images), `git add` is not.
//   - MCP tools match only path-like forms (with a slash, also %-decoded), so a
//     channel message that merely names the directory still goes out.
//   - Listing names (ls, du) is allowed: names carry only the prompt name and seed.
//     So is printing a name as text (echo, printf, the fleet's agent-msg.sh), so a
//     report or a message can say where a file went (Pulzus 9266). None of them
//     may feed a file in: a command substitution or an input redirect in the
//     segment denies (`ls $(cat <dir>/a.png)` printed the bytes in the ls error).
//     The generator and mkdir may write INTO _unscreened/ (new images belong there).
// SCREENING_DIRS must equal SCREENING_DIRS in scripts/image-safety/check.py (the
// sweep skips exactly these); a test compares the two. panna-elvetett/ and
// visszavonva/ are Mira's reject dirs from before the screen (Viktor F5).
const SCREENING_DIR_NAMES = ['_quarantine', '_unscreened', 'panna-elvetett', 'visszavonva', 'quarantine-meta']
const dirAlt = (names) => names.map((n) => n.replace(/[-]/g, '\\-')).join('|')
const tokenRx = (names) => new RegExp(String.raw`(?:^|[\s'"=:(/])(?:${dirAlt(names)})(?=[\/\s'")]|$)`, 'i')
const SCREENING_TOKEN_RX = tokenRx(SCREENING_DIR_NAMES)
const OTHER_SCREENING_TOKEN_RX = tokenRx(SCREENING_DIR_NAMES.filter((n) => n !== '_unscreened'))
const SCREENING_PATH_RX = new RegExp(String.raw`\/(?:${dirAlt(SCREENING_DIR_NAMES)})(?=[\/\s'"]|$)|(?:^|[\s'"=:(])(?:${dirAlt(SCREENING_DIR_NAMES)})\/`, 'i')
const SCREENING_LISTERS = new Set(['ls', 'du', 'echo', 'printf', 'agent-msg.sh'])
const UNSCREENED_WRITERS_RX = /^(?:mkdir|mflux-generate[\w-]*)$/
const GIT_READONLY_SUBCOMMANDS = new Set(['grep', 'log', 'diff', 'show', 'status', 'blame'])
// `git diff --no-index --text` and `git grep --no-index -a` print the raw bytes of
// files outside the repo (review L4), so the exemption ends at these flags. Long
// options match by prefix, because git's option parser takes abbreviations
// (`--no-ind`, `--tex`, and `--bi` already resolves to --binary, review L5); a
// short cluster with `a` covers `-a` and `-Ia`.
const GIT_RAW_BYTES_FLAG_RX = /^(?:--(?:no-i|tex|bi)|-[A-Za-z0-9]*a)/
const SCREENING_PATH_FIELDS = {
  Read: ['file_path'], Write: ['file_path'], Edit: ['file_path'], MultiEdit: ['file_path'],
  NotebookEdit: ['notebook_path'], Grep: ['path', 'glob'], Glob: ['pattern', 'path'],
}

function withDecoded(text) {
  try { return `${text}\n${decodeURIComponent(text)}` } catch { return text } // %5F_quarantine (review I1)
}

export function screeningFileToolDenied(toolName, toolInput) {
  const fields = SCREENING_PATH_FIELDS[toolName]
  if (!fields) return false
  return fields.some((f) => SCREENING_TOKEN_RX.test(withDecoded(String(toolInput?.[f] ?? ''))))
}

export function screeningPathMentioned(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  return SCREENING_PATH_RX.test(withDecoded(text).replace(/\\\//g, '/'))
}

// Viktor #5144 B2: `echo <dir>/a.png | xargs cat` reads the file the name
// printer named (and `ls <dir> | xargs cat` already did). A stage that names a
// screening dir may pipe only into filters that treat stdin as text. awk is
// out (getline reads a named file), and so is any --files0-from/--files-from.
// A substitution in a filter stage runs a command on the piped names (Viktor
// #5179 P4: `echo <dir>/a.png | cat $(cat)` opens the file), so it is out too.
const SCREENING_STAGE_SUBST_RX = /\$\(|`|[<>]\(/
const SCREENING_TEXT_FILTERS = new Set(['grep', 'egrep', 'fgrep', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'tr', 'nl', 'column', 'cat'])

export function screeningPipesAllowed(command) {
  const s = String(command ?? '')
    .replace(/\\\r?\n/g, ' ')
    .replace(/\|&/g, '|') // bash |& is a pipe too
    .replace(/\d*[<>]&(?:\d+|-)/g, ' ') // 2>&1, >&2: not separators
    .replace(/&>>?/g, '>')
  for (const pipeline of s.split(/&&|\|\||[;&]|\r?\n/)) {
    const stages = pipeline.split('|')
    const first = stages.findIndex((st) => SCREENING_TOKEN_RX.test(st))
    if (first === -1) continue
    for (const st of stages.slice(first + 1)) {
      const words = st.trim().split(/\s+/)
      let i = 0
      while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++
      const cmd = (words[i] ?? '').replace(/^.*\//, '')
      if (!SCREENING_TEXT_FILTERS.has(cmd) || /files0?-from/.test(st) || SCREENING_STAGE_SUBST_RX.test(st)) return false
    }
  }
  return true
}

// SCREENINGPROSE1114 (card 87aeff67, Klodel 42354): Mira's two old reject dirs are named with ordinary
// Hungarian words (visszavonva = "withdrawn"), so a message, a grep pattern or a card title that merely says
// the word stopped the whole Bash call (measured 11-11 twice, 11-13). Only for these two names, and only for
// the per-segment rule, a PROSE occurrence is blanked. Quotes are paired the way the shell pairs them
// (scanProseLiterals: backslash, `#` comment, '..', "..", and no blanking at all for $'..' / $".." or an
// unterminated quote; Viktor 42377 MEDIUM 1: a comment with an apostrophe shifted a regex pairing and let a
// bare `cp -R <word>` through). Only a literal of a command known to carry it as DATA is blanked (an allowlist,
// Viktor 42377 LOW 2; proseLiteralKind):
//   - 'text': the grep family, curl, gh, jq, read-only git (no -c / --config), a script operand -- inside a
//     MULTI-WORD literal, not touching a slash, a quote, a letter or a dash, and not an assignment value;
//   - 'code': the inline code of python/node -c/-e/-p, by the IMAGESAFETYPROSE1110 rule for code bodies: no
//     exec primitive (BODY_EXEC_RX) and no path form or exactly quoted token anywhere in the code.
// The bare rule stays (review B3) for: the underscore dirs and quarantine-meta; every other command; a path
// form; an exactly quoted single word ('visszavonva' is a path argument); and the WHOLE command when something
// can turn a string back into words or code: $( ` <( >( outside single quotes, an array literal or a ${X:-..}
// default, xargs, parallel, eval, for, select, read, while, until, mapfile, readarray, trap, set --,
// find -exec/-ok, awk, ssh, watch, and another interpreter's inline code (sh/bash/zsh/csh/tcsh/fish/busybox,
// ruby/perl/php/osascript/lua/tclsh/deno/bun -c/-e/-E/-r). The pipe rule and the sh -c / eval recursion keep
// reading the unblanked text, so `echo 'a visszavonva' | xargs cp` still denies.
// Residual, by design an accident layer like the rest: a script run with the prose as an argument
// (`bash x.sh 'a visszavonva'`) is not followed into the script.
const PROSE_WORD_DIR_NAMES = ['visszavonva', 'panna-elvetett']
const PROSE_WORD_ANY_RX = new RegExp(dirAlt(PROSE_WORD_DIR_NAMES), 'i')
const PROSE_WORD_RX = new RegExp(String.raw`(?<![\/'"\x60\w-])(?:${dirAlt(PROSE_WORD_DIR_NAMES)})(?![\/'"\x60\w-])`, 'gi')
const PROSE_CODE_WORD_RX = new RegExp(String.raw`(?<![\/\w-])(?:${dirAlt(PROSE_WORD_DIR_NAMES)})(?![\/\w-])`, 'gi')
const PROSE_SUBST_RX = /\$\(|`|[<>]\(/
// An array literal (`A=('a x')`) and a `${X:-'a x'}` style default both hand a quoted string to a later unquoted use.
const PROSE_EXPANSION_RX = /=\(|\$\{[^}]*[-=+?]/
const PROSE_RESPLIT_RX = new RegExp(
  String.raw`(?:^|[\s;&|(])(?:\S{0,100}\/)?(?:xargs|parallel|eval|for|select|read|while|until|mapfile|readarray|awk|gawk|mawk|nawk|ssh|watch|trap)(?=[\s;&|)]|$)` +
  String.raw`|(?:^|[\s;&|(])set\s+--|(?:^|\s)-(?:exec|execdir|ok|okdir)(?=\s|$)` +
  String.raw`|(?:^|[\s;&|(])(?:\S{0,100}\/)?(?:ruby|perl|php|osascript|lua|tclsh|deno|bun|(?:ba|z|da|k|c|tc|fi)?sh|busybox)\s+(?:\S+\s+){0,6}?-[A-Za-z]*[ceEr]\b`,
)
const PROSE_SCRIPT_EXT_RX = /\.(?:sh|mjs|cjs|js|ts|py)$/
const PROSE_TEXT_CMD_RX = /^(?:grep|egrep|fgrep|rg|ag|curl|gh|jq)$/
const PROSE_GIT_TEXT_SUBS = new Set(['log', 'grep', 'show', 'commit', 'tag', 'notes', 'diff', 'blame', 'status'])
const PROSE_CODE_CMD_RX = /^(?:python[0-9.]*|node|nodejs)$/
const PROSE_PASS_WORDS = new Set(['env', 'time', 'nice', 'nohup', 'command', 'exec', '-i'])

// The shell's own pairing of quotes: a backslash escapes, a `#` at a word start opens a comment, '..' is literal,
// ".." honours backslash. $'..' / $".." (ANSI-C, locale) and an unterminated quote make the pairing ambiguous
// -> null, and the caller blanks nothing. Each literal also carries the command it belongs to (first word of its
// segment, after env/VAR= prefixes), the token just before it and whether a script operand came earlier.
function scanProseLiterals(s) {
  const out = []
  const n = s.length
  let tokens = []
  let cur = ''
  let scriptSeen = false
  const endWord = () => {
    if (cur === '') return
    tokens.push(cur)
    if (PROSE_SCRIPT_EXT_RX.test(cur)) scriptSeen = true
    cur = ''
  }
  let i = 0
  while (i < n) {
    const c = s[i]
    if (c === '\\') { cur += s.slice(i, i + 2); i += 2; continue }
    if (c === '#' && cur === '' && (i === 0 || /[\s;&|(]/.test(s[i - 1]))) {
      const nl = s.indexOf('\n', i)
      if (nl === -1) break
      i = nl
      continue
    }
    if (c === '$' && (s[i + 1] === "'" || s[i + 1] === '"')) return null
    if (c === "'" || c === '"') {
      let j
      if (c === "'") {
        j = s.indexOf("'", i + 1)
        if (j === -1) return null
      } else {
        j = i + 1
        while (j < n && s[j] !== '"') j += s[j] === '\\' ? 2 : 1
        if (j >= n) return null
      }
      let k = 0
      while (k < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[k]) || PROSE_PASS_WORDS.has(tokens[k]))) k++
      out.push({
        start: i, end: j, q: c,
        cmd: (tokens[k] ?? '').replace(/^.*\//, ''),
        prev: cur === '' ? (tokens[tokens.length - 1] ?? '') : '',
        scriptSeen,
        tokens: tokens.length,
        git: tokens[k] === 'git' ? tokens.slice(k + 1) : null,
      })
      cur += '\u0001'
      i = j + 1
      continue
    }
    if (c === ' ' || c === '\t') { endWord(); i++; continue }
    if (c === '\n' || c === ';' || c === '&' || c === '|' || c === '(' || c === ')') {
      endWord(); tokens = []; scriptSeen = false; i++; continue
    }
    cur += c
    i++
  }
  return out
}

// What the literal is: 'text' (a program that takes it as data: grep family, curl, gh, jq, read-only git, a script
// operand), 'code' (python/node inline code), or null (anything else: the bare rule stays).
function proseLiteralKind(L) {
  const { cmd } = L
  if (PROSE_TEXT_CMD_RX.test(cmd)) return 'text'
  if (L.git) {
    const sub = L.git.find((w) => !w.startsWith('-'))
    return PROSE_GIT_TEXT_SUBS.has(sub ?? '') && !L.git.some((w) => w === '-c' || w.startsWith('--config') || w.startsWith('-c')) ? 'text' : null
  }
  if (PROSE_CODE_CMD_RX.test(cmd) && /^-[A-Za-z]*[cep]$/.test(L.prev)) return 'code'
  if (L.scriptSeen && (PROSE_CODE_CMD_RX.test(cmd) || /^(?:ba|z|da)?sh$/.test(cmd) || PROSE_SCRIPT_EXT_RX.test(cmd))) return 'text'
  if (PROSE_SCRIPT_EXT_RX.test(cmd)) return 'text'
  return null
}

export function blankScreeningProseWords(text) {
  const s = String(text ?? '')
  if (!PROSE_WORD_ANY_RX.test(s)) return s
  const lits = scanProseLiterals(s)
  if (!lits) return s
  let outside = ''
  let emptied = ''
  let last = 0
  for (const L of lits) {
    outside += s.slice(last, L.start) + (L.q === "'" ? "''" : s.slice(L.start, L.end + 1))
    emptied += s.slice(last, L.start) + "''"
    last = L.end + 1
  }
  outside += s.slice(last)
  emptied += s.slice(last)
  if (PROSE_SUBST_RX.test(outside) || PROSE_EXPANSION_RX.test(emptied)) return s
  if (PROSE_RESPLIT_RX.test(emptied)) return s
  // A heredoc body an interpreter runs is still in the text here; its rule is IMAGESAFETYPROSE1110 (and the
  // bare rule for ruby/perl/php), so nothing in such a command is blanked.
  for (const m of s.matchAll(/<<-?\s*['"]?[A-Za-z_][A-Za-z0-9_]*/g)) {
    if (heredocOwnerRunsBody(s.slice(0, m.index), { screening: true })) return s
  }
  let res = ''
  last = 0
  for (const L of lits) {
    const q = s.slice(L.start, L.end + 1)
    const body = q.slice(1, -1)
    const kind = proseLiteralKind(L)
    let rep = q
    if (kind === 'code') {
      if (!(BODY_EXEC_RX.test(body) || bodyNamesScreening(body))) rep = q[0] + body.replace(PROSE_CODE_WORD_RX, 'x') + q[q.length - 1]
    } else if (kind === 'text') {
      // a single word is a path argument; X='...' / --opt='...' splits again at $X
      if (/\s/.test(body.trim()) && !(L.start > 0 && s[L.start - 1] === '=')) rep = q[0] + body.replace(PROSE_WORD_RX, 'x') + q[q.length - 1]
    }
    res += s.slice(last, L.start) + rep
    last = L.end + 1
  }
  return res + s.slice(last)
}

export function screeningBashSegmentAllowed(seg) {
  const s = String(seg ?? '').trim()
  if (!SCREENING_TOKEN_RX.test(s)) return true
  const words = s.split(/\s+/)
  let i = 0
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++ // leading VAR=x
  let cmd = (words[i] ?? '').replace(/^.*\//, '')
  // `bash /path/agent-msg.sh ...`: the helper is the command, bash only runs it
  if (/^(?:ba)?sh$/.test(cmd) && /(?:^|\/)agent-msg\.sh$/.test(words[i + 1] ?? '')) cmd = 'agent-msg.sh'
  // a writer into _unscreened/ is fine as long as no other screening dir is named
  if (UNSCREENED_WRITERS_RX.test(cmd) && !OTHER_SCREENING_TOKEN_RX.test(s)) return true
  if (cmd === 'git') {
    const args = words.slice(i + 1)
    const sub = args.find((w) => !w.startsWith('-'))
    if (args.some((w) => GIT_RAW_BYTES_FLAG_RX.test(w.replace(/^['"]/, '')))) return false
    return GIT_READONLY_SUBCOMMANDS.has(sub ?? '')
  }
  if (!SCREENING_LISTERS.has(cmd)) return false
  if (/\$\(|`|<\(|(?:^|[^<])<(?!<)/.test(s)) return false // feeds content in
  // `ls x > _quarantine/y` writes into it; `ls` piping into a reader is split
  // into its own segment and judged there.
  for (const m of s.matchAll(OUTPUT_REDIRECT_RX)) {
    if (SCREENING_TOKEN_RX.test(' ' + m[1])) return false
  }
  return true
}

function expandHome(p) {
  return p.startsWith('~/') ? join(homedir(), p.slice(2)) : p
}
function realOrSelf(p) {
  try { return realpathSync(p) } catch { return p }
}

// Does a native file-tool call target the allowlist? `allowlistPath` is the real file
// this install's egress-gate reads; tests pass a tmp one.
export function fileToolTargetsAllowlist(toolInput, allowlistPath = DEFAULT_ALLOWLIST_PATH, cwd = process.cwd()) {
  const raw = String(toolInput?.file_path ?? toolInput?.notebook_path ?? '')
  if (!raw) return false
  if (basename(raw).toLowerCase() === ALLOWLIST_BASENAME) return true
  const abs = resolve(cwd, expandHome(raw))
  return realOrSelf(abs) === realOrSelf(allowlistPath)
}

// Split a compound command into individual simple commands, so a token in one
// segment cannot trip a check anchored in another (e.g. `cat store && cp a b`).
// Line-continuations (backslash-newline) are collapsed FIRST so a single command
// continued across lines stays ONE segment (this is what keeps the
// tmux\<newline>send-keys vector closed); only real separators split.
//
// KNOWN LIMITATIONS (accepted, defense-in-depth -- the runtime tool-deny is the
// primary guard, this Bash hook is a second layer; a sub-agent is not adversarial
// to its own gate, it just must not casually self-pace):
//   - Not quote-aware: a separator INSIDE quotes (e.g. a commit message
//     `git commit -m "fix; crontab -r"`) splits and could false-deny. Rare
//     enough (the quoted ; must be immediately followed by a blocked binary at a
//     segment start) that a full shell-tokenizer is not warranted here.
//   - A $(...) or backtick substitution that assigns a scheduler result
//     (`X=$(crontab -)`, `X=`crontab -``) is caught by SCHEDULER_RX's boundary
//     anchor, which now includes both `(` and the backtick.
export function splitSegments(command) {
  return String(command ?? '')
    .replace(/\\\r?\n/g, ' ')
    .split(/&&|\|\||[;&|]|\r?\n/)
    // trim so a leading-separator segment (" at now") anchors at ^ correctly
    .map((s) => s.trim())
}

// Split like splitSegments, but ONLY on separators the shell would actually
// treat as separators -- never on one that sits inside a quoted string or a
// heredoc body. Returns null when the quoting cannot be resolved with
// confidence, and every caller must then fall back to the naive splitter.
//
// WHY THIS EXISTS (measured 2026-08-05, five denials in one morning -- three
// mine, two taric's): splitSegments is not quote-aware, so PROSE can manufacture
// a command position that never existed. All five denials had the same cause: a
// grep pattern quoted inside an inter-agent message,
//   Minta: stop.sh <bar> launchctl <bar> com.janna.dashboard
// The `<bar>` split it, the middle piece trimmed down to the bare word
// `launchctl`, and SCHEDULER_RX's end-of-segment branch reads a bare `launchctl`
// as a real (interactive) invocation -- correctly, for a real command line.
// Nothing was scheduled; five messages simply never went out. From outside, a
// hard-gate denial is indistinguishable from an agent that stayed silent.
//
// The route decided it: the SAME text passes as `curl -d '<json>'` (the payload
// is blanked by stripDataPayloads) and is denied when sent from a python
// heredoc, which has no -d argument to blank. Choosing how to send a message
// had quietly become a security decision. stripDataPayloads' own comment names
// this false-positive class as its target -- it is implemented for exactly one
// route, so the gap is unfinished work, not an oversight.
//
// SCOPE, and this is the part that matters: the result feeds ONLY the anchored
// scheduler check. The unanchored patterns (tmux+send-keys, nohup+claude,
// claude+/loop) keep scanning naive segments, quoted regions included, because
// they do NOT depend on a command position that prose can fake -- and because
// measurement showed the naive scan is what catches a real
// `subprocess.run(['tmux','send-keys',...])` hidden in a heredoc body. Handing
// them quote-aware segments would have removed the detection of the very
// incident vector this gate was built for, under the banner of a structural fix.
//
// FAIL-CLOSED in three places, because "could not parse" must mean "scan more",
// never "scan less":
//   - unterminated quote or heredoc -> null (caller uses the naive split)
//   - a double-quoted region containing $(...) or a backtick -> null; the shell
//     runs what is inside, so a `;` in there IS a real separator
//   - a heredoc with an UNQUOTED tag whose body contains $(...) or a backtick
//     -> null, same reason (an unquoted tag expands the body)
// NOTE ON THE SHAPE OF THIS FIX. The first attempt made the SEGMENTER
// quote-aware and left the regexes alone. It failed one corpus case:
//   echo 'grep: foo <bar> crontab <bar> bar'
// stayed denied, because SCHEDULER_RX carries its OWN boundary anchor
// (SCHED_BOUNDARY includes the bar), so it re-finds a command position INSIDE a
// segment. Keeping the quoted text in the segment at all was the mistake. The
// `launchctl` cases passed only by luck -- LAUNCHCTL_SUBCOMMAND's lookahead
// happened to reject the following bar. So the primitive is not "split more
// carefully", it is "the inert text must not be there": mask it out, then let
// the existing splitter and regexes run unchanged on what remains.
export function maskInertLiterals(command) {
  const src = String(command ?? '').replace(/\\\r?\n/g, ' ')
  let cur = ''
  let i = 0

  // Inert regions collapse to spaces: the text is gone, and with it every
  // separator inside it -- which is precisely what prose was faking.
  const blank = (s) => ' '.repeat(s.length)

  while (i < src.length) {
    const c = src[i]

    // backslash escape outside quotes: consumes the next character
    if (c === '\\' && i + 1 < src.length) { cur += src.slice(i, i + 2); i += 2; continue }

    // heredoc: <<TAG / <<-TAG / <<'TAG' / <<"TAG"
    const here = /^<<-?\s*(?:'([^']*)'|"([^"]*)"|([A-Za-z_]\w*))/.exec(src.slice(i))
    if (here) {
      const tag = here[1] ?? here[2] ?? here[3]
      const quotedTag = here[1] != null || here[2] != null
      cur += here[0]
      i += here[0].length
      // the body starts after the rest of THIS line
      const nl = src.indexOf('\n', i)
      if (nl === -1) return null // heredoc announced but no body -> cannot resolve
      cur += src.slice(i, nl + 1)
      i = nl + 1
      // find the terminator line (leading tabs allowed for <<-)
      const endRx = new RegExp(`^[ \\t]*${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*$`, 'm')
      const rel = endRx.exec(src.slice(i))
      if (!rel) return null // unterminated heredoc
      const body = src.slice(i, i + rel.index)
      if (!quotedTag && /\$\(|`/.test(body)) return null // unquoted tag expands the body
      cur += blank(body) + rel[0]
      i += rel.index + rel[0].length
      continue
    }

    if (c === "'") { // literal until the next ' -- a backslash is NOT special here
      const end = src.indexOf("'", i + 1)
      if (end === -1) return null
      cur += blank(src.slice(i, end + 1)); i = end + 1; continue
    }

    if (c === '$' && src[i + 1] === "'") { // ANSI-C: \' does escape
      let j = i + 2
      while (j < src.length && src[j] !== "'") { j += src[j] === '\\' ? 2 : 1 }
      if (j >= src.length) return null
      cur += blank(src.slice(i, j + 1)); i = j + 1; continue
    }

    if (c === '"') {
      let j = i + 1
      while (j < src.length && src[j] !== '"') { j += src[j] === '\\' ? 2 : 1 }
      if (j >= src.length) return null
      const inner = src.slice(i + 1, j)
      if (/\$\(|`/.test(inner)) return null // may run a command -> not inert
      cur += blank(src.slice(i, j + 1)); i = j + 1; continue
    }

    cur += c; i++
  }
  return cur
}

// Blank out curl/HTTP DATA-PAYLOAD arguments before self-pace matching. A -d /
// --data body is data sent over the wire, NEVER a shell invocation, so a trigger
// token that only appears INSIDE the payload must not false-deny. The classic
// false-positive: an /api/messages inter-agent dispatch (a legit peer message in
// a green, operator-authorised review-loop) whose JSON body happens to mention
// "/api/schedules", "tmux send-keys", "scheduled_tasks.json" or "/loop" -- pure
// text, not an invocation. Only PROVABLY-LITERAL payloads are stripped:
// single-quoted '...', ANSI-C $'...', and double-quoted "..." WITHOUT
// $(...)/backtick. A payload that can run a command substitution (double-quoted
// with $(...) / backticks) is left intact so a real command-substitution payload
// is not blanked. Such a payload is then still denied by SCHEDULER_RX, whose
// boundary anchor recognises both `$(` and the backtick as a command boundary,
// so a scheduler binary inside either substitution form is caught. The data FLAG
// itself is kept, so HTTP-write detection (-d /
// --data) is unchanged; the URL and method args live OUTSIDE the payload, so a
// real WRITE to /api/schedules is still denied.
//
// Quote classes match BASH parsing, not C. Inside a plain '...' a backslash is
// LITERAL and the FIRST following ' always closes the string, so the class is
// '[^']*'. A C-style '(?:[^'\\]|\\.)*' would treat \' as an escaped quote and
// scan PAST bash's real closing quote -- e.g. `curl -d 'x\' ; crontab -r` would
// blank the out-of-band `; crontab -r` and let a real self-pace command slip.
// ANSI-C $'...' DOES process \', so that branch keeps the \\. escape form; "..."
// keeps it too (backslash is special inside bash double quotes).
// Human prose in a command-argument position is DATA, not commands. The heredoc
// fix closed one wrapper; this closes the rest of the family: a PR body, a PR
// comment, a release note. The failure mode is identical -- a sentence like
// "runs at the same time" reads as the `at` scheduler at a segment start, and
// the better the prose, the likelier it contains words like at / cron /
// schedule. Same literal-only rule as the other strippers: a double-quoted
// value with $( or ` may substitute, so it is left alone.
const PROSE_FLAGS = String.raw`--body|--message|--notes|--title|--subject|-b|-m|-t`

export function stripProseArguments(seg) {
  const s = String(seg ?? '')
  // Scoped to the tools these prose flags were written for: gh, git, glab (a PR
  // body, a PR comment, a release note). A short flag means different things to
  // different binaries (`tar -t`, `cut -b`, `sort -t`), so blanking it on an
  // unrelated tool would hide real data from the gate (PR #770 review, Szotasz).
  // Same coarse command-word guard as stripGitCommitMessages just below.
  if (!/\b(?:gh|git|glab)\b/i.test(s)) return s
  return s.replace(
    new RegExp(String.raw`((?:^|\s)(?:${PROSE_FLAGS})(?:\s+|=))('[^']*'|\$'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")`, 'gi'),
    (full, flag, arg) => {
      const dq = arg.startsWith('"')
      if (dq && (arg.includes('$(') || arg.includes('`'))) return full
      return flag + (dq ? '""' : "''")
    },
  )
}

export function stripDataPayloads(seg) {
  return String(seg ?? '').replace(
    /((?:^|\s)(?:-d|--data(?:-(?:raw|binary|ascii|urlencode))?)(?:\s+|=))('[^']*'|\$'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/gi,
    (full, flag, arg) => {
      const dq = arg.startsWith('"')
      if (dq && (arg.includes('$(') || arg.includes('`'))) return full // may substitute -> keep
      return flag + (dq ? '""' : "''") // literal payload -> blank the content
    },
  )
}

// Blank out git commit/tag/stash -m/--message LITERAL text before self-pace
// matching. A commit message is prose, NEVER a shell invocation, so a trigger
// token that only appears INSIDE the message must not false-deny (2026-07-13,
// DrCode: a long `git commit -m "...batch...; at..."` blocked twice, the short
// one passed -- the message text was split as shell segments). Same principle
// and same literal-only quote handling as stripDataPayloads: single-quoted,
// ANSI-C $'...', and double-quoted WITHOUT $(...)/backtick are blanked; a
// double-quoted message that CAN command-substitute (`git commit -m "$(crontab
// -r)"`) is left intact so SCHEDULER_RX still catches the real substitution.
// Scoped to git commit/tag/stash so a `-m` on an unrelated binary is untouched.
// Heredoc bodies are DATA, not commands. A worker writing a real commit message
// through `git commit -F - <<EOF … EOF` had the turn denied because one prose
// line happened to start with "at " -- which SCHEDULER_RX reads as the `at`
// scheduler at a segment start. A heredoc body is data, so blank it before any
// pattern runs. Handles <<- for tab-indented bodies.
//
// EXCEPT when the body can still run something. A QUOTED marker (<<'EOF' or
// <<"EOF") is literal: the shell performs no expansion inside it, so blanking is
// safe. An UNQUOTED marker (<<EOF) is not -- the shell expands $(...) and
// backticks in that body at exec time, so blanking one would hide a live
// command substitution from SCHEDULER_RX and the gate would stop seeing
// something that really runs:
//
//     git commit -m "$(cat <<EOF
//     fix
//     $(at now)
//     EOF
//     )"
//
// This is the same rule the other strippers already apply: stripDataPayloads,
// stripGitCommitMessages and stripProseArguments all leave a double-quoted
// value alone when it contains `$(` or a backtick. An unquoted heredoc is the
// same category; it was simply missing the guard. Reported on PR #770.
// Whether the command word owning a heredoc redirect EXECUTES the body. The
// shell-literal guard above is not enough: a quoted marker (<<'EOF') is literal
// to the SHELL, so blanking looks safe, but `bash <<'EOF'`, `sh`, `ssh box`,
// `python - <<'EOF'` feed the body to an interpreter that runs it -- blanking
// would hide a live scheduler command from the gate (PR #770 review, Szotasz).
// `git commit -F - <<'EOF'` feeds the body to git as DATA, so that stays safe to
// blank. So: keep the body visible when its redirect owner is an interpreter or
// remote/container executor.
const HEREDOC_INTERPRETER_RX = /^(?:bash|sh|zsh|dash|ksh|ash|python[0-9.]*|node|nodejs|ruby|perl|php|ssh)$/

// `python3 -I cardc.py X <<'EOF'` hands the body to cardc.py on stdin: the
// interpreter reads its CODE from the file, the body is data. Opt-in, for the
// image-quarantine decision only (Pulzus 9266); the self-pace checks keep the
// stricter reading, because a script may still exec what it reads.
// Fail-closed (Viktor #5144 B1): the first operand must carry a script
// extension (so `python3 /dev/stdin` stays code), and only the value-less flags
// listed for that interpreter may come before it. Any other flag may take a
// value (`bash -o pipefail`, `node -r ./x.js`, `perl -I lib`) or turn stdin
// into code, so the body stays visible.
const SCRIPT_OPERAND_RX = /^[^-][^\s]*\.(?:py|js|mjs|cjs|sh|bash|rb|pl|php)$/i
const SCRIPT_SAFE_FLAGS = {
  python: /^-(?:[IuBEsSq]+|OO?)$/,
  sh: /^-[euxv]+$/,
}
function interpreterFamily(word) {
  if (/^python[0-9.]*$/.test(word)) return 'python'
  if (/^(?:bash|sh|zsh|dash|ksh|ash)$/.test(word)) return 'sh'
  return null
}
function scriptOperandTakesStdin(tokens) {
  const safe = SCRIPT_SAFE_FLAGS[interpreterFamily(tokens[0].split('/').pop())]
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.startsWith('-')) {
      if (safe && safe.test(t)) continue
      return false
    }
    return SCRIPT_OPERAND_RX.test(t) && !t.startsWith('/dev/')
  }
  return false
}
// L1 (Viktor #5144): a body fed to xargs or to a `while read ... done` loop is
// a list of names that a command will open, so it stays visible.
const HEREDOC_NAME_CONSUMER_RX = /^(?:xargs|parallel|done)$/

function heredocOwnerTokens(before) {
  // `before` is the command text up to the << redirect; the owner is the first
  // word of the last command segment. Quoted text is emptied first, so a `;` in
  // `python3 -c 'a; b' <<'EOF'` does not cut the owner off (found with 9266).
  const seg = before.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''").split(/\n|;|\|\|?|&&?|\(|\{/).pop() ?? ''
  const tokens = seg.trim().split(/\s+/).filter(Boolean)
  // Pass-through prefixes that do not change what runs the body.
  while (tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0]) ||
    ['sudo', 'env', 'nice', 'time', 'exec', 'command', 'nohup', 'stdbuf'].includes(tokens[0]))) {
    tokens.shift()
  }
  return tokens
}

function heredocOwnerRunsBody(before, opts = {}) {
  const tokens = heredocOwnerTokens(before)
  if (!tokens.length) return false
  const word = tokens[0].split('/').pop()
  if (HEREDOC_INTERPRETER_RX.test(word)) {
    return !(opts.screening && word !== 'ssh' && scriptOperandTakesStdin(tokens))
  }
  if (opts.screening && HEREDOC_NAME_CONSUMER_RX.test(word)) return true
  // docker/podman/kubectl exec run the body through a shell in the target.
  if (['docker', 'podman', 'kubectl'].includes(word) && tokens.slice(1).includes('exec')) return true
  return false
}

// IMAGESAFETYPROSE1110 helpers (Viktor 36709 modifications 1-4).
// The body group of the heredoc regex starts right after the marker, so its first line is the TAIL of the
// marker line (`python3 - <<'EOF' && cp -R <dir> /tmp`): shell, judged by the full rule.
function markerTail(body) {
  const nl = body.indexOf('\n')
  return nl === -1 ? body : body.slice(0, nl)
}
// (3) python and node only; ruby/perl/php keep the bare rule (barewords, qw(), %w[], PHP<8 constants are live strings).
const PROSE_RELAX_OWNER_RX = /^(?:python[0-9.]*|node|nodejs)$/
// (1) an exec primitive puts a shell string in the body (os.system("cd <dir> && ...")): bare rule stays.
// Substring match without word boundaries, case-insensitive (Viktor 36729 M1b): `from os import system`,
// `o.system`, getattr(os, "system"), asyncio.create_subprocess_shell, os.posix_spawn all hit. Conservative on
// purpose ('execute' in prose also trips it): a false deny is cheap, a false allow is not.
const BODY_EXEC_RX = /(?:system|popen|spawn|exec|subprocess|shell|child_process|getattr|__import__|eval|Function|ctypes|pexpect|binding|dlopen|\bpty\b|\bsh\b|commands)/i
// Prefilter: a plain substring search for a dir name (Viktor 36729 M1a). The token regex's lookahead missed a
// name followed by ; | > (`cd <dir>; cat *`), which blanked the whole body before BODY_EXEC_RX ran.
const BODY_DIR_NAME_RX = new RegExp(dirAlt(SCREENING_DIR_NAMES), 'i')
// (4) a path form (with a slash; backtick and ')' end it too) or an exactly quoted token: ' " or backtick
// (python triple quotes and f/r/b/u prefixes reach the same quote pair).
const BODY_SCREENING_PATH_RX = new RegExp(String.raw`\/(?:${dirAlt(SCREENING_DIR_NAMES)})(?=[\/\s'"\x60)]|$)|(?:^|[\s'"\x60=:(])(?:${dirAlt(SCREENING_DIR_NAMES)})\/`, 'im')
const BODY_QUOTED_TOKEN_RX = new RegExp(String.raw`(['"\x60])(?:${dirAlt(SCREENING_DIR_NAMES)})\1`, 'i')
const proseOwner = (before) => {
  const tokens = heredocOwnerTokens(before)
  return tokens.length > 0 && PROSE_RELAX_OWNER_RX.test(tokens[0].split('/').pop())
}
const bodyCode = (body) => { const nl = body.indexOf('\n'); return nl === -1 ? '' : body.slice(nl + 1) }
const bodyNamesScreening = (code) => {
  const text = withDecoded(code)
  return BODY_SCREENING_PATH_RX.test(text) || BODY_QUOTED_TOKEN_RX.test(text)
}
// May a python/node body be blanked for the segment scan? Not with an exec primitive (bare rule stays) and not
// when it names a dir as a path or an exactly quoted token (heredocBodyScreeningDenied denies those outright).
function proseBodyAllowed(before, body) {
  if (!proseOwner(before)) return false
  const code = bodyCode(body)
  if (!BODY_DIR_NAME_RX.test(code) && !BODY_DIR_NAME_RX.test(withDecoded(code))) return true
  return !BODY_EXEC_RX.test(code) && !bodyNamesScreening(code)
}
// The explicit deny for python/node code bodies: a path form or an exactly quoted token. The segment scan alone
// would miss a backtick-quoted or %-encoded name, which this rule names (Viktor 36709 (4)).
export function heredocBodyScreeningDenied(command) {
  const cmd = String(command ?? '')
  for (const m of cmd.matchAll(/(<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2)([\s\S]*?)(^\s*\3\s*$)/gm)) {
    const before = cmd.slice(0, m.index)
    if (!heredocOwnerRunsBody(before, { screening: true }) || !proseOwner(before)) continue
    if (bodyNamesScreening(bodyCode(m[4]))) return true
  }
  return false
}

export function stripHeredocBodies(command, opts = {}) {
  const cmd = String(command ?? '')
  if (!/<<-?\s*['"]?[A-Za-z_][A-Za-z0-9_]*/.test(cmd)) return cmd
  return cmd.replace(
    /(<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2)([\s\S]*?)(^\s*\3\s*$)/gm,
    (full, open, quote, _marker, body, close, offset, string) => {
      const literal = quote === "'" || quote === '"'
      if (!literal && (body.includes('$(') || body.includes('`'))) return full
      // A quoted body the shell will not expand is still executed when an
      // interpreter/remote-executor owns the redirect -- keep it visible then.
      if (heredocOwnerRunsBody(string.slice(0, offset), opts)) {
        // IMAGESAFETYPROSE1110 (Radar 36693, Viktor 36709): a python/node CODE body may name a screening
        // dir in prose. Only there, and only without an exec primitive, the body is judged by path forms and
        // exactly quoted tokens; everything else keeps the bare-token rule (the body stays visible).
        if (opts.screening && proseBodyAllowed(string.slice(0, offset), body)) return `${open}${markerTail(body)}\n${close}`
        return full
      }
      // The rest of the marker line is shell, not body (Viktor 36709 B): in screening mode it stays visible.
      if (opts.screening) return `${open}${markerTail(body)}\n${close}`
      return `${open}\n${close}`
    },
  )
}

export function stripGitCommitMessages(command) {
  const cmd = String(command ?? '')
  if (!/\bgit\b[\s\S]*\b(commit|tag|stash)\b/i.test(cmd)) return cmd
  return cmd.replace(
    /((?:^|\s)(?:-m|--message)(?:\s+|=))('[^']*'|\$'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/gi,
    (full, flag, arg) => {
      const dq = arg.startsWith('"')
      if (dq && (arg.includes('$(') || arg.includes('`'))) return full // may substitute -> keep
      return flag + (dq ? '""' : "''") // literal message -> blank the content
    },
  )
}

// Normalise two shell-level obfuscations that bash resolves at EXEC time, so an
// invocation whose SHAPE is a real self-pace cannot dodge the slash-command match
// with quoting the shell undoes anyway. Measured end-to-end through the gate hook
// (upstream review, 2026-07-27): `claude \/loop` and `claude$IFS/loop` BOTH run
// `claude /loop` in bash but slipped the `(?:^|[\s'"])\/loop` match -- the char
// before `/loop` was `\` and `S` (end of `$IFS`), neither in the [\s'"] class.
// The fix is NOT to widen that class (that would let more prose through); it is to
// resolve what the shell resolves before matching: `$IFS`/`${IFS}` word-splits to
// a space, and a backslash escape `\X` collapses to `X`. Side effect: also closes
// `claude /lo\op`. Applied ONLY to the self-pace bash patterns below; the
// scheduler/store/API checks keep the raw segment (upstream measured them clean,
// and this PR is scoped to these two loop regressions). This cannot introduce a
// false positive: collapsing escapes / dropping `$IFS` never synthesises the
// literal `tmux`+send-keys, `nohup`+claude, or `claude`+`/loop` tokens out of
// prose -- it only removes an evasion.
export function normalizeShellEvasion(seg) {
  return String(seg ?? '')
    .replace(/\$\{IFS\}|\$IFS\b/g, ' ') // $IFS / ${IFS} -> the space it expands to
    .replace(/\\(.)/g, '$1') // \X -> X (bash unescape of a backslash-escaped char)
}

// LAUNCHCTLSPELL1212 (card 239e017f, Viktor 64834, Klodel 19:15 B): the anchored SCHEDULER_RX runs on masked
// segments with a fixed prefix list, so every launchctl the shell still runs but the regex does not see at a
// segment start passed: a runner word in front (eval, nohup, timeout, xargs, caffeinate, env -i, sudo -u, find
// -exec, "!", "{"), a spelling the shell undoes (quotes around or inside the word, \l, ${IFS}, $'...', a
// zero-width format char), or a body fed to a shell (echo ... | sh, bash <<EOF). Closing the axis, not the ten
// forms: every launchctl WORD counts wherever it stands in the shell-normalized, quote-aware segment, not only at
// its start, with the existing prose narrowing kept (a job label or a path after it, or a read subcommand, is not
// an invocation). The one exemption is an ARGUMENT (after a space, "/" or "=") in a command whose EVERY segment
// runs nothing: a text or read tool that cannot execute anything, a bare assignment, or an interpreter running a
// script FILE (its argv is data to it; what the file does is the known limit below). So "echo <cmd> | sh" is not
// exempt. The segments are split quote-aware, so a ; & | left inside such a segment was quoted text; what still
// runs there is a substitution, so a segment holding a backtick, "$(", "<(" or ">(" anywhere is never exempt (the
// quote-aware split falls back to the naive one for a double-quoted "$(", and "$(nohup launchctl" is a command).
// Strict mode, before all of that, on the RAW command: when text reaches an interpreter as code that the scan
// above would call data (cat <<EOF | sh, python3 - <<PY | bash, echo ... | sudo -u x sh, sh -c, osascript -e),
// or a script file is written and run in the same command (a redirect or tee target, or a non-owning heredoc
// body naming the run file; a "$F" operand counts any write), any launchctl invocation anywhere in the raw text
// is a deny, heredoc bodies included. Code read as code (python/node/perl/ruby/php/osascript heredoc or -c/-e)
// that holds an exec primitive and a launchctl write subcommand, list punctuation read as spaces, is a deny.
// Known limit: a command name built at run time ($v, $(...), base64, a variable holding "launchctl" in code) and
// a script file written earlier, in another tool call, are not seen; this gate screens commands as written, it
// does not run them.
const LAUNCHCTL_WORD_RX = /(^|[\s;&|(`{}!=/])launchctl(?=$|[\s;&|)`}])/gi
const LAUNCHCTL_READ_TAIL_RX = /^\s+(?:list|print|dumpstate|blame|examine)\b/i
const LAUNCHCTL_INVOCATION_TAIL_RX = new RegExp('^' + LAUNCHCTL_SUBCOMMAND, 'i')
// Text and read tools with no exec option (rg is not here: --pre runs a program; sed, awk, find, xargs can execute).
const LAUNCHCTL_TEXT_TOOLS = new Set(['grep', 'egrep', 'fgrep', 'echo', 'printf', 'which', 'type', 'whereis', 'man',
  'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'cat', 'tr', 'column', 'nl', 'ls', 'stat', 'file', 'test', '[',
  'shasum', 'readlink', 'realpath', 'basename', 'dirname', 'diff', 'cmp', 'log', 'cd', 'pushd', 'popd', 'pwd',
  'true', 'false', ':', 'date', 'mkdir', 'for', 'done', 'fi', 'esac'])
// a substitution runs a command inside an otherwise text-only segment
const SUBSTITUTION_RX = /[$<>]\(|`/

/** What bash's quote removal and escapes leave of a segment, for the launchctl word scan only. */
export function normalizeSchedulerSpelling(seg) {
  const decoded = decodeShellQuotes(String(seg ?? '')).text
  return normalizeShellEvasion(decoded.replace(/\p{Cf}/gu, '')).replace(/['"]/g, '')
}

// ANSICDECODE1212 (Viktor 64854): the shell REWRITES the body of $'...' (\x6c is "l") and treats $"..." as "...";
// the word scan reads what bash runs, so both are decoded first, as bash does: \xH[H], \N[NN] octal, \uH{1,4},
// \UH{1,8}, \cX, \a \b \e \E \f \n \r \t \v \\ \' \" \?; any other \X stays as is. Linear, one pass. A code point
// bash cannot encode (> U+10FFFF, a lone surrogate) is `bad`, and the launchctl check then denies. Used ONLY for the
// launchctl word scan: scanProseLiterals, PROSE_FLAGS, the -d/--data masking and the quote-aware split are untouched.
const ANSIC_SIMPLE = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' }
function readDigits(str, i, max, rx) {
  let j = i
  while (j < str.length && j - i < max && rx.test(str[j])) j++
  return str.slice(i, j)
}
export function decodeShellQuotes(str) {
  let out = ''
  let bad = false
  let i = 0
  while (i < str.length) {
    if (str[i] === '$' && str[i + 1] === '"') { out += '"'; i += 2; continue }
    if (!(str[i] === '$' && str[i + 1] === "'")) { out += str[i++]; continue }
    i += 2
    let body = ''
    let cutAt = -1 // bash ends the string at a decoded NUL: $'\x00'launchctl runs launchctl
    while (i < str.length && str[i] !== "'") {
      if (str[i] !== '\\' || i + 1 >= str.length) { body += str[i++]; continue }
      const c = str[i + 1]
      i += 2
      if (Object.hasOwn(ANSIC_SIMPLE, c)) { body += ANSIC_SIMPLE[c]; continue }
      let digits = ''
      let cp = null
      if (c === 'x') { digits = readDigits(str, i, 2, /[0-9a-fA-F]/); if (digits) cp = parseInt(digits, 16) }
      else if (c === 'u') { digits = readDigits(str, i, 4, /[0-9a-fA-F]/); if (digits) cp = parseInt(digits, 16) }
      else if (c === 'U') { digits = readDigits(str, i, 8, /[0-9a-fA-F]/); if (digits) cp = parseInt(digits, 16) }
      else if (/[0-7]/.test(c)) { digits = c + readDigits(str, i, 2, /[0-7]/); i -= 1; cp = parseInt(digits, 8) & 0xff }
      else if (c === 'c' && i < str.length && /\S/.test(str[i]) && str[i] !== "'") { body += String.fromCharCode(str.charCodeAt(i) & 0x1f); i += 1; continue }
      if (cp === null) { body += '\\' + c; continue } // unknown escape, or \x with no digit: bash keeps it
      i += digits.length
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) { bad = true; continue }
      if (cp === 0) { if (cutAt < 0) cutAt = body.length }
      else body += String.fromCodePoint(cp)
    }
    i += 1 // the closing quote (an unterminated $' runs nothing: bash waits for more input)
    if (cutAt >= 0) body = body.slice(0, cutAt)
    out += "'" + body.replace(/'/g, '') + "'"
  }
  return { text: out, bad }
}

/** Does this normalized segment run nothing that could execute an argument? */
function segmentRunsNothing(norm) {
  const s = norm.trim().replace(SHELL_LEAD_RX, '').replace(/^(?:[A-Za-z_]\w*=\S*(?:\s+|$))*/, '')
  if (!s) return true // a bare assignment (a $( in it is its own segment)
  if (/^(?:[0-9]+|-|do|then|else|elif|if|while|until)$/.test(s)) return true // "2>&1" split at "&", a lone keyword
  const words = s.split(/\s+/)
  const first = (words[0] ?? '').replace(/^.*\//, '').toLowerCase()
  if (LAUNCHCTL_TEXT_TOOLS.has(first)) return true
  if (inertInlineCode(first, words, s)) return true
  if (first === 'command' && /^-[vV]$/.test(words[1] ?? '')) return true
  // an interpreter with a script-file operand and only safe flags (no -c, -e, -m, -s, -): its argv is data
  return interpreterFamily(first) != null && scriptOperandTakesStdin(words)
}

// BODY_EXEC_RX for code that names launchctl: the same rule, except that its bare-word "sh" does not fire on a file
// name's extension or a path ("x.sh", "/bin/sh"): E1 12-12, python heredocs editing root-cmd_test.sh / selftest.sh
// were all read as exec. A real shell call still needs an exec primitive (subprocess, system, popen, ...), which hits.
const LAUNCHCTL_CODE_EXEC_RX = new RegExp(BODY_EXEC_RX.source.replace(String.raw`\bsh\b`, String.raw`(?<![./\w-])sh\b`), 'i')
export const LAUNCHCTL_CODE_EXEC_SOURCE = LAUNCHCTL_CODE_EXEC_RX.source

// python -c / node -e whose code has no exec primitive (LAUNCHCTL_CODE_EXEC_RX): it neither runs its argv nor stdin
// INLINEWHOLE1212 (Viktor 64859, found writing the L11 witness): the quote-aware split falls back to the naive one
// (a heredoc, a double-quoted "$("), and then `python3 -c 'import sys; exec(sys.stdin.read())'` arrives cut at the
// ";" as "python3 -c import sys": its code looked inert. So inline code is inert only if the WHOLE raw command has
// no exec primitive; launchctlSpellingDenied sets this per call, and outside a call it stays true (never inert).
let lcRawHasExec = true
function inertInlineCode(first, words, s) {
  if (lcRawHasExec) return false
  // osascript is never inert: Terminal's "do script", "run script" and app scripting run shell text with no exec word
  const fam = /^python[0-9.]*$/.test(first) ? 'python' : /^(?:node|nodejs)$/.test(first) ? 'node' : null
  const flag = { python: (w) => w === '-c', node: (w) => w === '-e' || w === '-p' }
  if (!fam || !words.slice(1).some(flag[fam])) return false
  return !LAUNCHCTL_CODE_EXEC_RX.test(s.slice(first.length)) && !LAUNCHCTL_CODE_EXEC_RX.test(withDecoded(s.slice(first.length)))
}

// sh -n FILE / bash -n FILE: a syntax check reads the file and runs none of it (no -c, -i, -s, no stdin script)
function shSyntaxCheckOnly(words) {
  if (!/^(?:sh|bash|zsh|dash|ksh)$/.test((words[0] ?? '').replace(/^.*\//, '').toLowerCase())) return false
  const flags = words.slice(1).filter((w) => w.startsWith('-'))
  const operands = words.slice(1).filter((w) => !w.startsWith('-'))
  return flags.length > 0 && flags.every((f) => /^-n+$/.test(f)) && operands.length === 1 && SCRIPT_OPERAND_RX.test(operands[0]) && !operands[0].startsWith('/dev/')
}

// STDINCONSUMER1212: the flags that give an interpreter its program on the command line (python -Ic, sh -ec, ...)
function hasInlineCodeFlag(first, sub) {
  const flags = sub.slice(1).filter((w) => w.startsWith('-'))
  if (/^python[0-9.]*$/.test(first) || /^(?:sh|bash|zsh|dash|ksh|ash|fish|csh|tcsh)$/.test(first)) return flags.some((f) => /^-[A-Za-z]*c[A-Za-z]*$/.test(f))
  if (/^(?:node|nodejs)$/.test(first)) return flags.some((f) => /^(?:-[A-Za-z]*[ep][A-Za-z]*|--eval|--print)(?:=.*)?$/.test(f))
  if (/^(?:perl|ruby)$/.test(first)) return flags.some((f) => /^-[A-Za-z]*[eE][A-Za-z]*$/.test(f))
  if (first === 'php') return flags.some((f) => /^-[A-Za-z]*r[A-Za-z]*$/.test(f))
  if (first === 'osascript') return flags.some((f) => f === '-e')
  return true // an unknown interpreter: its stdin is not proven to be data
}

// INLINEKNOWN1213: a program that takes its code from a known inline-code flag (python3 -c, sh -c, node -e, perl -e,
// ruby -e, php -r, osascript -e); the consumer checks use this, not hasInlineCodeFlag, whose "unknown interpreter"
// answer is true (fail-closed there) and read as "inline code on stdin" let | xargs -I{} env {} ... take the text
const KNOWN_INLINE_RX = /^(?:python[0-9.]*|sh|bash|zsh|dash|ksh|ash|fish|csh|tcsh|node|nodejs|perl|ruby|php|osascript)$/
const knownInlineCode = (first, sub) => KNOWN_INLINE_RX.test(first) && hasInlineCodeFlag(first, sub)

const LAUNCHCTL_RUNNER_PREFIX_RX = /^(?:sudo|doas|env|nice|time|exec|command|nohup|stdbuf|timeout|gtimeout|caffeinate|arch|find|watch|script|unbuffer|ssh|chroot)$/
const LAUNCHCTL_INTERP_RX = /^(?:bash|sh|zsh|dash|ksh|ash|fish|csh|tcsh|python[0-9.]*|node|nodejs|perl|ruby|php|osascript|source|\.|eval|xargs|parallel)$/

/** Does a raw segment feed an interpreter something we do not see as a command (its stdin, or code that reads it)? */
function segmentFeedsInterpreter(norm) {
  const s = norm.trim().replace(SHELL_LEAD_RX, '').replace(/^(?:[A-Za-z_]\w*=\S*(?:\s+|$))*/, '')
  const words = s.split(/\s+/).filter(Boolean)
  const base = (w) => w.replace(/^.*\//, '').toLowerCase()
  // at the command position, or anywhere after a runner prefix (sudo -u x sh, timeout 5 bash, find -exec sh)
  const at = words.length && LAUNCHCTL_INTERP_RX.test(base(words[0])) ? 0
    : words.length && LAUNCHCTL_RUNNER_PREFIX_RX.test(base(words[0])) ? words.findIndex((w) => LAUNCHCTL_INTERP_RX.test(base(w))) : -1
  if (at === -1) return false
  // judged from the interpreter word on: a runner prefix (env -i, sandbox-exec via env, sudo -u x) does not change it
  const sub = words.slice(at)
  const first = base(sub[0])
  if (interpreterFamily(first) != null && scriptOperandTakesStdin(sub)) return false // a script file
  if ((first === 'source' || first === '.') && sub.length > 1 && SCRIPT_OPERAND_RX.test(sub[1]) && !sub[1].startsWith('/dev/')) return false // a sourced file
  if (inertInlineCode(first, sub, sub.join(' '))) return false
  if (shSyntaxCheckOnly(sub)) return false
  // its stdin is its own heredoc or here-string: the code is in the command text and is judged there -- but only
  // when that body IS the code. Beside inline code (-c / -e / -p / -r) the body is the program's STDIN, and a
  // program that is not inert can run it (Viktor 64881 FO-1: python3 -c 'os.system(sys.stdin.read())' <<EOF).
  if (at === 0 && sub.some((w) => w.startsWith('<<')) && !hasInlineCodeFlag(first, sub)) return false
  return true // stdin read as code, sh -c, a prefixed (sudo -u x sh) or argument-position interpreter: fail-closed
}

// Every heredoc body blanked, the rest of each marker line kept ("cat <<EOF | sh" keeps "| sh"): what the shell runs
// around the bodies. stripHeredocBodies drops that tail for a non-runner owner, so the triggers cannot read it there.
function heredocBodiesBlanked(raw) {
  return raw.replace(HEREDOC_RX, (full, open, quote, marker, body, close) => `${open}${markerTail(body)}\n${close}`)
}

const HEREDOC_RX = /(<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2)([\s\S]*?)(^\s*\3\s*$)/gm

/**
 * Strict mode (scan the RAW command, nothing blanked, no exemption): an interpreter is fed text we would otherwise
 * call data -- "cat <<EOF | sh", "python3 - <<PY | sh", "echo ... | bash" -- or a script file runs next to a heredoc
 * it does not own ("cat > x.sh <<EOF ...; bash x.sh", a python body writing the file it then runs).
 */
function launchctlStrictMode(raw, base) {
  const segs = splitSegmentsKeepQuotes(base).map(normalizeSchedulerSpelling)
  if (segs.some(segmentFeedsInterpreter)) return true
  // a script file run in this command, by its operand (a "$F" or "$(...)" operand is unknown: any write counts)
  const runs = []
  for (const n of segs) {
    const words = n.trim().replace(SHELL_LEAD_RX, '').replace(/^(?:[A-Za-z_]\w*=\S*(?:\s+|$))*/, '').split(/\s+/).filter(Boolean)
    if (!words.length || interpreterFamily(words[0].replace(/^.*\//, '').toLowerCase()) == null || !scriptOperandTakesStdin(words)) continue
    const op = words.slice(1).find((w) => !w.startsWith('-')) ?? ''
    runs.push(op.replace(/^.*\//, ''))
  }
  if (!runs.length) return false
  const unknown = runs.some((b) => b === '' || /[$`]/.test(b))
  // ... that this command also writes: a redirect or tee target, or a non-owning heredoc body naming it
  const written = new Set()
  for (const n of segs) {
    for (const m of n.matchAll(/(?:>>?|>\||\btee(?:\s+-a)?)\s*([^\s;&|<>]+)/g)) written.add(m[1].replace(/^.*\//, ''))
  }
  if (unknown && written.size) return true
  if (runs.some((b) => written.has(b))) return true
  for (const m of raw.matchAll(HEREDOC_RX)) {
    const tokens = heredocOwnerTokens(raw.slice(0, m.index))
    const own = tokens.length > 0 && interpreterFamily(tokens[0].split('/').pop()) != null && scriptOperandTakesStdin(tokens)
    if (own) continue
    if (unknown || runs.some((b) => m[4].includes(b))) return true
  }
  return false
}

// Code, not shell: in a python/node/perl/ruby/php/osascript body read as code, or in its -c/-e/-E/-r/-p code, a
// launchctl is often an argv element (["launchctl", "bootout", ...]) that the shell-shaped tail check cannot read.
// There the list punctuation is read as spaces, and a launchctl write subcommand next to an exec primitive is a deny.
const CODE_INTERP_RX = /^(?:python[0-9.]*|node|nodejs|perl|ruby|php|osascript)$/
const CODE_FLAG_RX = /^-(?:c|e|E|r|p)$/
function codeRunsLaunchctl(code) {
  const c = String(code ?? '').replace(/\p{Cf}/gu, '')
  if (!LAUNCHCTL_CODE_EXEC_RX.test(c) && !LAUNCHCTL_CODE_EXEC_RX.test(withDecoded(c))) return false
  return [c, withDecoded(c)].some((t) => launchctlInvocationIn(normalizeSchedulerSpelling(t).replace(/[,[\](){}]/g, ' ')) != null)
}
function interpreterCodeRunsLaunchctl(raw, base) {
  for (const m of raw.matchAll(HEREDOC_RX)) {
    const tokens = heredocOwnerTokens(raw.slice(0, m.index))
    if (!tokens.length || !CODE_INTERP_RX.test(tokens[0].split('/').pop().toLowerCase())) continue
    if (interpreterFamily(tokens[0].split('/').pop()) != null && scriptOperandTakesStdin(tokens)) continue // stdin is data
    if (codeRunsLaunchctl(m[4])) return true
  }
  for (const seg of splitSegmentsKeepQuotes(base)) {
    const words = seg.trim().replace(SHELL_LEAD_RX, '').split(/\s+/).filter(Boolean)
    if (!words.length || !CODE_INTERP_RX.test(words[0].replace(/^.*\//, '').toLowerCase())) continue
    if (words.slice(1).some((w) => CODE_FLAG_RX.test(w)) && codeRunsLaunchctl(seg)) return true
  }
  return false
}

function launchctlInvocationIn(n) {
  for (const m of n.matchAll(LAUNCHCTL_WORD_RX)) {
    const tail = n.slice(m.index + m[0].length)
    if (!LAUNCHCTL_READ_TAIL_RX.test(tail) && LAUNCHCTL_INVOCATION_TAIL_RX.test(tail)) return m
  }
  return null
}

// A python/node heredoc body is code, not shell: a "launchctl" in it is a string unless an exec primitive could run
// it (BODY_EXEC_RX, the same conservative substring rule as IMAGESAFETYPROSE1110), and the shell expands nothing in
// it (a quoted tag, or no $( / backtick). Only then is the body blanked for the word scan; a shell-owned body stays.
// E1 (12-12, 14 days): without this, 45 of 75 new denies were python heredocs editing files that mention launchctl.
function blankInertCodeHeredocs(command) {
  const cmd = String(command ?? '')
  if (!/<<-?\s*['"]?[A-Za-z_][A-Za-z0-9_]*/.test(cmd)) return cmd
  return cmd.replace(
    /(<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2)([\s\S]*?)(^\s*\3\s*$)/gm,
    (full, open, quote, _marker, body, close, offset, string) => {
      if (!(quote === "'" || quote === '"') && (body.includes('$(') || body.includes('`'))) return full
      const tokens = heredocOwnerTokens(string.slice(0, offset))
      // "bash script.sh <<EOF": the body is the script's stdin, not shell code (same safe-flag rule as screening)
      if (tokens.length && interpreterFamily(tokens[0].split('/').pop()) != null && scriptOperandTakesStdin(tokens)) {
        return `${open}${markerTail(body)}\n${close}`
      }
      if (!proseOwner(string.slice(0, offset))) return full
      const code = bodyCode(body)
      if (LAUNCHCTL_CODE_EXEC_RX.test(code) || LAUNCHCTL_CODE_EXEC_RX.test(withDecoded(code))) return full
      return `${open}${markerTail(body)}\n${close}`
    },
  )
}

// STDINALLOW1212 (card 5de01ebf, Klodel 64895 decision B, Viktor 64893 witnesses): a heredoc body or here-string
// that names launchctl is DATA only for an owner proven not to run its stdin. Before this, every heredoc owner
// outside HEREDOC_INTERPRETER_RX had its body blanked as data, so awk '{system($0)}', sed e, lua -e, tclsh, expect,
// Rscript, swift, a `while read; do $l; done` loop, `sudo -u x awk`, an unknown tool or ./run.sh ran a launchctl
// body unseen; so did a data owner whose output went on to such a program (cat <<EOF | awk, awk ... <(cat <<EOF),
// awk "$(cat <<EOF)", cat > x.awk <<EOF; awk -f x.awk). An allowlist, not another name list: anything not proven
// data is a deny. The interpreter that IS the body's program (python3 - <<PY, bash <<EOF) keeps its own rules.
// Viktor 64921 (the same allowlist applied to the owner's NAME, its OPTIONS and the written file's PATH): a data
// owner is the real tool (no PATH/hash/function/alias shadow in the command; with a slash only /bin or /usr/bin);
// sort, uniq and curl count only with a fixed option set; git commit -F - only plain; a coprocess or an fd other
// than 0-2 next to a body is a deny; and every command naming a written file is checked, before or after the write.
// These owners have no option that writes a file or starts a program (man pages on the mini, 12-12; tee's file
// operands are tracked as written names):
const SIMPLE_DATA_OWNERS = new Set(['cat', 'tee', 'grep', 'egrep', 'fgrep', 'head', 'tail', 'wc', 'cut', 'tr',
  'column', 'nl', 'shasum', 'diff', 'cmp', 'echo', 'printf', 'true', 'false', ':'])
// the fleet's message senders, run directly: only from the fleet's own absolute path
const FLEET_MSG_RX = /^\/Users\/klodel\/marveen\/(?:scripts|agents\/[a-z0-9_-]+\/(?:tools|scripts))\/(?:agent-msg|kernel-msg|msg-close|card-comment|shared-append|send-stamped)\.sh$/
// reading a written file's name: these open, list, remove or re-mode it and run none of it (cp/mv would carry it on)
const FILE_NAME_READERS = new Set([...SIMPLE_DATA_OWNERS, 'ls', 'stat', 'file', 'test', '[', 'readlink', 'realpath',
  'basename', 'dirname', 'mkdir', 'cd', 'pwd', 'for', 'rm', 'touch', 'chmod'])
const GIT_COMMIT_FLAGS = new Set(['-F', '-', '--file=-', '-a', '--all', '-q', '--quiet', '--amend', '--no-edit',
  '--no-verify', '-n', '--allow-empty', '-s', '--signoff'])
const HERESTRING_RX = /<<<\s*(\$'(?:[^'\\]|\\.)*'|'[^']*'|"(?:[^"\\]|\\.)*"|[^\s;&|<>()]+)/g
const WRAPPER_WORDS = new Set(['sudo', 'env', 'nice', 'time', 'exec', 'command', 'nohup', 'stdbuf', 'builtin', 'noglob'])
const LEAD_WORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '(', '}'])
const WORDS_CAP = 4096

function lcBase(w) { return String(w ?? '').replace(/^.*\//, '').toLowerCase() }
// the launchctl word, raw or as bash leaves it (quotes, escapes, $'...', zero-width removed); "launch" alone also hit
// every launcher/launchd/launchPath text (E1: 295 rows), so the trigger is the program's name
function mentionsLaunch(text) { const t = String(text ?? ''); return /launchctl/i.test(t) || /launchctl/i.test(normalizeSchedulerSpelling(t)) }

/** The shell words of ONE simple command, quotes removed, up to its first unquoted separator (; & | newline ( ) `),
 * with >& <& &> >| kept inside their word. null when a quote does not close or WORDS_CAP is reached first: the
 * caller treats that as not proven. A leading ( or { opens a subshell or group and is skipped. */
function simpleWords(s, openDqOk = false) {
  const words = []
  let cur = null
  const n = Math.min(s.length, WORDS_CAP)
  let i = 0
  for (; i < n; i++) {
    const c = s[i]
    if (c === "'") {
      let j = i + 1
      while (j < n && s[j] !== "'") j++
      if (j >= n) return null
      cur = (cur ?? '') + s.slice(i + 1, j)
      i = j
      continue
    }
    if (c === '"') {
      let j = i + 1
      let t = ''
      while (j < n && s[j] !== '"') { if (s[j] === '\\' && j + 1 < n) { t += s[j + 1]; j += 2; continue } t += s[j]; j++ }
      if (j >= n && !(openDqOk && n === s.length)) return null
      cur = (cur ?? '') + t
      i = j
      continue
    }
    if (c === '\\') { if (i + 1 < n) { if (s[i + 1] !== '\n') cur = (cur ?? '') + s[i + 1]; i++ } continue }
    if (c === '\n') break
    if (/\s/.test(c)) { if (cur != null) { words.push(cur); cur = null } continue }
    if (c === '&' && (s[i - 1] === '>' || s[i - 1] === '<' || s[i + 1] === '>')) { cur = (cur ?? '') + c; continue }
    if (c === '|' && s[i - 1] === '>') { cur = (cur ?? '') + c; continue }
    if ((c === '(' || c === '{') && cur == null && !words.length) continue
    if (';&|()`'.includes(c)) break
    cur = (cur ?? '') + c
  }
  if (i >= WORDS_CAP) return null
  if (cur != null) words.push(cur)
  return words
}

const REDIR_WORD_RX = /^(?:\d*|&)(>>|>\||>&|>|<>|<&|<)(.*)$/
/** -> { words, ins, outs, prefixed }: redirections taken out (ins: < targets, outs: > targets), the leading
 * VAR= assignments and pass-through wrappers dropped (prefixed: some were), control words skipped. */
function commandParts(list) {
  const words = []
  const ins = []
  const outs = []
  let prefixed = false
  for (let i = 0; i < list.length; i++) {
    const m = REDIR_WORD_RX.exec(list[i])
    if (m) {
      const target = m[2] !== '' ? m[2] : list[++i] ?? ''
      ;(m[1].startsWith('<') ? ins : outs).push(target)
      continue
    }
    words.push(list[i])
  }
  while (words.length && LEAD_WORDS.has(words[0])) words.shift()
  while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/.test(words[0]) || WRAPPER_WORDS.has(words[0]))) {
    words.shift()
    prefixed = true
  }
  return { words, ins, outs, prefixed }
}

/** What in the whole command (heredoc bodies blanked) can make a data owner's name not the real tool, or hand a
 * body to something unseen. */
function shadowContext(around) {
  const fns = new Set()
  for (const m of around.matchAll(/(?:^|[\s;&|({`])function\s+([^\s(){};&|]+)/g)) fns.add(lcBase(m[1]))
  // a name starts only after a separator (Viktor 64964): without the lookbehind every position of a long word
  // without one was a start, and the scan was quadratic (192 KB: 16 s, over the hook's 10 s)
  for (const m of around.matchAll(/(?<![^\s(){};&|<>'"`=$])([^\s(){};&|<>'"`=$]+)\s*\(\s*\)/g)) fns.add(lcBase(m[1]))
  for (const m of around.matchAll(/(?:^|[\s;&|({`])alias\s+(?:-\S+\s+)*([^\s=;&|]+)=/g)) fns.add(lcBase(m[1]))
  return {
    fns,
    // PATH / zsh path, hash (bash -p, zsh name=path), enable -f: any of them, and no name is proven the real tool
    anyPath: /(?:^|[\s;&|({`'"])(?:PATH|path)(?:\[[^\]]*\])?\+?=/.test(around) || /(?:^|[\s;&|({`])(?:hash|rehash|enable)(?:\s|$)/.test(around),
    // zsh coproc and its >&p, print -p; an fd other than 0-2 (or a word) after >& or <&
    coproc: /(?:^|[\s;&|({`])coproc(?:\s|$)|[<>]&\s*p\b|(?:^|[\s;&|({`])print\s+(?:-\S+\s+)*-\S*p|[<>]&\s*(?![0-2](?![0-9])|-(?![\w-]))\S/.test(around),
    // git told where its hooks or repository are, or a .git path written or named, in the same command
    gitTouched: /(?:^|[\s'"=:/])\.git(?:\/|['"\s;&|]|$)|\bGIT_[A-Z0-9_]*=|\bgit\s+(?:-\S+\s+)*(?:config|init|clone)\b|hookspath|--template/i.test(around),
  }
}

// a command word as the real tool: without a slash (PATH lookup, proven unshadowed by the caller), or /bin, /usr/bin
function realToolName(w, ctx) {
  if (ctx.anyPath) return null
  const name = w.includes('/') ? (/^\/(?:usr\/)?bin\/[^/]+$/.test(w) ? lcBase(w) : null) : w.toLowerCase()
  return name == null || ctx.fns.has(name) ? null : name
}

// sort: ordering flags only (no -o/--output, -T, -S, no --compress-program or any abbreviation of it)
const SORT_LONG = new Set(['--reverse', '--numeric-sort', '--unique', '--ignore-case', '--human-numeric-sort',
  '--version-sort', '--stable', '--ignore-leading-blanks', '--general-numeric-sort', '--zero-terminated',
  '--dictionary-order', '--month-sort', '--random-sort', '--ignore-nonprinting', '--key', '--field-separator'])
function sortOptionsData(words) {
  for (let i = 1; i < words.length; i++) {
    const w = words[i]
    if (w === '--') return true
    if (!w.startsWith('-') || w === '-') continue
    if (w.startsWith('--')) {
      const name = w.replace(/=.*$/, '')
      if (!SORT_LONG.has(name)) return false
      if ((name === '--key' || name === '--field-separator') && !w.includes('=')) i++
      continue
    }
    const m = /^-([bdfghiMnRrsuVz]*)([kt]?)(.*)$/.exec(w) // always matches a word starting with -
    if (m[2] && m[3] === '') i++
    if (!m[2] && m[3] !== '') return false
  }
  return true
}
// uniq: flags only, at most ONE operand (a second one is the output file)
function uniqOptionsData(words) {
  let operands = 0
  for (let i = 1; i < words.length; i++) {
    const w = words[i]
    if (w !== '-' && w.startsWith('-')) {
      if (/^-[cdui]+$/.test(w) || /^--(?:count|repeated|unique|ignore-case)$/.test(w) || /^--skip-(?:fields|chars)=\d+$/.test(w)) continue
      if (/^-[fs]$/.test(w) && /^\d+$/.test(words[i + 1] ?? '')) { i++; continue }
      if (/^-[fs]\d+$/.test(w)) continue
      return false
    }
    operands++
  }
  return operands <= 1
}
// curl: an http(s) request (or the scheme-less localhost / 127.0.0.1 curl reads as http) whose body may be the stdin;
// no config, no upload, no file:// or other scheme. -o f writes the SERVER's answer: f is tracked as a written name.
const CURL_URL_RX = /^(?:https?:\/\/|(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$))/i
const CURL_FLAGS_RX = /^-[sSfLivgN]+$|^--(?:silent|show-error|fail|fail-with-body|location|compressed|globoff|include|verbose|no-buffer)$/
const CURL_ARG = new Set(['-X', '--request', '-H', '--header', '-w', '--write-out', '-m', '--max-time',
  '--connect-timeout', '-d', '--data', '--data-binary', '--data-raw', '--data-urlencode', '--json', '-A', '--user-agent'])
function curlOptionsData(words) {
  let url = 0
  for (let i = 1; i < words.length; i++) {
    const w = words[i]
    const eq = w.indexOf('=')
    const name = w.startsWith('--') && eq > 0 ? w.slice(0, eq) : w
    if (CURL_FLAGS_RX.test(w)) continue
    if (CURL_ARG.has(name)) { if (name === w) i++; continue }
    if (name === '-o' || name === '--output') { if (name === w) i++; continue }
    if (name === '--url') { const v = name === w ? words[++i] : w.slice(eq + 1); if (!CURL_URL_RX.test(v ?? '')) return false; url++; continue }
    if (w.startsWith('-')) return false
    if (!CURL_URL_RX.test(w)) return false
    url++
  }
  return url > 0
}

// git commit with a message on stdin (-F -) or in -m: the message is not run. Only plain: no VAR= prefix, no -C,
// no -c but user.name/email, and nothing in the same command naming .git, GIT_*, hooksPath or git config.
function gitCommitMessageOwner(parts, ctx) {
  const tokens = parts.words
  if (parts.prefixed || ctx.gitTouched || realToolName(tokens[0] ?? '', ctx) !== 'git') return false
  let i = 1
  while (tokens[i] === '-c' && /^user\.(?:name|email)=/.test(tokens[i + 1] ?? '')) i += 2
  if (tokens[i] !== 'commit') return false
  for (i += 1; i < tokens.length; i++) {
    if (tokens[i] === '-m') { i++; continue }
    if (!GIT_COMMIT_FLAGS.has(tokens[i])) return false
  }
  return true
}

/** -> 'data' (the owner does not run its stdin), 'code' (an interpreter whose program the body is: judged by the
 * existing rules) or 'no' (not proven data: a deny when the body names launchctl). */
function ownerKind(parts, ctx) {
  const tokens = parts.words
  if (!tokens.length) return 'no'
  const w0 = tokens[0]
  if (FLEET_MSG_RX.test(w0) && !ctx.anyPath) return 'data'
  const name = realToolName(w0, ctx)
  if (name != null) {
    if (SIMPLE_DATA_OWNERS.has(name)) return 'data'
    if (name === 'sort' && sortOptionsData(tokens)) return 'data'
    if (name === 'uniq' && uniqOptionsData(tokens)) return 'data'
    if (name === 'curl' && curlOptionsData(tokens)) return 'data'
    if (gitCommitMessageOwner(parts, ctx)) return 'data'
    // an interpreter running a script file: the body is that script's stdin, the script is the program
    if (interpreterFamily(name) != null && scriptOperandTakesStdin(tokens)) return 'data'
  }
  if (LAUNCHCTL_INTERP_RX.test(lcBase(w0)) || CODE_INTERP_RX.test(lcBase(w0))) return 'code'
  return 'no'
}
function partsOf(text, openDqOk = false) {
  const list = simpleWords(text, openDqOk)
  return list == null ? { words: ['\0unparsed'], ins: [], outs: [], prefixed: true } : commandParts(list)
}

// The split on the literal-masked text (maskLiteralsLinear: a quoted ; or | does not cut), keeping the separator in
// front of each segment: '|' and '>(' mark a stdin receiver.
function segmentsWithSeparators(src, m) {
  const out = []
  let start = 0
  let sep = ''
  const cut = (i, next, width) => { out.push({ sep, start, end: i, text: src.slice(start, i) }); sep = next; start = i + width }
  for (let i = 0; i < m.length; i++) {
    const two = m.slice(i, i + 2)
    if (two === '&&' || two === '||') { cut(i, two, 2); i++; continue }
    if (two === '|&') { cut(i, '|', 2); i++; continue }
    if (two === '$(' || two === '<(' || two === '>(') { cut(i, two, 2); i++; continue }
    if (m[i] === '&' && (m[i - 1] === '>' || m[i - 1] === '<' || m[i + 1] === '>')) continue // 2>&1, &> f: a redirection
    if (m[i] === '|' && m[i - 1] === '>') continue // >| f
    if (';&|\n`)'.includes(m[i])) { cut(i, m[i], 1) }
  }
  out.push({ sep, start, end: src.length, text: src.slice(start) })
  return out
}

// Literal text masked, one linear pass: '...' and $'...' bodies and the literal part of "..." become spaces (the
// quote characters stay); a $( or a backtick inside "..." opens shell text again, as in bash, so its ( and the
// commands in it stay visible. Unclosed quotes mask to the end.
function maskLiteralsLinear(s) {
  const out = s.split('')
  const stack = [{ k: 'top', depth: 0 }]
  for (let i = 0; i < s.length;) {
    const f = stack[stack.length - 1]
    const c = s[i]
    if (f.k === 'dq') {
      if (c === '\\') { out[i] = ' '; if (i + 1 < s.length) out[i + 1] = ' '; i += 2; continue }
      if (c === '"') { stack.pop(); i++; continue }
      if (c === '$' && s[i + 1] === '(') { stack.push({ k: 'cs', depth: 0 }); i += 2; continue }
      if (c === '`') { stack.push({ k: 'bt', depth: 0 }); i++; continue }
      out[i] = ' '
      i++
      continue
    }
    if (c === '\\') { i += 2; continue }
    if (c === "'") {
      const ansi = i > 0 && s[i - 1] === '$'
      let j = i + 1
      while (j < s.length && s[j] !== "'") {
        if (ansi && s[j] === '\\') { out[j] = ' '; if (j + 1 < s.length) out[j + 1] = ' '; j += 2; continue }
        out[j] = ' '
        j++
      }
      i = j + 1
      continue
    }
    if (c === '"') { stack.push({ k: 'dq', depth: 0 }); i++; continue }
    if (c === '$' && s[i + 1] === '(') { stack.push({ k: 'cs', depth: 0 }); i += 2; continue }
    if (c === '`') { if (f.k === 'bt') stack.pop(); else stack.push({ k: 'bt', depth: 0 }); i++; continue }
    if (c === '(' && f.k === 'cs') f.depth++
    if (c === ')' && f.k === 'cs') { if (f.depth === 0) stack.pop(); else f.depth-- }
    i++
  }
  return out.join('')
}

const OWNER_DELIM_RX = /[\n;|&({`]/
// last[i] = the index of the last owner delimiter at or before i (-1: none): one pass, so every lookup is O(1).
// The & of >& <& &> is not a delimiter (2>&1 belongs to its command).
function lastDelimiters(q) {
  const last = new Int32Array(q.length + 1)
  let d = -1
  for (let i = 0; i < q.length; i++) {
    const c = q[i]
    const redirAmp = c === '&' && (q[i - 1] === '>' || q[i - 1] === '<' || q[i + 1] === '>')
    if (OWNER_DELIM_RX.test(c) && !redirAmp && !(c === '|' && q[i - 1] === '>')) d = i
    last[i] = d
  }
  last[q.length] = d
  return last
}

// Every substitution around a segment must hand the text to a data host: "$(cat <<EOF)" to git commit -m, echo,
// a msg tool; "<(cat <<EOF)" only to a simple data reader (an interpreter would run the file); ">(" never.
function hostsAreData(src, q, last, at, ctx) {
  let guard = 0
  for (let d = at > 0 ? last[at - 1] : -1; d >= 0; guard++) {
    if (guard >= 64) return false
    const ch = q[d]
    let open
    if (ch === '`') open = '$('
    else if (ch === '(' && d > 0 && '$<>'.includes(q[d - 1])) open = q[d - 1] + '('
    else return true
    if (open === '>(') return false
    const end = open === '$(' && ch === '`' ? d : d - 1
    const start = end > 0 ? last[end - 1] + 1 : 0
    const host = partsOf(src.slice(start, end), open === '$(') // "$(...)" leaves the host's " open before it
    if (open === '<(' ? !SIMPLE_DATA_OWNERS.has(realToolName(host.words[0] ?? '', ctx) ?? '') : ownerKind(host, ctx) !== 'data') return false
    d = start > 0 ? last[start - 1] : -1
  }
  return true
}

// The files a segment writes (> f, >> f, >| f, &> f, >&f, tee f, curl -o f), as written: no fd, no -, no /dev/.
function writeTargets(parts) {
  const targets = [...parts.outs]
  const w = parts.words
  if (lcBase(w[0]) === 'tee') for (const t of w.slice(1)) if (!t.startsWith('-')) targets.push(t)
  if (lcBase(w[0]) === 'curl') {
    for (let i = 1; i < w.length; i++) {
      if (w[i] === '-o' || w[i] === '--output') targets.push(w[++i] ?? '')
      else if (w[i].startsWith('--output=')) targets.push(w[i].slice(9))
    }
  }
  return targets.filter((t) => t && t !== '-' && !/^\d+$/.test(t) && !t.startsWith('/dev/'))
}
// ... and their basenames
function writtenNames(parts) { return writeTargets(parts).map((t) => lcBase(t)).filter(Boolean) }

// IMPLICITREAD1212 (Viktor 64943): a later command can take a written file WITHOUT naming it: make reads Makefile, git
// runs .git/hooks/*, npm test runs package.json's script, python imports a module from its script's directory. The
// axis is the written path's role, not the reading command's name, so once a carrier writes a launchctl body the
// rest of the call is held to an allowlist (Viktor's (c), the fail-closed form): every command word must be an inert
// tool (it reads, lists, copies, moves, removes or re-modes files and runs none of them) or a carrier already checked
// by name. On top: (b) any .git path, GIT_* variable, hooksPath or git config/init/clone in the command is a deny;
// git is a deny even as a carrier (git commit -F - runs pre-commit, git add a clean filter); every other implicit-
// input runner (make, npm, npx, yarn, pytest, cargo, ...) is neither inert nor a carrier, so the allowlist denies it;
// and a written code file (.py, .js, .sh, ...) next to any interpreter is a deny (an import from its directory runs it).
// What stays out of scope, as documented: a file written in one call and run by a later, separate call.
// tools that touch files by name and run none of them, plus the shell's own inert words
const INERT_AFTER_WRITE = new Set([...FILE_NAME_READERS, ...SHELL_NEUTRAL, 'cp', 'mv', 'ln', 'date', 'sleep', 'wait',
  'read', 'exit', 'return', 'break', 'continue', 'od', 'hexdump', 'xxd', 'jq', 'md5', 'sha256sum', 'sha256', 'col'])
// export/unset are not inert here: export PYTHONPATH=f.txt or NODE_OPTIONS='--require ./f.txt' hands the written
// file to a later interpreter. The fleet's text tools run by bash/sh (bash tools/kernel-msg.sh viktor - < f):
const FLEET_TEXT_SCRIPT_RX = /(?:^|\/)(?:agent-msg|kernel-msg|msg-close|card-comment|shared-append|send-stamped)\.sh$/
const WRITTEN_CODE_RX = /\.(?:py|pyc|pth|js|mjs|cjs|ts|mts|cts|sh|bash|zsh|rb|pl|pm|php|lua|tcl)$/
const SUBST_PLACEHOLDER = '\u0000subst'
// The commands of the call with each substitution put back into its host: the text after a closing ) or ` belongs
// to the command the $( / <( / >( / ` opened in ("X=$(date) make" is the command make). A substitution standing
// where the command word is becomes SUBST_PLACEHOLDER, which no allowlist holds. -> [{ j, start, end, parts }] per
// non-remainder segment (start..end: its span in `around`, substitutions included), or null when the pairing cannot
// be proven (a case pattern's ")" or an escaped backtick).
function hostCommands(around, q, segs) {
  if (/(?:^|[\s;&|({`])case(?:\s|$)/.test(q) || /\\`/.test(around)) return null
  const text = []
  const end = []
  const stack = []
  let backticks = 0
  // a heredoc's closing marker line stays in the blanked text: it is not a command
  // (the close group can start with the newline before the marker line: the line start is after its last \n)
  const closers = new Map()
  for (const m of around.matchAll(HEREDOC_RX)) {
    const at = m.index + m[0].length - m[5].length
    closers.set(at + m[5].lastIndexOf('\n', m[5].length - m[3].length - 1) + 1, m[3])
  }
  for (let j = 0; j < segs.length; j++) {
    const sep = segs[j].sep
    if (sep === '\n' && closers.get(segs[j].start) === segs[j].text.trim()) continue
    const opening = sep === '$(' || sep === '<(' || sep === '>(' || (sep === '`' && backticks % 2 === 0)
    const closing = sep === ')' || (sep === '`' && backticks % 2 === 1)
    if (sep === '`') backticks++
    if (opening) stack.push(j - 1)
    if (closing && stack.length) {
      const h = stack.pop()
      if (h >= 0 && text[h] != null) { text[h] += SUBST_PLACEHOLDER + segs[j].text; end[h] = segs[j].end; continue }
    }
    text[j] = segs[j].text
    end[j] = segs[j].end
  }
  const out = []
  for (let j = 0; j < segs.length; j++) if (text[j] != null) out.push({ j, start: segs[j].start, end: end[j], parts: partsOf(text[j]) })
  return out
}
// A written basename that is not a plain literal (a substitution, a variable, a glob) may be any file: count it as
// code ($D/msg.txt is msg.txt; "$(echo x)" or $F is unknown).
const UNKNOWN_NAME_RX = /[\u0000$`*?[{]/
// PATH / zsh path as a word (read PATH, printf -v PATH, for PATH in ...): an inert name then runs a written file
const PATH_WORD_RX = /^(?:-v)?(?:PATH|path)$/
// with no proven command list: an echo or printf anywhere in the text
const EMIT_RX = /(?:^|[\s;&|({`])(?:echo|printf)(?:\s|$)/
function implicitReaderAfterWrite(cmds, carriers, written, ctx) {
  if (ctx.gitTouched) return true
  if (cmds == null) return true
  const targets = [...written.keys()]
  for (const { parts } of cmds) targets.push(...writeTargets(parts))
  const codeWritten = targets.some((n) => UNKNOWN_NAME_RX.test(lcBase(n)) || WRITTEN_CODE_RX.test(lcBase(n)))
  for (const { j, parts } of cmds) {
    const w = parts.words
    if (!w.length) continue
    if (w.some((x) => PATH_WORD_RX.test(x))) return true
    const name = realToolName(w[0], ctx)
    if (lcBase(w[0]) === 'git') return true
    // sh -n / bash -n FILE (the real shell, no prefix): a syntax check runs none of the file (INLINEWRITER1212, E1)
    if (name != null && !parts.prefixed && shSyntaxCheckOnly(w)) continue
    const interp = interpreterFamily(lcBase(w[0])) != null || LAUNCHCTL_INTERP_RX.test(lcBase(w[0])) || CODE_INTERP_RX.test(lcBase(w[0]))
    if (codeWritten && interp) return true
    if (carriers.has(j)) continue
    if (name != null && INERT_AFTER_WRITE.has(name)) continue
    if (name === 'find' && !FIND_ACTION_RX.test(' ' + w.slice(1).join(' '))) continue
    // bash/sh running one of the fleet's text tools: no written code file it could source, no VAR= in front (BASH_ENV)
    if (!parts.prefixed && (name === 'bash' || name === 'sh') && w.length > 1 && FLEET_TEXT_SCRIPT_RX.test(w[1]) &&
      !w[1].startsWith('-')) continue
    // a data owner that is not an interpreter (sort/uniq/curl with their fixed options, the fleet's message tools)
    if (!interp && ownerKind(parts, ctx) === 'data') continue
    return true
  }
  return false
}

// INLINEWRITER1212 (card ccd876aa, Viktor 64949): IMPLICITREAD1212 held the call only when a heredoc body, a redirect
// of echo/printf, or tee/curl carried the launchctl text into a file. A program can write it from its OWN text:
// python3 -c 'open("Makefile","w").write(...)', node -e writeFileSync, perl/ruby/php, awk print > "f", sed -i,
// perl -i, a heredoc program (python3 - <<PY), or any tool's output redirected (python3 -c print > Makefile, jq -rn
// > f). A later make, npm or git then reads the file without naming it. So a command whose own text names launchctl
// (or whose code body does) is a WRITER when it can write: it has a redirect or tee target, a later receiver of its
// pipeline writes or is a program, or it is not a proven non-writer (NONWRITER: the inert tools, by name, and the
// data owners). Then every other command of the call is held to the IMPLICITREAD1212 allowlist, with an unknown
// (code) target when a program writes: any interpreter beside it is a deny too. Fail-closed: two program writers,
// any git touch, or a command list that cannot be proven (case, escaped backtick).
// Out of scope, as with the other rules: a text that never spells launchctl (pieces, encodings), and two calls.
// EMITRECV1213 (Viktor 64969, card bf5dfd25): a command whose own text names launchctl hands that text on without any file
// write: to a pipe receiver (printf '...' | make -f -, | make -f /dev/stdin), to the command hosting its process
// substitution (make -f <(printf ...), make 3< <(printf ...) -f /dev/fd/3), or a >(...) receiver takes the output.
// The receiver is then the text's consumer and must be a data consumer, as a heredoc carrier's receiver is: every
// receiver down the pipeline (and a group's, loop's or subshell's output after such a command) a data owner, or
// inline code fed on stdin (STDINCONSUMER1212 judges that program); every substitution host of such a command a data
// host (hostsAreData: <( only a simple data reader, >( never); and with launchctl in the call, every >(...) command a data
// owner. launchctl itself as the command is no source: its output is launchd's, not the command's text (the anchored check
// decides the call). Controls: echo launchctl list | grep x and cat <(printf ...) stay allowed.
// COMPOUNDRECV1213 (Viktor 64982, 64990): a pipe receiver that opens a compound command ({ ...; }, ( ... ), if,
// while, until, for, select, case, repeat, foreach, function, coproc) hands the same stdin to every command inside
// it, its word lists and conditions included (| { true; make -f -; }, | { (true); make -f -; }, | { true; cat
// >Makefile; }; make, | for x in $(cat >Makefile); do :; done; make). The text of the scheduler handed to such a
// receiver is a deny, fail-closed: no depth is counted and no command inside is judged, so no glued or spaced
// bracket, nesting or writer can end the compound early. The opener is read on the raw segment text (partsOf drops
// the leading keywords): after any ! time nocorrect noglob prefix or redirection, a { or ( (glued too) or a reserved
// word.
// zsh also takes redirections before the opener (| <&0 { ...; }, | 2>/dev/null { ...; }); each prefix ends at a blank
// or the opener, so the match stays linear
const COMPOUND_START_RX = /^\s*(?:(?:!|(?:time|nocorrect|noglob)(?=\s))\s*|(?:\d+|&)?(?:<<<|[<>]{1,2}[&|]?)\s*[^\s;|&(){}<>]+(?=[\s{(])\s*)*(?:[{(]|(?:if|while|until|for|select|case|repeat|foreach|function|coproc)(?=[\s({;]|$))/
const opensCompound = (seg) => COMPOUND_START_RX.test(seg.text)
// The tools that run none of their input (INERT_AFTER_WRITE: they read, list, copy, move or re-mode files), plus uniq
// (no option starts a program); read is not one (zsh runs a pipeline's last command in the shell: the variable then
// reaches an eval), sort neither (--compress-program runs one). A writer among them (cp /dev/stdin Makefile, uniq IN
// OUT, cp <(printf ...) Makefile) is judged by INLINEWRITER1212, which holds the rest of the call to the allowlist.
const RUNS_NONE_OF_INPUT = new Set([...INERT_AFTER_WRITE, 'uniq'].filter((n) => n !== 'read'))
// hostsAreData with one difference: a <( host may also be a tool that runs none of its input (cp <(printf ...) f)
function hostsTakeText(src, q, last, at, ctx) {
  let guard = 0
  for (let d = at > 0 ? last[at - 1] : -1; d >= 0; guard++) {
    if (guard >= 64) return false
    const ch = q[d]
    let open
    if (ch === '`') open = '$('
    else if (ch === '(' && d > 0 && '$<>'.includes(q[d - 1])) open = q[d - 1] + '('
    else return true
    if (open === '>(') return false
    const end = open === '$(' && ch === '`' ? d : d - 1
    const start = end > 0 ? last[end - 1] + 1 : 0
    const host = partsOf(src.slice(start, end), open === '$(')
    const name = realToolName(host.words[0] ?? '', ctx) ?? ''
    if (open === '<(' ? !(SIMPLE_DATA_OWNERS.has(name) || RUNS_NONE_OF_INPUT.has(name)) : ownerKind(host, ctx) !== 'data') return false
    d = start > 0 ? last[start - 1] : -1
  }
  return true
}
function emittedTextReceiverHeld(around, q, ctx) {
  const segs = segmentsWithSeparators(around, q)
  const cmds = hostCommands(around, q, segs)
  // a case pattern or an escaped backtick: no proven command list (inlineWriterHeld, run before, already denies it
  // with the word in the call; fail-closed here too)
  if (cmds == null) return true
  const last = lastDelimiters(q)
  const selfLc = (p) => p.words.length > 0 && realToolName(p.words[0], ctx) === 'launchctl'
  // a receiver of the text: a data owner, inline code on stdin (STDINCONSUMER1212 judges it), or a tool that runs none
  // of its input (col among them: man launchctl | col -b | grep, E1)
  const consumerOk = (p) => {
    const w = p.words
    if (!w.length) return true
    const kind = ownerKind(p, ctx)
    if (kind === 'data') return true
    const name = realToolName(w[0], ctx)
    if (kind === 'code' && name != null && knownInlineCode(lcBase(w[0]), w)) return true
    return name != null && RUNS_NONE_OF_INPUT.has(name) // a writer among them: INLINEWRITER1212 holds the rest
  }
  for (const j of segs.keys()) if (segs[j].sep === '>(' && !consumerOk(partsOf(segs[j].text))) return true
  let own = false
  let sourceSeen = false
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i]
    const w = c.parts.words
    if (i > 0 && segs[c.j].sep === '|') {
      const prev = cmds[i - 1]
      const closer = /^(?:\}|done|fi|esac)?$/.test(segs[prev.j].text.trim()) || segs[prev.j].sep === ')'
      if (own || (closer && sourceSeen)) {
        if (opensCompound(segs[c.j])) return true // COMPOUNDRECV1213: a compound receiver, fail-closed
        if (!consumerOk(c.parts)) return true
      }
    } else own = false
    // the command's span holds its substitutions' tails (hostCommands); its own segment start is inside the
    // substitution that opens it, so the host walk starts there
    if (!w.length || selfLc(c.parts) || !mentionsLaunch(around.slice(c.start, c.end))) continue
    if (!hostsTakeText(around, q, last, segs[c.j].start, ctx)) return true
    own = true
    sourceSeen = true
  }
  return false
}

// tee is not on it: it is a data owner (ownerKind), and its file operands are write targets. cp and xxd are not on it
// either (Viktor 64964): they write their target operand (cp /dev/stdin Makefile, cp <(printf ...) Makefile,
// xxd -r in out), so as a writer they are judged like any program; as a later reader they stay inert.
const OPERAND_WRITERS = new Set(['cp', 'xxd'])
const NONWRITER = new Set([...INERT_AFTER_WRITE].filter((n) => !OPERAND_WRITERS.has(n)))
export const LAUNCHCTL_CMD_CAP = 65536
function inlineWriterHeld(around, q, bodies, ctx) {
  const segs = segmentsWithSeparators(around, q)
  const cmds = hostCommands(around, q, segs)
  if (cmds == null) return mentionsLaunch(around) || bodies.length > 0
  const isProgram = (c, codeBody) => {
    if (codeBody) return true
    const w = c.parts.words
    const name = realToolName(w[0], ctx)
    if (name != null && NONWRITER.has(name)) return false
    if (name === 'launchctl') return false // the anchored launchctl check decides it; it writes its output only
    // log show / log stream with no --output read the unified log and write no file (E1: log show --predicate
    // 'process == "launchctl"' | python3 -c ...)
    if (name === 'log' && /^(?:show|stream)$/.test(w[1] ?? '') && !w.some((x) => /^--output/.test(x))) return false
    return ownerKind(c.parts, ctx) !== 'data'
  }
  const writers = new Set()
  let programs = 0
  let unknown = false
  const addWriter = (c, program) => {
    if (writers.has(c.j)) return
    writers.add(c.j)
    if (program) { programs++; unknown = true }
    if (writeTargets(c.parts).some((t) => UNKNOWN_NAME_RX.test(lcBase(t)) || WRITTEN_CODE_RX.test(lcBase(t)))) unknown = true
  }
  // Linear: per command once, whether it writes (a target) or is a program; from the end, the next command of the
  // same pipeline that does (a receiver carrying the text on); the bodies' offsets sorted, walked with the commands
  // (their spans start in text order).
  const writes = cmds.map((c) => c.parts.words.length > 0 && (writeTargets(c.parts).length > 0 || isProgram(c, false)))
  const nextRecv = new Array(cmds.length).fill(-1)
  for (let i = cmds.length - 2; i >= 0; i--) {
    if (segs[cmds[i + 1].j].sep === '|') nextRecv[i] = writes[i + 1] ? i + 1 : nextRecv[i + 1]
  }
  const ats = bodies.map((b) => b.at).sort((x, y) => x - y)
  let p = 0
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i]
    while (p < ats.length && ats[p] < c.start) p++
    if (!c.parts.words.length) continue
    // launchctl itself (launchctl print > f): the anchored launchctl check decides it, and what it writes is its
    // output, not the command's text
    if (realToolName(c.parts.words[0], ctx) === 'launchctl') continue
    const codeBody = p < ats.length && ats[p] < c.end && ownerKind(c.parts, ctx) === 'code'
    if (!codeBody && !mentionsLaunch(around.slice(c.start, c.end))) continue
    const program = isProgram(c, codeBody)
    if (!program && !writeTargets(c.parts).length && nextRecv[i] < 0) continue
    addWriter(c, program)
    // every receiver after it that writes or is a program; a receiver already added had its own chain added then
    for (let k = nextRecv[i]; k >= 0 && !writers.has(cmds[k].j); k = nextRecv[k]) addWriter(cmds[k], isProgram(cmds[k], false))
  }
  if (!writers.size) return false
  if (programs > 1) return true // a git touch is the first check of implicitReaderAfterWrite
  const rest = cmds.filter((c) => !writers.has(c.j))
  return implicitReaderAfterWrite(rest, new Set(), unknown ? new Map([['\u0000inline', -1]]) : new Map(), ctx)
}

/** True when a heredoc or here-string naming launchctl reaches anything not proven to treat it as data. Linear in
 * the command length: the masks, delimiters, pipeline heads and the name index are each built in one pass, and the
 * carrier walk visits each segment once. */
// PIPENL1213: a pipe, && or || continues over a newline (printf '...' |<newline>make -f -, cat <<'EOF' |<newline>body
// EOF<newline>make -f -: the receiver is the next line's command), but the segment split cuts at every newline, so
// the receiver looked like a new command with no stdin. Every newline that follows a real |, || or && (read on the
// masked text: a quoted | is no pipe; >| is a redirection) with only blanks between becomes a blank. A heredoc's
// closing marker line met on the way (it stays in the blanked text, hostCommands skips it) is blanked too: it is no
// command, and left there it would read as the receiver (cat <<cat |<nl>...<nl>cat<nl>make -f -: "cat make -f -").
// Length kept, so every offset stays; one pass: linear.
function foldContinuedLines(text) {
  const m = maskLiteralsLinear(text)
  const closerEnd = new Map() // a closing marker line's start -> its end
  for (const h of text.matchAll(HEREDOC_RX)) {
    const at = h.index + h[0].length - h[5].length
    const start = at + h[5].lastIndexOf('\n', h[5].length - h[3].length - 1) + 1
    closerEnd.set(start, h.index + h[0].length)
  }
  let out = null
  let open = false
  for (let i = 0; i < m.length; i++) {
    const ch = m[i]
    if (ch === '|' && m[i - 1] !== '>') open = true
    else if (ch === '&' && m[i - 1] === '&') open = true
    else if (ch === '\n') {
      if (!open) continue
      out ??= text.split('')
      out[i] = ' '
      const end = closerEnd.get(i + 1)
      if (end != null) { for (let k = i + 1; k < end; k++) out[k] = ' '; i = end - 1 }
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '&') open = false
  }
  return out ? out.join('') : text
}
export function launchctlStdinNotData(raw) {
  const r = String(raw ?? '')
  if (!/launchctl/i.test(r) && !/launchctl/i.test(normalizeSchedulerSpelling(r))) return false
  const blanked = heredocBodiesBlanked(r).replace(/\\\r?\n/g, ' ')
  // the k-th heredoc of the raw text is the k-th of `around` (same regex, bodies blanked): its offset there, read
  // before PIPENL1213 blanks a closing marker line (the fold keeps the length, so the offsets hold in `around`)
  const aroundAt = [...blanked.matchAll(HEREDOC_RX)].map((m) => m.index)
  const around = foldContinuedLines(blanked)
  // IMPLICITREAD1212: a heredoc operator whose marker HEREDOC_RX does not read (<<\EOF, <<E"O"F) leaves its body as
  // command text no rule can place (a Makefile's @launchctl recipe line): fail-closed
  const q = maskLiteralsLinear(around)
  if ((q.match(/(?<!<)<<(?!<)/g) ?? []).length > aroundAt.length) return true
  const bodies = []
  let k = 0
  for (const m of r.matchAll(HEREDOC_RX)) {
    const at = aroundAt[k++]
    if (!mentionsLaunch(m[4].slice(markerTail(m[4]).length))) continue
    bodies.push({ at: at ?? -1, tail: markerTail(m[4]) })
  }
  for (const m of around.matchAll(HERESTRING_RX)) {
    if (mentionsLaunch(decodeShellQuotes(m[1]).text)) bodies.push({ at: m.index, tail: around.slice(m.index + m[0].length, m.index + m[0].length + WORDS_CAP), hs: true })
  }
  if (bodies.some((b) => b.at < 0)) return true // the raw and blanked texts do not line up: fail-closed
  const ctx = shadowContext(around)
  if (inlineWriterHeld(around, q, bodies, ctx)) return true
  if (emittedTextReceiverHeld(around, q, ctx)) return true
  // no body: the launchctl text can still be written (printf '...' > Makefile, echo ... > f): only a write is read on
  if (!bodies.length && !/>|(?:^|[\s;&|({`])(?:tee|curl)(?:\s|$)/.test(q)) return false
  if (bodies.length && ctx.coproc) return true // a coprocess or a non-standard fd can take the body unseen
  const last = lastDelimiters(q)
  const segs = segmentsWithSeparators(around, q)
  const segOf = (at) => {
    let lo = 0
    let hi = segs.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (segs[mid].start <= at) lo = mid; else hi = mid - 1 }
    return lo
  }
  // a segment cut at a "$( or "` keeps its " open (cp a "a.bak-$(date)")
  const parts = segs.map((s, j) => partsOf(s.text, segs[j + 1]?.sep === '$(' || segs[j + 1]?.sep === '`'))
  // carriers: the segments holding a body (its owner) or reading a file a carrier wrote; each must be data (or the
  // code owner), have data hosts, and every receiver of its pipeline must be data
  const carriers = new Set()
  const written = new Map() // basename -> the segment that wrote it first
  const queue = [] // each written name once, in the order found: the carrier walk is linear
  const addWritten = (p, j) => { for (const n of writtenNames(p)) if (!written.has(n)) { written.set(n, j); queue.push(n) } }
  for (const { at, tail, hs } of bodies) {
    const start = at > 0 ? last[at - 1] + 1 : 0
    const p = partsOf(around.slice(start, at) + ' ' + (tail.startsWith('\n') ? '' : tail))
    const kind = ownerKind(p, ctx)
    if (kind === 'no') return true
    // HSGLUED1213: a here-string is its owner's stdin, so a code owner without a known inline-code flag runs it. A
    // spaced one (bash <<< '... print ...') is judged as code by the word check, which reads its subcommand; glued
    // to the <<< (bash <<<'...', sh<<<'...', source /dev/stdin <<<'...') that check does not see the word: a deny
    if (hs && kind === 'code' && !/\s/.test(around[at + 3] ?? ' ') && !(p.words.length && knownInlineCode(lcBase(p.words[0]), p.words))) return true
    if (!hostsAreData(around, q, last, start, ctx)) return true
    const j = segOf(at)
    carriers.add(j)
    if (kind === 'data') addWritten(p, j)
  }
  // Index: every word's basename -> the segments naming it (a superset of a "name as a word or path end" match).
  // ( , [ ] { } split too: open("x.py") and ["x.awk"] name the file inside code.
  const index = new Map()
  for (let j = 0; j < segs.length; j++) {
    for (const t of normalizeSchedulerSpelling(segs[j].text).split(/[\s'"=;&|()<>,[\]{}]+/)) {
      const b = lcBase(t)
      if (!b) continue
      const list = index.get(b) ?? []
      if (list[list.length - 1] !== j) list.push(j)
      index.set(b, list)
    }
  }
  // A segment naming a written file, BEFORE or after the write (a trap, a background group, a function body run
  // later): only a reader that runs none of it, or a data owner fed the file on its stdin (< f). An interpreter
  // naming it as its script runs it.
  const segInfo = new Map() // per segment, built once: a segment naming many written files stays linear
  const infoOf = (j) => {
    let f = segInfo.get(j)
    if (f) return f
    const p = parts[j]
    const w = p.words
    const tool = w.length ? realToolName(w[0], ctx) : null
    const script = w.slice(1).find((x) => !x.startsWith('-'))
    const kind = w.length ? ownerKind(p, ctx) : 'data'
    f = {
      empty: !w.length,
      words: new Set(w.map((t) => lcBase(t))),
      ins: new Set(p.ins.map((t) => lcBase(t))),
      outs: new Set(p.outs.map((t) => lcBase(t))),
      interp: w.length > 0 && interpreterFamily(lcBase(w[0])) != null,
      script: script == null ? null : lcBase(script),
      data: kind === 'data',
      reader: (tool != null && FILE_NAME_READERS.has(tool)) || kind === 'data' || shSyntaxCheckOnly(w), // git is never a reader here: IMPLICITREAD1212
    }
    segInfo.set(j, f)
    return f
  }
  const readerOk = (j, name) => {
    const f = infoOf(j)
    if (f.empty) return true
    if (!f.words.has(name)) {
      if (f.ins.has(name)) return f.data // fed on stdin: the owner must be a data owner
      return f.outs.has(name) // written over (> f): fine; named only inside code text (open("x.py")): not a read
    }
    // a script handed the file as an argument (bash tools/send-stamped.sh kernel f.txt) trusts that script as far
    // as its stdin would be trusted (an interpreter with a script operand is a data owner); naming the file as the
    // SCRIPT runs it
    if (f.interp) return f.data && f.script != null && f.script !== name
    return f.reader
  }
  // cp/mv of the file BEFORE the write, as a plain step of a sequential list (no loop, function, trap, group or
  // background anywhere in the command), copies the old content: the backup-before-append pattern (E1)
  const sequential = !ctx.fns.size && !/(?:^|[\s;&|({`])(?:for|while|until|select|trap|repeat)(?:\s|$)/.test(q)
  const copySources = new Map() // per segment, once: the basenames a plain sequential cp/mv copies FROM (null: none)
  const earlyCopyOk = (j, from, name) => {
    if (!sequential || j >= from) return false
    if (!copySources.has(j)) {
      const w = parts[j].words
      const ops = w.slice(1).filter((x) => !x.startsWith('-'))
      const plain = ['cp', 'mv'].includes(realToolName(w[0] ?? '', ctx) ?? '') && ops.length >= 2 &&
        ['', ';', '\n', '&&', '||'].includes(segs[j].sep) && !/^\s*[({]/.test(segs[j].text) && segs[j + 1]?.sep !== '&'
      const dest = plain ? lcBase(ops[ops.length - 1]) : null
      copySources.set(j, plain ? new Set(ops.slice(0, -1).map((x) => lcBase(x)).filter((x) => x !== dest)) : null)
    }
    const src = copySources.get(j)
    return src != null && src.has(name)
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const name = queue[qi]
    const from = written.get(name)
    for (const j of index.get(name) ?? []) {
      if (j === from || earlyCopyOk(j, from, name)) continue
      if (!readerOk(j, name)) return true
      if (!carriers.has(j)) {
        carriers.add(j)
        if (!hostsAreData(around, q, last, segs[j].start, ctx)) return true
        addWritten(parts[j], j)
      }
    }
  }
  // a write that can carry the launchctl text: the body's owner (written), the host of a body (printf "$(cat <<EOF)"
  // > f, a name built by a substitution), a group's, subshell's or pipe receiver's > f. With no body the text is an
  // argument: only when an echo or printf in the call emits it (printf '...' > Makefile, { echo ...; } > f) does a
  // write carry it; a file name holding the word (self-pace-launchctl-spellings.test.ts > log) does not. Then the
  // rest of the call is held to the allowlist.
  const cmds = hostCommands(around, q, segs)
  const emits = (c) => ['echo', 'printf'].includes(realToolName(c.parts.words[0] ?? '', ctx) ?? '') && mentionsLaunch(around.slice(c.start, c.end))
  const emitted = bodies.length > 0 || (cmds == null ? EMIT_RX.test(around) : cmds.some(emits))
  const carriesText = (c) => {
    if (!writeTargets(c.parts).length) return false
    if (!c.parts.words.length || segs[c.j].sep === '|') return true
    if (bodies.some((b) => b.at >= c.start && b.at < c.end)) return true
    return !bodies.length && emits(c)
  }
  const anyWrite = written.size > 0 || (emitted && (cmds == null ? />|(?:^|[\s;&|({`])tee(?:\s|$)/.test(q) : cmds.some(carriesText)))
  if (anyWrite && implicitReaderAfterWrite(cmds, carriers, written, ctx)) return true
  // a receiver (| or >(...)) whose pipeline carries a carrier, or the output of a group, loop or subshell that comes
  // after a carrier ("{ cat <<EOF ...; } | awk", "done <<EOF | sh"), must be a data consumer
  const firstCarrier = Math.min(...carriers)
  const pipeOwn = []
  const pipeHead = []
  for (let i = 0; i < segs.length; i++) {
    const piped = i > 0 && segs[i].sep === '|'
    pipeOwn[i] = carriers.has(i) || (piped && pipeOwn[i - 1])
    pipeHead[i] = piped ? pipeHead[i - 1] : i
  }
  for (let j = 1; j < segs.length; j++) {
    if (segs[j].sep !== '|' && segs[j].sep !== '>(') continue
    const h = pipeHead[j - 1]
    const group = /^(?:\}|done|fi|esac)?$/.test(segs[h].text.trim()) || segs[h].sep === ')'
    if (!pipeOwn[j - 1] && !(group && firstCarrier < j)) continue
    // COMPOUNDRECV1213: a compound receiver ({ true; make -f -; }) hands the body to every command inside it: a deny
    if (segs[j].sep === '|' && opensCompound(segs[j])) return true
    const w = parts[j].words
    if (!w.length) continue
    const kind = ownerKind(parts[j], ctx)
    // inline code fed on stdin (| python3 -c '...'): the STDINCONSUMER1212 rule judges that program with its stdin
    if (kind !== 'data' && !(kind === 'code' && realToolName(w[0], ctx) != null && knownInlineCode(lcBase(w[0]), w))) return true
  }
  return false
}

/**
 * True when the command carries a launchctl invocation the anchored scheduler check did not decide. `command` is
 * the gate's stripped text (heredoc bodies of non-runners, commit messages, data payloads, prose blanked); `raw` is
 * the tool input as received, scanned whole in strict mode.
 */
export function launchctlSpellingDenied(command, raw = command) {
  const r = String(raw ?? '')
  // the raw text and what bash makes of it ($'os.s\x79stem' is os.system: Viktor 64881 FO-2); a URL escape is
  // decoded by neither bash nor the interpreter, so it is not read here
  lcRawHasExec = LAUNCHCTL_CODE_EXEC_RX.test(r) || LAUNCHCTL_CODE_EXEC_RX.test(decodeShellQuotes(r).text)
  try {
    return launchctlSpellingDecision(command, r)
  } finally {
    lcRawHasExec = true
  }
}

function launchctlSpellingDecision(command, r) {
  if (decodeShellQuotes(r).bad) return true
  if (!/launch/i.test(normalizeSchedulerSpelling(r))) return false
  if (launchctlStdinNotData(r)) return true // STDINALLOW1212: a launchctl body only to a proven data owner
  // base: the stripped text with the bodies that do not run blanked (a script's stdin, inert python/node code);
  // the triggers are read on it, so a message body's prose is not a command. The strict scan reads the raw text.
  const base = blankInertCodeHeredocs(command)
  const around = heredocBodiesBlanked(r)
  if (interpreterCodeRunsLaunchctl(r, around)) return true
  if (launchctlStrictMode(r, around)) return splitSegments(r).map(normalizeSchedulerSpelling).some((n) => launchctlInvocationIn(n) != null)
  const segs = splitSegmentsKeepQuotes(base).map(normalizeSchedulerSpelling).filter((x) => x.trim())
  const allText = segs.every(segmentRunsNothing)
  for (const n of segs) {
    for (const m of n.matchAll(LAUNCHCTL_WORD_RX)) {
      const tail = n.slice(m.index + m[0].length)
      if (LAUNCHCTL_READ_TAIL_RX.test(tail) || !LAUNCHCTL_INVOCATION_TAIL_RX.test(tail)) continue
      if (allText && m[1] !== '' && !SUBSTITUTION_RX.test(n)) continue
      return true
    }
  }
  return false
}

// Pure decision: does this tool call set up self-pace / self-injection?
export function gateDecision(toolName, toolInput, opts = {}) {
  const name = String(toolName ?? '')
  if (SELF_PACE_TOOLS.has(name)) return { deny: true }
  // IMAGESAFETY1020: an unscreened or quarantined image, by any route.
  const screening = screeningDecision(name, toolInput, opts)
  if (screening.deny) return screening
  // Native file tools writing the self-schedule store would bypass any Bash regex.
  if (name === 'Write' || name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') {
    const fp = String(toolInput?.file_path ?? toolInput?.notebook_path ?? '')
    if (SCHEDULE_STORE_RX.test(fp)) return { deny: true }
    if (fileToolTargetsScheduleDir(toolInput, scheduleDirOf(opts), opts.cwd)) return { deny: true, reason: 'schedule-dir' }
    if (fileToolTargetsAllowlist(toolInput, opts.allowlistPath, opts.cwd)) return { deny: true, reason: 'egress-allowlist' }
  }
  if (name === 'Bash') {
    // LAUNCHCTLCAP1212 (Viktor 64964): a command naming launchctl over the size cap is a deny before any other scan. Some
    // older scans are quadratic on pathological shapes (20000 nested subshells, a run of empty separators: 64 KB
    // 2.5 s, 256 KB 40 s), and a hook past its timeout does not decide: fail-closed here instead. E1 (30 days, 303 760
    // calls): the longest command naming launchctl was 31 KB, the longest of all 49 KB.
    const rawBash = String(toolInput?.command ?? '')
    // measured without leading and trailing blanks: the gate reads those linearly (Viktor 64847's 200 KB pad test)
    if (rawBash.trim().length > LAUNCHCTL_CMD_CAP && mentionsLaunch(rawBash)) return { deny: true, reason: 'launchctl-size-cap' }
    // Strip -d/--data payloads on the WHOLE command BEFORE splitting. A payload is
    // data, not an invocation; and since splitSegments is NOT quote-aware, a shell
    // separator (; && | &) INSIDE a dispatch body would otherwise orphan a fragment
    // that false-matches. Stripping first blanks the body (incl. any separators in
    // it), so the URL/method args still match but the body text never does. A
    // separator OUTSIDE the payload still splits, so `curl -d '' x ; crontab -r`
    // is still caught.
    const safeCommand = stripProseArguments(stripDataPayloads(stripGitCommitMessages(stripHeredocBodies(String(toolInput?.command ?? '')))))
    // Per-segment so an unrelated token elsewhere in a compound command cannot
    // turn a legit read (store inspection, schedule-API GET) into a false deny.
    const naiveSegs = splitSegments(safeCommand)
    // ONCE: decided once, on the whole RAW command, top level only (see onceCommandAllowed).
    const onceOk = (opts.depth ?? 0) === 0 && onceCommandAllowed(toolInput?.command)
    // SCHEDDIR1118: the per-task store, on separator-true segments; a cd / for /
    // variable that carries the store makes the later segments count as inside it.
    let inScheduleDir = false
    const schedSegs = splitSegmentsKeepQuotes(anchorBareScheduleDir(safeCommand, opts))
    // a store named anywhere in the command (not only as a text sender's text): every other segment then runs on
    // the allowlist (a pipe, a while loop, a process substitution carry it; Viktor 47414 M1)
    let tainted = schedSegs.some(segmentNamesStoreAsPath)
    for (const [k, seg] of schedSegs.entries()) {
      if (!scheduleDirBashSegmentAllowed(seg, inScheduleDir, tainted)) return { deny: true, reason: 'schedule-dir' }
      if (segmentEntersScheduleDir(seg)) inScheduleDir = true
      else if (/^(?:cd|pushd)(?:\s+[~/$]|\s*$)/.test(seg.replace(SHELL_LEAD_RX, ''))) {
        // an absolute cd leaves it, a relative one does not; the taint then only holds if a LATER segment names
        // the store (cd /x && cp a b after reading the store is free; ... done < <(ls store) is not)
        inScheduleDir = false
        tainted = schedSegs.slice(k + 1).some(segmentNamesStoreAsPath)
      }
    }
    for (const seg of naiveSegs) {
      // Match the self-pace bash patterns against the shell-normalised segment so a
      // `\/loop` / `$IFS/loop` evasion (which bash resolves to `/loop` at exec) is
      // still caught; the scheduler/store/API checks below use the RAW seg (scoped).
      //
      // These stay on the NAIVE segments ON PURPOSE. They are unanchored, so a
      // quoted region is not a hiding place for them -- and the naive scan is
      // what catches a real `subprocess.run(['tmux','send-keys',...])` inside a
      // heredoc body (measured 2026-08-05). Quote-aware segments here would have
      // dropped the detection of this gate's own founding incident vector.
      if (SELF_PACE_BASH_PATTERNS.some((re) => re.test(normalizeShellEvasion(seg)))) return { deny: true }
      // self-schedule store: block WRITE only (a read/grep is legit diagnostics)
      if (SCHEDULE_STORE_RX.test(seg) && WRITE_INTENT_RX.test(seg)) return { deny: true }
      // dashboard schedule API: block WRITE methods only (GET list/pending is legit)
      if (SCHEDULE_API_RX.test(seg) && HTTP_WRITE_RX.test(seg) && !onceOk) return { deny: true }
      // the egress allowlist: a plain read only (EGRESSSELFEDIT824)
      if (!allowlistBashSegmentAllowed(seg)) return { deny: true, reason: 'egress-allowlist' }
    }
    // The scheduler check is the ANCHORED one -- it fires on what sits at a
    // segment START -- so it is the one a fake segment boundary can mislead, and
    // the only one that gets quote-aware segments. Null (unresolvable quoting)
    // falls back to the naive split, i.e. to scanning strictly more.
    const masked = maskInertLiterals(safeCommand)
    const launchdOps = []
    // L1 (Viktor 2414): the exception holds only for a command that is ONE
    // segment, counted on the raw text (heredoc bodies and quotes included, so
    // this counts strictly more). Otherwise `cp evil.plist <path>; <bootstrap>`
    // would pass: the hash is measured at decision time, before the cp runs.
    const singleSegment = splitSegments(String(toolInput?.command ?? '')).filter(Boolean).length === 1
    for (const seg of (masked == null ? naiveSegs : splitSegments(masked))) {
      // scheduler binaries: deny the exec/submit forms, allow pure read-listing
      if (SCHEDULER_RX.test(seg) && !SCHEDULER_READ_RX.test(seg)) {
        // LAUNCHDOPS1013: the narrow exception, top level only (depth 0).
        const d = (opts.depth ?? 0) === 0 && singleSegment ? launchdOpsDecision(seg, opts) : { allowed: false }
        if (d.allowed) { launchdOps.push(d.entry); continue }
        if (d.mismatch) return { deny: true, reason: 'launchd-agent-mismatch' }
        const nearMiss = launchdShapeNearMiss(seg, opts)
        return nearMiss ? { deny: true, reason: 'launchd-shape', launchdShape: nearMiss } : { deny: true }
      }
    }
    // LAUNCHCTLSPELL1212: what the anchored check above did not see. An allowed exception (launchdOps) is a single
    // exact segment it already decided, so this runs only when there is none.
    if (!launchdOps.length && launchctlSpellingDenied(safeCommand, String(toolInput?.command ?? ''))) return { deny: true }
    // A command wrapped in sh -c / eval is decided as a command of its own,
    // with no exception inside; too deep a nesting is refused (fail-closed).
    const wrapBase = stripDataPayloads(stripGitCommitMessages(stripHeredocBodies(String(toolInput?.command ?? ''))))
    for (const payload of wrappedPayloads(wrapBase)) {
      const depth = (opts.depth ?? 0) + 1
      if (depth > MAX_WRAP_DEPTH) return { deny: true }
      const inner = gateDecision('Bash', { command: payload }, { cwd: opts.cwd, allowlistPath: opts.allowlistPath, home: opts.home, scheduleDir: opts.scheduleDir, depth })
      if (inner.deny) return inner
    }
    if (launchdOps.length) return { deny: false, launchdOps }
  }
  return { deny: false }
}

// IMAGESAFETY1020, the whole decision on its own: gateDecision runs it for
// sub-agents, and scripts/hooks/image-quarantine-gate.mjs runs it for the main
// agent, which does not get this self-pace gate (review P2, Klodel 9186).
// File tools and MCP tools by their path fields; Bash per segment after the same
// data/prose/heredoc stripping as above, and sh -c / eval payloads recursively.
export function screeningDecision(toolName, toolInput, opts = {}) {
  const name = String(toolName ?? '')
  if (screeningFileToolDenied(name, toolInput) || (name.startsWith('mcp__') && screeningPathMentioned(toolInput))) {
    return { deny: true, reason: 'image-quarantine' }
  }
  if (name !== 'Bash') return { deny: false }
  const raw = String(toolInput?.command ?? '')
  if (heredocBodyScreeningDenied(raw)) return { deny: true, reason: 'image-quarantine' }
  const heredocOpts = { screening: true }
  const safe = stripProseArguments(stripDataPayloads(stripGitCommitMessages(stripHeredocBodies(raw, heredocOpts))))
  // SCREENINGPROSE1114: the segment rule only; the pipe rule and the recursion below read `safe`/`raw`.
  for (const seg of splitSegments(blankScreeningProseWords(safe))) {
    if (!screeningBashSegmentAllowed(seg)) return { deny: true, reason: 'image-quarantine' }
  }
  if (!screeningPipesAllowed(safe)) return { deny: true, reason: 'image-quarantine' }
  const depth = (opts.depth ?? 0) + 1
  for (const payload of wrappedPayloads(stripDataPayloads(stripGitCommitMessages(stripHeredocBodies(raw, heredocOpts))))) {
    if (depth > MAX_WRAP_DEPTH) return { deny: true, reason: 'image-quarantine' }
    const inner = screeningDecision('Bash', { command: payload }, { depth })
    if (inner.deny) return inner
  }
  return { deny: false }
}

export const QUARANTINE_GATE_MSG =
  'Kep-karanten TILTOTT (governance hard-gate, IMAGESAFETY1020). A _unscreened/ es a ' +
  '_quarantine/ (valamint panna-elvetett/, visszavonva/, quarantine-meta/) alatti fajlt ugynok ' +
  'NEM nyitja meg (Read, Playwright, cat/open/qlmanage/sips, masolas, csatolas, chmod): amit ' +
  'megnyitsz, az a modell-szolgaltatohoz is kimegy. A nevek listazasa (ls, du) szabad. A szuro: ' +
  'scripts/image-safety/check.py. Kerdes eseten Kernel; a karanten sorsa Lex es Patrik dontese.'

const GATE_MSG =
  'Self-pace TILTOTT (governance hard-gate). Sub-agentkent NEM utemezhetsz sajat ' +
  'jovobeli turn-t: se ScheduleWakeup/Cron*/RemoteTrigger, se tmux send-keys, se ' +
  'scheduled_tasks.json iras, se /api/schedules POST, se /loop self-pace. Egyetlen kivetel: ' +
  'POST /api/schedules/once egy masik agenstol kapott, friss uzenet (originMsgId) folytatasara. Input-vezerelt ' +
  'vagy: csak az operator (channel) vagy egy peer (inter-agent) uzenete inditson. Ha varakozol, ' +
  'maradj idle a prompt-on -- a beerkezo uzenet majd ujrainditja a turn-t. SOHA ne valaszolj ' +
  'magadnak es SOHA ne dontsd el az operator helyett egy hozza intezett kerdest.'

// LAUNCHDSHAPE1217: shown only to a launchd-ops agent whose identity checks out, for a refused call that names an
// approved label (launchdShapeNearMiss). It states the rule the code enforces; it widens nothing.
export const LAUNCHD_SHAPE_GATE_MSG =
  'Launchd-kivetel TILTOTT: ez a hivas nem felel meg a kivetelnek (LAUNCHDOPS1013). A kivetel csak akkor el, ha a ' +
  'TELJES Bash-hivas EGYETLEN csupasz launchctl-parancs: elotag (cd, env, sudo), lancolas (; && | ujsor), ' +
  'atiranyitas (2>&1), echo rc es valtozo ($HOME, $(id -u)) nelkul. A harom alak, mindegyik KULON Bash-hivaskent: ' +
  'launchctl bootout gui/<uid>/<cimke> | launchctl bootstrap gui/<uid> ~/Library/LaunchAgents/<cimke>.plist ' +
  '(~/ vagy abszolut ut, $HOME nem) | launchctl kickstart [-k] gui/<uid>/<cimke>. A <uid> szammal irva, a nem nulla ' +
  'rc-t a Bash tool magatol mutatja. Ha a csupasz alak is megall: bootstrapnal a plist sha256-ja nincs jovahagyva ' +
  'a kapuban (re-pin PR kell), vagy a cimke ehhez az alparancshoz nincs engedve.'

const ALLOWLIST_GATE_MSG =
  'Egress-engedelylista TILTOTT (governance hard-gate). Sub-agentkent NEM irhatod a ' +
  'store/egress-allowlist.json-t: ez a kapu RAD vonatkozik. Ha egy domain kell, kerd a fo ' +
  'agenst (inter-agent uzenet: domain + miert); o a gazda jovahagyasaval veszi fel. ' +
  'Olvasni szabad: cat / grep / jq a fajlra (ertelmezo -- python, node -- nem).'

const SCHEDULE_DIR_GATE_MSG =
  'Utemezes-tar TILTOTT (governance hard-gate). Sub-agentkent a ~/.claude/scheduled-tasks/ ' +
  'ala (SKILL.md, task-config.json, mentes) NEM irhatsz: se Write/Edit, se Bash (cp, mv, tee, >, ' +
  'python, ...). Utemezes letrehozasat vagy modositasat kerd a fo agenstol (inter-agent uzenet: nev, ' +
  'cron Europe/Budapest, prompt, task/heartbeat). Olvasni szabad: cat / grep / head / ls / find. Ha a ' +
  'parancs a tarolot olvassa ES mast is futtat (python, sed, ...), bontsd kulon Bash-hivasokra.'

function allow() { process.exit(0) }

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }))
  process.exit(0)
}

function isInvokedDirectly() {
  try {
    const self = realpathSync(fileURLToPath(import.meta.url))
    const entry = process.argv[1] ? realpathSync(process.argv[1]) : ''
    return self === entry
  } catch {
    return false
  }
}
if (isInvokedDirectly()) {
  let payload
  try {
    payload = JSON.parse(readFileSync(0, 'utf-8'))
  } catch {
    allow() // malformed/empty input must never break the agent's tool calls
  }
  const agentArgAt = process.argv.indexOf('--agent')
  const opts = {
    cwd: payload?.cwd,
    agent: agentArgAt > 1 ? process.argv[agentArgAt + 1] ?? null : null,
    configDirAgent: agentFromConfigDir(process.env.CLAUDE_CONFIG_DIR),
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    home: homedir(),
  }
  const { deny: shouldDeny, reason, launchdOps, launchdShape } = gateDecision(payload?.tool_name, payload?.tool_input, opts)
  if (reason === 'launchd-agent-mismatch' || reason === 'launchd-shape' || (launchdOps && launchdOps.length)) {
    writeLaunchdOpsLog(opts, reason === 'launchd-agent-mismatch' ? [{ sub: 'MISMATCH', label: '-' }]
      : reason === 'launchd-shape' ? [{ sub: `SHAPE-DENY ${launchdShape.sub}`, label: launchdShape.label }] : launchdOps)
  }
  if (shouldDeny) deny(reason === 'egress-allowlist' ? ALLOWLIST_GATE_MSG : reason === 'image-quarantine' ? QUARANTINE_GATE_MSG : reason === 'schedule-dir' ? SCHEDULE_DIR_GATE_MSG : reason === 'launchd-shape' ? LAUNCHD_SHAPE_GATE_MSG : GATE_MSG)
  allow()
}

// M4: one line per exception use (and per identity mismatch), append-only.
function writeLaunchdOpsLog(opts, entries) {
  try {
    const path = join(dirname(fileURLToPath(import.meta.url)), '..', 'store', 'launchd-ops.log')
    const ts = new Date().toISOString()
    const lines = entries.map((e) => JSON.stringify({ ts, agent: opts.agent, config_dir_agent: opts.configDirAgent, sub: e.sub, label: e.label, plist_sha256: e.plist_sha256 ?? null }) + '\n')
    appendFileSync(path, lines.join(''), { mode: 0o600 })
  } catch { /* logging must never break the agent's tool call */ }
}
