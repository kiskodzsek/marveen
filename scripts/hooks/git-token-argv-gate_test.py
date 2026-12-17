#!/usr/bin/env python3
"""Tests for git-token-argv-gate.py: python3 -I scripts/hooks/git-token-argv-gate_test.py
Nothing is executed: the hook only reads the command text. Every token below is synthetic."""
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
    ):
        t0 = time.time()
        rc, _ = run(bash(big))
        dt = time.time() - t0
        check('linear: %s (%.2f s, rc %d)' % (label, dt, rc), dt < 3.0)

    print('%d FAIL' % fails)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
