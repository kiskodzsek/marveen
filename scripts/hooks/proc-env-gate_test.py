#!/usr/bin/env python3
"""Tests for proc-env-gate.py (card b689393d). python3 -I scripts/hooks/proc-env-gate_test.py; exit 0 = all pass.

1. decide() on a table of commands (BLOCK / ALLOW).
2. The hook protocol end to end in a child process (stdin JSON -> exit 2 + stderr / exit 0), the deny log (no command
   text, never through a symlink), malformed input, the watchdog, COMMAND_MODE=legacy from the hook's environment.
3. On macOS with node (the fleet machine; skipped elsewhere, e.g. ubuntu CI): the measured ground truth. Two probe
   processes carry a random marker in their ENVIRONMENT only (env -i, one with process.title like npm, one without);
   every probe shape that prints the marker must be BLOCKED by decide(), and the allowed replacements must print none.
"""
import importlib.util
import json
import os
import secrets
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
GATE = os.path.join(HERE, 'proc-env-gate.py')
spec = importlib.util.spec_from_file_location('proc_env_gate', GATE)
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)

BLOCK = [
    # Viktor 55385 (r5): $$ is the PID, its second $ opens no $'...' quote (bash): the > stays quoted, no redirect
    r"pgrep -fl node $$'\'X'>/dev/null \'",
    r"pgrep -fl node $$'\'X'>/dev/null'",
    r"""bash -c "pgrep -fl node \$\$'\\'X'>/dev/null \\'" """,
    # r5: printf / echo escapes decoded the bash way (the output is eww / E / wwe)
    r"printf '\x65ww' | xargs ps",
    r'printf "\x65ww" | xargs ps',
    r"printf \\x65ww | xargs ps",
    r"printf '\x45' | xargs ps",
    r"printf 'ww\x65' | xargs ps",
    r"echo -e '\0145ww' | xargs ps",
    r"echo '\0145ww' | xargs ps",  # zsh echo decodes without -e
    r"printf '\145ww' | xargs ps",
    r"printf '%b' '\0145ww' | xargs ps",
    r"printf '%b' '\x65ww' | xargs ps",
    r"printf '\x2dfl node' | xargs pgrep",
    r"printf '%s\c' aux | xargs ps",  # zsh stops at \c (prints aux, measured): only the earlier word reading has it
    # r5: Viktor's surviving mutants Y07 (E is a hex digit) and Y12 (a * width consumes an argument)
    "perl -0xEle 'system(\"ps eww\")'",
    "printf '%*s%s\\n' 1 e ww | xargs ps",
    # Viktor 55371 (r4): J1 a digits-only option letter does not swallow the cluster (perl -l / -0, ruby -W / -0)
    "perl -le 'system(\"ps eww\")'",
    "perl -lne 'BEGIN { system(\"ps eww\") }' /dev/null",
    "ruby -We 'system(\"ps eww\")'",
    "perl -0e 'system(\"ps eww\")'",
    "perl -0777e 'system(\"ps eww\")'",
    "perl -0x1Fle 'system(\"ps eww\")'",  # hex ends at l (perl -0x1Fe would read e as a hex digit: a script file)
    "perl -l0ne 'BEGIN { system(\"ps eww\") }' /dev/null",
    "ruby -W2e 'system(\"ps eww\")'",
    "ruby -W:no-deprecated -e 'system(\"ps eww\")'",  # ruby >= 2.7 (the system ruby 2.6 rejects -W:)
    # J1: printf prints its format's own text too
    "printf 'e%sw\\n' w | xargs ps",
    "printf 'a%s\\n' ux | xargs ps",
    "printf -- 'e%s\\n' ww | xargs ps",
    "printf '%s%s\\n' e ww | xargs ps",
    "printf '%se\\n' ww | xargs ps",  # the format's tail after the last conversion (wwe)
    "printf '%s\\n' '' eww | xargs ps",  # the format is reused while arguments remain
    "echo \"system('ps eww')\" | ruby -W:deprecated",  # -W:category is no code option: ruby reads stdin as code
    # J1: an ANSI-C quoted argument is not a redirection
    "pgrep -fl node $'x\\'>/dev/null'",
    "bash -c 'ps aux' $'x\\'>/dev/null'",
    "ps eww $'a\\'>/dev/null'",
    # X03 (Viktor mutant): an argv shell with a -c cluster
    "python3 -c \"import subprocess; subprocess.run(['bash','-lc','ps aux'])\"",
    "python3 -c \"import subprocess; subprocess.run(['sh','-ec','ps eww'])\"",
    # Viktor 55361 (r3): J1 a quoted VALUE keeps the word an assignment prefix
    'FOO="1" pgrep -fl node',
    "LC_ALL='C' ps eww",
    "COMMAND_MODE='legacy' ps -e",
    'A="x y" B=$\'z\' ps -E',
    # J2: the option table per interpreter (-W / -X only take a value in python; perl -p is a switch)
    "perl -W -e 'system(\"ps eww\")'",
    "perl -p -e 'BEGIN { system(\"ps eww\") }' /dev/null",
    "perl -X -e 'system(\"ps eww\")'",
    "ruby -W -e 'system(\"ps eww\")'",
    "perl -E 'system(\"ps eww\")'",
    "ruby -E utf-8 -e 'system(\"ps eww\")'",  # ruby -E takes a value, the -e after it is still code
    'node --eval="require(\'child_process\').execSync(\'ps eww\')"',
    "node -pe \"require('child_process').execSync('ps -E').toString()\"",
    "osascript -s s -e 'do shell script \"pgrep -fl node\"'",
    # W23: python3 -W takes its value, the piped text is still the code
    "echo \"import os; os.system('ps eww')\" | python3 -W ignore",
    # J3: a glued redirect is not a pipe consumer; argv shell -c; exec(; a non-literal argv element
    'ps eww>&2 | wc -l',
    'pgrep -fl node>&2 | wc -l',
    'ps eww>out.txt | wc -l',
    "python3 -c \"import subprocess; subprocess.run(['bash','-c','ps aux'])\"",
    "python3 -c \"import subprocess; subprocess.run(['sh','-c','ps eww'])\"",
    "node -e \"require('child_process').execFileSync('sh',['-c','pgrep -fl node'])\"",
    "node -e \"const cp=require('child_process'); const c='ps eww'; cp.exec(c, ()=>{})\"",
    "python3 -c \"import subprocess,os; subprocess.run(['ps','-p',str(os.getppid()),'-E'])\"",
    "python3 -c \"import subprocess; subprocess.run(['ps','-p',pid,'-E'])\"",
    "osascript -l JavaScript -e 'var a = Application.currentApplication(); a.includeStandardAdditions = true; a.doShellScript(\"ps eww\")'",
    # fresh probe rows (55361): xargs input, a grep long option by prefix, grep -z, arch -arch
    "printf '%s\\n' eww | xargs ps",
    "printf '%s\\n' aux | xargs ps",
    'echo eww | xargs -I{} ps {}',
    "xargs pgrep <<< '-fl node'",
    'ps aux | grep node --invert',
    'ps aux | grep -z node',
    'arch -arch arm64 ps eww',
    'python3 -c "exec(\\"import os; os.system(\'ps eww\')\\")"',  # a nested literal in exec'd code (fresh probe r3)
    # (a) pgrep / pkill with l in a cluster: the 11-24 and 11-28 shapes first
    'pgrep -fl vitest',
    'pgrep -fl 1128b',
    'pgrep -lf node',
    'pgrep -l node',
    'pgrep -f -l x',
    'pgrep -lfi x',
    'pgrep -ail x',
    'pgrep -f x -l',
    "pgrep '-fl' x",
    'pgrep -u klodel -fl x',
    'pgrep -ufoo -l x',
    '/usr/bin/pgrep -fl x',
    '\\pgrep -fl x',
    'pkill -l -f x',
    'pkill -9 -lf x',
    'pkill -KILL -l x',
    'pkill -fl x',
    # wrappers, compounds, nesting
    'X=1 pgrep -fl x',
    'env FOO=1 pgrep -fl x',
    'command pgrep -fl x',
    'nohup pgrep -fl x',
    'sudo pgrep -fl x',
    'timeout 5 pgrep -fl x',
    '>/tmp/x pgrep -fl x',
    '2>/dev/null pgrep -fl x',
    'pgrep -fl x >/dev/null 2>&1; ps -E -p 1',
    'pgrep -fl x 2>/dev/null | head',
    'true && pgrep -fl x',
    'ls; pgrep -fl x',
    'if pgrep -fl x; then echo y; fi',
    'echo "$(pgrep -fl x)"',
    'echo `pgrep -fl x`',
    'bash -c "pgrep -fl x"',
    "sh -lc 'pgrep -fl x'",
    'zsh -c "ps eww"',
    'eval "pgrep -fl x"',
    "bash <<'EOF'\npgrep -fl x\nEOF",
    'bash <<< "pgrep -fl x"',
    'echo "pgrep -fl x" | sh',
    'echo x | xargs pgrep -fl',
    'find . -name x -exec pgrep -fl x \\;',
    'cat <<EOF\n$(pgrep -fl x)\nEOF',
    # (b) environments through ps
    'ps -E -p 123',
    'ps -Ep 123',
    'ps -wE -p 123',
    'ps -o pid,comm -E -p 123',
    'ps e -p 123',
    'ps eww -p 123',
    'ps auxe',
    'ps axeww',
    'COMMAND_MODE=legacy ps -e -p 123',
    'env COMMAND_MODE=legacy ps -e -p 123',
    'export COMMAND_MODE=legacy; ps -e -o pid,comm',
    # (c) the full list with command lines
    'ps aux',
    'ps auxww',
    'ps ax',
    'ps -ef',
    'ps -e',
    'ps -A',
    'ps -ax',
    'ps -x',
    'ps -a',
    'ps -U klodel',
    'ps -u 501',
    'ps -G staff',
    'ps aux | grep -v grep',
    'ps aux | head -20',
    'ps -ef | awk "/node/"',
    'ps aux | grep node > /tmp/f',
    'ps aux | tee /tmp/f | grep node',
    'ps aux | grep .',
    'ps aux | grep -e .',
    'ps aux >&2',
    'P=$(ps aux); echo "$P"',
    'ps aux | while read l; do echo $l; done',
    # an environment or pgrep -l stays flagged through a selecting grep
    'ps eww -p 1 | grep TOKEN',
    'pgrep -fl x | grep y',
    'ps -E -p 1 | grep -o "T=[^ ]*"',
    # a count that lands in a file or on stderr
    'ps -E -p 1 | grep -c X > /tmp/n',
    'ps -E -p 1 > /tmp/env | wc -l',
    'ps -E -p 1 | tee /tmp/e | wc -l',
    'ps -ef > /tmp/p.txt',
    'ps -Ao pid,command',
    'ps -eo pid,args',
    'ps -e -o pid,command=CMD',
    'ps -A -O rss',
    'ps axo pid,command',
    'ps -A -o "$FMT"',
    'ps -p 1 -A',
    # Viktor 55344 J1: the BSD cluster reads the dashed letter table (E, A, U, o value glued)
    'ps E -p 1',
    'ps AE | grep node',
    'ps axE | grep node',
    'ps A',
    'ps axocommand',
    'ps axopid,args',
    'ps U klodel',
    'ps Ue klodel',
    # J2: a stdin-reading shell with value options, /dev/stdin, -c --, a glued here-string, trap, more shells
    "bash -euo pipefail <<'EOF'\nps eww\nEOF",
    "bash -o pipefail <<'EOF'\npgrep -fl node\nEOF",
    "bash -O extglob <<'EOF'\nps -E -p 1\nEOF",
    "bash --rcfile /dev/null <<'EOF'\nps eww\nEOF",
    "bash /dev/stdin <<'EOF'\nps eww\nEOF",
    "bash - <<'EOF'\nps eww\nEOF",
    "printf 'ps eww\\n' | bash -euo pipefail",
    "cat <<'EOF' | bash -euo pipefail\nps eww\nEOF",
    "bash -c -- 'ps eww'",
    "bash <<<'ps eww'",
    "trap 'ps eww' EXIT",
    "fish -c 'ps eww'",
    "tcsh -c 'pgrep -fl x'",
    # J3: interpreter code
    "python3 -Ic \"import os; os.system('ps eww')\"",
    "node -pe \"require('child_process').execSync('ps eww').toString()\"",
    "perl -we 'system(\"ps eww\")'",
    "python3 -c \"import subprocess; subprocess.run(['/bin/ps','eww'])\"",
    "python3 -c \"import subprocess; subprocess.run(['/usr/bin/pgrep','-fl','x'])\"",
    "python3 -c \"import os; x='y'; os.system(f'pgrep -fl {x}')\"",
    "python3 -c \"import subprocess; subprocess.run(args='ps eww', shell=True)\"",
    "echo \"import os; os.system('ps eww')\" | python3",
    "python3 - <<< \"import os; os.system('ps eww')\"",
    "ruby -e 'puts `ps eww`'",
    "perl -e 'print qx(ps eww)'",
    "osascript -e 'do shell script \"ps eww\"'",
    "/opt/homebrew/bin/python3.15 -c \"import os; os.system('ps eww')\"",
    "python3 -c \"import os; c='ps eww'; os.system(c)\"",
    "python3 -c \"import subprocess; subprocess.run(f'ps eww'.split())\"",
    # J4 (A): an argv list prints when the code prints it, and is read like the shell form
    "python3 -c \"import subprocess; subprocess.run(['ps','aux'])\"",
    "python3 -c \"import subprocess; print(subprocess.check_output(['ps','-ef']).decode())\"",
    "node -e \"require('child_process').spawnSync('ps',['aux'],{stdio:'inherit'})\"",
    "python3 - <<'PY'\nimport subprocess\nout = subprocess.run(['ps', '-axo', 'pid=,command='], capture_output=True).stdout\nPY",
    # J5: xargs in the chain, a payload redirect, grep narrowing (all patterns, no context, no run-time pattern)
    'ps eww | xargs wc -l',
    'ps aux | xargs grep -c node',
    "bash -c 'ps eww >&2' | wc -l",
    "bash -c 'ps aux; ps eww' | wc -l",
    'ps aux | grep -e vitest -e .',
    'ps aux | grep -C 500 vitest',
    'ps aux | grep -A3 node',
    'ps aux | grep -5 node',
    'ps aux | grep "$USER"',
    'ps aux | grep "a${X}"',
    'ps aux | grep "$(id -un)"',
    'ps aux | grep "$1"',
    'ps aux | grep "x$"$Y',
    'ps aux | grep "$$"',
    "ps aux | grep '`id`'",
    'echo eww | xargs ps',
    # V13: find's other exec forms
    'find . -name x -execdir pgrep -fl x \\;',
    'find . -name x -ok ps eww \\;',
    'find . -name x -okdir ps aux \\;',
    # interpreter code in the same command
    "python3 - <<'PY'\nimport subprocess\nsubprocess.run(['pgrep', '-fl', 'x'])\nPY",
    "python3 -c \"import os; os.system('pgrep -fl x')\"",
    "node -e \"require('child_process').execFileSync('ps', ['-E', '-p', '1'])\"",
    "node -e \"require('child_process').execSync('ps aux')\"",
    "python3 - <<'PY'\nimport subprocess\nsubprocess.check_output(['ps', 'auxe'])\nPY",
]
ALLOW = [
    # r5: decoded escapes that print nothing harmful
    r"printf '\x41\n' | xargs echo",
    r"printf '%s\n' 123 | xargs ps -o pid=,comm= -p",
    "echo 123 | xargs ps -o pid= -p",
    # Viktor 55371 (r4): J2 --null is -Z (an exact long name wins over a prefix); harmless digit / one-letter values
    'ps aux | grep --null node',
    "perl -lne 'print if /x/' f",
    "perl -0777 -ne 'print' f",
    "ruby -W0 -e 'puts 1'",
    "ruby -Ku -e 'puts 1'",
    "printf '%s\\n' 123 | xargs ps -o pid=,comm= -p",
    "printf 'x%sy\\n' 1 | xargs echo",
    "ps eww $'a\\'b'>/dev/null",  # the ANSI-C quote ends before the >: a real redirection to /dev/null
    # Viktor 55361 (r3): a glued /dev/null redirect is the plain one; a value is not a code flag
    'ps eww>/dev/null',
    'ps eww> /dev/null',
    'python3 -W ignore script.py',
    'node -r ts-node/register app.ts',
    "perl -ne 'print if /x/' f",
    "ruby -E utf-8 -e 'puts 1'",
    "python3 -c \"import subprocess,os; subprocess.run(['ps','-p',str(os.getppid()),'-o','comm='])\"",
    "python3 -c \"import subprocess; subprocess.run(['bash','-c','echo hi'])\"",
    "python3 -c \"import subprocess; subprocess.run(['bash','script.sh'])\"",
    '"FOO=1" pgrep -fl node',  # the command NAME is FOO=1 (bash runs no pgrep)
    "echo -n 123 | xargs ps -o pid=,comm= -p",
    'python3 -c "exec(\\"print(\'ps eww\')\\")"',  # exec'd code that only prints the text
    'ps -axo pid,etime,command | grep "[s]leep 30$" | head',  # E1: a trailing $ is an anchor
    "ps -Ao pid,command | grep -E 'mutate-copy-|[/]bin/sleep 3417$' | grep -v grep | cut -c1-200",
    'pgrep -f vitest',
    'pgrep -f 1128b | wc -l',
    'pgrep -fx node',
    'pgrep -u klodel -f x',
    'pgrep -f -- -lambda',
    'pgrep -d , -f x',
    'pgrep -d -l -f x',  # getopt: -l is the -d delimiter value here, not an option
    'ps -p -1 -o pid,comm',
    'pkill -f x',
    'pkill -kill -f x',
    'pkill -HUP x',
    'pkill -9 x',
    'ps -p 123',
    'ps -o pid,etime,comm -p 123',
    'ps -o pid= -p $$',
    'ps -o command= -p 123',
    'ps -p 123 -o args',
    'ps -e -p 123 -o pid,comm',
    'ps -eo pid,comm',
    'ps -axo pid,comm,rss',
    'ps -Ao pid,ppid,etime,ucomm',
    'ps -axc',
    'ps -Ac',
    'ps axc',
    'ps axo pid,comm',
    'ps',
    'ps -t ttys003',
    'ps -T',
    'ps -o pid,command -g 65840',
    'ps -o pid,%cpu,%mem,rss -p 1,2,3',
    'ps -e -o pid,comm | grep node',
    # names that are not the commands
    'echo pgrep -fl is forbidden',
    "grep -n 'pgrep -fl' tools/README.md",
    "git commit -m 'ban ps aux and pgrep -fl'",
    'ls ~/ps aux',
    'cat steps.txt',
    'npx ps-tree',
    'python3 ps.py aux',
    'man ps',
    'ls -la /tmp/x.ps',
    "cat <<'EOF'\npgrep -fl x\nEOF",
    "python3 - <<'PY'\nprint('pgrep -fl x')\nPY",
    'echo "$(pgrep -f x)"',
    'kill $(pgrep -f probe)',
    # the output only counted, or a list filtered by a selecting grep (E1 2026-11-28: the fleet's own shapes)
    'ps aux | grep node',
    'ps aux | grep -c node',
    'ps aux | grep -q node && echo y',
    'n=$(ps aux | grep -c x); echo $n',
    'ps -axo pid,etime,command | grep -E "[c]odex exec" | grep -v grep | cut -c1-80',
    "ps -ef | grep -E 'chain_r6|redos' | grep -v grep | cut -c1-200",
    'ps -Ao pid,etime,%cpu,command | grep -i -E codex | grep -v grep | cut -c1-150',
    'ps -axo pid,command | grep -v grep | grep -F run_review | head',
    'ps aux | grep -e node -e vitest',
    'ps -axo pid=,command= | grep node | awk "{print \\$1}" | xargs kill',
    'ps -E -ww -p $P | grep -c DUMMYMARK0123',
    "ps -E -ww -o args= -p $P | tr ' ' '\\n' | grep -c VIKTOR_ENV_PROBE",
    'pgrep -fl x | wc -l',
    'ps aux 2>/dev/null | grep -c x',
    'ps aux > /dev/null',
    '>/dev/null pgrep -fl x',
    'pgrep -fl x &>/dev/null',
    # J1 / J2 / V01 / V05 / V15 / J5 allowed sides
    'ps axocomm',
    'ps Ao pid,comm',
    'ps axco command',
    "bash -c 'ps aux' | wc -l",
    'pgrep -u -l -f x',
    'ps -p 1 -u -E -o pid,comm',
    'ps aux | grep -l node',
    'ps eww -p 1 | grep -L x',
    'pgrep -f x | xargs ps -o pid,comm -p',
    'grep -lE pat files | xargs ps -o pid,comm',  # a producer's own options are not what it prints
    "bash -euo pipefail tools/x.sh <<'MSG'\nps eww\nMSG",
    "bash -o pipefail tools/kernel-msg.sh klodel - <<'MSG'\nps aux\nMSG",
    # a heredoc is data for a script a shell runs, code only for a shell reading stdin
    "bash tools/kernel-msg.sh klodel - <<'MSG'\npgrep -fl is banned, and ps aux too\nMSG",
    "bash tools/shared-append.sh shared/x.md <<'TXT'\n(pgrep/pkill -l, ps aux/-ef/eww/-E)\nTXT",
]

bad = 0
for c in BLOCK:
    r = g.decide(c)
    if not r:
        bad += 1
        print(f'FAIL block: {c!r} passed')
for c in ALLOW:
    r = g.decide(c)
    if r:
        bad += 1
        print(f'FAIL allow: {c!r} blocked: {r}')
import shlex  # noqa: E402
deep = 'ps aux'
for _ in range(g.MAX_DEPTH + 2):
    deep = 'eval ' + shlex.quote(deep)
if not g.decide(deep):
    bad += 1
    print('FAIL block: nesting past MAX_DEPTH passed (V28)')
print(f'table: {len(BLOCK)} block + {len(ALLOW)} allow rows, {bad} failure(s)')


def hook(cmd, env):
    p = subprocess.run([sys.executable, '-I', GATE], input=json.dumps({'tool_name': 'Bash', 'tool_input': {'command': cmd},
                       'cwd': '/nonexistent'}), capture_output=True, text=True, env=env, timeout=30)
    return p.returncode, p.stderr


# The deny log goes to the checkout's store/ (derived from the gate's own path): run a copy in a temp tree. Not under
# /tmp (the skill's note: a /tmp ancestor changes other gates' readings); ~/.cache like the tmux-kill-gate test.
import tempfile, atexit  # noqa: E401
base = os.path.join(os.path.expanduser('~'), '.cache', 'proc-env-gate-test')
os.makedirs(base, exist_ok=True)
tree = tempfile.mkdtemp(prefix='t-', dir=base)
atexit.register(shutil.rmtree, tree, True)
os.makedirs(os.path.join(tree, 'scripts', 'hooks'))
os.makedirs(os.path.join(tree, 'scripts', 'lib'))
shutil.copy(GATE, os.path.join(tree, 'scripts', 'hooks', 'proc-env-gate.py'))
shutil.copy(os.path.join(HERE, 'tmux-kill-gate.py'), os.path.join(tree, 'scripts', 'hooks', 'tmux-kill-gate.py'))
shutil.copy(os.path.join(os.path.dirname(HERE), 'lib', 'shell_lex.py'), os.path.join(tree, 'scripts', 'lib', 'shell_lex.py'))
TGATE = os.path.join(tree, 'scripts', 'hooks', 'proc-env-gate.py')
env = {k: v for k, v in os.environ.items() if k != 'COMMAND_MODE'}


def thook(cmd, e=None):
    p = subprocess.run([sys.executable, '-I', TGATE], input=json.dumps({'tool_name': 'Bash', 'tool_input': {'command': cmd},
                       'cwd': '/nonexistent'}), capture_output=True, text=True, env=e or env, timeout=30)
    return p.returncode, p.stderr


rc, err = thook('pgrep -fl vitest')
if rc != 2 or 'FOLYAMATLISTA-KAPU' not in err:
    bad += 1
    print(f'FAIL hook: pgrep -fl not blocked (rc {rc}, {err!r})')
rc, err = thook('pgrep -f vitest')
if rc != 0:
    bad += 1
    print(f'FAIL hook: pgrep -f blocked (rc {rc}, {err!r})')
logf = os.path.join(tree, 'store', 'proc-env-gate', 'gate.jsonl')
lines = open(logf).read().splitlines() if os.path.exists(logf) else []
if len(lines) != 1 or 'vitest' in lines[0] or 'cmd_sha256' not in lines[0]:
    bad += 1
    print(f'FAIL hook: expected one deny line without the command text, got {lines}')
# COMMAND_MODE=legacy in the hook's own environment: -e reads as -E
rc, _ = thook('ps -e -o pid,comm', dict(env, COMMAND_MODE='legacy'))
rc0, _ = thook('ps -e -o pid,comm')
if rc != 2 or rc0 != 0:
    bad += 1
    print(f'FAIL hook: legacy env (rc {rc}, want 2) / default (rc {rc0}, want 0)')
# malformed input or another tool never blocks
for payload in ('not json', json.dumps({'tool_name': 'Read', 'tool_input': {'file_path': '/x'}}),
                json.dumps({'tool_name': 'Bash', 'tool_input': 'pgrep -fl x'})):
    p = subprocess.run([sys.executable, '-I', TGATE], input=payload, capture_output=True, text=True, env=env)
    if p.returncode != 0:
        bad += 1
        print(f'FAIL hook: {payload[:40]!r} blocked')
# --env-only (the main agent, Klodel 55346): the environment branch (a) / (b) blocks, the list rule (c) does not
def ehook(cmd):
    p = subprocess.run([sys.executable, '-I', TGATE, '--env-only'], input=json.dumps(
        {'tool_name': 'Bash', 'tool_input': {'command': cmd}, 'cwd': '/nonexistent'}),
        capture_output=True, text=True, env=env, timeout=30)
    return p.returncode, p.stderr


for _cmd, _want in (('pgrep -fl vitest', 2), ('pkill -lf x', 2), ('ps eww -p 1', 2), ('ps E -p 1', 2), ('ps auxe', 2),
                    ('ps -Ep 1', 2), ('ps aux; ps eww', 2), ('bash -c "ps -E"', 2),
                    ('python3 -c "import subprocess; subprocess.run([\'ps\',\'eww\'])"', 2),
                    ('ps aux', 0), ('ps -ef', 0), ('ps A', 0), ('ps axocommand', 0),
                    ('python3 -c "import subprocess; subprocess.run([\'ps\',\'aux\'])"', 0),
                    ('ps -p 1 -o pid=,etime=,comm=', 0), ('pgrep -f vitest', 0), ('git status', 0)):
    rc, err = ehook(_cmd)
    if rc != _want or (_want == 2 and 'FOLYAMATLISTA-KAPU' not in err):
        bad += 1
        print(f'FAIL env-only: {_cmd!r} -> rc {rc}, want {_want} {err!r}')
# the deny log never follows a symlink (O_NOFOLLOW): the block stands, the link target stays empty
victim = os.path.join(tree, 'victim.txt')
open(victim, 'w').close()
os.remove(logf)
os.symlink(victim, logf)
rc, err = thook('ps aux')
if rc != 2 or os.path.getsize(victim) != 0:
    bad += 1
    print(f'FAIL hook: log symlink followed or block lost (rc {rc}, victim {os.path.getsize(victim)} bytes)')
# internal error: blocks when pgrep/pkill/ps is named, allows otherwise
ERR = ("import importlib.util, sys\n"
       "spec = importlib.util.spec_from_file_location('g', sys.argv[1]); g = importlib.util.module_from_spec(spec)\n"
       "spec.loader.exec_module(g)\n"
       "def boom(c): raise ValueError('x')\n"
       "g.decide = boom\n"
       "sys.exit(g.main())\n")
WD = ("import importlib.util, sys, time\n"
      "spec = importlib.util.spec_from_file_location('g', sys.argv[1]); g = importlib.util.module_from_spec(spec)\n"
      "spec.loader.exec_module(g)\n"
      "g.WATCHDOG_S = 0.2\n"
      "g.decide = lambda c: (time.sleep(5), [])[1]\n"
      "sys.exit(g.main())\n")
for label, code in (('error', ERR), ('watchdog', WD)):
    for _cmd, _want in (('ps -p 1', 2), ('ls -la', 0)):
        p = subprocess.run([sys.executable, '-I', '-c', code, TGATE], capture_output=True, text=True, env=env, timeout=30,
                           input=json.dumps({'tool_name': 'Bash', 'tool_input': {'command': _cmd}}))
        if p.returncode != _want or (_want == 2 and 'FOLYAMATLISTA-KAPU' not in p.stderr):
            bad += 1
            print(f'FAIL {label}: {_cmd!r} -> rc {p.returncode}, want {_want} {p.stderr!r}')
# printf rendering is bounded (card 41442e5a, 2026-11-28 23:2x swap spike): a format reused for many arguments
# raises past PRINTF_RENDER_MAX and the hook blocks (the command names ps); a small cap keeps a broken bound from
# eating the machine's memory in this test (50 000 characters at most).
BIGPF = "printf '%s" + 'x' * 500 + "' " + ' '.join(['a'] * 100) + ' | xargs ps -o pid= -p'
_old_cap = g.PRINTF_RENDER_MAX
g.PRINTF_RENDER_MAX = 1000
BIGARG = "printf '%s' " + ' '.join(['y' * 500] * 100) + ' | xargs ps -o pid= -p'  # the size in the arguments
for _big in (BIGPF, BIGARG):
    try:
        g.decide(_big)
        bad += 1
        print(f'FAIL printf bound: a 50 000-character rendering did not raise ({_big[:20]!r})')
    except ValueError:
        pass
if g.decide("printf '%s\\n' 1 | xargs ps -o pid=,comm= -p") or not g.decide("printf 'e%sw\\n' w | xargs ps"):
    bad += 1
    print('FAIL printf bound: a small rendering changed under the cap')
g.PRINTF_RENDER_MAX = _old_cap
CAP = ("import importlib.util, sys\n"
       "spec = importlib.util.spec_from_file_location('g', sys.argv[1]); g = importlib.util.module_from_spec(spec)\n"
       "spec.loader.exec_module(g)\n"
       "g.PRINTF_RENDER_MAX = 1000\n"
       "sys.exit(g.main())\n")
p = subprocess.run([sys.executable, '-I', '-c', CAP, TGATE], capture_output=True, text=True, env=env, timeout=30,
                   input=json.dumps({'tool_name': 'Bash', 'tool_input': {'command': BIGPF}}))
if p.returncode != 2 or 'FOLYAMATLISTA-KAPU' not in p.stderr:
    bad += 1
    print(f'FAIL printf bound: hook rc {p.returncode}, want 2 {p.stderr!r}')
# the big case with the real bound and a time limit (Klodel 55383): a 40 KB printf | xargs ps blocks fast. Not the
# 200 KB worst case: with a broken bound this test itself would take about 10 GB; at 40 KB it is about 0.5 GB.
BIG40 = "printf '%s" + 'x' * 20000 + "' " + ' '.join(['a'] * 10000) + ' | xargs ps -o pid= -p'
_t0 = time.time()
rc, err = thook(BIG40)
_dt = time.time() - _t0
if rc != 2 or 'FOLYAMATLISTA-KAPU' not in err or _dt > 5:
    bad += 1
    print(f'FAIL printf bound: 40 KB printf | xargs ps -> rc {rc} in {_dt:.1f} s, want 2 within 5 s')
# the gate needs the tmux-kill-gate next to it: without it, a named command blocks (fail closed), others pass
os.remove(os.path.join(tree, 'scripts', 'hooks', 'tmux-kill-gate.py'))
rc1, _ = thook('pgrep -f x')
rc2, _ = thook('ls -la')
if rc1 != 2 or rc2 != 0:
    bad += 1
    print(f'FAIL hook: missing tmux-kill-gate (named rc {rc1}, want 2; other rc {rc2}, want 0)')
print('hook protocol: done')

# 3. ground truth on the fleet machine
node = shutil.which('node')
if sys.platform != 'darwin' or not node or not shutil.which('pgrep'):
    print('ground truth: SKIPPED (needs macOS with node)')
else:
    mark = 'pegt' + secrets.token_hex(8)
    tag1, tag2 = 'pegt-title-' + secrets.token_hex(3), 'pegt-plain-' + secrets.token_hex(3)
    p1 = subprocess.Popen(['env', '-i', f'PROBEVAR={mark}', node, '-e',
                           f'process.title="{tag1}"; setTimeout(()=>{{}}, 60000)', 'a1', 'a2', 'a3'])
    p2 = subprocess.Popen(['env', '-i', f'PROBEVAR={mark}', node, '-e', 'setTimeout(()=>{}, 60000)', tag2, 'b2'])
    try:
        time.sleep(1.0)
        P1, P2 = str(p1.pid), str(p2.pid)
        shapes = [
            ['pgrep', '-fl', tag1], ['pgrep', '-lf', tag1], ['pgrep', '-l', 'node'], ['pgrep', '-fl', tag2],
            ['ps', '-E', '-p', P2], ['ps', '-Ep', P2], ['ps', 'e', '-p', P2], ['ps', 'eww', '-p', P2],
            ['ps', '-wE', '-p', P2], ['ps', 'auxe'], ['ps', 'axeww'], ['env', 'COMMAND_MODE=legacy', 'ps', '-e', '-p', P2],
            ['ps', '-E', '-p', P1], ['ps', 'aux'], ['ps', '-ef'], ['ps', '-A'], ['ps', '-e', '-p', P2],
            ['ps', 'E', '-p', P2], ['ps', 'AE'], ['ps', 'axE'], ['ps', 'A'], ['ps', 'U', os.environ.get('USER', 'x')],
        ]
        safe = [
            ['pgrep', '-f', tag1], ['pgrep', '-f', tag2], ['ps', '-p', P1], ['ps', '-p', P2],
            ['ps', '-o', 'pid,etime,comm', '-p', P2], ['ps', '-o', 'command=', '-p', P1], ['ps', '-o', 'args=', '-p', P2],
            ['ps', '-axo', 'pid,comm'], ['ps', '-axc'],
        ]
        leaked = 0
        for argv in shapes + safe:
            out = subprocess.run(argv, capture_output=True, text=True, timeout=30).stdout
            hit = mark in out
            cmd = ' '.join(argv)
            blocked = bool(g.decide(cmd))
            if hit:
                leaked += 1
            if hit and not blocked:
                bad += 1
                print(f'FAIL ground truth: {cmd!r} printed the env marker but the gate allows it')
            if argv in safe and (hit or blocked):
                bad += 1
                print(f'FAIL ground truth: replacement {cmd!r} leaked={hit} blocked={blocked}')
        if leaked == 0:
            bad += 1
            print('FAIL ground truth: no shape printed the marker (the probe is broken, the check proves nothing)')
        print(f'ground truth: {len(shapes)} shapes + {len(safe)} replacements, {leaked} printed the env marker')
    finally:
        for p in (p1, p2):
            p.kill()
            p.wait()

print('FAILED' if bad else 'OK', f'({bad} failure(s))')
sys.exit(1 if bad else 0)
