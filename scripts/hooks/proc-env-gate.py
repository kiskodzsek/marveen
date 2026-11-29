#!/usr/bin/env python3
"""proc-env-gate.py -- PreToolUse(Bash) gate: an agent shell does not print process ENVIRONMENTS, nor the full
process list with every command line.

Why (card b689393d, Viktor 51181, Klodel 55342): on 2026-11-24 05:22 `pgrep -fl vitest` printed a running `npm exec`
line together with its environment, a session token included; on 2026-11-28 a fresh session ran `pgrep -fl` again
because its own HANDOFF.md said so. The text rule (tools/README) did not stop the second one: hence a gate.

Known limits (NOT MODELLED; an ACCIDENT guard, not a boundary: same uid): a script file written earlier and run later;
a value built at run time ($P -fl, an -o list in a variable is read as showing command lines: fail-closed); an
interpreter's own process API (psutil, sysctl KERN_PROCARGS2, libproc); launchctl procinfo, lsof, top, Activity
Monitor; ps -o command -p <a foreign pid> (one named process, not the list); a grep pattern that matches nearly every
line (the caller's user name); in the main agent (--env-only) the list rule (c): it runs (a) and (b) only. Measured to
pass by Viktor 55361's fresh probe (probe_peg2 labels in brackets), rare: a process substitution run as a script or
stdin (bash <(...), bash < <(...), . <(...)) [shell_procsub_as_script, shell_stdin_from_procsub, shell_dot_procsub];
source /dev/stdin <<< [shell_source_dev_stdin]; a heredoc / here-string glued to the shell word (bash<<'EOF',
bash<<<'...') [shell_glued_heredoc, shell_glued_herestring]; a file written and run in the same command
[shell_written_here_then_run_borderline]; awk system() / getline [interp_awk_system, interp_awk_getline_list]; perl
open(... "ps eww |") [interp_perl_open_pipe]; shlex.split [interp_py_shlex_split]; asyncio.create_subprocess_shell
[interp_py_create_subprocess_shell]; Ruby Open3 [interp_ruby_open3_capture2]; php -r and deno (no php on the machine).
Follow-up, not modelled (Viktor 55371 list, Klodel 55373 C, card 6eb82ba6; they passed the reviewed d034ea8c too): a
command name hidden by a backslash, an empty quote, a brace expansion, a glob (/bin/p[s]) or quotes split inside an
eval text; a quoted > as an argument; ps -d and -f / -j / -l next to -o; the -g / -u value in legacy mode; a quoted or
ANSI-C COMMAND_MODE value; a sort -o / uniq output file before the counter; node -C's value; bash -c -x; xargs -S's
value and a heredoc as xargs input; a FOO+= prefix; a prefix continued over a line break; bash /dev/fd/3 with a
here-string. Also on that card: ruby -K's one-letter value read as swallowing the rest of the cluster (ruby -Kue X
runs X); perl -0X read as a hex value (the real perl takes only a lower-case x: perl -0Xe runs its code; Viktor 55385,
Klodel 55387); a printf precision (.N / .*) or length modifier is not applied (printf '%.0s%s' p eww prints eww).
Also not modelled (Viktor 55401/55402 C list, Klodel 55404 C; all pass 6668b03f too, the xargs shapes also
d034ea8c; the %x shape passes since 6668b03f; follow-up card 6eb82ba6): xargs's own quote and backslash processing
of its input (printf / echo output with a backslash, an unknown escape or an escaped quote around an option, piped
into xargs pgrep / ps: xargs strips them and pgrep -fl runs); a redirect before printf's format; a numeric
conversion (%x, %X, %d, %o: printf '%xww' 14 prints eww); a zsh positional argument; zsh's print as the producer;
a second redirect after a glued input redirect (ps eww, a /dev/null input, stdout to stderr, piped into wc -l).

Mechanism, measured on macOS 27.0.1 (2026-11-28, a probe process with a synthetic env value only; Kernel
work/proc-env-gate-1128/probe-out.txt; Viktor 55344 the BSD shapes):
  - pgrep -l with -f prints the argument area of a process; a node process that set process.title (npm does) has
    fewer argument strings than before, and the environment's first strings fill the rest: -fl / -lf print the env
    value (1 line); -f alone (pids only) and -l without -f (the process name only) print nothing of it;
  - ps -E (any cluster, -Ep, -wE), the dashless BSD E and e (ps E, ps e, eww, auxe, axeww, AE), and -e under
    COMMAND_MODE=legacy (man ps: "-e Display the environment as well. Same as -E.") print the environment of a
    process with no title;
  - ps aux / -ef / -A / -e (default mode), ps A, ps U <user> print no environment, but every process's command line:
    during the probe a full list printed another shell's whole Bash command text (a heredoc payload included). All
    agents run as one macOS user, so that is every agent's command text.

  BLOCK:
    (a) pgrep / pkill with an `l` in any short-option cluster (-l, -fl, -lf, -lfi; getopt: a value letter d F G g P t
        U u takes the rest of the cluster or the next word, which is not read). pkill's leading -SIGNAL (pkill -kill,
        -HUP, -9) is a signal, not a cluster (measured: pkill -kill x exits 1, no usage error);
    (b) ps with E in a cluster, dashed or the first dashless word (the BSD cluster, read with the same letter table);
        e in the BSD cluster; -e when COMMAND_MODE=legacy is set (in the command text, or the hook's own environment);
    (c) ps that selects beyond the caller's terminal (A / a / x, dashed or BSD; dashed e: identical to -A; U / G, and
        dashed -u: one user or group is every agent; -g is a process group, not that) AND shows command lines (no c
        letter, and no o / O, or an o / O value whose keywords include args or command: O adds to the default columns,
        which include command; the value is the rest of the cluster if any, else the next word: ps axocommand) AND
        reaches the output unfiltered.
  What the pipeline after a DIRECT ps / pgrep / pkill segment does (relax()): only counting (| wc, | grep -c / -q / -l
  / -L, through tr / cut / sort / uniq / head / tail / grep) or stdout to /dev/null prints no line: nothing is
  flagged. A grep whose every pattern is non-trivial (not -v, not -z / --null-data: one record, every line; not '.',
  no -A / -B / -C context; a long option by its exact name, else its unique prefix: --invert; --null is -Z, Viktor
  55371) prints the lines
  `ps -o command= -p $(pgrep -d, -f PATTERN)` prints, which is allowed: (c) is dropped, (a) and (b) stay (a selected
  line still carries the environment). Not relaxed: a stdout redirect to a file or stderr (> f, >&2, tee; also glued to
  a word: ps eww>&2, Viktor 55361; a > inside $'...' quoting is an argument, Viktor 55371; $$ is the PID, its second
  $ opens no $'...' quote, Viktor 55385); an xargs in
  the chain (ps eww | xargs wc -l: the words become file names and wc prints them, Viktor 55344); a payload
  (bash -c 'ps eww >&2' | wc -l: the reasons of a shell -c / eval / find / trap segment are never dropped); awk, sed, a
  while loop, $( ) (E1 2026-11-28: 116 such sub-agent calls in 14 days, the message names grep).
  ALLOW: pgrep -f / pkill -f without l; ps -p <pid> (any columns); ps -o pid,etime,comm (any selection); ps -c ...;
  plain ps and ps -t <tty> (the caller's terminals: the agents' claude / node / bun rows, no Bash children, measured
  by Kernel and by Viktor 55344).
  MODE --env-only (the main agent, Klodel 55346; the repo-shipped .claude/settings.json): (a) and (b) only, (c) is
  a sub-agent rule.

Read through the shared lexer (scripts/lib/shell_lex.py) and the tmux-kill-gate's wrapper reading (strip_wrappers,
reviewed there: VAR= prefixes, decided on the raw text: FOO="1" is one, "FOO=1" a command name; env / command /
exec / nohup / nice / time / sudo / timeout / xargs / caffeinate / arch / script ... wrappers, compound keywords,
redirections before the command word); shell -c payloads (sh bash zsh dash
ksh tcsh csh fish; -c -- skipped), here-strings (<<< x and the glued <<<'x') and heredocs and pipes fed to a shell
that reads its commands from stdin, eval, trap's command text, find -exec / -execdir / -ok / -okdir, $( ) and
backtick substitutions, the live substitutions of an unquoted heredoc body. A shell reads stdin when it has -s, or no
operand, or the operand -, /dev/stdin, /dev/fd/0; -o / -O / +o / +O (also as a cluster's last letter) and --rcfile /
--init-file take the next word. NOT a stdin reader: bash script.sh <<'MSG' (the body is the script's data; E1: message
prose naming "ps aux" was the false block). Interpreter code (python3 / python3.N, node, bun, deno, ruby, perl, tsx,
ts-node, osascript, php), read with each interpreter's own option table (INTERP_OPTS; Viktor 55361 J2: perl -W / -p
are switches, python -W takes a value; 55371 J1: perl -l / -0 and ruby -W / -0 take only digits, perl -0 also a
0xHH hex, and the cluster goes on: perl -lne X): a heredoc body or a here-string, a code option's value (python3
-Ic, node -pe, perl -we, perl -p -e, node --eval=X), the text piped into an interpreter that reads stdin; in it a string a
shell-running call gets (os.system / popen / subprocess.* / exec* / spawn*, exec(, JXA doShellScript, a [fFrRbBuU]
prefix allowed, args=, osascript's do shell script, a backtick literal, perl / ruby qx() and %x()) is read as a
command line, an argv list starting with a 'pgrep' / 'pkill' / 'ps' literal or a path ending in one
(['/bin/ps', 'eww'], execFileSync('ps', ['-E'])) is read word by word, all three rules included (Viktor 55344 J4:
subprocess.run(['ps','aux']) prints to the output; a non-literal element such as str(pid) fills its place), and an
argv list running a shell with -c (['bash', '-c', X]) hands X over as a command line. What echo / printf or a
here-string feed an xargs ps / pgrep is read as its arguments (xargs -I R: in R's place). printf's output is rendered
from its format the bash way (the format's own text, its escapes \\xHH \\NNN \\uHHHH, %b, * width or precision;
printf 'e%sw\\n' w and printf '\\x65ww' are eww; Viktor 55371, 55385), bounded in passes and in size (an output past
PRINTF_RENDER_MAX blocks); echo's arguments as written and with their escapes decoded (zsh echo, echo -e). Every
reading is decided and the reasons are united, the earlier word reading included.

Exit 2 + the reason on stderr = block; exit 0 = allow. Internal error or watchdog: block only when the command text
names pgrep, pkill or ps (fail closed where it matters). Deny lines are logged to store/proc-env-gate/gate.jsonl
(lazily created, O_APPEND|O_NOFOLLOW; the command text is not stored, only its sha256 prefix and the reasons).
"""
import hashlib
import importlib.util
import json
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
TKG_PATH = os.path.join(ROOT, 'scripts', 'hooks', 'tmux-kill-gate.py')
LOG_DIR = os.path.join(ROOT, 'store', 'proc-env-gate')
MAX_DEPTH = 6
MAX_TEXT = 200_000
WATCHDOG_S = 5.0

NAMES_RX = re.compile(r'(?<![\w.-])(pgrep|pkill|ps)(?![\w-])')
LEGACY_RX = re.compile(r'''COMMAND_MODE=["']?legacy''', re.I)
PGREP_ARGOPTS = 'dFGgPtUu'
# ps (man ps, macOS 27): value letters; the BSD cluster's u is the user FORMAT (no value), the dashed -u takes uids
PS_VALUE_DASHED = 'OoGgptUu'
PS_VALUE_BSD = 'OoGgptU'
ARGS_KEYWORDS = {'args', 'command'}
SHELLS = {'sh', 'bash', 'zsh', 'dash', 'ksh', 'tcsh', 'csh', 'fish'}
INTERP_RX = re.compile(r'^(python(\d+(\.\d+)?)?|node|nodejs|bun|deno|ruby|perl|tsx|ts-node|osascript|php)$')
STDIN_OPERANDS = {'-', '/dev/stdin', '/dev/fd/0'}
# signal names pkill accepts as -SIGNAL (kill -l on macOS 27, upper or lower case, optional SIG prefix) and numbers
SIGNALS = {
    'HUP', 'INT', 'QUIT', 'ILL', 'TRAP', 'ABRT', 'IOT', 'EMT', 'FPE', 'KILL', 'BUS', 'SEGV', 'SYS', 'PIPE', 'ALRM',
    'TERM', 'URG', 'STOP', 'TSTP', 'CONT', 'CHLD', 'TTIN', 'TTOU', 'IO', 'XCPU', 'XFSZ', 'VTALRM', 'PROF', 'WINCH',
    'INFO', 'USR1', 'USR2'}
R_PGREP = "{} -l prints a titled process's environment with -f (npm: a session token, 11-24)"
R_ENV = 'ps -E / BSD E or e / legacy -e prints process environments (tokens)'
R_LIST = ('ps lists every process with its command line, unfiltered (aux / -ef / -A / -x / -u: all agents run as '
          'one user, their whole Bash command texts included)')
# what the output of a flagged segment may pass through and still print no line of it (count) or only the lines a
# pattern selects; anything else (awk, sed, tee, xargs, a while loop, $( )) is not modelled: flagged
PASS_FILTERS = {'tr', 'cut', 'sort', 'uniq', 'head', 'tail', 'rev', 'grep', 'egrep', 'fgrep'}
GREPS = {'grep', 'egrep', 'fgrep'}
TRIVIAL_PATTERNS = {'', '.', '^', '$', '.*', '^.*', '.*$'}
GREP_VALUE_LETTERS = 'efmABCDd'
GREP_CONTEXT_LETTERS = 'ABC'
GREP_VALUE_LONG = {'regexp', 'file', 'max-count', 'after-context', 'before-context', 'context', 'devices',
                   'directories', 'label', 'binary-files'}
GREP_CONTEXT_LONG = {'after-context', 'before-context', 'context'}
ARGV_HEAD_RX = re.compile(r'''(['"])((?:[^'"\s\\]*/)?(pgrep|pkill|ps))\1''')
ARGV_SHELL_RX = re.compile(r'''(['"])((?:[^'"\s\\]*/)?(sh|bash|zsh|dash|ksh|tcsh|csh|fish))\1''')
ARGV_NEXT_RX = re.compile(r'''\s*,\s*\[?\s*(?:(['"])((?:(?!\1)[^\\\n]|\\.){0,400})\1|([A-Za-z_][\w.\[\]]*))''')
STR_LIT_RX = re.compile(r"""'((?:[^'\\\n]|\\.){1,4000})'|"((?:[^"\\\n]|\\.){1,4000})"|`((?:[^`\\\n]|\\.){1,4000})`""")
# a call that hands its string argument to a shell; the literal follows it directly (an optional string prefix
# letter pair and a keyword name before it): os.system(f"..."), subprocess.run(args='...', shell=True)
CALL_RX = re.compile(r'(?:\b(?:system|popen|getoutput|getstatusoutput|run|call|check_call|check_output|Popen|exec|'
                     r'execSync|spawn|spawnSync)\s*\(\s*(?:[A-Za-z_]\w*\s*=\s*)?|\b(?:system|exec)\s+|\bargs\s*=\s*|'
                     r'\bdo\s+shell\s+script\s+)[fFrRbBuU]{0,2}$')
QX_RX = re.compile(r'''(?:\bqx|%x)\s*(?:\(([^)\n]{1,4000})\)|\{([^}\n]{1,4000})\}|\[([^\]\n]{1,4000})\]|'''
                   r'''([/'"|!])((?:(?!\4)[^\n]){1,4000})\4)''')
BODY_SHELL_CALL_RX = re.compile(r'\b(?:system|popen|getoutput|getstatusoutput|execSync|spawnSync|exec|doShellScript)'
                                r'\s*\(|'
                                r'\bshell\s*[=:]\s*(?:True|true)\b|\bdo\s+shell\s+script\b')
MAX_LITERALS = 2000


def _load_tkg():
    spec = importlib.util.spec_from_file_location('proc_env_gate_tkg', TKG_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_TKG = None


def tkg():
    global _TKG
    if _TKG is None:
        _TKG = _load_tkg()
    return _TKG


def _base(w):
    return os.path.basename(w['text'])


def _legacy(text):
    return bool(LEGACY_RX.search(text)) or os.environ.get('COMMAND_MODE', '').lower() == 'legacy'


def _is_signal(t):
    v = t[1:]
    if v.isdigit():
        return True
    v = v.upper()
    return v in SIGNALS or (v.startswith('SIG') and v[3:] in SIGNALS)


def pgrep_reasons(name, words):
    out = []
    k = 0
    if name == 'pkill' and words and words[0]['text'].startswith('-') and _is_signal(words[0]['text']):
        k = 1
    while k < len(words):
        t = words[k]['text']
        if t == '--':
            break
        step = 1
        if t.startswith('-') and len(t) > 1 and not t.startswith('--'):
            for j in range(1, len(t)):
                ch = t[j]
                if ch == 'l':
                    out.append(R_PGREP.format(name))
                    break
                if ch in PGREP_ARGOPTS:
                    if j == len(t) - 1:
                        step = 2
                    break
        k += step
    return out[:1]


def _ps_keywords(value):
    if '$' in value or '`' in value:
        return None  # built at run time: unknown
    return {kw.split('=', 1)[0].strip().lower() for kw in re.split(r'[\s,]+', value) if kw.strip()}


def ps_reasons(words, legacy):
    """One letter table for the dashed clusters and the first dashless word (the BSD cluster), Viktor 55344 J1."""
    st = {'env': False, 'sel': False, 'comm': False, 'o': False, 'args_o': False, 'big_o': False}
    k = 0
    while k < len(words):
        t = words[k]['text']
        if t.startswith('-') and len(t) > 1 and t != '--':
            letters, bsd = t[1:], False
        elif k == 0 and t and not t.startswith('-'):
            letters, bsd = t, True
        else:
            k += 1
            continue
        step = 1
        values = PS_VALUE_BSD if bsd else PS_VALUE_DASHED
        for j, ch in enumerate(letters):
            if ch == 'E':
                st['env'] = True
            elif ch == 'e':
                if bsd or legacy:
                    st['env'] = True
                if not bsd:
                    st['sel'] = True  # -e is -A in the default mode
            elif ch in 'Aax':
                st['sel'] = True
            elif ch == 'c':
                st['comm'] = True
            if ch in ('UG' if bsd else 'UGu'):
                st['sel'] = True
            if ch in values:
                val = letters[j + 1:]
                if not val:
                    val = words[k + 1]['text'] if k + 1 < len(words) else ''
                    step = 2
                if ch in 'oO':
                    st['o'] = True
                    st['big_o'] = st['big_o'] or ch == 'O'
                    kws = _ps_keywords(val)
                    if kws is None or kws & ARGS_KEYWORDS:
                        st['args_o'] = True
                break
        k += step
    out = []
    if st['env']:
        out.append(R_ENV)
    shows_args = not st['comm'] and (not st['o'] or st['args_o'] or st['big_o'])
    if st['sel'] and shows_args:
        out.append(R_LIST)
    return out


def shell_mode(sw):
    """('payload', text) for a shell -c, ('stdin', None) when it reads its commands from stdin, ('script', None) when
    it runs a script operand. sw: the words from the shell on (wrappers stripped, redirections dropped)."""
    rest = sw[1:]
    k = 0
    s_flag = False
    while k < len(rest):
        t = rest[k]['text']
        if t == '--':
            k += 1
            break
        if t in ('--rcfile', '--init-file'):
            k += 2
            continue
        if t.startswith('--'):
            k += 1
            continue
        if t[:1] in ('-', '+') and len(t) > 1:
            letters = t[1:]
            if t[0] == '-' and 'c' in letters:
                j = k + 1
                if j < len(rest) and rest[j]['text'] == '--':
                    j += 1
                return 'payload', (rest[j]['text'] if j < len(rest) else '')
            if 's' in letters:
                s_flag = True
            k += 2 if letters[-1] in 'oO' else 1
            continue
        break
    operands = rest[k:]
    if s_flag or not operands or operands[0]['text'] in STDIN_OPERANDS:
        return 'stdin', None
    return 'script', None


# Per interpreter (Viktor 55361 J2: -W / -X take a value only in python, -p is code only in node, perl -p -e is a loop
# switch and then code). For a short-option cluster: CODE letters take the rest of the cluster or the next word as code,
# VALUE letters the rest or the next word as a value, ATTACHED letters only the rest of the cluster (a value glued to
# them, never the next word); any other letter is a switch. DIGITS letters (Viktor 55371 J1: perl -l / -0, ruby -W / -0)
# take only the digits after them (perl -0 also a hex 0xHH; ruby -W also a :category, the rest of the cluster) and the
# cluster goes on (perl -lne X: -l, -n, then -e X).
# LONG: long options; MODULE: the code is a module (python -m);
# GLUE: a code letter may carry its code glued (python3 -c'x', perl -e'x'); node takes the next word only (node -pe X).
INTERP_OPTS = {
    'python': {'glue': True, 'code': 'c', 'value': 'WX', 'attached': '', 'digits': '', 'module': 'm',
               'long_code': (), 'long_value': ('--check-hash-based-pycs',)},
    'node': {'glue': False, 'code': 'ep', 'value': 'r', 'attached': '', 'digits': '', 'module': '',
             'long_code': ('--eval', '--print'),
             'long_value': ('--require', '--import', '--loader', '--experimental-loader', '--env-file', '--input-type',
                            '--conditions', '--title', '--inspect-port')},
    'perl': {'glue': True, 'code': 'eE', 'value': 'IM', 'attached': 'ixdDCmV', 'digits': 'l0',
             'module': '', 'long_code': (), 'long_value': ()},
    'ruby': {'glue': True, 'code': 'e', 'value': 'IrCE', 'attached': 'xiKF', 'digits': 'W0',
             'module': '', 'long_code': (), 'long_value': ('--encoding', '--external-encoding', '--internal-encoding')},
    'osascript': {'glue': False, 'code': 'e', 'value': 'ls', 'attached': '', 'digits': '',
                  'module': '', 'long_code': (), 'long_value': ()},
    'php': {'glue': True, 'code': 'rBRE', 'value': 'dcfFz', 'attached': '', 'digits': '',
            'module': '', 'long_code': (), 'long_value': ()},
}


def _digits_end(fam, ch, t, j):
    """The index after the value of a DIGITS letter at t[j]: its digits (perl -0 also 0xHH / 0XHH hex), or the end of
    the cluster for ruby -W:category."""
    i = j + 1
    if fam == 'ruby' and ch == 'W' and t[i:i + 1] == ':':
        return len(t)
    if fam == 'perl' and ch == '0' and t[i:i + 1] in ('x', 'X'):
        i += 1
        while i < len(t) and t[i] in '0123456789abcdefABCDEF':
            i += 1
        return i
    while i < len(t) and t[i].isdigit():
        i += 1
    return i


def _interp_family(name):
    if name.startswith('python'):
        return 'python'
    if name in ('node', 'nodejs', 'bun', 'deno', 'tsx', 'ts-node'):
        return 'node'
    return name if name in INTERP_OPTS else None


def interp_code(sw):
    """(payload texts, reads stdin as code) for an interpreter, read with its own option table (INTERP_OPTS): a code
    option's value (python3 -Ic X, node -pe X, perl -we X, perl -p -e X, node --eval=X) is a payload; stdin is code
    with no script operand or the operand -, /dev/stdin, /dev/fd/0. An interpreter with no table: every later word is
    also read as code (the stricter reading)."""
    rest = sw[1:]
    fam = _interp_family(_base(sw[0]))
    if fam is None:
        return [w['text'] for w in rest], True
    o = INTERP_OPTS[fam]
    payloads = []
    k = 0
    module = False
    while k < len(rest):
        t = rest[k]['text']
        if t == '--':
            k += 1
            break
        if t.startswith('--'):
            name, eq, val = t.partition('=')
            if name in o['long_code']:
                if eq:
                    payloads.append(val)
                    k += 1
                else:
                    if k + 1 < len(rest):
                        payloads.append(rest[k + 1]['text'])
                    k += 2
                continue
            k += 1 if eq or name not in o['long_value'] else 2
            continue
        if t.startswith('-') and t != '-':
            step = 1
            j = 0
            while j + 1 < len(t):
                j += 1
                ch = t[j]
                glued = t[j + 1:]
                if ch in o['digits']:
                    j = _digits_end(fam, ch, t, j) - 1
                    continue
                if ch in o['code']:
                    if glued and o['glue']:
                        payloads.append(glued)
                        break
                    if k + 1 < len(rest) and step == 1:
                        payloads.append(rest[k + 1]['text'])
                        step = 2
                    if o['glue']:
                        break
                    continue  # node -pe X: both letters name the next word (node takes no glued value)
                if ch in o['module']:
                    module = True
                    break
                if ch in o['value']:
                    if not glued:
                        step = 2
                    break
                if ch in o['attached']:
                    break
            if module:
                break
            k += step
            continue
        break
    operands = rest[k:]
    reads = not payloads and not module and (not operands or operands[0]['text'] in STDIN_OPERANDS)
    return payloads, reads


def _here_strings(sw):
    out = []
    for k, w in enumerate(sw):
        t = w['text']
        if t == '<<<' and not w['quoted'] and k + 1 < len(sw):
            out.append(tkg().unescape(sw[k + 1]['text']))
        elif t.startswith('<<<') and len(t) > 3:
            out.append(tkg().unescape(t[3:]))
    return out


def _xargs_placeholder(wrap):
    """The replace-string of an xargs among the wrapper words (-I R, -IR, -J R, -JR, -i / --replace: {}), or None."""
    for k, w in enumerate(wrap):
        if _base(w) != 'xargs':
            continue
        for j in range(k + 1, len(wrap)):
            t = wrap[j]['text']
            if t in ('-I', '-J') and j + 1 < len(wrap):
                return wrap[j + 1]['text']
            if (t.startswith('-I') or t.startswith('-J')) and len(t) > 2:
                return t[2:]
            if t == '-i' or t.startswith('--replace'):
                return t.partition('=')[2] or '{}'
    return None


PRINTF_RENDER_MAX = MAX_TEXT  # characters of rendered printf / echo output (see _printf_render)
# One printf format token: a backslash escape (bash: \xHH 1-2 hex digits, \uHHHH, \UHHHHHHHH, \NNN 1-3 octal digits, or
# one character; Viktor 55385) or a %-conversion with flags, width and precision.
PRINTF_TOKEN_RX = re.compile(r'\\(?:x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|.?)'
                             r'|%([-+ #0]*)(\*|[0-9]*)(?:\.(\*|[0-9]*))?([a-zA-Z%])', re.S)
ESCAPE_CHARS = {'a': '\a', 'b': '\b', 'e': '\x1b', 'E': '\x1b', 'f': '\f', 'n': '\n', 'r': '\r', 't': '\t',
                'v': '\v', '\\': '\\', '"': '"', "'": "'", '?': '?'}


def _escape(tok, octal_zero):
    """One backslash escape decoded the bash way. octal_zero: %b / echo -e octal (\\0NNN: the 0 then up to 3
    digits); otherwise a format's \\NNN. \\c is kept as text (bash ends the output there: keeping more is the
    stricter reading)."""
    body = tok[1:]
    if not body:
        return '\\'
    c = body[0]
    try:
        if c in 'xuU' and len(body) > 1:
            return chr(int(body[1:], 16))
        if c in '01234567':
            if octal_zero:
                if c != '0':
                    return tok
                return chr(int(body[1:4] or '0', 8) & 0xFF) + body[4:]
            return chr(int(body, 8) & 0xFF)
    except ValueError:
        return tok
    return ESCAPE_CHARS.get(c, tok)


def _unescape_b(s, octal_zero):
    """echo -e / zsh echo / printf %b: the escapes of an argument decoded."""
    rx = r'\\(?:0[0-7]{0,3}|x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|.?)' if octal_zero else \
        r'\\(?:x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|.?)'
    return re.sub(rx, lambda m: _escape(m.group(0), octal_zero), s, flags=re.S)


def _printf_render(fmt, args, octal_zero=True):
    """What printf FMT ARGS prints, decoded the bash way (Viktor 55371: the format's own text is output, printf
    'e%sw\\n' w is eww; 55385: its escapes are decoded, printf '\\x65ww' is eww): every %-conversion takes the next
    argument (a missing one is empty; %c its first character; %b the argument's escapes decoded, octal_zero choosing
    the \\0NNN or the \\NNN octal form; %% a %), a * width or precision consumes one argument more (a
    precision is not applied: Known limits); the format is reused while arguments remain (bash / zsh printf).
    Bounded (2026-11-28 23:2x swap spike, card 41442e5a): the output of a big format reused for many arguments grows
    with their product (a 20 KB command: 120 MiB measured; 200 KB: about 10 GB, inside the watchdog). At most one pass
    per argument, and an output beyond PRINTF_RENDER_MAX after a pass raises (one pass holds at most the format and
    the arguments): the hook then blocks, as the command names ps."""
    out, k, size = [], 0, 0
    for _ in range(len(args) + 1):
        pos, used = 0, False
        for m in PRINTF_TOKEN_RX.finditer(fmt):
            piece = fmt[pos:m.start()]
            pos = m.end()
            tok = m.group(0)
            if tok.startswith('\\'):
                piece += _escape(tok, False)
            elif m.group(4) == '%':
                piece += '%'
            else:
                for star in (m.group(2), m.group(3)):
                    if star == '*':
                        k += 1
                a = args[k] if k < len(args) else ''
                k += 1
                used = True
                if m.group(4) == 'b':
                    a = _unescape_b(a, octal_zero)
                piece += a[:1] if m.group(4) == 'c' else a
            size += len(piece)
            out.append(piece)
        out.append(fmt[pos:])
        size += len(fmt) - pos
        if size > PRINTF_RENDER_MAX:
            raise ValueError('printf output too large to read')
        if not used or k >= len(args):
            break
    return ''.join(out)


def _printed_readings(psw):
    """What echo / printf print, as one or more readings (each a word list); the segment after the pipe is decided on
    every reading and the reasons are united (Viktor 55385: never read the output poorer than the raw text). echo:
    its arguments as written (echo's -n / -e / -E flags dropped), and with their escapes decoded both octal ways (zsh
    echo and echo -e decode). printf: the rendering with both %b octal forms, and the earlier word reading (a %
    format: its arguments, without one the format itself)."""
    T = tkg()
    args = [T.unescape(w['text']) for w in psw[1:]]
    texts = []
    if _base(psw[0]) == 'echo':
        while args and re.fullmatch(r'-[neE]+', args[0]):
            args = args[1:]
        joined = ' '.join(args)
        texts = [joined, _unescape_b(joined, True), _unescape_b(joined, False)]
    elif args:
        if args[0] == '--':
            args = args[1:]
        if args:
            fmt, rest = args[0], args[1:]
            texts = [_printf_render(fmt, rest, True), _printf_render(fmt, rest, False),
                     ' '.join(rest) if '%' in fmt and rest else re.sub(r'%[a-z]|\\n', ' ', fmt)]
    out = []
    for t in texts:
        words = [{'text': x, 'quoted': True} for x in t.split()]
        if words not in out:
            out.append(words)
    return out


def segment_reasons(words, depth, legacy, fed=None):
    """(reasons, direct): direct is True when the reasons come from this segment's own ps / pgrep / pkill (only those
    may be relaxed by the pipeline after them). fed: the words a pipe hands an `xargs ps ...` (appended)."""
    T = tkg()
    sw = T.strip_wrappers(words)
    if not sw:
        return [], False
    name = _base(sw[0])
    rest = T._drop_redirs(sw[1:])
    wrap = words[:len(words) - len(sw)]
    if name in ('ps', 'pgrep', 'pkill') and any(_base(w) == 'xargs' for w in wrap):
        if not fed:  # xargs pgrep <<< '-fl node': the here-string is xargs's input (Viktor 55361 probe)
            fed = [{'text': x, 'quoted': True} for h in _here_strings(words) for x in h.split()]
        if fed:
            ph = _xargs_placeholder(wrap)
            if ph and any(ph in w['text'] for w in rest):  # xargs -I{} ps {}: the input replaces the placeholder
                rest = [x for w in rest for x in (fed if ph in w['text'] else [w])]
            else:
                rest = rest + fed
    if name in ('pgrep', 'pkill'):
        return pgrep_reasons(name, rest), True
    if name == 'ps':
        return ps_reasons(rest, legacy), True
    if name in SHELLS:
        out = []
        mode, payload = shell_mode([sw[0]] + rest)
        if mode == 'payload':
            out += decide_text(payload, depth + 1, legacy)
            if out and _direct_payload(payload):
                return out, True  # bash -c 'ps aux' | wc -l: the payload's output is the segment's output
        elif mode == 'stdin':
            for hs in _here_strings(sw):
                out += decide_text(hs, depth + 1, legacy)
        return out, False
    if name == 'find':
        out = []
        for k, w in enumerate(rest):
            if w['text'] in ('-exec', '-execdir', '-ok', '-okdir'):
                end = next((m for m in range(k + 1, len(rest)) if rest[m]['text'] in (';', '+')), len(rest))
                out += segment_reasons(rest[k + 1:end], depth + 1, legacy)[0]
        return out, False
    if name == 'eval':
        return decide_text(' '.join(w['text'] for w in rest), depth + 1, legacy), False
    if name == 'trap':
        args = [w for w in rest if not w['text'].startswith('-')]
        if args:
            return decide_text(args[0]['text'], depth + 1, legacy), False
    return [], False


def _direct_payload(payload):
    """A -c payload that is ONE ps / pgrep / pkill segment with no redirection of its stdout: its output is the shell
    segment's output, so the pipeline after the shell may relax it (Viktor 55344 J5: a payload with >&2 may not)."""
    T = tkg()
    L = T.lexer()
    lx = L.lex(payload)
    if len(lx['segments']) != 1 or lx['heredocs']:
        return False
    ws = T.lex_words(payload, lx, lx['segments'][0])
    sw = T.strip_wrappers(ws)
    return bool(sw) and _base(sw[0]) in ('ps', 'pgrep', 'pkill') and len(sw) == len(ws) and not _out_redirect(ws) \
        and not any(T.REDIR_RX.match(w['text']) for w in ws)


def _redir_match(w):
    """REDIR_RX's match for a redirection word, also one glued to a word (ps eww>&2, ps eww>/dev/null: the lexer keeps
    them one word; Viktor 55361 J3): the first unquoted, unescaped < or > in the raw text starts it (fd = stdout).
    $'...' (ANSI-C) quoting is followed with its own backslash escapes (Viktor 55371 J1: $'x\\'>/dev/null' is one
    quoted argument, not a redirection)."""
    T = tkg()
    m = T.REDIR_RX.match(w['text'])
    if m:
        return m
    raw = w.get('raw') or ''
    q, esc, ansi = None, False, False
    for i, ch in enumerate(raw):
        if esc:
            esc = False
        elif ch == '\\' and (q != "'" or ansi):
            esc = True
        elif q:
            if ch == q:
                q, ansi = None, False
        elif ch == '$' and raw[i + 1:i + 2] == '$':
            esc = True  # $$ is the PID parameter: its second $ opens no $'...' quote (Viktor 55385, bash)
        elif ch == '$' and raw[i + 1:i + 2] == "'":
            ansi = True  # the next character opens the quote
        elif ch in '\'"':
            q = ch
        elif ch in '<>':
            return T.REDIR_RX.match(re.sub('[\'"]', '', raw[i:])) if i else None
    return None


def _stdout_null(ws):
    """The segment's stdout goes to /dev/null (> /dev/null, &>/dev/null) and nowhere else."""
    T = tkg()
    null = False
    for k, w in enumerate(ws):
        m = _redir_match(w)
        if not m or m.group(2).startswith('<') or m.group(1) not in ('', '1', '&'):
            continue
        tgt = m.group(3) or (ws[k + 1]['text'] if k + 1 < len(ws) else '')
        if tgt != '/dev/null':
            return False
        null = True
    return null


def _out_redirect(ws):
    """The segment sends its stdout to a file or to stderr (>, >>, >|, &>, >&2), not to /dev/null: what it prints
    lands there, not in the pipe."""
    T = tkg()
    for k, w in enumerate(ws):
        m = _redir_match(w)
        if not m:
            continue
        fd, op, tgt = m.group(1), m.group(2), m.group(3)
        if op.startswith('<') or fd not in ('', '1', '&'):
            continue
        if not tgt:
            tgt = ws[k + 1]['text'] if k + 1 < len(ws) else ''
        if tgt != '/dev/null':
            return True
    return False


# A pattern built at run time: a parameter / command / arithmetic expansion or a backtick ($USER, ${X}, $(id), $1, $$).
# A '$' at the end or before a regex operator is an anchor (grep "sleep 30$", 'a$|b'): E1 2026-11-28, false blocks.
RUNTIME_PATTERN_RX = re.compile(r"\$[A-Za-z_{(\[0-9@*#?!$-]|`")


GREP_FLAG_LONG = ('count', 'quiet', 'silent', 'files-with-matches', 'files-without-match', 'invert-match',
                  'null-data')


# Switches that change neither which lines nor how many go through; listed so an exact name wins over a prefix
# (Viktor 55371 J2: --null is -Z, not a prefix of --null-data).
GREP_NEUTRAL_LONG = ('null',)


def _grep_long(name):
    """A long option by its exact name first, else by its unique prefix (getopt_long: grep node --invert =
    --invert-match; Viktor 55361 probe; 55371 J2: --null exact)."""
    known = GREP_FLAG_LONG + tuple(GREP_VALUE_LONG) + GREP_NEUTRAL_LONG
    if name in known:
        return name
    hits = [k for k in known if k.startswith(name)] if name else []
    return hits[0] if len(hits) == 1 else name


def _grep_kind(sw):
    """'count' (prints no input line: -c / -q / -l / -L), 'select' (prints only the lines its patterns match, every
    pattern non-trivial and literal, no context lines) or 'pass' (-v, a match-all pattern, a pattern built at run time
    such as "$USER", -A / -B / -C: most lines go through)."""
    T = tkg()
    rest = T._drop_redirs(sw[1:])
    count = invert = context = False
    by_opt, operands = [], []
    k = 0
    done = False
    while k < len(rest):
        t = rest[k]['text']
        if not done and t == '--':
            done = True
        elif not done and t.startswith('--'):
            name, eq, val = t[2:].partition('=')
            name = _grep_long(name)
            if name in ('count', 'quiet', 'silent', 'files-with-matches', 'files-without-match'):
                count = True
            elif name in ('invert-match', 'null-data'):
                invert = True  # --null-data: the input is one NUL-ended record, every line goes through
            elif name in GREP_VALUE_LONG:
                if not eq:
                    val = rest[k + 1]['text'] if k + 1 < len(rest) else ''
                    k += 1
                if name in ('regexp', 'file'):
                    by_opt.append(val if name == 'regexp' else '<file>')
                if name in GREP_CONTEXT_LONG:
                    context = True
        elif not done and t.startswith('-') and len(t) > 1:
            for j in range(1, len(t)):
                ch = t[j]
                if ch in 'cqlL':
                    count = True
                elif ch in 'vz':
                    invert = True  # -z: the input is one NUL-ended record, every line goes through (55361)
                elif ch.isdigit():
                    context = True  # -5: GNU/BSD shorthand for -C 5
                elif ch in GREP_VALUE_LETTERS:
                    val = t[j + 1:]
                    if not val:
                        val = rest[k + 1]['text'] if k + 1 < len(rest) else ''
                        k += 1
                    if ch in 'ef':
                        by_opt.append(val if ch == 'e' else '<file>')
                    if ch in GREP_CONTEXT_LETTERS:
                        context = True
                    break
        else:
            operands.append(t)
        k += 1
    if count:
        return 'count'
    patterns = by_opt or operands[:1]
    if not invert and not context and patterns and all(p not in TRIVIAL_PATTERNS and not RUNTIME_PATTERN_RX.search(p)
                                                       for p in patterns):
        return 'select'
    return 'pass'


def _pipe_chain(text, lx, idx):
    """The segments the output of segment idx flows into through | or |& (same frame), in order."""
    segs = lx['segments']
    cur = segs[idx]
    out = []
    for _ in range(64):
        nxt = None
        for j, sg in enumerate(segs):
            if sg['depth'] == cur['depth'] and sg['start'] >= cur['end'] and (
                    nxt is None or sg['start'] < segs[nxt]['start']):
                nxt = j
        if nxt is None or text[cur['end']:segs[nxt]['start']].strip() not in ('|', '|&'):
            break
        out.append(nxt)
        cur = segs[nxt]
    return out


def relax(reasons, text, lx, segwords, idx):
    """Drop what the pipeline after a direct ps / pgrep / pkill segment keeps off the output (see the header)."""
    if not reasons or _stdout_null(segwords[idx]):
        return []
    if _out_redirect(segwords[idx]):
        return reasons
    T = tkg()
    selected = False
    for j in _pipe_chain(text, lx, idx):
        ws = segwords[j]
        if _out_redirect(ws):
            break
        sw = T.strip_wrappers(ws)
        if not sw:
            break
        if any(_base(w) == 'xargs' for w in ws[:len(ws) - len(sw)]):
            break  # xargs hands the lines over as arguments: wc / grep print them back (Viktor 55344 J5)
        name = _base(sw[0])
        if name == 'wc':
            return []
        if name in GREPS:
            kind = _grep_kind(sw)
            if kind == 'count':
                return []
            selected = selected or kind == 'select'
            continue
        if name in PASS_FILTERS:
            continue
        break
    return [r for r in reasons if r != R_LIST] if selected else reasons


def piped_target(text, lx, segwords, idx):
    """'shell' / 'interp' when segment idx reads the previous segment's output through a pipe and runs it as code: a
    stdin-reading shell (also through xargs), an interpreter reading its code from stdin; else None."""
    if idx == 0:
        return None
    sep = text[lx['segments'][idx - 1]['end']:lx['segments'][idx]['start']].strip()
    if sep not in ('|', '|&'):
        return None
    T = tkg()
    ws = segwords[idx]
    sw = T.strip_wrappers(ws)
    if not sw:
        return None
    name = _base(sw[0])
    bare = [sw[0]] + T._drop_redirs(sw[1:])
    if name in SHELLS:
        xargs = any(_base(w) == 'xargs' for w in ws[:len(ws) - len(sw)])
        if xargs or shell_mode(bare)[0] == 'stdin':
            return 'shell'
    if INTERP_RX.match(name) and interp_code(bare)[1]:
        return 'interp'
    return None


def _skip_element(body, p):
    """From p (after an argv element), the position of the next top-level ',' that starts another element, skipping a
    non-literal element such as str(os.getppid()) or a[0] (Viktor 55361 J3); None at the list's end."""
    m = re.match(r'\s*,', body[p:p + 64])
    if not m:
        return None
    i = p + m.end()
    depth, q = 0, None
    for _ in range(4000):
        if i >= len(body):
            return None
        ch = body[i]
        if q:
            if ch == '\\':
                i += 1
            elif ch == q:
                q = None
        elif ch in '\'"`':
            q = ch
        elif ch in '([{':
            depth += 1
        elif ch in ')]}':
            if depth == 0:
                return None
            depth -= 1
        elif ch == ',' and depth == 0:
            return i
        elif ch == '\n' and depth == 0:
            return None
        i += 1
    return None


def _argv_words(body, start):
    """The string literals of an argv list after a 'pgrep' / 'pkill' / 'ps' literal: ['ps', '-E'] or
    execFileSync('ps', ['-E', x]). A non-literal element (a name, a call: str(pid)) is skipped up to the next top-level
    comma; the list's end stops it."""
    out = []
    p = start
    for _ in range(64):
        m = ARGV_NEXT_RX.match(body, p)
        if m and re.match(r'\s*[,\])}]', body[m.end():m.end() + 64]):
            # a name stands in as an empty word: it still fills an option's value (['ps', '-p', pid, '-E'])
            out.append({'text': m.group(2) if m.group(2) is not None else '', 'quoted': True})
            p = m.end()
            continue
        nxt = _skip_element(body, p)
        if nxt is None:
            break
        out.append({'text': '', 'quoted': True})
        p = nxt
    return out


def _argv_shell_payloads(body):
    """argv lists that run a shell with -c: ['bash', '-c', 'ps aux'], execFileSync('sh', ['-c', X]): the literal
    after the -c (or a cluster ending in c: -lc, -ec) is a command line (Viktor 55361 J3)."""
    out = []
    for m in ARGV_SHELL_RX.finditer(body):
        ws = _argv_words(body, m.end())
        for k, w in enumerate(ws):
            if re.fullmatch(r'-[A-Za-z]*c', w['text']):
                if k + 1 < len(ws):
                    out.append(ws[k + 1]['text'])
                break
    return out


def interpreter_reasons(bodies, depth, legacy):
    T = tkg()
    out = []
    for b in bodies:
        shell_call = bool(BODY_SHELL_CALL_RX.search(b))
        for m in ARGV_HEAD_RX.finditer(b):
            name = m.group(3)
            ws = _argv_words(b, m.end())
            out += pgrep_reasons(name, ws) if name in ('pgrep', 'pkill') else ps_reasons(ws, legacy)
        for payload in _argv_shell_payloads(b):
            out += decide_text(T.unescape(payload), depth + 1, legacy)
        for k, m in enumerate(STR_LIT_RX.finditer(b)):
            if k >= MAX_LITERALS:
                break
            lit = next(x for x in m.groups() if x is not None)
            if not NAMES_RX.search(lit):
                continue
            # a backtick literal runs (perl / ruby / shell); a quoted one when a shell-running call takes it, or
            # anywhere in a body that has such a call (c = 'ps eww'; os.system(c), Viktor 55344 probe)
            if m.group(3) is not None or shell_call or CALL_RX.search(b[max(0, m.start() - 60):m.start()]):
                code = T.unescape(lit.replace('\\"', '"').replace("\\'", "'"))
                out += decide_text(code, depth + 1, legacy)
                # the literal may itself be code with a nested literal (exec("os.system('ps eww')"); fresh probe r3)
                if depth < MAX_DEPTH and STR_LIT_RX.search(code):
                    out += interpreter_reasons([code], depth + 1, legacy)
        for m in QX_RX.finditer(b):
            lit = next((x for x in (m.group(1), m.group(2), m.group(3), m.group(5)) if x is not None), '')
            if NAMES_RX.search(lit):
                out += decide_text(lit, depth + 1, legacy)
    return out


def decide_text(text, depth=0, legacy=None):
    if depth > MAX_DEPTH:
        return ['nesting too deep to read']
    if not text or not NAMES_RX.search(text):
        return []
    if legacy is None:
        legacy = _legacy(text)
    if len(text) > MAX_TEXT:
        return ['command too long to read']
    T = tkg()
    L = T.lexer()
    lx = L.lex(text)
    segwords = [T.lex_words(text, lx, seg) for seg in lx['segments']]
    reasons = []
    bodies = []
    runs_interp = False
    for idx, ws in enumerate(segwords):
        readings = [None]
        if idx and text[lx['segments'][idx - 1]['end']:lx['segments'][idx]['start']].strip() in ('|', '|&'):
            psw = T.strip_wrappers(segwords[idx - 1])
            if psw and _base(psw[0]) in ('echo', 'printf'):  # what they print; others: unknown
                readings = _printed_readings(psw) or [None]
        r, direct = [], False
        for fed_words in readings:  # every reading decided, the reasons united
            r1, d1 = segment_reasons(ws, depth, legacy, fed_words)
            r += [x for x in r1 if x not in r]
            direct = direct or d1
        reasons += relax(r, text, lx, segwords, idx) if direct else r
        sw = T.strip_wrappers(ws)
        if sw and INTERP_RX.match(_base(sw[0])):
            runs_interp = True
            payloads, _ = interp_code([sw[0]] + T._drop_redirs(sw[1:]))
            bodies += payloads + _here_strings(sw)
        target = piped_target(text, lx, segwords, idx)
        if target:
            fed = ' '.join(T.unescape(w['text']) for w in segwords[idx - 1][1:])
            prev = lx['segments'][idx - 1]
            fed_docs = [text[h['bodyStart']:h['bodyEnd']] for h in lx['heredocs'] if prev['start'] <= h['op'] < prev['end']]
            if target == 'shell':
                reasons += decide_text(fed, depth + 1, legacy)
                for d in fed_docs:
                    reasons += decide_text(d, depth + 1, legacy)
            else:
                bodies += [fed] + fed_docs
    # a heredoc body fed to a shell that reads its commands from stdin runs as commands; a shell running a script
    # file (bash tools/kernel-msg.sh klodel - <<'MSG') hands the body to the script as data
    for h in lx['heredocs']:
        owner = max((sg for sg in lx['segments'] if sg['start'] <= h['op'] < sg['end']),
                    key=lambda sg: sg['depth'], default=None)
        if owner is None:
            continue
        ws = T.strip_wrappers(T.lex_words(text, lx, owner))
        if ws and _base(ws[0]) in SHELLS and shell_mode([ws[0]] + T._drop_redirs(ws[1:]))[0] == 'stdin':
            reasons += decide_text(text[h['bodyStart']:h['bodyEnd']], depth + 1, legacy)
    # the live substitutions of an unquoted heredoc body run as commands
    for h in lx['heredocs']:
        if h['quoted']:
            continue
        body = text[h['bodyStart']:h['bodyEnd']]
        subs = T.body_substs(L, body)
        for inner in ([body] if subs is None else subs):  # too many to split: the whole body (stricter)
            reasons += decide_text(inner, depth + 1, legacy)
    # interpreter code in the same command: every heredoc body (a file written here may be run here), the payloads
    if runs_interp:
        bodies += [text[h['bodyStart']:h['bodyEnd']] for h in lx['heredocs']]
    if bodies:
        reasons += interpreter_reasons(bodies, depth, legacy)
    return reasons


def decide(command):
    seen = []
    for r in decide_text(command):
        if r not in seen:
            seen.append(r)
    return seen


def log_deny(command, reasons, data):
    try:
        os.makedirs(LOG_DIR, exist_ok=True)
        rec = {'ts': time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'cwd': data.get('cwd') if isinstance(data, dict) else None,
               'cmd_sha256': hashlib.sha256(command.encode('utf-8', 'replace')).hexdigest()[:16], 'reasons': reasons}
        fd = os.open(os.path.join(LOG_DIR, 'gate.jsonl'), os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
        try:
            os.write(fd, (json.dumps(rec, ensure_ascii=False) + '\n').encode('utf-8'))
        finally:
            os.close(fd)
    except Exception:
        pass


# The main agent (Klodel 55346, card b689393d): only the environment branch, (a) and (b); the list rule (c) is a
# sub-agent rule. Given on the hook's command line in the repo-shipped .claude/settings.json.
ENV_ONLY_FLAG = '--env-only'


MESSAGE = ('FOLYAMATLISTA-KAPU: a parancs folyamat-környezetet vagy a szűretlen teljes folyamatlistát írná ki ({}). '
           'A pgrep -fl 2026-11-24-én egy session-tokent írt a kimenetbe (Viktor 51181, kártya b689393d). '
           'Helyette: pgrep -f <minta> (csak pid); ps -o pid,etime,command -p "$(pgrep -d, -f <minta>)"; '
           'a teljes lista grep-pel szűrve (ps -axo pid,etime,command | grep <minta>) vagy név-oszloppal '
           '(ps -axo pid,etime,comm, ps -axc); környezetből csak számolás (| grep -c <név>).\n')


def main():
    holder = {'cmd': ''}

    def on_watchdog(signum, frame):
        if NAMES_RX.search(holder['cmd']):
            os.write(2, 'FOLYAMATLISTA-KAPU: a kapu nem végzett időben, és a parancs pgrep/pkill/ps-t említ: '
                        'blokkol.\n'.encode('utf-8'))
            os._exit(2)
        os._exit(0)

    try:
        import signal
        signal.signal(signal.SIGALRM, on_watchdog)
        signal.setitimer(signal.ITIMER_REAL, WATCHDOG_S)
    except Exception:
        pass
    try:
        data = json.load(sys.stdin)
        ti = data.get('tool_input') or {}
    except Exception:
        return 0
    if not isinstance(ti, dict):
        return 0
    cmd = ti.get('command')
    if not isinstance(cmd, str) or not cmd:
        return 0
    holder['cmd'] = cmd
    try:
        reasons = decide(cmd)
        if ENV_ONLY_FLAG in sys.argv[1:]:
            reasons = [r for r in reasons if r != R_LIST]
    except Exception as e:
        if not NAMES_RX.search(cmd):
            return 0
        reasons = [f'a kapu hibára futott ({e.__class__.__name__}), és a parancs pgrep/pkill/ps-t említ']
    if reasons:
        log_deny(cmd, reasons, data)
        sys.stderr.write(MESSAGE.format('; '.join(reasons)))
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
