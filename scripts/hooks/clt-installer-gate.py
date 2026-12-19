#!/usr/bin/env python3
"""clt-installer-gate.py -- PreToolUse(Bash): an agent shell never starts the macOS "Install Command Line Developer
Tools" dialog (card efeedb88, Klodel 69603/69604; hibanapló 2026-12-18, Viktor).

Why: the root CLAUDE.md allows an admin or installer window on the owner's Mac only when it is announced first (ADMIN-
ABLAK CSAK BEJELENTVE, against phishing: an unannounced system window trains the owner to click "Install"). On
2026-12-18 a measurement ran "ln -sf /usr/bin/git ./foo && ./foo --version": an Xcode shim picks its tool by the name it
is run under, and for an unknown name it printed "requesting installation of command line developer tools" and the
system installer dialog started (pid 85360). Viktor's own guard (agents/viktor/tools/shim-name-gate.py) covered one
agent; this is the fleet's, built from it.

Round 4 (card 1de710fa, Viktor 69837, Klodel 69843/69853): the 5 cases of the class list that round 3 let through
are closed by class: tail -c +N is a start offset (a whole copy), not a count; pushd DIR / popd move the cwd like cd
(other forms leave it unknown); the xargs -I / -J replace string is an unknown part; ~name (a zsh named folder,
another user's home) and ~- are unknown parts, only ~ and ~+ are known.
Round 8 (card 8ba2437d, split off e2ee4107 by Klodel B 70126; Viktor's fresh probe 3d01d0eb, 14 confirmed cases):
closed by class. (a) A command word is read after repeat N, a [[ ]] / [ ] test and a leading here-string (the zsh
short form "if [[ x ]] CMD" / "while [[ x ]] CMD": round 10). (b) A variable written by a builtin (read,
typeset) is not trusted from the environment. (c) A backslash-newline is taken off before the literal text is read.
(d) ".." through any link the command makes is physical; past the made-folder cap no path is known, past the cap of
links into other folders no ".." is. (e) A glob also matches the shims the command copies into a folder. (f) A
substitution inside a double-quoted string a shell runs is counted once. (g) Counter-probes on the round-8 head: a
redirection operator holding "|", "&" or "!" (">|", ">!", "2>&1", "<&0") is one operator before a command word, not a
separator; coproc is a prefix word; several words before a ")" are a command, only one word is a case pattern; a
quoted or escaped "<" / ">" is part of a file name, never a redirection (main dropped such a word, so a shim copied or
linked under a name like ">o" passed).
Round 9 (card 826bd22a, Klodel 70275; the 8 cases left open by round 8, Viktor 70219 / 70234), with the class list
fixed on the card before the probe. (b): a name is trusted as a literal path only if EVERY write of it in the text is
an absolute literal path (an assignment, a for list) and no use comes before the first write; any other spot the name
stands as a word of its own (read, printf -v, typeset / declare / local / export without a literal, getopts, mapfile,
vared, select, NAME+=, NAME[i]=, ${NAME:=..}) makes it unknown at every use: $py, "$py" and ${py} alike; a rewrite
AFTER the literal writes is not caught (OPEN, below). (d), see round 10: after a link this command makes or moves that
the reader does not follow to its target (mv, cp -R / -P / -a, rsync, ditto, install or a hard ln of a link, of a path
the command made or of a path not known; an ln -s whose new path is not known; a link, copy or move call in code)
every ".." is unknown, as past the links cap (MADE_LINKS_CAP); an ln -s with a known source and new path stays
physical (daily "ln -sfn proj cur; cp cur/../a b"). Viktor's 7 rows of absolute-path writes (r8b-twice ...) stay
trusted (INFO, accepted in 70219).
Round 10 (card 0bf2f251, Klodel 70358 decision A; Viktor 70328 / 70346; the 4 cases round 9 left open, ALLOW on main
too), with the class list fixed on the card; the 4 cases are closed, the class is NOT (OPEN, below). (d) A ".." is
known only while every program the text runs is one this reader takes, BY ITS NAME, for a program that cannot make,
move or rename a link (NO_LINK: data and read-only tools, writers of bytes, the cd family and shell builtins, mkdir /
rm / touch / chmod / sed / find, git and gh subcommands that write no work-tree file); the linkers (ln, cp, mv, gmv,
rsync, ditto, install) decide by their own words as in round 9. After any other program every ".." is unknown: an
interpreter however its code comes (-c / -e, a heredoc, a here-string, stdin, a script file, -m; only a shell running
a string is read as shell), a script, source, tar / unzip, git checkout / switch / stash / an alias, gh pr checkout,
rename(1), make, npm, awk (system()), an alias, a non-literal command word, a function name. When the text holds a
form whose words run in another order than the text (a loop, trap, eval, source, coproc, a pipeline, "&", a command or
process substitution, which this reader reads after the commands) and a ".." became unknown, the whole text is read
again with every ".." unknown from the start, within the same time budget; plain "a; b" and "a && b" run in the order
of the text. (a) A word after a [[ ]] / [ ] test is a command word: the zsh short "if / while / until [[ x ]] CMD"
(SHORT_LOOPS, on by default), also "{ CMD }" after it (the elif short form is OPEN, below); a test with nothing after
it is data.
Round 11 (card 3634b8e6, Klodel 70655 decision B on Viktor 70648): the 17 cases round 10 left open (d1, d2, d3, a,
b) and Viktor's two hint-free forms are closed by a method change, not one form at a time. With a SIGNAL in the text (a
shim folder or a PATH lookup hint, the installer words, or ".." with a copying word) the text may use only a closed,
simple grammar, and anything else is refused ("unproven") before the reader looks at it: literal command words (an
absolute path, or a name without "/"); no prefix assignment, no compound, no function, no substitution as a command
word, no background "&", no process or arithmetic substitution; no word that changes lookup or defines code (hash,
alias, trap, eval, source, read, export, printf -v, ...); no git -c / --config-env / --exec-path; with a signal,
launchctl, tmux, screen, at, batch, crontab and ssh are refused in any form (PLAIN_SIGNAL_BAD). A command of the
copying class (find -exec, xargs, sh -c, an interpreter, osascript, dd, tee, install, cat / printf / echo into a file)
does not switch the grammar on; it turns the hint on (an unknown part may be a shim), and an interpreter's copy, link,
rename or run call takes literal arguments only. Two closed allowances keep the daily forms: a standalone NAME=value of
a name neither zsh nor bash uses (man zshparam, bash, zshmodules) and not in the environment, without an index; env -i
with PATH, HOME, LANG, LC_ALL, TMPDIR, USER, TERM only (a PATH of literal absolute folders) and an absolute command
word. The cost, measured on 14 days of the fleet's Bash calls: 2309 of 118998 unique calls refused, main 107 (Viktor
70648); the narrowing is backlog, planned / low.
NYITOTT after round 14 (OPEN, card 3a4cb03e; Klodel 71148 decision B on Viktor 71143: this head goes, it closes 28 of
the 35 fail-open rows of main 6e2c1268 in Viktor's independent 188-case probe and adds none): 7 FAIL-OPEN rows stay
open, each also fail-open on main. The gate judges a call by its literal arguments as written, not by what the call
opens at run time: (1) a runner's cwd (cwd= / cwd: / Dir.chdir / os.chdir) turns a relative literal ("cat", "git")
into a shim path (r14-call-py-runcwd, r14-call-js-runcwd); (2) an argument list written at run time (sys.argv[1:] =,
ARGV[0] =, process.argv) feeds fileinput / ARGF / <> a shim with no call argument (r14-call-py-fileinput-argv,
r14-call-rb-argf); (3) a binding by destructuring rename ({readFileSync: print}), alias import or getattr makes a
reader of another name (r14-bind-js-keyword-print); (4) a path is matched before it is normalised (".", "..", a
repeated "/"): /usr/lib/../bin/git is the shim (r14-argv-dotdot); and a tip, not counted, as its byte exactness is
not measured: a here-string of a command substitution that reads a shim, into python, into a file
(r14-stdin-herestring-sub). 4 overblocks of this head that main allows are open on the same card: the final fd target
of a redirect (1>&2 2>x writes no stdout into x), a length / count sink (wc -c, php strlen) is no copy, php -r with no
shim path is no read. Until 3a4cb03e closes them, these rows are NOT proven safe by this hook.
Round 14 (card 55a4090f, Klodel 71013 plan A on Viktor 71006) closes the 13 rows round 13 left open (all ALLOW on
round 12 too), by class on three axes, not by more call shapes. (1) Any call form: a call is found by its "(" (every
"(" outside a string that does not group: r14_calls, so "?.(", a comment before the "(", perl $f->(p), &{...}(p),
sub{...}->(p), ruby ->(p){}.(p), IO::File->new(...)); perl / ruby calls without "(" with a non-literal argument
(r14_noparen_read: open my $h, "<", EXPR; File.binread EXPR) and members called without "(" (p.binread, $h->getline);
and a method's receiver is an argument too (p.read_bytes(), (Path(a) / b).read_bytes(), Path(a).joinpath(b), five
live fail-opens of round 13 found this round), a literal only when proven: a namespace never bound again, or a chain
of literal-only calls whose literals spell no part of a shim path (r14_recv_literal); names that never read a file's
bytes are an allowlist (R14_NONREAD); adjacent literals ("/u" "sr/bin/git") are a value built from parts. (2) A copy
with no call: a shim among an interpreter's words after its code, or on its stdin through "<", is refused unless the
code only reads and prints with its stdout on the terminal (perl / ruby -p / -n, <>, ARGF, @ARGV). (3) stdin to
stdout: a source's raw bytes piped into an interpreter are refused when its stdout goes to a file, its code writes or
runs, or no code is on the line. NOT MODELLED, as before: a script file run with a shim among its arguments (the
script's own text is not read; it may name the shim itself). A name the code binds is a name like any other
(r14_bound): a keyword, an allowlisted (R14_NONREAD) or a write-only name the code assigns, imports as, defines or
sets as an attribute (my = open, write = open, P.upper = P.read_bytes, ruby def upcase; binread) is judged as a
call. php / lua / swift / pwsh join the Tcl family (D): no sink word of theirs is known, so their code is refused
when the hint or the switch is on. AppleScript reaches a file or runs one through any app's verbs (Finder / System
Events / TextEdit open, launch, login items, duplicate, read POSIX file) and through raw codes («class psxf»), so a
word list cannot hold it (11 probe forms passed on main 6e2c1268): under the hint it is proven only in a closed
read-only grammar (r14_as_readonly: System Events process / window names, a notification, a quit, an "is running"
test, a do shell script of one literal that (C) judges as shell). The perl timeout prefix (perl -e 'alarm N;
exec @ARGV' CMD) also takes setpgrp(0,0) and $SIG{NAME} = "DEFAULT" / "IGNORE"; CMD is judged as the command.
Measured on the round-14 head: the round-13 probe (Viktor's, 187 cases) 0 FAIL-OPEN and 35 OVERBLOCK (main 6e2c1268:
13 and 34; the one new overblock is a copy whose code holds a /usr-like chain literal); the 14-day replay of the
fleet's 163952 Bash calls, both modules on the same rows: 12 rows refused only by the head (a non-literal call's
result written, a "bin" chain literal, heredoc code whose output is not known, swift under the hint, an AppleScript
set, and one line piping into osascript whose other strings are read as its code), 3 only by main (System Events
reads, allowed on purpose).
CLOSED in round 12 (card d9e5f31f, PR 524, main faf86476, Viktor 70855 MEHET + HASH-OK): the round-11 OPEN classes
(e1) a byte copy in interpreter code through read + write outside the call list and (e2) a run or link call without
parentheses, on stdin or joined at run time, are read by class, not by a call list: (B) the read side, any call with a
non-literal argument is a possible read of a shim (write-only calls excepted) when the code writes or its stdout goes
into a file or a pipe; (A) the run / link names without "(", CORE:: / Kernel. prefixes, perl pipe open, qx / %x /
backtick with interpolation, the eval family; (C) AppleScript do script / do shell script / run script / load script,
ASObjC and JXA; (D) Tcl family code under the hint. Measured on the round-12 head: Kernel's axes.py 46 cases, 28
fail-open on round 11 (2f48a3e4), 0 on round 12; Viktor's vprobe2 26 cases, 0 (70785). Round 13 (card 5c2560fa,
Klodel 70908) closes two forms round 12 missed (Viktor 70885 / 70889): a read through a call on a call's result
(R12V_CALL) and a text read that keeps the file's bytes (code_has_sink, r13_text_read_keeps_bytes). The class
(Viktor 70914 / 70915): a text read is a byte read unless its decode is proven strict - a literal utf-8 / ascii
encoding (every shim's first byte 0xca fails both), or none (and no newline=) under a locale proven UTF-8: no locale
name assigned in front of the command running the code or reading its heredoc / here-string, the shell's LC_ALL / LC_CTYPE / LANG (the hook's environment plus what the text
assigns or exports) naming UTF-8, no PYTHONIOENCODING or PYTHONUTF8=0, and no setlocale / locale module or LC_* /
LANG write to os.environ in the code; and no errors=, codecs, TextIOWrapper or reconfigure anywhere in the code.

Round 6 (card e2ee4107, split off fb884720 by Klodel 69981; Viktor 69978: 25 probe cases + 7 of his own), the
structural plan A with the class list fixed before the probe: K2, the core: when the text holds ANY form that changes
the cwd or makes a folder (cd family, eval, env -C, mkdir, ln, cp -R/-a, rsync, ditto, an unpacker, install -d,
symlink / copytree / makedirs in code), a relative source whose name is a shim's in a shim folder, or is not known,
is refused: the reader does not have to follow the form. K1: a full state list (cwds seen, folders made) is an unknown
state, never a silent drop (past the made-folder cap a path that does not exist yet is unknown). K3: option names are
matched with the quoting and every "_" taken off, any case (PHYSICAL is chase_links), and a shell started with a
cd-changing letter (zsh -J/-N/-T/-w, sh/bash -P, set -P) makes every cd unknown; printf / echo text piped into a
shell is also read with its \n and \t turned into line breaks. K4: a ".." goes up from the RESOLVED folder before it
(a link, or a folder this command makes), as the kernel does. K5: a glob past GLOB_CAP (4096) matches is unknown.
Round 5 (card fb884720, Viktor 69882, Klodel 69884): the four classes are read structurally, only the EXACT forms are
known and every other form is unknown (refused where a shim may follow): the cwd follows only "cd", "cd DIR", "pushd DIR"
and a plain "popd" (chdir too; no option, no "-", no +N, no OLD NEW, no relative DIR while CDPATH is set; "dirs" with
arguments forgets the stack), and after any other form every unknown part may be a shim; $PWD / $OLDPWD follow the cwd;
dd's size is known only for "if= of= [bs=<decimal>] count=<digits>"; xargs options are read the getopt way (clusters,
GNU -i / --replace); only ~ (HOME) and ~+ (the cwd) are known, any other tilde word (a quoted or escaped ~, ~name,
~-, a ~ after "=" in dd) is an unknown part that may name a shim folder whatever the text hints (Viktor 69925).
Round 5b (Viktor 69953 fresh probe, 20 open cases, all of the cwd class): a cd the reader follows may not take
effect (a subshell, a pipeline element, "&", a failed cd, false && cd, a function body, env / nohup / command cd), so
every cwd entered stays possible to the end of the command: a relative source is a shim if it is one against ANY cwd
seen (each kept as written and resolved: "../bin/git" from a link into /usr/bin is physical; a relative cd DIR is noted
against each of them), and once a seen cwd lies in a shim folder every unknown part may be a shim; once a seen cwd is
in, above (/, /usr) or made from a shim folder, $PWD / $OLDPWD / ~+ are unknown (else they follow the cwd); popd on a stack the reader does not hold, pushd without DIR and dirs DIR make the cwd
unknown (args or not); CDPATH, the zsh cdpath array and cdable_vars anywhere in the text make a relative cd DIR
unknown; autocd, autopushd, chase_dots / chase_links, posix_cd, pushd_minus / pushd_to_home (any spelling, set -J /
-N / -T / -w) make every cd form and the cwd unknown. Found by Kernel in the same round (main lets it through too): a
folder the command makes from a shim folder, one above or one below it (ln -s /usr/bin l, cp -R, rsync -a, ditto,
os.symlink / copytree in code) does not exist when the hook runs, so a path under it is read as its source path
("ln -s /usr/bin l; cd l; cp git x").

Round 3 (Viktor 69744): the gate no longer starts from "allow unless a known shape is dangerous". A TRIGGER in a
command (a word that names a shim, the installer's name or bundle id, xcode-select or softwareupdate) passes only where
the reader PROVES that the word stands in a data position or in a shape it fully understands; anything else with a
trigger, an unknown runner or an unknown option included, is refused ("unproven", fail-closed).
Round 3, after an independent probe (a fresh writer who did not see the tests): sh/bash/zsh -c anywhere in the options
(-cx, -c -x; the command is the first operand), node -pe, perl -l/-0 with digits only, the stdin reader read with the
same per-family option table (-o, --rcfile, ruby -E/-C, osascript -l, "| (sh)"); xcode-select and softwareupdate with an
argument this reader cannot see ("$@", $F, $(..), xargs) are unproven; a runner word held in $X / ${X:-word} is judged;
$(..) inside $((..)) and nested in an expanding heredoc runs; the output of a substitution run by eval, sh -c or as
the command word is code; a decoder (base64 -d, xxd -r, gunzip, tr ..) piped into a shell or interpreter is unproven;
raw file primitives (io.FileIO, os.open/read/write, File.new, perl open FH / print FH / readline, node fs, cpSync,
getBuiltinModule, open() with a variable mode) are sinks; os.exec* under an import alias; JXA doShellScript is a shell
call; PATH lookup by the mode bits (a sandbox that denies exec makes access() lie). These are caught only in the
parenthesised, listed call forms; a read + write byte copy (node fs too) and JXA doShellScript in the forms of the
round-11 (e1) / (e2) above were not, until round 12 read them by class.

What is refused (exit 2):
  link_copy      a shim's bytes or a link to it under ANOTHER file name: ln, cp, ditto, rsync, install, link, mv, and
                 cat/tee/dd/head/tail/pv/curl file:// into a file, a pipeline that carries the bytes into a file
                 (cat shim | tee f), and in code symlink/link/copy*/FileUtils/Path.symlink_to (either argument
                 order), an argument list naming a command, or a shim read as bytes (open rb, readFileSync,
                 createReadStream ...) with any write, copy, pipe or stream in the same code. Options are read per tool
                 from the local man pages (ln, cp, mv, install, ditto, openrsync): which letters take a value; an option
                 the table does not know leaves the command unproven. The SOURCE decides, not its folder: is_shim()
                 reads the file (a regular Mach-O file naming libxcselect.dylib). Paths are resolved against the
                 payload's cwd, the command's own cd / pushd / popd and VAR= / export (${VAR:-word} too), the
                 environment, ~ and ~+ (~name and ~- are unknown), for-loop
                 words (source and destination substituted together), brace lists, globs, $(which X) / $(command -v X)
                 (looked up on PATH), find START -name PAT -exec .. {} (the matches), $(mktemp ..) (a new empty path).
                 A relative symlink target is resolved against the link's own folder (a dangling link runs nothing).
                 A partial copy (head/tail -c N, dd count= smaller than the file; tail -c +N is an offset, never
                 counted as partial) is not a runnable shim. An unknown part ($(..), an unset variable, the replace string of
                 xargs -I / -J, {} of find without -name, ~name) counts as a possible shim ONLY
                 if the command also names a shim folder (/usr/bin, /usr/libexec, /usr), which / command -v / whence
                 / type -p / xcrun, or runs from under /usr (Viktor 69744: else the daily find -exec cp {} and
                 cp "$(ls ..)" would be refused).
  rename         a shim run under another argv[0]: exec -a (an empty name too), exec -l and the "-" precommand (a
                 leading dash), an EXPORTED zsh ARGV0 (a prefix assignment or export / typeset -x; bash and sh ignore
                 it), bash hash -p, zsh hash name=path, a command word whose file is a shim of another name (GIT on a
                 case-insensitive disk, a renamed link); in code os.exec*/os.spawn*/posix_spawn, executable=, node
                 argv0, perl exec/system {..}, ruby exec/spawn/system/popen([path, name]) -- unless argv[0] is the
                 shim's own name. A bare name counts when PATH finds a shim.
  xcode_install  xcode-select --install (any case, -install, --inst..., $'..' escapes decoded).
  swupdate       softwareupdate with an install flag (-i in a short cluster, --install).
  installer      the installer app, its bundle id com.apple.dt.CommandLineTools.installondemand or its on-demand
                 daemon started: open (-a, -b, path, glob, prefix of the name, a variable holding it), the
                 Contents/MacOS binary, launchctl other than its read and stop verbs (asuser and submit: the command
                 they run is judged), AppleScript/JXA/Cocoa tell / launch / run / activate / open application (id)
                 "..", Application(".."), launchApplication.., a bundle-id lookup.
  unproven       a trigger outside a proven position (see below).
  unclosed       text the scan cannot close (a quote, heredoc or substitution) that holds a danger word.

Proven positions. Shell: the data commands (echo, printf, grep, cat/head/tail without a copy, shasum, base64 and xxd
encoding, ls, stat, file, otool, wc, find without -exec, which ...) whose output flows only into non-running sinks (no
shell, interpreter, xargs, awk system(), decoder; sed and raw shim bytes into no file); git and gh (not alias, config,
rebase/bisect/submodule exec forms, -c with "!"); the handlers above when they understood every word; a shim run under
its own name; assignments, cd, for, export; the code argument of an interpreter (-c/-e, glued -c'..' too), which is
judged as code (options read per interpreter family from its man page: python3, perl, ruby, node, sh/bash/zsh,
osascript, php; the first operand ends them); the argv of such code when the code has no sink, no write, and no byte
read into a redirect or pipe; a sed script and an awk program that runs no command (no system(), getline or single |); a
script file's arguments (NOT MODELLED) after the runner check below. Heredoc and here-string bodies: an interpreter
reading stdin judges them as code; a known data consumer (cat, tee, git, curl, a script file) reads them as data; any
other consumer with a trigger in the body is refused. A process substitution read as a script (source <(..), bash <(..),
sh < <(..), python3 <(..)) with a trigger inside is refused. Code: every trigger occurrence (a string or bare text
naming a shim, the installer words) must lie inside a span a code rule proved: a same-name link or copy, an own-name
exec, a byte read with no write in the code, a shell string judged as shell (system, popen, exec, perl/ruby backtick,
qx, %x, a JavaScript template literal only as a shell call's argument), an argument list judged as a command, a
print/len/stat/exists-like call, a quit-only tell or an "is running" test. os.chdir/process.chdir/Dir.chdir with a
literal is followed. A comment naming a shim path counts as unproven.

How the command is read: a quote-, comment- and heredoc-aware scan ($'..' decoded: \\xHH, octal, \\u, \\c; an empty
quoted word kept as an argument), then pipelines of simple commands. Prefix words with their option arguments are
skipped (sudo -u X, env -u X / -S str / -Sstr, nice -n N, xargs -I X, arch -arch X, repeat N, script [opts] file, exec
-c, if/then/while/until/!/eval/builtin/command/noglob/coproc/time/caffeinate, sandbox-exec -f/-n/-p/-D X, perl -e 'alarm
N; exec @ARGV', find -exec; a prefix by its path too). An unknown command word or a script file: each later word that
could start a command (found on PATH, or a path to an executable file) is judged as one, three runner levels deep (16,
6, 3 words); xcode-select, softwareupdate and the installer words in code that has a sink must lie in a proven span too.
Allowed on purpose: quitting the dialog, pgrep/ps/grep of its name, xcode-select -p, launchctl print/kill/disable
(only in a text with no round-11 signal: with a signal, launchctl is refused in any form, PLAIN_SIGNAL_BAD),
open -R (reveal), reading or hashing a binary, a shim under its own name, a copy of a non-shim (/usr/bin/true,
/bin/sleep), exec -a of a non-shim.
Shims measured 2026-12-18 on the mini (macOS 27.0.1, files naming libxcselect.dylib): /usr/bin 107 of 923,
/usr/libexec 3 of 397, /bin /sbin /usr/sbin 0; the marker at most at byte 21209. Not shims: a folder, socket or FIFO
(never opened), a file the agent may not read, a OneDrive/iCloud dataless stub, a name too long to exist.
Time: every path, PATH lookup, glob and copy decision is cached per command; past 1.5 s the command is refused
("budget", fail-closed), under the hook's 10 s limit.

NOT MODELLED (an accident guard, not a boundary: every agent runs as the same macOS user; the sandbox profile is the
boundary for sandboxed agents, card 0031d482): a script file the command runs (python3 x.py, bash f.sh, a file written
by cat <<X and run later) and what such a script reads on stdin, a variable holding a whole command (sh -c "$CMD",
eval "$X"), names and paths built in code at run time (an f-string or template whose START is a code variable), an
unknown part with no shim-folder / which hint (see link_copy), xcrun <unknown tool>, a link made by an earlier Bash
call and run later, archive tools (tar, pax, cpio, ditto -c/-x), nesting deeper than 6 code contexts, a runner chain
deeper than 3 levels (a script that runs a script that runs a script ...; each level's command words are judged).
Code with no sink (nothing that can run, link, copy, open an app or read bytes: SINK_RX, READB_RX) is data: its
strings are not checked; every sink keeps the proven-position check.
Deny log: store/clt-installer-gate/deny.jsonl (time, rule, sha256 of the command; never the command). A malformed
payload passes (as the other Bash gates); an error inside the gate refuses (fail-closed).
Test: scripts/hooks/clt-installer-gate_test.py
"""
import bisect
import errno
import fnmatch
import functools
import glob as globmod
import hashlib
import json
import os
import re
import shlex
import stat
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
STATE = os.path.join(ROOT, 'store', 'clt-installer-gate')
DENY_LOG = os.path.join(STATE, 'deny.jsonl')
MAX_DEPTH = 6
QS = '\x01'      # a quoted space or separator after the scan (non-ASCII ones): never splits a word or a command
QBASE = 0xE000   # a quoted ASCII space or separator c is chr(QBASE + ord(c)): kept in its word, restored by plain()
QRX = re.compile('[\x01\ue000-\ue07f]')
QT = chr(QBASE + ord('~'))  # a quoted or escaped "~" (qmark): never a tilde expansion
UNK = '\x02'     # a substitution's value inside a word: unknown
MKT = '\x03'     # $(mktemp ...): a path that did not exist before this command, so it holds no shim
EMPTY = '\x04'   # an empty quoted word ('' or ""): a real, empty argument
WHL, WHR = '\x05', '\x06'  # $(which NAME): the PATH lookup of NAME
MKTEMP_RX = re.compile(r'\s*(?:/usr/bin/)?mktemp(?:\s|$)')
WHICH_RX = re.compile(r'^\s*(?:(?:/usr/bin/)?which|command\s+-[vV]|type\s+-[pP]|whence\s+-p|(?:/usr/bin/)?xcrun\s+'
                      r'(?:-f|--find))\s+([\w.+-]{1,100})\s*$')
SEPS = set(';&|()`\n')

SHIM_MARK = b'libxcselect.dylib'
SHIM_DIRS = ('/usr/bin/', '/usr/libexec/')  # where shims were measured (see the docstring); only for unknown parts
SHIM_READ = 1 << 20
SF_DATALESS = 0x40000000  # sys/stat.h
MACHO_MAGIC = {bytes.fromhex(h) for h in ('cafebabe', 'cafebabf', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe',
                                                 'bebafeca', 'bfbafeca')}
# the trigger words (Viktor 69744): the installer's name and id, xcode-select, softwareupdate
INST_WORD = re.compile(r'(?i)xcode-select|softwareupdate|installondemand|commandlinetools|command\s+line\s+developer\s+'
                       r'tools')
SHIM_ABS = re.compile(r'/usr/+(?:bin|libexec)/+[\w.+-]{1,100}')
# a hint that an unknown part may be a shim: a shim folder, a PATH lookup, xcrun, or the installer words
HINT_RX = re.compile(r'(?i)(?:^|[^\w])usr(?:/+(?:bin|libexec)|/*(?=[\s;&|)<>]|$))|libexec|\b(?:which|whence|xcrun|'
                     r'xcode-select)\b|command\s+-[vV]|type\s+-[pPa]|commandlinetools|installondemand|command\s+line\s+'
                     r'developer')
# zsh options that change where a cd goes (names: any case, "_" ignored, measured 2026-12-18 on the mini's zsh:
# setopt CD_able_Vars, set -o AUTO_cd and options[autocd]=on all take); in the text they make every cd form unknown and
# the cwd unknown from the start (round 5b, Viktor 69953). autocd: a folder name alone is a cd.
CD_OPT_RX = re.compile(r'autocd|autopushd|chasedots|chaselinks|physical|posixcd|pushdminus|pushdtohome')
# a relative cd DIR may go elsewhere: CDPATH, the zsh cdpath array tied to it (Viktor 69953: "cdpath=(D); cd /tmp;
# cd ub" passed), cdable_vars (cd NAME goes to $NAME); any mention in the text, however it is set
CD_REL_RX = re.compile(r'(?i)cd_*path|cd_*able_*vars')
# round 6 (card e2ee4107, Klodel 69981 plan A): any form in the text that changes the cwd or makes a folder. With one,
# a relative source whose name is a shim's (or not known) is refused: the reader does not have to follow the form.
CWD_FORM_RX = re.compile(r'(?<![\w-])(?:cd|chdir|pushd|popd|dirs|eval|mkdir|ln|gln|rsync|ditto|tar|unzip|pax|cpio|'
                         r'symlink\w*|copytree|makedirs|mkdtemp)(?![\w-])'
                         # options right after the word (BSD cp takes them only there); linear, no rescan per word
                         r'|(?<![\w-])env\s+(?:[^\s;&|]+\s+){0,20}?(?:-\w*C|--chdir)'
                         r'|(?<![\w-])g?cp\s+(?:-[^\s;&|]*\s+)*-(?:\w*[Rra]|-recursive|-archive)'
                         r'|(?<![\w-])g?install\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*d(?![\w-])')
# the forms of CWD_FORM_RX the reader does NOT follow: a cwd or a folder they make is not known (eval, env -C, a chdir
# or a link / copy in code, an archive's content). With one, a relative source whose name is not known (a glob, a
# variable, a substitution, "." / "..") is refused too; after the forms it follows (cd DIR, pushd, mkdir, ln, cp -R,
# rsync) the cwd and the made folders are known, and only a shim's name is refused (replay: "mkdir -p d && cp a/* d/").
# fc -l only lists the history (round 7, Viktor 70046 k2-fc-list: no cd happens); fc -e / -R / a bare fc may re-run one
CWD_UNFOLLOWED_RX = re.compile(r'(?<![\w-])(?:eval|chdir|tar|unzip|pax|cpio|symlink\w*|copytree)(?![\w-])'
                               r'|(?<![\w-])fc(?![\w-])(?!\s+-[A-Za-z]*l[A-Za-z]*(?![^\s;&|]))'
                               r'|(?<![\w-])env\s+(?:[^\s;&|]+\s+){0,20}?(?:-\w*C|--chdir)')
# every cd word in the text (quotes and backslashes taken off) must stand where a command starts in the scanner's
# neutral text (outside quotes and heredoc bodies): a cd in an alias, a trap, a string run later, a body written to a
# file and sourced is not one the reader follows, and then the cwd is not known for sure. Not a count of the cds the
# reader followed: a loop, xargs or a function judges one cd many times.
CD_WORD_RX = re.compile(r'(?<![\w./-])(?:cd|pushd|popd)(?![\w-])')
# a regex for "a command start, assignments, then cd" was quadratic on a text with no blank (ReDoS probe 12-18, 2,1 s
# cut): split into segments and words instead (linear; python 3.9 has no possessive quantifier)
CD_SEG_SPLIT = re.compile(r'[;&|(){}\n]')
CD_PREFIX_WORDS = frozenset(('do', 'then', 'else', 'elif', 'if', 'while', 'until', 'time', 'builtin', 'command', 'noglob',
                             'nocorrect', 'exec', 'nohup', '!'))
ASSIGN_WORD = re.compile(r'\w+=')


def cd_starts(neutral):
    """The segments of a neutral text whose command word (after keywords and assignments) is cd / pushd / popd."""
    n = 0
    for seg in CD_SEG_SPLIT.split(neutral):
        words = seg.split(None, 17)[:17]
        k = 0
        while k < len(words) - 1 and (words[k] in CD_PREFIX_WORDS or ASSIGN_WORD.match(words[k])):
            k += 1
        if k < len(words) and words[k] in ('cd', 'pushd', 'popd'):
            n += 1
    return n
# a shell started with a cd-changing option letter: zsh -J/-N/-T/-w, bash/sh -P (and set -P); the text is unquoted first
SHELL_CD_LETTER_RX = re.compile(r'(?<![\w-])(?:zsh|bash|sh|ksh|dash)(?:\s+-[A-Za-z]+)*\s+-[A-Za-z]*[JNTwP]'
                                r'|(?<![\w-])set\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*P')
CD_OPT_LETTERS = set('JNTw')  # set -J autocd, -N autopushd, -T cdablevars, -w chaselinks (measured, zsh -f)
# round 6, K5: a glob's matches are judged in full up to this many (over every cwd the word may stand in), never cut
# short; past it the glob is unknown. 256 refused daily copies: since round 5b a relative glob is matched in every cwd
# seen (14-day replay: "cd KULDES; for f in *; do cp ..."). The cost is bounded by the hook's time budget (fail-closed).
GLOB_CAP = 4096
# Round 7 (card e2ee4107, Klodel 70051 plan A, Viktor 70046): what may change the cwd or a cd option is decided on the
# word AFTER the shell's own unquoting, never on the raw spelling. (1) The forms above are also looked for in the
# literal text: every $'...' decoded, the quotes and backslashes taken off ("e\val", "env '-C'", "trap $'c\x64 ..'",
# "setopt $'cdable\x76ars'", "zsh -$'T'"). (2) A word that sets an option is not literal ([$`*?[] in it, or setopt -m
# PATTERN): every cd form is unknown ("setopt cdable${:-}vars", "setopt -m 'cdab*'"). (3) A command word that is not
# literal (a parameter, a substitution, a quote join, a glob, a brace: "${:-cd} /usr/bin", "c$()d", "c${UNSET}d") is a
# form this reader does not follow: what it runs is not known, so a relative source named like a shim (or not known)
# is refused, as after eval.
ANSI_Q = re.compile(r"\$'((?:[^'\\]|\\.)*)'")
OPT_CMD_RX = re.compile(r'(?<![\w-])(?:setopt|unsetopt)(?![\w-])[^;&|\n]*|(?<![\w-])set\s+[-+][^;&|\n]*'
                        r'|(?<![\w-])options\[[^\]\n]*\]'
                        r'|(?<![\w-])(?:zsh|bash|sh|ksh|dash)(?:\s+[-+][^\s;&|]*)+')
OPT_NONLIT = re.compile(r'[$`*?\[]')
OPT_DASH_NONLIT = re.compile(r'(?<!\S)[-+][^\s]*[$`*?\[]|(?<!\S)[-+]o\s+[^\s]*[$`*?\[]|(?<!\S)[-+]m(?!\S)')
NONLIT_CMD_WORD = re.compile('[$`*?\\[{}\\\\\x02\x04\x05\ue020]')
REDIR_WORD = re.compile(r'\d*[<>]')
REDIR_BARE = re.compile(r'\d*(?:[<>]+|[<>]&|&>>?)')  # an operator alone: the next word is its target, not a command
# round 8 (g): a redirection operator that holds a separator mark (">|", ">>|", ">&", "<&") or zsh's ">!" is one
# operator, not a pipe or a background "&": folded to its plain form before the text is split into commands
REDIR_FOLD = re.compile(r'(\d*)(>>?)[|!]|(\d*)([<>])&')
# the command separators; a "{" / "}" only as a group word (a brace in a word is brace expansion: not literal)
NL_SPLIT = re.compile(r'([;&|()\n]|(?<![^\s;&|()])\{(?=\s)|(?<![^\s;])\}(?![^\s;&|)]))')
HERESTR_LEAD = re.compile(r'(^\s*|[;&|(){\n]\s*)(\d*<<<)')  # round 8 (a): a here-string before the command word
PARAM_EXP = re.compile(r'\$\{[^{}]*\}')  # a ${...} expansion: one unknown part (\x05), not split at its braces
EXT_PATH = re.compile(r'/[\w./@+-]+')
NL_ASSIGN = re.compile(r'\w+(?:\[[^\]]*\])?\+?=')  # a=, a+=, a[i]=: an assignment, not a command word


def ext_var(w, text, env):
    """A command word that is a variable whose every value is an absolute literal path (each assignment in the text,
    or the environment's if none): an external program, which cannot change the shell's cwd (round 7b; 14-day replay:
    "py=/usr/bin/python3 ... $py -I x.py"). Round 9 (b): only if the text writes it in no other way."""
    m = re.fullmatch(r'\$(\w+)', w)
    if not m:
        return False
    lit = lit_writes(m.group(1), text)
    if lit is None:  # no write in the text: the environment's value
        v = (env or {}).get(m.group(1))
        return isinstance(v, str) and bool(EXT_PATH.fullmatch(v))
    return lit


@functools.lru_cache(maxsize=64)
def lit_writes(name, text):
    """True if every write of NAME in the text gives it an absolute literal path, False if one does not (a builtin
    write, a use before the first write, a value that is not one), None if the text does not write it. Cached:
    nonlit_cmd_word asks once per command word, on the same text (n "$py" words read whole n times was quadratic,
    on main too)."""
    n = re.escape(name)
    # round 9 (b), card 826bd22a: a name is trusted as a literal path only if EVERY write of it in the text is one
    # (an assignment or a for-list of absolute literal paths) and no use comes before the first such write. Every
    # other spot the name stands as a word of its own is a write this reader does not follow (read, printf -v,
    # typeset / declare / local without a literal, getopts, mapfile, vared, read NAME?prompt, NAME+=, NAME[i]=,
    # ${NAME:=..}, select, a zsh "for NAME (..)"): the name is unknown at every use, quoted or braced alike.
    writes = []
    vals = []
    for a in re.finditer(r'(?<![\w$])%s=([^\s;&|)]*)' % n, text):
        writes.append(a.start())
        vals.append(a.group(1))
    fors = []
    for f in re.finditer(r'(?<![\w-])for\s+(%s)\s+in\s+([^;\n]*)' % n, text):
        writes.append(f.start())
        fors.append(f.start(1))
        vals += f.group(2).split() or ['']
    first_use = next((u.start() for u in re.finditer(r'\$\{?%s(?!\w)' % n, text)), None)
    if writes and first_use is not None and first_use < min(writes):
        return False  # a use before the first literal write: its value comes from elsewhere
    write_at, for_at = set(writes), set(fors)
    # the name as a word of its own: "read py", "printf -v py", "typeset py", "py+=", "py[0]=", "${py:=..}", "py?x"
    # (round 8 (b) read only this when the text had no literal write; round 9 reads it always)
    for o in re.finditer(r'(?<![\w$.\-/@:%%])%s(?![\w.\-/@])' % n, text):
        p = o.start()
        if text[max(0, p - 2):p] == '${':
            if text[o.end():o.end() + 1] != '}':
                return False  # ${NAME:=..}, ${NAME=..}, ${NAME:-..}, ${NAME%..}: not a plain use
            continue
        if p in for_at or (text[o.end():o.end() + 1] == '=' and p in write_at):
            continue
        return False  # a write this reader does not follow
    if re.search(r'(?<![\w-])-v\s*%s(?!\w)' % n, text):
        return False  # printf -vNAME (bash): written without a space
    if not vals:
        return None
    return all(EXT_PATH.fullmatch(v) for v in vals)
# The text this hook reads whole: past it the command is refused ('budget', fail-closed) before any costly reading.
# 14-day replay 12-18: 154 751 Bash calls, the longest 26 846 characters; a 500 KB backtick chain took 15 s (Viktor
# 70046), over the hook's 10 s limit, before the time budget could be checked. 128 KB keeps the ~100 KB harmless
# controls of the independent probes readable; the backtick chain under it ends within the budget (2 s at load 18).
MAX_CMD_CHARS = 131072


def literal_text(cmd):
    """The text with every $'...' decoded and the quotes and backslashes taken off (linear)."""
    return re.sub(r'[\'"\\]', '', ANSI_Q.sub(lambda m: decode_ansi(m.group(1)), cmd.replace('\\\n', '')))


def opt_unlit(lit):
    """An option-setting word that is not literal, or setopt -m PATTERN (round 7, K3)."""
    for m in OPT_CMD_RX.finditer(lit):
        seg = m.group(0)
        if seg.startswith('options['):
            if OPT_NONLIT.search(seg[8:-1]):
                return True
        elif seg.startswith(('setopt', 'unsetopt')):
            if OPT_NONLIT.search(seg) or re.search(r'(?<!\S)[-+]m(?!\S)', seg):
                return True
        elif OPT_DASH_NONLIT.search(seg):
            return True
    return False
RENAME_TEXT = re.compile(r'\bexec\s+(?:-\w+\s+)*-\w*[al]\b|\bARGV0=|\bargv0\b|\bhash\s+-p\b|\bexecutable\s*=|^\s*-\s+\w')


def nonlit_cmd_word(cmd, depth=0, ctx=None):
    """A command word that is not literal, in the neutral text, in a substitution or in a string a named shell runs
    (round 7, K2)."""
    if ctx is not None:
        ctx.tick()
    # round 8 (a): scan erases a here-string operator, so in "<<< x CMD" the word x would read as the command word; a
    # marker keeps a LEADING one (only there: next to a command word scan reads a here-string fed to a shell)
    s = scan(HERESTR_LEAD.sub(lambda m: m.group(1) + ' \x0e ' + m.group(2), cmd.replace('\\\n', '')), None)
    t = ''.join(s.out)
    for _ in range(4):  # nested ${..${..}..}: innermost first
        t = PARAM_EXP.sub('\x05', t)
    t = REDIR_FOLD.sub(lambda m: (m.group(1) or '') + m.group(2) if m.group(2) else m.group(3) + m.group(4), t)
    parts = NL_SPLIT.split(t)
    env = ctx.vars if ctx is not None else None
    prev = None
    arr = False
    for k in range(0, len(parts), 2):
        nxt = parts[k + 1] if k + 1 < len(parts) else None
        if arr:  # the element list of a=( ... ): words, not commands (a $(..) in it is read through s.code)
            arr = nxt != ')'
            prev = nxt
            continue
        # "pattern)" of a case: not a command; round 8 (g): only one word is a pattern, more words before a ")" are the
        # last command of a group ("( >|f CMD)", "(true; CMD)") and are read
        if nxt == ')' and prev != '(' and len(parts[k].split(None, 1)) <= 1:
            prev = nxt
            continue
        prev = nxt
        ws = parts[k].split(None, 17)[:17]
        if nxt == '(' and ws and NL_ASSIGN.fullmatch(ws[-1]):
            arr = True
        j = 0
        while j < len(ws):
            w = ws[j]
            if w in CD_PREFIX_WORDS or ASSIGN_WORD.match(w) or NL_ASSIGN.match(w):
                j += 1
                continue
            if REDIR_WORD.match(w):
                j += 2 if REDIR_BARE.fullmatch(w) else 1
                continue
            if w == '\x0e':  # a leading here-string: its word follows the marker
                j += 2
                continue
            if w == 'repeat':  # zsh "repeat N CMD" (round 8 a)
                j += 2
                continue
            if w == 'coproc':  # "coproc CMD" (round 8 g): the next word is the command word
                j += 1
                continue
            if w in ('[[', '['):  # a test before the command: zsh "if [[ x ]] CMD" (round 8 a)
                close = ']]' if w == '[[' else ']'
                if close in ws[j + 1:]:
                    j = ws.index(close, j + 1) + 1
                    continue
                break
            if NONLIT_CMD_WORD.search(w) and not ext_var(w, cmd, env):
                return True
            break
    if depth < 8:
        for kind, text in s.code:
            if kind in ('sub', 'force', 'shell', 'cshell', 'zshell', 'czshell') and nonlit_cmd_word(text, depth + 1, ctx):
                return True
    return False


def glob_part_match(path, pattern):
    """A path matches a glob part by part ("*" does not cross "/"), as the shell matches it (round 8 e)."""
    a, b = path.split('/'), pattern.split('/')
    return len(a) == len(b) and all(fnmatch.fnmatchcase(x, y) for x, y in zip(a, b))


def cd_commands(cmd, depth=0, ctx=None, seen=None):
    """The cd / pushd / popd words that start a command where this reader judges shell text: the neutral text and,
    inside it, every substitution and every string a named shell runs (round 6, K2; "W=$(cd d && pwd)" is daily).
    A substitution inside a double-quoted string a shell runs is reported twice, by this scan and by the string's
    own: the string's copy is not counted again (round 8 f: counted twice it hid a cd the reader does not follow;
    14-day replay: two equal "$(cd run && pwd -P)" at one level are two). Fewer starts = a cd word unsure."""
    if ctx is not None:
        ctx.tick()
    s = scan(cmd.replace('\\\n', ''), None)
    n = cd_starts(''.join(s.out).replace('\x04', ''))
    if depth < 8:
        mine = {}
        for kind, text in s.code:
            if kind in ('sub', 'force'):
                if seen and seen.get(text, 0) > 0:  # already counted by the reader one level up
                    seen[text] -= 1
                    continue
                mine[text] = mine.get(text, 0) + 1
                n += cd_commands(text, depth + 1, ctx)
        for kind, text in s.code:
            if kind in ('shell', 'cshell', 'zshell', 'czshell'):
                n += cd_commands(text, depth + 1, ctx, mine)
    return n


def is_shim(path):
    """True if the file is an Xcode shim: a regular Mach-O file that names libxcselect.dylib. A missing file is not one
    (nothing to run); a folder, a socket or a FIFO is not one (and a FIFO is never opened: that would hang the hook);
    a file this process may not read is not one either: the hook runs in the agent's own process tree (same user,
    same sandbox profile), so the command cannot read or copy it either, and the shims sit in world-readable folders.
    A text file that only quotes the marker (this gate, its tests) is not one: the Mach-O magic comes first. A name
    too long to exist or a symlink loop is not one. Any other error counts as one (fail-closed)."""
    try:
        st = os.stat(path)
        if not stat.S_ISREG(st.st_mode):
            return False
        with open(path, 'rb') as f:
            if f.read(4) not in MACHO_MAGIC:
                return False
            head = f.read(SHIM_READ)
        return SHIM_MARK in head
    except (FileNotFoundError, IsADirectoryError, NotADirectoryError, PermissionError, ValueError):
        return False  # ValueError: a NUL in the name (no such file can exist)
    except OSError as e:
        if e.errno in (errno.ENAMETOOLONG, errno.ELOOP):
            return False
        # a cloud stub (OneDrive / iCloud dataless file: the read fails with EDEADLK until it is downloaded) is not a
        # shim: the shims live on the sealed system volume, never dataless
        try:
            if getattr(os.stat(path), 'st_flags', 0) & SF_DATALESS:
                return False
        except OSError:
            pass
        return True


def which(name, path_var):
    for d in (path_var or '/usr/bin:/bin:/usr/sbin:/sbin').split(':'):
        p = os.path.join(d or '.', name)
        try:  # the mode bits, not access(X_OK): a sandbox profile that denies exec makes access() say no (measured
            st = os.stat(p)  # 2026-12-18 under kc-v6: /usr/bin/open), while an unsandboxed agent runs the file
        except OSError:
            continue
        if stat.S_ISREG(st.st_mode) and st.st_mode & 0o111:
            return p
    return None


def base(path):
    return path.rstrip('/').rsplit('/', 1)[-1]


REAL_BASE = {}


def real_base(p):
    if p not in REAL_BASE:
        REAL_BASE[p] = _real_base(p)
    return REAL_BASE[p]


def _real_base(p):
    """The file name the program really has: symlinks resolved, and the directory entry's own spelling (a case-
    insensitive disk opens /usr/bin/GIT as git, and the shim then sees "GIT")."""
    try:
        r = os.path.realpath(p)
    except (OSError, ValueError):
        r = p
    b = base(r)
    if b != b.lower():
        try:
            for e in os.listdir(os.path.dirname(r) or '/'):
                if e.lower() == b.lower():
                    return e
        except (OSError, ValueError):
            pass
    return b


PLAIN = {QBASE + i: chr(i) for i in range(128)}
PLAIN.update({ord(QS): ' ', ord(EMPTY): None})


def qmark(ch):
    """A quoted character in the neutral text: a space or separator never splits a word or a command; a quoted or
    escaped "~" is marked too (QT), the shell does not expand it (card fb884720)."""
    if ch in SEPS or ch.isspace() or ch in '~<>':
        return chr(QBASE + ord(ch)) if ord(ch) < 128 else QS
    return ch


def plain(tok):
    return tok.translate(PLAIN)


def words(text):
    """Words for a name check: a quoted space splits too (the old stdin-reader reading)."""
    return plain(text).split()


def tokens(text):
    """Shell words: a quoted space or separator (QS) stays inside its word."""
    return [t.replace(EMPTY, '') or EMPTY for t in text.split()]


# ---------------------------------------------------------------------------------------------------------------
# $'..' escapes
# ---------------------------------------------------------------------------------------------------------------
ANSI = {'n': '\n', 't': '\t', '\\': '\\', "'": "'", '"': '"', 'e': '\x1b', 'E': '\x1b', 'a': '\a', 'r': '\r',
        'b': '\b', 'f': '\f', 'v': '\v', '?': '?'}


def ansi_escape(s, j):
    """s[j] is a backslash inside $'..': (the decoded text, the index of the last character used). bash and zsh:
    \\xHH (1-2 digits), \\NNN octal (1-3), \\uHHHH, \\UHHHHHHHH, \\cX."""
    c = s[j + 1]
    m, radix, off = None, 16, 2
    if c == 'x':
        m = re.match(r'[0-9a-fA-F]{1,2}', s[j + 2:j + 4])
    elif c == 'u':
        m = re.match(r'[0-9a-fA-F]{1,4}', s[j + 2:j + 6])
    elif c == 'U':
        m = re.match(r'[0-9a-fA-F]{1,8}', s[j + 2:j + 10])
    elif c in '01234567':
        m, radix, off = re.match(r'[0-7]{1,3}', s[j + 1:j + 4]), 8, 1
    elif c == 'c' and j + 2 < len(s):
        return chr(ord(s[j + 2]) & 0x1f), j + 2
    if m:
        try:
            ch = chr(int(m.group(0), radix))
        except (ValueError, OverflowError):
            ch = ''
        return ch, j + off + len(m.group(0)) - 1
    return ANSI.get(c, c), j + 1


def decode_ansi(body):
    out, j, n = [], 0, len(body)
    while j < n:
        if body[j] == '\\' and j + 1 < n:
            ch, j = ansi_escape(body, j)
            out.append(ch)
        else:
            out.append(body[j])
        j += 1
    return ''.join(out)


def hint_text(cmd):
    t = re.sub(r"\$'((?:\\.|[^'\\])*)'", lambda m: decode_ansi(m.group(1)), cmd)
    return re.sub(r'[\\\'"]', '', t)


# ---------------------------------------------------------------------------------------------------------------
# prefix words (shared by the stdin-reader check and the simple-command check)
# ---------------------------------------------------------------------------------------------------------------
PREFIX_OPTS = {
    'sudo': {'-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T', '-U', '-r', '-t'},
    'env': {'-u', '-P', '-C'},
    'nice': {'-n'},
    'caffeinate': {'-t', '-w'},
    'xargs': {'-I', '-J', '-L', '-n', '-P', '-s', '-E', '-R', '-S', '-d', '-a'},
    'doas': {'-u'},
    'exec': set(),
    'arch': {'-arch', '-d', '-e'},  # arch(1): -arch arch_name, -d envname, -e envname=value
    'script': {'-t', '-T'},          # script(1): [-aeFkqr] [-t time] [file [command ...]]
    'sandbox-exec': {'-f', '-n', '-p', '-D'},  # sandbox-exec(1): [-f file] [-n name] [-p string] [-D k=v] command
}
# xargs(1) options that take an argument (BSD: -E -I -J -L -n -P -R -S -s; GNU: -a -d), and GNU long ones
XARGS_ARG = set('EIJLnPRSsad')
XARGS_LONG_ARG = {'arg-file', 'delimiter', 'eof', 'max-lines', 'max-args', 'max-procs', 'max-chars', 'process-slot-var'}
# perl -e 'alarm N; exec @ARGV' (a timeout runner): the words after the code are the command, argv[0] unchanged;
# round 14: also setpgrp(0,0) and $SIG{NAME} = "WORD" before it (no code of its own, no sub to name)
PERL_EXEC_ARGV = re.compile(r'^\s*(?:(?:alarm\s*\(?\s*\d+\s*\)?|setpgrp\s*\(\s*\d*\s*,?\s*\d*\s*\)|'
                            r'\$SIG\{\w+\}\s*=\s*["\'](?:DEFAULT|IGNORE)["\'])\s*;\s*)*'
                            r'exec\s*\(?\s*@ARGV\s*\)?\s*;?\s*$')
PREFIX_PLAIN = {'timeout', 'gtimeout', 'nohup', 'time', 'command', 'builtin', 'noglob', 'nocorrect', 'coproc',
                'eval', 'stdbuf', 'unbuffer', 'chronic', 'then', 'else', 'elif', 'do', 'if', 'while', 'until', '!',
                '{', '}', 'done', 'fi', 'esac', 'in', 'repeat'}
REDIR_RX = re.compile(r'^(\d*|&)(&>>|&>|>&|<&|>>|>\||<>|>|<)(.*)$')


def is_redir(t):
    m = REDIR_RX.match(t)
    return bool(m and (m.group(1) or t[0] in '<>&'))


def skip_prefix(toks, on_env_s=None):
    """Index of the command word after prefix words, their option arguments, assignments and redirections.
    Returns (index, assignments, redirections, xargs): xargs is None, 'append' (names appended) or 'replace' (-I/-J)."""
    i, assigns, redirs, xargs = 0, {}, [], None
    while i < len(toks):
        t = toks[i]
        lt = plain(t).lower()
        if '/' in lt and base(lt) in PREFIX_OPTS.keys() | {'timeout', 'gtimeout', 'nohup', 'time', 'stdbuf'}:
            lt = base(lt)  # /usr/bin/env, /usr/bin/sandbox-exec ...: the same prefix by its path
        if re.match(r'^(?:.*/)?perl[\d.]*$', lt) and i + 2 < len(toks) and toks[i + 1] == '-e' \
                and PERL_EXEC_ARGV.match(plain(toks[i + 2])):
            i += 3
            continue
        m = REDIR_RX.match(t)
        if m and (m.group(1) or t[0] in '<>&'):
            target = m.group(3)
            if not target and i + 1 < len(toks):
                i += 1
                target = toks[i]
            redirs.append((m.group(2), target))
            i += 1
            continue
        a = re.match(r'^([A-Za-z_]\w*)=(.*)$', t)
        if a:
            assigns[a.group(1)] = a.group(2)
            i += 1
            continue
        if t in ('[[', '['):
            # round 10 (a), card 0bf2f251 (Viktor 70328): a word after a test is a command word: the zsh short forms
            # "if [[ x ]] CMD", "while / until [[ x ]] CMD", "elif [[ x ]] CMD" (SHORT_LOOPS, on by default); with
            # nothing after the closing bracket the test itself is the command (data)
            close = ']]' if t == '[[' else ']'
            e = toks.index(close, i + 1) + 1 if close in toks[i + 1:] else len(toks)
            if e < len(toks):
                i = e
                continue
            break
        if lt == 'exec':
            opts = []
            k = i + 1
            while k < len(toks) and toks[k].startswith('-') and toks[k] != '-':
                opts.append(toks[k])
                k += 1
            if any('a' in o[1:] or 'l' in o[1:] for o in opts):
                break  # exec -a / -l: the command itself (rename check)
            i = k
            continue
        if lt in PREFIX_OPTS or lt in PREFIX_PLAIN:
            opts = PREFIX_OPTS.get(lt, set())
            if lt == 'xargs':
                xargs = xargs or 'append'
            i += 1
            while i < len(toks) and toks[i].startswith('-') and toks[i] != '-':
                o = toks[i]
                if lt == 'env' and o.startswith('-S'):
                    val = o[2:] if len(o) > 2 else (toks[i + 1] if i + 1 < len(toks) else '')
                    if on_env_s:
                        on_env_s(val)
                    i += 1 if len(o) > 2 else 2
                    continue
                if lt == 'xargs':
                    # Options read the getopt way (round 5, card fb884720, Viktor 69882: "-0I%" and "-tI %" passed,
                    # -I was looked for only at the start of a word): a cluster of flags, the first option that takes
                    # an argument ends it (the rest of the word, or the next word). The replace string of -I / -J (and
                    # GNU -i[R] / --replace[=R], default "{}") is kept: the simple-command reader turns it into an
                    # unknown part (card 1de710fa, Viktor 69837).
                    if o == '--':
                        i += 1
                        break
                    if o.startswith('--'):
                        lname, eq, val = o[2:].partition('=')
                        if lname == 'replace':
                            xargs = 'replace:' + (plain(val) if eq else '{}')
                        i += 1 if eq or lname not in XARGS_LONG_ARG else 2
                        continue
                    adv, j = 1, 1
                    while j < len(o):
                        c = o[j]
                        if c in XARGS_ARG:
                            val = o[j + 1:]
                            if not val:
                                adv = 2
                                val = toks[i + 1] if i + 1 < len(toks) else ''
                            if c in 'IJ':
                                xargs = 'replace:' + plain(val)
                            break
                        if c == 'i':
                            xargs = 'replace:' + (plain(o[j + 1:]) or '{}')
                            break
                        if c in 'el':
                            break  # GNU -e[EOF] / -l[N]: an optional argument, glued only
                        j += 1
                    i += adv
                    continue
                i += 2 if o in opts else 1
            if lt in ('timeout', 'gtimeout', 'nice', 'repeat') and i < len(toks) and re.match(r'^-?\d', toks[i]):
                i += 1
            if lt == 'script' and i < len(toks):
                i += 1  # the typescript file; the command follows
            continue
        break
    return i, assigns, redirs, xargs


# ---------------------------------------------------------------------------------------------------------------
# scan: quotes, comments, heredocs, here-strings, substitutions
# ---------------------------------------------------------------------------------------------------------------
CODE_OPT_RX = re.compile(r'^(?:-[A-Za-z]*[ceEp]|--eval|--print|--command)$')
GLUED_CODE_RX = re.compile(r'^-[A-Za-z]*[ceE](?=.)')
CODE_ARG_RX = re.compile(r'(?:^|[\s;&|(`])(?:(?:-[A-Za-z]*[ceEp](?:\s+--)?|--eval|--print|--command|eval)\s+|'
                         r'-[A-Za-z]*[ceE]|--(?:eval|print|command)=)$')
INTERP_RX = re.compile(r'^(?:(?:ba|z|da|k|c|tc|fi)?sh|python[\d.]*|node|deno|bun|ruby|perl[\d.]*|php|osascript|swift|'
                       r'pwsh|tclsh|wish|expect|lua|irb)$')
SHELL_RX = re.compile(r'^(?:(?:ba|z|da|k)?sh)$')
OPT_ARG_INTERP = {'-X', '-W', '-m', '-O', '-r', '--require', '-I', '-x', '-l'}
STDIN_PATHS = ('-', '/dev/stdin', '/dev/fd/0')


def stdin_reader(segment):
    """Who reads stdin of this simple command as code: 'shell', 'zshell', 'code' or None (data)."""
    toks = words(segment)
    while toks and toks[0] in ('&',):
        toks = toks[1:]  # "|&"
    while toks and toks[0] in ('(', '{', '((', '!'):
        toks = toks[1:]
    toks = [t for t in (re.sub(r'^\(+|\)+$', '', t) for t in toks) if t not in ('', '}')]  # "| (sh)", "| { sh; }"
    i = skip_prefix(toks)[0]
    if i >= len(toks):
        return None
    name = base(toks[i]).lower()
    if name in ('source', '.'):
        rest = [t for t in toks[i + 1:] if not is_redir(t)]
        return 'zshell' if rest and rest[0] in STDIN_PATHS else None
    if not INTERP_RX.match(name):
        return None
    args, from_file, skip = [], False, False
    for t in toks[i + 1:]:
        if skip:
            skip = False
            continue
        m = REDIR_RX.match(t)
        if m and (m.group(1) or t[0] in '<>&'):
            if m.group(2) in ('<', '<>'):
                from_file = True  # stdin from a file: read as code (fail-closed)
            skip = not m.group(3)
            continue
        if t in (';', '&&', '||', '&'):
            break
        args.append(t)
    code_at, glued_at, end = interp_opts(name, args)
    stdin_flag = SHELL_RX.match(name) and any(re.match(r'^-[A-Za-z]*s', a) for a in args[:end])
    if not from_file and not stdin_flag and (code_at or glued_at or (end < len(args) and args[end] not in STDIN_PATHS)):
        return None  # code given as an argument, or a script file: stdin is its data
    if SHELL_RX.match(name):
        return 'zshell' if name == 'zsh' else 'shell'
    return 'code'


def seg_interp(segment):
    """Whose -c/-e argument this is: 'shell' / 'zshell' (bash -c, zsh -c, eval, find -exec sh -c), 'osa' (osascript:
    its -e lines are one script), 'code' (python3 -c, node -e ...) or None (grep -c, git commit -e: not code). The
    last interpreter word before the option wins."""
    kind = None
    for t in words(segment):
        b = base(t).lower()
        if b == 'eval':
            kind = 'zshell'
        elif SHELL_RX.match(b):
            kind = 'zshell' if b == 'zsh' else 'shell'
        elif b == 'osascript':
            kind = 'osa'
        elif INTERP_RX.match(b):
            kind = 'code'
    return kind


def heredoc_skip(cmd, k, n):
    """At '<<' (k): the index after the heredoc body this operator opens, measured from the end of its line."""
    m = re.match(r'<<(-?)\s*(?:\'([^\']*)\'|"([^"]*)"|\\?([^\s;&|<>()\'"]+))', cmd[k:])
    if not m:
        return None
    tag = m.group(2) if m.group(2) is not None else m.group(3) if m.group(3) is not None else m.group(4)
    if tag.isdigit():
        return None
    e = cmd.find('\n', k)
    if e < 0:
        return n
    p = e + 1
    while p < n:
        q = cmd.find('\n', p)
        q = n if q < 0 else q
        ln = cmd[p:q]
        if (ln.lstrip('\t') if m.group(1) else ln) == tag:
            return q
        p = q + 1
    return n


def find_close(cmd, k, n, closer=')'):
    """Index of the ')' closing a '$(' (or the '`' closing a backtick) whose body starts at k; quote-, comment- and
    heredoc-aware; n if not closed."""
    depth, q = 1, None
    word = True
    while k < n:
        ch = cmd[k]
        if q:
            if ch == '\\' and q == '"':
                k += 2
                continue
            if ch == q:
                q = None
        elif closer == '`' and ch == '`':
            return k
        elif ch in '\'"':
            q = ch
        elif ch == '\\':
            k += 2
            continue
        elif ch == '#' and word:
            e = cmd.find('\n', k)
            k = n if e < 0 else e
            continue
        elif cmd.startswith('<<', k) and not cmd.startswith('<<<', k):
            e = heredoc_skip(cmd, k, n)
            if e is not None:
                # the rest of the operator's line still counts (a ')' after <<EOF on the same line closes)
                line_end = cmd.find('\n', k)
                line_end = n if line_end < 0 else line_end
                seg_close = cmd.find(')', k, line_end) if closer == ')' else -1
                if seg_close >= 0 and depth == 1:
                    return seg_close
                k = e
                continue
        elif closer == ')' and ch == '(':
            depth += 1
        elif closer == ')' and ch == ')':
            depth -= 1
            if depth == 0:
                return k
        word = ch.isspace() or ch in ';&|('
        k += 1
    return n


def read_word(cmd, k, n):
    """The value of the shell word starting at k (quotes, $'..' and backslashes resolved), and its end."""
    buf = []
    while k < n:
        ch = cmd[k]
        if ch.isspace() or ch in ';&|()<>':
            break
        if ch == '\\' and k + 1 < n:
            buf.append(cmd[k + 1])
            k += 2
            continue
        if ch == '$' and k + 1 < n and cmd[k + 1] == "'":
            e = k + 2
            while e < n and cmd[e] != "'":
                e += 2 if cmd[e] == '\\' else 1
            buf.append(decode_ansi(cmd[k + 2:min(e, n)]))
            k = e + 1
            continue
        if ch in '\'"':
            e = k + 1
            while e < n and cmd[e] != ch:
                e += 2 if (ch == '"' and cmd[e] == '\\') else 1
            buf.append(cmd[k + 1:min(e, n)])
            k = e + 1
            continue
        buf.append(ch)
        k += 1
    return ''.join(buf), k


RUNPOS_RX = re.compile(r'^\s*(?:(?:eval|exec|command|builtin|nohup|time|sudo|env|xargs|then|do|if|while|!)\s+)*$')


def nested_substs(text, s):
    """The $(..) and `..` bodies in text (an arithmetic expansion, an expanding heredoc body), nesting-aware."""
    found, k, n = [], 0, len(text)
    while k < n:
        if text.startswith('$((', k):
            k += 3
            continue
        if text.startswith('$(', k) or text[k] == '`':
            closer = ')' if text[k] == '$' else '`'
            b = k + (2 if closer == ')' else 1)
            e = find_close(text, b, n, closer)
            if e >= n:
                s.unclosed.append(text[k:])
            found.append(text[b:e])
            k = e + 1
            continue
        k += 1
    return found


class Scan:
    def __init__(self):
        self.out = []          # the neutral text
        self.code = []         # (kind, text): 'cshell'/'czshell' (a shell's -c argument), 'shell'/'zshell', 'code',
        #                        'force' (heredocs too)
        self.unclosed = []     # raw text the scan could not close
        self.quoted = []       # (line number, raw quoted text) for the pipe-into-a-shell rule
        self.bodies = []       # (segment, body) heredoc / here-string bodies read as data by their command
        self.procsubst = []    # (segment, inner, '<' or '>')
        self.r13_loc = set()   # round 13: heredoc / here-string code whose reader has a locale name assigned in front
        self.arith = False     # a $(( )) (round 11: never in the closed grammar)


def scan(cmd, force_heredoc=None):
    s = Scan()
    out = s.out
    pending = []
    i, n, line_start, line_no = 0, len(cmd), 0, 0
    word_start = True
    seg_start = 0

    def tail():
        return ''.join(out[max(line_start, len(out) - 64):])

    def subst(start, closer):
        body0 = start + (2 if closer == ')' else 1)
        k = find_close(cmd, body0, n, closer)
        if k >= n:
            s.unclosed.append(cmd[start:])
        return k, cmd[body0:k]

    def sub_mark(inner):
        if MKTEMP_RX.match(inner):
            return MKT
        w = WHICH_RX.match(inner)
        return WHL + w.group(1) + WHR if w else UNK

    while i < n:
        c = cmd[i]
        ansi = c == '$' and i + 1 < n and cmd[i + 1] == "'"
        if c in '\'"' or ansi:
            if ansi:
                i += 1
            q, j, buf = cmd[i], i + 1, []
            interp = seg_interp(''.join(out[seg_start:])) if CODE_ARG_RX.search(tail()) else None
            is_code = interp is not None
            closed = False
            while j < n:
                ch = cmd[j]
                if ch == q:
                    closed = True
                    break
                if ansi and ch == '\\' and j + 1 < n:
                    dec, j = ansi_escape(cmd, j)
                    for ch in dec:
                        buf.append(ch)
                        out.append(qmark(ch))
                elif q == '"' and ch == '\\' and j + 1 < n and cmd[j + 1] in '"\\$`\n':
                    j += 1
                    ch = cmd[j]
                    buf.append(ch)
                    out.append(qmark(ch))
                elif q == '"' and (cmd.startswith('$(', j) or ch == '`'):
                    k, inner = subst(j, ')' if ch == '$' else '`')
                    s.code.append(('force' if is_code else 'sub', inner))
                    if is_code and interp != 'code':
                        s.code.append(('runout', inner))  # eval "$(..)", sh -c "$(..)": the output runs
                    buf.append(cmd[j:k + 1])
                    out.append(sub_mark(inner))
                    j = k
                else:
                    buf.append(ch)
                    out.append(qmark(ch))
                j += 1
            raw = ''.join(buf)
            if not closed:
                s.unclosed.append(cmd[i:])
            elif not raw:
                out.append(EMPTY)
            if is_code and interp != 'osa':
                s.code.append(({'shell': 'cshell', 'zshell': 'czshell'}.get(interp, 'code'), raw))
            s.quoted.append((line_no, raw))
            i = j + 1
            word_start = False
            continue
        if c == '\\' and i + 1 < n:
            ch = cmd[i + 1]
            out.append(qmark(ch))
            i += 2
            word_start = False
            continue
        if c == '#' and word_start:
            k = cmd.find('\n', i)
            i = n if k < 0 else k
            continue
        if cmd.startswith('$((', i):  # arithmetic: no heredoc, no command of its own; a $(..) / `..` inside runs
            k = find_close(cmd, i + 2, n)
            if k >= n:
                s.unclosed.append(cmd[i:])
            s.code += [('sub', t) for t in nested_substs(cmd[i + 3:k - 1], s)]
            s.arith = True
            i = n if k >= n else k + 1
            out.append(UNK)
            word_start = False
            continue
        if cmd.startswith('$(', i) or c == '`':
            k, inner = subst(i, ')' if c == '$' else '`')
            s.code.append(('force' if force_heredoc else 'sub', inner))
            if RUNPOS_RX.search(''.join(out[seg_start:])):
                s.code.append(('runout', inner))  # $(..) as the command word, eval $(..): the output runs
            out.append(sub_mark(inner))
            i = k + 1
            word_start = False
            continue
        if c in '<>' and i + 1 < n and cmd[i + 1] == '(':  # process substitution
            k, inner = subst(i, ')')
            s.code.append(('sub', inner))
            s.procsubst.append((''.join(out[seg_start:]), inner, c))
            out.append(UNK)
            i = k + 1
            word_start = False
            continue
        if cmd.startswith('<<<', i):
            seg = ''.join(out[seg_start:])
            reader = stdin_reader(seg)
            k = i + 3
            while k < n and cmd[k] in ' \t':
                k += 1
            word = read_word(cmd, k, n)[0]
            if reader:
                s.code.append((reader, word))
                if r13_seg_locale(seg):
                    s.r13_loc.add(word)
            else:
                s.bodies.append((seg, word))
            out.append(' ')
            i += 3
            continue
        if cmd.startswith('<<', i):
            m = re.match(r'<<(-?)\s*(?:\'([^\']*)\'|"([^"]*)"|\\?([^\s;&|<>()\'"]+))', cmd[i:])
            if m:
                tag = m.group(2) if m.group(2) is not None else m.group(3) if m.group(3) is not None else m.group(4)
                if not tag.isdigit():
                    seg = ''.join(out[seg_start:])
                    reader = force_heredoc or stdin_reader(seg)
                    if not reader:  # cat <<X | bash: the reader stands after the operator, in the pipe
                        e = cmd.find('\n', i)
                        rest = cmd[i + m.end():n if e < 0 else e]
                        for st in re.split(r'(?<![|>])\|(?!\|)', rest)[1:]:
                            reader = reader or stdin_reader(st)
                    e = cmd.find('\n', i)
                    loc = r13_seg_locale(seg + ' ' + cmd[i:n if e < 0 else e])  # the reader may stand in the pipe
                    pending.append((bool(m.group(1)), tag, m.group(4) is not None and cmd[i + 2:i + m.end()].find('\\') < 0,
                                    reader, seg, loc))
                    out.append(' ')
                    i += m.end()
                    continue
        if c == '\n':
            out.append('\n')
            i += 1
            line_no += 1
            for dash, tag, expands, reader, seg, loc in pending:
                body, found = [], False
                while i < n:
                    k = cmd.find('\n', i)
                    k = n if k < 0 else k
                    ln = cmd[i:k]
                    i = k + 1
                    if (ln.lstrip('\t') if dash else ln) == tag:
                        found = True
                        break
                    body.append(ln)
                text = '\n'.join(body)
                if not found:
                    s.unclosed.append(text)
                if reader:
                    s.code.append((reader, text))
                    if loc:
                        s.r13_loc.add(text)
                else:
                    s.bodies.append((seg, text))
                    if expands:  # an unquoted tag: $(...) and `...` in the body run (nested parens too)
                        s.code += [('sub', t) for t in nested_substs(text, s)]
            pending = []
            line_start = seg_start = len(out)
            word_start = True
            continue
        out.append(c)
        if c in ';|(`' or (c == '&' and not (i > 0 and cmd[i - 1] in '<>') and not cmd.startswith('&>', i)):
            seg_start = len(out)  # a redirection's & (2>&1, &>f, >&2) does not start a new command
        word_start = c.isspace() or c in SEPS or c in '{}!'
        i += 1
    return s


# ---------------------------------------------------------------------------------------------------------------
# tables
# ---------------------------------------------------------------------------------------------------------------
LINKERS = {'ln', 'gln', 'zf_ln', 'cp', 'gcp', 'ditto', 'rsync', 'install', 'ginstall', 'link', 'clonefile', 'mv', 'gmv'}
# round 10 (d): a form whose words may run in another order than the text: a loop (its body runs again), a trap
# (runs where it is called), eval / source / coproc, a pipeline or "&" (side by side), a command or process
# substitution (it runs before its command; this reader reads it after the commands, _judge). A function "f() {..}"
# needs no entry: its name is read as a program not on the list (NO_LINK) before its body.
ORDER_FORM_RX = re.compile(r'(?<![\w./-])(?:for|while|until|repeat|select|function|coproc|trap|eval|source|\.)'
                           r'(?![\w./-])|(?<![&>|])&(?![&>])|(?<!\|)\|(?![|&])|[$<>]\(|`')
# per tool, from the local man pages (2026-12-18): (letters without a value, letters taking a value, long options
# without a value, long options taking a value). ln/cp/mv/install/link use getopt: options end at the first operand.
RSYNC_LONG = {'--archive', '--append', '--backup', '--blocking-io', '--cache', '--no-cache', '--checksum', '--compress',
              '--copy-links', '--copy-unsafe-links', '--copy-dirlinks', '--cvs-exclude', '--del', '--delete',
              '--delay-updates', '--delete-before', '--delete-during', '--delete-delay', '--delete-after',
              '--delete-excluded', '--dirs', '--extended-attributes', '--executability', '--force', '--ignore-errors',
              '--fuzzy', '--ignore-existing', '--ignore-non-existing', '--existing', '--ignore-times', '--devices',
              '--group', '--hard-links', '--human-readable', '--help', '--links', '--inplace', '--keep-dirlinks',
              '--list-only', '--dry-run', '--no-motd', '--numeric-ids', '--omit-dir-times', '--owner', '--perms',
              '--partial', '--prune-empty-dirs', '--quiet', '--progress', '--recursive', '--remove-source-files',
              '--relative', '--no-implied-dirs', '--size-only', '--safe-links', '--sparse', '--specials', '--stats',
              '--super', '--times', '--update', '--verbose', '--one-file-system', '--version', '--whole-file',
              '--no-detach'}
RSYNC_LONG_ARG = {'--address', '--backup-dir', '--block-size', '--bwlimit', '--checksum-seed', '--chmod',
                  '--compare-dest', '--compress-level', '--contimeout', '--copy-dest', '--exclude', '--exclude-from',
                  '--filter', '--include', '--include-from', '--rsh', '--link-dest', '--log-file',
                  '--log-file-format', '--max-delete', '--max-size', '--min-size', '--modify-window', '--partial-dir',
                  '--password-file', '--port', '--protocol', '--read-batch', '--rsync-path', '--sockopts', '--suffix',
                  '--temp-dir', '--timeout', '--only-write-batch', '--write-batch', '--config'}
DITTO_LONG = {'--help', '--keepParent', '--rsrc', '--norsrc', '--extattr', '--noextattr', '--qtn', '--noqtn', '--acl',
              '--noacl', '--nocache', '--hfsCompression', '--nohfsCompression', '--preserveHFSCompression',
              '--nopreserveHFSCompression', '--sequesterRsrc', '--password', '--persistRootless',
              '--nopersistRootless', '--nonAtomicCopies', '--segmentLargeFiles', '--keepBinaries'}
LINK_TOOLS = {
    'ln': ('LPsFfiwhnv', '', set(), set(), True),
    'link': ('', '', set(), set(), True),
    'zf_ln': ('dfhins', '', set(), set(), True),
    'cp': ('RHLPfinaclNpSsvXx', '', set(), set(), True),
    'mv': ('finhv', '', set(), set(), True),
    'install': ('bCcpSsUvd', 'BDfghlMmoT', set(), set(), True),
    'ditto': ('vVXczjkxh', '', DITTO_LONG, {'--arch', '--bom', '--zlibCompressionLevel', '--keepBinariesList'}, False),
    'rsync': ('abcLkCDdEFgHhlnOoPpmqrRSWtuvxVyIKz', 'BefT', RSYNC_LONG, RSYNC_LONG_ARG, False),
}
GENERIC_OPT_ARG = {'-m', '-o', '-g', '-S', '-B', '-e', '-T', '--rsh', '--chmod', '--chown', '--exclude', '--suffix',
                   '--include', '--filter'}
WRITER_OPT_ARG = {'-n', '-c', '-b', '-H', '-d', '-X', '-u', '-A', '-e', '-w', '-r', '-m', '-K', '--lines', '--bytes'}
WRITERS = {'cat', 'gcat', 'tee', 'head', 'tail', 'dd', 'curl', 'pv'}   # what they print or write is the source's bytes
APP = 'install command line developer tools'
NOT_FILES = {'/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty', '/dev/fd/1', '/dev/fd/2'}
BID = 'com.apple.dt.commandlinetools'
LCTL_SAFE = {'print', 'list', 'blame', 'dumpstate', 'print-disabled', 'print-cache', 'error', 'help', 'version',
             'procinfo', 'hostinfo', 'resolveport', 'examine', 'managerpid', 'manageruid', 'managername', 'limit',
             'kill', 'disable', 'stop', 'remove', 'bootout', 'unload'}  # none of these starts a job
XCS_SAFE = {'-p', '--print-path', '-v', '--version', '-h', '--help', '-r', '--reset', '-s', '--switch'}
SWU_SAFE = {'-l', '--list', '--list-full-installers', '--history', '-h', '--help', '-d', '--download', '-a', '--all',
            '-r', '--recommended', '--no-scan', '--product-types', '--products', '--os-only', '--safari-only',
            '--verbose', '--include-config-data', '--dump-state', '--background', '--schedule', 'on', 'off',
            '--fetch-full-installer', '--full-installer-version'}  # a macOS installer app download, not the CLT
# commands whose words are data: they read, hash, list or print, and run nothing named in their arguments
DATA = {'echo', 'printf', 'print', 'true', 'false', ':', 'test', '[', '[[', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack',
        'less', 'more', 'wc', 'shasum', 'sha256sum', 'sha1sum', 'sha512sum', 'md5', 'md5sum', 'cksum', 'sum',
        'base64', 'xxd', 'od', 'hexdump', 'strings', 'file', 'otool', 'ls', 'gls', 'stat', 'gstat', 'du', 'df',
        'realpath', 'readlink', 'dirname', 'basename', 'which', 'whereis', 'type', 'whence', 'man', 'apropos',
        'whatis', 'mdls', 'mdfind', 'cmp', 'diff', 'sdiff', 'comm', 'codesign', 'spctl', 'xattr', 'plutil', 'ps',
        'pgrep', 'pkill', 'kill', 'killall', 'lsof', 'sw_vers', 'uname', 'sysctl', 'date', 'sleep', 'jq', 'sort',
        'uniq', 'cut', 'tr', 'column', 'nl', 'fold', 'rev', 'paste', 'fmt', 'iconv', 'pbcopy', 'printenv', 'nm'}
# non-running sinks of a pipeline: they do not pass the input's bytes on unchanged
NONPRES = {'wc', 'shasum', 'sha256sum', 'sha1sum', 'sha512sum', 'md5', 'md5sum', 'cksum', 'sum', 'xxd', 'od',
           'hexdump', 'strings', 'file', 'base64', 'sort', 'uniq', 'cut', 'tr', 'column', 'nl', 'fold', 'rev',
           'paste', 'comm', 'fmt', 'iconv', 'jq', 'grep', 'egrep', 'fgrep', 'rg', 'awk', 'pbcopy', 'diff', 'cmp',
           'col', 'colrm', 'expand', 'unexpand', 'pr', 'tac', 'look', 'ul', 'nm'}
PRES = {'cat', 'gcat', 'head', 'tail', 'less', 'more', 'pv', 'tee', 'dd'}  # pass the bytes on
AWK_RUN = re.compile(r'system|getline|(?<!\|)\|(?!\|)')  # a single | is a pipe to/from a command; || is a logical or
GIT_SAFE = {'commit', 'log', 'show', 'status', 'diff', 'add', 'rm', 'mv', 'restore', 'checkout', 'switch', 'branch',
            'tag', 'notes', 'blame', 'grep', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree', 'cat-file',
            'hash-object', 'fetch', 'push', 'pull', 'merge', 'stash', 'reset', 'worktree', 'remote', 'describe',
            'shortlog', 'reflog', 'apply', 'am', 'cherry-pick', 'revert', 'init', 'clone', 'format-patch',
            'range-diff', 'merge-base', 'show-ref', 'for-each-ref', 'symbolic-ref', 'update-ref', 'check-ignore',
            'check-attr', 'count-objects', 'fsck', 'gc', 'prune', 'clean', 'var', 'version', 'help',
            'sparse-checkout', 'verify-commit', 'name-rev', 'whatchanged', 'cherry', 'diff-tree', 'diff-index',
            'diff-files', 'mktree', 'write-tree', 'read-tree', 'update-index', 'commit-tree', 'archive', 'bundle'}
GIT_UNSAFE_OPT = {'--upload-pack', '--receive-pack', '--exec', '--template', '--ext-diff', '-u'}
STDIN_DATA = DATA | {'cat', 'gcat', 'tee', 'head', 'tail', 'git', 'gh', 'curl', 'dd', 'pv'}
# round 10 (d), card 0bf2f251 (Klodel 70358, Viktor 70346): the programs this reader knows can NOT make, move or rename
# a link (data and read-only tools, file writers that write bytes, the cd family and shell builtins, file-system
# tools that make no link). Any other program (an interpreter or a script, tar / unzip, rename(1), make, npm, an
# unknown runner, an alias, a non-literal command word) may make one this reader does not follow, so after it every
# ".." is unknown. The linkers (LINKERS) decide by their own words.
NO_LINK = (DATA | WRITERS | NONPRES | PRES) - {'awk'} | {  # awk: system() and a pipe run a command
    'cd', 'chdir', 'pushd', 'popd', 'dirs', 'pwd', 'export', 'unset', 'set', 'setopt', 'unsetopt', 'typeset',
    'declare', 'local', 'readonly', 'read', 'shift', 'exit', 'return', 'wait', 'jobs', 'umask', 'ulimit', 'let',
    'hash', 'history', 'mkdir', 'gmkdir', 'rmdir', 'rm', 'grm', 'touch', 'chmod', 'chown', 'chgrp', 'chflags',
    'mktemp', 'wget', 'sed', 'find', 'tput', 'clear', 'say', 'defaults', 'caffeinate', 'nproc', 'id',
    'whoami', 'hostname', 'groups', 'env', 'printenv', 'seq', 'yes', 'expr', 'bc', 'tac', 'look', 'col', 'colrm',
    'expand', 'unexpand', 'pr', 'ul', 'tree', 'host', 'dig', 'nslookup', 'ping', 'nc', 'ifconfig', 'netstat',
    'top', 'vm_stat', 'iostat', 'uptime', 'w', 'who', 'last', 'log', 'pmset', 'system_profiler', 'ioreg',
    'xcode-select', 'softwareupdate', 'gh', 'git'}
# git subcommands that write no file into the work tree (git_sub): any other one (checkout, switch, restore, reset,
# stash, pull, merge, rebase, cherry-pick, revert, apply, am, clone, worktree, mv, read-tree, an alias) may write a
# link there
GIT_NO_LINK = {'status', 'log', 'show', 'diff', 'add', 'rm', 'commit', 'branch', 'tag', 'notes', 'blame', 'grep',
               'rev-parse', 'rev-list', 'ls-files', 'ls-tree', 'cat-file', 'hash-object', 'fetch', 'push', 'remote',
               'describe', 'shortlog', 'reflog', 'format-patch', 'range-diff', 'merge-base', 'show-ref',
               'for-each-ref', 'symbolic-ref', 'update-ref', 'check-ignore', 'check-attr', 'count-objects', 'fsck',
               'gc', 'prune', 'clean', 'var', 'version', 'help', 'verify-commit', 'name-rev', 'whatchanged', 'cherry',
               'diff-tree', 'diff-index', 'diff-files', 'mktree', 'write-tree', 'commit-tree', 'config'}
GH_LINK = {'checkout', 'clone', 'sync', 'extension', 'ext', 'alias', 'codespace', 'cs'}


class OverBudget(Exception):
    pass


BUDGET_S = 1.5  # the hook's time limit is 10 s; a command that needs more than this is refused, not let through
ALL = frozenset(['*'])  # every word of the command stands in a proven position


class Ctx:
    def __init__(self, cwd, env):
        self.deadline = time.monotonic() + BUDGET_S
        self.cwd = cwd
        self.dirstack = []        # cwds remembered by pushd DIR, for popd (card 1de710fa)
        self.vars = dict(env)
        # $PWD is the shell's cwd (the payload's), not the hook process's; unknown cwd: unknown $PWD (card fb884720)
        if cwd:
            self.vars['PWD'] = cwd
        else:
            self.vars.pop('PWD', None)
        self.exported = set()     # names exported by this command (export, typeset -x, a prefix assignment)
        self.shell = 'zsh'        # the shell reading the current text (ARGV0 is zsh's)
        self.hint = None          # an unknown part may be a shim (see link_copy in the docstring)
        self.inst_hint = False
        self.env_names = frozenset(env)  # round 11: names the environment holds (exported)
        self.signal = False       # round 11: a hint, the installer words, or ".." with a copying word
        self.switch = False       # round 11: the closed grammar applies (plain_check)
        self.made_shims = set()   # files this command creates from a shim (a copy of a copy)
        self.loops = {}           # for VAR in WORDS: the words (each one is a value of the variable)
        self.shim_cache, self.which_cache, self.glob_cache, self.renames_cache = {}, {}, {}, {}
        self.trig_cache, self.lit_cache, self.dir_cache, self.bases_cache = {}, {}, {}, {}
        self.made_seen = set()
        # Every cwd this command may stand in (round 5b, card fb884720, Viktor 69953): the reader cannot prove that a
        # later cd took effect (a subshell, a pipeline element, "&", a failed cd, a cd behind false && / if / a
        # function body, an external cd via env / nohup / command), so a cwd once entered stays possible to the end
        # of the command. Each one is kept as written and resolved (realpath: "../bin" from a link into /usr/bin is
        # physical), and a relative source is a shim if it is one against ANY of them. Append-only, so its length
        # keys the caches.
        self.seen_cwds = []
        self.shim_cwd = False     # a seen cwd lies in a shim folder: every unknown part after it may be a shim
        self.pwd_unsure = False   # a seen cwd is in, above or made from a shim folder: $PWD / $OLDPWD / ~+ unknown
        self.cd_unknown = False   # a zsh option that changes where cd goes appears: every cd form unknown
        self.cd_rel_unknown = False  # CDPATH / cdpath / cdable_vars appears: a relative cd DIR is unknown
        self.cwd_forms = False    # the text holds a form that changes the cwd or makes a folder (round 6, K2)
        self.cwd_unfollowed = False  # ... and one of them is a form the reader does not follow (round 6, K2)
        self.cd_text, self.cd_unsure_v = None, None
        self.hidden_text, self.hidden_v = None, None  # round 7: a non-literal command word (lazy, see hidden())
        # Folders this command makes from a shim folder or one above / below it (ln -s /usr/bin l, cp -R /usr/bin d,
        # rsync -a / ditto): (new path, source folder, or None if the source is unknown). A path under one does not
        # exist when the hook runs, so it is read as the source path it will be (round 5b: "ln -s /usr/bin l; cd l;
        # cp git x" passed on main too).
        self.made_dirs = []
        self.made_links = []        # round 8 (d): links into folders without shims, for ".."
        self.made_links_full = False
        # round 9 (d), card 826bd22a: a link this command makes or moves that this reader does not follow to its
        # target: a link (on disk or made here) or an unknown path copied, moved, renamed or linked again (mv, cp
        # -R/-P/-a, rsync, ditto, install, a hard ln), an ln -s whose new path is not known, a link, copy or move
        # call in code. After it every ".." is unknown, as past the links cap (Viktor 70219). A ".." goes up from
        # where a link POINTS; only an ln -s with a known new path and source is followed (made_dirs, made_links)
        self.link_made = False
        self.made_dirs_full = False
        # round 10 (d), card 0bf2f251: the order of the words is not the order things happen (a loop runs its body
        # again, a function runs where it is called), so judge() reads the whole text a second time with link_made set
        # from the start when it was set anywhere; init_args make that second reader (dotdot_preset marks it)
        self.init_args = (cwd, env)
        self.dotdot_preset = False
        self.note_cwd(cwd)

    def dotdot_unknown(self):
        """Round 9 (d): a ".." is not known (a link not followed, or past the links cap)."""
        return self.link_made or self.made_links_full

    def near_made(self, tok, base_dir=None):
        """Round 9 (d): a source word whose WRITTEN path (before a made path is mapped to its source: "mv l0 l"
        after "ln -s /usr/share l0") is a made path, under one or above one; not known: True."""
        if not (self.made_dirs or self.made_links):
            return False  # (past a cap a ".." is unknown already: dotdot_unknown, via_made)
        v = self.expand(tok)
        if v is None:
            return True
        if not v.startswith('/'):
            bs = self.bases(base_dir)
            if not bs:
                return True
            v = os.path.join(bs[0], v)
        r = os.path.normpath(v)
        for md, _ in self.made_dirs + self.made_links:
            m = os.path.normpath(md)
            if r == m or r.startswith(m.rstrip('/') + '/') or m.startswith(r.rstrip('/') + '/'):
                return True
        return False

    def is_link(self, p):
        """A path that is a symlink on disk (round 9 d; a made one: near_made); an error reads as a link."""
        try:
            return os.path.islink(p)
        except (OSError, ValueError):
            return True

    def holds_shims(self, p):
        """A folder that is a shim folder, inside one, or above one (/, /usr): a link to it or a copy of it reaches
        shims."""
        try:
            r = os.path.realpath(p)
        except (OSError, ValueError):
            return True
        r = r.lower().rstrip('/') + '/'
        return any(d.startswith(r) or r.startswith(d) for d in SHIM_DIRS) and os.path.isdir(p)

    def note_made_dir(self, new, src):
        if new and src is not None and not self.shim(src) and not self.holds_shims(src):
            # round 8 (d): a link into a folder without shims: kept for ".." (physical), its own cap; past it a ".."
            # is unknown (14-day replay: a loop linking every node_modules entry, no "..")
            if (new, src) not in self.made_links:
                if len(self.made_links) >= MADE_LINKS_CAP:
                    self.made_links_full = True
                else:
                    self.made_links.append((new, src))
            return
        if new and len(self.made_dirs) >= 64 and (new, src) not in self.made_dirs:
            self.set_cd_unknown()  # round 6, K1: full = unknown
            self.made_dirs_full = True
            return
        if new and (new, src) not in self.made_dirs:
            self.made_dirs.append((new, src))
            if src is None:
                self.hint = True

    def via_made(self, p):
        """The path a path under a made folder will be: the source folder's path (a shim there counts), None if
        the source is unknown, else p itself."""
        for md, src in self.made_dirs + self.made_links:
            if p == md or p.startswith(md.rstrip('/') + '/'):
                if src is None:
                    return None
                return os.path.normpath(src + '/' + p[len(md):])  # round 8 (d): any made folder, not only a shim one
        if self.made_dirs_full:  # round 8 (d), K1: past the cap any path may have been replaced (mv, ln -sfn)
            return None
        return p

    def note_cwd(self, p):
        if not p:
            return
        if len(self.seen_cwds) >= 64:  # a full list is an unknown state, never a silent drop (round 6, K1)
            self.set_cd_unknown()
            return
        try:
            r = os.path.realpath(p)
        except (OSError, ValueError):
            r = None
        for q in (p, r):
            if q and q not in self.seen_cwds:
                self.seen_cwds.append(q)
        m = self.via_made(os.path.normpath(p)) if p.startswith('/') else p
        qs = [(q.lower().rstrip('/') + '/') for q in (p, r, m) if q]
        if m is None or any(q.startswith(SHIM_DIRS) for q in qs):
            self.shim_cwd = True
            if self.hint is not None:
                self.hint = True
        if self.shim_cwd or any(d.startswith(q) for q in qs for d in SHIM_DIRS):
            self.pwd_unsure = True

    def ckey(self):
        return (self.cwd, len(self.seen_cwds), self.hint, len(self.made_dirs))

    def bases(self, base_dir):
        """The folders a relative word resolves against: base_dir alone, or the cwd and every cwd seen before."""
        b = base_dir or self.cwd
        if b is None:
            return []
        if base_dir:
            return [b]
        # a cwd that does not exist when the hook runs was a failed cd, or a folder this command makes; the latter
        # holds only what the command puts there, so it counts only once the command made a shim or a folder
        made = bool(self.made_shims or self.made_dirs)
        key = (b, len(self.seen_cwds), made)
        if key not in self.bases_cache:
            self.bases_cache[key] = [b] + [s for s in self.seen_cwds if s != b and (made or self.isdir(s))]
        return self.bases_cache[key]

    def set_cd_unknown(self):
        self.cd_unknown = True
        self.cwd = None
        self.hint = True
        self.dirstack = []
        self.vars.pop('PWD', None)
        self.vars.pop('OLDPWD', None)

    def set_hint(self, cmd):
        h = hint_text(cmd)
        cwd = os.path.realpath(self.cwd) if self.cwd else ''
        self.hint = bool(HINT_RX.search(h)) or cwd == '/usr' or cwd.startswith('/usr/') or cwd == '/' or self.shim_cwd
        self.inst_hint = bool(INST_WORD.search(h))
        # round 11 (card 3634b8e6): the switch of the closed grammar; a class command turns the hint on too
        self.signal = bool(self.hint or self.inst_hint or (DOTDOT_RX.search(h) and COPY_WORD_RX.search(h)))
        klass = CLOSED_GRAMMAR and bool(CLASS_RX.search(h))
        self.switch = CLOSED_GRAMMAR and self.signal
        if klass:
            self.hint = True
        # option names with the quoting and every "_" taken off, any case (Viktor 69978: c_dable_vars, CDABLEVAR_S,
        # cdable''vars, chase\_dots); PHYSICAL is chase_links' other name (round 6, K3)
        # round 7: the raw text and the literal one (every $'...' decoded, the quoting off), see literal_text
        lit = literal_text(cmd)
        both = cmd + '\n' + lit
        norm = re.sub(r'[\'"\\_]', '', both.lower())
        if CD_OPT_RX.search(norm) or SHELL_CD_LETTER_RX.search(re.sub(r'[\'"\\]', '', both)) or opt_unlit(lit):
            self.set_cd_unknown()
        self.cd_rel_unknown = bool(CD_REL_RX.search(both) or re.search(r'cdpath|cdablevars', norm))
        self.cwd_unfollowed = self.cd_unknown or self.cd_rel_unknown or bool(CWD_UNFOLLOWED_RX.search(both))
        # every unfollowed form is a cwd form too (round 7, Viktor 70046: source / . set only the former)
        self.cwd_forms = self.cwd_unfollowed or bool(CWD_FORM_RX.search(both))
        # the cd-word check is costly (a scan per substitution): done lazily, under the time budget (cd_unsure)
        self.cd_text = cmd if not self.cwd_unfollowed and CD_WORD_RX.search(norm) else None
        self.cd_unsure_v = None
        self.hidden_text, self.hidden_v = (None, False) if self.cwd_unfollowed else (cmd, None)

    def tick(self):
        if time.monotonic() > self.deadline:
            raise OverBudget

    def glob(self, pattern):
        if pattern not in self.glob_cache:
            self.tick()
            try:
                self.glob_cache[pattern] = globmod.glob(pattern)
            except (OSError, ValueError):
                self.glob_cache[pattern] = []
        return self.glob_cache[pattern]

    def tilde(self, t):
        """A leading ~ word: "~" and "~/x" are HOME, "~+" the cwd; any other (~name: a zsh named folder from hash -d
        or another user's home; ~-) is an unknown part (card 1de710fa, Viktor 69837: "hash -d tools=/usr/bin; cp
        ~tools/git ./foo" passed, ~tools was read as HOME)."""
        if not t.startswith('~'):
            return t
        m = re.match(r'~([^/]*)', t)
        head, rest = m.group(1), t[m.end():]
        v = self.vars.get('HOME') if head == '' else (self.cwd if head == '+' and not self.pwd_unsure else None)
        return (v if v is not None else self.unknown_tilde()) + rest

    def unknown_tilde(self):
        """A tilde word this reader cannot resolve (~name, ~-, ~N, a quoted or escaped ~, a ~ after "=" in dd): an
        unknown part that may name a shim folder whatever the text hints (round 5, card fb884720, Viktor 69925: a
        "~" link in the cwd, or B=/usr/./bin and ~B, passed without a hint). It names no file by itself, so a word
        that only reads (ls ~x) stays allowed; a copy or a run from it is refused."""
        self.hint = True
        return UNK

    def partial(self, tok):
        """The token with $VAR / ${VAR} / ${VAR:-word} / ~ / $(which X) expanded where known; an unknown part becomes
        UNK."""
        t = plain(tok).replace(
            MKT, os.path.join(self.vars.get('TMPDIR') or '/tmp', 'clt-gate-mktemp-new'))
        if tok.startswith(QT):
            t = self.unknown_tilde() + t[1:]  # a quoted or escaped leading "~" (card fb884720): an unknown part
        if WHL in t:
            def wh(m):
                p = self.prog_path(m.group(1))
                return UNK if p in (None, '?') else p
            t = re.sub(WHL + '([^' + WHR + ']*)' + WHR, wh, t)
        t = self.tilde(t)

        def sub(m):
            name = m.group(1) or m.group(4)
            v = self.vars.get(name)
            if v is None and m.group(2) is not None:
                v = m.group(3)
            return UNK if v is None else v
        return re.sub(r'\$\{(\w+)(?:(:?-)([^{}$`]*))?\}|\$(\w+)', sub, t)

    def expand(self, tok):
        """The token's value with $VAR / ${VAR} / ~ expanded, or None if anything stays unknown."""
        t = self.partial(tok)
        if re.search(r'[$`*?\[\]{}' + UNK + ']', t):
            return None
        return t

    def path(self, tok, base_dir=None):
        v = self.expand(tok)
        if v is None:
            return None
        if v.startswith('/'):
            return self.phys(v)
        bs = self.bases(base_dir)
        if not bs:
            return None
        p = self.phys(os.path.join(bs[0], v))
        if p is None:
            return None
        for b in bs[1:]:  # another cwd this command may stand in: a shim there wins (round 5b, fail-closed)
            c = self.phys(os.path.join(b, v))
            if c is None:
                return None
            if c == p:
                continue
            if self.shim(c):
                return c
        return p

    def cd_unsure(self):
        """A cd word in the text that does not start a command the reader judges (round 6, K2). Computed once, on
        first need, under the time budget: past it OverBudget, so the command is refused ('budget')."""
        if self.cd_text is None:
            return False
        if self.cd_unsure_v is None:
            self.cd_unsure_v = (len(CD_WORD_RX.findall(literal_text(self.cd_text)))
                                > cd_commands(self.cd_text, ctx=self))
        return self.cd_unsure_v

    def hidden(self):
        """A command word that is not literal (round 7, K2: "${:-cd} /usr/bin", "c$()d"): a form this reader does not
        follow. Computed once, on first need, under the time budget."""
        if self.hidden_v is None:
            self.hidden_v = bool(self.hidden_text) and nonlit_cmd_word(self.hidden_text, ctx=self)
        return self.hidden_v

    def shim_named(self, v):
        """A relative word that may name a shim (round 6, K2): its last part is a shim's name in a shim folder, or
        it is not known (a variable, a glob, a substitution, "." / "..") while the cwd is not known for sure (a
        form the reader does not follow, CWD_UNFOLLOWED_RX, source / "."; a cd word that does not start a command in
        the neutral text, cd_commands; an unknown cd form; a seen cwd in a shim folder; a made
        folder). An unknown last part alone is not enough, nor is a hint word (a daily "/usr/bin/python3 -I"):
        after a cd the reader follows it knows the cwd, and "mkdir -p d && cp a/* d/", "for f in *; do cp "$f" ..."
        were refused (14-day replay: 82, then 40 commands with the hint)."""
        b = v.rstrip('/').rsplit('/', 1)[-1]
        if not b or b in ('.', '..') or re.search(r'[$`*?\[\]{}' + UNK + WHL + ']', b):
            return bool(self.cwd_unfollowed or self.cwd is None or self.shim_cwd or self.made_dirs
                        or self.made_dirs_full or self.cd_unsure() or self.hidden())
        return any(self.shim(d + b) for d in SHIM_DIRS)

    def phys(self, p):
        """The path the kernel opens: a ".." goes up from the RESOLVED folder before it (a link into /usr/bin, or a
        folder this command makes, Viktor 69978 "cp ub/../bin/git x"), not the written one (round 6, K4). None if a
        made folder's source is unknown."""
        parts = p.split('/')
        if '..' not in parts:
            return self.via_made(os.path.normpath(p))
        if self.dotdot_unknown():  # round 9 (d): after a link this reader does not follow a ".." is not known
            return None
        cur = '/' if p.startswith('/') else ''
        for part in parts:
            if part in ('', '.'):
                continue
            if part == '..':
                m = self.via_made(os.path.normpath(cur or '.'))
                if m is None:
                    return None
                try:
                    r = os.path.realpath(m)
                except (OSError, ValueError):
                    r = m
                cur = os.path.dirname(r) or '/'
            else:
                cur = os.path.join(cur, part)
        return self.via_made(os.path.normpath(cur or '.'))

    def isdir(self, b):
        if b not in self.dir_cache:
            self.tick()
            try:
                self.dir_cache[b] = os.path.isdir(b)
            except (OSError, ValueError):
                self.dir_cache[b] = True
        return self.dir_cache[b]

    def shim(self, p):
        if p is None or p in self.made_shims:
            return True
        if p not in self.shim_cache:  # one stat/read per path per command (a 400 KB command repeats them)
            self.tick()
            self.shim_cache[p] = len(p) < 1024 and is_shim(p)
        return self.shim_cache[p]

    def may_be_shim(self, tok, base_dir=None):
        """A path word with an unknown part ($X, {x}, a substitution, a glob): can it name a shim? Only its static
        prefix is known; a prefix that cannot reach a shim folder (and no "..") cannot. A leading unknown, a ".."
        after one or an unknown cwd can only if the command hints at a shim (Viktor 69744)."""
        t = self.partial(tok).replace(UNK, '\x00')
        m = re.search(r'[\x00$`*?\[\]{}]', t)
        prefix = t[:m.start()] if m else t
        if not prefix or '..' in t[len(prefix):]:
            return bool(self.hint) or (self.dotdot_unknown() and '..' in t.split('/'))
        if self.dotdot_unknown() and '..' in prefix.split('/'):
            return True  # round 9 (d): after a link this reader does not follow a ".." is unknown, never harmless
        if prefix.startswith('/'):
            pres = [prefix]
        else:
            bs = self.bases(base_dir)
            if not bs:
                return bool(self.hint)
            pres = [os.path.join(b, prefix) for b in bs]
        for pre in pres:
            pre = os.path.normpath(pre) + ('/' if pre.endswith('/') else '')
            k = pre.rstrip('/') or '/'
            m = self.via_made(k)
            if m is None:
                return True  # under a folder made from an unknown source
            if m != k:
                pre = m.rstrip('/') + '/'
            if any(pre.startswith(d) or d.startswith(pre) for d in SHIM_DIRS):
                return True
        return False

    def runnable(self, p):
        """An executable regular file (a shim too); an error reads as runnable (fail-closed)."""
        try:
            st = os.stat(p)
        except (FileNotFoundError, NotADirectoryError, ValueError):
            return False
        except OSError:
            return True
        return stat.S_ISREG(st.st_mode) and bool(st.st_mode & 0o111)

    def prog_path(self, tok):
        """The file a command word runs: a path, the PATH lookup of a bare name (None if not found), '?' unknown."""
        v = self.expand(tok)
        if v is None:
            return '?'
        if '/' in v:
            return self.path(tok) or '?'
        key = (v, self.vars.get('PATH'))
        if key not in self.which_cache:
            self.which_cache[key] = which(v, self.vars.get('PATH'))
        return self.which_cache[key]

    def sources(self, tok, base_dir=None):
        """The files a source word names: a glob is expanded on the filesystem (no match: none), anything not
        resolvable is [None] (fail-closed, see may_be_shim). Round 6, K2: a relative word that may name a shim next
        to a cwd form also gets a None, NEXT TO what it resolves to (not instead: trigger_word looks for the real
        shim path and skips None; "cd /usr/bin; tar cf - git" is refused on main)."""
        out = self._sources(tok, base_dir)
        if base_dir is None and (self.cwd_forms or self.hidden()) and None not in out:
            t0 = self.partial(tok)
            if not t0.startswith('/') and self.shim_named(t0):
                out = out + [None]
        return out

    def _sources(self, tok, base_dir=None):
        for var, wds in self.loops.items():
            rx = re.compile(r'\$\{%s\}|\$%s(?!\w)' % (var, var))
            if rx.search(tok):
                if len(wds) > GLOB_CAP:  # round 7, K1: past the cap unknown, never a silent cut
                    return [None]
                out = []
                for w in wds:
                    self.tick()
                    out += self.sources(rx.sub(lambda m: w, tok), base_dir)
                return out
        b = re.search(r'\{([^{}$`]*,[^{}$`]*)\}', tok)
        if b:  # a simple brace list: each word on its own
            ws = b.group(1).split(',')
            if len(ws) > GLOB_CAP:
                return [None]
            out = []
            for w in ws:
                self.tick()
                out += self.sources(tok[:b.start()] + w + tok[b.end():], base_dir)
            return out
        t = plain(tok)
        if tok.startswith(QT):  # a quoted or escaped leading "~" (card fb884720): an unknown part
            return [None] if self.may_be_shim(tok, base_dir) else []
        if not re.search(r'[*?\[]', t):
            p = self.path(tok, base_dir)
            if p is None:
                return [None] if self.may_be_shim(tok, base_dir) else []
            return [p]
        if re.search(r'[`{}' + UNK + WHL + ']', t):
            return [None] if self.may_be_shim(tok, base_dir) else []
        if t.startswith('~'):
            t2 = self.tilde(t)
            if UNK in t2:  # ~name / ~- / no HOME: an unknown part (card 1de710fa)
                return [None] if self.may_be_shim(tok, base_dir) else []
            t = t2
        try:
            t = re.sub(r'\$\{(\w+)\}|\$(\w+)', lambda m: self.vars[m.group(1) or m.group(2)], t)
        except (KeyError, TypeError):
            return [None] if self.hint else []
        if t.startswith('/'):
            pats = [t]
        else:
            bs = self.bases(base_dir)
            if not bs:
                return [None] if self.hint else []
            pats = [os.path.join(b, t) for b in bs]
        if self.made_dirs_full:  # round 7, K1: past the made-folder cap a folder that does not exist yet may be one
            for pt in pats:
                head = pt[:re.search(r'[*?\[]', pt).start()].rsplit('/', 1)[0] or '/'
                if self.via_made(os.path.normpath(head)) is None:
                    return [None]
        for k, pt in enumerate(list(pats)):  # round 8 (e): ".." before the glob part: resolved physically first
            parts = pt.split('/')
            gi = next((i for i, x in enumerate(parts) if re.search(r'[*?\[]', x)), len(parts))
            if '..' in parts[gi:]:
                return [None]
            if '..' in parts[:gi]:
                head = self.phys('/'.join(parts[:gi]) or '/')
                if head is None:
                    return [None]
                pats[k] = head.rstrip('/') + '/' + '/'.join(parts[gi:])
        for pt in list(pats):
            for md, src in self.made_dirs:  # a glob under a made folder matches in its source folder
                if pt.startswith(md.rstrip('/') + '/'):
                    if src is None:
                        return [None]
                    pats.append(os.path.normpath(src) + '/' + pt[len(md.rstrip('/')) + 1:])
        try:
            out = [m for m in self.made_shims for pt in pats if glob_part_match(m, pt)]  # round 8 (e)
            for pt in pats:
                g = self.glob(pt)
                if len(g) > GLOB_CAP:
                    return [None]  # round 6, K5: above the cap the matches are not known
                for x in g:
                    if '..' in x.split('/'):  # round 7, K4: "ub/../bin/gi[t]" with ub -> /usr/bin is /usr/bin/git
                        x = self.phys(x)
                        if x is None:
                            return [None]
                    out.append(os.path.normpath(x))
            if len(out) > GLOB_CAP:
                return [None]
            return out
        except Exception:
            return [None]

    def globs(self, tok):
        """Matches of a glob token (variables expanded, relative to the cwd), [] if none or not resolvable."""
        t = plain(tok)
        try:
            t = re.sub(r'\$\{(\w+)\}|\$(\w+)', lambda m: self.vars[m.group(1) or m.group(2)], t)
        except KeyError:
            return []
        if not t.startswith('/') and self.cwd:
            t = os.path.join(self.cwd, t)
        try:
            return self.glob(t)  # round 7, K1: every match (the glob cache and the time budget bound it)
        except Exception:
            return []


def lit_shim(ctx, lit):
    """A path literal in code. f-strings, ${} templates, %s and $VAR are unknown parts; a path whose START is built at
    run time is NOT MODELLED (see the docstring), a known start goes through the static-prefix rule."""
    key = (lit, ctx.ckey())
    if key in ctx.lit_cache:
        return ctx.lit_cache[key]
    if len(lit) > 1024 or '\n' in lit:
        r = False
    else:
        t = re.sub(r'%[sdr]|\$\{[^{}]*\}|\{[^{}]*\}', '\x00', lit)
        t = ctx.partial(t).replace(UNK, '\x00')
        if re.search(r'[*?\[\]]', t):
            r = False  # code does not glob: "[A-Za-z]+" or "/usr/bin/g*" names no file (glob.glob(..) is a run-time name)
        elif '\x00' in t:
            r = False if t.startswith('\x00') else ctx.may_be_shim(t.replace('\x00', '$\x00'))
        else:
            p = ctx.path(lit)
            r = p is not None and ctx.shim(p)
    ctx.lit_cache[key] = r
    return r


def shim_prog(ctx, prog):
    return prog is not None and (prog == '?' or ctx.shim(prog))


def trigger_word(ctx, tok):
    """Does this word name a shim (by any spelling the reader resolves) or the installer?"""
    if tok == EMPTY:
        return False
    key = (tok, ctx.ckey(), len(ctx.made_shims))
    if key in ctx.trig_cache:
        return ctx.trig_cache[key]
    r = _trigger_word(ctx, tok)
    ctx.trig_cache[key] = r
    return r


def _trigger_word(ctx, tok):
    t = plain(tok)
    v = ctx.partial(tok)
    if INST_WORD.search(t) or INST_WORD.search(v):
        return True
    for m in SHIM_ABS.finditer(v):
        if ctx.shim(os.path.normpath(m.group(0))):
            return True
    cands = [tok]
    if '=' in t:
        cands.append(tok.split('=', 1)[1])
    if re.match(r'^-[A-Za-z]', t) and len(t) > 2:
        cands.append(tok[2:])
    if t.lower().startswith('file://'):
        cands.append(tok[7:])
    for c in cands:
        ct = plain(c)
        if not ct or len(ct) > 1024 or '\n' in ct or (' ' in ct and '/' not in ct):
            continue
        for p in ctx.sources(c):
            if p is not None and ctx.shim(p):
                return True  # an unknown part is no trigger by itself (Viktor 69744 (2): a shim path, the installer)
    return False


def text_trigger(ctx, text):
    """Raw text (a heredoc body, a process substitution) that names a shim, a shim folder or the installer, or renames
    argv[0]."""
    if INST_WORD.search(text) or RENAME_TEXT.search(text) or re.search(r'usr/+(?:bin|libexec)', text):
        return True
    return any(ctx.shim(os.path.normpath(m.group(0))) for m in SHIM_ABS.finditer(text))


KEEP = object()  # the destination is a folder: each file keeps the name it has in its own folder


def renames(ctx, src_tok, dest_name, link_base=None):
    """A shim (src) that will run under dest_name (or KEEP), another file name than its own. dest_name None: the name
    is not known (xargs appends it). Cached on everything it reads (a long command repeats the same copy)."""
    key = (ctx.partial(src_tok), 'KEEP' if dest_name is KEEP else dest_name, link_base, ctx.ckey(), len(ctx.made_shims),
           tuple(sorted((k, tuple(v)) for k, v in ctx.loops.items())))
    if key not in ctx.renames_cache:
        ctx.renames_cache[key] = _renames(ctx, src_tok, dest_name, link_base)
    return ctx.renames_cache[key]


def _renames(ctx, src_tok, dest_name, link_base):
    cands = ctx.sources(src_tok, link_base)
    t = plain(src_tok).rstrip('/')
    last = t.rsplit('/', 1)[-1] if '/' in t else None
    static_last = last if last and not re.search(r'[$`*?\[\]{}~' + UNK + WHL + ']', last) else None
    for p in cands:
        if not ctx.shim(p):
            continue
        if p is None and static_last and (dest_name is KEEP or dest_name == static_last):
            continue  # the path already runs under this name: the link adds no new one
        if p is None or dest_name is None:
            return True
        if (base(p) if dest_name is KEEP else dest_name) != real_base(p):
            return True
    return False


class Later:
    """The later stages of a pipeline, as a view (a copy per stage made a long pipeline quadratic)."""
    __slots__ = ('stages', 'start')

    def __init__(self, stages, start):
        self.stages, self.start = stages, start

    def __bool__(self):
        return self.start < len(self.stages)

    def __iter__(self):
        return (self.stages[k] for k in range(self.start, len(self.stages)))


def split_pipelines(neutral):
    """(simple command words, the later stages of its pipeline)."""
    for line in neutral.split('\n'):
        for lst in re.split(r'[;()`]|&&|\|\||(?<![<>&|])&(?![>&|])', line):
            stages = [tokens(st) for st in re.split(r'(?<![>])\|&?', lst)]
            stages = [st for st in stages if st]
            for k, toks in enumerate(stages):
                yield toks, Later(stages, k + 1)


def redir_outs(redirs):
    return [t for op, t in redirs if (op.startswith('>') or op.startswith('&>') or op == '<>')
            and plain(t) not in NOT_FILES and not re.match(r'^(?:\d+-?|-)$', t)]


def flow_ok(later, ctx, raw):
    """What a stage prints flows only into non-running sinks; raw: the bytes are a source file's, and then no later
    stage may write them to a file unchanged."""
    for toks in later:
        i, assigns, redirs, xargs = skip_prefix(toks)
        if xargs:
            return False
        if i >= len(toks):
            if raw and redir_outs(redirs):
                return False
            continue
        word = toks[i]
        nm = base(plain(ctx.expand(word) or word)).lower()
        args, k = [], i + 1
        while k < len(toks):
            t = toks[k]
            m = REDIR_RX.match(t)
            if m and (m.group(1) or t[0] in '<>&'):
                target = m.group(3)
                if not target and k + 1 < len(toks):
                    k += 1
                    target = toks[k]
                redirs.append((m.group(2), target))
            else:
                args.append(plain(t).lower())
            k += 1
        outs = redir_outs(redirs)
        if nm == 'base64' and any(a in ('-d', '-D', '--decode') or re.match(r'^-[a-zA-Z]*[dD]', a) for a in args):
            return False
        if nm == 'xxd' and any(a == '-revert' or re.match(r'^-[a-z]*r', a) for a in args):
            return False
        if nm in ('grep', 'egrep', 'fgrep', 'rg') and raw and any(a in ('-a', '--text') or re.match(r'^-[A-Za-z]*a', a)
                                                                for a in args):
            if outs:
                return False
            continue
        if nm == 'awk' and AWK_RUN.search(' '.join(args)):
            return False
        if nm in NONPRES:
            raw = False
            continue
        if nm == 'sed':  # prints its input (edited); a raw source could leave through its w command: refused
            if raw:
                return False
            continue
        if nm in PRES:
            if raw and (outs or (nm == 'tee' and any(not a.startswith('-') for a in args)) or
                        (nm == 'dd' and any(a.startswith('of=') and a[3:] not in NOT_FILES for a in args))):
                return False
            continue
        if INTERP_RX.match(nm) and stdin_reader(' '.join(toks)) is None:
            # round 14 (axis 3): a source's raw bytes on an interpreter's stdin are copied by any code
            # (sys.stdout.write(sys.stdin.read()), perl -pe ''): refused when its stdout goes to a file, its code writes
            # or runs, or no code is on the line (a script file); a later stage is judged on (raw stays)
            if raw:
                words_ = [plain(t) for t in toks[i + 1:] if not is_redir(t)]
                code_at, glued_at, _ = interp_opts(nm, words_)
                code = ' '.join(words_[k] for k in code_at if k < len(words_))
                if outs or not (code_at or glued_at) or code_runs(code) or WRITE_ANY.search(QSTR.sub(' ', code)):
                    return False
            continue  # a script file reading data on stdin (NOT MODELLED)
        if '/' in plain(word) and not INTERP_RX.match(nm) and not shim_prog(ctx, ctx.prog_path(word)):
            continue  # a script by its path (NOT MODELLED)
        return False
    return True


def data_consumer(seg, ctx):
    """A heredoc / here-string body that its command reads as data (not as code)."""
    toks = words(seg)
    while toks and toks[0] == '&':
        toks = toks[1:]
    i, assigns, redirs, xargs = skip_prefix(toks)
    if xargs:
        return False
    if i >= len(toks):
        return True
    word = toks[i]
    nm = base(plain(ctx.expand(word) or word)).lower()
    if nm in STDIN_DATA:
        return True
    if INTERP_RX.match(nm) and stdin_reader(seg) is None:
        return True  # a script file reading data (NOT MODELLED)
    prog = ctx.prog_path(word)
    if prog is None:
        return True  # not found: nothing runs
    if re.search(r'\.(?:sh|bash|zsh|py|mjs|cjs|js|ts|rb|pl)$', nm):
        return not shim_prog(ctx, prog)  # a script by its name (NOT MODELLED)
    return '/' in plain(word) and not shim_prog(ctx, prog)


# ---------------------------------------------------------------------------------------------------------------
# simple commands
# ---------------------------------------------------------------------------------------------------------------
LOOPVAR = {}


def judge_cmd(toks, later, ctx, depth, nested=0):
    """The rule refusing one simple command, or None."""
    ctx.tick()
    for v in ctx.loops:
        rx = LOOPVAR.get(v) or LOOPVAR.setdefault(v, re.compile(r'\$\{%s\}|\$%s(?!\w)' % (v, v)))
        if any(rx.search(t) for t in toks):
            wds = ctx.loops.pop(v)
            try:  # the loop's words substituted into every word of the command together (source and destination)
                if len(wds) > GLOB_CAP:  # round 7, K1: past the cap unknown, hint or not (never a silent cut)
                    return 'unproven'
                for w in wds:
                    r = judge_cmd([rx.sub(lambda m: w, t) for t in toks], later, ctx, depth, nested)
                    if r:
                        return r
            finally:
                ctx.loops[v] = wds
            return None
    rule, proven = judge_simple(toks, ctx, depth, later, nested)
    if rule:
        return rule
    if proven is not ALL:
        for k, t in enumerate(toks):
            if k not in proven and trigger_word(ctx, t):
                return 'unproven'
    if later:
        i = skip_prefix(toks)[0]
        nm = base(plain(toks[i])).lower() if i < len(toks) else ''
        if any(trigger_word(ctx, t) for k, t in enumerate(toks) if k != i) and not flow_ok(later, ctx, nm in WRITERS):
            return 'unproven'
    return None


# Interpreter options, per family (the local man pages: python3(1), perlrun(1), ruby(1), node(1), bash(1), zsh(1),
# osascript(1), php(1)): the letters that take the code as their argument, the options that take a value, and the
# options that end the option list (the module operand). The first operand (the script file) ends the options too:
# a later "-c" belongs to the script, not to the interpreter.
INTERP_FAMILY = (
    (re.compile(r'^python[\d.]*$'), 'c', {'-W', '-X', '--check-hash-based-pycs'}, {'-m'}, 'WXm'),
    (re.compile(r'^perl[\d.]*$'), 'eE', set(), set(), 'MmIxil0CdDVF'),
    (re.compile(r'^(?:ruby|irb)$'), 'e', {'-I', '-r', '-C', '-E', '-F', '--encoding'}, set(), 'IrCEFxK0TW'),
    (re.compile(r'^(?:node|deno|bun)$'), 'ep', {'-r', '--require', '--import', '-C', '--conditions', '--input-type',
                                               '--loader', '--experimental-loader'}, set(), 'rC'),
    (SHELL_RX, 'c', {'-o', '+o', '-O', '+O'}, set(), 'oO'),
    (re.compile(r'^osascript$'), 'e', {'-l', '-s'}, set(), 'ls'),
    (re.compile(r'^php$'), 'r', {'-c', '-d', '-f', '-z'}, set(), 'cdfz'),
)


REPEAT_CODE = re.compile(r'^(?:perl[\d.]*|ruby|irb|osascript)$')
PERL_RX = re.compile(r'^perl[\d.]*$')
SHELL_LONG_VAL = {'--rcfile', '--init-file'}


def shell_opts(args):
    """sh/bash/zsh (bash(1), zsh(1)): -c is a flag anywhere in the options (-cx, -c -x, -xc); the command string is the
    first operand and the words after it are $0 $1 ...; o and O in a cluster take the next word (-o pipefail, -euo
    x); --rcfile/--init-file take one. Without -c the first operand is a script file."""
    k, c_seen, need = 0, False, 0
    while k < len(args):
        a = plain(args[k])
        if need:
            need -= 1
            k += 1
            continue
        if a in ('--', '-'):
            k += 1
            break
        if a == EMPTY or not a.startswith(('-', '+')):
            break
        if a.startswith('--'):
            need = 1 if a in SHELL_LONG_VAL else 0
            k += 1
            continue
        body = a[1:]
        c_seen = c_seen or 'c' in body
        need = body.count('o') + body.count('O')
        k += 1
    if c_seen:
        return ([k] if k < len(args) else []), [], k + 1
    return [], [], k


def interp_opts(name, args):
    """(code positions in args, glued-code positions, end): end is the index of the first operand (the script or the
    module); the words from there on are the script's arguments. Unknown interpreters: the generic reading."""
    letters, valued, ending, glued_val = 'ceE', OPT_ARG_INTERP, set(), ''
    for rx, lt, va, en, gv in INTERP_FAMILY:
        if rx.match(name):
            letters, valued, ending, glued_val = lt, va, en, gv
            break
    if SHELL_RX.match(name):
        return shell_opts(args)
    code, glued, k = [], [], 0
    while k < len(args):
        a = plain(args[k])
        if a == '--' or a == '-' or not a.startswith(('-', '+')) or a == EMPTY:
            return code, glued, (k + 1 if a == '--' else k)
        if a.startswith('--'):
            if a in ('--eval', '--print', '--command') and 'e' in letters:
                code.append(k + 1)
                return code, glued, k + 2
            k += 2 if a in valued else 1
            continue
        if a in ending:
            return code, glued, k + 1  # -m module: the module is the script
        if a in valued:
            k += 2
            continue
        body = a[1:]
        if name in ('node', 'deno', 'bun') and len(body) > 1 and set(body) <= set('pe'):
            code.append(k + 1)  # node -pe 'code' (and -ep): both letters take the next word as the code
            return code, glued, k + 2
        j = -1
        while j + 1 < len(body):
            j += 1
            ch = body[j]
            if ch in 'l0' and PERL_RX.match(name):  # perl -l[octal], -0[octal|xHEX]: only digits are the value
                m = re.match(r'x[0-9a-fA-F]*|[0-7]*', body[j + 1:]) if ch == '0' else re.match(r'[0-7]*', body[j + 1:])
                j += len(m.group(0))
                continue
            if ch in glued_val:
                if ch == 'm' and 'm' in ''.join(ending).replace('-', ''):
                    return code, glued, k + (1 if j + 1 < len(body) else 2)  # python -mmod / -m mod: the module
                break  # -Mmod, -Idir, -Wd ...: the rest of the word is the option's value
            if ch in letters:
                if j + 1 < len(body):
                    glued.append(k)  # -cCODE / -e'..': the code is glued to the option
                    if not REPEAT_CODE.match(name):
                        return code, glued, k + 1
                    break
                code.append(k + 1)
                if not REPEAT_CODE.match(name):
                    return code, glued, k + 2  # the words after the code are its argv (sys.argv, $0 $1 ...)
                k += 1  # perl, ruby, osascript: -e can repeat; the code's argv starts at the first operand
                break
        k += 1
    return code, glued, k


def judge_simple(toks, ctx, depth, later=(), nested=0):
    """Round 13 (Viktor 70915): a locale name assigned in front of this command (NAME=v cmd, env NAME=v) makes its
    text reads unproven while this command (and the code it runs) is judged, not the rest of the text."""
    if not any(re.match(R13_LOCALE_NAME + '$', k) for k in skip_prefix(toks)[1]):
        return _judge_simple(toks, ctx, depth, later, nested)
    saved = getattr(ctx, 'r13_locale', False)
    ctx.r13_locale = True
    try:
        return _judge_simple(toks, ctx, depth, later, nested)
    finally:
        ctx.r13_locale = saved


def _judge_simple(toks, ctx, depth, later=(), nested=0):
    """(rule, None) refuses; (None, proven) lets the command through as far as this reader sees: proven is ALL or the
    set of word indexes whose position is understood; judge_cmd checks the others for a trigger."""
    hits = []
    i, assigns, redirs, xargs = skip_prefix(
        toks, on_env_s=lambda t: hits.append(judge(plain(t), ctx, depth + 1)))
    hits = [h for h in hits if h]
    if hits:
        return hits[0], None
    if xargs and xargs.startswith('replace:') and len(xargs) > len('replace:'):
        # xargs -I R / -J R: every R in the command is a word read from stdin, an unknown part (card 1de710fa); the
        # docstring's rule then decides (a possible shim if the command names a shim folder or which / command -v)
        rep = xargs[len('replace:'):]
        toks = toks[:i] + [t.replace(rep, UNK) for t in toks[i:]]
    if i >= len(toks):
        for k, v in assigns.items():  # a standalone assignment: later commands see it (not exported)
            ctx.vars[k] = ctx.partial(v)
        return None, ALL
    word = toks[i]
    args, argi = [], []
    k = i + 1
    while k < len(toks):  # redirections after the command word
        t = toks[k]
        m = REDIR_RX.match(t)
        if m and (m.group(1) or t[0] in '<>&'):
            target = m.group(3)
            if not target and k + 1 < len(toks):
                k += 1
                target = toks[k]
            redirs.append((m.group(2), target))
        else:
            b = re.search(r'\{([^{}$`\x01\ue000-\ue07f' + UNK + r']*,[^{}$`\x01\ue000-\ue07f' + UNK + r']*)\}', t)
            ws = b.group(1).split(',') if b else None
            if ws is not None and len(ws) > GLOB_CAP:  # round 7, K1: past the cap the word is unknown, never cut
                ws = None
                t = t[:b.start()] + UNK + t[b.end():]
            for w in ([t[:b.start()] + w + t[b.end():] for w in ws] if ws is not None else [t]):
                args.append(w)
                argi.append(k)
        k += 1
    ex = ctx.expand(word)
    name = base(plain(ex if ex is not None else word)).lower()
    low_args = [plain(a).lower() for a in args]
    outs = redir_outs(redirs)
    ins = [t for op, t in redirs if op == '<']
    own = {k for k in range(i) if re.match(r'^[A-Za-z_]\w*=', toks[k])}  # prefix assignments: environment data

    # rename: the "-" precommand, an exported zsh ARGV0, a command word that is a shim of another name
    if word == '-':
        if args and shim_prog(ctx, ctx.prog_path(args[0])):
            return 'rename', None
        return None, {i}
    if not ctx.link_made and name not in LINKERS and not INTERP_RX.match(name) and (
            name not in NO_LINK or (name == 'git' and git_sub(low_args) not in GIT_NO_LINK)
            or (name == 'gh' and GH_LINK.intersection(low_args))):
        ctx.link_made = True  # round 10 (d): a program that may make, move or rename a link (NO_LINK)
    prog = ctx.prog_path(word) if name not in ('cd', 'export', 'exec', 'hash') else None
    zsh = ctx.shell == 'zsh'
    a0 = assigns.get('ARGV0') if 'ARGV0' in assigns else (ctx.vars.get('ARGV0') if 'ARGV0' in ctx.exported else None)
    if zsh and a0 is not None and shim_prog(ctx, prog):
        if prog == '?' or base(ctx.partial(a0)) != real_base(prog):
            return 'rename', None
    if prog and prog != '?' and ctx.shim(prog):
        if base(ex if ex is not None else word) != real_base(prog):
            return 'rename', None
        own.add(i)  # a shim under its own name

    # interpreters: the code arguments are judged as code; an escaped (unquoted) one too
    if INTERP_RX.match(name):
        if CLOSED_GRAMMAR and (ctx.hint or ctx.switch) and re.match(r'^(?:tclsh|wish|expect|php|lua|swift|pwsh)'
                                                                     r'[\d.]*$', name):
            # round 14 (card 55a4090f): php file_get_contents / file_put_contents, lua io.open, swift FileManager
            # copied a shim on 6e2c1268 (rc 0: no sink word this reader knows); like Tcl, not modelled: refused
            # round 12 (D), card d9e5f31f: Tcl code (tclsh, wish, expect: a script file, -c, stdin) is not read by
            # this reader; its file copy / file link / exec / spawn run anything, so a Tcl run with the hint on is
            # not proven (Viktor 70690: expect -c 'spawn ..' is the same family)
            return 'unproven', None
        code_at, glued_at, end = interp_opts(name, args)
        # round 10 (d), card 0bf2f251 (Viktor 70328 / 70346, Klodel 70358): code may rename, move or link a link this
        # reader does not follow (os.rename / os.replace, pathlib, perl rename, FileUtils.mv, a name built at run time,
        # a script file, code on stdin), so after any interpreter runs every ".." is unknown, by class and not by a
        # list of call names. Only a shell running a string (sh -c '..') is left to its own words: they are read as
        # shell, and a mv or ln in them decides as anywhere else.
        if not (SHELL_RX.match(name) and code_at):
            ctx.link_made = True
        ctx.r12_stdout = bool(outs or later)  # round 12 (B): where this interpreter's stdout goes
        if not SHELL_RX.match(name):  # round 12 (A): heredoc code languages (a shell's text is read as shell)
            ctx.r12_langs = getattr(ctx, 'r12_langs', frozenset()) | {name}
        ctx.r12_lang = name
        ctx.r12_any_out = bool(getattr(ctx, 'r12_any_out', False) or outs or later)
        try:
            for k2 in code_at:
                if k2 >= len(args):
                    continue
                txt = plain(args[k2])
                if name != 'osascript':
                    r = judge(txt, ctx, depth + 1, shell=name) if SHELL_RX.match(name) else code_judge(txt, ctx, depth)
                    if r:
                        return r, None
                    if not ctx.r12_stdout and not SHELL_RX.match(name):
                        # judged with its real stdout: the second reading of the same text (s.code) may use it
                        ctx.r12_ok = getattr(ctx, 'r12_ok', frozenset()) | {txt}
                own.add(argi[k2])
            if name == 'osascript':
                script = '\n'.join(plain(args[k2]) for k2 in code_at if k2 < len(args))
                r = code_judge(script, ctx, depth)
                if r:
                    return r, None
        finally:
            ctx.r12_stdout = True
            ctx.r12_lang = None
        for k2 in glued_at:
            if not SHELL_RX.match(name):
                own.add(argi[k2])
        # options and their values ("sh -c" with no string: end is past the words)
        own |= {argi[k2] for k2 in range(min(end, len(argi))) if k2 not in code_at and k2 not in glued_at}
        codes = [plain(args[k2]) for k2 in code_at if k2 < len(args)] + [plain(args[k2])[2:] for k2 in glued_at]
        data_only = codes and not any(code_runs(c) or WRITE_ANY.search(QSTR.sub(' ', c)) or
                                      (READB_RX.search(c) and (outs or later)) for c in codes)
        # round 14 (card 55a4090f, axes 2 and 3, Viktor 71006): bytes reach the code without any call in it: a shim
        # among the words after the code or the script (perl / ruby -p / -n, <>, ARGF, @ARGV, sys.argv) or on its
        # stdin through "<". The signal is the shim path on the command line, not the code's shape: such a run is
        # refused unless its code only reads and prints, and its stdout stays on the terminal. Code on the line only:
        # a script file stays NOT MODELLED (its own text may name the shim), a shell's code is read as shell.
        tail = [args[k2] for k2 in range(min(end, len(args)), len(args)) if k2 not in code_at and k2 not in glued_at]
        if codes and not SHELL_RX.match(name) and \
                any(trigger_word(ctx, t) for t in tail + ins) and \
                not (data_only and not outs and not later):
            return 'unproven', None
        if data_only:
            own |= {argi[k2] for k2 in range(end, len(args))}  # code that only reads and prints: its argv is data
        if not code_at and not glued_at:
            if nested >= len(SUFFIX_CAP):
                return None, ALL  # a runner chain deeper than the runner levels (NOT MODELLED)
            r = suffix_check(args, ctx, depth, nested)  # a script file and its args (NOT MODELLED): a runnable suffix
            return (r, None) if r else (None, ALL)
        return None, own | sentences(args, argi)  # code with arguments: the words are checked
    if name in ('source', '.'):
        ctx.cwd_unfollowed = True  # round 6, K2: the file may cd anywhere (and move a link: NO_LINK, round 10)
        ctx.cwd_forms = True  # round 7 (Viktor 70046): else sources() never asks shim_named
        return unknown_runner(toks, i, args, argi, ctx, depth, nested, own, later)
    if name in ('cd', 'chdir', 'pushd', 'popd', 'dirs'):
        # The cwd (round 5, card fb884720, Viktor 69882, Klodel 69884): only the EXACT forms are known, any other form
        # leaves the cwd unknown, so a relative path after it counts as a possible shim. Known: "cd" (HOME), "cd DIR",
        # "pushd DIR" (DIR remembered for popd), a plain "popd" with a remembered DIR, "dirs" that only prints.
        # Unknown: any option (cd -P/-q/--, pushd -q ...), "cd -" (OLDPWD), "cd +N"/"-N" and pushd +N (the stack),
        # zsh "cd OLD NEW" (a substitution in the cwd), a relative DIR while CDPATH is set (a CDPATH entry may win),
        # "dirs DIR" (zsh: replaces the stack; the stack is forgotten, so a later popd is unknown).
        # Round 5b (Viktor 69953): a cd this reader follows may not take effect (a subshell, a pipeline element, "&", a
        # failed cd, false && cd, a function body, env / nohup / command cd), so every cwd entered stays possible to
        # the end of the command (Ctx.seen_cwds; a relative DIR is noted against each of them too); after the first
        # cd form $PWD / $OLDPWD are no longer proven (unknown parts); any form not exactly known (popd on a stack
        # this reader does not hold, pushd without DIR, dirs DIR, and every form while a cd-changing zsh option or
        # cdpath appears) makes the cwd unknown and every unknown part after it a possible shim, args or not.
        if name == 'dirs':
            if any(a not in ('-v', '-l', '-p') for a in args):
                ctx.dirstack = []  # the stack is replaced: a later popd is unknown
            return None, ALL
        old = ctx.cwd
        cdpath = assigns.get('CDPATH', ctx.vars.get('CDPATH')) or ctx.cd_rel_unknown
        rel = None

        def exact_dir(a):
            v = ctx.expand(a)
            if v is None or v == '' or v.startswith(('-', '+')):
                return None, None
            if cdpath and not v.startswith(('/', './', '../')) and v not in ('.', '..'):
                return None, None
            if v.startswith('/'):
                return os.path.normpath(v), None
            if old is None:
                return None, None
            return os.path.normpath(os.path.join(old, v)), v
        if ctx.cd_unknown:
            new = None
        elif name in ('cd', 'chdir') and not args:
            new = ctx.vars.get('HOME')
        elif name in ('cd', 'chdir', 'pushd') and len(args) == 1:
            new, rel = exact_dir(args[0])
            if name == 'pushd' and new is not None:
                ctx.dirstack.append(old)
        elif name == 'popd' and not args and ctx.dirstack:
            new = ctx.dirstack.pop()
        else:
            new = None
        if new is None:
            ctx.dirstack = []
            ctx.hint = True
        else:
            if rel is not None:
                for s in list(ctx.seen_cwds):
                    ctx.note_cwd(os.path.normpath(os.path.join(s, rel)))
            ctx.note_cwd(new)
        if ctx.cd_unknown:  # round 7, K1: a list filled by this cd (note_cwd) made the cwd unknown; it stays so
            new = None
        ctx.cwd = new
        # $PWD / $OLDPWD follow the cwd (Viktor 69882), unless a cwd seen is in, above or made from a shim folder:
        # then the cd that set them may not have taken effect (round 5b)
        for var, val in (('PWD', new), ('OLDPWD', old)):
            if val is None or ctx.pwd_unsure:
                ctx.vars.pop(var, None)
            else:
                ctx.vars[var] = val
        return None, ALL
    if name in ('for', 'select') and len(args) >= 2 and args[1] == 'in' and re.match(r'^[A-Za-z_]\w*$', args[0]):
        ctx.vars.pop(args[0], None)
        ctx.loops[args[0]] = args[2:]
        return None, ALL
    if name in ('export', 'typeset', 'declare', 'local', 'readonly', 'setopt', 'unset', 'set', 'shift', 'alias'):
        x = name == 'export' or any(a.startswith('-') and 'x' in a for a in args)
        if name in ('set', 'setopt') and any(re.match(r'^[-+][A-Za-z]+$', a) and CD_OPT_LETTERS & set(a[1:])
                                             for a in args):
            ctx.set_cd_unknown()  # set -J (autocd), -N, -T, -w: where a later cd goes is not known (round 5b)
        for a in args:
            m = re.match(r'^([A-Za-z_]\w*)(?:=(.*))?$', a)
            if m:
                if m.group(2) is not None:
                    ctx.vars[m.group(1)] = ctx.partial(m.group(2))
                if x:
                    ctx.exported.add(m.group(1))
        if name == 'alias':
            return None, set()
        return None, ALL
    if name == 'exec':
        k2, nm, dash = 0, None, False
        while k2 < len(args) and args[k2].startswith('-') and args[k2] != '-':
            o = args[k2]
            if o == '--':
                k2 += 1
                break
            if 'l' in o[1:]:
                dash = True
            if 'a' in o[1:]:
                nm = args[k2 + 1] if k2 + 1 < len(args) else ''
                k2 += 2
                continue
            k2 += 1
        if k2 >= len(args):
            return None, ALL
        p = ctx.prog_path(args[k2])
        if shim_prog(ctx, p) and (nm is not None or dash):
            if nm is None:
                n0 = base(plain(ctx.expand(args[k2]) or args[k2]))
            else:
                n0 = '' if nm == EMPTY else base(plain(ctx.expand(nm) or UNK))
            if dash:
                n0 = '-' + n0
            if p == '?' or not n0 or n0 != real_base(p):
                return 'rename', None
        r = judge_cmd(args[k2:], later, ctx, depth, nested)
        return r, (None if r else ALL)
    if name == 'hash':
        if len(args) >= 3 and args[0] == '-p':
            if renames(ctx, args[1], base(args[2])):
                return 'rename', None
        for a in args:
            m = re.match(r'^([^=-][^=]*)=(.+)$', a)
            if m and renames(ctx, m.group(2), base(m.group(1))):
                return 'rename', None
        return None, ALL
    if name == 'find':
        return find_exec(args, ctx, depth)
    if name in LINKERS:
        return link_copy(name, args, ctx, xargs, ins)
    if name in WRITERS:
        return writers(name, args, outs, ins, ctx)
    if name in ('xcode-select', 'softwareupdate'):
        if xargs:
            return 'unproven', None  # xargs appends words read from stdin: the flags are not known here
        low_args = [ctx.partial(a).lower() for a in args]
        if any(UNK in a or '$' in a or '`' in a for a in low_args):
            return 'unproven', None  # "$@", $F, $(..): an argument this reader cannot see
    if name == 'xcode-select':
        if any(a in ('-install', '--install') or a.startswith('--inst') or a.startswith('-inst') for a in low_args):
            return 'xcode_install', None
        prev = None
        for a in low_args:
            if a not in XCS_SAFE and prev not in ('-s', '--switch'):
                return None, own
            prev = a
        return None, ALL
    if name == 'softwareupdate':
        for a in low_args:
            if a == '--install' or (re.match(r'^-[a-z]+$', a) and 'i' in a):
                return 'swupdate', None
        if all(a in SWU_SAFE or not a.startswith('-') for a in low_args):
            return None, ALL
        return None, own
    if name == 'open':
        vals = [ctx.partial(a).lower() for a in args]
        if any(a in ('-r', '--reveal') for a in low_args):
            return None, ALL  # open -R reveals in the Finder, it launches nothing
        joined = ' '.join(vals)
        if 'install command line' in joined or BID in joined or 'installondemand' in joined:
            return 'installer', None
        if UNK in joined and ctx.inst_hint:
            return 'installer', None
        for a in args:
            if any(ch in a for ch in '*?['):
                if any(APP in g.lower() for g in ctx.globs(a)):
                    return 'installer', None
        return None, ALL
    if name == 'launchctl':
        sub = low_args[0] if low_args else ''
        if sub == 'asuser' and len(args) >= 3:
            r = judge_cmd(args[2:], later, ctx, depth, nested)
            return r, (None if r else ALL)
        if sub == 'submit':
            rest = args[args.index('--') + 1:] if '--' in args else []
            for k2, a in enumerate(args[:-1]):
                if a == '-p':
                    rest = [args[k2 + 1]] + rest[1:]
            if rest:
                r = judge_cmd(rest, later, ctx, depth, nested)
                if r:
                    return r, None
            return None, own
        joined = ' '.join(ctx.partial(a).lower() for a in args)
        if sub in LCTL_SAFE:
            return None, ALL
        if 'installondemand' in joined or 'commandlinetools' in joined:
            return 'installer', None
        return None, own
    if name == 'git':
        return None, (ALL if git_safe(low_args) else own)
    if name == 'gh':
        return None, (own if low_args and low_args[0] in ('alias', 'extension', 'ext') else ALL)
    if name in ('awk', 'gawk', 'nawk', 'mawk'):  # the program is data unless it runs a command (system, pipe, getline)
        k2, prog_k = 0, None  # awk(1): -F fs, -v var=value, -f progfile (glued or not); case matters
        while k2 < len(args):
            a = plain(args[k2])
            if a == '--':
                prog_k = k2 + 1 if k2 + 1 < len(args) else None
                break
            if a.startswith('-f'):
                return None, own  # a program file (NOT MODELLED): the words are checked
            if a in ('-F', '-v'):
                k2 += 2
                continue
            if a.startswith('-') and a != '-' and a != EMPTY:
                k2 += 1
                continue
            prog_k = k2
            break
        if prog_k is None or prog_k >= len(args) or AWK_RUN.search(plain(args[prog_k])):
            return None, own  # -v values stay checked: a program that runs a command may run them
        return None, own | {argi[k3] for k3 in range(prog_k + 1)}  # options and the program; file operands checked
    if name in ('sed', 'gsed'):  # sed(1): [-Ealnru] [-e command] [-f command_file] [-i extension] [file ...]
        k2, prog_seen = 0, False
        while k2 < len(args):
            a = plain(args[k2])
            if a in ('-e', '-f', '-i', '-I', '--expression'):
                if a == '-f':
                    return None, own  # a command file (NOT MODELLED): the words are checked
                own = own | {argi[k2]} | ({argi[k2 + 1]} if k2 + 1 < len(args) else set())
                prog_seen = prog_seen or a in ('-e', '--expression')
                k2 += 2
                continue
            if a.startswith('-'):
                own = own | {argi[k2]}
                k2 += 1
                continue
            if not prog_seen:
                own = own | {argi[k2]}  # the first operand is the sed script
                prog_seen = True
            k2 += 1  # file operands: checked (a shim read by sed and written by w or > is a copy)
        return None, own
    if name in DATA:
        if name == 'base64' and any(a in ('-d', '-D', '--decode') or re.match(r'^-[a-zA-Z]*[dD]', a)
                                    for a in low_args):
            return None, own
        if name == 'xxd' and any(a == '-revert' or re.match(r'^-[a-z]*r', a) for a in low_args):
            return None, own
        return None, ALL
    raw = plain(word)
    if prog is None and ' ' in raw and '/' not in raw:
        return None, ALL  # a quoted multi-word command name that PATH does not find: nothing runs
    full = (raw if raw.startswith('/') else os.path.join(ctx.cwd or '', raw)).lower()
    if (APP + '.app') in full:
        return 'installer', None
    if any(ch in raw for ch in '*?[') and any(APP in g.lower() for g in ctx.globs(word)):
        return 'installer', None
    return unknown_runner(toks, i, args, argi, ctx, depth, nested, own, later)


def sentences(args, argi):
    """A script run's quoted multi-word arguments (a message text): data for the script, which is NOT MODELLED."""
    return {argi[k] for k, a in enumerate(args) if re.search('[\x01\ue020\ue009\ue00a]', a)}


SUFFIX_CAP = (16, 6, 3)  # words judged as a command start, per runner level (a runner's runner ...)


def suffix_check(args, ctx, depth, level=0):
    """Each later word that could start a command is judged as one (a runner: repeat, script, ssh, bg-run.py ...)."""
    cnt = 0
    for j, a in enumerate(args):
        if '$' in a:
            a = ctx.expand(a) or a  # $X / ${X:-word}: a known value is the word that runs
        if a.startswith('-') or a == EMPTY or not re.match(r'^[\w./+:@%=-]+$', plain(a)):
            continue
        pp = ctx.prog_path(a)
        if pp is None and plain(a) not in PREFIX_PLAIN and plain(a) not in RUNNER_WORDS:
            continue  # not found on PATH: no command starts here
        if pp not in (None, '?') and '/' in plain(a) and not ctx.runnable(pp):
            continue  # a path that is no executable file (a folder, a data file, nothing): no command starts here
        cnt += 1
        if cnt > SUFFIX_CAP[level]:
            break
        r = judge_cmd(args[j:], (), ctx, depth, nested=level + 1)
        if r:
            return r
    return None


RUNNER_WORDS = {'exec', 'eval', 'source', '.', 'repeat', 'builtin', 'command', 'nohup', 'time', 'noglob', 'hash'}
SCRIPT_EXT = re.compile(r'\.(?:sh|bash|zsh|py|mjs|cjs|js|ts|rb|pl)$')


def unknown_runner(toks, i, args, argi, ctx, depth, nested, own, later):
    """A command this reader does not know may run its arguments (repeat, script, ssh ...): each later word that could
    start a command is judged as one. A script file (a path or a script name, not a shim) is NOT MODELLED: after the
    suffix check its arguments are its data."""
    word = plain(ctx.expand(toks[i]) or toks[i])  # $TR holding a script path: the script decides, as when written out
    if nested >= len(SUFFIX_CAP):
        return None, ALL  # a runner chain deeper than the runner levels (NOT MODELLED)
    r = suffix_check(args, ctx, depth, nested)
    if r:
        return r, None
    if ('/' in word or SCRIPT_EXT.search(word)) and not shim_prog(ctx, ctx.prog_path(toks[i])) and ctx.prog_path(toks[i]):
        return None, ALL
    return None, own


def git_sub(low_args):
    """Round 10 (d): git's subcommand after its global options (git(1)), or None (an option this reader does not know
    the value of, a config that may run something)."""
    k = 0
    while k < len(low_args):
        a = low_args[k]
        if a in ('-c', '-C', '--git-dir', '--work-tree', '--namespace'):
            k += 2
            continue
        if a.startswith('-'):
            if a.startswith(('--exec-path', '-c')) and a not in ('--exec-path',):
                return None
            k += 1
            continue
        return a
    return None


def git_safe(low_args):
    k, sub = 0, None
    while k < len(low_args):
        a = low_args[k]
        if a in ('-c', '-C', '--git-dir', '--work-tree', '--namespace'):
            if a == '-c' and k + 1 < len(low_args) and ('!' in low_args[k + 1] or 'alias' in low_args[k + 1]):
                return False
            k += 2
            continue
        if a.startswith('--exec-path') or a.startswith('-c') and len(a) > 2:
            return False
        if a.startswith('-'):
            k += 1
            continue
        sub = a
        break
    if sub not in GIT_SAFE:
        return False
    rest = low_args[k + 1:]
    if sub == 'clone' and any(a in ('-u', '--upload-pack', '--template') or a.startswith(('--upload-pack=', '--template='))
                              for a in rest):
        return False
    return not any(a.split('=', 1)[0] in GIT_UNSAFE_OPT - {'-u'} for a in rest)


def find_exec(args, ctx, depth):
    """find with -exec/-execdir/-ok: the command is judged; {} stands for the matches of START... -name PAT when the
    command hints at a shim, else it is an unknown part (see may_be_shim)."""
    starts = []
    for a in args:
        if a.startswith('-') or a in ('!', '(', ')'):
            break
        starts.append(a)
    pats = [args[k + 1] for k, a in enumerate(args[:-1]) if a in ('-name', '-iname')]
    for k2, a in enumerate(args):
        if a in ('-exec', '-execdir', '-ok', '-okdir'):
            sub = []
            for b in args[k2 + 1:]:
                if plain(b) in (';', '+', '\\;'):
                    break
                sub.append(b)
            if not sub:
                continue
            if ctx.hint and any('{}' in s_ for s_ in sub):
                matches = []
                if starts and pats and all(ctx.expand(x) is not None for x in starts + pats):
                    for s_ in starts:
                        for pt in pats:
                            sp = ctx.path(s_)
                            if sp is None:
                                matches = None
                                break
                            for lvl in ('', '*/'):
                                matches += ctx.glob(os.path.join(sp, lvl + plain(pt)))[:64]
                        if matches is None:
                            break
                if not matches or not (starts and pats) or len(matches) > 64:
                    r = judge_cmd(sub, (), ctx, depth)
                else:
                    r = None
                    for mt in matches:
                        r = r or judge_cmd([x.replace('{}', mt) for x in sub], (), ctx, depth)
            else:
                r = judge_cmd(sub, (), ctx, depth)
            if r:
                return r, None
    return None, ALL


def link_args(name, args):
    """(operands, flags, target dir, every option known). Per tool from the man pages; unknown tools (GNU) get a generic
    parse and are never proven."""
    spec = LINK_TOOLS.get(name)
    pos, flags, target_dir, known, k = [], set(), None, spec is not None, 0
    while k < len(args):
        a = args[k]
        if a == '--':
            pos += args[k + 1:]
            break
        if spec is None:
            if a in ('-t', '--target-directory') and k + 1 < len(args):
                target_dir = args[k + 1]
                k += 2
                continue
            if a.startswith('--target-directory='):
                target_dir = a.split('=', 1)[1]
            elif a in GENERIC_OPT_ARG:
                k += 1
            elif a.startswith('-') and a != '-':
                flags.update(a.lstrip('-')[:1])
            else:
                pos.append(a)
            k += 1
            continue
        if pos and spec[4]:  # getopt: an option after the first operand is an operand
            pos.append(a)
        elif a.startswith('--'):
            nm, eq, _ = a.partition('=')
            if nm in spec[3]:
                if not eq:
                    k += 1
            elif nm not in spec[2] or eq:
                known = False
            flags.add(nm)
        elif a.startswith('-') and a != '-':
            for j, c in enumerate(a[1:]):
                if c in spec[1]:
                    if j == len(a) - 2:
                        k += 1  # the value is the next word
                    break
                if c not in spec[0]:
                    known = False
                flags.add(c)
        else:
            pos.append(a)
        k += 1
    return pos, flags, target_dir, known


def link_copy(name, args, ctx, xargs=None, ins=()):
    pos, flags, target_dir, known = link_args(name, args)
    if name == 'ditto' and flags & {'c', 'x'}:
        return None, ALL  # an archive (NOT MODELLED, see the docstring)
    if name == 'install' and 'd' in flags:
        return None, ALL  # install -d makes folders
    if xargs == 'append' and target_dir is None:
        srcs, dest, dest_is_dir = pos, None, False  # xargs appends names: the destination is not known
    elif target_dir is not None:
        srcs, dest, dest_is_dir = pos, target_dir, True
    elif len(pos) == 1:
        srcs, dest, dest_is_dir = pos, '.', True
    elif len(pos) >= 2:
        srcs, dest = pos[:-1], pos[-1]
        d = plain(dest)
        dp0 = ctx.path(dest)
        dest_is_dir = d.endswith('/') or base(d) in ('.', '..') or (dp0 is not None and os.path.isdir(dp0))
    else:
        return None, (ALL if known else set())
    symbolic = name in ('ln', 'gln', 'zf_ln') and ('s' in flags or '--symbolic' in flags)
    dp = ctx.path(dest) if dest is not None else None
    made = symbolic and dp is None  # round 9 (d): a new link at a path not known; set after this command's words
    link_base = (dp if dest_is_dir else (os.path.dirname(dp) if dp else None)) if symbolic else None
    for s_ in srcs:
        if plain(s_) in STDIN_PATHS:
            if ins:
                s_ = ins[-1]
            elif ctx.hint:
                return 'link_copy', None
            else:
                continue
        if dest is None:
            new_name = None
        else:
            de = ctx.expand(dest)
            dl = base(plain(dest))
            static = dl if dl and not re.search(r'[$`*?\[\]{}~' + UNK + WHL + MKT + ']', dl) else None
            new_name = KEEP if dest_is_dir else (base(plain(de)) if de is not None else static)
        if renames(ctx, s_, new_name, link_base):
            return 'link_copy', None
        if not made and (re.search(r'[$`{}' + UNK + WHL + ']', ctx.partial(s_)) or ctx.near_made(s_, link_base)
                         or any(p is None or ctx.is_link(p) for p in ctx.sources(s_, link_base))):
            made = True  # round 9 (d): a link or a path not known (a variable, a substitution) copied, moved, linked
        if dp is not None and not dest_is_dir and any(p == dp for p in ctx.sources(s_, link_base) if p and ctx.shim(p)):
            return 'link_copy', None  # onto the shim's own path (fail-closed; ln and cp refuse it anyway)
        mk = (ctx.partial(s_), link_base, dp, dest_is_dir)
        if dp is not None and mk not in ctx.made_seen:
            ctx.made_seen.add(mk)
            folders = symbolic or name in ('ditto', 'rsync') or bool(flags & {'R', 'r', 'a'})
            for p in ctx.sources(s_, link_base):
                if p is not None and ctx.shim(p):
                    ctx.made_shims.add(os.path.join(dp, base(p)) if dest_is_dir else dp)
                elif folders and (p is None or ctx.holds_shims(p) or (symbolic and not os.path.isfile(p))):
                    # round 8 (d): every made link to a folder (or to a path that is not a file yet)
                    # a folder that reaches shims (round 5b): the new path, and the new path inside an existing
                    # folder, both read as the source (a folder made earlier in the command is not known here)
                    for new in (dp, os.path.join(dp, base(p) if p else '')):
                        ctx.note_made_dir(os.path.normpath(new), p)
    if made:
        ctx.link_made = True
    return None, (ALL if known else set())


# round 9 (d): links into folders without shims kept for ".." (two entries a link: the path, and the path inside an
# existing folder). 256 = 128 links (Viktor 70219 r8d-links-40-ok: 40 links into a project folder, then a file through
# ".."); past it every ".." is unknown (r8d-links-200-abs)
MADE_LINKS_CAP = 256
SIZE_RX = re.compile(r'^(\d+)([kKmMgGbw]?)$')
MULT = {'': 1, 'b': 512, 'k': 1024, 'm': 1 << 20, 'g': 1 << 30, 'w': 4}


def nbytes(v):
    m = SIZE_RX.match(v or '')
    return int(m.group(1)) * MULT[m.group(2).lower()] if m else None


def writers(name, args, outs, ins, ctx):
    srcs, skip, count = [], False, None
    for k2, a in enumerate(args):  # option arguments (head -n N, tail -c N, curl -H X) are not sources
        if skip:
            skip = False
        elif a in WRITER_OPT_ARG:
            skip = True
            if a in ('-c', '--bytes') and name in ('head', 'tail') and k2 + 1 < len(args):
                # A count only when it is a plain size. "tail -c +N" is a start offset (byte N to the end, a whole or
                # near-whole copy), not a count: no count, so the copy is judged in full (card 1de710fa, Viktor 69837:
                # "+1" read as 1 byte let "tail -c +1 /usr/bin/git > ./foo" through). nbytes() gives None for "+N".
                count = nbytes(args[k2 + 1])
        elif re.match(r'^-c\d', a) and name in ('head', 'tail'):
            count = nbytes(a[2:])
        elif not a.startswith('-'):
            srcs.append(a)
    if name == 'dd':
        # A "~" after "=" is expanded by bash and not by zsh (no MAGIC_EQUAL_SUBST): an unknown part (card fb884720).
        def opnd(a):
            v = a.split('=', 1)[1]
            return ctx.unknown_tilde() + v[1:] if v.startswith('~') else v
        srcs = [opnd(a) for a in args if a.startswith('if=')]
        outs = outs + [opnd(a) for a in args if a.startswith('of=') and a[3:] not in NOT_FILES]
        # The copied size is known ONLY for the exact shape "if= of= [bs=<decimal size>] count=<digits>" (status= aside,
        # each operand once): any other operand (ibs=, obs=, cbs=, skip=, seek=, conv=, iflag=, files=, a repeated one),
        # a hex or product size ("0x100000", "1x1m") or a count with a suffix gives no count, so the copy is judged in
        # full (round 5, card fb884720, Viktor 69882: "ibs=1m count=1" was read as 512 bytes).
        ops = {}
        exact = True
        for a in args:
            k3, eq, v = a.partition('=')
            if not eq or k3 not in ('if', 'of', 'bs', 'count', 'status') or k3 in ops:
                exact = False
            ops.setdefault(k3, v)
        bs = nbytes(ops['bs']) if 'bs' in ops else 512
        cnt = ops.get('count')
        count = bs * int(cnt) if exact and bs and cnt and cnt.isdigit() else None
    if name == 'curl':
        srcs = [a[7:] for a in args if a.lower().startswith('file://')]
        for k2, a in enumerate(args[:-1]):
            if a == '--output' or (a.startswith('-') and not a.startswith('--') and a.endswith('o')):
                outs = outs + [args[k2 + 1]]
        outs = outs + [a.split('=', 1)[1] for a in args if a.startswith('--output=')]
    if name == 'tee':
        outs = outs + srcs
        srcs = []
    srcs += ins
    for s_ in srcs:
        for o in outs:
            if count is not None:
                p = ctx.path(s_)
                try:
                    if p is not None and count < os.path.getsize(p):
                        continue  # a partial copy is not a runnable shim
                except (OSError, ValueError):
                    pass
            if renames(ctx, s_, base(plain(ctx.expand(o) or o))):
                return 'link_copy', None
            p = ctx.path(o)
            if p and ctx.shim(ctx.path(s_)):
                ctx.made_shims.add(p)
    return None, ALL


# ---------------------------------------------------------------------------------------------------------------
# code rules (python, node, perl, ruby, osascript, JXA): every trigger occurrence must lie in a proven span
# ---------------------------------------------------------------------------------------------------------------
LIT = r'[bBrRuUfF]{0,2}(["\'`])([^"\'`\n]{1,4096})\1'
STRX = r'[bBrRuUfF]{0,2}(["\'])((?:\\.|(?!\1)[^\\\n]){0,4096})\1'
KW = r'(?:\w+\s*=\s*)?'
def code_made_dirs(ctx, lits):
    """A link or copy call in code whose one literal is a folder that reaches shims (round 5b): the other literal is a
    made folder (either argument order: keyword arguments, os.symlink vs Path.symlink_to)."""
    # (round 9 set link_made here; round 10 sets it for every interpreter run in judge_simple, the class this call
    # list was a part of, so a link call in text that no interpreter runs, echo "python3 -c '..symlink..'", is data)
    if len(lits) < 2:
        return
    for x, other in ((lits[0], lits[1]), (lits[1], lits[0])):
        p = ctx.path(x)
        if p is not None and ctx.holds_shims(p):
            op = ctx.path(other)
            if op is not None:
                for new in (op, os.path.join(op, base(p))):
                    ctx.note_made_dir(os.path.normpath(new), p)


CODE_LINK = re.compile(r'(?:\b(?:symlink(?:Sync|_to)?|link(?:Sync)?|hardlink_to|copy(?:file|2|tree|FileSync|File|_file|'
                       r'_stream)?|cpSync|cp|ln_sf?|ln|install|copy_entry|move|rename|renameSync)\s*\(\s*'
                       # without a paren only perl's symlink/link and ruby's FileUtils (shell text in a string is not this)
                       r'|(?:\bFileUtils\.(?:ln_sf?|ln|cp|copy_file|copy_entry|install|mv)|(?<![\w.$-])(?:symlink|link))\s+)'
                       + KW + LIT)
SECOND = re.compile(r'\s*,\s*' + KW + LIT)
PATH_LINK = re.compile(r'Path\s*\(\s*' + LIT + r'\s*\)\s*\.\s*(?:symlink_to|hardlink_to)\s*\(\s*' + KW +
                       LIT.replace('\\1', '\\3'))
QUIT_RX = re.compile(r'(?is)tell\s+(?:application|app)\s+(?:id\s+)?["\'][^"\'\n]{1,200}["\']\s*'
                     r'(?:to\s+quit\b|\n\s*quit\s*\n\s*end\s+tell)')
RUNNING_RX = re.compile(r'(?i)(?:application|app)\s+(?:id\s+)?["\'][^"\'\n]{1,200}["\']\s+is\s+running')
CMD_NAME = re.compile(r'^(?:ln|gln|zf_ln|cp|gcp|ditto|rsync|install|ginstall|link|clonefile|mv|cat|tee|dd|curl|'
                      r'xcode-select|softwareupdate|open|launch' r'ctl|osascript|env|sudo|exec|nice|xargs|find|hash|'
                      r'(?:ba|z|da|k)?sh|python[\d.]*|node|perl[\d.]*|ruby)$')
# AppleScript / JXA / Cocoa constructs that start the installer app (sending it any event launches it)
INST_CODE = re.compile(r'(?i)(?:(?:tell|launch|run|activate|open|reopen)\s+(?:application|app)\s+(?:id\s+)?|application\s+id\s+|\bapp\s+(?:id\s+)?|Application\s*\(\s*|'
                       r'launchApplication\w*\s*[:(]?\s*@?|bundleIdentifier\s*[:=]\s*@?|'
                       r'WithBundleIdentifier\s*[:(]\s*@?)["\'](?:install command line developer tools|'
                       r'com\.apple\.dt\.commandlinetools)')
CODE_EXEC_TPL = r'(?:\b(?:%s)\.(?:exec\w*|spawn\w*|posix_spawn\w*)|(?<![\w.])(?:%s))\s*\(\s*(?:\w+\.P_\w+\s*,\s*)?' + LIT
CODE_EXEC = re.compile(CODE_EXEC_TPL % ('os|posix', 'posix_spawnp?'))


def code_exec_rx(text):
    """os.exec*/os.spawn* under an import alias too (import os as o; from os import execv [as x])."""
    mods = ['os', 'posix'] + re.findall(r'\bimport\s+(?:os|posix)\s+as\s+(\w+)', text)
    funcs = ['posix_spawnp?']
    for names in re.findall(r'\bfrom\s+(?:os|posix)\s+import\s+([\w\s,()]+)', text):
        for nm in re.split(r'[\s,()]+', names):
            if re.match(r'^(?:exec|spawn|posix_spawn)', nm):
                funcs.append(nm)
        funcs += re.findall(r'\b(?:exec|spawn|posix_spawn)\w*\s+as\s+(\w+)', names)
    if len(mods) == 2 and len(funcs) == 1:
        return CODE_EXEC
    return re.compile(CODE_EXEC_TPL % ('|'.join(map(re.escape, mods)), '|'.join(funcs)))
ARGV_FIRST = re.compile(r'\s*,\s*[\[(]?\s*' + LIT)
CODE_EXE = re.compile(r'\bexecutable\s*[=:]\s*' + LIT)
CODE_PERL = re.compile(r'\b(?:exec|system)\s*\{\s*' + LIT + r'\s*\}\s*(?:' + LIT.replace('\\1', '\\3') + r')?')
CODE_RUBY = re.compile(r'\b(?:exec|spawn|system|popen)\s*\(?\s*\[\s*\[?\s*' + LIT + r'\s*,\s*' +
                       LIT.replace('\\1', '\\3') + r'\s*\]')
CODE_NODE = re.compile(r'\b(?:spawn|spawnSync|execFile|execFileSync|fork)\s*\(\s*' + LIT)
NODE_ARGV0 = re.compile(r'\bargv0\s*:\s*' + LIT)
# a byte read (a text-mode Python open() of a Mach-O raises UnicodeDecodeError, so it copies nothing)
CODE_READ = re.compile(r'\b(?:open\s*\(\s*' + LIT + r'\s*,\s*(?:mode\s*=\s*)?["\']r?b|(?:readFileSync|readFile|binread|'
                       r'File\.read|IO\.binread|IO\.read|copyFileSync|createReadStream|File\.open)\s*\(\s*' +
                       LIT.replace('\\1', '\\3') + r'|Path\s*\(\s*' + LIT.replace('\\1', '\\5') +
                       r'\s*\)\s*\.\s*(?:read_bytes|open\s*\(\s*["\']rb))')
WRITE_ANY = re.compile(r'(?i)write|copy|pipe|stream|sendfile|dump|save|rename|link|\bmv\b|\bcp\b|chmod|>>|'
                       r'["\'][wax]b?\+?["\']|IO\.copy')
CODE_SHELL = re.compile(r'\b(?:system|popen|getoutput|getstatusoutput|check_output|check_call|call|run|Popen|exec|'
                        r'execSync|shell\s+script|spawnSync|spawn|doShellScript)\s*\(?\s*[bBrRfF]{0,2}(["\'`])'
                        r'((?:\\.|(?!\1)[^\\\n]){1,8192})\1')
BACKTICK = re.compile(r'`((?:\\.|[^`\\]){1,8192})`')
QX = re.compile(r'(?:\bqx|%x)\s*(?:\{([^{}]{0,8192})\}|\(([^()]{0,8192})\)|\[([^\[\]]{0,8192})\]|<([^<>]{0,8192})>|'
                r'([/|!#])((?:(?!\5).){0,8192})\5)', re.S)
TOOL_WORD = re.compile(r'(?i)xcode-select|softwareupdate')
JS_RX = re.compile(r'\b(?:const|let|var)\s+[\w{\[]|\bconsole\.\w+|\bprocess\.(?:argv|env|exit|stdout)|'
                   r'\brequire\s*\(\s*["\']node:')  # JavaScript (perl and ruby run a backtick, JavaScript does not)
TRIPLE = re.compile(r'("""|\'\'\')((?:.|\n){0,8192}?)\1')
SHELL_CALL_BEFORE = re.compile(r'\b(?:system|popen|getoutput|getstatusoutput|check_output|check_call|call|run|Popen|'
                               r'exec|execSync|spawnSync|spawn|doShellScript)\s*\(\s*[bBrRfF]{0,2}$')
SAFE_CALL = re.compile(r'(?:\b(?:print|puts|pp|say|len|stat|lstat|statSync|lstatSync|existsSync|exists|isfile|isdir|'
                       r'islink|is_file|is_dir|realpath|realpathSync|abspath|access|accessSync|getsize|getmtime|'
                       r'basename|dirname|which|sha256|md5|file_digest|warn|die|log|error|info|debug|exist\??|file\?|'
                       r'directory\?|executable\?|symlink\?|readable\?|size\?|zero\?|ftype|mtime)|console\.\w+)\s*'
                       r'\(?\s*' + STRX)
PATH_SAFE = re.compile(r'Path\s*\(\s*' + STRX + r'\s*\)\s*\.\s*(?:read_bytes|read_text|stat|lstat|exists|is_file|'
                       r'is_dir|is_symlink|resolve|name|stem|suffix|parent|owner)\b')
RE_PATTERN = re.compile(r'\bre\.(?:search|match|fullmatch|findall|finditer|sub|subn|split|compile)\s*\(\s*(?:pattern\s*=\s*)?'
                        + STRX)  # a Python regex pattern only matches text: data
REGEX_LIT = re.compile(r'(?<![\w$@%])(?:m|qr)\s*(?:\{[^{}\n]{0,1024}\}|/[^/\n]{0,1024}/|\([^()\n]{0,1024}\)|'
                       r'#[^#\n]{0,1024}#)|=~\s*/[^/\n]{0,1024}/')  # perl/ruby match patterns: data, never a sink
CODE_CHDIR = re.compile(r'\b(?:os\.chdir|process\.chdir|Dir\.chdir|chdir)\s*\(?\s*' + LIT)
STR_ANY = re.compile(r'"""(?:.|\n){0,8192}?"""|\'\'\'(?:.|\n){0,8192}?\'\'\'|"(?:\\.|[^"\\\n]){0,4096}"|'
                     r'\'(?:\\.|[^\'\\\n]){0,4096}\'|`(?:\\.|[^`\\]){0,8192}`')
ARG_GAP = re.compile(r'\s*,\s*\[?\s*$')
STR = re.compile(STRX)


def arg_lists(text):
    """Runs of string literals separated by commas (an optional '[' after the first): ("ln", "-s", a, b),
    system "ln", "-s", ..., execFileSync("ln", ["-s", ...]). Yields (values, start, end)."""
    run, start, end = [], None, None
    for m in STR.finditer(text):
        if run and ARG_GAP.match(text[end:m.start()]):
            run.append(m.group(2))
        else:
            if len(run) >= 2:
                yield run, start, end
            run, start = [m.group(2)], m.start()
        end = m.end()
    if len(run) >= 2:
        yield run, start, end


def code_judge(text, ctx, depth):
    """The rule refusing this code, or None. With os.chdir("/x") and the like the code is judged from every such
    folder too (fail-closed: the order of the calls is not followed)."""
    if depth > MAX_DEPTH:
        return None
    saved = ctx.cwd
    dirs = [saved]
    for m in CODE_CHDIR.finditer(text):
        p = ctx.path(m.group(2))
        if p and p not in dirs:
            dirs.append(p)
    try:
        for d in dirs[:8]:
            ctx.cwd = d
            r = _code_judge(text, ctx, depth)
            if r:
                return r
    finally:
        ctx.cwd = saved
    return None


# A sink: a call or a module that can run a program, link or copy a file, start an app, or build a call from a string
# (searched outside the string literals). A binary read (searched in the whole text). Code with neither can only
# compute and write text: a shim path or the installer name in it is data (Viktor 69744 (2), the proven position).
SINK_RX = re.compile(r'(?:\b|_)(?:system|exec(?:[vl]p?e?|Sync|File(?:Sync)?)?|spawn\w*|[pP]open\w*|fork|subprocess|getoutput|'
                     r'getstatusoutput|check_output|check_call|commands|symlink\w*|\w*link\w*|copy\w*|shutil|sendfile|'
                     r'splice|ctypes|cffi|objc|AppKit|Foundation|NSWorkspace|LSOpen\w*|webbrowser|pty|importlib|'
                     r'__(?:import|dict|builtins|getattribute|globals|subclasses|code|class)__|getattr|setattr|vars|'
                     r'globals|locals|methodcaller|attrgetter|eval|child_process|require|import\s*\(|vm|Worker|dlopen|'
                     r'binding|Open3|Process|Kernel|send|public_send|instance_eval|class_eval|FileUtils|Fiddle|'
                     r'syscall|qx|tell|application|activate|launch\w*|doShellScript|ObjC|shell\s+script|run\s+script|'
                     r'Application|ShellScript|NS[A-Z]\w*|load\s+script|do\s+script|use\s+framework|'  # round 12 (C)
                     r'open\s+location|pipe\w*|binmode|sysread|mmap|asyncio|multiprocessing|os\.(?:posix_)?spawn|'
                     # file primitives (independent probe, round 3): raw descriptors, handles, node fs
                     r'FileIO|(?:os|posix)\.(?:open|read|write|pread|pwrite|fdopen|dup2?|copy_file_range|sendfile)|'
                     r'File\.new|IO\.(?:new|sysopen|copy_stream|binread|read|write)|sysopen|syswrite|readline|'
                     r'fs|cpSync|cp|getBuiltinModule|openSync|writeSync|readSync|writeFile\w*|createWriteStream)\b'
                     r'|%x|\$\.[A-Za-z_]|`|<\$?[A-Za-z_]\w*>|\bopen\b[^;\n]*\||\b(?:cp|mv|move|ln|syscopy)\s*[(\s]'
                     r'|\bopen\s*\(?\s*(?:my\s+)?(?:\$\w+|[A-Z_][A-Z_0-9]*)\s*,'  # perl open(FH / $fh, ..): a handle
                     r'|\bopen\s*\([^()\n]*,\s*(?:mode\s*=\s*)?[A-Za-z_]\w*\s*[,)]'  # open(p, mode_var): mode unknown
                     r'|\bprint\s+\{?\$?[A-Z_]\w*\}?\s+(?![,;=)])')  # perl print FH ..: writes to a handle
READB_RX = re.compile(r'(?:,\s*(?:mode\s*=\s*)?|\bopen\s*\(\s*)["\'](?:[rwax]\+?b|b[rwax])\+?["\']\s*[,)]|read_bytes|readFileSync|readFile|createReadStream|binread|IO\.read|'
                      r'File\.read|latin|surrogateescape|iso-?8859|errors\s*=|\bcodecs\b|TextIOWrapper|\breconfigure\b')
QSTR = re.compile(r'"""(?:.|\n){0,65536}?"""|' + r"'''(?:.|\n){0,65536}?'''" + r'|"(?:\\.|[^"\\\n])*"|' +
                  r"'(?:\\.|[^'\\\n])*'")


def code_runs(text):
    """Can this code run, link, copy or open anything? Unclosed quotes: yes (fail-closed)."""
    outside = QSTR.sub(lambda m: ' ' * len(m.group(0)), text)
    if re.search('["\']', outside):
        return True
    return bool(SINK_RX.search(outside))


# a strict decode: UTF-8, or ASCII (every Xcode shim is a universal Mach-O, its first byte 0xca fails both)
R13_UTF8_LIT = re.compile(r'^\s*["\'](?i:utf-?8|utf_8|ascii|us-ascii)["\']\s*$')
R13_KW = re.compile(r'^\s*([A-Za-z_]\w*)\s*=(?!=)\s*(.*)$', re.S)
R13_LOCALE_NAME = r'(?:LC_[A-Z]+|LANG|LANGUAGE|PYTHONIOENCODING|PYTHONUTF8|PYTHONCOERCECLOCALE)'


def r13_seg_locale(seg):
    """A command segment that assigns a locale name (a prefix NAME=v, env NAME=v, export NAME=v): fail-closed."""
    return bool(re.search(r'(?:^|[\s;&|(])' + R13_LOCALE_NAME + r'\+?=', seg))


def r13_env_utf8(env):
    """The locale these variables give names UTF-8 (LC_ALL, then LC_CTYPE, then LANG). Unset or anything else: no."""
    for k in ('LC_ALL', 'LC_CTYPE', 'LANG'):
        v = (env or {}).get(k)
        if v:
            return bool(re.search(r'utf-?8', v, re.I))
    return False


def r13_locale_unsafe(ctx):
    """Round 13 (Viktor 70914 / 70915): a text open() with no encoding decodes by the locale; unsafe unless proven
    UTF-8: no locale name assigned in front of a command of this text (ctx.r13_locale, judge_simple), and the shell's
    variables (the hook's environment, plus what this text assigns or exports) naming UTF-8, no PYTHONIOENCODING and
    no PYTHONUTF8=0."""
    if getattr(ctx, 'r13_locale', False):
        return True
    env = getattr(ctx, 'vars', None) if ctx is not None else os.environ
    return not r13_env_utf8(env) or 'PYTHONIOENCODING' in env or env.get('PYTHONUTF8') == '0'


def r13_code_sets_locale(text):
    """The code itself changes the locale: setlocale / the locale module, or an LC_* / LANG write to its environment."""
    return 'locale' in text or bool(re.search(r'\b(?:environ|putenv)\b', text) and
                                    re.search(r'\b' + R13_LOCALE_NAME + r'\b', text))


def r13_text_read_keeps_bytes(text, ctx=None):
    """Round 13 (Viktor 70889, 70914, 70915): an open() / read_text() for reading that may give the file's bytes back
    whole. Its decode is proven strict only by a literal utf-8 / ascii encoding, or by none (and no newline=) under a
    locale proven UTF-8 that the code does not change."""
    spans = [(x.start(), x.end()) for x in STR_ANY.finditer(text)]
    loc = None
    for m in re.finditer(r'(?<![\w$])(open|read_text)\s*\(', text):
        if any(a < m.start() < b for a, b in spans):
            continue  # code held as text in a string literal (a patch script), not run here
        a = call_args(text, m.end())
        if a is None:
            return True
        pos, kw = [], {}
        for x in top_args(a):
            k = R13_KW.match(x)
            if k:
                kw[k.group(1)] = k.group(2).strip()
            elif x.strip():
                pos.append(x.strip())
        if m.group(1) == 'open':
            mode = pos[1] if len(pos) > 1 else kw.get('mode', "'r'")
            if not R12_LIT.match(mode):
                return True
            mode = mode.strip()[1:-1]
            if mode[:1] in ('w', 'a', 'x') and '+' not in mode:
                continue
            enc = pos[3] if len(pos) > 3 else kw.get('encoding')
            if len(pos) > 4:
                return True
        else:
            enc = pos[0] if pos else kw.get('encoding')
            if len(pos) > 1:
                return True
        # strict UTF-8 / ASCII fails on a Mach-O whatever the line ends; newline= matters with any other decode
        if enc is not None:
            if not R13_UTF8_LIT.match(enc):
                return True
            continue
        if 'newline' in kw:
            return True
        if loc is None:
            loc = r13_locale_unsafe(ctx) or r13_code_sets_locale(text)
        if loc:
            return True
    return False


def r14_applescript(ctx):
    """Is the code being judged AppleScript (osascript, every reader of it)?"""
    lang = getattr(ctx, 'r12_lang', None) if ctx is not None else None
    langs = {lang} if lang else (getattr(ctx, 'r12_langs', frozenset()) if ctx is not None else frozenset())
    return bool(langs) and all(x == 'osascript' for x in langs)


def r14_as_readonly(text):
    """Round 14 (2): is this AppleScript proven to only read System Events process / window names or show a
    notification? Outside its "..." strings only letters, digits, blanks, braces, commas and parentheses, every word in R14_AS_WORDS, and
    every "application" names a literal in R14_AS_APPS; a quit-only tell, an "is running" test and a
    do shell script of one literal (round 12 (C) judges its shell text) are blanked first. Curly quotes, chevrons and the continuation sign change how
    AppleScript reads its strings, so they are refused anywhere in the text."""
    if re.search('[\u201c\u201d\u00ab\u00bb\u00ac]', text):
        return False
    for rx in (QUIT_RX, RUNNING_RX, R14_AS_DOSHELL):  # proven forms; a do shell script literal is shell (C) judges
        text = rx.sub(lambda m: ' ' * len(m.group(0)), text)
    outside = R14_AS_STR.sub(lambda m: ' ' * len(m.group(0)), text)  # the same length: positions line up
    if re.search(r'[^A-Za-z0-9 \t\n{},()]', outside):  # ( ) only group: every word is a read-only one
        return False
    if any(w.lower() not in R14_AS_WORDS for w in re.findall(r'[A-Za-z]\w*', outside)):  # 1st, x1: words
        return False
    for m in re.finditer(r'(?i)\bapplication\b', outside):
        rest = text[m.end():]
        lit = R14_AS_STR.match(text, m.end() + len(rest) - len(rest.lstrip(' \t')))
        if not lit or lit.group(0)[1:-1] not in R14_AS_APPS:
            return False
    return True


def code_has_sink(text, ctx=None):
    """code_runs, or a read of a file as bytes (a copy needs one), or a text read that may keep them (round 13), or
    AppleScript outside the read-only grammar (round 14)."""
    return bool(READB_RX.search(text)) or code_runs(text) or r13_text_read_keeps_bytes(text, ctx) or \
        (r14_applescript(ctx) and not r14_as_readonly(text))


def _code_judge(text, ctx, depth):
    strs = [(m.start(), m.end()) for m in STR_ANY.finditer(text)]
    starts = [a for a, _ in strs]

    def in_str(p):
        k = bisect.bisect_right(starts, p) - 1
        return k >= 0 and strs[k][0] < p < strs[k][1]

    proven = []
    blank = text
    for rx in (QUIT_RX, RUNNING_RX):
        for m in rx.finditer(text):
            proven.append((m.start(), m.end()))
            blank = blank[:m.start()] + ' ' * (m.end() - m.start()) + blank[m.end():]
    if INST_CODE.search(blank):
        return 'installer'
    if not code_has_sink(text, ctx):
        return None  # nothing in this code can run, link, copy, open anything or read bytes: its strings are data
    if CLOSED_GRAMMAR and (ctx.hint or ctx.switch):
        r = code_args_check(text, in_str) or code_r12_check(text, in_str, ctx)
        if r:
            return r
    for lits, a, b in arg_lists(text):  # ["cmd", "arg", ...] / system "cmd", "arg": a command line
        if CMD_NAME.match(base(lits[0]).lower()) or any(lit_shim(ctx, x) or INST_WORD.search(x) for x in lits):
            r = judge(' '.join(shlex.quote(x) for x in lits), ctx, depth + 1)
            if r:
                return r
            if re.match(r'^[\w./+-]+$', lits[0]):
                proven.append((a, b))  # not open(F, "<", path): a list led by a mode is no command line
    pl_spans = []
    for m in PATH_LINK.finditer(text):
        pl_spans.append((m.start(), m.end()))
        dst, src = m.group(2), m.group(4)
        code_made_dirs(ctx, [src, dst])
        if lit_shim(ctx, src) or lit_shim(ctx, dst):
            sp, dp = ctx.path(src), ctx.path(dst)
            if sp is None or dp is None:
                return 'link_copy'
            if lit_shim(ctx, src) and base(dst) != real_base(sp):
                return 'link_copy'
        proven.append((m.start(), m.end()))
    for m in CODE_LINK.finditer(text):
        if in_str(m.start()) or any(a <= m.start() < b for a, b in pl_spans):
            continue
        m2 = SECOND.match(text, m.end())
        lits = [m.group(2)] + ([m2.group(2)] if m2 else [])
        code_made_dirs(ctx, lits)
        shims = [x for x in lits if lit_shim(ctx, x)]
        if not shims:
            continue
        if len(lits) < 2:
            return 'link_copy'
        for x in shims:  # either argument order (keyword arguments): the other one is the new name
            other = lits[1] if x is lits[0] else lits[0]
            p, op = ctx.path(x), ctx.path(other)
            if p is None:
                return 'link_copy'
            new = base(x) if other.endswith('/') or (op is not None and os.path.isdir(op)) else base(other)
            if new != real_base(p):
                return 'link_copy'
        proven.append((m.start(), (m2.end() if m2 else m.end())))
    for m in code_exec_rx(text).finditer(text):
        if in_str(m.start()):
            continue
        prog = ctx.prog_path(m.group(2))
        if shim_prog(ctx, prog):
            a0 = ARGV_FIRST.match(text, m.end())
            if prog == '?' or not a0 or base(a0.group(2)) != real_base(prog):
                return 'rename'
            proven.append((m.start(), a0.end()))
    for m in CODE_EXE.finditer(text):
        if in_str(m.start()):
            continue
        prog = ctx.prog_path(m.group(2))
        if shim_prog(ctx, prog):
            op = text.rfind('(', 0, m.start())
            first = STR.search(text, op + 1, m.start()) if op >= 0 else None
            if prog == '?' or not first or base(first.group(2)) != real_base(prog):
                return 'rename'
            proven.append((m.start(), m.end()))
    for m in CODE_PERL.finditer(text):
        if in_str(m.start()):
            continue
        prog = ctx.prog_path(m.group(2))
        if shim_prog(ctx, prog):
            if prog == '?' or not m.group(4) or base(m.group(4)) != real_base(prog):
                return 'rename'
            proven.append((m.start(), m.end()))
    for m in CODE_RUBY.finditer(text):
        if in_str(m.start()):
            continue
        prog = ctx.prog_path(m.group(2))
        if shim_prog(ctx, prog):
            if prog == '?' or base(m.group(4)) != real_base(prog):
                return 'rename'
            proven.append((m.start(), m.end()))
    for m in CODE_NODE.finditer(text):
        if in_str(m.start()):
            continue
        prog = ctx.prog_path(m.group(2))
        if shim_prog(ctx, prog) and 'argv0' in text:
            line_end = text.find('\n', m.end())
            seg = text[m.end():len(text) if line_end < 0 else line_end]
            a0 = NODE_ARGV0.search(seg)
            if prog == '?' or not a0 or base(a0.group(2)) != real_base(prog):
                return 'rename'
        if shim_prog(ctx, prog):
            proven.append((m.start(), m.end()))
    write = WRITE_ANY.search(text)
    for m in CODE_READ.finditer(text):
        lit = m.group(2) or m.group(4) or m.group(6)
        if lit_shim(ctx, lit):
            if write:
                return 'link_copy'
            proven.append((m.start(), m.end()))
    shells = []
    for m in CODE_SHELL.finditer(text):
        if in_str(m.start()):
            continue
        shells.append((m.start(2), m.end(2), m.group(2)))
    js = bool(JS_RX.search(text))
    for m in BACKTICK.finditer(text):
        if js and not SHELL_CALL_BEFORE.search(text[max(0, m.start() - 40):m.start()]):
            continue  # a JavaScript template literal is a string; only a shell call's argument is a command line
        shells.append((m.start(1), m.end(1), m.group(1)))
    for m in QX.finditer(text):
        g = next((x for x in (m.group(1), m.group(2), m.group(3), m.group(4), m.group(6)) if x is not None), '')
        shells.append((m.start(), m.end(), g))
    for m in TRIPLE.finditer(text):
        if SHELL_CALL_BEFORE.search(text[max(0, m.start() - 40):m.start()]):
            shells.append((m.start(2), m.end(2), m.group(2)))
    for a, b, body in shells:
        body = body.replace('\\"', '"').replace("\\'", "'").replace('\\`', '`').replace('\\\\', '\\')
        r = judge(body, ctx, depth + 1)
        if r:
            return r
        proven.append((a - 1, b + 1))  # with its quotes: a string occurrence below spans them
    for rx in (SAFE_CALL, PATH_SAFE, RE_PATTERN):
        for m in rx.finditer(text):
            if not in_str(m.start()):
                proven.append((m.start(2) - 1, m.end(2) + 1))
    proven += [(m.start(), m.end()) for m in REGEX_LIT.finditer(text) if not in_str(m.start())]
    # every trigger occurrence must lie in a proven span
    occ = [(m.start(), m.end()) for m in INST_WORD.finditer(text)]
    occ += [(m.start(), m.end()) for m in TOOL_WORD.finditer(text)]  # a command line held in a string (Viktor 69744 (2))
    occ += [(m.start(), m.end()) for m in SHIM_ABS.finditer(text) if ctx.shim(os.path.normpath(m.group(0)))]
    for m in STR_ANY.finditer(text):
        v = m.group(0).strip('"\'`')
        if v and len(v) <= 1024 and '\n' not in v and lit_shim(ctx, v):
            occ.append((m.start(), m.end()))
    if occ:
        proven.sort()
        for a, b in occ:
            if not any(pa <= a and b <= pb for pa, pb in proven):
                return 'unproven'
    return None


KEY_RX = re.compile(r'(?i)xcode-select[^\n]{0,64}?-{1,2}install|installondemand|install command line developer tools'
                    r'|\bargv0\s*=|\bexec\s+-\w*[al]\b|\bhash\s+-p\b|softwareupdate[^\n]{0,64}?-\w*i')
KEY_LINK = re.compile(r'(?i)(?:^|[\s;&|(`"\'])(?:ln|gln|cp|gcp|ditto|rsync|install|cat|dd|mv|tee)\s')


def keyword_check(text):
    """Fail-closed look at text the scan could not close: the danger words, per line."""
    for line in text.split('\n'):
        if KEY_RX.search(line):
            return 'unclosed'
        if re.search(r'usr/+(?:bin|libexec)/', line) and KEY_LINK.search(line):
            return 'unclosed'
    return None


DECODER_RX = re.compile(r'(?:^|\s)(?:(?:g?base64|b64decode|openssl\s+(?:base64|enc))\s(?:[^|]*\s)?(?:-[a-zA-Z]*[dD]|--decode)'
                        r'\b|xxd\s(?:[^|]*\s)?-[a-z]*r|uudecode|(?:g|z)?unzip|gunzip|zcat|gzip\s+-[a-z]*d|bunzip2|xz\s+-d|'
                        r'unxz|rev(?:\s|$)|tr\s)')


def pipe_into_shell(s, neutral):
    """Lines whose pipeline ends in a shell or interpreter reading stdin: what the earlier stages print is code."""
    out = []
    for no, line in enumerate(neutral.split('\n')):
        stages = re.split(r'(?<![|>])\|(?!\|)', line)
        if len(stages) < 2:
            continue
        readers = [stdin_reader(st) for st in stages[1:]]
        reader = next((x for x in ('zshell', 'shell', 'code') if x in readers), None)
        if not reader:
            continue
        if any(DECODER_RX.search(plain(st)) for st in stages[:-1]):
            out.append(('decoded', ''))  # base64 -d | sh: the code is not in the command's text
        for st in stages[:-1]:
            toks = words(st)
            if toks and base(toks[0]).lower() in ('echo', 'printf', 'print', 'cat'):
                out.append((reader, ' '.join(t for t in toks[1:] if not QRX.search(t) and UNK not in t)))
        out += [(reader, raw) for ln_no, raw in s.quoted if ln_no == no]
    # printf / echo -e / print turn \n and \t into real line breaks and tabs: the reader judges that text too
    # (round 6, Viktor 69978: printf 'ub\ncp git x\n' | zsh -J)
    out += [(r, t.replace('\\n', '\n').replace('\\t', '\t')) for r, t in list(out)
            if r != 'decoded' and ('\\n' in t or '\\t' in t)]
    return out


# ---------------------------------------------------------------------------------------------------------------
# round 11 (card 3634b8e6, Kernel 70610, Viktor 70615): the closed grammar
# ---------------------------------------------------------------------------------------------------------------
# Ten rounds closed fail-open forms one by one, and each round left new ones. From round 11 a text with the switch on
# may use only a closed, simple grammar; any other form is refused ('unproven') before the reader looks at it. The
# switch (Ctx.set_hint) is a signal: a hint of a shim folder or a PATH lookup, the installer words, or a ".." with a
# copying or linking word. A command of the class that can copy a file from a source the text need not name (find
# -exec, xargs, a shell's -c, an interpreter, osascript, dd, tee, install, cat / printf / echo into a file) turns the
# hint on: an unknown part may then be a shim (find -exec cp {} x), and an interpreter's copy, link, rename or run
# call must have literal arguments only (shutil.copy("/u" + "sr/bin/git", x)). The class does not turn the grammar on
# by itself: measured on 14 days of the fleet's commands it refused 31679 of 155618 calls (main: 140), the signal-only
# switch 4750 before the two closed allowances below (a standalone assignment, env -i), 2999 with them.
CLOSED_GRAMMAR = True  # always on in use; the tests turn it off to show the reader beneath still refuses a form
DOTDOT_RX = re.compile(r'(?<![\w.])\.\.(?![\w.])')
COPY_WORD_RX = re.compile(r'(?<![\w.-])(?:' + '|'.join(sorted(LINKERS)) + r')(?![\w.-])')
CLASS_RX = re.compile(
    r'(?<![\w.-])(?:xargs|osascript|dd|tee|g?install|python[\d.]*|pypy[\d.]*|perl[\d.]*|ruby|node|nodejs|deno|bun|'
    r'php|lua|tclsh|wish|expect|swift)(?![\w.-])'
    r'|(?<![\w.-])find(?![\w.-])[^\n;&|]*?\s-(?:exec|execdir|ok|okdir)(?![\w-])'
    r'|(?<![\w.-])(?:ba|z|da|k|c|tc|fi|mk|r)?sh(?![\w.-])[^\n;&|]*?\s-[a-zA-Z]*c(?![\w-])'
    r'|(?<![\w.-])(?:cat|printf|echo|print)(?![\w.-])[^\n;&|]*?(?<![\d&>])>{1,2}\|?(?!&)(?!\s*/dev/null(?![\w/.-]))')
# words that change how later words are found or run, define code, or are a compound form: never in the grammar
PLAIN_BAD = {'hash', 'unhash', 'rehash', 'alias', 'unalias', 'trap', 'eval', 'source', '.', 'coproc', 'let', 'read',
             'unset', 'typeset', 'declare', 'local', 'export', 'readonly', 'integer', 'float', 'getopts', 'mapfile',
             'readarray', 'vared', 'zparseopts', 'zformat', 'zregexparse', 'getln', 'select', 'function', 'exec',
             'builtin', 'command', 'nohup', 'if', 'then', 'elif', 'else', 'fi', 'while', 'until', 'for', 'foreach',
             'do', 'done', 'case', 'esac', 'repeat', 'in', '{', '}', '[[', ']]', '[', ']', '!', '-', 'setopt',
             'unsetopt', 'emulate', 'enable', 'disable', 'autoload', 'zmodload', 'sched', 'fc', 'r', 'functions',
             'sudo', 'doas', 'arch', 'script', 'unbuffer', 'chronic', 'always'}
# words that run the next word: that word is checked as a command word too
PLAIN_PRE = {'time': set(), 'nice': {'-n'}, 'caffeinate': {'-t', '-w'}, 'noglob': set(), 'nocorrect': set(),
             'timeout': {'-s', '-k', '--signal', '--kill-after'}, 'gtimeout': {'-s', '-k', '--signal', '--kill-after'},
             'stdbuf': set(), 'xargs': PREFIX_OPTS['xargs'], 'env': set(),
             'sandbox-exec': PREFIX_OPTS['sandbox-exec']}
# words refused with a signal only (they open an app, a window, or run a command elsewhere or later); osascript
# is not here: its text is code the reader proves (the installer's quit form must stay open), with the hint on
PLAIN_SIGNAL_BAD = {'launchctl', 'tmux', 'screen', 'at', 'batch', 'crontab', 'ssh'}
# the names zsh and bash read or set themselves (round 11): man zshparam (PARAMETERS SET BY THE SHELL, PARAMETERS
# USED BY THE SHELL), man bash (Shell Variables), man zshmodules (THE ZSH/PARAMETER MODULE: commands, functions,
# aliases ... change the lookup), read on the mini 2026-12-19 (work/clt-gate-1218/r11/special_names.py); a
# standalone assignment of one of them, or of a name the environment holds, is never in the grammar
SHELL_PARAMS = frozenset({
    'ARGC', 'ARGV0', 'BASH', 'BASH_ARGC', 'BASH_ARGV', 'BASH_COMMAND', 'BASH_ENV', 'BASH_EXECUTION_STRING',
    'BASH_LINENO', 'BASH_REMATCH', 'BASH_SOURCE', 'BASH_SUBSHELL', 'BASH_VERSINFO', 'BASH_VERSION', 'BAUD',
    'CDPATH', 'COLUMNS', 'COMPREPLY', 'COMP_CWORD', 'COMP_LINE', 'COMP_POINT', 'COMP_WORDBREAKS', 'COMP_WORDS',
    'CORRECT_IGNORE', 'CORRECT_IGNORE_FILE', 'CPUTYPE', 'DIRSTACK', 'DIRSTACKSIZE', 'EGID', 'EMACS', 'ENV', 'ERRNO',
    'EUID', 'FIGNORE', 'FPATH', 'FUNCNAME', 'FUNCNEST', 'GID', 'GLOBIGNORE', 'HISTCHARS', 'HISTCMD', 'HISTCONTROL',
    'HISTFILE', 'HISTFILESIZE', 'HISTIGNORE', 'HISTORY_IGNORE', 'HISTSIZE', 'HISTTIMEFORMAT', 'HOME', 'HOST',
    'HOSTFILE', 'HOSTNAME', 'HOSTTYPE', 'IFS', 'IGNOREEOF', 'INPUTRC', 'KEYBOARD_HACK', 'KEYTIMEOUT', 'LANG',
    'LC_ALL', 'LC_COLLATE', 'LC_CTYPE', 'LC_MESSAGES', 'LC_NUMERIC', 'LC_TIME', 'LINENO', 'LINES', 'LISTMAX',
    'LOGCHECK', 'LOGNAME', 'MACHTYPE', 'MAIL', 'MAILCHECK', 'MAILPATH', 'MANPATH', 'MATCH', 'MBEGIN', 'MEND',
    'MODULE_PATH', 'NULLCMD', 'OPTARG', 'OPTIND', 'PATH', 'PIPESTATUS', 'POSIXLY_CORRECT', 'POSTEDIT', 'PPID',
    'PROMPT', 'PROMPT2', 'PROMPT3', 'PROMPT4', 'PROMPT_COMMAND', 'PROMPT_EOL_MARK', 'PS1', 'PS2', 'PS3', 'PS4',
    'PSVAR', 'PWD', 'RANDOM', 'READNULLCMD', 'REPLY', 'REPORTMEMORY', 'REPORTTIME', 'RPROMPT', 'RPROMPT2', 'RPS1',
    'RPS2', 'SAVEHIST', 'SECONDS', 'SHELL', 'SHELLOPTS', 'SHLVL', 'SPROMPT', 'STTY', 'TERM', 'TERMINFO',
    'TERMINFO_DIRS', 'TIMEFMT', 'TIMEFORMAT', 'TMOUT', 'TMPPREFIX', 'TMPSUFFIX', 'TRY_BLOCK_ERROR',
    'TRY_BLOCK_INTERRUPT', 'TTY', 'TTYIDLE', 'UID', 'USERNAME', 'WATCH', 'WATCHFMT', 'WORDCHARS', 'ZBEEP',
    'ZDOTDIR', 'ZFTP_ACCOUNT', 'ZFTP_CODE', 'ZFTP_HOST', 'ZFTP_IP', 'ZFTP_PORT', 'ZFTP_PREFS', 'ZFTP_PWD',
    'ZFTP_REPLY', 'ZFTP_SESSION', 'ZFTP_SYSTEM', 'ZFTP_TMOUT', 'ZFTP_TYPE', 'ZFTP_USER', 'ZFTP_VERBOSE',
    'ZLE_LINE_ABORTED', 'ZLE_REMOVE_SUFFIX_CHARS', 'ZLE_RPROMPT_INDENT', 'ZLE_SPACE_SUFFIX_CHARS', 'ZSH_ARGZERO',
    'ZSH_EVAL_CONTEXT', 'ZSH_EXECUTION_STRING', 'ZSH_NAME', 'ZSH_PATCHLEVEL', 'ZSH_SCRIPT', 'ZSH_SUBSHELL',
    'ZSH_VERSION', '_', 'aliases', 'argv', 'ascii', 'auto_resume', 'builtins', 'cdpath', 'cdup', 'close',
    'commands', 'dir', 'dirstack', 'dis_aliases', 'dis_builtins', 'dis_functions', 'dis_functions_source',
    'dis_galiases', 'dis_patchars', 'dis_reswords', 'dis_saliases', 'fd', 'fignore', 'fork', 'fpath',
    'funcfiletrace', 'funcsourcetrace', 'funcstack', 'functions', 'functions_source', 'functrace', 'galiases',
    'histchars', 'history', 'historywords', 'jobdirs', 'jobstates', 'jobtexts', 'keymaps', 'local', 'log', 'login',
    'ls', 'mailpath', 'manpath', 'match', 'mbegin', 'mend', 'mode', 'module_path', 'modules', 'nameddirs', 'o',
    'options', 'parameters', 'params', 'patchars', 'path', 'pcre_compile', 'pcre_match', 'pcre_study', 'pipestatus',
    'private', 'prompt', 'psvar', 'quit', 'reply', 'reswords', 'rmsession', 'saliases', 'sched', 'session',
    'signals', 'status', 'syserror', 'sysopen', 'sysparams', 'sysread', 'sysseek', 'systell', 'syswrite', 'termcap',
    'terminfo', 'test', 'type', 'user', 'userdirs', 'usergroups', 'watch', 'widgets', 'zftp_chpwd', 'zftp_progress',
    'zle_bracketed_paste', 'zle_highlight', 'zparseopts', 'zprof', 'zpty', 'zregexparse', 'zselect',
    'zsh_eval_context', 'zsh_scheduled_events', 'zshzle', 'zsocket', 'zstat', 'zstyle', 'ztcp'
})
ENV_I_NAMES = {'PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'USER', 'TERM'}
PLAIN_WORD = re.compile(r'^(?:/[\w.+@%:,/-]*|[\w.+@%:,-]+)$')   # absolute, or a name without "/"
ASSIGN_RX = re.compile(r'^[A-Za-z_][\w]*(?:\[[^\]]*\])?\+?=')
SET_OK = re.compile(r'^(?:[-+][euxv]*o?|pipefail|errexit|nounset|xtrace|verbose)$')
PARAM_SET_RX = re.compile(r'\$\{[^}]*?(?::{0,2}=|:-)')    # ${v:=w} ${v=w} ${v::=w} (assign), ${v:-w}
LONE_AMP_RX = re.compile(r'(?<![&<>])&(?![&>])')


def plain_check(s, neutral, ctx):
    """'unproven' if the text leaves the closed grammar (see above), else None. Only with ctx.switch on."""
    if s.procsubst or s.arith or '|&' in neutral or '(' in neutral or ')' in neutral:
        return 'unproven'  # <( ) >( ) =( ), $(( )), (( )), a subshell, a function, a glob qualifier, |&
    if LONE_AMP_RX.search(neutral) or PARAM_SET_RX.search(neutral):
        return 'unproven'  # a background "&"; ${v:=w} and the like
    for line in neutral.split('\n'):
        for part in re.split(r'&&|\|\||[;|]', line):
            r = plain_cmd([plain(t) for t in tokens(part)], ctx)
            if r:
                return r
    return None


def plain_cmd(toks, ctx):
    """One simple command of the grammar: a literal command word (absolute, or a name without "/"), no assignment
    before it, no word of PLAIN_BAD; a runner word's command word checked the same way."""
    i = 0
    while i < len(toks):
        w = toks[i]
        rd = REDIR_RX.match(w)
        if rd:  # a redirection before the command word (2>&1 cmd, >f cmd): not a command word
            i += 1 if rd.group(3) else 2
            continue
        if ASSIGN_RX.match(w) and all(ASSIGN_RX.match(t) for t in toks[i:]):
            return plain_assign(toks[i:], ctx)  # NAME=v alone (no command word after it): the shell's own variable
        if ASSIGN_RX.match(w) or not PLAIN_WORD.match(w):
            return 'unproven'  # VAR=x, a $ / glob / ~ / quoted-empty / substituted / relative-path command word
        nm = base(w).lower()
        if '/' not in w and nm in PLAIN_BAD:
            return 'unproven'
        args = toks[i + 1:]
        if nm in ('printf', 'print') and any(re.match(r'^-[A-Za-z]*v', a) for a in args):
            return 'unproven'  # printf -v / print -v: assigns a variable
        if nm == 'set' and not all(SET_OK.match(a) for a in args):
            return 'unproven'
        if nm == 'git':
            k = 0
            while k < len(args):
                a = args[k]
                if a == '-c' or a.startswith(('--config-env', '--exec-path')):
                    return 'unproven'  # git -c core.hooksPath=. / core.sshCommand / filter.x.clean
                if a in ('-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix'):
                    k += 2
                elif a.startswith('-'):
                    k += 1
                else:
                    break
        if nm == 'find':
            for k, a in enumerate(args):
                if a in ('-exec', '-execdir', '-ok', '-okdir'):
                    r = plain_cmd(args[k + 1:k + 2], ctx)
                    if r:
                        return r
        if ctx.signal and (nm in PLAIN_SIGNAL_BAD or (nm == 'open' and any(
                a.startswith(('-a', '-b')) or '.app' in a.lower() or UNK in a or '$' in a for a in args))):
            return 'unproven'
        if nm not in PLAIN_PRE:
            return None
        if nm == 'env' and args and (args[0].startswith('-') or ASSIGN_RX.match(args[0])):
            return plain_env_i(args, ctx)  # env -P DIR / env VAR=x: the lookup or the environment changes
        j = i + 1
        while j < len(toks) and toks[j].startswith('-') and toks[j] != '-':
            j += 2 if toks[j] in PLAIN_PRE[nm] else 1
        if nm in ('timeout', 'gtimeout'):
            j += 1  # the duration
        i = j
    return None


def plain_assign(toks, ctx):
    """NAME=value words with no command word after them: in the grammar if each NAME has no subscript, is not one the
    shell reads or sets (SHELL_PARAMS: PATH, path, CDPATH, IFS, commands[..] ...) and is not in the environment
    (exported: a child would see the new value). The value's own substitutions are read by the reader."""
    for t in toks:
        m = re.match(r'^([A-Za-z_]\w*)(\+?=)', t)
        if not m or m.group(1) in SHELL_PARAMS or m.group(1) in ctx.env_names:
            return 'unproven'
    return None


def plain_env_i(args, ctx):
    """env -i NAME=v ... /abs/command: in the grammar if the only option is -i, each NAME is one of ENV_I_NAMES, PATH
    is a list of literal absolute folders, and the command word is absolute (no lookup). Any other env form: no."""
    if not args or args[0] != '-i':
        return 'unproven'
    k = 1
    while k < len(args) and ASSIGN_RX.match(args[k]):
        name, _, val = args[k].partition('=')
        if name not in ENV_I_NAMES:
            return 'unproven'
        if name == 'PATH' and not all(re.match(r'^/[\w./+-]*$', d) for d in val.split(':')):
            return 'unproven'
        k += 1
    if k >= len(args) or not args[k].startswith('/') or not PLAIN_WORD.match(args[k]):
        return 'unproven'
    return plain_cmd(args[k:], ctx)


R12_NAMES = (r'symlink(?:Sync|_to)?|hardlink_to|link(?:Sync)?|copy(?:2|file|tree|'
             r'fileobj|File|FileSync|_file|_entry|_stream)?|cpSync|cp|ln(?:_sf?|_s)?|install|move|rename(?:Sync)?|replace|'
             r'system|popen[23]?e?|Popen|run|call|check_call|check_output|getoutput|getstatusoutput|exec[lv]?p?e?|execSync|'
             r'execFile|execFileSync|spawn[lv]?p?e?|spawnSync|posix_spawnp?|fork|syscall|sysopen|doShellScript|readpipe|'
             r'capture[23]e?|pipeline(?:_rw?|_w|_start)?|eval|instance_eval|class_eval|module_eval|Function')
CODE_CALL_RX = re.compile(r'(?<![\w$])((?:[A-Za-z_$][\w$]*\s*\.\s*)*)(' + R12_NAMES + r')\s*\(')
CODE_ARG_OK = re.compile(r'(?:\b[A-Za-z_]\w*\s*[=:](?!=)|\bTrue\b|\bFalse\b|\bNone\b|\btrue\b|\bfalse\b|\bnull\b|'
                         r'-?\b\d+\b|[\s,\[\]{}])')


def call_args(text, k):
    """The text between the "(" at k - 1 and its closing ")", string literals kept; None if it does not close."""
    depth, j, n = 1, k, len(text)
    while j < n:
        m = STR_ANY.match(text, j)
        if m:
            j = m.end()
            continue
        c = text[j]
        if c in '([{':
            depth += 1
        elif c in ')]}':
            depth -= 1
            if depth == 0:
                return text[k:j]
        j += 1
    return None


def code_args_check(text, in_str):
    """With the hint on: every copy / link / rename / run call in the code has only literal arguments (strings,
    numbers, True / False / None, keyword names, list brackets); a name or an expression may hold a shim's path."""
    for m in CODE_CALL_RX.finditer(text):
        if in_str(m.start()):
            continue
        if m.group(2) == 'replace' and not re.search(r'\bos\s*\.\s*$', m.group(1)):
            continue  # str.replace(a, b) is text; os.replace(a, b) renames
        args = call_args(text, m.end())
        if args is None or CODE_ARG_OK.sub('', STR_ANY.sub('', args)).strip():
            return 'unproven'
    return None


# Round 12 (card d9e5f31f, Viktor 70648 / 70690): interpreter code, by class, with the hint on.
# (B) the read side: any call with an argument that is not a literal (a name, an expression) is a possible read of a
# shim, except a write-only call; with a write in the code or the interpreter's stdout
# going into a file or a pipe it is unproven (the bytes may land in a file). A shim named in a string of such code is
# unproven too (B2, r12_lit_shim_out), except a metadata call's literal and a literal copy / link (their own rules).
# (A) the run side without parentheses: the CODE_CALL_RX names (R12_NAMES), CORE:: / Kernel. prefixes, in any
# language that calls without "(" (not python3 / node): only literals may follow; a perl pipe open, qx / %x /
# backtick with interpolation, and the eval family running a literal that holds a sink are unproven.
# (C) AppleScript do script / do shell script / run script / load script / ASObjC, and JXA (doShellScript only as a
# direct call, bridge calls and computed members with literals only), under osascript.
STR1 = r'(?:"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\')'
R12_LIT = re.compile(r'^\s*' + STR1 + r'\s*$')
R12_PERL_OPEN = re.compile(r'(?<![\w.$])open\s*\(?\s*(?:(?:my|our|local)\s+\$\w+|\$\w+|\*?[A-Z][A-Z0-9_]*)\s*,\s*')
R12_NOPAREN = re.compile(r'(?<![\w$@%.>:-])((?:&?CORE::(?:GLOBAL::)?|(?:[A-Z]\w*\s*(?:\.|::)\s*)+)?)(' + R12_NAMES +
                         r')[ \t]+(?=[^\s(=,;:)\]}.\[+*/%<>!&|^~?#-])'
                         r'(?!(?:in|of|is|and|or|not|if|else|for|as|unless|while|until|then|do|from|import)\b)')
R12_EVAL = re.compile(r'(?<![\w$])(?:exec|eval|instance_eval|class_eval|module_eval|Function)\b\s*\(?')
R12_NOPAREN_FREE = re.compile(r'^(?:python3[\d.]*|node|nodejs|bun|deno)$')  # no call without "(" in these languages
R12_DOSHELL = re.compile(r'(?i)\b(do\s+shell\s+script|do\s+script|run\s+script|load\s+script)\b')
R12_ASOBJC = re.compile(r"(?i)\buse\s+framework\b|current\s+application's\s+\|?NS")
R12_JXA = re.compile(r'\bApplication\s*\(|\bcurrentApplication\b|\bObjC\b|\$\.[A-Za-z_]|\bLibrary\s*\(|'
                     r'\bNS[A-Z]\w*')
R12_ANY_CALL = re.compile(r'(?<![\w$.])((?:[A-Za-z_$][\w$]*\s*\.\s*)*)([A-Za-z_$][\w$]*)\s*\(')
R12_MEMBER = re.compile(r'[\w$)\]]\s*\[')
R12_NUM_OR_LIT = re.compile(r'^\s*(?:' + STR1 + r'|-?\d+)\s*$')
# a write the WRITE_ANY words miss: perl / ruby print to a handle, an open for writing with a ">" mode
R12_WRITE = re.compile(r'\b(?:print|printf|say|syswrite)\s*\(?\s*\{?\s*[$*]?\w+\}?\s+(?![,;=)])|'
                       r'\bopen\s*\(?[^;\n]*,\s*["\']\s*\+?[>|]|\b(?:puts|write|print)\b\s*\(?\s*\$?[A-Za-z_]\w*\s*,')


def top_args(args):
    """Split a call's argument text at its top-level commas (string literals and brackets kept whole)."""
    out, depth, j, start, n = [], 0, 0, 0, len(args)
    while j < n:
        m = STR_ANY.match(args, j)
        if m:
            j = m.end()
            continue
        c = args[j]
        if c in '([{':
            depth += 1
        elif c in ')]}':
            depth -= 1
        elif c == ',' and depth == 0:
            out.append(args[start:j])
            start = j + 1
        j += 1
    out.append(args[start:])
    return [a.strip() for a in out]


# round 13: a name after a "." is a call too (a member of a call's result: __import__('io').open(p, 'rb'),
# require('fs').readFileSync(p)), and so is a "(" right after ")" or "]" (a call of a call's result or an
# item: getattr(io, 'open')(p, 'rb'), [open][0](p, 'rb')); round 12 met neither (faf86476: rc 0 end to end)
R12V_CALL = re.compile(r'(?<![\w$])((?:[A-Za-z_$][\w$]*\s*\.\s*)*)([A-Za-z_$][\w$]*)\s*\(|[)\]]\s*\(')
R12V_KEYWORDS = {'if', 'elif', 'while', 'for', 'foreach', 'switch', 'catch', 'return', 'function', 'def', 'class',
                 'print', 'and', 'or', 'not', 'in', 'is', 'lambda', 'with', 'assert', 'del', 'yield', 'await', 'new',
                 'typeof', 'unless', 'until', 'my', 'our', 'local', 'sub', 'do', 'else', 'try', 'except', 'raise'}
R12V_WRITE_ONLY = {'write_text', 'write_bytes', 'writeFileSync', 'appendFileSync', 'mkdir', 'makedirs', 'write'}


# round 14 (card 55a4090f, axis 1): a call is found by its "(", not by the shape in front of it. Round 13's
# R12V_CALL knew "name(", "a.b(", ")(" and "](" and missed "?.(", a comment before the "(", a coderef "&{..}(" /
# "$f->(", "sub {..}->(", a lambda ".(" and a keyword name as a member ("->new("). Now every "(" outside a string is a
# call unless what stands before it (whitespace skipped, and in a second reading comments skipped too: a "(" is a
# call if either reading says so) is an operator, the text's start, a string's end, or a keyword that is not a member.
R14_KEYWORDS = R12V_KEYWORDS | {'async', 'not', 'q', 'qq', 'qw', 'qr', 'm', 's', 'tr', 'y', 'elsif', 'when', 'case',
                                'then', 'or', 'xor', 'eq', 'ne', 'lt', 'gt', 'le', 'ge', 'cmp', 'x', 'of', 'instanceof',
                                'void', 'delete', 'from', 'import', 'export', 'const', 'let', 'var', 'is'}
R14_COMMENT = re.compile(r'/\*.*?\*/|(?://|#)[^\n]*', re.S)


# Round 14, the receiver (axis 1): a method's receiver is an argument too (self), so "p.read_bytes()",
# "(Path(a) / b).read_bytes()", "Path(a).joinpath(b).read_bytes()" and ruby "(Pathname.new(a) + b).binread" read a
# value built at run time (live fail-opens, measured on 6e2c1268: rc 0). A member call reads unless its receiver is a
# literal (a string, a number) or its name is in R14_NONREAD: names that never read a file's bytes, whatever they are
# given (an allowlist: an unknown name reads). Python / ruby / C adjacent literals ("/u" "sr/bin/git") are one value
# built from parts: not a literal (r14_nonlit).
R14_NONREAD = frozenset((
    'upper lower strip lstrip rstrip split rsplit splitlines join replace startswith endswith format format_map encode '
    'decode find rfind index rindex count isdigit isalpha isalnum isspace isupper islower zfill ljust rjust center '
    'partition rpartition title capitalize casefold expandtabs removeprefix removesuffix append extend insert pop remove '
    'sort sorted reverse keys values items get setdefault update add discard clear dumps loads dump search match '
    'fullmatch findall finditer sub subn compile group groups groupdict span start end exists isfile isdir islink '
    'basename dirname abspath normpath expanduser splitext getsize getmtime relpath listdir getcwd getenv getpid stat '
    'lstat time sleep strftime strptime now today isoformat timestamp fromtimestamp utcnow flush exit log error warn '
    'info debug stringify parse toString toFixed toISOString map filter forEach reduce slice substring substr includes '
    'indexOf lastIndexOf push shift unshift concat trim trimStart trimEnd padStart padEnd entries assign isArray then '
    'catch finally each each_with_index select reject to_s to_i to_f to_a to_h to_sym inspect chomp chop downcase upcase '
    'gsub size length empty include key fetch first last min max sum round floor ceil abs hex sprintf printf print '
    'puts say write writelines write_text write_bytes writeFileSync appendFileSync writeFile appendFile binwrite '
    'syswrite mkdir makedirs mkdir_p mkdirSync chmod is_file is_dir is_symlink with_suffix with_name '
    'as_posix wait communicate kill terminate close fileno isatty'
).split())


def r14_nonlit(args):
    """A call's argument text holds a value that is not a literal (round 12's test, plus adjacent literals)."""
    marked = STR_ANY.sub('\x07', args)
    if re.search('\x07\\s*\x07', marked):
        return True  # "/u" "sr/bin/git": one string from parts
    return bool(CODE_ARG_OK.sub('', marked.replace('\x07', '')).strip())


# A receiver counts as a literal only when this proves it (else it is a value built at run time, like a name argument):
# (a) a namespace: an imported module or a class constant whose name the code never binds again (every use is a member
#     access, the rest are import / require lines; and no globals() / setattr / sys.modules style rebinding at all);
# (b) a chain of calls and members with literal arguments only, no operator, whose literals spell no part of a shim
#     path (no "usr", "libexec", "bin/", glob character, "..", "~" or backslash escape): "open('notes.txt').read()".
R14_REBIND_ANY = re.compile(r'\b(?:globals|locals|vars|setattr|delattr|__import__|importlib|instance_variable_set|'
                            r'const_set|define_method|defineProperty|globalThis|__dict__|__builtins__|builtins|modules)\b|'
                            r'(?<![\w$@%])\*[A-Za-z_]\w*\s*=')
R14_CHAIN_HINT = re.compile(r'(?i)usr|libexec|bin/|[*?\[\]~\\]|\.\.')


@functools.lru_cache(maxsize=4096)
def r14_bound(name, text):
    """Does the code bind this name (so it is not the keyword or the method a list names)? An assignment (=, +=, :=, an
    attribute: X.name = ..), a def / function / sub / class / alias, an import or "as", a loop or lambda variable, a
    parameter, a destructuring, a perl typeglob; and any setattr / globals() style rebinding at all (R14_REBIND_ANY).
    Round 14: "my = open; my(p)", "print = open", "P.upper = P.read_bytes" (live fail-opens on 6e2c1268)."""
    if R14_REBIND_ANY.search(text) or re.search(r'\bprototype\b|\balias(?:_method)?\b|\bundef\b', text):
        return True
    n = re.escape(name)
    return bool(re.search(
        r'(?<![\w$@%])' + n + r'\s*(?:[-+*/%&|^@]|//|\*\*|<<|>>|:|\|\||&&|\?\?)?=(?![=~>])'
        r'|\b(?:def|function|sub|class|module|as|import|let|const|var|my|our|local|for|foreach|lambda|global|nonlocal)'
        r'\b[^\n;:=]*?(?<![\w$@%.])' + n + r'(?![\w$])'
        r'|(?<![\w$@%.])' + n + r'\s*(?:,[^\n=;]*)?\)\s*(?:=>|\{)'
        r'|(?:\(|,)\s*\*{0,2}' + n + r'\s*(?:[,)=:]|$)'
        r'|(?<![\w$@%.])' + n + r'\s*,[^\n;=]*=(?!=)|,\s*' + n + r'\s*[\])]?\s*=(?!=)'
        r'|\b' + n + r'\s*:(?!:)\s*(?:function\b|\(|[A-Za-z_$][\w$.]*\s*[,}])'
        r'|[.:]\s*' + n + r'\s*(?:[-+*/%&|^]|//|\*\*)?=(?![=~>])'
        r'|\*' + n + r'\s*=', text))


def r14_ns_ok(name, text, in_str):
    """(a): name is a namespace the code never binds again."""
    if not re.match(r'^[A-Za-z_]\w*$', name) or R14_REBIND_ANY.search(text):
        return False
    for m in re.finditer(r'(?<![\w$@%&.])' + name + r'(?![\w$])', text):
        k = m.start()
        if in_str(k):
            continue
        if text[max(0, k - 2):k] in ('->', '::') or text[max(0, k - 1):k] == '.':
            continue  # someone else's member of that name
        line_start = text.rfind('\n', 0, k) + 1
        if re.match(r'^\s*(?:import|from)\s[^=()]*$', text[line_start:k].split(';')[-1]):
            continue  # in a python import statement (the statement holding this use, not the line's first)
        if re.match(r'\s*=\s*require\s*\(\s*' + STR1 + r'\s*\)', text[m.end():]) and \
                re.search(r'(?:const|let|var)\s+$', text[max(0, k - 8):k]):
            continue  # const fs = require("fs")
        if re.search(r'\bimport\s+(?:\*\s+as\s+)?$', text[max(0, k - 16):k]) and \
                re.match(r'\s+from\s+' + STR1, text[m.end():]):
            continue  # import fs from "fs"
        after = re.match(r'\s*(?:\.|->|::)\s*\w+((?:\s*(?:\.|->|::)\s*\w+|\s*\[[^\]\n]*\])*)\s*(.?)(.?)', text[m.end():])
        if not after:
            return False
        if after.group(2) == '=' and after.group(3) not in ('=', '~', '>'):
            return False  # os.environ = ..., os.x = ...
        if after.group(2) in '+-*/%&|^' and after.group(2) and after.group(3) == '=':
            return False  # os.x += ...
    return True


def r14_recv_literal(text, q, in_str):
    """Is the receiver ending at q (the last character before ".", "->" or "::") a literal (see above)?"""
    if q < 0:
        return False
    if in_str(q) or text[q].isdigit():
        return True
    j = q
    while j >= 0:
        c = text[j]
        if in_str(j):
            j -= 1
            continue
        if c in ')]':
            depth, j = 1, j - 1
            while j >= 0 and depth:
                if not in_str(j):
                    if text[j] in ')]':
                        depth += 1
                    elif text[j] in '([':
                        depth -= 1
                j -= 1
            if depth:
                return False
            continue
        if c == '_' or c.isalnum():
            j -= 1
            continue
        if c in '$@%&':
            j -= 1
            break  # a sigil starts the receiver ($h, &$f): "a&b" is an operator, its receiver is "&b"
        if c == '.':
            j -= 1
            continue
        if c in ' \t':  # a space only around a member operator ("a . b", "x\n  .y"): else the receiver ends here
            jj = j
            while jj >= 0 and text[jj] in ' \t':
                jj -= 1
            if (jj >= 0 and text[jj] in '.>:') or text[j + 1:j + 2] in ('.', '-', ':'):
                j = jj
                continue
            break
        if c in '>:' and j > 0 and text[j - 1] in '-:':
            j -= 2
            continue
        break
    recv = text[j + 1:q + 1].strip()
    if not recv:
        return False
    lits = [m.group(0)[1:-1] for m in STR_ANY.finditer(recv)]
    if any(R14_CHAIN_HINT.search(x) for x in lits + [''.join(lits), '/'.join(lits)]):
        return False
    bare = STR_ANY.sub('\x07', recv)
    if re.search('\x07\\s*\x07', bare):
        return False
    for m in re.finditer(r'[(\[]', bare):
        args = call_args(bare, m.start() + 1)
        if args is None or CODE_ARG_OK.sub('', args.replace('\x07', '')).strip():
            return False  # a call, a group or an index in the chain with a value that is not a literal
    head = re.match(r'\s*([$@%&]?)([A-Za-z_]\w*)\s*(\(?)', bare)
    if not head:
        return False  # the walk above stops at any operator; a group's, a call's or an index's text is checked above
    if head.group(1):
        return False  # a perl / php variable ($h->getline)
    if head.group(3):
        return True  # starts with a call of literals: Path("/tmp/a"), open('notes.txt'), require('fs')
    return r14_ns_ok(head.group(2), text, in_str)


def r14_call_paren(text, k, masked, in_str):
    """Is the "(" at k a call? Returns (call, name, receiver): receiver is True for a member call on a receiver that is
    not a literal (a name, a call's result, a group, an item)."""
    for t in (text, masked):
        j = k - 1
        while j >= 0 and t[j] in ' \t\r\n':
            j -= 1
        if j < 0:
            continue
        c = t[j]
        if c in ')]}':
            return True, '', False
        if c == '.' or (c == '>' and j > 0 and t[j - 1] == '-'):
            return True, '', False  # "?.(", ruby ".(", perl / php "->(": a call of the value before it
        if c in '?!' and j > 0 and (t[j - 1] == '_' or t[j - 1].isalnum()):
            j -= 1  # ruby "exist?(", "sub!(": the name ends in ? or !
            c = t[j]
        if c == '_' or c == '$' or c.isalnum():
            e = j + 1
            while j >= 0 and (t[j] == '_' or t[j] == '$' or t[j].isalnum()):
                j -= 1
            name = t[j + 1:e].lstrip('$')
            p = j
            while p >= 0 and t[p] in ' \t':
                p -= 1
            dot = p >= 0 and (t[p] == '.' or t[max(0, p - 1):p + 1] in ('->', '::'))
            member = dot or (p >= 0 and t[p] in '$&')
            if not member and (not name or name[0].isdigit() or
                               (name in R14_KEYWORDS and not r14_bound(name, text))):
                continue
            if t[j + 1] == '$' and re.search(r'\b(?:my|our|local|state|for|foreach)\s*$', t[max(0, j - 12):j + 1]):
                continue  # perl "foreach my $x (LIST)": the loop's list
            if not member and re.search(r'\b(?:def|function|sub|class)\s+$', t[max(0, j - 12):j + 1]):
                return False, '', False  # a definition's parameter list
            recv = member and not dot  # "$f(", "&$f(": a call through a variable
            if dot:
                q = p - (1 if t[p] == '.' else 2)
                while q >= 0 and t[q] in ' \t\r\n':
                    q -= 1
                recv = not r14_recv_literal(text, q, in_str)
            return True, name, recv
    return False, '', False


def r14_calls(text, in_str):
    """(name, args or None, receiver) for every "(" in the code that may be a call (round 14)."""
    masked = R14_COMMENT.sub(lambda m: ' ' * len(m.group(0)), text)
    k = text.find('(')
    while k >= 0:
        if not in_str(k):
            call, name, recv = r14_call_paren(text, k, masked, in_str)
            if call:
                yield name, call_args(text, k + 1), recv
        k = text.find('(', k + 1)


def r12_byte_read_unknown(text, in_str):
    """(B), Viktor 70690: a read is any call with a non-literal argument (or one that does not close), except a
    write-only call (R12V_WRITE_ONLY, open in a w / a / x mode). Keywords and definitions are not calls; a call is
    any "(" that does not group (r14_calls, round 14)."""
    for name, args, recv in r14_calls(text, in_str):
        if args is None:
            return True
        if name in R12V_WRITE_ONLY and not r14_bound(name, text):
            continue
        if name == 'open':
            parts = top_args(args)
            mode = ''.join(x for x in parts[0 if recv else 1:][:1] if R12_LIT.match(x)).strip('\'" ')
            if mode and re.match(r'^[wax]', mode) or mode.startswith(('>', '+>')):
                continue
        if r14_nonlit(args) or (recv and (name not in R14_NONREAD or r14_bound(name, text))):
            return True
    return False


# round 14 (axis 1, the languages that call without "("): perl / ruby (and code whose language is not known) read
# with "open my $h, '<', EXPR", "File.binread EXPR", "IO.read EXPR": a name followed by a space and an argument. Any
# such name (a member too: File.binread, IO::File->new) whose arguments up to the statement's end hold a value that is
# not a literal is a read, like a "(" call (r12_byte_read_unknown); keywords and print-like words are not.
# perl -e 'alarm N; exec @ARGV' CMD (also setpgrp(0,0), $SIG{..} = "DEFAULT") is a timeout prefix: skip_prefix
# (PERL_EXEC_ARGV) judges CMD as a command
# (2) AppleScript can reach a file or run one through any app's verbs (Finder / System Events / TextEdit open, launch,
# login items, Finder duplicate, read POSIX file) and through raw codes («class psxf», «event ...») that no word list
# sees: a word list is a call list (round 14 found five of these open on main 6e2c1268 and on the round-14 head).
# So with the hint on AppleScript is proven only in a closed read-only grammar (r14_as_readonly): the fleet's own
# use in 14 days was System Events process / window names and a notification.
R14_AS_WORDS = frozenset(('tell', 'application', 'process', 'processes', 'to', 'get', 'name', 'names', 'of', 'every',
                          'whose', 'is', 'visible', 'frontmost', 'or', 'and', 'not', 'true', 'false', 'window',
                          'windows', 'position', 'size', 'display', 'notification', 'with', 'title', 'subtitle',
                          'count', 'return', 'end', 'id', 'the', 'contains', 'unix', 'background', 'only', 'bundle',
                          'identifier', 'if', 'then', 'else', 'exists', 'as', 'text', 'string', 'list', 'integer',
                          'number'))
R14_AS_APPS = frozenset(('System Events',))
R14_AS_STR = re.compile(r'"(?:\\.|[^"\\\n])*"')
R14_AS_DOSHELL = re.compile(r'(?i)\bdo\s+shell\s+script\s+"(?:\\.|[^"\\\n])*"')


R14_NOPAREN = re.compile(r'(?<![\w$@%&])((?:[A-Za-z_]\w*\s*(?:\.|::|->)\s*)*)([A-Za-z_]\w*)[ \t]+'
                         r'(?=[\w$@%"\'\\\[&:*<])')
R14_NOPAREN_SKIP = R14_KEYWORDS | {'print', 'printf', 'say', 'puts', 'p', 'pp', 'die', 'warn', 'exit', 'next', 'last',
                                   'redo', 'defined', 'undef', 'use', 'no', 'require', 'require_relative', 'package',
                                   'module', 'begin', 'end', 'rescue', 'ensure', 'yield', 'proc', 'then', 'BEGIN', 'END',
                                   'local', 'scalar', 'ref', 'wantarray', 'binmode', 'close', 'chomp', 'chop', 'lc', 'uc',
                                   'length', 'exists', 'keys', 'values', 'each', 'sort', 'reverse', 'join', 'split',
                                   'map', 'grep', 'push', 'pop', 'shift', 'unshift', 'int', 'abs', 'sprintf', 'attr_reader',
                                   'attr_accessor', 'include', 'extend', 'raise', 'loop', 'alias', 'super'}


R14_MEMBER_NOPAREN = re.compile(r'(?:\.|->)\s*([A-Za-z_]\w*[?!]?)(?!\s*\()(?!\s*=[^=~>])')


def r14_noparen_read(text, in_str):
    """A paren-free call with a non-literal argument (round 14, axis 1): see R14_NOPAREN. And a member called without
    "(" (ruby "p.binread", perl "$h->getline") on a receiver that is not a literal, unless its name is in R14_NONREAD."""
    for m in R14_MEMBER_NOPAREN.finditer(text):
        nm = m.group(1).rstrip('?!')
        if in_str(m.start()) or (nm in R14_NONREAD and not r14_bound(nm, text)):
            continue
        q = m.start() - 1
        while q >= 0 and text[q] in ' \t\r\n':
            q -= 1
        if r14_recv_literal(text, q, in_str):
            continue  # "abc".size, File.basename, a literal chain
        return True
    for m in R14_NOPAREN.finditer(text):
        if in_str(m.start(2)):
            continue
        if not m.group(1) and m.group(2) in R14_NOPAREN_SKIP and not r14_bound(m.group(2), text):
            continue
        if not m.group(1) and re.fullmatch(R12_NAMES, m.group(2)):
            continue  # a run / link name: the round-12 rule (R12_NOPAREN) judges it, "exec @ARGV" prefix included
        if re.search(r'\b(?:def|sub|function|class|module)\s+$', text[max(0, m.start() - 10):m.start()]):
            continue
        rest = text[m.end():m.end() + 8192]
        end = re.search(r'[;\n{}]|\s(?:or|and|if|unless|while|until|do)\b|\|\||&&', rest)
        stmt = rest[:end.start() if end else len(rest)]
        parts = top_args(stmt)
        if m.group(2) == 'open' and len(parts) > 1 and R12_LIT.match(parts[1]) and \
                parts[1].strip('\'" ').startswith(('>', '+>')):
            continue  # perl open for writing (">", ">>", "+>" truncates): reads no file
        if r12_interp(stmt) or r14_nonlit(stmt.replace('=>', ',')):
            return True
    return False


def r12_interp(a):
    """A perl / ruby double-quoted literal that interpolates a variable or an expression."""
    return any(m.group(0).startswith('"') and re.search(r'[$@](?:\w|\{)|#\{', m.group(0))
               for m in STR_ANY.finditer(a))


def r12_applescript(text, in_str):
    """(C) AppleScript and JXA: a shell or a script run from a text built at run time."""
    if R12_ASOBJC.search(text):
        return 'unproven'
    for m in R12_DOSHELL.finditer(text):
        if in_str(m.start()):
            continue
        word = re.sub(r'\s+', ' ', m.group(1).lower())
        if word == 'load script':
            return 'unproven'
        rest = text[m.end():]
        sm = re.match(r'\s*(' + STR1 + r')\s*', rest)
        if not sm:
            return 'unproven'
        if word == 'run script' and re.search(r'(?i)script|objc|application|shell|\btell\b', sm.group(1)):
            return 'unproven'
        tail = rest[sm.end():]
        if tail and not re.match(r'(?i)(?:$|\n|(?:with|without|as|user\s+name|password|altering|in)\b)', tail):
            return 'unproven'
    direct = sum(1 for m in re.finditer(r'\.\s*doShellScript\s*\(', text) if not in_str(m.start()))
    if len(re.findall(r'doShellScript', text)) > direct:
        return 'unproven'  # a reference (a variable, a computed member, a string) runs it out of sight
    if not R12_JXA.search(QSTR.sub(' ', text)):
        return None
    for m in R12_ANY_CALL.finditer(text):
        if in_str(m.start()):
            continue
        args = call_args(text, m.end())
        if args is None or CODE_ARG_OK.sub('', STR_ANY.sub('', args)).strip():
            return 'unproven'  # an ObjC bridge call (NSTask, $.system, ..) with a value built at run time
    for m in R12_MEMBER.finditer(text):
        if in_str(m.start()):
            continue
        inner = call_args(text, m.end())
        if inner is None or not R12_NUM_OR_LIT.match(inner):
            return 'unproven'
    return None


def r12_lit_shim_out(text, in_str, ctx):
    """(B2) a shim named in a string of code that writes or whose stdout leaves the terminal."""
    if not (getattr(ctx, 'r12_stdout', True) or WRITE_ANY.search(QSTR.sub(' ', text)) or R12_WRITE.search(text)):
        return False
    safe = []
    for rx in (SAFE_CALL, PATH_SAFE, RE_PATTERN):
        for m in rx.finditer(text):
            if in_str(m.start()) or (rx is PATH_SAFE and re.search(r'read_(?:bytes|text)', m.group(0))):
                continue
            safe.append((m.start(2) - 1, m.end(2) + 1))
    for m in CODE_CALL_RX.finditer(text):
        # a copy / link / move with literal arguments is judged by the literal rules (PATH_LINK, CODE_LINK: the
        # same name kept is allowed); a run (system, check_output, ..) is not: its output may be written
        if not in_str(m.start()) and re.match(r'(?:symlink|hardlink|link|copy|cp|ln|install|move|rename|replace)',
                                              m.group(2)):
            args = call_args(text, m.end())
            if args is not None:
                safe.append((m.end(), m.end() + len(args)))
    for m in STR_ANY.finditer(text):
        if any(a <= m.start() and m.end() <= b for a, b in safe):
            continue
        v = m.group(0).strip('"\'`')
        if v and len(v) <= 1024 and '\n' not in v and lit_shim(ctx, v):
            return True
        for m2 in SHIM_ABS.finditer(m.group(0)):
            if ctx.shim(os.path.normpath(m2.group(0))):
                return True
    return False


def code_r12_check(text, in_str, ctx):
    """Round 12: (B) a read of an unknown path, (A) a run / link name without "(", (C) AppleScript / JXA (see above).
    (B) needs somewhere to put the bytes: a write in the code (WRITE_ANY outside the strings), or the interpreter's
    stdout going into a file or a pipe (ctx.r12_stdout, set by judge_simple; True wherever this reader does not know
    it, e.g. code in a heredoc: fail-closed). A read printed to the terminal is allowed on purpose."""
    if r12_byte_read_unknown(text, in_str) and (getattr(ctx, 'r12_stdout', True) or
                                                WRITE_ANY.search(QSTR.sub(' ', text)) or R12_WRITE.search(text)):
        ctx.r12_read_hit = True  # main() tells the way around (Klodel 70799)
        return 'unproven'
    lang = getattr(ctx, 'r12_lang', None)
    langs = {lang} if lang else getattr(ctx, 'r12_langs', frozenset())
    paren_free = not langs or not all(R12_NOPAREN_FREE.match(x) for x in langs)  # False: python3 / node code only
    if paren_free and r14_applescript(ctx) and not re.match(r'(?is)\s*(?:ObjC|//|var|const|let|function|\(|Application)', text) \
            and not r14_as_readonly(text):
        return 'unproven'  # (2) AppleScript outside the read-only grammar (r14_as_readonly)
    if paren_free and not r14_applescript(ctx) and r14_noparen_read(text, in_str) and (getattr(ctx, 'r12_stdout', True) or
                                                          WRITE_ANY.search(QSTR.sub(' ', text)) or
                                                          R12_WRITE.search(text)):
        ctx.r12_read_hit = True
        return 'unproven'
    if paren_free:
        for m in R12_NOPAREN.finditer(text):
            if in_str(m.start(2)):
                continue
            rest = text[m.end():]
            end = re.search(r'[;\n}]', rest)
            stmt = rest[:end.start() if end else len(rest)]
            stmt = re.sub(r'\s+(?:or|and|\|\||&&)\s+die\b.*$', '', stmt)
            if m.group(2) == 'exec' and not m.group(1) and stmt.strip() == '@ARGV':
                continue  # perl -e '..; exec @ARGV' ARGS: a prefix word, its ARGS are judged as the command
            if r12_interp(stmt) or STR_ANY.sub('', stmt).replace('=>', '').replace(',', '').strip():
                return 'unproven'
    js = bool(JS_RX.search(text))
    for m in list(QX.finditer(text)) + ([] if js else list(BACKTICK.finditer(text))):
        if not in_str(m.start()) and re.search(r'[$@](?:\w|\{)|#\{', m.group(0)):
            return 'unproven'  # perl / ruby qx, %x, backtick: a command line built at run time
    for m in R12_PERL_OPEN.finditer(text):
        if in_str(m.start()):
            continue
        rest = text[m.end():]
        end = re.search(r'[;\n]', rest)
        parts = top_args(rest[:end.start() if end else len(rest)].rstrip().rstrip(')'))
        if any(R12_LIT.match(a) and '|' in a for a in parts):
            if any(not R12_LIT.match(a) or r12_interp(a) for a in parts):
                return 'unproven'  # a pipe open runs its command: no name, no interpolation in it
    for m in R12_EVAL.finditer(text):
        if in_str(m.start()):
            continue
        rest = text[m.end():m.end() + 8192]
        for lm in STR_ANY.finditer(rest[:(re.search(r'[;\n]', rest) or re.search(r'$', rest)).start()]):
            body = lm.group(0)[1:-1].replace('\\"', '"').replace("\\'", "'").replace('\\n', '\n')
            if code_has_sink(body, ctx):
                return 'unproven'  # a text run as code, with a sink in it
    r = r12_applescript(text, in_str) if paren_free else None  # AppleScript / JXA run only under osascript
    if r:
        return r
    if r12_lit_shim_out(text, in_str, ctx):
        return 'unproven'
    return None


def judge(cmd, ctx=None, depth=0, force_heredoc=None, shell=None):
    """The first rule that refuses the command, or None. Past the time budget: 'budget' (fail-closed)."""
    if depth == 0 and len(cmd) > MAX_CMD_CHARS:
        return 'budget'  # round 7: a text this long is refused before any costly reading (fail-closed)
    if ctx is None:
        ctx = Ctx(os.getcwd(), os.environ)
    if ctx.hint is None:
        ctx.set_hint(cmd)
    saved = ctx.shell
    if shell:
        ctx.shell = 'zsh' if shell == 'zsh' else 'sh'
    try:
        if depth:
            return _judge(cmd, ctx, depth, force_heredoc)
        try:
            r = _judge(cmd, ctx, depth, force_heredoc)
            if r is None and ctx.dotdot_unknown() and not ctx.dotdot_preset and ORDER_FORM_RX.search(cmd):
                # round 10 (d), card 0bf2f251: a ".." the first reading took as known may come BEFORE the link move
                # in the text but run after it ("for ..; do cp l/../x y; mv us l; done", a function called later, a
                # pipeline or "&" running side by side): the whole text again, every ".." unknown from the start,
                # within the same time budget. Plain "a; b" and "a && b" run in the order of the text.
                again = Ctx(*ctx.init_args)
                again.deadline, again.link_made, again.dotdot_preset = ctx.deadline, True, True
                again.set_hint(cmd)
                if shell:
                    again.shell = ctx.shell
                r = _judge(cmd, again, depth, force_heredoc)
                if getattr(again, 'r12_read_hit', False):
                    ctx.r12_read_hit = True
            return r
        except OverBudget:
            return 'budget'
    finally:
        ctx.shell = saved


def _judge(cmd, ctx, depth, force_heredoc):
    if depth > MAX_DEPTH:
        return None
    s = scan(cmd.replace('\\\n', ''), force_heredoc)
    neutral = ''.join(s.out)
    if ctx.switch:
        r = plain_check(s, neutral, ctx)
        if r:
            return r
    for toks, later in split_pipelines(neutral):
        r = judge_cmd(toks, later, ctx, depth)
        if r:
            return r
    base13 = getattr(ctx, 'r13_locale', False)
    for kind, text in s.code + pipe_into_shell(s, neutral):
        # round 13: a heredoc / here-string whose reader runs with a locale name assigned; set anew for each text
        # (a value left over after the loop only refuses more: the top Ctx is new for every command)
        ctx.r13_locale = base13 or text in s.r13_loc
        if kind == 'decoded':
            return 'unproven'
        if kind == 'runout':
            if not WHICH_RX.match(text) and not MKTEMP_RX.match(text) and text_trigger(ctx, text):
                return 'unproven'
            continue
        if kind == 'code':
            # a -c text judged with its real stdout (r12_ok); a heredoc / stdin text: known only when every
            # interpreter run of this text had its stdout on the terminal (r12_any_out False); else fail-closed
            ctx.r12_stdout = text not in getattr(ctx, 'r12_ok', ()) and getattr(ctx, 'r12_any_out', True)
            try:
                r = code_judge(text, ctx, depth)
            finally:
                ctx.r12_stdout = True
        else:  # 'sub' (a substitution: the current shell), 'force', a named shell reading the text
            sh = {'shell': 'sh', 'cshell': 'sh', 'zshell': 'zsh', 'czshell': 'zsh'}.get(kind)
            r = judge(text, ctx, depth + 1, 'shell' if kind in ('cshell', 'czshell', 'force') else None, shell=sh)
        if r:
            return r
    for seg, body in s.bodies:
        if not data_consumer(seg, ctx) and text_trigger(ctx, body):
            return 'unproven'
    for seg, inner, kind in s.procsubst:
        reads = stdin_reader(seg + ' /dev/stdin') if kind == '<' else stdin_reader(inner)
        if reads and text_trigger(ctx, inner if kind == '<' else cmd):
            return 'unproven'
    for text in s.unclosed:
        r = keyword_check(text)
        if r:
            return r
    return None


def log_deny(digest, rule):
    try:
        os.makedirs(STATE, mode=0o700, exist_ok=True)
        fd = os.open(DENY_LOG, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'a') as f:
            f.write(json.dumps({'ts': int(time.time()), 'rule': rule, 'sha256': digest}) + '\n')
    except OSError:
        pass


# Round 12 (Klodel 70799): the way around a (B) refusal, measured on the fleet's 14 days of refused commands (code
# moved into a file and run by its path: 953 of 1062 pass; a literal path in open() alone: 35 of 1062).
R12_WAY_AROUND = ('Itt a 12. kör (d9e5f31f) olvasó-szabálya tiltott: az értelmező-kód (python3 / node / perl / ruby, '
                  'heredoc vagy -c / -e) ír, vagy a kimenete csőbe / fájlba megy, és benne egy hívás nem-literál '
                  'argumentumot kap (változó, kifejezés), amit a kapu nem tud igazolni. Kerülőút (mérve, a flotta 14 '
                  'napján 1062-ből 953 így átmegy): írd a kódot egy fájlba (Write), és futtasd az útjával: python3 -I '
                  '/abs/ut/szkript.py. A literál út az open()-ben magában NEM elég (35/1062). Olvasás a terminálra, '
                  'cső és írás nélkül, szabad; JSON-ra a jq is jó. Ha a kód rendszer-programot (/usr/bin, '
                  '/Library/Developer, xcode-select) olvas, másol vagy futtat, a fájlos forma sem megengedett: az '
                  'ADMIN-ABLAK szabály alá esik, előbb Klodel.')


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return 0
    if not isinstance(data, dict) or data.get('tool_name') != 'Bash':
        return 0
    cmd = (data.get('tool_input') or {}).get('command') or ''
    if not isinstance(cmd, str):
        return 0
    cwd = data.get('cwd') if isinstance(data.get('cwd'), str) and data.get('cwd').startswith('/') else os.getcwd()
    top = Ctx(cwd, os.environ)
    rule = judge(cmd, top)
    if rule is None:
        return 0
    log_deny(hashlib.sha256(cmd.encode()).hexdigest(), rule)
    if rule == 'budget':
        print('CLT-TELEPITO-KAPU (card efeedb88): budget. A parancs túl nagy ahhoz, hogy a kapu %.1f mp alatt '
              'végigolvassa; bontsd kisebb hívásokra (a kapu ilyenkor tilt, nem enged).' % BUDGET_S, file=sys.stderr)
        return 2
    if rule == 'unproven':
        print('CLT-TELEPITO-KAPU (card efeedb88, ADMIN-ABLAK): unproven. A parancsban egy Xcode-shim útja, a '
              'telepítő neve, xcode-select vagy softwareupdate áll olyan helyen, amit a kapu nem tud adatként '
              'igazolni (ismeretlen futtató, kapcsoló vagy kódhely). Írd egyszerűbben (adat: echo, grep, cat, '
              'git commit -m, heredoc egy fájlba), vagy a shimet saját nevén futtasd. Ha telepítés valóban kell: '
              'Klodel jelenti be Patriknak.', file=sys.stderr)
        if getattr(top, 'r12_read_hit', False):
            print(R12_WAY_AROUND, file=sys.stderr)
        return 2
    print(f'CLT-TELEPITO-KAPU (card efeedb88, ADMIN-ABLAK): {rule}. A parancs a macOS "Install Command Line Developer '
          'Tools" ablakát indíthatja (egy Xcode-shim más néven vagy más argv[0]-val futtatva, vagy a telepítő '
          'közvetlenül), és bejelentetlen ablak a gazda gépén tilos. A shim viselkedését szövegből olvasd (xcode-select, '
          'xcrun man), ne futtatással mérd; saját néven futtatni (/usr/bin/git) szabad. Ha telepítés valóban kell: '
          'Klodel jelenti be Patriknak.', file=sys.stderr)
    return 2


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:  # fail-closed
        print(f'CLT-TELEPITO-KAPU error: {type(e).__name__}', file=sys.stderr)
        sys.exit(2)
