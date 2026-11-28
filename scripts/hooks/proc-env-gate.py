#!/usr/bin/env python3
"""proc-env-gate.py -- PreToolUse(Bash) gate: an agent shell does not print process ENVIRONMENTS, nor the full
process list with every command line.

Why (card b689393d, Viktor 51181, Klodel 55342): on 2026-11-24 05:22 `pgrep -fl vitest` printed a running `npm exec`
line together with its environment, a session token included; on 2026-11-28 a fresh session ran `pgrep -fl` again
because its own HANDOFF.md said so. The text rule (tools/README) did not stop the second one: hence a gate.

Mechanism, measured on macOS 27.0.1 (2026-11-28, a probe process with a synthetic env value only; Kernel
work/proc-env-gate-1128/probe-out.txt):
  - pgrep -l with -f prints the argument area of a process; a node process that set process.title (npm does) has
    fewer argument strings than before, and the environment's first strings fill the rest: -fl / -lf print the env
    value (1 line); -f alone (pids only) and -l without -f (the process name only) print nothing of it;
  - ps -E (any cluster, -Ep, -wE), the dashless BSD e (ps e, eww, auxe, axeww), and -e under COMMAND_MODE=legacy (man
    ps: "-e Display the environment as well. Same as -E.") print the environment of a process with no title;
  - ps aux / -ef / -A / -e (default mode) print no environment, but every process's command line: during the probe a
    full list printed another shell's whole Bash command text (a heredoc payload included). All agents run as one
    macOS user, so that is every agent's command text.

  BLOCK:
    (a) pgrep / pkill with an `l` in any short-option cluster (-l, -fl, -lf, -lfi; getopt: a value letter d F G g P t
        U u takes the rest of the cluster or the next word, which is not read). pkill's leading -SIGNAL (pkill -kill,
        -HUP, -9) is a signal, not a cluster (measured: pkill -kill x exits 1, no usage error);
    (b) ps -E in any dashed cluster; the first argument without a dash (the BSD cluster) with an e in it; -e when
        COMMAND_MODE=legacy is set (in the command text, or in the hook's own environment);
    (c) ps that selects beyond the caller's terminal (a / A / e / x, dashed or BSD; -u / -U / -G: one user or group
        is every agent; -g is a process group, not that) AND shows command lines (no -c, and no -o, or an -o / -O
        whose keywords include args or command: -O adds to the default columns, which include command) AND reaches
        the output unfiltered.
  What the pipeline after a flagged segment does (relax()): only counting (| wc, | grep -c / -q / -l, through tr /
  cut / sort / uniq / head / tail / grep) or stdout to /dev/null prints no line: nothing is flagged. A grep selecting
  lines by a non-trivial pattern (not -v, not '.') prints the lines `ps -o command= -p $(pgrep -d, -f PATTERN)` prints,
  which is allowed: (c) is dropped, (a) and (b) stay (a selected line still carries the environment). A stdout
  redirect to a file or stderr (> f, >&2, tee) keeps everything flagged; awk, sed, a while loop, $( ) are not read as
  filters (E1 2026-11-28: 116 such sub-agent calls in 14 days, the message names grep).
  ALLOW: pgrep -f / pkill -f without l; ps -p <pid> (any columns); ps -o pid,etime,comm (any selection); ps -c ...;
  plain ps and ps -t <tty> (the caller's terminals: 43 rows, the agents' claude processes, measured).

Read through the shared lexer (scripts/lib/shell_lex.py) and the tmux-kill-gate's wrapper reading (strip_wrappers,
reviewed there: VAR= prefixes, env / command / exec / nohup / nice / time / sudo / timeout / xargs / caffeinate /
script ... wrappers, compound keywords, redirections before the command word); sh/bash/zsh -c payloads and <<<
here-strings, eval, find -exec, $( ) and backtick substitutions, a pipe fed to a shell, a heredoc fed to a shell
that reads stdin (bash <<'EOF'; NOT bash script.sh <<'MSG': the body is the script's data, E1: message prose naming
"ps aux"), the live substitutions of an unquoted heredoc body. In a command that runs an interpreter (node, python3
...): a string a shell-running call gets (os.system('pgrep -fl x'), execSync("ps eww")) is read as a command line,
and an argv list starting with a 'pgrep' / 'pkill' / 'ps' literal (['pgrep', '-fl', x], execFileSync('ps', ['-E']))
is read word by word (a non-literal element is skipped); an argv list hands its output to the code, so (c) is not
applied to it, (a) and (b) are.

NOT MODELLED (an ACCIDENT guard, not a boundary: same uid): a script file written earlier and run later; a value
built at run time ($P -fl, an -o list in a variable is read as showing command lines: fail-closed); an interpreter's
own process API (psutil, sysctl KERN_PROCARGS2, libproc); launchctl procinfo, lsof, top, Activity Monitor; ps -o
command -p <a foreign pid> (one named process, not the list); the main channels agent (this gate is wired into the
sub-agents only).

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
PS_ARGOPTS = 'OoGgupUt'
PS_ALL = set('aAex')        # dashed letters selecting beyond the caller's terminal (e: identical to -A)
PS_USER_SEL = set('uUG')    # one user / group is every agent (all run as one macOS user); -g is a process group
PS_BSD_ALL = set('ax')
ARGS_KEYWORDS = {'args', 'command'}
# signal names pkill accepts as -SIGNAL (kill -l on macOS 27, upper or lower case, optional SIG prefix) and numbers
SIGNALS = {
    'HUP', 'INT', 'QUIT', 'ILL', 'TRAP', 'ABRT', 'IOT', 'EMT', 'FPE', 'KILL', 'BUS', 'SEGV', 'SYS', 'PIPE', 'ALRM',
    'TERM', 'URG', 'STOP', 'TSTP', 'CONT', 'CHLD', 'TTIN', 'TTOU', 'IO', 'XCPU', 'XFSZ', 'VTALRM', 'PROF', 'WINCH',
    'INFO', 'USR1', 'USR2'}
R_PGREP = "{} -l prints a titled process's environment with -f (npm: a session token, 11-24)"
R_ENV = 'ps -E / BSD e / legacy -e prints process environments (tokens)'
R_LIST = ('ps lists every process with its command line, unfiltered (aux / -ef / -A / -x / -u: all agents run as '
          'one user, their whole Bash command texts included)')
# what the output of a flagged segment may pass through and still print no line of it (count_only) or only the lines
# a pattern selects (grep_selects); anything else (awk, sed, tee, xargs, a while loop, $( )) is not modelled: flagged
PASS_FILTERS = {'tr', 'cut', 'sort', 'uniq', 'head', 'tail', 'rev', 'grep', 'egrep', 'fgrep'}
GREPS = {'grep', 'egrep', 'fgrep'}
ARGV_HEAD_RX = re.compile(r'''(['"])(pgrep|pkill|ps)\1''')
ARGV_NEXT_RX = re.compile(r'''\s*,\s*\[?\s*(?:(['"])((?:(?!\1)[^\\\n]|\\.){0,400})\1|([A-Za-z_][\w.\[\]]*))''')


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
    env = False
    sel_all = False
    comm_only = False
    o_given = False
    shows_args_by_o = False
    big_o = False
    k = 0
    first = True
    while k < len(words):
        t = words[k]['text']
        step = 1
        if t.startswith('-') and len(t) > 1:
            for j in range(1, len(t)):
                ch = t[j]
                if ch == 'E' or (ch == 'e' and legacy):
                    env = True
                if ch in PS_ALL or ch in PS_USER_SEL:
                    sel_all = True
                if ch == 'c':
                    comm_only = True
                if ch in PS_ARGOPTS:
                    val = t[j + 1:]
                    if not val:
                        val = words[k + 1]['text'] if k + 1 < len(words) else ''
                        step = 2
                    if ch in 'oO':
                        o_given = True
                        big_o = big_o or ch == 'O'
                        kws = _ps_keywords(val)
                        if kws is None or kws & ARGS_KEYWORDS:
                            shows_args_by_o = True
                    break
        elif first and t and not t.startswith('-'):
            # the BSD cluster: ps aux, ps eww, ps axo pid,comm (o / O / p / t / U take the next word)
            if 'e' in t:
                env = True
            if set(t) & PS_BSD_ALL:
                sel_all = True
            if 'c' in t:
                comm_only = True
            if set(t) & set('oO'):
                o_given = True
                big_o = big_o or 'O' in t
                val = words[k + 1]['text'] if k + 1 < len(words) else ''
                kws = _ps_keywords(val)
                if kws is None or kws & ARGS_KEYWORDS:
                    shows_args_by_o = True
                step = 2
            elif set(t) & set('ptUG'):
                step = 2
        first = False
        k += step
    out = []
    if env:
        out.append(R_ENV)
    shows_args = not comm_only and (not o_given or shows_args_by_o or big_o)
    if sel_all and shows_args:
        out.append(R_LIST)
    return out


def segment_reasons(words, depth, legacy):
    T = tkg()
    sw = T.strip_wrappers(words)
    if not sw:
        return []
    head = sw[0]
    name = os.path.basename(head['text'])
    rest = T._drop_redirs(sw[1:])
    if name in ('pgrep', 'pkill'):
        return pgrep_reasons(name, rest)
    if name == 'ps':
        return ps_reasons(rest, legacy)
    if name in T.SHELLS:
        out = []
        for k, w in enumerate(sw[1:]):
            if re.fullmatch(r'-[A-Za-z]*c[A-Za-z]*', w['text']) and k + 2 < len(sw):
                out += decide_text(sw[k + 2]['text'], depth + 1, legacy)
                break
        for k, w in enumerate(sw[1:-1], start=1):
            if w['text'] == '<<<' and not w['quoted']:
                out += decide_text(T.unescape(sw[k + 1]['text']), depth + 1, legacy)
        return out
    if name == 'find':
        out = []
        for k, w in enumerate(rest):
            if w['text'] in ('-exec', '-execdir', '-ok', '-okdir'):
                end = next((m for m in range(k + 1, len(rest)) if rest[m]['text'] in (';', '+')), len(rest))
                out += segment_reasons(rest[k + 1:end], depth + 1, legacy)
        return out
    if name == 'eval':
        return decide_text(' '.join(w['text'] for w in rest), depth + 1, legacy)
    return []


TRIVIAL_PATTERNS = {'', '.', '^', '$', '.*', '^.*', '.*$'}
GREP_VALUE_LETTERS = 'efmABCDd'
GREP_VALUE_LONG = {'regexp', 'file', 'max-count', 'after-context', 'before-context', 'context', 'devices',
                   'directories', 'label', 'binary-files'}


def _stdout_null(ws):
    """The segment's stdout goes to /dev/null (> /dev/null, &>/dev/null) and nowhere else."""
    T = tkg()
    null = False
    for k, w in enumerate(ws):
        m = T.REDIR_RX.match(w['text'])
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
        m = T.REDIR_RX.match(w['text'])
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


def _grep_kind(sw):
    """'count' (prints no input line: -c / -q / -l / -L), 'select' (prints only the lines a non-trivial pattern
    matches) or 'pass' (-v, or a match-all pattern: most lines go through)."""
    T = tkg()
    rest = T._drop_redirs(sw[1:])
    count = invert = False
    by_opt, operands = [], []
    k = 0
    done = False
    while k < len(rest):
        t = rest[k]['text']
        if not done and t == '--':
            done = True
        elif not done and t.startswith('--'):
            name, eq, val = t[2:].partition('=')
            if name in ('count', 'quiet', 'silent', 'files-with-matches', 'files-without-match'):
                count = True
            elif name == 'invert-match':
                invert = True
            elif name in GREP_VALUE_LONG:
                if not eq:
                    val = rest[k + 1]['text'] if k + 1 < len(rest) else ''
                    k += 1
                if name in ('regexp', 'file'):
                    by_opt.append(val if name == 'regexp' else '<file>')
        elif not done and t.startswith('-') and len(t) > 1:
            for j in range(1, len(t)):
                ch = t[j]
                if ch in 'cqlL':
                    count = True
                elif ch == 'v':
                    invert = True
                elif ch in GREP_VALUE_LETTERS:
                    val = t[j + 1:]
                    if not val:
                        val = rest[k + 1]['text'] if k + 1 < len(rest) else ''
                        k += 1
                    if ch in 'ef':
                        by_opt.append(val if ch == 'e' else '<file>')
                    break
        else:
            operands.append(t)
        k += 1
    if count:
        return 'count'
    patterns = by_opt or operands[:1]
    if not invert and patterns and any(p not in TRIVIAL_PATTERNS for p in patterns):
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
    """Drop what the pipeline after segment idx keeps off the output: everything when it only counts (| wc, | grep -c
    / -q, through tr / cut / sort / uniq / head / tail / grep), the unfiltered-list reason when a grep selects lines
    by a pattern (the same lines `ps -o command= -p $(pgrep -d, -f PATTERN)` prints, which is allowed). A stdout
    redirect (to a file or stderr) on the flagged segment or in the chain keeps the reasons."""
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
        name = os.path.basename(sw[0]['text'])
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


def _argv_words(body, start):
    """The string literals of an argv list after a 'pgrep' / 'pkill' / 'ps' literal: ['ps', '-E'] or
    execFileSync('ps', ['-E', x]). A non-literal element (a name) is skipped; anything else ends the list."""
    out = []
    p = start
    for _ in range(64):
        m = ARGV_NEXT_RX.match(body, p)
        if not m:
            break
        if m.group(2) is not None:
            out.append({'text': m.group(2), 'quoted': True})
        p = m.end()
    return out


def interpreter_reasons(bodies, depth, legacy):
    T = tkg()
    out = []
    for b in bodies:
        for m in ARGV_HEAD_RX.finditer(b):
            name = m.group(2)
            ws = _argv_words(b, m.end())
            if name in ('pgrep', 'pkill'):
                out += pgrep_reasons(name, ws)
            else:
                # an argv list hands the output to the code (capture_output, execFileSync's return): the unfiltered
                # list is what the code parses, not what it prints; an environment stays flagged
                out += [r for r in ps_reasons(ws, legacy) if r != R_LIST]
        for k, m in enumerate(T.STR_LIT_RX.finditer(b)):
            if k >= T.MAX_LITERALS:
                break
            lit = next(x for x in m.groups() if x is not None)
            if NAMES_RX.search(lit) and T.SHELL_CALL_RX.search(b[max(0, m.start() - 40):m.start()]):
                out += decide_text(T.unescape(lit.replace('\\"', '"').replace("\\'", "'")), depth + 1, legacy)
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
    segwords = [L.words(text, lx, seg) for seg in lx['segments']]
    reasons = []
    for idx, ws in enumerate(segwords):
        reasons += relax(segment_reasons(ws, depth, legacy), text, lx, segwords, idx)
        if T.piped_into_runner(text, lx, segwords, idx):
            fed = ' '.join(T.unescape(w['text']) for w in segwords[idx - 1][1:])
            reasons += decide_text(fed, depth + 1, legacy)
            prev = lx['segments'][idx - 1]
            for h in lx['heredocs']:
                if prev['start'] <= h['op'] < prev['end']:
                    reasons += decide_text(text[h['bodyStart']:h['bodyEnd']], depth + 1, legacy)
    # a heredoc body fed to a shell that reads its commands from stdin runs as commands; a shell running a script
    # file (bash tools/kernel-msg.sh klodel - <<'MSG') hands the body to the script as data (E1: prose naming
    # "ps aux" in a message body)
    for h in lx['heredocs']:
        owner = max((sg for sg in lx['segments'] if sg['start'] <= h['op'] < sg['end']),
                    key=lambda sg: sg['depth'], default=None)
        if owner is None:
            continue
        ws = T.strip_wrappers(L.words(text, lx, owner))
        if T.shell_reads_stdin(T._drop_redirs(ws)):
            reasons += decide_text(text[h['bodyStart']:h['bodyEnd']], depth + 1, legacy)
    # the live substitutions of an unquoted heredoc body run as commands
    for h in lx['heredocs']:
        if h['quoted']:
            continue
        body = text[h['bodyStart']:h['bodyEnd']]
        subs = T.body_substs(L, body)
        for inner in ([body] if subs is None else subs):  # too many to split: the whole body (stricter)
            reasons += decide_text(inner, depth + 1, legacy)
    # interpreter code in the same command
    runs_interp = any(T.strip_wrappers(ws) and os.path.basename(T.strip_wrappers(ws)[0]['text']) in T.INTERPRETERS
                      for ws in segwords)
    if runs_interp:
        bodies = [text[h['bodyStart']:h['bodyEnd']] for h in lx['heredocs']]
        for ws in segwords:
            sw = T.strip_wrappers(ws)
            if sw and os.path.basename(sw[0]['text']) in T.INTERPRETERS:
                for k, w in enumerate(sw[1:-1], start=1):
                    if w['text'] in ('-e', '-c', '-p', '--eval', '--print'):
                        bodies.append(sw[k + 1]['text'])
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
