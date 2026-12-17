#!/usr/bin/env python3
"""git-token-argv-gate.py -- PreToolUse(Bash) gate: no GitHub credential is built into a git extraheader in the
command text.

Why (card c00ecd63, Klodel 68912; the THIRD case of card 67df2578): on 2026-12-17 19:40 the main session ran
`git -c "http...extraheader=AUTHORIZATION: basic $(... $GH | base64)" fetch`, so the token stood in git's argv (and
in `ps`) for the whole fetch. The earlier cases were the push scripts (Viktor 45722, Klodel 50429); since 11-23 the
agens-ag-push-pr scripts pass the token through GIT_ASKPASS / a GIT_CONFIG_* env inside Python, and
agents/kernel/tools/argv-token-lint checks those files. A command typed into Bash was the open route: hence a gate.

What blocks (exit 2): the text holds an `extraheader` in a git config position --
in the same word as a preceding `http` (`-c http[.<url>].extraheader=...`, `--config-env=http...extraheader=`,
`git config [--global] http...extraheader VALUE`, `GIT_CONFIG_KEY_<n>=http...extraheader`, `GIT_CONFIG_PARAMETERS=
"'http...extraheader=...'"`; quotes and letter case do not matter) -- AND a credential mark: anywhere in the text `$(`, a backtick, `$GH`/`${GH`, `$GITHUB`/`${GITHUB`, `base64`,
`authorization:`, `bearer `, `basic `, a GitHub token prefix (ghp_, gho_, ghs_, ghu_, github_pat_) or `x-access-token`;
or the extraheader value itself starts with a `$` expansion (a header built earlier: `-c http.extraheader="$H"`).
An internal error with `extraheader` in the input blocks too (fail-closed); any other error passes.

Passes: the agens-ag-push-pr scripts and fetch_main_owner.py run by path (no extraheader in the text), a bare
`git -c http.extraheader= fetch` (resets the list, no credential), a grep for the word, and every curl -H
Authorization (no extraheader: the dashboard API recipes).

An ACCIDENT guard, not a boundary (same uid). NOT MODELLED: a script file written earlier and run later; a header set
by `git config` in an earlier call and used later; a credential in a URL's userinfo (https://x:$T@host: argv-token-lint
R3 checks files only); an extraheader word assembled at run time (`ext""raheader`, a variable holding the key). A text
that only DESCRIBES the shape (a here-document, an echo) is blocked too: write such data with the Write tool.
The message never repeats the command (it may hold a token).
"""
import json
import sys

MARKS = ('$(', '`', '$gh', '${gh', '$github', '${github', 'base64', 'authorization:', 'bearer ', 'basic ',
         'ghp_', 'gho_', 'ghs_', 'ghu_', 'github_pat_', 'x-access-token')
WORD_END = ' \t\n\r"\'(;&|<>'
MAX_HITS = 64

MSG = ('GIT-TOKEN-ARGV-KAPU (kártya c00ecd63, Klodel 68912): a parancsszövegben egy git extraheader-értékbe '
       '(git -c / --config-env / git config / GIT_CONFIG_*) hitelesítő kerül (Authorization, base64, $(...), $GH, '
       'token-előtag vagy egy előre összerakott $változó): a token a futás alatt a ps-ben és a transcriptben látszik. '
       'Helyes út: fetch: python3 -I .claude/skills/agens-ag-push-pr/scripts/fetch_main_owner.py a '
       'vault-env-wrapperen át (a használat a szkript fejében); push: a skill push_pr*.py szkriptjei (GIT_ASKPASS). '
       'Ha a szöveg csak adat (dokumentáció, teszt), írd fájlba a Write eszközzel. / A credential goes into a git '
       'extraheader value in the command text; use the agens-ag-push-pr scripts (GIT_ASKPASS / env header).')
MSG_ERR = ('GIT-TOKEN-ARGV-KAPU: a kapu belső hibára futott egy extraheader-t tartalmazó parancson, ezért tilt '
           '(fail-closed). Használd a skill szkriptjeit (fetch_main_owner.py, push_pr*.py). / Internal error on an '
           'extraheader command: blocked (fail-closed).')


def blocked(text):
    """True when an extraheader in a git config position meets a credential mark (see the module doc)."""
    low = text.lower()
    if 'extraheader' not in low:
        return False
    has_mark = any(m in low for m in MARKS)
    start, hits = 0, 0
    while True:
        p = low.find('extraheader', start)
        if p < 0:
            return False
        hits += 1
        if hits > MAX_HITS:
            return has_mark  # an absurd count: decide on the marks alone (linear, fail-closed side)
        start = p + 11
        # the word around it: back to the previous word end (a quote ends a word too), at most 4096 back
        w = p
        lim = max(0, p - 4096)
        while w > lim and low[w - 1] not in WORD_END:
            w -= 1
        word = low[w:p]
        # an extraheader config key always starts with `http` (http.extraheader, http.<url>.extraheader), so the
        # GIT_CONFIG_KEY_<n>= and GIT_CONFIG_PARAMETERS= forms are in this word too (a quote ends a word)
        if 'http' not in word:
            continue
        if has_mark:
            return True
        # the value right after: `=`, spaces and quotes, then a `$` expansion
        q = start
        end = min(len(low), q + 16)
        while q < end and low[q] in '= \t"\'':
            q += 1
        if q < len(low) and low[q] == '$':
            return True
        # the GIT_CONFIG_* pair: the key names extraheader, a GIT_CONFIG_VALUE_<n> holds an expansion
        if value_expansion(low):
            return True


def value_expansion(low):
    """A GIT_CONFIG_VALUE_<n>= whose value (after quotes) starts with `$`."""
    i = 0
    while True:
        i = low.find('git_config_value_', i)
        if i < 0:
            return False
        e = low.find('=', i, i + 40)
        i += 17
        if e < 0:
            continue
        q = e + 1
        while q < len(low) and q < e + 8 and low[q] in '"\'':
            q += 1
        if q < len(low) and low[q] == '$':
            return True


def main():
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw)
        if not isinstance(payload, dict) or payload.get('tool_name') != 'Bash':
            return 0
        cmd = (payload.get('tool_input') or {}).get('command')
        if not isinstance(cmd, str):
            return 0
        if blocked(cmd):
            sys.stderr.write(MSG + '\n')
            return 2
        return 0
    except Exception:
        if 'extraheader' in raw.lower():
            sys.stderr.write(MSG_ERR + '\n')
            return 2
        return 0


if __name__ == '__main__':
    sys.exit(main())
