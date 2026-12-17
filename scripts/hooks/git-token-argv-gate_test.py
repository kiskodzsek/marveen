#!/usr/bin/env python3
"""Tests for git-token-argv-gate.py: python3 -I scripts/hooks/git-token-argv-gate_test.py
Nothing is executed: the hook only reads the command text. Every token below is synthetic."""
import importlib.util
import json
import os
import subprocess
import sys
import time

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'git-token-argv-gate.py')
FAKE = 'ghp_' + 'A' * 36  # synthetic, never a real token

BLOCK = [
    ('the 12-17 19:40 shape (Klodel 68912)',
     'cd /Users/klodel/bubekai-poc/repo && git -c "http.https://github.com/.extraheader=AUTHORIZATION: basic '
     '$(printf \'x-access-token:%s\' "$GH" | base64)" fetch origin main'),
    ('the 11-23 push-script shape, typed', "git -c http.extraheader='AUTHORIZATION: basic '$(echo -n x:$GITHUB_TOKEN | base64) push origin HEAD"),
    ('a literal pasted header', 'git -c http.extraheader="AUTHORIZATION: basic eC1hY2Nlc3MtdG9rZW46eHl6" fetch'),
    ('a literal token prefix', 'git -c http.extraheader="Authorization: token ' + FAKE + '" fetch'),
    ('bearer', 'git -c http.https://github.com/.extraheader="Authorization: Bearer ${GH}" ls-remote origin'),
    ('upper case key', 'git -c HTTP.EXTRAHEADER="AUTHORIZATION: BASIC $(cat t | base64)" fetch'),
    ('-chttp glued', 'git -chttp.extraheader="Authorization: basic $(base64 <<< x)" fetch'),
    ('a header built before, then $H', 'H="AUTHORIZATION: basic $(printf x | base64)"; git -c http.extraheader="$H" fetch'),
    ('a header from outside, only $H', 'git -c http.extraheader="$HDR" fetch origin'),
    ('${H} unquoted', 'git -c http.extraheader=${HDR} fetch origin'),
    ('GIT_CONFIG_* pair with a mark',
     'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader '
     'GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf x:$GH | base64)" git fetch origin'),
    ('GIT_CONFIG_* pair, value only a variable',
     'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader GIT_CONFIG_VALUE_0="$HDR" git fetch'),
    ('GIT_CONFIG_PARAMETERS', "GIT_CONFIG_PARAMETERS=\"'http.extraheader=Authorization: basic $(x|base64)'\" git fetch"),
    ('--config-env with the header in the same text',
     'HDR="Authorization: basic $(x | base64)" git --config-env=http.extraheader=HDR fetch'),
    ('git config --global', 'git config --global http.https://github.com/.extraheader "AUTHORIZATION: basic $(x|base64)"'),
    ('git -C dir config --local', 'git -C /r config --local http.extraheader "Authorization: bearer ' + FAKE + '"'),
    ('inside bash -c', "bash -c 'git -c http.extraheader=\"Authorization: basic $(x|base64)\" fetch'"),
    ('backtick', 'git -c http.extraheader="Authorization: basic `x | base64`" fetch'),
    ('a backtick only (no other mark)', 'git -c http.extraheader="`cat /tmp/hdr`" fetch'),
    ('a token prefix only (no other mark)', 'git -c http.extraheader="token ' + FAKE + '" fetch'),
    ('the real shape after 70 harmless extraheader words (the hit cap decides on the marks)',
     'echo ' + 'extraheader ' * 70 + '; git -c http.extraheader="Authorization: basic $(x|base64)" fetch'),
    ('after a newline in a longer script', 'set -e\ncd /r\ngit -c http.extraheader="Authorization: basic $(x|base64)" fetch\necho done'),
    # Viktor 68940 (a)-(f): the shell removes quotes and backslashes and joins lines before git gets the word
    ('(a) a quoted http in the key', 'git -c "http".extraheader="$HDR" fetch'),
    ('(a) a quoted extraheader in the key', 'git -c http."extraheader"="Authorization: basic $(x|base64)" fetch'),
    ('(a) a quoted url section', 'git -c http."https://github.com/".extraheader="$HDR" fetch'),
    ('(a) a key assembled from quotes', 'git -c http.ext""raheader="$HDR" fetch'),
    ('(b) bash -c with an escaped quote and an escaped $', 'bash -c "git -c http.extraheader=\\"\\$HDR\\" fetch"'),
    ('(b) sh -c with an escaped $', 'sh -c "git -c http.extraheader=\\$HDR fetch"'),
    ('(b) eval with an escaped ${}', 'eval "git -c http.extraheader=\\"\\${HDR}\\" fetch"'),
    ('(c) a backslash-newline inside extraheader', 'git -c http.extra\\\nheader="$HDR" fetch'),
    ('(c) a backslash-newline after http', 'git -c http\\\n.extraheader="$HDR" fetch'),
    ('(c) a backslash-newline between key and value', 'git config http.extraheader \\\n "$HDR"'),
    ('(d) 17+ spaces between key and value', 'git config http.extraheader' + ' ' * 20 + '"$HDR"'),
    ('(e) past the hit cap, a mark-less $ value',
     'echo ' + 'extraheader ' * 70 + '; git -c http.extraheader="$HDR" fetch'),
    ('(f) a key word longer than the look-back', 'git -c http.https://github.com/' + 'a' * 5000 + '/.extraheader="$HDR" fetch'),
]

# One row per credential mark, each holding exactly that one mark and no `$` value (Viktor 68940 test request 2:
# a mark removed from MARKS must fail a test of its own). main() checks the one-mark property against the module.
SINGLE_MARK = [
    ('$(', 'git -c http.extraheader="X-Hdr: v $(cat f)" fetch'),
    ('`', 'git -c http.extraheader="X-Hdr: v `cat f`" fetch'),
    ('$gh', 'git -c http.extraheader="X-Hdr: v $GH" fetch'),
    ('${gh', 'git -c http.extraheader="X-Hdr: v ${GH}" fetch'),
    ('$github', 'git -c http.extraheader="X-Hdr: v $GITHUB_TOKEN" fetch'),
    ('${github', 'git -c http.extraheader="X-Hdr: v ${GITHUB_TOKEN}" fetch'),
    ('base64', 'git -c http.extraheader="X-Hdr: v base64-text" fetch'),
    ('authorization:', 'git -c http.extraheader="Authorization: token-from-a-file" fetch'),
    ('bearer ', 'git -c http.extraheader="X-Hdr: bearer v" fetch'),
    ('basic ', 'git -c http.extraheader="X-Hdr: basic v" fetch'),
    ('ghp_', 'git -c http.extraheader="X-Hdr: ghp_' + 'A' * 36 + '" fetch'),
    ('gho_', 'git -c http.extraheader="X-Hdr: gho_' + 'A' * 36 + '" fetch'),
    ('ghs_', 'git -c http.extraheader="X-Hdr: ghs_' + 'A' * 36 + '" fetch'),
    ('ghu_', 'git -c http.extraheader="X-Hdr: ghu_' + 'A' * 36 + '" fetch'),
    ('github_pat_', 'git -c http.extraheader="X-Hdr: github_pat_' + 'A' * 40 + '" fetch'),
    ('x-access-token', 'git -c http.extraheader="X-Hdr: x-access-token v" fetch'),
]

PASS = [
    ('fetch_main_owner.py through the vault wrapper',
     'cd /Users/klodel/marveen && OWNER=bubekai REPO=bubek REPO_DIR=/Users/klodel/bubekai-poc/repo '
     'GH=vault:github-github_personal_access_token ./scripts/vault-env-wrapper.sh '
     'python3 -I .claude/skills/agens-ag-push-pr/scripts/fetch_main_owner.py main'),
    ('push_pr_owner.py', 'python3 -I .claude/skills/agens-ag-push-pr/scripts/push_pr_owner.py /r /pr.md'),
    ('plain fetch', 'git -C /r -c core.fsmonitor=false fetch -q origin'),
    ('reset the header list', 'git -c http.extraheader= fetch origin'),
    ('grep for the word', 'grep -rn "extraheader" .claude/skills/agens-ag-push-pr/scripts | head'),
    ('grep for the key, no mark', 'grep -n "http.extraheader" a.py b.py'),
    ('the dashboard API recipe (no extraheader)',
     'curl -s -H "Authorization: Bearer $(cat /Users/klodel/marveen/store/.dashboard-token)" localhost:3420/api/kanban'),
    ('a base64 call without extraheader', 'printf x | base64'),
    ('extraheader word outside a git config position, with a mark', 'echo extraheader; X=$(date)'),
    ('a GIT_CONFIG_* pair for another key with a variable',
     'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0="$D" git status'),
    ('empty', ''),
    # Viktor 68940 test request 4: under the hit cap an unrelated mark decides nothing (a cap of 2 would block this)
    ('3 harmless extraheader words and an unrelated mark',
     'echo a.extraheader b.extraheader c.extraheader; X=$(date)'),
    ('a quoted extraheader word in a grep, no mark, no $', "grep -n 'extraheader' a.py"),
]


def run(payload_text):
    p = subprocess.run([sys.executable, '-I', HOOK], input=payload_text, capture_output=True, text=True, timeout=30)
    return p.returncode, p.stderr


def bash(cmd):
    return json.dumps({'tool_name': 'Bash', 'tool_input': {'command': cmd}})


def main():
    fails = 0

    def check(name, ok, detail=''):
        nonlocal fails
        print(('ok   ' if ok else 'FAIL ') + name + ('' if ok else ' ' + detail))
        fails += not ok

    for name, cmd in BLOCK:
        rc, err = run(bash(cmd))
        check('BLOCK ' + name, rc == 2 and 'GIT-TOKEN-ARGV-KAPU' in err, 'rc %d' % rc)
    for name, cmd in PASS:
        rc, err = run(bash(cmd))
        check('PASS  ' + name, rc == 0 and not err, 'rc %d %r' % (rc, err[:120]))

    spec = importlib.util.spec_from_file_location('gate', HOOK)
    gate = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gate)
    check('SINGLE_MARK covers every mark of the module', sorted(m for m, _ in SINGLE_MARK) == sorted(gate.MARKS),
          repr(sorted(set(gate.MARKS) ^ {m for m, _ in SINGLE_MARK})))
    for mark, cmd in SINGLE_MARK:
        low = cmd.lower()
        held = [m for m in gate.MARKS if m in low or m in gate.shell_text(low)]
        check('one mark only in the %r row' % mark, held == [mark], repr(held))
        rc, err = run(bash(cmd))
        check('BLOCK the %r mark alone' % mark, rc == 2 and 'GIT-TOKEN-ARGV-KAPU' in err, 'rc %d' % rc)

    rc, err = run(bash('git -c http.extraheader="Authorization: token ' + FAKE + '" fetch'))
    check('the message never repeats the command (no token in stderr)', rc == 2 and FAKE not in err and 'Authorization: token' not in err)
    rc, _ = run(json.dumps({'tool_name': 'Read', 'tool_input': {'command': BLOCK[0][1]}}))
    check('another tool passes', rc == 0)
    rc, _ = run(json.dumps({'tool_name': 'Bash', 'tool_input': {}}))
    check('no command passes', rc == 0)
    rc, err = run('{not json, extraheader=Authorization')
    check('broken input with extraheader -> blocked (fail-closed)', rc == 2 and 'fail-closed' in err)
    rc, _ = run('{not json')
    check('broken input without extraheader -> passes', rc == 0)

    for label, big in (
        ('1 MB of "http" in one word ending in many extraheader', 'http' * 200000 + 'extraheader' * 8000),
        ('1 MB of extraheader words', ' a.extraheader=x' * 65000),
        ('1 MB of GIT_CONFIG_VALUE_ words', 'GIT_CONFIG_KEY_0=http.extraheader ' + 'GIT_CONFIG_VALUE_0=x ' * 50000),
        ('1 MB of runs of = and spaces after extraheader keys', ('http.extraheader' + '=' * 2000 + ' ') * 500),
    ):
        t0 = time.time()
        rc, _ = run(bash(big))
        dt = time.time() - t0
        check('linear: %s (%.2f s, rc %d)' % (label, dt, rc), dt < 3.0)
    # Viktor 68940 test request 3: the time side of the hit cap. One 1 MB word of extraheader without a mark or a
    # `$`: every hit looks back LOOKBACK chars, so without the cap this runs for many seconds; with it it passes fast.
    t0 = time.time()
    rc, _ = run(bash('a.extraheader' * 80000))
    dt = time.time() - t0
    check('the hit cap bounds the time: one 1 MB extraheader word, no mark (%.2f s, rc %d)' % (dt, rc),
          rc == 0 and dt < 3.0)
    t0 = time.time()
    rc, _ = run(bash('a.extraheader' * 80000 + ' $(x)'))
    dt = time.time() - t0
    check('the same with a mark blocks fast (%.2f s, rc %d)' % (dt, rc), rc == 2 and dt < 3.0)

    print('%d FAIL' % fails)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
