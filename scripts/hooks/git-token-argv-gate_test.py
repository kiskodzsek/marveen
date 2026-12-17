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
    # Viktor 68974 (2nd round): a quoted or escaped word end is part of the shell word; the value can be put together
    # in more ways than a text gate can follow (brace, printf -v, read, declare)
    ('b35 a quoted space in the url section', 'git -c "http.https://h/a b/.extraheader=Authorization: basic x" fetch'),
    ('b36 a quoted tab in the url section', 'git -c "http.https://h/a\tb/.extraheader=Authorization: basic x" fetch'),
    ('b37 a quoted ( in the url section', 'git -c "http.https://h/a(b/.extraheader=Authorization: basic x" fetch'),
    ('b38 a quoted ; and & in the url section', 'git -c "http.https://h/a;b&c/.extraheader=X: ' + FAKE + '" fetch'),
    ('b39 a quoted < in the url section', "git -c 'http.https://h/a<b/.extraheader=X: basic y' fetch"),
    ('b40 an escaped space in the url section', 'git -c http.https://h/a\\ b/.extraheader="Authorization: x" fetch'),
    ('b41 git config with a quoted space in the key', 'git config "http.https://h/a b/.extraheader" "Bearer x"'),
    ('b41 GIT_CONFIG_PARAMETERS with a quoted space', "GIT_CONFIG_PARAMETERS=\"'http.https://h/a b/.extraheader=x'\" git fetch"),
    ('b42 brace expansion of the env pair',
     'export GIT_CONFIG_COUNT=1 GIT_CONFIG_{KEY_0=http.extraheader,VALUE_0=$HDR}; git fetch'),
    ('b42 brace expansion of the env pair, a literal value', 'export GIT_CONFIG_{KEY_0=http.extraheader,VALUE_0=x}; git fetch'),
    ('b43 printf -v into GIT_CONFIG_VALUE_0',
     'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraheader; printf -v GIT_CONFIG_VALUE_0 %s "$HDR"; '
     'export GIT_CONFIG_VALUE_0; git fetch'),
    ('b44 brace in the key', 'git -c http.{extraheader,x}=$HDR fetch'),
    ('read from a file into GIT_CONFIG_VALUE_0 (no $, no mark)',
     'read -r GIT_CONFIG_VALUE_0 < /tmp/h; export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraheader '
     'GIT_CONFIG_VALUE_0; git fetch'),
    ('declare -x of the pair', 'declare -x GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraheader GIT_CONFIG_VALUE_0="$H"'),
    ('read <<< into a variable, then the value', 'read -r H <<< "$(cat /tmp/h)"; git -c http.extraheader="$H" fetch'),
    ('a value fed from a file by xargs', 'xargs -I{} git -c http.extraheader={} fetch < /tmp/h'),
    ('a reset first, then a real value', 'git -c http.extraheader= -c http.extraheader="$HDR" fetch'),
    ('an empty key, then the header as the next argument (tabs)', 'git\t-c\thttp.extraheader=\t"AUTHORIZATION: bearer ' + FAKE + '"\tfetch'),
    ('an empty key, then a variable as the next argument', 'git -c http.extraheader= "$HDR" fetch'),
    ('a reset with a $ elsewhere (blocking side, documented)', 'cd $HOME/r && git -c http.extraheader= fetch'),
    # Viktor 68974 surviving mutants: N05 (single quote kept), N07 (marks on the raw text only)
    ('N05 a key assembled from single quotes', "git -c http.ext''raheader=\"Authorization: x\" fetch"),
    ('N07 a mark split by quotes (ba""se64)', 'git -c http.extraheader="X: ba""se64 v" fetch'),
    ('N07 a mark split by quotes (Bear""er)', 'git -c http.extraheader="X: Bear""er v" fetch'),
    # independent probe on the 3rd draft (a fresh subagent, from the rule text only): 6 shapes
    ('a brace splits the key word itself', 'git -c http.extra{header,}="$H" fetch'),
    ('a nested brace in the key word', 'git -c http.ex{t{ra,x},}header="$H" fetch'),
    ('a double escape inside a bash -c payload', 'bash -c "git -c ht\\\\tp.extraheader=v fetch"; echo $HOME'),
    ('a double escape through eval', 'eval git -c ht\\\\tp.extraheader=\\"\\$H\\" fetch'),
    ('printf -v sets the GIT_CONFIG key, read the value from a file',
     'printf -v GIT_CONFIG_KEY_0 %s http.extraheader; read -r GIT_CONFIG_VALUE_0 < hdr; '
     'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0; git fetch'),
    ('read <<< sets the GIT_CONFIG key',
     'read GIT_CONFIG_KEY_0 <<< http.extraheader; read -r GIT_CONFIG_VALUE_0 < hdr; '
     'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0; git fetch'),
    ('IFS== read sets the pair',
     'IFS== read -r GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0 <<< http.extraheader=v; '
     'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0'),
    # Viktor 68981 (3rd round, own3.py): a brace sequence, an unquoted or escaped CR, a single-quote backslash, a value
    # from a file or the env with no $ and no mark (python, awk, sed | sh, parallel, node)
    ('R1 a brace sequence in the key', 'git -c http.e{x..x}traheader="Authorization: basic $(x|base64)" fetch'),
    ('R2 a brace sequence between quotes', "git -c 'http.extra'{h..h}'eader=Authorization: basic Z2hwX0FBQUFB' fetch"),
    ('C1 an unquoted CR in the url section', 'git -c http.https://github.com/\r.extraheader="$HDR" fetch'),
    ('C2 an escaped CR in the url section', 'git -c http.https://github.com/\\\r.extraheader="$HDR" fetch'),
    ('Q1 a backslash before a closing single quote, a quoted space in the url',
     "echo 'C:\\' ; git -c 'http.https://github.com/a b/.extraheader=Authorization: basic '\"$H\" fetch"),
    ('F1 python, the header from the env',
     "python3 -c 'import os,subprocess;subprocess.run([\"git\",\"-c\",\"http.extraheader=\"+os.environ[\"HDR\"],\"fetch\"])'"),
    ('F2 python, the header from a file',
     "python3 -c 'import subprocess;subprocess.run([\"git\",\"-c\",\"http.extraheader=\"+open(\"h\").read(),\"fetch\"])'"),
    ('F3 awk getline', "awk 'BEGIN{getline l < \"h\"; system(\"git -c http.extraheader=\\047\" l \"\\047 fetch\")}'"),
    ('F4 sed into sh', "sed 's/^/git -c http.extraheader=/' h.txt | sh"),
    ('F5 parallel from a file', 'parallel -a h.txt git -c http.extraheader={} fetch'),
    ('F6 node, the header from the env',
     "node -e 'require(\"child_process\").execFileSync(\"git\",[\"-c\",\"http.extraheader=\"+process.env.HDR,\"fetch\"])'"),
    # Viktor 68981 test request 2: reset negatives (the key word is enough, whatever follows)
    ('an empty key and a non-subcommand word next', 'git -c http.extraheader= notasubcommand fetch'),
    ('an empty key twice', 'git -c http.extraheader= -c http.extraheader= fetch'),
    ('a reset and another key', 'git -c http.extraheader= -c core.askpass=/bin/echo fetch'),
    # the (A) rule's own edges: brace forms on both words, ANSI-C quotes, distance, case
    ('a brace sequence with other ends (no x in the text)', 'git -c http.e{w..y}traheader=v fetch'),
    ('an upper-case brace sequence', 'git -c HTTP.E{X..X}TRAHEADER=v fetch'),
    ('a stepped brace sequence', 'git -c http.e{x..z..3}traheader=v fetch'),
    ('a padded comma alternative', 'git -c http.e{x,' + 'A' * 300 + '}traheader=v fetch'),
    ('a brace sequence in http', 'git -c h{t..t}tp.extraheader=v fetch'),
    ('a comma brace in http', 'git -c ht{t,}p.extraheader=v fetch'),
    ("an empty ANSI-C quote in the key", "git -c http.ext$''raheader=v fetch"),
    ('an empty locale quote in the key', 'git -c http.ext$""raheader=v fetch'),
    ('a backslash-newline inside http', 'git -c ht\\\ntp.extraheader=v fetch'),
    ('a 5000-char url section with a CR and a quoted space',
     'git -c "http.https://h/' + 'a' * 5000 + ' b/\r.extraheader=v" fetch'),
    ('the key in a json body after the url (plain reading)', "curl http://x -d '{\"a\":\"http\",\"b\":\"extraheader\"}'"),
    ('a nest past the cap with the key letters', '{' * 300 + 'http.extraheader' + '}' * 300),
    ('a nest past the cap, a sequence for x', '{' * 300 + 'http.e{w..y}traheader' + '}' * 300),
    ('a nest past the cap, every key letter its own alternative (the letters in order decide)',
     '{' * 300 + ','.join('httpextraheader') + '}' * 300),
    ('a CR inside the key letters', 'git -c http.extra\rheader=v fetch'),
    # the docstring-only conformance probe's ambiguity rows (12-17 21:5x): a literal http inside $(...), a mixed-case
    # sequence (lower-cased first), an escaped brace (the backslash goes first)
    ('a literal http inside a command substitution', 'git -c "$(echo http).extraheader=x" fetch'),
    ('a mixed-case brace sequence', 'git -c http.e{a..Z}traheader=v fetch'),
    ('an escaped comma brace', 'git -c http.extra\\{header,\\}=v fetch'),
    # Viktor 68990 (4th round): a quoted or escaped comma inside a brace group is no separator to the shell, so an
    # `http` seen before it must hold across it; P16: the last alternative carries the key
    ('B1 a quoted comma in a brace group, a sequence in the key',
     'git -c {"http.https://x/a,b/.e"{x..x}"traheader=V",q} fetch'),
    ('B2 an escaped comma in a brace group, a sequence in the key',
     'git -c {http.https://x/a\\,b/.e{x..x}traheader=V,q} fetch'),
    ('B3 a single-quoted comma, a {t,} group in the key', "git -c {'http.https://x/a,b/.ex'{t,}'raheader=V',q} fetch"),
    ('P16 the last alternative carries the key', 'git -c http.ex{q,tra}header=V fetch'),
    # Viktor 68993 (5th round): an alternative right after the comma that starts with the `e` of extraheader
    ('C5a http, then a comma, then a sequence key', 'echo {http,e{x..x}traheader}'),
    ('C5b http, then a comma, then a {t,} key', 'echo {http,ex{t,}raheader}'),
    ('C5c http, two commas, then a sequence key', 'echo {http,q,e{x..x}traheader}'),
    ('the plain reading: braces removed, the key letters meet across two groups', 'echo {http,ex}tra{header}'),
]

# The value does not matter any more (Klodel 68984): rows with no $ and none of the old credential marks block too.
VALUE_FREE = [
    ('`', 'git -c http.extraheader="X-Hdr: v `cat f`" fetch'),
    ('xargs', 'xargs -a /tmp/h -I{} git -c http.extraheader=X-{} fetch'),
    ('plain text', 'git -c http.extraheader="X-Hdr: v" fetch'),
    ('a literal token', 'git -c http.extraheader="X-Hdr: ghp_' + 'A' * 36 + '" fetch'),
]

# Accepted overblock (Klodel 68984): these block, documented in the module doc; an exception only on a measured need.
OVERBLOCK = [
    ('a bare reset', 'git -c http.extraheader= fetch origin'),
    ('a grep for the key', 'grep -n "http.extraheader" a.py b.py'),
    ('--config-env naming an env var set elsewhere', 'git --config-env=http.extraheader=GH_HDR fetch'),
    ('an echo that describes the key', 'echo "never put http.extraheader in argv"'),
    ('a url, then a grep for the word', 'curl -s http://localhost:3420/api/kanban; grep -rn extraheader scripts/'),
]

PASS = [
    ('fetch_main_owner.py through the vault wrapper',
     'cd /Users/klodel/marveen && OWNER=bubekai REPO=bubek REPO_DIR=/Users/klodel/bubekai-poc/repo '
     'GH=vault:github-github_personal_access_token ./scripts/vault-env-wrapper.sh '
     'python3 -I .claude/skills/agens-ag-push-pr/scripts/fetch_main_owner.py main'),
    ('push_pr_owner.py', 'python3 -I .claude/skills/agens-ag-push-pr/scripts/push_pr_owner.py /r /pr.md'),
    ('plain fetch', 'git -C /r -c core.fsmonitor=false fetch -q origin'),
    ('grep for the word', 'grep -rn "extraheader" .claude/skills/agens-ag-push-pr/scripts | head'),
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
    # Viktor 68974 surviving mutants N10 and N14 (the blocking side must not reach past its rule)
    ('N10 extraheader at the very start of the text, a mark elsewhere', 'extraheader x; X=$(date)'),
    ('N14 a long non-http word under the look-back, a mark elsewhere', 'a' * 3000 + '.extraheader; X=$(date)'),
    ('a brace word without extraheader, a $ in the text', 'cp a.{txt,bak} $D'),
    ('many irrelevant brace words and a $', 'echo ' + '{a,b}' * 20 + ' x; X=$D'),
    ('the key letters in braces, no http (was a BLOCK row of the 3rd draft)',
     'echo e{a,b}x{a,b}t{a,b}r{a,b}a{a,b}h{a,b}e{a,b}a{a,b}d{a,b}e{a,b}r{a,b}; X=$D'),
    ('A2 a grep for the bare word (Viktor 68981)', 'grep -rn extraheader scripts/'),
    ('two alternatives of one group do not chain (ext / exr, neither is the key)', 'echo http.ex{t,r}aheader'),
    ('a number brace sequence gives digits, not a letter', 'echo http.e{1..3}xtraheader'),
    ('P14 (Viktor 68990) a nest under the cap, the key letters spread over a url',
     'ls {a,{b,{c,d}}} && curl http://x.test/ex/tra/header'),
    ('extraheader BEFORE http (order counts; a key assembled at run time is not modelled)',
     'echo extraheader; curl -s http://localhost:3420/api/kanban'),
    ('the dashboard message recipe with a json body',
     'curl -s -X POST http://localhost:3420/api/messages -H "Content-Type: application/json" --data-binary @- <<\'JSON\'\n'
     '{"from":"kernel","to":"klodel","content":"[x] next header, extra context: the fix is in."}\nJSON'),
    ('a deep comma-less brace nest, then a comma, and a $', '{' * 4000 + '}' * 4000 + ',{a,b} $D'),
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

    for group, rows in (('BLOCK ', BLOCK), ('VALUE ', VALUE_FREE), ('OVERBLOCK (accepted) ', OVERBLOCK)):
        for name, cmd in rows:
            rc, err = run(bash(cmd))
            check(group + name, rc == 2 and 'GIT-TOKEN-ARGV-KAPU' in err, 'rc %d' % rc)
    for name, cmd in PASS:
        rc, err = run(bash(cmd))
        check('PASS  ' + name, rc == 0 and not err, 'rc %d %r' % (rc, err[:120]))
    for name, cmd in VALUE_FREE:
        check('no $ in the VALUE row %r' % name, '$' not in cmd)

    rc, err = run(bash('git -c http.extraheader="Authorization: token ' + FAKE + '" fetch'))
    check('the message never repeats the command (no token in stderr)', rc == 2 and FAKE not in err and 'Authorization: token' not in err)
    rc, _ = run(json.dumps({'tool_name': 'Read', 'tool_input': {'command': BLOCK[0][1]}}))
    check('another tool passes', rc == 0)
    rc, _ = run(json.dumps({'tool_name': 'Bash', 'tool_input': {}}))
    check('no command passes', rc == 0)
    rc, _ = run(json.dumps({'tool_name': 'Bash', 'tool_input': {'command': ['http.extraheader']}}))
    check('a non-string command passes', rc == 0)
    rc, err = run('{not json, extraheader=Authorization')
    check('broken input with extraheader -> blocked (fail-closed)', rc == 2 and 'fail-closed' in err)
    rc, _ = run('{not json')
    check('broken input without extraheader -> passes', rc == 0)

    # time: every reading is one linear pass; 1 MB inputs that walk the whole text (no early hit) and some that hit
    for label, big, want in (
        ('1 MB of http, no extraheader', 'http ' * 200000, 0),
        ('1 MB of extraheader words, no http', ' a.extraheader=x' * 65000, 0),
        ('1 MB of extraheader words, http at the very end', ' a.extraheader=x' * 65000 + ' http', 0),
        ('1 MB: http first, the key at the very end', 'http ' + 'x' * 1000000 + ' extraheader', 2),
        ('1 MB of small brace words with http, no key', 'http x.{a,b} ' * 75000, 0),
        ('1 MB of near-miss brace words with http', 'http.extra{heade,x} ' * 50000, 0),
        ('1 MB of brace sequences with http, no key', 'http.e{w..y}tr ' * 65000, 0),
        ('1 MB of open braces, no h', '{' * 1000000, 0),
        ('1 MB of open braces with the key letters spread', '{' * 1000000 + 'h.t.t.p.e.x.t.r.a.h.e.a.d.e.r', 2),
        ('a deep comma-less nest, then a comma, and a $', '{' * 4000 + '}' * 4000 + ',{a,b} $D', 0),
        ('1 MB of relevant brace words', 'http.extra{header,x} ' * 50000, 2),
    ):
        t0 = time.time()
        rc, _ = run(bash(big))
        dt = time.time() - t0
        check('linear: %s (%.2f s, rc %d)' % (label, dt, rc), rc == want and dt < 3.0)

    print('%d FAIL' % fails)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
