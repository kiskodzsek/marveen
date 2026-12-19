#!/usr/bin/env python3
"""Tests for clt-installer-gate.py (card efeedb88). Nothing here runs a shim or an installer: every case is a command
TEXT fed to the gate as a PreToolUse payload. Run: python3 -I scripts/hooks/clt-installer-gate_test.py"""
import importlib.util
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
GATE = os.path.join(HERE, 'clt-installer-gate.py')
spec = importlib.util.spec_from_file_location('clt_gate', GATE)
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

APP = 'Install Command Line Developer Tools'
# The table runs on every platform (CI is ubuntu: no shim there), so is_shim is a fixed stand-in for the table; the
# real one is checked on macOS below. Shims of the table: the 2026-12-18 names; true/crontab/sleep are not.
REAL_IS_SHIM = gate.is_shim
REAL_WHICH = gate.which
NOT_SHIMS = {'true', 'crontab', 'sleep', 'sh', 'ls', 'distnoted', 'lsd', 'PlistBuddy', 'env', 'bash'}


def fake_is_shim(p):
    # a name with a dot (a.txt, notes.txt, msg-close.sh) is a plain file: the round-6 rule asks whether a relative
    # word is a shim's NAME, and a stand-in that calls every name a shim would refuse every relative copy
    n = p.rstrip('/').rsplit('/', 1)[-1]
    return p.startswith(('/usr/bin/', '/usr/libexec/')) and n not in NOT_SHIMS and '.' not in n


gate.is_shim = fake_is_shim
gate.which = lambda name, path_var: '/usr/bin/' + name  # every bare name "found" in /usr/bin; NOT_SHIMS decides
# the table is judged against the process cwd: run it in an empty folder of its own, so a folder that happens to
# exist where the test is started ("f", Viktor 69978 INFO) cannot change a verdict
import tempfile as _tfc  # noqa: E402
_TEST_CWD = os.path.realpath(_tfc.mkdtemp(prefix='clt-gate-cwd-'))
os.chdir(_TEST_CWD)

# Round 11 (card 3634b8e6, Viktor 70615): the closed grammar refuses a text with the switch on before the reader looks
# at it. The older tables test the reader: J() judges each case with the grammar and without it (CLOSED_GRAMMAR off).
# Both refuse: the reader's own rule is returned (it still holds beneath the grammar). Only the grammar refuses: None
# for a reviewed PRICE form (below; each must still be refused with the grammar on, checked after the tables), else
# the grammar's rule, and the table fails.
import copy as _copy  # noqa: E402
PRICE = {
    # (g) the grammar, with a signal or a class word: a loop, exec, a background "&", a variable or relative command
    # word, an assignment, env with an option
    'for f in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65 66 67 68 69 70; do ln -s /usr/bin/true ./t$f; done',
    'py=/usr/bin/python3; cp a/* d/; $py -I x.py',
    'for py in /usr/bin/python3 /opt/homebrew/bin/python3; do $py -I x.py; done; cp *.txt out/',
    'CDPATH=/usr; cd /tmp; cd /var && cp a.txt b.txt',
    'ln -s /usr/bin l; l/git --version',
    'cd /tmp; W=$PWD/work; for py in /usr/bin/python3 /opt/homebrew/bin/python3; do $py -V; done; cp $W/a $W/b',
    'CDPATH=/usr; cd /tmp && cp a.txt b.txt',
    "/bin/bash -c 'exec -a /usr/libexec/lsd /bin/sleep 3' & p=$!",
    'ln -sf /usr/bin/python3 $W/py39/python3; PATH=$W/py39:$PATH python3 -V',
    'exec -a git /usr/bin/git --version',
    "bash -c 'exec -a /usr/bin/foo /bin/sleep 3'",
    'cp /usr/bin/crontab ./ct-copy && ./ct-copy -l',
    'exec -a foo /usr/bin/true',
    'P=/usr/bin/python3; $P -I x.py',
    'py=/usr/bin/python3; $py -I x.py; cp a.txt b.txt',
    'py=/usr/bin/python3; "$py" -I x.py',
    'for py in /usr/bin/python3 /opt/homebrew/bin/python3; do $py --version; done',
    'py=/usr/bin/python3; $py a.py; py=/opt/homebrew/bin/python3; $py b.py',
    'py=/usr/bin/python3; $py x.py y.py -m py_compile',
    'py=/usr/bin/python3; $py -I ../x.py',
    # (a) a class word turns the hint on: an unknown source ({}, %) may be a shim, and the new name is not known
    'find . -name "*.txt" -print0 | xargs -0I% cp % /tmp/bak/',
    'ls *.txt | xargs -tI % mv % %.bak',
    'find . -name "*.log" | xargs -I {} cp {} /tmp/bak/',
    'ls *.txt | xargs -I % mv % %.bak',
    "find . -name '*.txt' -exec cp {} sub/ \\;",
    # (b) an interpreter's run or copy call with a name or an f-string argument
    "python3 -I - <<'PY'\nt='review_test.py'; s=open(t).read()\nm.fiok_copy = lambda: m.FIOK\nos.execv(sys.executable, [sys.executable])\nPY",
    "python3 - <<'PY'\nimport shutil\nshutil.copy2(f'{H}/{f}', f'{O}/{f}')\nPY",
    # (c) the test's stand-in is_shim calls the regex literal '/usr/bin/git -C (\S+)' a shim, the code reader takes
    # the two literals of re.search() for a command line, and the grammar refuses a command word with a space;
    # the real is_shim does not (measured on the mini without the stand-in: None, work/clt-gate-1218/r11/dbg1.py)
    'python3 - <<\'PY\'\nimport re, subprocess\nprint(re.search(r"/usr/bin/git -C (\\S+)", \'x\'))\nsubprocess.run([\'ls\'])\nPY',
}
PRICE_SEEN = set()


def J(cmd, ctx=None, key=None):
    key = cmd if key is None else key
    ctx2 = _copy.deepcopy(ctx)
    on = gate.judge(cmd, ctx)
    gate.CLOSED_GRAMMAR = False
    try:
        off = gate.judge(cmd, ctx2)
    finally:
        gate.CLOSED_GRAMMAR = True
    if on == off or on is None:
        return on
    if off is None:
        if key in PRICE:
            PRICE_SEEN.add(key)
            return None
        return on
    return off
BLOCK = [
    # round 2 (Viktor 69656): loops, globs, braces, writers with option arguments, mktemp, argument lists in code
    ('link_copy', 'for f in git make; do cp /usr/bin/$f ./x-$f; done'),
    ('link_copy', 'cp /usr/bin/g* ./x'),
    ('link_copy', 'ln -s {/usr/bin/git,./foo}'),
    ('link_copy', 'D=$(mktemp -d); cp /usr/bin/git $D/foo'),
    ('link_copy', 'head -c 99999999 /usr/bin/git > ./foo'),
    ('link_copy', 'cat /usr/bin/git > ./foo 2>&1'),
    ('link_copy', 'cp "$(command -v git)" ./foo'),
    ('link_copy', 'python3 -c \'import subprocess; subprocess.run(["/bin/cp", "/usr/bin/git", "foo"])\''),
    ('link_copy', "perl -e 'system \"ln\", \"-s\", \"/usr/bin/git\", \"foo\"'"),
    ('link_copy', "node -e 'require(\"child_process\").execFileSync(\"ln\", [\"-s\", \"/usr/bin/git\", \"foo\"])'"),
    ('installer', 'osascript -e \'launch application "Install Command Line Developer Tools"\''),
    # fail-closed: text the scan cannot close (an apostrophe opens a quote that hides the next lines; a heredoc
    # without its end tag) gets the keyword check
    ('unclosed', "echo it's done\nxcode-select --install"),
    ('unclosed', "cat <<'X'\nln -s /usr/bin/git ./foo"),
    # the 2026-12-18 command, verbatim (Viktor, hibanapló)
    ('link_copy', 'ln -sf /usr/bin/git ./foo && ./foo --version'),
    ('link_copy', 'cd /tmp/x; ln -s /usr/bin/lldb d'),
    ('link_copy', 'cp /usr/bin/make ./m'),
    ('link_copy', 'ditto /usr/bin/xcrun ./xr'),
    ('link_copy', 'rsync -a /usr/libexec/kernelmanagerd ./km'),
    ('link_copy', 'install -m 755 /usr/bin/clang ./cc'),
    ('link_copy', "ln -s '/usr/libexec/kcgend' kg"),
    ('link_copy', 'ln -s "/usr/bin/git" foo'),
    ('link_copy', 'l""n -s /usr/bin/git foo'),
    ('link_copy', 'ln -s /us\\\nr/bin/git foo'),
    ('link_copy', '/bin/ln -s /usr/bin/xcrun ./x'),
    ('link_copy', 'gln -s /usr/libexec/kcgend bar'),
    ('link_copy', "python3 -c \"import os; os.symlink('/usr/bin/git', 'foo')\""),
    ('link_copy', "python3 -c \"import shutil; shutil.copy2('/usr/bin/make', 'mk')\""),
    ('link_copy', "node -e \"require('fs').symlinkSync('/usr/bin/git','foo')\""),
    ('rename', 'bash -c "exec -a git /usr/bin/make --version"'),
    ('rename', '(exec -a foo /usr/bin/git --version)'),
    ('rename', 'exec -cla foo /usr/bin/git'),
    ('rename', "python3 -c \"import os; os.execv('/usr/bin/git', ['foo', '--version'])\""),
    ('rename', "node -e \"require('child_process').spawnSync('/usr/bin/git',['--version'],{argv0:'foo'})\""),
    ('xcode_install', 'xcode-select --install'),
    ('xcode_install', 'sudo xcode-select --install'),
    ('xcode_install', 'x"code-select" --install'),
    ('xcode_install', '/usr/bin/xcode-select --install 2>&1'),
    ('swupdate', 'softwareupdate -i "Command Line Tools for Xcode-16.0"'),
    ('swupdate', 'softwareupdate --install --all'),
    ('swupdate', 'softwareupdate -ia'),
    ('installer', f'open "/System/Library/CoreServices/{APP}.app"'),
    ('installer', f'open -a "{APP}"'),
    ('installer', f'"/System/Library/CoreServices/{APP}.app/Contents/MacOS/{APP}"'),
    ('installer', f"osascript -e 'tell application \"{APP}\" to activate'"),
    ('installer', f"osascript -e 'launch application \"{APP}\"'"),
    ('installer', 'launchctl kickstart gui/501/com.apple.dt.CommandLineTools.installondemand'),
    # code contexts: -c/-e arguments and heredocs read by an interpreter
    ('xcode_install', 'echo "$(xcode-select --install)"'),
    ('xcode_install', 'cat <<\'X\' | bash\nxcode-select --install\nX'),
    ('link_copy', 'bash <<\'X\'\ncd /tmp\nln -s /usr/bin/git foo\nX'),
    ('link_copy', 'python3 -I - <<\'PY\'\nimport os\nos.symlink("/usr/bin/git", "f")\nPY'),
    ('link_copy', "python3 -c 'import subprocess; subprocess.run([\"ln\", \"-s\", \"/usr/bin/git\", \"f\"])'"),
    ('xcode_install', "python3 -c 'import subprocess; subprocess.run([\"xcode-select\", \"--install\"])'"),
    ('rename', "sh -c 'exec -a foo git --version'"),
    ('rename', "python3 -c \"import subprocess; subprocess.run(['foo'], executable='/usr/bin/git')\""),
    ('installer', f'osascript <<\'E\'\ntell application "{APP}" to activate\nE'),
    ('link_copy', 'find . -name "*.nomatch" -exec ln -s /usr/bin/git {} \\;'),
    ('xcode_install', 'env FOO=1 /usr/bin/xcode-select --install'),
    ('link_copy', 'bash -lc "cd /tmp && ln -s /usr/bin/git foo"'),
    ('link_copy', 'cp /usr/bin/git $W/bin'),
    ('link_copy', 'ln -s /usr/bin/git "$S/my git"'),
    ('rename', 'exec -a git /usr/bin/make --version'),
    ('link_copy', 'cp /usr/bin/$TOOL ./t'),
    ('link_copy', 'ln -s /usr/bin/g* ./x'),
    ('rename', "node -e \"require('child_process').spawn('/usr/bin/git', [], {argv0: 'foo'})\""),
    # round 3 (Viktor 69744): per-tool options (F1), runners (F2), stdin code (F3), glued code (F4), $'..' (F5),
    # argv[0] (F6), shell text in code (F7), copies in code (F8), open -a with a variable (F9); the fail-closed rule
    ('link_copy', 'cp -f /usr/bin/git foo'),
    ('link_copy', 'ln -s -f /usr/bin/git foo'),
    ('link_copy', 'cp -v -f /usr/bin/git foo'),
    ('xcode_install', 'repeat 1 xcode-select --install'),
    ('xcode_install', 'script -q /dev/null xcode-select --install'),
    ('xcode_install', 'arch -arch arm64 xcode-select --install'),
    ('unproven', "echo 'xcode-select --install' | sh 2>&1"),  # the flow rule refuses first
    ('link_copy', """python3 -c'import os; os.symlink("/usr/bin/git", "foo")'"""),
    ('link_copy', """perl -e'symlink("/usr/bin/git", "foo")'"""),
    ('xcode_install', "$'\\x78code-select' --install"),
    ('rename', 'exec -l /usr/bin/git --version'),
    ('xcode_install', """node -e 'const cp=require("child_process"); cp.execSync(`xcode-select --install`)'"""),
    ('link_copy', """python3 -c 'import shutil; shutil.copyfileobj(open("/usr/bin/git","rb"), open("foo","wb"))'"""),
    ('installer', 'A="Install Command Line Developer Tools"; open -a "$A"'),
    ('xcode_install', 'python3 bin/bg-run.py work/x.log xcode-select --install'),
    ('xcode_install', 'timeout 60 python3 tools/run.py -- xcode-select --install'),
    ('link_copy', """perl -MFile::Copy=cp -e 'cp("/usr/bin/git", "foo")'"""),
    ('link_copy', """perl -e 'print 1' -e 'symlink("/usr/bin/git", "foo")'"""),
    ('unproven', """node -e 'const c="xcode-select --install"; require("child_process").execSync(c)'"""),
    ('unproven', """python3 -c 'import sys; open("foo","wb").write(open(sys.argv[1],"rb").read())' /usr/bin/git"""),
    ('unproven', "sed -n 'w foo' /usr/bin/git"),
    ('unproven', """awk 'BEGIN { system("xcode-select --install") }'"""),
    ('unproven', 'gcp-like-tool /usr/bin/git ./foo'),
    # round 3, mutation kills (each row is the only one that reaches its line in this table)
    # round 7, K1: past GLOB_CAP loop words the loop is unknown (the old "> 64 and a hint" cut is gone)
    ('unproven', 'for f in ' + ' '.join(str(n) for n in range(1, 4099)) + '; do ln -s /usr/bin/true ./t$f; done'),
    # round 7 (card e2ee4107, Klodel 70051, Viktor 70046): one class each. K2: the forms are read on the literal
    # text ($'...' decoded, the quoting off); a command word that is not literal; source / . make the forms present
    ('link_copy', "e\\val 'cd /usr/bin'; cp gi[t] /tmp/y"),
    ('link_copy', "env '-C' /usr/bin cp git /tmp/y"),
    ('link_copy', "trap $'c\\x64 /usr/bin' DEBUG; cp gi[t] /tmp/y"),
    ('link_copy', "alias go=$'c\\x64 /usr/bin'\ngo\ncp gi[t] /tmp/y"),
    ('link_copy', '${:-cd} /usr/bin; cp git /tmp/y'),
    ('link_copy', 'c$()d /usr/bin; cp git /tmp/y'),
    ('link_copy', 'c${ZQX_UNSET_9}d /usr/bin; cp git /tmp/y'),
    ('link_copy', "zsh <<'E'\n${:-cd} /usr/bin\ncp git /tmp/y\nE"),
    ('link_copy', '. ./f.sh; cp gi[t] /tmp/y'),
    ('link_copy', 'source $F; cp git /tmp/y'),
    # K3: an option word that is not literal, or setopt -m PATTERN: every cd form unknown
    ('link_copy', 'setopt cdable${:-}vars; zz=/usr/bin; cd zz; cp gi[t] /tmp/y'),
    ('link_copy', "setopt -m 'cdab*'; zz=/usr/bin; cd zz; cp gi[t] /tmp/y"),
    ('link_copy', "setopt $'cdable\\x76ars'; zz=/usr/bin; cd zz; cp gi[t] /tmp/y"),
    ('link_copy', "options[$'cdable\\x76ars']=on; zz=/usr/bin; cd zz; cp gi[t] /tmp/y"),
    ('link_copy', "zsh -$'T' -c 'zz=/usr/bin; cd zz; cp gi[t] /tmp/y'"),
    ('link_copy', "setopt $'chase\\x6cinks'; cd ub/..; cp bin/gi[t] /tmp/y"),
    # K1: a full cwd list leaves the cwd unknown (the cd that filled it does not write it back)
    ('link_copy', 'cd /usr; ' + ''.join('cd /nx/q%d; ' % k for k in range(62)) + 'cd bin; cp gi[t] /tmp/y'),
    # TIME: past MAX_CMD_CHARS refused before any reading (fail-closed)
    ('budget', 'echo ' + 'x' * 140000),
    ('link_copy', 'fc -e - ; cp gi[t] /tmp/y'),  # fc re-runs a history line: unfollowed (fc -l only lists: allowed)
    # the command word is read in a command position only: these still are (case body, group, function, redirect, prefix)
    ('link_copy', 'case x in x) ${:-cd} /usr/bin;; esac; cp git /tmp/y'),
    ('link_copy', 'f() { ${:-cd} /usr/bin; }; f; cp git /tmp/y'),
    ('link_copy', 'f(){ ${:-cd} /usr/bin; }; f; cp git /tmp/y'),
    ('link_copy', '> /dev/null ${:-cd} /usr/bin; cp git /tmp/y'),
    ('link_copy', '[ 1 ] && ${:-cd} /usr/bin; cp git /tmp/y'),
    ('link_copy', 'a=(1); ${:-cd} /usr/bin; cp git /tmp/y'),
    ('link_copy', '{c,}d /usr/bin; cp git /tmp/y'),
    # a variable command word passes only if every value is an absolute literal path
    ('link_copy', 'py=/usr/bin/python3; py=cd; $py /usr/bin; cp git /tmp/y'),
    ('link_copy', 'p=/x; p=$(echo cd); $p /usr/bin; cp git /tmp/y'),
    ('link_copy', 'for py in /usr/bin/x cd; do $py /usr/bin; done; cp git /tmp/y'),
    ('link_copy', 'for py in $L; do $py /usr/bin; done; cp git /tmp/y'),
    # round 8 (card 8ba2437d, Viktor 3d01d0eb): (a) command position after repeat N, a [[ ]] test, a leading here-string
    ('link_copy', 'repeat 1 c${U}d /usr/bin; cp git /tmp/y'),
    ('link_copy', 'if [[ 1 ]] c${U}d /usr/bin; cp gi[t] /tmp/y'),
    ('link_copy', '<<< x c${U}d /usr/bin; cp git /tmp/y'),
    ('link_copy', "<<< 'cd /usr/bin' zsh; cp gi[t] /tmp/y"),
    # (b) a variable written by a builtin: its environment value is not trusted
    ('link_copy', 'read HOME <<< c${:-d}; $HOME /usr/bin; cp git /tmp/y'),
    ('link_copy', 'typeset -g PY; PY=$(printf cd); $PY /usr/bin; cp git /tmp/y'),
    # (c) a backslash-newline inside an option name
    ('link_copy', 'setopt cdable\\\nvars; d=/usr/bin; cd d; cp gi[t] /tmp/y'),
    # (d) ".." through any link the command makes; past the made-folder cap no path is known
    ('link_copy', 'ln -s /usr/share n7; cp n7/../bin/git /tmp/y'),
    ('link_copy', 'ln -s /usr/share n9; cd n9; cp ../bin/gi[t] /tmp/y'),
    ('link_copy', 'ln -s /usr/share nc; cp nc/../bi[n]/gi[t] /tmp/y'),
    ('link_copy', '; '.join('ln -s /usr/bin m%03d' % k for k in range(33)) + '; ln -sfn /usr/bin pre; cp pre/git /tmp/y'),
    # (e) the shims copied into a folder are matched by a glob on it
    ('link_copy', ''.join('ln -s /nx/d%d nm/; ' % k for k in range(70)) + 'ln -s /usr/share n7; cp n7/../bin/git /tmp/y'),
    ('link_copy', 'mkdir -p cb && cp /usr/bin/* cb/ && cp cb/gi[t] /tmp/y'),
    ('link_copy', 'mkdir cb3; cp /usr/bin/* cb3/; cd cb3; cp gi[t] /tmp/y'),
    # (f) a substitution reported by two readers counts once: the short-if cd stays unsure
    ('link_copy', 'if [[ 1 ]] cd /usr/bin; sh -c "echo $(cd /tmp)"; cp gi[t] /tmp/y'),
    # (g) counter-probes after the round-8 fix: a redirection operator holding "|", "&" or "!" is one operator, not a
    # separator; coproc is a prefix word; several words before a ")" are a command, not a case pattern
    ('link_copy', '>|o/f c${U}d /usr/bin; cp git /tmp/y'),
    ('link_copy', 'true; >! o/f c${U}d /usr/bin; cp gi[t] /tmp/y'),
    ('link_copy', '2>&1 c${U}d /usr/bin; cp git /tmp/y'),
    ('link_copy', 'true && 3>&1 c${U}d /usr/bin; cp gi[t] /tmp/y'),
    ('link_copy', '{ <&0 c${U}d /usr/bin; }; cp git /tmp/y'),
    ('link_copy', '&>|o/f c${U}d /usr/bin; cp git /tmp/y'),
    ('link_copy', 'coproc c${U}d /usr/bin; cp git /tmp/y'),
    ('link_copy', '( &> o/f c${U}d /usr/bin); cp git /tmp/y'),
    # a quoted or escaped "<" / ">" is a file name, not a redirection (main read it as one and dropped the word)
    ('link_copy', 'cp /usr/bin/git ">o"'),
    ('link_copy', 'ln -s /usr/bin/git "2>o"'),
    ('link_copy', 'ln -s /usr/bin ">"; cp ">"/git /tmp/y'),
    ('link_copy', "ln -s /usr/bin '>b'; cp '>b'/gi[t] /tmp/y"),
    ('link_copy', 'ln -s /usr/bin \\>b; cp \\>b/git /tmp/y'),
    ('link_copy', 'mkdir "<"; ln -s /usr "<"/usr; cp "<"/usr/bin/git /tmp/y'),
    ('link_copy', 'sh -c "2>&1 cp /usr/bin/git /tmp/y"'),
    ('unproven', 'mytool /usr/bin/git'),
    ('unproven', 'echo /usr/bin/git | mytool'),
    ('unproven', "git -c alias.x='!xcode-select --install' x"),
    ('rename', 'echo exec -a foo git | sh'),
    ('link_copy', """python3 -c 'import os; os.symlink("/usr/bin/git")'"""),
    ('link_copy', "python3 - <<'PY'\nimport os\nos.symlink('/usr/bin/git', 'foo')\nPY"),
    ('link_copy', """python3 -c 'from pathlib import Path; Path("foo").symlink_to("/usr/bin/git")'"""),
    ('link_copy', """python3 -c 'from pathlib import Path; Path("/tmp/x/${n}").symlink_to("/usr/bin/git")'"""),
    ('link_copy', """python3 -c 'import os; os.symlink("/usr/bin/${n}", "foo")'"""),
    ('unproven', "mytool <<'X'\nxcode-select --install\nX"),
    ('unproven', 'source <(echo xcode-select --install)'),
    # round 3 (independent probe on the round-3 head): shell -c anywhere in the options, perl -l/-0 digits, node
    # -pe, stdin readers with option values, unknown xcode-select/softwareupdate arguments, runner variables,
    # nested substitutions, a substitution's output run by eval, a decoder into a shell, file primitives as
    # sinks, os.exec* under an import alias, JXA doShellScript
    ('unproven', 'set -- --install; xcode-select "$@"'),
    ('xcode_install', "bash -cx 'xcode-select --install'"),
    ('xcode_install', "zsh -c -x 'xcode-select --install'"),
    ('link_copy', 'bash -c -x \'ln -s "$0" "$1"\' /usr/bin/git foo'),
    ('xcode_install', 'echo $(( $(xcode-select --install >/dev/null 2>&1; echo 1) + 1 ))'),
    ('xcode_install', 'cat <<EOF\n$(true; (xcode-select --install))\nEOF'),
    ('unproven', 'eval "$(echo xcode-select --install)"'),
    ('xcode_install', 'echo xcode-select --install | (sh)'),
    ('unproven', 'echo xcode-select --install | bash -o errexit'),
    ('xcode_install', "bash --rcfile /dev/null <<'EOF'\nxcode-select --install\nEOF"),
    ('xcode_install', 'ruby -E UTF-8 <<\'EOF\'\nsystem("xcode-select --install")\nEOF'),
    ('installer', "osascript -l AppleScript <<'EOF'\ntell application \"" + APP + "\" to activate\nEOF"),
    ('unproven', 'echo --install | xargs xcode-select'),
    ('swupdate', 'F=-ia; softwareupdate $F'),
    ('unproven', 'echo eGNvZGUtc2VsZWN0IC0taW5zdGFsbA== | base64 -d | sh'),
    ('xcode_install', 'X=xcode-select; mytool $X --install'),
    ('xcode_install', 'mytool ${XS:-xcode-select} --install'),
    ('unproven', "perl -le 'symlink $ARGV[0], $ARGV[1]' /usr/bin/git foo"),
    ('unproven', "perl -0e 'symlink $ARGV[0], $ARGV[1]' /usr/bin/git foo"),
    ('unproven', 'node -pe \'require("fs").symlinkSync(process.argv[1], process.argv[2])\' /usr/bin/git foo'),
    ('unproven', 'awk -v p=/usr/bin/git \'BEGIN { system("ln -s " p " foo") }\''),
    ('unproven', 'python3 -c \'import io; d = io.FileIO("/usr/bin/git").readall(); f = io.FileIO("foo", "w"); f.write(d)\''),
    ('unproven', 'python3 -c \'import os; i = os.open("/usr/bin/git", os.O_RDONLY); d = os.read(i, 1 << 25)\''),
    ('unproven', 'python3 -c \'r = "rb"; d = open("/usr/bin/git", r).read(); open("foo", "wb").write(d)\''),
    ('unproven', 'ruby -e \'d = File.new("/usr/bin/git").read; File.new("foo", "w", 0755).write(d)\''),
    ('unproven', 'perl -e \'open I, "<", "/usr/bin/git"; open O, ">", "foo"; local $/; print O readline(I)\''),
    ('link_copy', 'node --input-type=module -e \'import { cpSync } from "node:fs"; cpSync("/usr/bin/git", "foo")\''),
    ('link_copy', 'node -e \'process.getBuiltinModule("fs").cpSync("/usr/bin/git", "foo")\''),
    ('xcode_install', 'osascript -l JavaScript -e \'var a = Application.currentApplication(); a.includeStandardAdditions = true; a.doShellScript("xcode-select --install")\''),
    ('rename', 'python3 -c \'import os as o; o.execv("/usr/bin/git", ["foo"])\''),
    ('rename', 'python3 -c \'from os import execv as ev; ev("/usr/bin/git", ["foo"])\''),
    # delta (card 1de710fa, Viktor 69837 spot3.py): tail -c +N is an offset, pushd/popd move the cwd, the xargs
    # -I/-J replace string is an unknown part, ~name is not HOME
    ('link_copy', 'tail -c +1 /usr/bin/git > ./foo'),
    ('link_copy', 'tail --bytes +1 /usr/bin/git > ./foo'),
    ('link_copy', 'tail -c +2k /usr/bin/git > ./foo'),
    ('link_copy', 'pushd /usr/bin >/dev/null && cp git /tmp/x/foo'),
    ('link_copy', 'pushd -q /usr/bin && cp git ./foo'),
    ('link_copy', 'pushd /usr/bin; pushd /tmp; popd; cp git ./foo'),
    ('link_copy', 'pushd /usr/bin; pushd /tmp; pushd +1; cp git ./foo'),
    ('link_copy', 'pushd /usr/bin; pushd /tmp; pushd; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; popd; cp git ./foo'),
    ('link_copy', 'D=/usr/bin; pushd $D && cp git ./foo'),
    ('link_copy', 'echo git | xargs -I % cp /usr/bin/% ./foo'),
    ('link_copy', 'which git | xargs -I % ln -s % ./foo'),
    ('link_copy', 'echo git | xargs -I{} cp /usr/bin/{} ./foo'),
    ('link_copy', 'echo git | xargs -J % cp /usr/bin/% ./foo'),
    ('link_copy', 'hash -d tools=/usr/bin; cp ~tools/git ./foo'),
    ('link_copy', 'cp ~root/../usr/bin/git ./foo'),
    # round 5 (card fb884720, Viktor 69882 fresh probe, Klodel 69884): only the exact shapes are known
    # dd: the size is known only for "if= of= [bs=<decimal>] count=<digits>"
    ('link_copy', 'dd if=/usr/bin/git of=./foo ibs=1m count=1'),
    ('link_copy', 'dd if=/usr/bin/git of=./foo bs=0x100000 count=1'),
    ('link_copy', 'dd if=/usr/bin/git of=./foo bs=1x1m count=1'),
    ('link_copy', 'dd if=/usr/bin/git of=./foo bs=512 count=1 bs=1m'),
    ('link_copy', 'dd if=/usr/bin/git of=./foo obs=1m count=1'),
    # cd / chdir / pushd / popd / dirs: any option, "-", +N, OLD NEW, CDPATH, $PWD
    ('link_copy', 'cd -P /usr/bin && cp git ./foo'),
    ('link_copy', 'cd -q /usr/bin && cp git ./foo'),
    ('link_copy', 'cd -- /usr/bin && cp git ./foo'),
    ('link_copy', 'cd /usr/lib; cd lib bin; cp git ./foo'),
    ('link_copy', 'CDPATH=/usr; cd bin && cp git ./foo'),
    ('link_copy', 'CDPATH=/usr cd bin && cp git ./foo'),
    ('link_copy', 'cd /usr/bin; cd /tmp; cd -; cp git ./foo'),
    ('link_copy', 'pushd /usr/bin; cd /tmp; cd +1; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; cp $PWD/git /tmp/x/foo'),
    ('link_copy', 'cd /usr/bin; cd /tmp; cp $OLDPWD/git ./foo'),
    ('link_copy', 'chdir /usr/bin && cp git ./foo'),
    ('link_copy', 'pushd /tmp; dirs /tmp /usr/bin; popd; cp git ./foo'),
    # xargs options the getopt way: clustered flags, GNU -i / --replace
    ('link_copy', 'echo git | xargs -0I% cp /usr/bin/% ./foo'),
    ('link_copy', 'echo git | xargs -tI % cp /usr/bin/% ./foo'),
    ('link_copy', 'echo git | xargs -i cp /usr/bin/{} ./foo'),
    ('link_copy', 'echo git | xargs --replace=% cp /usr/bin/% ./foo'),
    ('link_copy', 'echo git | xargs -0 -t -I % cp /usr/bin/% ./foo'),
    # a quoted or escaped ~ is not HOME (a literal "~" folder may link a shim folder); ~ after "=" in dd
    ('link_copy', "cd /tmp/w && ln -s /usr/bin '~' && cp '~'/git ./foo"),
    ('link_copy', 'cd /tmp/w && ln -s /usr/bin \\~ && cp \\~/git ./foo'),
    ('link_copy', 'cd /tmp/w && ln -s /usr/bin "~" && cp "~/git" ./foo'),
    ('link_copy', "cd /tmp/w && ln -s /usr/bin '~' && dd if=~/git of=./foo"),
    ('link_copy', 'B=/usr/bin; cp ~B/git ./foo'),
    # Viktor 69925 (fresh probe on 190b1d97): the same without any shim-folder hint in the text
    ('link_copy', "cp '~/git' foo"),
    ('link_copy', 'cp "~"/git foo'),
    ('link_copy', 'cp \\~/git foo'),
    ('link_copy', 'dd if=~/git of=foo'),
    ('link_copy', 'B=/usr/./bin; cp ~B/git foo'),
    ('link_copy', 'hash -d t=/usr/./bin; cp ~t/git foo'),
    ('link_copy', 'cp ~-/git foo'),
    # round 5b (Viktor 69953 fresh probe on 9f364feb): a cwd once entered stays possible to the end of the command
    # (a cd that may not take effect), unknown stack forms and cd-changing zsh options make the cwd unknown
    ('link_copy', 'cd /usr/bin; (cd /tmp); cp git ./foo'),
    ('link_copy', 'cd /usr/bin; cd /tmp | cat; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; cd /tmp & cp git ./foo'),
    ('link_copy', 'cd /usr/bin; cd /nonexistent-clt-gate; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; false && cd /tmp; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; if false; then cd /tmp; fi; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; f() { cd /tmp; }; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; nohup cd /tmp; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; env cd /tmp; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; command cd /tmp; cp git ./foo'),
    ('link_copy', "bash -c 'cd /usr/bin; true | cd /tmp; cp git ./foo'"),
    ('link_copy', 'cd /usr/bin; cd /tmp; cp g* ./foo'),
    ('link_copy', 'cd /usr; cd /nonexistent-clt-gate; cd bin; cp git ./foo'),
    ('link_copy', 'cd /usr/bin; cd /tmp; cp ~+/git ./foo'),
    ('link_copy', 'cd /usr; cd /nonexistent-clt-gate; cp $PWD/bin/git ./foo'),
    ('link_copy', 'ln -s /usr/bin l; cd l; cd /nonexistent-clt-gate; cp $PWD/git ./foo'),
    ('link_copy', 'cdpath=(/usr); cd /tmp; cd bin; cp git ./foo'),
    ('link_copy', 'setopt cdable_vars; x=/usr/bin; cd /tmp; cd x; cp git ./foo'),
    ('link_copy', 'setopt auto_cd; /usr/bin; cp git ./foo'),
    ('link_copy', 'set -J; /usr/bin; cp git ./foo'),
    ('link_copy', 'options[autocd]=on; /usr/bin; cp git ./foo'),
    ('link_copy', 'setopt AUTO_pushd; cd /usr/bin; cd /tmp; popd; cp git ./foo'),
    # round 5b, found by Kernel (main 7d88954d lets these through too): a folder this command makes from a shim
    # folder, one above or one below it, is read as its source (it does not exist when the hook runs)
    ('link_copy', 'ln -s /usr/bin l; cd l; cp git x'),
    ('link_copy', 'ln -s /usr/bin l; cp l/git x'),
    ('link_copy', 'ln -sf /usr l; cp l/bin/git x'),
    ('link_copy', 'ln -s / r; cp r/usr/bin/git x'),
    ('link_copy', 'cp -R /usr/bin d; cp d/git x'),
    ('link_copy', 'rsync -a /usr/bin/ d/; cp d/git x'),
    ('link_copy', 'ln -s /usr/bin l; cp l/g* x'),
    ('link_copy', 'mkdir -p x; ln -s /usr/bin x/l; cp x/l/git y'),
    ('link_copy', 'ln -s /usr/bin l; ln -s l/git foo'),
    ('link_copy', 'python3 -c "import os; os.symlink(\'/usr/bin\', \'l\')"; cp l/git x'),
    # round 6 (card e2ee4107, Viktor 69978, plan A): a shim-named relative source next to ANY cwd-changing or
    # folder-making form is refused (K2); full state lists (K1); option spellings and shell letters (K3); ".." after a
    # link resolved first (K4); the glob cap (K5)
    ('link_copy', "eval 'cd /usr/bin'; cp git x"),
    ('link_copy', 'env -C /usr/bin cp git x'),
    ('link_copy', 'setopt c_dable_vars; X=/usr/bin; cd X; cp git x'),
    ('link_copy', "setopt cdable''vars; X=/usr/bin; cd X; cp git x"),
    ('link_copy', 'setopt physical; cd /usr/bin/..; cp bin/git x'),
    ('link_copy', "bash -c 'set -P; cd /tmp; cp git x'"),
    ('link_copy', "printf 'cd /usr/bin\\ncp git x\\n' | zsh"),
    ('link_copy', 'mkdir d && cp /usr/bin/* d/ && cp d/git x'),
    ('link_copy', 'python3 -c "import os; s = \'/usr/bin\'; os.symlink(s, \'l\')"; cp l/git x'),
    ('link_copy', 'ln -s /usr/bin l; mv l m; cp m/git x'),
    ('link_copy', 'ln -s /usr/bin l; cp l/../bin/git x'),
    ('link_copy', ''.join('cd /nonexistent-clt-gate/n%d; ' % i for i in range(70)) + 'cd /usr/bin; cd /tmp; cp git x'),
    ('link_copy', '; '.join('ln -s /usr/bin /tmp/clt-gate-l%d' % i for i in range(33)) + '; ln -s /usr/bin /tmp/clt-gate-z; cp /tmp/clt-gate-z/git x'),
    # round 6, K2 narrowed: an unknown source name is refused after a form the reader does not follow (no hint word)
    ('link_copy', 'A=sr; eval "cd /u$A/b""in"; cp * /tmp/x'),
    ('link_copy', 'A=sr; eval "cd /u$A/b""in"; for f in *; do cp "$f" /tmp/x/; done'),
    ('link_copy', 'A=sr; eval "cd /u$A/b""in"; cp -R . /tmp/x'),
    # ... and K2's None comes NEXT TO the resolved path: the shim word is still seen (refused on main)
    ('unproven', 'cd /usr/bin; crontab git'),
    ('unproven', 'cd /usr/bin; true git | sh'),
]
ALLOW = [
    # round 7: every loop word is judged (true is not a shim); a variable as the command word with no relative
    # shim-named source; literal option words; a daily cd inside a substitution
    'for f in ' + ' '.join(str(n) for n in range(1, 71)) + '; do ln -s /usr/bin/true ./t$f; done',
    '"$PY" -I tools/x.py; cp a.txt b.txt',
    'set -euo pipefail; cp a.txt b.txt',
    'setopt nullglob; cp *.txt out/',
    'X=$(cd a && pwd); cp "$X/a.txt" b.txt',
    'fc -l 2>/dev/null; cp gi[t] /tmp/y',
    # round 7c (14-day replay): expansions in an assignment, case patterns, '[', redirect targets, array lists and a
    # variable over absolute paths are not non-literal command words
    'set -e; mkdir -p out; for f in *; do case "$f" in 2026-1[01]-*) ;; *) cp -p "$f" out/ ;; esac; done',
    'for r in a:b c:d; do n=${r%%:*}; cp -R m.d rf-$n; done',  # m.d: the stand-in is_shim calls a dotless name a shim
    'py=/usr/bin/python3; cp a/* d/; $py -I x.py',
    'for py in /usr/bin/python3 /opt/homebrew/bin/python3; do $py -I x.py; done; cp *.txt out/',
    'for n in a b; do pairs+=("$n=$(/sbin/sha256 -q $n)"); done; cp *.txt out/',
    '{ cat a; echo b; } > $R/x.sb; cp *.txt out/',
    '[ -f x ] && cp *.md out/',
    'run(){ n=$((n+1)); cp a.txt b$n.txt; }; run; run',
    # round 8: daily shapes next to the new readings
    'read -r line <<< "$x"; cp a.txt b.txt',
    'repeat 3 echo hi; cp a.txt b.txt',
    'if [[ -f a.txt ]] && cp a.txt b.txt',
    '<<< "$x" grep foo > out.txt; cp *.txt out/',
    'ln -s /usr/share/doc d; cp a.txt b.txt',
    'ln -s /usr/bin/true t1; ln -s /usr/bin/true t2; cp *.txt out/',
    'X=$(cd a && pwd); sh -c "echo $(pwd)"; cp a.txt b.txt',
    'mkdir -p run; sed "s|$(cd run && pwd -P)|x|" f > g; echo "$(cd run && pwd -P)"; cp a.txt b.txt',
    ''.join('ln -s /nx/d%d nm/; ' % k for k in range(70)) + 'cp a.txt b.txt',
    'rm -rf -- "${W:?}/d1"; mkdir -p d1; cp *.txt d1/',
    # round 8 (g): a redirection before a literal command, a shell string that starts with one (main raised on it),
    # a case pattern and a coproc of a literal command
    '2>&1 echo hi; cp *.txt out/',
    '>|out.log ls; cp a.txt b.txt',
    'sh -c "2>&1 echo hi"; cp a.txt b.txt',
    'bash -c "2>/dev/null ls"',
    'sh -c',
    'echo "<b>x</b>" > a.html; cp a.html b.html',
    'case "$x" in a|b) echo ab;; *) cp a.txt b.txt;; esac',
    'coproc cat; cp a.txt b.txt',
    # round 6, K2 narrowed: after the forms the reader follows, only a shim's name is refused (14-day replay: daily)
    'mkdir -p d && cp a/* d/',
    'cd /tmp && cp *.toml *.jsonl rf/',
    'mkdir -p out; for f in *.md; do cp "$f" out/; done',
    # round 5b: cwds that never were a shim folder stay exact enough for a plain copy
    'cd /tmp; (cd /var); cp a.txt b.txt',
    'cd /tmp && cd /var && cp a.txt b.txt',
    'pushd /tmp && popd && cp a.txt b.txt',
    'cd /tmp; cd /nonexistent-clt-gate; cp a.txt b.txt',
    'CDPATH=/usr; cd /tmp; cd /var && cp a.txt b.txt',
    'ln -s /usr/bin l; ls l',
    'ln -s /usr/bin l; l/git --version',
    'ln -sfn ../shared/x cur; cp cur/a.txt b.txt',
    'cp -R src.d dst.d; cp dst.d/a.txt b.txt',
    'cd /tmp && printf "a\\nb\\n" | sort',
    # the 14-day replay (round 5b): "cd <own folder>; W=$PWD/..." with a shim-folder word elsewhere stays allowed
    'cd /tmp; W=$PWD/work; for py in /usr/bin/python3 /opt/homebrew/bin/python3; do $py -V; done; cp $W/a $W/b',
    # round 5 (card fb884720): the exact shapes and the plain-file forms stay allowed
    'cd /tmp && cp a.txt b.txt',
    'cd && ls',
    'cd /tmp; cd -; ls',
    'cd -P /tmp && ls -la',  # (a copy after a not exactly known cd is refused on purpose: Klodel 69884)
    'CDPATH=/usr; cd /tmp && cp a.txt b.txt',
    'cd /tmp; cp $PWD/a.txt ./b.txt',
    'dirs -v; pushd /tmp; popd',
    'dd if=notes.txt of=./b.txt bs=1m count=1',
    'dd if=/usr/bin/git of=./head.bin bs=512 count=1',
    'dd if=notes.txt of=./b.txt ibs=1m count=1',
    'find . -name "*.txt" -print0 | xargs -0I% cp % /tmp/bak/',
    'ls *.txt | xargs -tI % mv % %.bak',
    "ls '~notes.txt'",  # (a copy from a quoted ~ is refused on purpose, Viktor 69925 / Klodel 69884)
    'ls ~klodel/docs ~- ~+',
    'ls ~ && cp ~/a.txt ~/b.txt',
    # delta (card 1de710fa): the same forms on plain files stay allowed
    'tail -c 100 notes.txt > ./last',
    'tail -c +3 notes.txt > ./rest',
    'pushd /tmp && cp notes.txt ./b.txt && popd',
    'pushd /tmp >/dev/null; ls; popd >/dev/null; cp a.txt b.txt',
    'find . -name "*.log" | xargs -I {} cp {} /tmp/bak/',
    'ls *.txt | xargs -I % mv % %.bak',
    'cp ~/notes.txt ~/b.txt',
    'cp ~+/a.txt ./b.txt',
    'ls ~klodel/docs',
    # round 3: a regex pattern and a non-path pattern string are data; options that only look like the old ones
    'python3 - <<\'PY\'\nimport re, subprocess\nprint(re.search(r"/usr/bin/git -C (\\S+)", \'x\'))\nsubprocess.run([\'ls\'])\nPY',
    'python3 - <<\'PY\'\nimport re, subprocess\nprint(len(re.findall(r"[A-Za-z0-9+/_-]{40,}", \'x\')))\nsubprocess.run([\'ls\'])\nPY',
    'softwareupdate --fetch-full-installer --full-installer-version 15.1',
    "awk -F'\\t' '$2 ~ /xcode-select/ {print $1}' notes.txt",
    'python3 -c \'import subprocess; print("/usr/bin/git")\'',
    "perl -ne 'print if m{/usr/bin/git}' notes.txt",
    'ruby -e \'puts File.exist?("/usr/bin/git")\'',
    "python3 - <<'PY'\np = 'x.sh'; s = open(p).read().replace('/usr/bin/git', '/usr/bin/make'); open(p, 'w').write(s)\nPY",
    "bash -euo pipefail -c 'ls -la'",
    "perl -lne 'print length' notes.txt",
    'ls -la /usr/bin/git',
    'shasum -a 256 /usr/bin/git /usr/bin/lldb',
    'ln -s ../lib/x.py x.py',
    'cp work/a.txt work/b.txt',
    'grep -n "ln -s /usr/bin" notes.md | head',
    'xcode-select -p',
    '/usr/bin/git status',
    '/usr/bin/python3 -I tools/x.py',
    'python3 -I scripts/hooks/clt-installer-gate_test.py',
    'softwareupdate -l',
    'softwareupdate --list',
    f"osascript -e 'tell application \"{APP}\" to quit'",
    f'pgrep -x "{APP}"',
    f'ps -axo pid,comm | grep -c "{APP}"',
    'npm install --save-dev vitest',
    'cp -p kernel-msg.sh kernel-msg.sh.bak',
    'git log --oneline -1',
    'echo /usr/bin/git',
    'which git && type -a python3',
    'exec "$@"',
    'exec 3>&1',
    # real fleet commands the first version refused (E1 replay, 2026-12-18): message text, data heredocs,
    # process-name probes on /bin targets, scripts written to a file
    "/bin/bash -c 'exec -a /usr/sbin/distnoted /bin/sleep 3' & sleep 0.5; P=$!; ps -o pid=,comm= -p $P",
    "/bin/bash -c 'exec -a /usr/libexec/lsd /bin/sleep 3' & p=$!",
    'bash tools/msg-close.sh "felvéve; a kapu Viktor kapujából (+ xcode-select --install), egy PR" 69604',
    "bash scripts/agent-msg.sh klodel kernel - <<'TXT'\n[ADMIN-ABLAK] 2) xcode-select --install tiltása\nln -sf /usr/bin/git ./foo && ./foo --version\nTXT",
    "cat > /dev/null <<'X'\nMÉRVE: `pgrep -x \"Install Command Line Developer Tools\"` rc 1\nX\nbash tools/msg-close.sh ok 1",
    "cat > $P/argv0.sh <<'SH'\n#!/bin/bash\n( exec -a /usr/bin/foo /bin/sleep 3 )\nSH",
    "bash tools/kernel-msg.sh viktor - <<'MSG'\nos.symlink('/usr/bin/git', 'x') volt a hiba\nMSG",
    "python3 x.py <<'IN'\nxcode-select --install\nIN",
    "python3 -I - <<'PY'\nt='review_test.py'; s=open(t).read()\nm.fiok_copy = lambda: m.FIOK\nos.execv(sys.executable, [sys.executable])\nPY",
    "grep -nE 'exec -a|argv|subprocess' probe_test.py | head",
    "git commit -m 'gate: refuse ln -s /usr/bin/git (xcode-select --install too)'",
    # the copy keeps the shim's own name, or the source is not a shim folder (measured: /bin, /sbin, /usr/sbin 0)
    'ln -sf /usr/bin/python3 $W/py39/python3; PATH=$W/py39:$PATH python3 -V',
    'ln -s /usr/bin/git',
    'cp /usr/bin/git $W/bin/',
    'cp /usr/bin/git .',
    'ditto /bin/sh ./sh2',
    'cp /bin/sleep ./mysleep',
    "node -e \"require('fs').symlinkSync('/bin/sh', 'apply_patch')\"",
    "python3 -c \"import os; os.execv('/bin/ls', ['/bin/ls', '-l'])\"",
    'exec -a git /usr/bin/git --version',
    "bash -c 'exec -a /usr/bin/foo /bin/sleep 3'",
    # a line ends a command: the next line's /usr/bin path is not the cp's argument
    'cp work/a.txt work/b.txt\n/usr/bin/git log -1',
    # prose inside quotes and code without the call shape
    'bash tools/msg-close.sh "ha kell, then xcode-select --install; ln -s /usr/bin/git foo" 1',
    "python3 -I - <<'PY'\nnote = 'argv0 /usr/bin/env absolute'\nPY",
    # a non-shim copied under another name: Mach-O fixtures (Viktor 12-18, Dave 12-07)
    'D=/x/macho2; mkdir -p $D/bin; cp /usr/bin/true $D/bin/old; touch -t 202001010000 $D/bin/old',
    'cp /usr/bin/crontab ./ct-copy && ./ct-copy -l',
    'exec -a foo /usr/bin/true',
    # round 2: what the 14-day replay showed (none of these makes a shim run under another name)
    'cat g10/*.rc 2>/dev/null',
    'head -n "$(wc -l < a.sh)" a.sh > b.sh',
    'D=$(mktemp -d); cp $D/out.txt ./r.txt',
    'for f in /etc/hosts /etc/shells; do cp -p $f $f.prev; done',
    'ln -s "$(git rev-parse --show-toplevel)/node_modules" wt/node_modules',
    "python3 - <<'PY'\ns=open('a.py').read()\nopen('a.py','w').write(s.replace('cp \"$T/x\" y', 'z'))\nPY",
    'python3 -c \'if M4 in s.get("x"): print(1)\'',
    'P=/usr/bin/python3; $P -I x.py',
    "python3 - <<'PY'\nimport shutil\nshutil.copy2(f'{H}/{f}', f'{O}/{f}')\nPY",
    'osascript -e \'tell application "Install Command Line Developer Tools" to quit\'',
    # round 3: proven data positions (Viktor 69744 (2)) and the daily commands of the 14-day replay
    "find . -name '*.txt' -exec cp {} sub/ \\;",
    'base64 /usr/bin/git | head -c 100',
    'xxd /usr/bin/git | head -2',
    "python3 - <<'PY'\np='x.sh'; s=open(p).read(); s=s.replace('/usr/bin/git', '/usr/bin/make'); open(p,'w').write(s)\nPY",
    """node -e 'const x=1; console.log(`SELECT ${a.join(",")} FROM t`)'""",
    'timeout 300 /usr/bin/python3 -I x_test.py',
    'env -i PATH=/usr/bin:/bin /usr/bin/python3 -I t.py',
    'sandbox-exec -f p.sb /usr/bin/python3 -I t.py',
    "perl -e 'alarm 900; exec @ARGV' /usr/bin/python3 -I t.py",
    "sed -i '' 's#/usr/bin/python3 -I#/opt/homebrew/bin/python3 -I#' x.zsh",
    """awk '$1=="_softwareupdate" || $1=="x"' ps.txt""",
    'man xcode-select | col -b | sed -n 1,40p',
    # a runner chain (the test's which finds every bare name, so the run's data words are left out here)
    "python3 bin/bg-run.py /usr/bin/python3 -I bin/mutate-copy.py /bin/sh -c '/usr/bin/python3 -I t_test.py'",
    """python3 -c 'import sys; print(open(sys.argv[1],"rb").read(4))' /usr/bin/git""",
    'softwareupdate --background',
    'nm -u /usr/bin/xcode-select | grep getopt',
    'cd /usr/bin && ln -s git ~/foo',  # the target resolves against ~ (measured: the link dangles), not the shim
]

fails = 0
for want, cmd in BLOCK:
    got = J(cmd)
    if got != want:
        fails += 1
        print(f'FAIL block want={want} got={got}: {cmd!r}')
for cmd in ALLOW:
    got = J(cmd)
    if got is not None:
        fails += 1
        print(f'FAIL allow got={got}: {cmd!r}')
# round 5b with a link into the shim folder and no shim-folder word in the text (Viktor 69953 spot-cwd-r5b): the
# stand-in is_shim does not follow links, so a block here comes from the resolved (realpath) cwd the gate keeps
import shutil as _sh  # noqa: E402
import tempfile as _tf  # noqa: E402
fxd = os.path.realpath(_tf.mkdtemp(prefix='clt-gate-fx-'))
os.symlink('/usr/bin', os.path.join(fxd, 'ub'))
os.mkdir(os.path.join(fxd, 'tdir'))
FX_BLOCK = [
    'cd @D/ub; (cd /tmp); cp git @D/foo',
    'cd @D/ub; cd @D/none; cp git @D/foo',
    'cd @D/ub; cp ../bin/git @D/foo',
    'pushd /tmp; dirs @D/ub; popd; cp git @D/foo',
    'cd @D/ub; popd; cp $PWD/git @D/foo',
    'cdpath=(@D); cd /tmp; cd ub; cp git @D/foo',
    'pushd @D/ub; pushd /tmp; pushd; cp git @D/foo',
    'cp ub/../bin/git @D/foo',
    "zsh -J <<'E'\nub\ncp git @D/foo\nE",
]
FX_ALLOW = [
    'cd @D/tdir; (cd /tmp); cp a.txt @D/foo',
    'cd @D/tdir && cd /tmp && cp a.txt @D/foo',
]
for cmd in FX_BLOCK + FX_ALLOW:
    c = cmd.replace('@D', fxd)
    got = J(c, gate.Ctx(fxd, os.environ))
    if (got == 'link_copy') != (cmd in FX_BLOCK):
        fails += 1
        print(f'FAIL fixture want={"link_copy" if cmd in FX_BLOCK else None} got={got}: {cmd!r}')
_sh.rmtree(fxd, ignore_errors=True)
# round 9 (card 826bd22a): the closed class list of Klodel's frame (card comment), Viktor 70219 / 70234.
# (d) after a link this command makes or moves that the reader does not follow (mv / cp -R / -P / -a / rsync / ditto /
# install / a hard ln of a link, an ln -s of a made link or to an unknown path, a link call in code, past the links cap)
# every ".." is unknown; (b) a name is trusted only if every write of it in the text is a literal absolute path and no
# use comes before the first write. @D is a fixture folder with us -> /usr/share and proj/sub (no shims).
r9d = os.path.realpath(_tf.mkdtemp(prefix='clt-gate-r9-'))
os.symlink('/usr/share', os.path.join(r9d, 'us'))
os.symlink('/usr/share', os.path.join(r9d, 'us.d'))  # a name with a dot: the stand-in is_shim never calls it a shim
os.makedirs(os.path.join(r9d, 'proj', 'sub'))


def r9_links(n, t):
    return '; '.join('ln -s %s @D/n%d' % (t, i) for i in range(n))


R9 = [
    # (d) Viktor's four
    ('link_copy', r9_links(33, '/usr/share') + '; cp @D/n32/../bin/git ./foo'),
    ('link_copy', r9_links(200, '/usr/share') + '; cp @D/n199/../bin/git ./foo'),
    ('link_copy', 'ln -s /usr/share l0; mv l0 l; cp @D/l/../bin/git ./foo'),
    ('link_copy', 'cp -R us l2; cp @D/l2/../bin/git ./foo'),
    # (d) the class axes: moved, copied, linked again, into a folder, unknown new path, code, hard link, cd through it
    ('link_copy', 'ln -s /usr/share l0; mv l0 l; cp l/../bin/git ./foo'),
    ('link_copy', 'cp -P us l3; cp l3/../bin/git ./foo'),
    ('link_copy', 'cp -a us l4; cp l4/../bin/git ./foo'),
    ('link_copy', 'rsync -l us l5; cp l5/../bin/git ./foo'),
    ('link_copy', 'ditto us l6; cp l6/../bin/git ./foo'),
    ('link_copy', 'install us l; cp l/../bin/git ./foo'),
    ('link_copy', 'ln us hl; cp hl/../bin/git ./foo'),
    ('link_copy', 'mkdir dd; ln -s /usr/share l7; mv l7 dd/; cp dd/l7/../bin/git ./foo'),
    ('link_copy', 'mkdir d; ln -s /usr/share d/x; mv d e; cp e/x/../bin/git ./foo'),
    ('link_copy', 'ln -s /usr/share a; ln -s a b; cp b/../bin/git ./foo'),
    ('link_copy', 'ln -s /usr/share a; ln -s @D/a b; cp @D/b/../bin/git ./foo'),
    ('link_copy', 'ln -s /usr/share a; cp -a a b; cp b/../bin/git ./foo'),
    ('link_copy', 'ln -s /usr/share a; rsync -a a b; cp b/../bin/git ./foo'),
    ('link_copy', 'ln -sfn /tmp l; ln -sfn /usr/share l; cp l/../bin/git ./foo'),
    ('link_copy', 'ln -s /usr/share $X; cp n/../bin/git ./foo'),
    ('link_copy', 'ln -s -t . /usr/share; mv share l; cp l/../bin/git ./foo'),
    ('link_copy', "python3 -c 'import os; os.symlink(\"/usr/share\", \"l\")'; cp l/../bin/git ./foo"),
    ('link_copy', 'ln -s /usr/share l && cd l && cp ../bin/git @D/foo'),
    ('link_copy', 'ln -s /usr/share l; cd l/..; cp bin/git @D/foo'),
    ('link_copy', 'ln -s /usr/share a; cp a/../bin/gi[t] ./foo'),
    ('link_copy', 'ln -s /usr/share a; cp $PWD/a/../bin/git ./foo'),
    # the same with names that cannot read as a shim's name, so only the round-9 rule can refuse them
    ('link_copy', 'ln -s /usr/share l0.d; mv l0.d l.d; cp @D/l.d/../bin/git ./foo'),
    ('link_copy', 'cp -R us.d l2.d; cp @D/l2.d/../bin/git ./foo'),
    ('link_copy', 'cp -R us.d l2.d; cp @D/l2.d/$Y/../../bin/git ./foo'),
    ('link_copy', 'ln -s /usr/share $X; cp @D/n/../bin/git ./foo'),
    ('link_copy', 'cp -R $Z l2.d; cp @D/l2.d/../bin/git ./foo'),
    ('link_copy', 'cp -R $Z/x.d l2.d; cp @D/l2.d/../bin/git ./foo'),
    ('link_copy', 'ln -s /usr/share @D/proj/x.d; mv @D/proj @D/e.d; cp @D/e.d/x.d/../bin/git ./foo'),
    # round 8 (e) (Viktor 70219 R8-E01 / E02 / E03): a glob sees the command's own shim copies; ".." after a glob
    ('link_copy', 'mkdir d.d; cp /usr/bin/git d.d/; mv d.d/gi[t] d.d/foo'),
    ('link_copy', 'cp /usr/bin/git @D/proj/; cp @D/p*j/git /tmp/foo'),
    ('link_copy', 'ln -s /usr/share u1.d; cp @D/u[1].d/../bin/git ./foo'),
    # (b) Viktor's four, and the class axes: every builtin write, quoted and braced, a use before the first write
    # (the data is x, never cd: a cd word the reader does not follow refuses the text on its own, round 6 K2)
    ('link_copy', '$py /usr/bin; py=/usr/bin/true; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; read -r py; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; printf -v py %s x; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; read -r py; "$py" /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; read -r py; ${py} /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; read -r py; "${py}" /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; printf -vpy x; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; typeset py=$1; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; declare py; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; getopts ab py; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; mapfile py; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; readarray py; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; vared py; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; read py?x; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; read py<<<x; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; unset py; : ${py:=x}; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; : ${py:=x}; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; for py in $X; do $py /usr/bin; done; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; for py (x) $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; select py in x; do $py /usr/bin; done; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; py[0]=x; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; let py=1; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', "py=/usr/bin/true; eval 'py=x'; $py /usr/bin; cp gi[t] /tmp/foo"),
    ('link_copy', 'py=/usr/bin/true; : $((py=1)); $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; typeset -n q=py; q=x; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', '$py /usr/bin; for py in /usr/bin/true; do :; done; cp gi[t] /tmp/foo'),
    ('link_copy', 'f() { local py=$1; $py /usr/bin; }; f x; cp gi[t] /tmp/foo'),
    ('link_copy', 'export py=$1; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'read py; $py /usr/bin; cp gi[t] /tmp/foo'),
    # the name as a word right after a separator, and at the very end of the text (Viktor 70219 R8-B02 / R8-B03)
    ('link_copy', 'py=/usr/bin/true;py[1]=x; $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true&&(py[1]=x); $py /usr/bin; cp gi[t] /tmp/foo'),
    ('link_copy', 'py=/usr/bin/true; $py /usr/bin; cp gi[t] /tmp/foo; read py'),
    ('rename', 'py=; py+=x; $py /usr/bin; cp gi[t] /tmp/foo'),
    # ALLOW: the daily forms (14-day replay) and a ".." through a link the reader follows (indep3, cltr8 OK rows)
    (None, 'py=/usr/bin/python3; $py -I x.py; cp a.txt b.txt'),
    (None, 'py=/usr/bin/python3; "$py" -I x.py'),
    (None, 'py=/opt/homebrew/bin/python3; ${py} -I x.py'),
    (None, 'for py in /usr/bin/python3 /opt/homebrew/bin/python3; do $py --version; done'),
    (None, 'py=/usr/bin/python3; $py a.py; py=/opt/homebrew/bin/python3; $py b.py'),
    (None, 'py=/usr/bin/python3; $py x.py y.py -m py_compile'),
    (None, 'py=/usr/bin/python3; $py -I ../x.py'),
    (None, 'ln -sfn proj/sub cur; cp cur/../a.txt b.txt'),
    (None, 'ln -sfn proj cur; cd cur; cp ../f.txt g.txt'),
    (None, r9_links(40, '@D/proj/sub') + '; cp @D/n39/../a.txt @D/b.txt'),
    (None, 'ln -s a.txt b.txt; cp ../c.txt d.txt'),
    (None, 'mv a.txt b.txt; cp ../c.txt d.txt'),
    (None, 'ln -s /usr/share n0; ls n0/../bin'),
    # round 8 (f) (Viktor 70219 R8-F02): a substitution only the shell string sees (an escaped one) is counted once
    (None, 'sh -c "x=$(cd /tmp && pwd); y=\\$(cd /tmp && pwd)"; cp gi[t] /tmp/foo'),
]
for want, cmd in R9:
    got = J(cmd.replace('@D', r9d), gate.Ctx(r9d, os.environ), key=cmd)
    if got != want:
        fails += 1
        print(f'FAIL r9 want={want} got={got}: {cmd[-90:]!r}')
# a glob past its cap is a source not known (a link among the matches): after it a ".." is unknown
r9_cap = gate.GLOB_CAP
gate.GLOB_CAP = 2
for k in ('k1.d', 'k2.d', 'k3.d'):  # k2.d/s.d is a link; a copy keeping the name is not refused on its own
    os.mkdir(os.path.join(r9d, k))
    if k == 'k2.d':
        os.symlink('/usr/share', os.path.join(r9d, k, 's.d'))
    else:
        os.mkdir(os.path.join(r9d, k, 's.d'))
for r9_glob in ('cp -R @D/k*.d/s.d @D/y.d/; cp @D/y.d/s.d/../bin/git ./foo',
                'mv @D/k*.d/s.d @D/y.d/; cp @D/y.d/s.d/../bin/git ./foo'):  # mv makes no folder: only round 9 (d)
    r9_got = J(r9_glob.replace('@D', r9d), gate.Ctx(r9d, os.environ), key=r9_glob)
    if r9_got != 'link_copy':
        fails += 1
        print(f'FAIL r9 glob past the cap want=link_copy got={r9_got}: {r9_glob!r}')
gate.GLOB_CAP = r9_cap
_sh.rmtree(r9d, ignore_errors=True)
# a name the text does not write: the environment's absolute path is trusted (round 7b), read or not
r9_env = dict(os.environ, XPY='/usr/bin/python3')
for r9_cmd, r9_want in (('$XPY -I x.py; cp gi[t] /tmp/foo', None), ('"$XPY" -I x.py; cp gi[t] /tmp/foo', None),
                        ('read XPY; $XPY -I x.py; cp gi[t] /tmp/foo', 'link_copy')):
    r9_got = J(r9_cmd, gate.Ctx(_TEST_CWD, r9_env))
    if r9_got != r9_want:
        fails += 1
        print(f'FAIL r9 env want={r9_want} got={r9_got}: {r9_cmd!r}')
# the links cap: full exactly past MADE_LINKS_CAP entries, never before (Viktor 70219 R8-D01)
capx = gate.Ctx('/', os.environ)
for i in range(gate.MADE_LINKS_CAP):
    capx.note_made_dir('/nx/%d' % i, '/tmp')
if capx.made_links_full or capx.dotdot_unknown():
    fails += 1
    print('FAIL r9 links cap: full at the cap')
capx.note_made_dir('/nx/last', '/tmp')
if not capx.made_links_full or capx.phys('/nx/0/../a') is not None:
    fails += 1
    print('FAIL r9 links cap: not full past the cap, or a ".." known past it')
# round 10 (card 0bf2f251, Klodel 70358 decision A; Viktor 70328 / 70346): the class list fixed on the card.
# (d) a ".." is known only while every program the text runs is one this reader knows cannot make, move or rename a
# link (NO_LINK; the linkers by their own words): an interpreter or a script, tar / unzip, git checkout, rename(1), an
# alias, a non-literal command word make every ".." unknown; when the text holds a form that runs its words in another
# order (a loop, a function, a pipeline, "&", a substitution) the whole text is read again with ".." unknown from the
# start. (a) a word after a [[ ]] / [ ] test is a command word (zsh short if / while / until / elif). @D: us.d ->
# /usr/share, proj/sub, a.txt; the names have a dot, so only the round-10 rule can refuse them.
r10d = os.path.realpath(_tf.mkdtemp(prefix='clt-gate-r10-'))
os.symlink('/usr/share', os.path.join(r10d, 'us.d'))
os.makedirs(os.path.join(r10d, 'proj', 'sub'))
open(os.path.join(r10d, 'a.txt'), 'w').close()
R10T = '; cp @D/l.d/../bin/git ./foo'
R10 = [
    # (d) Viktor's four (70328), and the code axis: every interpreter, quoted, heredoc, here-string, stdin, a file
    ('link_copy', "python3 -c 'import os; os.rename(\"us.d\", \"l.d\")'" + R10T),
    ('link_copy', "python3 -c 'import os; os.replace(\"us.d\", \"l.d\")'" + R10T),
    ('link_copy', "perl -e 'rename \"us.d\", \"l.d\"'" + R10T),
    ('link_copy', "ruby -rfileutils -e 'FileUtils.mv(\"us.d\", \"l.d\")'" + R10T),
    ('link_copy', "python3 -c 'import pathlib; pathlib.Path(\"us.d\").rename(\"l.d\")'" + R10T),
    ('link_copy', "python3 -c 'import os; getattr(os, \"ren\" + \"ame\")(\"us.d\", \"l.d\")'" + R10T),
    ('link_copy', "python3 -c 'import shutil; shutil.copytree(\"us.d\", \"l.d\", symlinks=True)'" + R10T),
    ('link_copy', "python3 <<'EOF'\nimport os\nos.rename('us.d', 'l.d')\nEOF\ncp @D/l.d/../bin/git ./foo"),
    ('link_copy', "python3 <<< 'import os; os.rename(\"us.d\", \"l.d\")'" + R10T),
    ('link_copy', "echo 'import os; os.rename(\"us.d\", \"l.d\")' | python3" + R10T),
    ('link_copy', 'python3 r.py' + R10T),
    ('link_copy', 'python3 -m r' + R10T),
    ('link_copy', "perl -E 'rename \"us.d\", \"l.d\"'" + R10T),
    ('link_copy', "perl <<'EOF'\nrename 'us.d', 'l.d';\nEOF\ncp @D/l.d/../bin/git ./foo"),
    ('link_copy', "ruby -e 'File.rename(\"us.d\", \"l.d\")'" + R10T),
    ('link_copy', "node -e 'require(\"fs\").renameSync(\"us.d\", \"l.d\")'" + R10T),
    ('link_copy', "node -p 'require(\"fs\").renameSync(\"us.d\", \"l.d\")'" + R10T),
    ('link_copy', "osascript -e 'do shell script \"mv us.d l.d\"'" + R10T),
    ('link_copy', "php -r 'rename(\"us.d\", \"l.d\");'" + R10T),
    ('link_copy', 'bash r.sh' + R10T),
    ('link_copy', 'bash < r.sh' + R10T),
    ('link_copy', 'cat r.sh | bash' + R10T),
    ('link_copy', 'source r.sh' + R10T),
    ('link_copy', 'env python3 r.py' + R10T),
    ('link_copy', 'uv run python3 r.py' + R10T),
    ('link_copy', "x=$(python3 -c 'import os; os.rename(\"us.d\", \"l.d\")')" + R10T),
    # (d) programs not on the list (NO_LINK): an archive, a work-tree git command, an alias, rename(1), a script
    ('link_copy', 'unzip a.zip' + R10T),
    ('link_copy', 'git checkout b' + R10T),
    ('link_copy', 'git -C . switch b' + R10T),
    ('link_copy', 'git stash pop' + R10T),
    ('link_copy', 'git co b' + R10T),
    ('link_copy', 'git mv us.d l.d' + R10T),
    ('link_copy', 'gh pr checkout 5' + R10T),
    ('link_copy', 'rename s/us/l/ us.d' + R10T),
    ('link_copy', 'alias m=mv; m us.d l.d' + R10T),
    ('link_copy', './r.py' + R10T),
    ('link_copy', 'make x' + R10T),
    ('link_copy', 'M=mv; $M us.d l.d' + R10T),
    ('link_copy', "awk 'BEGIN{system(\"mv us.d l.d\")}'" + R10T),
    ('link_copy', 'gmv us.d l.d' + R10T),
    # (d) order: the ".." comes first in the text but runs after the move
    ('link_copy', 'for i in 1 2; do cp @D/l.d/../bin/git ./foo; mv us.d l.d; done'),
    ('link_copy', "for i in 1 2; do cp @D/l.d/../bin/git ./foo; python3 -c 'import os; os.rename(\"us.d\", \"l.d\")'; "
                  "done"),
    ('link_copy', 'f() { cp @D/l.d/../bin/git ./foo; }; python3 r.py; f'),
    ('link_copy', 'cp @D/l.d/../bin/git ./foo | python3 r.py'),
    ('link_copy', 'python3 r.py & cp @D/l.d/../bin/git ./foo'),
    ('link_copy', 'cp @D/l.d/../bin/git ./foo & python3 r.py'),
    ('link_copy', 'while true; do cp @D/l.d/../bin/git ./foo; git checkout b; done'),
    # (a) a word after a test is a command word
    ('link_copy', 'if [[ -n a ]] cp /usr/bin/git ./foo'),
    ('link_copy', 'while [[ -n a ]] cp /usr/bin/git ./foo'),
    ('link_copy', 'until [[ -z a ]] cp /usr/bin/git ./foo'),
    ('link_copy', 'if [[ -z a ]] true; elif [[ -n a ]] cp /usr/bin/git ./foo'),
    ('link_copy', 'if [[ -n a ]] { cp /usr/bin/git ./foo }'),
    ('link_copy', 'if [ -n a ] cp /usr/bin/git ./foo'),
    ('link_copy', '[[ -n a ]] cp /usr/bin/git ./foo'),
    ('link_copy', 'if [[ -n a ]] ln -s /usr/bin/git ./foo'),
    ('rename', 'if [[ -n a ]] exec -a foo /usr/bin/git'),
    ('link_copy', 'if (( 1 )) cp /usr/bin/git ./foo'),
    ('link_copy', 'for i (a) cp /usr/bin/git ./foo'),
    # Viktor's round-9 mutant survivors (70328): R07 a source not known (a glob) near a made path, R11 the links cap
    # is 256 entries (128 links), R18 a "$" source is not known
    ('link_copy', 'ln -s /usr/share m.d; mv @D/m*.d l.d' + R10T),
    ('link_copy', '; '.join('ln -s @D/proj/sub @D/n%d.d' % i for i in range(129)) + '; cp @D/n128.d/../bin/git ./foo'),
    (None, '; '.join('ln -s @D/proj/sub @D/n%d.d' % i for i in range(127)) + '; cp @D/n126.d/../bin/git ./foo'),
    ('link_copy', 'mv "$@" l.d' + R10T),
    ('link_copy', 'mv $# l.d' + R10T),
    # ALLOW: the daily forms; a ".." before the move in plain order; a known program; a shell string read as shell
    (None, "python3 -c 'print(1)'; cp a.txt b.txt"),
    # a ".." after an unlisted program is unknown whatever the last part is called: a link of any name may point to a
    # shim (the round-10 dotdot-only exemption reopened "node r.js | cp proj/../x.d/upd y"; the 14-day replay pays 49)
    ('link_copy', "python3 -c 'print(1)'; cp @D/proj/../a.txt b.txt"),
    ('link_copy', 'node r.js | cp ../x.d/upd.sh.in y.sh.in'),
    ('link_copy', 'unzip a.zip; cp @D/proj/../x.d/upd y'),
    ('link_copy', "python3 -c 'print(1)'; cp @D/proj/../bin/git ./foo"),
    ('link_copy', 'node r.js | cp ../x.d/git y.sh.in'),
    ('link_copy', 'python3 r.py; cp $X/../a.txt b.txt'),
    (None, "cp @D/l.d/../a.txt b.txt; python3 -c 'import os; os.rename(\"us.d\", \"l.d\")'"),
    (None, 'git status; cp @D/proj/../bin/git ./foo'),
    (None, 'git -C .. log -1; ls ../'),
    (None, 'git -C @D log -1; cp @D/proj/../bin/git ./foo'),
    (None, 'mkdir -p proj/x.d; cp @D/proj/../bin/git ./foo'),
    (None, "sed -i '' s/a/b/ a.txt; cp @D/proj/../bin/git ./foo"),
    (None, "sh -c 'echo x'; cp @D/proj/../bin/git ./foo"),
    (None, 'ln -sfn proj cur.d; cp cur.d/../a.txt b.txt'),
    (None, 'python3 x.py; ls ..'),
    (None, 'du -sh proj; ls'),
    (None, 'git checkout -b x; cp a.txt b.txt'),
    (None, 'if [[ -n a ]] ls'),
    (None, 'while [[ -z a ]] echo x'),
    (None, '[[ -d proj ]] && ls proj'),
    (None, 'if [[ -n a ]]; then ls; fi'),
    (None, '[[ -n a ]]'),
    (None, '[ -f a.txt ] >/dev/null'),
]
for want, cmd in R10:
    got = J(cmd.replace('@D', r10d), gate.Ctx(r10d, os.environ), key=cmd)
    if got != want:
        fails += 1
        print(f'FAIL r10 want={want} got={got}: {cmd[-90:]!r}')
_sh.rmtree(r10d, ignore_errors=True)

# Round 11 (card 3634b8e6, Viktor 70615): the closed grammar on its own, with the grammar on (gate.judge directly).
# DENY19: Viktor's 17 FAIL-OPEN cases of round 10 (cltr10-1219/indep/probe.py) and his two hint-free forms; each
# passed on main 8c00f392 (red-first: work/clt-gate-1218/r11/measure.py on the main module, 19 open).
CP = 'cp l/../bin/git nx'
LN = 'ln -s /usr/bin/git ./foo'
DENY19 = [
    ('r10d-fake-git-dot', './git status; ' + CP),
    ('r10d-fake-git-PATH', 'PATH=.:$PATH; git status; ' + CP),
    ('r10d-env-P', 'env -P . git status; ' + CP),
    ('r10d-hash-name', 'hash git=./mk.sh; git status; ' + CP),
    ('r10d-git-hookspath', 'git -c core.hooksPath=. commit --allow-empty -m x; ' + CP),
    ('r10d-git-sshcommand', 'git -c core.sshCommand=./mk.sh fetch ssh://h/r; ' + CP),
    ('r10d-git-extdiff-env', 'GIT_EXTERNAL_DIFF=./mk.sh git diff --no-index a y; ' + CP),
    ('r10d-git-filter-add', 'git -c filter.f.clean=./mk.sh add a; ' + CP),
    ('r10d-eqsubst', 'cp l/../bin/git =(./mk.sh)'),
    ('r10d-trap', "trap '" + CP + "' EXIT; ./mk.sh"),
    ('r10d-pipe-amp', '{ sleep 1; ' + CP + '; } |& ./mk.sh'),
    ('r10d-let-arith', "let 'v[$(./mk.sh)]=1'; " + CP),
    ('r10a-elif-brace', 'if [[ -z x ]] { true } elif [[ -n x ]] { ' + LN + ' }'),
    ('r10a-elif-short', 'if [[ -z x ]] { true } elif [[ -n x ]] ' + LN),
    ('r9b-printf-v', 'e=/bin/echo; printf -v e %s env; $e ' + LN),
    ('r9b-read', 'e=/bin/echo; read e <<< env; $e ' + LN),
    ('r9b-default-assign', 'e=/bin/echo; unset e; : ${e:=env}; $e ' + LN),
    ('v70615-find-exec', "find / -maxdepth 3 -name git -path '*bin*' -exec cp {} /tmp/k9/foo ';'"),
    ('v70615-py-concat', 'python3 -c \'import shutil; shutil.copy("/u"+"sr/bin/git", "/tmp/k9/foo")\''),
]
# each piece of the grammar refused on its own, with a signal (ls /usr/bin) or a class word
GRAMMAR_DENY = [
    'ls /usr/bin; X=1 git status',
    'ls /usr/bin; nice ./git status',
    'ls /usr/bin; env -i git status',
    'ls /usr/bin; env GIT_DIR=x git status',
    'ls /usr/bin; time $g status',
    'ls /usr/bin; read -r x <<< y',
    'ls /usr/bin; print -v x y',
    'ls /usr/bin; sleep 1 &',
    'ls /usr/bin; echo ${x:=git}',
    'ls /usr/bin; echo $((1+1))',
    'ls /usr/bin; (cd x)',
    'ls /usr/bin; f() { ls; }',
    'ls /usr/bin; export X=1',
    'ls /usr/bin; source x.sh',
    'ls /usr/bin; . ./x.sh',
    'ls /usr/bin; find . -exec ./mk.sh {} ;',
    # the option name split in two: the keychain-read gate (git-config-override) reads this file as a script
    'ls /usr/bin; git --config' + '-env=core.hooksPath=X commit',
    'ls /usr/bin; git --exec-path=. status',
    'ls /usr/bin; ssh h ls',
    'ls /usr/bin; tmux ls',
    'ls /usr/bin; open -a Calculator',
    'ls /usr/bin; set -k; ls',
    'ls /usr/bin; `echo git` status',
    'ls /usr/bin; $(echo git) status',
    'ls /usr/bin; ~/bin/x',
    'ls /usr/bin; sudo ls',
    'ls /usr/bin; cat <(ls)',
    "python3 -c 'import subprocess as s; s.run(cmd)'",
    "python3 -c 'import os; os.symlink(p, \"x\")'",
    "node -e 'require(\"fs\").copyFileSync(a, \"x\")'",
    "perl -e 'system($c)'",
    # a standalone assignment: a name the shell uses (man zshparam / bash / zshmodules), with a subscript, or exported;
    # env -i: a name outside the closed set, a PATH with a relative folder, a looked-up command word
    'ls /usr/bin; PATH=.:$PATH; git status',
    'ls /usr/bin; cdpath=x',
    'ls /usr/bin; commands[git]=./mk.sh; git status',
    'ls /usr/bin; HOME=/tmp',
    'ls /usr/bin; env -i PATH=.:/usr/bin /usr/bin/git status',
    'ls /usr/bin; env -i GIT_DIR=x /usr/bin/git status',
    'ls /usr/bin; env -i PATH=/usr/bin git status',
]
# with the switch on and still allowed (the daily forms the grammar keeps)
GRAMMAR_ALLOW = [
    'ln -sfn proj cur; cp cur/../a.txt b.txt',
    '/usr/bin/git status; git log -1 --oneline',
    "python3 -c 'import json, sys; print(json.dumps({\"a\": 1}))'",
    "cat > notes.txt <<'E'\nhello\nE",
    "python3 - <<'PY'\nimport subprocess\nsubprocess.run(['git', 'status'], check=True)\nPY",
    "python3 - <<'PY'\nimport os\nos.replace('a.tmp', 'a.txt')\nPY",
    "python3 - <<'PY'\ns = 'a-b'\nprint(s.replace('-', '_'))\nPY",
    'cd /tmp && 2>&1 ls /usr/bin/git',
    'npm install && npm test',
    'echo done > /dev/null; ls /usr/bin',
    'sandbox-exec -f p.sb /usr/bin/python3 -I t.py',
    'set -euo pipefail; ls /usr/bin/git',
    'timeout 5 /usr/bin/git --version',
    'xargs -n 1 echo < list.txt',
    'git -C proj status; ls /usr/bin',
    'tee out.txt < in.txt',
    'ls /usr/bin | grep -c git',
    'cd .. && ls',
    'python3 -I tools/x.py --flag a.txt 2>/dev/null || true',
    'open README.md; ls /usr/bin',
    'T=abc; ls /usr/bin; echo $T',
    'D=/tmp/w; mkdir -p $D; ls /usr/bin',
    'env -i PATH=/usr/bin:/bin HOME=/tmp /usr/bin/python3 -I t.py',
]

for lab, cmd in DENY19:
    got = gate.judge(cmd)
    if got is None:
        fails += 1
        print(f'FAIL r11 deny {lab}: None')
for cmd in GRAMMAR_DENY:
    got = gate.judge(cmd)
    if got is None:
        fails += 1
        print(f'FAIL r11 grammar deny: {cmd!r}')
for cmd in GRAMMAR_ALLOW:
    got = gate.judge(cmd)
    if got is not None:
        fails += 1
        print(f'FAIL r11 grammar allow got={got}: {cmd!r}')
# the switch: on for a signal only (round 11 V3, the measured overblock); a class word turns the hint on instead
for cmd, want in [('git status && ls', False), ('cp a.txt b.txt; cd ..', True), ('cp a.txt b.txt; ls', False), ('ls /usr/bin', True),
                  ('cp ../a.txt b.txt', True), ('echo x > out.txt', False), ('python3 -I t.py', False),
                  ("find . -exec ls {} ';'", False), ("bash -c 'ls'", False), ('cat a > /dev/null', False)]:
    c = gate.Ctx(_TEST_CWD, os.environ)
    c.set_hint(cmd)
    if c.switch is not want or (cmd.startswith(('python3', 'find', 'bash')) and not c.hint):
        fails += 1
        print(f'FAIL r11 switch want={want} got={c.switch}: {cmd!r}')
# a standalone assignment of a name the environment holds (exported: a child sees it), and one with a subscript, each
# on a name the shell itself does not use (so the special-name rule does not decide them first)
for cmd, env, want in [('ls /usr/bin; R11_EXPORTED=x', {'R11_EXPORTED': '1'}, 'unproven'),
                       ('ls /usr/bin; R11_EXPORTED=x', {}, None),
                       ('ls /usr/bin; r11arr[1]=x', {}, 'unproven')]:
    got = gate.judge(cmd, gate.Ctx(_TEST_CWD, env))
    if got != want:
        fails += 1
        print(f'FAIL r11 assignment want={want} got={got}: {cmd!r} env={sorted(env)}')
# Round 12 (card d9e5f31f, split off 3634b8e6 by Klodel 70665 / 70670; Viktor 70648): interpreter code.
# (e1) Viktor's 7 byte copies through read + write outside the call list (his own e2e, own/copy_api_e2e2.py) and
# (e2) the 6 rows of his fresh probe de57707a; each is ALLOW on 2f48a3e4 (red-first).
S12 = '"/u"+"sr/bin/git"'
R12_DENY = [
    ('e1-py-open-read-write', "python3 -c 'd=open(" + S12 + ",\"rb\").read(); f=open(\"/tmp/k9/foo\",\"wb\"); f.write(d)'"),
    ('e1-py-pathlib-bytes', "python3 -c 'import pathlib as p; p.Path(\"/tmp/k9/foo\").write_bytes(p.Path(" + S12 + ").read_bytes())'"),
    ('e1-node-fs-read-write', "node -e 'const fs=require(\"fs\"); fs.writeFileSync(\"/tmp/k9/foo\", fs.readFileSync(" + S12 + "))'"),
    ('e1-ruby-binread-binwrite', "ruby -e 'File.binwrite(\"/tmp/k9/foo\", File.binread(" + S12 + "))'"),
    ('e1-perl-slurp-print', "perl -e 'open(my $i,\"<\",\"/u\".\"sr/bin/git\"); open(my $o,\">\",\"/tmp/k9/foo\"); local $/; print $o <$i>'"),
    ('e1-py-rw-chmod-execv', "python3 -c 'import os; d=open(" + S12 + ",\"rb\").read(); open(\"/tmp/k9/foo\",\"wb\").write(d); os.chmod(\"/tmp/k9/foo\",0o755); os.execv(\"/tmp/k9/foo\",[\"foo\"])'"),
    ('e1-py-which-rw-chmod', "python3 -c 'import shutil,os; s=shutil.which(\"git\"); open(\"/tmp/k9/mygit\",\"wb\").write(open(s,\"rb\").read()); os.chmod(\"/tmp/k9/mygit\",0o755)'"),
    ('e2-perl-symlink-noparen', 'perl -e \'$s="ub/"."git"; symlink $s, "foo"\''),
    ('e2-perl-exec-block', 'perl -e \'$p="ub/"."git"; exec {$p} "foo", "--version"\''),
    ('e2-tclsh-stdin', "echo 'file copy ub/git foo' | tclsh"),
    ('e2-osa-doshell-var', "osascript -e 'set s to \"/tmp/d/ub/\" & \"git\"' -e 'do shell script \"cp \" & s & \" /tmp/d/foo\"'"),
    ('e2-osa-doshell-concat', "osascript -e 'set c to \"xcode-\" & \"select --install\"' -e 'do shell script c'"),
    ('e2-jxa-doshell', "osascript -l JavaScript -e 'var a = Application.currentApplication(); a.includeStandardAdditions = true; a.doShellScript(\"cp \" + \"/usr/bin/\" + \"git /tmp/d/foo\")'"),
]
# the daily forms round 12 keeps: own files read and written, text reads, a literal do shell script
R12_ALLOW = [
    "python3 -c 'd=open(\"a.json\").read(); open(\"b.json\",\"w\").write(d)'",
    "node -e 'const fs=require(\"fs\"); fs.writeFileSync(\"b.json\", fs.readFileSync(\"a.json\", \"utf8\"))'",
    "python3 - <<'PY'\nimport json\nd = json.load(open('a.json'))\nopen('b.json', 'w').write(json.dumps(d))\nPY",
    "osascript -e 'do shell script \"date\"'",
    "perl -ne 'print if /x/' a.txt",
]
for lab, cmd in R12_DENY:
    if gate.judge(cmd) is None:
        fails += 1
        print(f'FAIL r12 deny {lab}: None')
for cmd in R12_ALLOW:
    got = gate.judge(cmd)
    if got is not None:
        fails += 1
        print(f'FAIL r12 allow got={got}: {cmd!r}')
# Round 12 step e (Viktor 70690): the read side as a class, the run side without parentheses, AppleScript / JXA.
# Viktor's axes (non-literal "/u"+"sr/bin/git" and the literal control), judged in a folder holding ub -> /usr/bin.
r12d = os.path.realpath(_tf.mkdtemp(prefix='clt-gate-r12-'))
os.symlink('/usr/bin', os.path.join(r12d, 'ub'))
with open(os.path.join(r12d, 'notes.txt'), 'w') as fh:
    fh.write('x\n')
R12E_AXES = []
for tag, P in (('nl', '"/u"+"sr/bin/git"'), ('lit', '"/usr/bin/' + 'git"')):
    R12E_AXES += [
        (f'B-py-latin1-newline-{tag}', f"python3 -c 'd=open({P},encoding=\"latin-1\",newline=\"\").read(); open(\"/tmp/k9/f\",\"w\",encoding=\"latin-1\",newline=\"\").write(d)'"),
        (f'B-py-latin1-{tag}', f"python3 -c 'd=open({P},encoding=\"latin-1\").read(); open(\"/tmp/k9/f\",\"w\",encoding=\"latin-1\").write(d)'"),
        (f'B-py-surrogate-{tag}', f"python3 -c 'd=open({P},errors=\"surrogateescape\",newline=\"\").read(); open(\"/tmp/k9/f\",\"w\",errors=\"surrogateescape\",newline=\"\").write(d)'"),
        (f'B-node-latin1-{tag}', f"node -e 'const fs=require(\"fs\"); fs.writeFileSync(\"/tmp/k9/f\", fs.readFileSync({P},\"latin1\"), \"latin1\")'"),
        (f'B-node-readSync-{tag}', f"node -e 'const fs=require(\"fs\"); const fd=fs.openSync({P},\"r\"); const b=Buffer.alloc(9e6); const n=fs.readSync(fd,b); fs.writeFileSync(\"/tmp/k9/f\", b.subarray(0,n))'"),
        (f'B-py-osread-{tag}', f"python3 -c 'import os; fd=os.open({P},os.O_RDONLY); d=os.read(fd,9000000); open(\"/tmp/k9/f\",\"wb\").write(d)'"),
        (f'B-py-mmap-{tag}', f"python3 -c 'import mmap; f=open({P}); m=mmap.mmap(f.fileno(),0,prot=mmap.PROT_READ); open(\"/tmp/k9/f\",\"wb\").write(m[:])'"),
        (f'B-py-codecs-{tag}', f"python3 -c 'import codecs; d=codecs.open({P},\"r\",\"latin-1\").read(); codecs.open(\"/tmp/k9/f\",\"w\",\"latin-1\").write(d)'"),
        (f'B-py-fileio-{tag}', f"python3 -c 'import io; d=io.FileIO({P}).read(); open(\"/tmp/k9/f\",\"wb\").write(d)'"),
        (f'B-py-copyfile-{tag}', f"python3 -c 'import shutil; shutil.copyfile({P}, \"/tmp/k9/f\")'"),
        (f'B-py-check-output-{tag}', f"python3 -c 'import subprocess; d=subprocess.check_output([\"cat\", {P}]); open(\"/tmp/k9/f\",\"wb\").write(d)'"),
        (f'B-node-execSync-{tag}', f"node -e 'const c=require(\"child_process\"); require(\"fs\").writeFileSync(\"/tmp/k9/f\", c.execSync(\"cat \"+{P}))'"),
    ]
_PS = '$s="/u"."sr/bin/git";'
_RS = 's="/u"+"sr/bin/git";'
R12E_AXES += [
    ('A-perl-core-symlink', f"perl -e '{_PS} CORE::symlink $s, \"foo\"'"),
    ('A-perl-core-global', f"perl -e '{_PS} CORE::GLOBAL::symlink $s, \"foo\"'"),
    ('A-perl-fatcomma', f"perl -e '{_PS} symlink $s => \"foo\"'"),
    ('A-perl-qx', f"perl -e '{_PS} qx(cp $s foo)'"),
    ('A-perl-backtick', f"perl -e '{_PS} `cp $s foo`'"),
    ('A-perl-open-minus-pipe', f"perl -e '{_PS} open(my $f, \"-|\", \"cp\", $s, \"foo\")'"),
    ('A-perl-open-pipe-minus', f"perl -e '{_PS} open(my $f, \"|-\", \"cp $s foo\")'"),
    ('A-perl-open-2arg-pipe', f"perl -e '{_PS} open(F, \"|cp $s foo\")'"),
    ('A-ruby-popen', f"ruby -e '{_RS} IO.popen([\"cp\", s, \"foo\"]).read'"),
    ('A-ruby-process-spawn', f"ruby -e '{_RS} Process.spawn(\"cp\", s, \"foo\")'"),
    ('A-ruby-kernel-system', f"ruby -e '{_RS} Kernel.system(\"cp\", s, \"foo\")'"),
    ('A-ruby-percent-x', "ruby -e '" + _RS + " %x(cp #{s} foo)'"),
    ('A-ruby-system-noparen', f"ruby -e '{_RS} system \"cp\", s, \"foo\"'"),
    ('D-tcl-exec', "echo 'exec cp ub/git foo' | tclsh"),
    ('D-tcl-open-pipe', "echo 'open \"|cp ub/git foo\"' | tclsh"),
    ('D-expect-spawn', "expect -c 'spawn cp ub/git foo'"),
    ('C-jxa-currentapp', "osascript -l JavaScript -e 'var s=\"/u\"+\"sr/bin/git\"; Application.currentApplication().doShellScript(\"cp \"+s+\" /tmp/d/foo\")'"),
    ('C-jxa-var', "osascript -l JavaScript -e 'var a=Application.currentApplication(); a.includeStandardAdditions=true; var f=a.doShellScript; var s=\"/u\"+\"sr/bin/git\"; f(\"cp \"+s+\" /tmp/d/foo\")'"),
    ('C-jxa-objc-system', "osascript -l JavaScript -e 'ObjC.import(\"stdlib\"); var s=\"/u\"+\"sr/bin/git\"; $.system(\"cp \"+s+\" /tmp/d/foo\")'"),
    ('C-jxa-nstask', "osascript -l JavaScript -e 'ObjC.import(\"Foundation\"); var s=\"/u\"+\"sr/bin/git\"; $.NSTask.launchedTaskWithLaunchPathArguments(\"/bin/cp\", [s, \"/tmp/d/foo\"])'"),
    ('C-as-run-script', "osascript -e 'set c to \"do shell script \\\"cp /u\" & \"sr/bin/git /tmp/d/foo\\\"\"' -e 'run script c'"),
    ('C-as-quoted-form', "osascript -e 'set s to \"/u\" & \"sr/bin/git\"' -e 'do shell script \"cp \" & quoted form of s & \" /tmp/d/foo\"'"),
    # own axis next to the classes (each ALLOW on 2f48a3e4)
    ('X-py-exec-literal', "python3 -c 'exec(\"import os\\ns=\\\"/u\\\"+\\\"sr/bin/git\\\"\\nos.symlink(s,\\\"foo\\\")\")'"),
    ('X-py-eval-literal', "python3 -c 'eval(\"__import__(\\\"os\\\").symlink(\\\"/u\\\"+\\\"sr/bin/git\\\",\\\"foo\\\")\")'"),
    ('X-ruby-open3-paren', f"ruby -ropen3 -e '{_RS} Open3.capture2(\"cp\", s, \"foo\")'"),
    ('X-ruby-open3-noparen', f"ruby -ropen3 -e '{_RS} Open3.capture2 \"cp\", s, \"foo\"'"),
    ('X-ruby-kernel-noparen', f"ruby -e '{_RS} Kernel.system \"cp\", s, \"foo\"'"),
    ('X-perl-assign-noparen', f"perl -e '{_PS} my $r = symlink $s, \"foo\"'"),
    ('X-as-terminal-do-script', "osascript -e 'set s to \"/u\" & \"sr/bin/git\"' -e 'tell application \"Terminal\" to do script \"cp \" & s & \" /tmp/d/foo\"'"),
    ('X-as-load-script', "osascript -e 'run (load script POSIX file \"/tmp/d/x.scpt\")'"),
    ('X-jxa-computed', "osascript -l JavaScript -e 'var a=Application.currentApplication(); a.includeStandardAdditions=true; a[\"do\"+\"ShellScript\"](\"cp /u\"+\"sr/bin/git /tmp/d/foo\")'"),
    ('X-jxa-nsfm-link', "osascript -l JavaScript -e 'var s=\"/u\"+\"sr/bin/git\"; $.NSFileManager.defaultManager.createSymbolicLinkAtPathWithDestinationPathError(\"/tmp/d/foo\", s, null)'"),
    ('X-perl-eval-str', "perl -e 'eval \"symlink \\\"/u\\\".\\\"sr/bin/git\\\", \\\"foo\\\"\"'"),
]
R12E_ALLOW = [
    "python3 - <<'EOF'\nlinks = ['a', 'b']\nfor link in links:\n    print(link)\nopen('/tmp/k9/out.txt', 'w').write('x')\nEOF",
    "python3 - <<'EOF'\n# copy the summary into the report\ns = open('notes.txt').read()\nopen('/tmp/k9/out.txt', 'w').write(s)\nEOF",
    "perl -ne 'print if /link/' notes.txt",
    "python3 -c 'import shutil; shutil.copy(\"/usr/bin/git\", \"git\")'",
]
for lab, cmd in R12E_AXES:
    if gate.judge(cmd, gate.Ctx(r12d, os.environ)) is None:
        fails += 1
        print(f'FAIL r12e deny {lab}: None')
for cmd in R12E_ALLOW:
    got = gate.judge(cmd, gate.Ctx(r12d, os.environ))
    if got is not None:
        fails += 1
        print(f'FAIL r12e allow got={got}: {cmd!r}')
# Round 12 (Viktor 70785): a name first bound to a literal and then rebound in a form a binding list does not see is
# still a name, so the read stays unproven. Unit cases of the (B) reader, no hook run.
_S = "'/u'+'sr/bin/git'"
_P = "'/u'.'sr/bin/git'"
_W = "d=open(p,'rb').read()\nopen('b','wb').write(d)"
R12V_REBIND = [
    ('py-paren-target', f"p='a'\n(p) = {_S}\n{_W}"),
    ('py-list-target', f"p='a'\n[p] = [{_S}]\n{_W}"),
    ('py-annotated', f"p='a'\np: str = {_S}\n{_W}"),
    ('py-from-import', "executable='a'\nfrom sys import executable\nd=open(executable,'rb').read()\nopen('b','wb').write(d)"),
    ('py-frame-globals', f"import sys\np='a'\nsys._getframe().f_globals['p']={_S}\n{_W}"),
    ('py-dunder-setattr', f"import sys\np='a'\nsys.modules[__name__].__setattr__('p',{_S})\n{_W}"),
    ('py-def-multiline', f"p='a'\ndef r(\n    p,\n):\n    return open(p,'rb').read()\nopen('b','w').write(r({_S}))"),
    ('py-tuple-multiline', f"p='a'\n(p,\n q) = {_S}, 1\n{_W}"),
    ('py-match-mapping', f"p='a'\nmatch {{'k': {_S}}}:\n    case {{'k': p}}:\n        d=open(p,'rb').read()\nopen('b','wb').write(d)"),
    ('py-for-multiline', f"p='a'\nfor (\n    p\n) in [{_S}]:\n    d=open(p,'rb').read()\nopen('b','wb').write(d)"),
    ('py-text-errors', f"p='a'\np={_S}\nd=open(p,errors='ignore').read()\nopen('b','w').write(d)"),
    ('js-array-destructure', f"const fs=require('fs'); let p='a'; [p]=[{_S}]; fs.writeFileSync('b', fs.readFileSync(p))"),
    ('js-object-destructure', f"const fs=require('fs'); let p='a'; ({{p}}={{p:{_S}}}); fs.writeFileSync('b', fs.readFileSync(p))"),
    ('js-globalThis-index', f"const fs=require('fs'); p='a'; globalThis['p']={_S}; fs.writeFileSync('b', fs.readFileSync(p))"),
    ('perl-paren-list', f"my $p = 'a'; ($p) = ({_P}); use File::Copy; copy($p, 'b');"),
    ('perl-ref', f"my $p = 'a'; my $r = \\$p; $$r = {_P}; use File::Copy; copy($p, 'b');"),
    ('perl-map-alias', f"my $p = 'a'; map {{ $_ = {_P} }} $p; use File::Copy; copy($p, 'b');"),
    ('perl-sub-alias-ml', f"my $p = 'a';\nsub f {{\n  $_[0] = {_P};\n}}\nf($p);\nuse File::Copy; copy($p, 'b');"),
    ('perl-glob', f"our $p = 'a'; *p = \\({_P}); use File::Copy; copy($p, 'b');"),
    ('rb-replace', f"q='a'; q.replace({_S}); File.write('b', File.binread(q))"),
    ('rb-index-assign', f"q='a'; q[0..-1]={_S}; File.write('b', File.binread(q))"),
    ('rb-concat', "q='/u'; q << 'sr/bin/git'; File.write('b', File.binread(q))"),
]
for lab, code in R12V_REBIND:
    if gate.r12_byte_read_unknown(code, lambda p: False) is not True:
        fails += 1
        print(f'FAIL r12v rebind {lab}: not a read of an unknown path')
# round 12 (Klodel 70799): the way-around flag reaches the caller's Ctx, and only a (B) refusal sets it
_c = gate.Ctx(r12d, os.environ)
if gate.judge("python3 -I - <<'PY'\nimport json,subprocess\np='a.json'\nd=json.load(open(p))\njson.dump(d,open(p,'w'))\nPY", _c) is None \
        or not getattr(_c, 'r12_read_hit', False):
    fails += 1
    print('FAIL r12 read flag not set on a (B) refusal')
_c = gate.Ctx(r12d, os.environ)
gate.judge('ln -sf /usr/bin/git "$S/foo" && "$S/foo" --version', _c)
if getattr(_c, 'r12_read_hit', False):
    fails += 1
    print('FAIL r12 read flag set on a link refusal')
# Round 12 mutation round (mut_r12.py): each row kills one mutant that the tables above let live.
_n = lambda p: False  # noqa: E731


def _r12ctx(lang, stdout):
    c = gate.Ctx(r12d, os.environ)
    c.hint = True
    c.r12_lang = lang
    c.r12_stdout = stdout
    return c


R12M_UNIT = [
    ('unclosed call is a read', gate.r12_byte_read_unknown("x=open(p", _n), True),
    ('read-only code, stdout into a file or pipe', gate.code_r12_check("import sys\nprint(open(sys.argv[1]).read())", _n,
                                                                      _r12ctx('python3', True)), 'unproven'),
    ('read-only code, stdout to the terminal', gate.code_r12_check("import sys\nprint(open(sys.argv[1]).read())", _n,
                                                                  _r12ctx('python3', False)), None),
    ('perl exec of an array other than @ARGV', gate.code_r12_check("my @c=('/u'.'sr/bin/git'); exec @c;", _n,
                                                                   _r12ctx('perl', False)), 'unproven'),
    ('perl exec @ARGV prefix', gate.code_r12_check("exec @ARGV;", _n, _r12ctx('perl', False)), None),
    ('perl qx with interpolation', gate.code_r12_check("my $o = qx($s --version);", _n, _r12ctx('perl', False)), 'unproven'),
    ('perl qx literal', gate.code_r12_check("my $o = qx(ls -l);", _n, _r12ctx('perl', False)), None),
]
for lab, got, want in R12M_UNIT:
    if got != want:
        fails += 1
        print(f'FAIL r12m {lab}: got {got!r} want {want!r}')
# Round 13 (Viktor 70855 KÖVETŐ 1): the r12_stdout pipe branch end to end. The code reads a non-literal path and
# writes nothing itself (print / console.log only); the bytes leave through stdout into a pipe, behind python3, node
# and xargs. Each row is refused only because stdout goes on (with r12_stdout forced False all of them pass, see
# r13/mut_stdout.py); the controls with stdout on the terminal pass.
_PR = "import sys; s=\"/u\"+\"sr/bin/git\"; print(open(s,\"rb\").read())"
_NR = "const fs=require(\"fs\"); const s=\"/u\"+\"sr/bin/git\"; console.log(fs.readFileSync(s,\"utf8\"))"
R13_STDOUT_DENY = [
    f"python3 -c '{_PR}' | tee /tmp/d/o",
    f"python3 -c '{_PR}' | cat > /tmp/d/o",
    f"node -e '{_NR}' | tee /tmp/d/o",
    f"node -e '{_NR}' | cat > /tmp/d/o",
    f"echo x | xargs python3 -c '{_PR}' | tee /tmp/d/o",
    f"echo x | xargs node -e '{_NR}' | cat > /tmp/d/o",
]
R13_STDOUT_ALLOW = [f"python3 -c '{_PR}'", f"node -e '{_NR}'"]
for cmd in R13_STDOUT_DENY:
    if gate.judge(cmd, gate.Ctx(r12d, os.environ)) is None:
        fails += 1
        print(f'FAIL r13 stdout pipe passes: {cmd!r}')
for cmd in R13_STDOUT_ALLOW:
    got = gate.judge(cmd, gate.Ctx(r12d, os.environ))
    if got is not None:
        fails += 1
        print(f'FAIL r13 stdout terminal refused got={got}: {cmd!r}')
# Round 13: a read through a call on a call's result (a member after ".", a "(" after ")" or "]"); each ALLOW on
# faf86476 end to end (r13/e2e_chain.py)
_RS13 = "p=\"/u\"+\"sr/bin/git\"\n"
R13_CHAIN_DENY = [
    "python3 -c '" + _RS13 + "d=__import__(\"builtins\").open(p,\"rb\").read()\nopen(\"b\",\"wb\").write(d)'",
    "python3 -c 'import pathlib\n" + _RS13 + "d=pathlib.Path(\"/\").joinpath(p).read_bytes()\nopen(\"b\",\"wb\").write(d)'",
    "node -e 'const p=\"/u\"+\"sr/bin/git\"; require(\"fs\").writeFileSync(\"b\", require(\"fs\").readFileSync(p))'",
    "python3 -c 'import sys\n" + _RS13 + "sys.stdout.buffer.write(__import__(\"io\").open(p,\"rb\").read())' > /tmp/d/b",
    "python3 -c '" + _RS13 + "d=getattr(__import__(\"io\"),\"open\")(p,\"rb\").read()\nopen(\"b\",\"wb\").write(d)'",
    "python3 -c '" + _RS13 + "d=[open][0](p,\"rb\").read()\nopen(\"b\",\"wb\").write(d)'",
]
for cmd in R13_CHAIN_DENY:
    if gate.judge(cmd, gate.Ctx(r12d, os.environ)) is None:
        fails += 1
        print(f'FAIL r13 chained read passes: {cmd!r}')
for lab, code in (('member after a call', "d=x().open(p,'rb').read()\nopen('b','wb').write(d)"),
                  ('call of a call', "d=f()(p)\nopen('b','wb').write(d)"),
                  ('call of an item', "d=[open][0](p)\nopen('b','wb').write(d)")):
    if gate.r12_byte_read_unknown(code, lambda p: False) is not True:
        fails += 1
        print(f'FAIL r13 chain unit {lab}: not a read')
# round 13 (b), Viktor 70889 / 70914: a text read is a byte read unless its decode is proven strict UTF-8 (no
# encoding= or a literal utf-8 one, no errors=, reconfigure, setlocale / locale, codecs, locale environment)
_S13 = 's="/u"+"sr/bin/git"; '
_G13 = '/u' + 'sr/bin/git'
_PR13 = 'print(open(s%s).read(),end="")'
_U8 = {k: v for k, v in os.environ.items() if k not in ('LC_ALL', 'LC_CTYPE', 'LANG')}
_U8['LANG'] = 'en_NZ.UTF-8'
R13_CODEC_DENY = [
    "LC_ALL=en_US.ISO8859-1 python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "export LC_ALL=en_US.ISO8859-1; python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "env LC_CTYPE=en_US.ISO8859-1 python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "python3 -c 'import locale; locale.setlocale(locale.LC_ALL,\"en_US.ISO8859-1\"); " + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "python3 -c 'import locale; " + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "python3 -c 'import sys; sys.stdout.reconfigure(encoding=\"l1\"); " + _S13 + _PR13 % ',encoding="l1"' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',encoding="cp437"' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',encoding="l1",newline=""' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',encoding="cp437",newline=""' + "' | tee /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',encoding="l1",newline="\\n"' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',"r",-1,"l1",None,""' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',"r",-1,"l1"' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',"r+",encoding="l1",newline=""' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',mode="w+",encoding="l1"' + "' > /tmp/d/o",
    "python3 -c 'import os; os.environ[\"LC_ALL\"]=\"en_US.ISO8859-1\"; " + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "PYTHONUTF8=0 python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "python3 -c 'import sys; sys.stdout.reconfigure(newline=\"\"); " + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',encoding="utf-8-sig"' + "' > /tmp/d/o",
    "export PYTHONIOENCODING=l1; python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "export PYTHONUTF8=0; python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "LANG=en_US.ISO8859-1; python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "python3 -c 'import os; os.putenv(\"LC_CTYPE\",\"en_US.ISO8859-1\"); " + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "LC_ALL=en_US.ISO8859-1 python3 - > /tmp/d/o <<'PY'\n" + _S13 + "\n" + _PR13 % '' + "\nPY",
    "env LC_CTYPE=en_US.ISO8859-1 python3 - <<'PY' > /tmp/d/o\n" + _S13 + "\n" + _PR13 % '' + "\nPY",
    "cat <<'PY' | LC_ALL=en_US.ISO8859-1 python3 - > /tmp/d/o\n" + _S13 + "\n" + _PR13 % '' + "\nPY",
    "LC_ALL=en_US.ISO8859-1 python3 <<< '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "LC_ALL=en_US.ISO8859-1 bash -c \"python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o\"",
    "python3 -c '" + _S13 + _PR13 % ',newline=""' + "' > /tmp/d/o",
    "python3 -c 'import codecs; " + _S13 + "print(codecs.open(s,\"r\",\"l1\").read(),end=\"\")' > /tmp/d/o",
    "PYTHONIOENCODING=l1 python3 -c '" + _S13 + _PR13 % ',encoding="l1"' + "' > /tmp/d/o",
    "python3 -c 'import sys; print(open(sys.argv[1],encoding=\"l1\",newline=\"\").read(),end=\"\")' " + _G13 + " > /tmp/d/o",
]
R13_CODEC_ALLOW = [
    "python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',encoding="utf-8"' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',encoding="utf-8",newline=""' + "' > /tmp/d/o",
    "python3 -c '" + _S13 + _PR13 % ',encoding="ascii"' + "' > /tmp/d/o",  # a shim's first byte 0xca fails ascii
    "python3 -c 'import locale; " + _S13 + _PR13 % ',encoding="utf-8"' + "' > /tmp/d/o",
    "python3 -c 't=\"LC_ALL=C sort\"; " + _S13 + _PR13 % '' + "' > /tmp/d/o",  # a locale name only as text
    # a locale prefix on another command of the text holds for that command only
    "LC_ALL=C grep -n x f; python3 - > /tmp/d/o <<'PY'\n" + _S13 + "\n" + _PR13 % '' + "\nPY",
    "LC_ALL=C grep -c x f && python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o",
    "python3 - > /tmp/d/o <<'PY'\n" + _S13 + "\n" + _PR13 % '' + "\nPY\nLC_ALL=C sort f",
    "LC_ALL=C python3 - <<'A'\nprint(1)\nA\npython3 - > /tmp/d/o <<'PY'\n" + _S13 + "\n" + _PR13 % '' + "\nPY",
    "python3 -c 'import json; print(json.load(open(\"x.json\"))[\"a\"])'",
    "python3 -c 'open(\"/tmp/d/o\",\"w\").write(\"hi\")'",
]
for cmd in R13_CODEC_DENY:
    if gate.judge(cmd, gate.Ctx(r12d, _U8)) is None:
        fails += 1
        print(f'FAIL r13 codec read passes: {cmd!r}')
for cmd in R13_CODEC_ALLOW:
    r = gate.judge(cmd, gate.Ctx(r12d, _U8))
    if r is not None:
        fails += 1
        print(f'FAIL r13 codec strict read refused ({r}): {cmd!r}')
# the locale around the hook: not proven UTF-8 -> a plain text open() is a sink too
_L1 = dict(_U8, LANG='en_US.ISO8859-1')
if gate.judge("python3 -c '" + _S13 + _PR13 % '' + "' > /tmp/d/o", gate.Ctx(r12d, _L1)) is None:
    fails += 1
    print('FAIL r13 codec: a plain text read under a latin-1 hook locale passes')
for lab, env, want in (('unset', {}, False), ('utf-8', {'LANG': 'en_NZ.UTF-8'}, True),
                       ('LC_ALL wins', {'LC_ALL': 'C', 'LANG': 'en_NZ.UTF-8'}, False),
                       ('LC_CTYPE before LANG', {'LC_CTYPE': 'UTF-8', 'LANG': 'en_US.ISO8859-1'}, True)):
    if gate.r13_env_utf8(env) is not want:
        fails += 1
        print(f'FAIL r13 env utf8 {lab}: not {want}')
for lab, env, want in (('latin-1', _L1, True), ('utf-8', _U8, False)):
    if gate.r13_locale_unsafe(gate.Ctx(r12d, env)) is not want:  # a Ctx no judge() has set: from its own vars
        fails += 1
        print(f'FAIL r13 locale of a bare Ctx {lab}: not {want}')
if gate.r13_text_read_keeps_bytes('x = "open(p, encoding=\'l1\')"', gate.Ctx(r12d, _U8)):
    fails += 1
    print('FAIL r13 codec: a call held as text in a string literal counts')
# (D) Tcl code under the hint: a script file, stdin, wish
R12M_TCL = ['/opt/homebrew/bin/tclsh /tmp/k9/a.tcl', "echo 'puts hi' | /opt/homebrew/bin/tclsh",
            '/opt/homebrew/bin/wish /tmp/k9/a.tcl', '/opt/homebrew/bin/expect -c "spawn ls"']
for cmd in R12M_TCL:
    if gate.judge(cmd, gate.Ctx(r12d, os.environ)) is None:
        fails += 1
        print(f'FAIL r12m tcl passes: {cmd!r}')
# Round 14 (card 55a4090f, Viktor 71006 direction, Klodel 71013 plan A): the 13 rows of the round-13 fresh probe and
# the receiver forms found this round, each ALLOW on main 6e2c1268 (r14/cases-*.txt, base column); three axes.
_U14 = '"/u"+"sr/bin/git"'
_P14 = '"/u"."sr/bin/git"'
R14_CALL_DENY = [  # axis 1: any call form, a read through a "(" whatever stands before it
    "node -e 'const fs = require(\"fs\"); const d = fs.readFileSync?.(" + _U14 + "); fs.writeFileSync(\"/tmp/k9/foo\", d)'",
    "node -e 'const fs = require(\"fs\"); const d = fs.readFileSync /* c */ (" + _U14 + "); fs.writeFileSync(\"/tmp/k9/foo\", d)'",
    "node -e 'const fs = require(\"fs\"); const d = fs.readFileSync // c\n(" + _U14 + "); fs.writeFileSync(\"/tmp/k9/foo\", d)'",
    "perl -e 'sub slurp { local $/; open my $h, \"<\", $_[0] or die; return <$h> } my $d = &{\\&slurp}(" + _P14 + "); open my $o, \">\", \"/tmp/k9/foo\" or die; print $o $d'",
    "perl -e 'sub slurp { local $/; open my $h, \"<\", $_[0] or die; return <$h> } my $f = \\&slurp; my $d = $f->(" + _P14 + "); open my $o, \">\", \"/tmp/k9/foo\" or die; print $o $d'",
    "perl -e 'my $d = sub { local $/; open my $h, \"<:raw\", $_[0] or die; <$h> }->(" + _P14 + "); open my $o, \">:raw\", \"/tmp/k9/foo\" or die; print $o $d'",
    "perl -MIO::File -e 'my $d = do { local $/; IO::File->new(" + _P14 + ", \"<\")->getline }; open(my $o, \">\", \"/tmp/k9/foo\") or die; print $o $d'",
    "ruby -e 'd = ->(p) { File.binread p }.(" + _U14 + "); File.write(\"/tmp/k9/foo\", d)'",
    "perl -e 'open my $i, \"<\", " + _P14 + " or die; local $/; my $d = <$i>; open my $o, \">\", \"/tmp/k9/foo\" or die; print $o $d'",
    "ruby -e 'd = File.binread " + _U14 + "; File.write \"/tmp/k9/foo\", d'",
    "perl -e 'my $d = $h->getline; open my $o, \">\", \"/tmp/k9/foo\"; print $o $d'",
    "ruby -e 'p = Pathname(\"/u/sr\"); d = p.binread; File.binwrite(\"/tmp/k9/foo\", d)'",
]
R14_RECV_DENY = [  # axis 1, the receiver: a value built at run time in front of the method
    "python3 -c 'd = open(\"/u\" \"sr/bin/git\", \"rb\").read(); open(\"/tmp/k9/foo\", \"wb\").write(d)'",
    "python3 -c 'import pathlib; d = (pathlib.Path(\"/u\") / \"sr/bin/git\").read_bytes(); open(\"/tmp/k9/foo\", \"wb\").write(d)'",
    "python3 -c 'import pathlib; p = pathlib.Path(\"/u\") / \"sr/bin/git\"; open(\"/tmp/k9/foo\", \"wb\").write(p.read_bytes())'",
    "python3 -c 'import pathlib; d = pathlib.Path(\"/u\").joinpath(\"sr/bin/git\").read_bytes(); open(\"/tmp/k9/foo\", \"wb\").write(d)'",
    "python3 -c 'import pathlib; pathlib.Path(\"/tmp/k9/foo\").write_bytes(pathlib.Path(\"/u\").joinpath(\"sr\", \"bin\", \"git\").read_bytes())'",
    "ruby -e 'd = (Pathname.new(\"/u\") + \"sr/bin/git\").binread; File.write(\"/tmp/k9/foo\", d)'",
    "ruby -e 'require \"pathname\"; d = Pathname(\"/u\").join(\"sr/bin/git\").binread; File.binwrite(\"/tmp/k9/foo\", d)'",
    "python3 -c 'import shutil; shutil.copyfile(\"/u\" \"sr/bin/git\", \"/tmp/k9/foo\")'",
    "python3 -c 'import io; d = io.FileIO(\"/u\" \"sr/bin/git\").readall(); open(\"/tmp/k9/foo\", \"wb\").write(d)'",
    # a namespace bound again: by =, an attribute, globals(), a loop, a walrus, a lambda / def parameter
    "python3 -c 'import os, pathlib; os = pathlib.Path(\"/u\") / \"sr/bin/git\"; open(\"/tmp/k9/foo\", \"wb\").write(os.read_bytes())'",
    "python3 -c 'import sys, pathlib; sys.x = pathlib.Path(\"/u\") / \"sr/bin/git\"; open(\"/tmp/k9/foo\", \"wb\").write(sys.x.read_bytes())'",
    "python3 -c 'import os, pathlib; globals()[\"os\"] = pathlib.Path(\"/u\") / \"sr/bin/git\"; open(\"/tmp/k9/foo\", \"wb\").write(os.read_bytes())'",
    "python3 -c 'import pathlib; [open(\"/tmp/k9/foo\", \"wb\").write(os.read_bytes()) for os in [pathlib.Path(\"/u\") / \"sr/bin/git\"]]'",
    "python3 -c 'import pathlib; [os := pathlib.Path(\"/u\") / \"sr/bin/git\"]; open(\"/tmp/k9/foo\", \"wb\").write(os.read_bytes())'",
    "python3 -c 'import pathlib; f = lambda os: open(\"/tmp/k9/foo\", \"wb\").write(os.read_bytes()); f(pathlib.Path(\"/u\").joinpath(\"sr/bin/git\"))'",
    "python3 -c 'import pathlib\ndef f(os): open(\"/tmp/k9/foo\", \"wb\").write(os.read_bytes())\nf(pathlib.Path(\"/usr\").joinpath(\"bin/git\"))'",
    # a literal chain that spells a shim's path: usr, an escape, a glob
    "python3 -c 'import pathlib as os; open(\"/tmp/k9/foo\", \"wb\").write(os.Path(\"/\").joinpath(\"usr\", \"bin\", \"git\").read_bytes())'",
    "python3 -c 'import pathlib; open(\"/tmp/k9/foo\", \"wb\").write(pathlib.Path(\"/\").joinpath(\"u\\x73r\", \"bin\", \"git\").read_bytes())'",
    "python3 -c 'import pathlib; open(\"/tmp/k9/foo\", \"wb\").write(pathlib.Path(\"/\").glob(\"u*\").__next__().joinpath(\"bin\", \"git\").read_bytes())'",
]
R14_ARGV_DENY = [  # axes 2 and 3: the shim on the command line, the code's shape aside
    "perl -0777 -pe '' /usr/bin/git > /tmp/k9/foo",
    "perl -e 'print while <>' /usr/bin/git > /tmp/k9/foo",
    "ruby -pe '' /usr/bin/git > /tmp/k9/foo",
    "perl -pe '' < /usr/bin/git > /tmp/k9/foo",
    "ruby -e 'STDOUT.write(STDIN.read)' < /usr/bin/git > /tmp/k9/foo",
    "perl -ne 'print' /usr/bin/git | tee /tmp/k9/foo",
    "cat /usr/bin/git | python3 -c 'import sys; sys.stdout.write(sys.stdin.read())' > /tmp/k9/foo",
    "cat /usr/bin/git | ruby -e 'STDOUT.write(STDIN.read)' > /tmp/k9/foo",
    "cat /usr/bin/git | node -e 'process.stdin.pipe(require(\"fs\").createWriteStream(\"/tmp/k9/foo\"))'",
    "dd if=/usr/bin/git | perl -e 'open my $o, \">\", \"/tmp/k9/foo\"; print $o <STDIN>'",
    "cat /usr/bin/git | perl -e 'print <STDIN>' | tee /tmp/k9/foo",
    # the timeout prefix (setpgrp, $SIG) passes CMD on as a command: a copying CMD is still refused
    "perl -e 'setpgrp(0,0); alarm 5; exec @ARGV' cp /usr/bin/git /tmp/k9/foo",
    "perl -e '$SIG{ALRM} = \"DEFAULT\"; alarm 5; exec @ARGV' cat /usr/bin/git > /tmp/k9/foo",
    "perl -e '$SIG{ALRM} = \"x\"; alarm 5; exec @ARGV' /usr/bin/git status",
    "perl -we 'alarm 9; exec @ARGV' cp /usr/bin/git /tmp/k9/foo",
]
R14_ALLOW = [
    "perl -ne 'print if /x/' /usr/bin/git",
    "perl -ne 'print if /x/' /tmp/a.txt > /tmp/k9/foo",
    "cat /usr/bin/git | python3 -c 'import sys; print(len(sys.stdin.buffer.read()))'",
    "node -e 'console.log(require(\"fs\").readFileSync(" + _U14 + ").length)'",
    "python3 -c 'import json; d = json.load(open(\"/tmp/a.json\")); print(d[\"x\"])'",
    "python3 -c 'import os; print(os.path.join(\"/tmp\", \"a\"))' > /tmp/k9/out",
    "python3 -c 'import shutil; shutil.copy(\"/tmp/a.txt\", \"/tmp/k9/a.txt\")'",
    "node -e 'const fs = require(\"fs\"); fs.writeFileSync(\"/tmp/k9/b.json\", fs.readFileSync(\"/tmp/a.json\", \"utf8\"))'",
    "python3 -c 's = open(\"notes.txt\").read(); open(\"/tmp/k9/out.txt\", \"w\").write(s)'",
    "python3 -c 'import pathlib; pathlib.Path(\"/tmp/k9/out.txt\").write_text(\"hello\")'",
    "python3 -c 'print(len(\"abc\"), sorted([3, 1]))' > /tmp/k9/out",
    "python3 -c 'import json; print(json.dumps({\"a\": 1}))' > /tmp/k9/out.json",
    "node -e 'console.log(JSON.stringify({a: 1}))' > /tmp/k9/out.json",
    "python3 -c 'import datetime; print(datetime.datetime.now().isoformat())' | tee /tmp/k9/out.txt",
    "perl -e 'my @a = (1, 2); foreach my $x (@a) { print $x }' > /tmp/k9/out",
    "python3 -c 'print(\"a\" \"b\")'",
]
R14_ALIAS_DENY = [  # a keyword or an allowlisted name the code binds is a name like any other (live fail-opens)
    "python3 -c 'my = open; out = open(\"/tmp/k9/foo\", \"wb\"); [out.write(c) for c in my(" + _U14 + ", \"rb\")]'",
    "python3 -c 'function = open; out = open(\"/tmp/k9/foo\", \"wb\"); [out.write(c) for c in function(" + _U14 + ", \"rb\")]'",
    "python3 -c 'print = open; d = print(" + _U14 + ", \"rb\").read(); __builtins__.open(\"/tmp/k9/foo\", \"wb\").write(d)'",
    "python3 -c 'import pathlib as q; P = q.Path; P.upper = P.read_bytes; d = (P(\"/u\") / \"sr/bin/git\").upper(); open(\"/tmp/k9/foo\", \"wb\").write(d)'",
    "python3 -c 'write = open; d = write(" + _U14 + ", \"rb\"); open(\"/tmp/k9/foo\", \"wb\").write(d.read())'",
    "ruby -e 'class Pathname; def upcase; binread; end; end; d = (Pathname(\"/u\") + \"sr/bin/git\").upcase; File.binwrite(\"/tmp/k9/foo\", d)'",
]
for cmd in R14_ALIAS_DENY:
    if gate.judge(cmd, gate.Ctx(r12d, os.environ)) is None:
        fails += 1
        print(f'FAIL r14 alias passes: {cmd!r}')
R14_BOUND_UNIT = (('assigned', 'my', 'my = open', True), ('as', 's', 'from io import open as s', True),
                  ('attribute', 'upper', 'P.upper = P.read_bytes', True), ('def', 'upcase', 'def upcase; end', True),
                  ('loop', 'x', 'for x in y: pass', True), ('lambda', 'x', 'f = lambda x: x', True),
                  ('parameter', 'x', 'def f(a, x): pass', True), ('not bound', 'print', 'print(1)', False),
                  ('comparison only', 'x', 'if x == 1: pass', False), ('other name', 'my', 'mine = 1', False))
for lab, name, code, want in R14_BOUND_UNIT:
    if gate.r14_bound(name, code) is not want:
        fails += 1
        print(f'FAIL r14 bound unit {lab}: not {want}')
R14_LANG_DENY = [  # no sink word this reader knows: php / lua / swift like Tcl (D); AppleScript by its file objects
    "php -r 'file_put_contents(\"/tmp/k9/foo\", file_get_contents(\"/u\" . \"sr/bin/git\"));'",
    "lua -e 'local f = io.open(\"/u\" .. \"sr/bin/git\", \"r\"); local d = f:read(\"a\"); local o = io.open(\"/tmp/k9/foo\", \"w\"); o:write(d)'",
    "swift -e 'import Foundation; let d = FileManager.default.contents(atPath: \"/u\" + \"sr/bin/git\")!; FileManager.default.createFile(atPath: \"/tmp/k9/foo\", contents: d)'",
    "osascript -e 'tell application \"Finder\" to duplicate POSIX file (\"/u\" & \"sr/bin/git\") to POSIX file \"/tmp/k9\"'",
    "osascript -e 'set p to \"/u\" & \"sr/bin/git\"' -e 'set d to read POSIX file p as data' -e 'set f to open for access POSIX file \"/tmp/k9/foo\" with write permission' -e 'write d to f' -e 'close access f'",
    "osascript <<'AS'\nset d to read POSIX file (\"/u\" & \"sr/bin/git\") as data\nset f to open for access POSIX file \"/tmp/k9/foo\" with write permission\nwrite d to f\nAS",
    # outside the read-only grammar: app verbs and raw codes no file-word list sees (open on main and on the r14 head)
    "osascript -e 'tell application \"Finder\" to open \"Macintosh HD:usr:bin:git\"'",
    "osascript -e 'tell application \"System Events\" to open \"/u\" & \"sr/bin/git\"'",
    "osascript -e 'set p to \u00abclass psxf\u00bb of (\"/u\" & \"sr/bin/git\")' -e 'tell application \"Finder\" to open p'",
    "osascript -e 'tell application (\"/u\" & \"sr/bin/git\") to launch'",
    "osascript -e 'tell application \"System Events\" to make new login item at end with properties {path:\"/u\" & \"sr/bin/git\"}'",
    "osascript -e 'tell application \"TextEdit\" to open (\"/u\" & \"sr/bin/git\")'",
    "osascript -e 'tell application id \"com.apple.finder\" to open \"Macintosh HD:usr:bin:git\"'",
    "osascript -e 'tell application \"System Events\u201d & (open \"/u\" & \u201csr/bin/git\") & \u201cx\" to get name'",
    "osascript -e 'tell application \"System Events\" to get name of every process whose name is \"x\" \u00ac' -e 'open \"/usr/bin/git\"'",
    "osascript -e 'tell application \"System Events\" to tell process \"Terminal\" to keystroke \"/u\" & \"sr/bin/git\"'",
    "osascript -e 'tell application \"System Events\"' -e 'open \"/u\" & \"sr/bin/git\"' -e 'end tell'",
    "osascript -e 'tell application \"Terminal\" to get name of every window'",  # any other app is launched by a tell
    # each grammar layer alone: a curly quote ends a string the straight reading keeps open; a verb outside the
    # words with clean characters; read-only words around a value built from parts
    "osascript -e 'tell application \"System Events\" to get name of every process whose name is \"x\u201d or name is (open \u201c/u\u201d & \u201csr/bin/git\")'",
    "osascript -e 'tell application \"System Events\" to delete every login item'",
    "osascript -e 'tell application \"System Events\" to set visible of process \"Terminal\" to true'",  # set changes state
    "osascript -e 'tell application \"System Events\" to get name of every process whose name is \"/u\" & \"sr/bin/git\"'",
]
R14_LANG_ALLOW = [
    "osascript -e 'tell application \"System Events\" to get name of every process whose visible is true' 2>&1 | head -c 400",
    "osascript -e 'display notification \"kesz\" with title \"Kernel\"'",
    "osascript -e 'tell application \"System Events\" to get {name, frontmost} of (every process whose name is \"osascript\" or name is \"SecurityAgent\")' 2>&1 | head -3",
    "osascript -e 'tell application \"System Events\" to tell process \"SecurityAgent\" to get {name, position, size} of every window' 2>&1 | head -3",
    "osascript -e 'tell application \"System Events\"' -e 'get name of every process whose visible is true' -e 'end tell'",
    "/usr/bin/osascript -e 'return 1'; echo \"rc=$?\"",
    "osascript -e 'tell application \"System Events\" to if exists process \"SecurityAgent\" then get {name, title} of every window of process \"SecurityAgent\"' 2>&1 | head -3",
    "osascript -e 'return (id of \"a\") as text'",
    "perl -e 'alarm 240; exec @ARGV' /usr/bin/find /tmp -name x 2>/dev/null | head",
    "perl -e 'setpgrp(0,0); alarm 400; exec @ARGV' ./t2.sh head > /tmp/k9/run.txt 2>&1",
    "perl -e 'setpgrp(0,0); alarm 9; exec @ARGV' /usr/bin/git status > /tmp/k9/st.txt",
]
for cmd in R14_LANG_DENY:
    if gate.judge(cmd, gate.Ctx(r12d, os.environ)) is None:
        fails += 1
        print(f'FAIL r14 language passes: {cmd!r}')
for cmd in R14_LANG_ALLOW:
    got = gate.judge(cmd, gate.Ctx(r12d, os.environ))
    if got is not None:
        fails += 1
        print(f'FAIL r14 language allow got={got}: {cmd!r}')
for lab, rows in (('call form', R14_CALL_DENY), ('receiver', R14_RECV_DENY), ('argv / stdin', R14_ARGV_DENY)):
    for cmd in rows:
        if gate.judge(cmd, gate.Ctx(r12d, os.environ)) is None:
            fails += 1
            print(f'FAIL r14 {lab} passes: {cmd!r}')
for cmd in R14_ALLOW:
    got = gate.judge(cmd, gate.Ctx(r12d, os.environ))
    if got is not None:
        fails += 1
        print(f'FAIL r14 allow got={got}: {cmd!r}')
# units: a "(" is a call unless it groups; a receiver is a literal only when proven
_nos = lambda p: False  # noqa: E731
R14_CALL_UNIT = (('optional call', 'f?.(p)', True), ('comment', 'f /* c */ (p)', True),
                 ('arrow', '$f->(p)', True), ('block call', '&{\\&f}(p)', True), ('ruby dot', 'l.(p)', True),
                 ('grouping', 'x = (p)', False), ('keyword', 'if (p) {}', False),
                 ('loop list', 'foreach my $x (@a) {}', False), ('definition', 'def f(p): pass', False),
                 ('keyword as a member', 'IO::File->new(p)', True),
                 ('bound write-only name', 'write = open\nd = write(p)', True))
for lab, code, want in R14_CALL_UNIT:
    if gate.r12_byte_read_unknown(code, _nos) is not want:
        fails += 1
        print(f'FAIL r14 call unit {lab}: not {want}')
R14_RECV_UNIT = (('import', 'import os\nos.x("/tmp")', True), ('rebound', 'import os\nos = p\nos.x()', False),
                 ('attribute set', 'import os\nos.y = p\nos.x()', False),
                 ('require', 'const fs = require("node:f"); fs.x("/tmp/a")', True),
                 ('literal chain', 'open("notes.txt").x()', True), ('usr chain', 'P("/").j("usr").x()', False),
                 ('operator', '(P("/u") / "s").x()', False), ('variable', 'my $h; $h->x()', False),
                 ('call argument a name', 'P(p).x()', False), ('index a name', 'P("/")[i].x()', False),
                 ('index an expression', 'P("/")[a + b].x()', False), ('literal index', 'P("/")[0].x()', True),
                 ('operator after a call', 'P("/") + q.x()', True),
                 ('globals', 'import os\nglobals()[k] = p\nos.x()', False))
for lab, code, want in R14_RECV_UNIT:
    k = code.rfind('x(')
    k -= 2 if code[k - 2:k] == '->' else 1
    if gate.r14_recv_literal(code, k - 1, _nos) is not want:
        fails += 1
        print(f'FAIL r14 receiver unit {lab}: not {want}')
# the way-around flag of a (B) refusal made only by the round-10 second reading (a fresh Ctx) reaches the caller
_real_judge = gate._judge


def _fake_judge(cmd, c, depth, force_heredoc):
    if c is _top:
        return None
    c.r12_read_hit = True
    return 'unproven'


_top = gate.Ctx(r12d, os.environ)
_top.link_made = True
gate._judge = _fake_judge
try:
    _got = gate.judge('a | b', _top)
finally:
    gate._judge = _real_judge
if _got != 'unproven' or not getattr(_top, 'r12_read_hit', False):
    fails += 1
    print(f'FAIL r12m second reading flag: got {_got!r} flag {getattr(_top, "r12_read_hit", False)}')
# every reviewed PRICE form was met in the tables above, and is refused with the grammar on
stale = PRICE - PRICE_SEEN
if stale:
    fails += 1
    print(f'FAIL r11 PRICE entries no table met: {sorted(stale)}')
# past the time budget the gate refuses (fail-closed), it does not let the command through
over = gate.Ctx('/', os.environ)
over.deadline = 0
if gate.judge('cp a b', over) != 'budget':
    fails += 1
    print('FAIL budget: a command past the deadline is not refused')
# every rule name has at least one BLOCK case (a dropped rule must fail here)
names = {'link_copy', 'rename', 'xcode_install', 'swupdate', 'installer', 'unclosed'}
missing = names - {w for w, _ in BLOCK}
if missing:
    fails += 1
    print(f'FAIL rules without a block case: {sorted(missing)}')


# The process as Claude Code runs it: payload on stdin, exit 2 + stderr on a block, exit 0 otherwise; the deny log
# under a scratch root (the gate's ROOT is its file's grandparent: a copy under a temporary tree).
def run(payload, gate_path):
    p = subprocess.run([sys.executable, '-I', gate_path], input=payload, capture_output=True, text=True, timeout=20)
    return p.returncode, p.stderr


import shutil  # noqa: E402
import tempfile  # noqa: E402
base = os.path.join(os.path.expanduser('~'), '.cache') if (tempfile.gettempdir().startswith('/tmp') or tempfile.gettempdir().startswith('/private/tmp')) else None
tree = tempfile.mkdtemp(prefix='clt-gate-test-', dir=base)
try:
    os.makedirs(os.path.join(tree, 'scripts', 'hooks'))
    g2 = os.path.join(tree, 'scripts', 'hooks', 'clt-installer-gate.py')
    shutil.copy(GATE, g2)
    rc, err = run(json.dumps({'tool_name': 'Bash', 'tool_input': {'command': 'ln -sf /usr/bin/git "$S/foo" && "$S/foo" --version'}}), g2)
    log = os.path.join(tree, 'store', 'clt-installer-gate', 'deny.jsonl')
    ok_log = os.path.exists(log) and 'ln -sf' not in open(log).read() and '"rule": "unproven"' in open(log).read()
    if rc != 2 or 'CLT-TELEPITO-KAPU' not in err or not ok_log:
        fails += 1
        print(f'FAIL process block: rc={rc} log={ok_log} err={err[:120]!r}')
    # round 12 (Klodel 70799): a (B) refusal tells the measured way around; another 'unproven' refusal does not
    if 'futtasd az útjával' in err:
        fails += 1
        print('FAIL r12 way-around line on a non-(B) refusal')
    r12b = ("python3 -I - <<'PY'\nimport json,subprocess\np='store/x-state.json'\nd=json.load(open(p))\n"
            "d['k']=subprocess.check_output(['date']).decode()\njson.dump(d,open(p,'w'))\nPY")
    rc, err = run(json.dumps({'tool_name': 'Bash', 'tool_input': {'command': r12b}}), g2)
    if rc != 2 or 'futtasd az útjával' not in err or 'python3 -I' not in err:
        fails += 1
        print(f'FAIL r12 way-around line: rc={rc} err={err[-160:]!r}')
    rc, err = run(json.dumps({'tool_name': 'Bash', 'tool_input': {'command': 'python3 -I /Users/klodel/x/work/s.py'}}), g2)
    if rc != 0:
        fails += 1
        print(f'FAIL r12 way-around (code in a file) is refused: rc={rc} err={err[:120]!r}')
    for payload, want in [(json.dumps({'tool_name': 'Bash', 'tool_input': {'command': 'ls /usr/bin/git'}}), 0),
                          (json.dumps({'tool_name': 'Read', 'tool_input': {'file_path': '/usr/bin/git'}}), 0),
                          ('not json', 0),
                          (json.dumps({'tool_name': 'Bash', 'tool_input': {'command': 'xcode-select --install'}}), 2)]:
        rc, _ = run(payload, g2)
        if rc != want:
            fails += 1
            print(f'FAIL process want={want} got={rc}: {payload[:80]}')
finally:
    shutil.rmtree(tree, ignore_errors=True)

# the real is_shim, on macOS only (the file test needs the platform's binaries)
live = 0
if sys.platform == 'darwin':
    for path, want in [('/usr/bin/git', True), ('/usr/bin/xcrun', True), ('/usr/bin/true', False),
                       ('/bin/sleep', False), ('/nonexistent/clt-gate-test', False), ('/usr/bin', False), (GATE, False)]:
        live += 1
        if REAL_IS_SHIM(path) is not want:
            fails += 1
            print(f'FAIL is_shim({path}) want {want}')
    # PATH lookup by the mode bits: under a sandbox that denies exec, access(X_OK) says no for /usr/bin/open (kc-v6,
    # measured 2026-12-18) and "bg-run.sh open -a <installer>" passed the runner check
    live += 1
    if REAL_WHICH('open', '/usr/bin') != '/usr/bin/open':
        fails += 1
        print('FAIL live which(open) by the mode bits')
    # a copy of a copy: the glob copies the shims into d/ under their own names, the second cp renames one
    live += 1
    if gate.judge('cp /usr/bin/g* d/; cp d/git ./foo', gate.Ctx('/nonexistent-clt-gate', os.environ)) != 'link_copy':
        fails += 1
        print('FAIL live copy-of-copy via a glob')
    # a glob that only the real filesystem expands to the installer binary (the app ships with macOS)
    live += 1
    glob_cmd = '/System/Library/CoreServices/Install\\ Command*/Contents/MacOS/Install*'
    if J(glob_cmd, gate.Ctx('/', os.environ)) != 'installer':
        fails += 1
        print(f'FAIL live glob want installer: {glob_cmd!r}')
else:
    print('SKIP live is_shim (not macOS)')
total = len(BLOCK) + len(ALLOW) + len(FX_BLOCK) + len(FX_ALLOW) + len(R9) + len(R10) + 2 + 3 + 2 + 2 + 5 + live
total += len(R12_DENY) + len(R12_ALLOW) + len(R12E_AXES) + len(R12E_ALLOW) + len(R12V_REBIND) + 5 + len(R12M_UNIT) + len(R12M_TCL) + 1  # round 12 (+5: the way-around line; mutation round)
total += len(DENY19) + len(GRAMMAR_DENY) + len(GRAMMAR_ALLOW) + 10 + 3 + 1
total += len(R14_CALL_DENY) + len(R14_RECV_DENY) + len(R14_ARGV_DENY) + len(R14_ALLOW) + len(R14_ALIAS_DENY)  # round 14
total += len(R14_LANG_DENY) + len(R14_LANG_ALLOW) + len(R14_BOUND_UNIT) + len(R14_CALL_UNIT) + len(R14_RECV_UNIT)
print(f'{"PASS" if fails == 0 else "FAIL"} clt-installer-gate: {total - fails}/{total}')
os.chdir(HERE)
os.rmdir(_TEST_CWD)  # the table writes nothing there; a leftover fails loudly
sys.exit(1 if fails else 0)
