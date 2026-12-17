#!/usr/bin/env python3
"""git-token-argv-gate.py -- PreToolUse(Bash) gate: no GitHub credential is built into a git extraheader in the
command text.

Why (card c00ecd63, Klodel 68912; the THIRD case of card 67df2578): on 2026-12-17 19:40 the main session ran
`git -c "http...extraheader=AUTHORIZATION: basic $(... $GH | base64)" fetch`, so the token stood in git's argv (and
in `ps`) for the whole fetch. The earlier cases were the push scripts (Viktor 45722, Klodel 50429); since 11-23 the
agens-ag-push-pr scripts pass the token through GIT_ASKPASS / a GIT_CONFIG_* env inside Python, and
agents/kernel/tools/argv-token-lint checks those files. A command typed into Bash was the open route: hence a gate.

What blocks (exit 2): the text holds an extraheader KEY WORD -- `extraheader` in the same word as a preceding `http`
(`-c http[.<url>].extraheader=...`, `--config-env=http...extraheader=`, `git config [--global] http...extraheader
VALUE`, `GIT_CONFIG_KEY_<n>=http...extraheader`, `GIT_CONFIG_PARAMETERS="'http...extraheader=...'"`, a brace form;
letter case does not matter) -- AND
  - any `$` anywhere in the text (a variable, `$(...)`, `${...}`: the value can be put together in more ways than a
    text gate can follow -- brace expansion, printf -v, read <<<, declare; Viktor 68974), or
  - a credential mark anywhere in the text: a backtick, `base64`, `authorization:`, `bearer `, `basic `, a GitHub
    token prefix (ghp_, gho_, ghs_, ghu_, github_pat_), `x-access-token`, `xargs` (a value fed from a file), or
  - GIT_CONFIG_KEY or GIT_CONFIG_PARAMETERS anywhere in the text (the env-pair and PARAMETERS routes: the key and the value can be set in other
    words -- printf -v, read, IFS== read -- the value from a file, with no `$` and no mark; a typed command has no
    reason to set an extraheader that way).
No exception for an empty `-c http.extraheader=` (a list reset): the next argument may carry the header all the
same; a bare reset passes only when the whole text has no `$` and no mark.
The words are those the shell hands over (shell_text, Viktor 68940 + 68974): one pass follows single quotes, double
quotes and backslash escapes; a backslash-newline joins; quotes and backslashes go; a word end (space, tab, newline,
`(`, `;`, `&`, `|`, `<`, `>`) that was quoted or escaped becomes a neutral char, so it does not split the word; no
backslash is kept, an escaped one neither (a nested `bash -c` / `eval` strips it once more). A word holding a brace
pair with a comma is also searched in its brace expansions (`http.extra{header,}`), bounded (8192 chars a word, 1024
results, 1 MiB in all); over the bounds any `$`, mark or GIT_CONFIG blocks. Every
cut is on the blocking side: quotes inside a `bash -c "..."` payload are not re-parsed (the whole payload is one word,
more `http` for the key test); a word longer than the 4096-char look-back counts as a key word; past 64 hits any `$`,
mark or GIT_CONFIG decides. An internal error with `extraheader` in the input blocks too (fail-closed).

Passes: the agens-ag-push-pr scripts and fetch_main_owner.py run by path (no extraheader in the text), a bare
`git -c http.extraheader= fetch` (no `$` or mark anywhere in the text), a grep for the word or the key with no `$` and no mark, a `--config-env=` naming an
env var set elsewhere (not modelled), and every curl -H Authorization (no extraheader: the dashboard API recipes).

An ACCIDENT guard, not a boundary (same uid). NOT MODELLED: a script file written earlier and run later; a header set
by `git config` in an earlier call and used later; a credential in a URL's userinfo (https://x:$T@host: argv-token-lint
R3 checks files only, Viktor 68940 INFO 3: follow-up card b0fb5e7c); an extraheader key assembled at run time (a
variable holding the key, `$'\\x65...'`, a key read from a file). A text that only DESCRIBES the shape (a here-document, an echo) is blocked
too: write such data with the Write tool. The message never repeats the command (it may hold a token).
"""
import json
import re
import sys

MARKS = ('`', 'base64', 'authorization:', 'bearer ', 'basic ', 'ghp_', 'gho_', 'ghs_', 'ghu_', 'github_pat_',
         'x-access-token', 'xargs')
WORD_END = ' \t\n\r(;&|<>'
NEUTRAL = '\x01'  # a quoted or escaped word end: part of the word, as for the shell
MAX_HITS = 64
LOOKBACK = 4096
BRACE_WORD = 8192
BRACE_VARIANTS = 1024
BRACE_CHARS = 1 << 20
BRACE_DROP = str.maketrans('', '', '{},')

MSG = ('GIT-TOKEN-ARGV-KAPU (kártya c00ecd63, Klodel 68912): a parancsszövegben egy git extraheader-kulcs mellett '
       '(git -c / --config-env / git config / GIT_CONFIG_*) $-kifejezés vagy hitelesítő-jel áll (Authorization, '
       'base64, backtick, token-előtag, xargs): a token a futás alatt a ps-ben és a transcriptben látszhat. '
       'Helyes út: fetch: python3 -I .claude/skills/agens-ag-push-pr/scripts/fetch_main_owner.py a '
       'vault-env-wrapperen át (a használat a szkript fejében); push: a skill push_pr*.py szkriptjei (GIT_ASKPASS). '
       'Ha a szöveg csak adat (dokumentáció, teszt), írd fájlba a Write eszközzel. / An expansion or a credential '
       'mark next to a git extraheader key in the command text; use the agens-ag-push-pr scripts.')
MSG_ERR = ('GIT-TOKEN-ARGV-KAPU: a kapu belső hibára futott egy extraheader-t tartalmazó parancson, ezért tilt '
           '(fail-closed). Használd a skill szkriptjeit (fetch_main_owner.py, push_pr*.py). / Internal error on an '
           'extraheader command: blocked (fail-closed).')


def shell_text(low):
    """The text as the shell's words: one linear pass. Quotes and backslashes go, a backslash-newline joins, and a word
    end inside quotes or after a backslash becomes NEUTRAL (part of the word). A quote nested in the other kind (the
    payload of a `bash -c "..."`) is dropped, not followed: the whole payload stays one word (blocking side)."""
    out = []
    q = None
    i, n = 0, len(low)
    while i < n:
        c = low[i]
        if c == '\\':
            # an escape (or a literal backslash in single quotes): the backslash goes either way, an escaped quote or
            # backslash too -- a nested `bash -c` / `eval` strips them once more (`ht\\tp` is `http` to the inner
            # shell; independent probe 12-17 21:2x) -- so no backslash is ever kept (blocking side)
            if i + 1 < n:
                nxt = low[i + 1]
                if nxt != '\n' and nxt not in '"\'\\':
                    out.append(NEUTRAL if nxt in WORD_END else nxt)
            i += 2
            continue
        if q is None:
            if c in '"\'':
                q = c
            else:
                out.append(c)
        elif c == q:
            q = None
        elif c not in '"\'':
            out.append(NEUTRAL if c in WORD_END else c)
        i += 1
    return ''.join(out)


def _subseq(needle, hay):
    """True when the letters of needle stand in hay in order (linear)."""
    it = iter(hay)
    return all(ch in it for ch in needle)


def _brace(word):
    """(start, end, alternatives) of the first brace pair that closes with a top-level comma inside, else None."""
    stack = []  # one frame per open brace: (its index, the commas at its own depth); one linear pass
    for i, c in enumerate(word):
        if c == '{':
            stack.append((i, []))
        elif c == ',' and stack:
            stack[-1][1].append(i)
        elif c == '}' and stack:
            j, commas = stack.pop()
            if commas:
                cuts = [j] + commas + [i]
                return j, i, [word[a + 1:b] for a, b in zip(cuts, cuts[1:])]
    return None


def brace_words(low):
    """The brace expansions (`extra{header,}`, `GIT_CONFIG_{KEY_0=...,VALUE_0=...}`) of the words that hold one, as
    extra words to search; None when the expansion is over its bounds (then the caller decides on the blocking side).
    Bounded: a word over BRACE_WORD chars, more than BRACE_VARIANTS results or BRACE_CHARS chars in all is over."""
    out, total = [], 0
    for word in re.split('[' + re.escape(WORD_END) + ']', low):
        if '{' not in word or ',' not in word or '}' not in word:
            continue
        # every expansion picks one alternative per brace, so it is a subsequence of the word without `{`, `}`, `,`:
        # a word where neither `extraheader` nor `git_config` is such a subsequence cannot expand to them
        flat = word.translate(BRACE_DROP)
        if not (_subseq('extraheader', flat) or _subseq('git_config', flat)):
            continue
        if len(word) > BRACE_WORD:
            return None
        todo, steps = [word], 0
        while todo:
            steps += 1
            if steps > BRACE_VARIANTS * 4:
                return None
            w = todo.pop()
            b = _brace(w)
            if b is None:
                out.append(w)
                total += len(w) + 1
                if len(out) > BRACE_VARIANTS or total > BRACE_CHARS:
                    return None
                continue
            j, i, parts = b
            todo.extend(w[:j] + part + w[i + 1:] for part in parts)
    return out


def cfg_route(low):
    """The env routes that name a config KEY: GIT_CONFIG_KEY_<n> or GIT_CONFIG_PARAMETERS (a bare GIT_CONFIG_VALUE_<n>
    names no key; Viktor's 1 MB filler probes, 12-17)."""
    return 'git_config_key' in low or 'git_config_parameters' in low


def blocked(text):
    """True when an extraheader key word meets a `$`, a mark or a GIT_CONFIG route (see the module doc)."""
    raw = text.lower()
    low = shell_text(raw)
    braces = brace_words(low)
    if braces is None:
        # a brace expansion over its bounds: whatever it holds, a `$`, a mark or GIT_CONFIG blocks (blocking side)
        return '$' in raw or cfg_route(low) or any(m in raw or m in low.replace(NEUTRAL, ' ') for m in MARKS)
    if braces:
        low = low + ' ' + ' '.join(braces)
    if 'extraheader' not in low:
        return False
    # the marks are looked for in the raw text, in the shell's words, and in those words with a quoted word end back
    # as a space (`"X: Bear""er v"` is `bearer v` to the shell: `bearer ` holds a space)
    spaced = low.replace(NEUTRAL, ' ')
    risky = '$' in low or '$' in raw or any(m in raw or m in spaced for m in MARKS)
    if not risky and not cfg_route(low):
        return False  # nothing a key word could carry: linear early exit
    start, hits = 0, 0
    while True:
        p = low.find('extraheader', start)
        if p < 0:
            return False
        hits += 1
        if hits > MAX_HITS:
            return risky or cfg_route(low)  # an absurd count: blocking side, linear
        start = p + 11
        # the word around it: back to the previous word end, at most LOOKBACK back
        w = p
        lim = max(0, p - LOOKBACK)
        while w > lim and low[w - 1] not in WORD_END:
            w -= 1
        # a word longer than the look-back is undecided: treated as a key word (blocking side)
        undecided = w == lim and lim > 0 and low[lim - 1] not in WORD_END
        word = low[w:p]
        # an extraheader config key always starts with `http` (http.extraheader, http.<url>.extraheader), so the
        # GIT_CONFIG_KEY_<n>= and GIT_CONFIG_PARAMETERS= forms are in this word too
        if not undecided and 'http' not in word:
            continue
        # A key word with a `$`, a mark or GIT_CONFIG ANYWHERE in the text (the early exit above): the GIT_CONFIG_KEY
        # can be set in another word (printf -v, read, IFS== read; independent probe 12-17 21:2x). No exception for
        # an empty `-c http.extraheader=`: the next argument may carry the header all the same (git takes it as a
        # subcommand, but it stands in the argv; Viktor 68940 probe block-tabs).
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
