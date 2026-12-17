#!/usr/bin/env python3
"""git-token-argv-gate.py -- PreToolUse(Bash) gate: no git extraheader key in the Bash command text.

Why (card c00ecd63, Klodel 68912; the THIRD case of card 67df2578): on 2026-12-17 19:40 the main session ran
`git -c "http...extraheader=AUTHORIZATION: basic $(... $GH | base64)" fetch`, so the token stood in git's argv (and
in `ps`) for the whole fetch. The earlier cases were the push scripts (Viktor 45722, Klodel 50429); since 11-23 the
agens-ag-push-pr scripts pass the token through GIT_ASKPASS / a GIT_CONFIG_* env inside Python, and
agents/kernel/tools/argv-token-lint checks those files. A command typed into Bash was the open route: hence a gate.

The rule (Klodel 68984, decision (A) after three rounds of a lexer + credential-mark gate that Viktor broke each
time: 68940, 68974, 68981): a DENY rule with no exception for the value. It blocks (exit 2) when the command text,
read as below, holds `http` and LATER `extraheader` -- anywhere, any distance apart, across words, quotes, lines and
commands. Every extraheader config key starts with `http` (http.extraheader, http.<url>.extraheader, also inside
GIT_CONFIG_KEY_<n>= and GIT_CONFIG_PARAMETERS=), so every way of typing the key is caught, whatever the value is and
however it is built (a $-expansion, a file, a python/node/awk one-liner, sed | sh, xargs, parallel).
How the text is read:
  - in this order: the text is lower-cased (git section and variable names are case-insensitive); a backslash-newline
    is removed (the shell joins the line); a `$` right before a quote (`$''`, `$""`) is removed; every `"`, `'`, `\\`
    and CR is removed. So `ext""raheader`, `"http".extraheader`, `ht\\tp`, `extra\\<newline>header` are the key, and an
    escaped brace `\\{` counts as a brace (overblock side);
  - a letter brace sequence (after lower-casing: `{x..x}`, `{a..z}`, `{a..z..2}`, `{A..Z}`) stands for ANY one
    character, whatever its ends or step: `e{x..x}tra`. A number sequence (`{1..3}`) gives digits only: it is a
    group without a comma (next point);
  - a brace group with commas tries each alternative in turn, nested too (`extra{header,}`, `ex{t{ra,x},}header`,
    `e{x,<any padding>}traheader`); one linear pass with a set of match states, no expansion. An `http` once seen is
    kept across a comma (a quoted or escaped comma splits nothing for the shell). A group without a
    comma is read as if its braces were not there. When more than 256 braces are open at once (nesting depth, an
    unclosed `{` counts), the letters h-t-t-p-e-x-t-r-a-h-e-a-d-e-r in order anywhere in the text decide (blocking
    side). The plain reading (only the braces removed) blocks as well.
Accepted overblock (Klodel 68984: the price of a simple rule; an exception only on a measured need, in a later
round): a bare reset `git -c http.extraheader= fetch`, a grep for the KEY (`grep http.extraheader`, or `grep
extraheader` after a URL in the same text), an echo / here-document that describes the key, any text with a URL and
later the word extraheader. Write such data with the Write tool and run it by path. An input that is not valid JSON
with `extraheader` in it blocks (fail-closed); a JSON that is not an object, another tool, or a command that is not a
string passes (the Bash tool always sends a string). The message never repeats the command (it may hold a token).

Passes: the agens-ag-push-pr scripts and fetch_main_owner.py run by path (no extraheader in the text), a grep for
the bare word `extraheader` with no `http` before it, every curl -H Authorization (no extraheader: the dashboard API
recipes), any other tool.

An ACCIDENT guard, not a boundary (same uid). NOT MODELLED: a script file written earlier and run later; a header set
by `git config` in an earlier call and used later; a credential in a URL's userinfo (https://x:$T@host: argv-token-lint
R3 checks files only, Viktor 68940 INFO 3: follow-up card b0fb5e7c); a key assembled at run time (a variable or a
command substitution holding a part of it, with no literal `http` ... `extraheader` left in the text --
`ext${E}raheader`, `$(printf ht%s tp).extraheader` --, `$'\\x65...'` escapes, a key read from a file, an
include.path / --file config).
"""
import json
import re
import sys

KEY_HTTP = 'http'
KEY_EXTRA = 'extraheader'
# match states: 0..4 walk `http` (4 = seen, kept for the rest of the text), 5..16 walk `extraheader` (16 = found)
_GAP = 4
_X0 = 5
_DONE = 1 << 16
_ALL_STEPS = 0
_STEP = {}
for _i, _c in enumerate(KEY_HTTP):
    _STEP[_c] = _STEP.get(_c, 0) | (1 << _i)
    _ALL_STEPS |= 1 << _i
for _i, _c in enumerate(KEY_EXTRA):
    _STEP[_c] = _STEP.get(_c, 0) | (1 << (_X0 + _i))
    _ALL_STEPS |= 1 << (_X0 + _i)
WILD = '\x00'  # a brace sequence expression: any one character
_STEP[WILD] = _ALL_STEPS
MAX_DEPTH = 256

SEQ = re.compile(r'\{[a-z]\.\.[a-z](?:\.\.[+-]?\d+)?\}')  # a letter sequence; a number one gives no letter
DROP = str.maketrans('', '', '"\'\\\r')
BRACES = str.maketrans('', '', '{}')

MSG = ('GIT-TOKEN-ARGV-KAPU (kártya c00ecd63, Klodel 68912/68984): a parancsszövegben egy git extraheader-kulcs '
       '(http...extraheader) áll. Ezen az úton a header (a token) a futás alatt a ps-ben és a transcriptben látszhat, '
       'ezért a kulcs a Bash-szövegben értéktől függetlenül tilos. Helyes út: fetch: python3 -I '
       '.claude/skills/agens-ag-push-pr/scripts/fetch_main_owner.py a vault-env-wrapperen át (a használat a szkript '
       'fejében); push: a skill push_pr*.py szkriptjei (GIT_ASKPASS). Ha a szöveg csak adat (dokumentáció, teszt, '
       'grep), írd fájlba a Write eszközzel, és út szerint futtasd. / A git extraheader key in the command text is '
       'denied whatever its value; use the agens-ag-push-pr scripts.')
MSG_ERR = ('GIT-TOKEN-ARGV-KAPU: a kapu belső hibára futott egy extraheader-t tartalmazó parancson, ezért tilt '
           '(fail-closed). Használd a skill szkriptjeit (fetch_main_owner.py, push_pr*.py). / Internal error on an '
           'extraheader command: blocked (fail-closed).')


def normalize(text):
    """The text as the key reader sees it (module doc): lower case, a backslash-newline joined, `$` before a quote,
    quotes, backslashes and CR removed. The brace forms are read by blocked()."""
    low = text.lower().replace('\\\n', '')
    return low.replace('$\'', '\'').replace('$"', '"').translate(DROP)


def _step(states, c):
    """One character: every state whose next key letter is c moves on, `http` once seen stays, a match may start."""
    nxt = ((states & _STEP.get(c, 0)) << 1) | (states & (1 << _GAP)) | 1
    if nxt & (1 << _GAP):
        nxt |= 1 << _X0
    return nxt


def _flat(low):
    """The plain reading (Klodel 68984): braces removed, `http` and later `extraheader`."""
    flat = low.translate(BRACES)
    at = flat.find(KEY_HTTP)
    return at >= 0 and flat.find(KEY_EXTRA, at + len(KEY_HTTP)) >= 0


def _in_order(needle, hay):
    """True when the letters of needle stand in hay in order, a WILD standing for any one of them (greedy, linear)."""
    k = 0
    for c in hay:
        if c == needle[k] or c == WILD:
            k += 1
            if k == len(needle):
                return True
    return False


def _alternatives(low):
    """The brace reading: a sequence expression is one WILD character, a comma group tries each alternative."""
    low = SEQ.sub(WILD, low)
    states = 1
    stack = []  # one frame per open brace group: [states before the group, union of the finished alternatives, comma?]
    for c in low:
        if c == '{':
            if len(stack) >= MAX_DEPTH:
                # an absurd nest: the letters in order decide, WILD for any letter (blocking side, linear)
                return _in_order(KEY_HTTP + KEY_EXTRA, low)
            stack.append([states, 0, False])
            continue
        if c == ',' and stack:
            frame = stack[-1]
            frame[1] |= states
            frame[2] = True
            # the next alternative starts from the state before the group, but an `http` once seen is kept: the rule
            # is "http, then extraheader anywhere later", and a quoted or escaped comma is no separator to the shell
            # (Viktor 68990 B1-B3: `{"http.https://x/a,b/.e"{x..x}"traheader=V",q}`)
            states = frame[0] | (states & (1 << _GAP))
            # the seen http also opens an extraheader match at once, as _step does: an alternative that starts with
            # its `e` must count (Viktor 68993: `{http,e{x..x}traheader}`)
            if states & (1 << _GAP):
                states |= 1 << _X0
            continue
        if c == '}':
            if stack:
                _, done, comma = stack.pop()
                if comma:
                    states |= done
            continue
        states = _step(states, c)
        if states & _DONE:
            return True
    return False


def blocked(text):
    """True when the text holds `http` and later `extraheader`, read plainly or brace by brace (module doc)."""
    low = normalize(text)
    if _flat(low):
        return True
    if '{' not in low:
        return False  # no brace: the plain reading was the whole rule
    return _alternatives(low)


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
