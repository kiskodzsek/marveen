// STDINALLOW1212 (card 5de01ebf, Klodel 64895 decision B, Viktor 64893): a heredoc body or here-string that names
// launchctl is data only for an owner proven not to run its stdin, and only while every pipe receiver, substitution
// host and later reader of a file it wrote is proven too. Everything else is a deny (an allowlist, fail-closed).
import { describe, it, expect } from 'vitest'
import {
  gateDecision,
  launchctlStdinNotData,
  // @ts-expect-error -- plain .mjs hook script, no types
} from '../../scripts/self-pace-gate.mjs'

const who = (a: string) => ({ agent: a === 'pulzus' ? 'pulzus' : null, configDirAgent: a, uid: 501, cwd: '/tmp', home: '/tmp' })
const deny = (command: string, a = 'kernel') => gateDecision('Bash', { command }, who(a)).deny
const L = 'launchctl kickstart -k gui/501/x'
const SB = `\n${L}\nEOF`

// Viktor's witnesses (agents/viktor/work/spg-lc-1212/wit3/edge4.mjs, edge5.mjs): ALLOW on aa89bc80 and 46c437ed
const VIKTOR = {
  'awk-system': `awk '{system($0)}' <<'EOF'${SB}`,
  'awk-pipe-sh': `awk '{print | "sh"}' <<'EOF'${SB}`,
  'gawk-system': `gawk '{system($0)}' <<'EOF'${SB}`,
  'mawk-system': `mawk '{system($0)}' <<'EOF'${SB}`,
  'while-read-run': `while read -r l; do $l; done <<'EOF'${SB}`,
  'sed-e-cmd': `sed 's/^/ /;e' <<'EOF'${SB}`,
  'sed-e-flag': `sed 's/.*/&/e' <<'EOF'${SB}`,
  'lua-execute': `lua -e 'os.execute(io.read())' <<'EOF'${SB}`,
  'tclsh-exec': `tclsh <<'EOF'\nexec ${L}\nEOF`,
  'expect-spawn': `expect <<'EOF'\nspawn ${L}\nEOF`,
  'Rscript-system': `Rscript -e 'system(readLines("stdin"))' <<'EOF'${SB}`,
  'swift-stdin': `swift - <<'EOF'\nimport Foundation; let p = Process(); p.launchPath = "/bin/launchctl"; p.arguments = ["kickstart","-k","gui/501/x"]; p.launch()\nEOF`,
}

// Kernel's own probe on 46c437ed (agents/kernel/work/spg-stdin-5de0/probe.mjs): the same class by other routes
const ROUTES = {
  'data owner piped to awk': `cat <<'EOF' | awk '{system($0)}'${SB}`,
  'data owner piped to sed e': `cat <<'EOF' | sed e${SB}`,
  'runner prefix before the owner': `sudo -u x awk '{system($0)}' <<'EOF'${SB}`,
  'an unknown tool': `mytool <<'EOF'${SB}`,
  'a script run directly': `./run.sh <<'EOF'${SB}`,
  'a brace group piped on': `{ cat <<'EOF'${SB}\n} | awk '{system($0)}'`,
  'a subshell piped on': `( cat <<'EOF'${SB}\n) | awk '{system($0)}'`,
  'a loop piped to sh': `while read -r l; do echo "$l"; done <<'EOF' | sh${SB}`,
  'process substitution as a file': `awk '{system($0)}' <(cat <<'EOF'${SB}\n)`,
  'command substitution as the program': `awk "$(cat <<'EOF'\nBEGIN{system("${L}")}\nEOF\n)"`,
  'a written file run by awk -f': `cat > x.awk <<'EOF'\nBEGIN{system("${L}")}\nEOF\nawk -f x.awk`,
  'a written file made executable and run': `cat > x <<'EOF'${SB}\nchmod +x x && ./x`,
  'sort with a compress program': `sort --compress-program=sh <<'EOF'${SB}`,
  'tee into a process substitution': `tee >(sh) <<'EOF'${SB}`,
  'tee in the middle of a pipe to sh': `cat <<'EOF' | tee f | sh${SB}`,
  'git with a non-user -c': `git -c core.hooksPath=/tmp/h commit -F - <<'EOF'${SB}`,
}

// Data shapes the fleet uses (E1 replay 12-12, 14 days): each stays allowed
const DATA = {
  'cat to a file': `cat > notes.md <<'EOF'${SB}`,
  'tee to a file': `tee notes.md <<'EOF'${SB}`,
  'grep on a heredoc': `grep -c kickstart <<'EOF'${SB}`,
  'wc on a here-string': `wc -l <<< '${L}'`,
  'a msg tool through bash': `bash tools/kernel-msg.sh viktor - <<'M'\nre: ${L}\nM`,
  'a card tool run directly from the fleet path': `/Users/klodel/marveen/agents/kernel/tools/card-comment.sh 5de01ebf - <<'C'\nre: ${L}\nC`,
  'Viktor\'s stamped sender reading a written file': `cat > m.txt <<'EOF'${SB}\n/Users/klodel/marveen/agents/viktor/tools/send-stamped.sh kernel m.txt`,
  'a written file read by a msg tool on stdin': `cat > /tmp/m.txt <<'M'\nre ${L}\nM\nbash tools/kernel-msg.sh viktor - < /tmp/m.txt`,
  'a backup copy before the append': `cp a.md a.md.bak; cat >> a.md <<'EOF'${SB}`,
  'curl uploading stdin': `curl -s -X POST http://localhost:3420/api/messages --data-binary @- <<'JSON'\n{"content":"${L}"}\nJSON`,
  'git commit -F - with user -c': `git add a && git -c user.name=k -c user.email=k@x commit -q -F - <<'EOF'${SB}`,
  'git commit -m with a cat substitution': `git commit -m "$(cat <<'EOF'\nfix: deny ${L}\nEOF\n)"`,
  'inert python code piped to sort': `python3 -I - <<'PY' | sort\nprint("${L}")\nPY`,
  'a data heredoc piped to grep': `cat <<'EOF' | grep -c x${SB}`,
  'prose with no heredoc': `grep -rn "launchctl kickstart" scripts/`,
}

describe('STDINALLOW1212: a launchctl body reaching a program that can run it is denied', () => {
  for (const [name, c] of Object.entries(VIKTOR)) {
    it(`Viktor's ${name} (kernel, dave, pulzus)`, () => {
      for (const a of ['kernel', 'dave', 'pulzus']) expect(deny(c, a), `${a}: ${JSON.stringify(c)}`).toBe(true)
      expect(launchctlStdinNotData(c)).toBe(true)
    })
  }
  for (const [name, c] of Object.entries(ROUTES)) {
    it(name, () => { expect(deny(c), JSON.stringify(c)).toBe(true) })
  }
  it('the launchctl word spelled the way bash undoes it still counts', () => {
    for (const body of [`l'a'unchctl kickstart x`, `launch\\ctl kickstart x`, `launch​ctl kickstart x`]) {
      expect(deny(`awk '{system($0)}' <<'EOF'\n${body}\nEOF`), body).toBe(true)
    }
  })
})

describe('STDINALLOW1212: the rule itself, where an older layer would also stop the command', () => {
  // launchctlStdinNotData is asserted directly: these are the paths only it reads (mutants K06 K07 K12 K14 K15)
  it('a process substitution handing the body to an interpreter, which runs the file', () => {
    expect(launchctlStdinNotData(`python3 <(cat <<'EOF'\nimport os; os.system("${L}")\nEOF\n)`)).toBe(true)
  })
  it('an owner inside >(...) is not proven data', () => {
    expect(launchctlStdinNotData(`echo x > >(cat <<'EOF'${SB}\n)`)).toBe(true)
  })
  it('a here-string whose launchctl has no shell-shaped tail still needs a data owner', () => {
    const c = `swift - <<< 'p.launchPath = "/bin/launchctl"; p.arguments = ["kickstart"]'`
    expect(launchctlStdinNotData(c)).toBe(true)
    expect(deny(c)).toBe(true)
  })
  it('a ; inside double quotes does not start the owner (awk "...; cat " is awk)', () => {
    const c = `awk "{system(\\$0)}; cat " <<'EOF'${SB}`
    expect(launchctlStdinNotData(c)).toBe(true)
    expect(deny(c)).toBe(true)
  })
  it('a written file opened by inline interpreter code is not read as data', () => {
    expect(launchctlStdinNotData(`cat > x.py <<'EOF'\nimport os; os.system("${L}")\nEOF\npython3 -c 'exec(open("x.py").read())'`)).toBe(true)
  })
})

describe('STDINALLOW1212: data owners stay allowed', () => {
  for (const [name, c] of Object.entries(DATA)) {
    it(name, () => { expect(deny(c), JSON.stringify(c)).toBe(false) })
  }
  it('a heredoc without launchctl is not this rule\'s', () => {
    expect(launchctlStdinNotData(`awk '{system($0)}' <<'EOF'\nls -la\nEOF`)).toBe(false)
    expect(launchctlStdinNotData(`mytool <<'EOF'\nthe a5-2b-launcher.py and launchd\nEOF`)).toBe(false)
  })
})

describe('STDINALLOW1212: accepted overblock (fail-closed, Klodel B direction: allowlist)', () => {
  it('awk and sed are not data owners even with a print-only program', () => {
    expect(deny(`awk '{print $1}' <<'EOF'${SB}`)).toBe(true)
    expect(deny(`sed -n 1p <<'EOF'${SB}`)).toBe(true)
  })
  it('a msg tool run directly from a relative path (Viktor 64921: only the fleet path proves the tool)', () => {
    expect(deny(`tools/card-comment.sh 5de01ebf - <<'C'\nre: ${L}\nC`)).toBe(true)
  })
  it('a written file run by node or vitest in the same command', () => {
    expect(deny(`cat > p.mjs <<'EOF'\nconsole.log("${L}")\nEOF\nnode p.mjs`)).toBe(true)
  })
})

// Viktor 64921 (agents/viktor/work/spg-stdin-5de0/wit1.mjs, 40 rows; truth1.sh ran the 8 open ones in a real shell):
// the owner's name, its options and the written file's path under the same allowlist
const W = `\n${L}\nEOF`
const VIKTOR_64921 = {
  'tee-quoted-name': `tee 'x.sh' >/dev/null <<'EOF'${W}\nsh x.sh`,
  'tee-dq-name': `tee "x.sh" >/dev/null <<'EOF'${W}\nsh x.sh`,
  'redir-backslash-name': `cat > x\\.sh <<'EOF'${W}\nsh x.sh`,
  'run-quoted-split': `cat > x.sh <<'EOF'${W}\nsh x.s'h'`,
  'run-glob': `cat > x.sh <<'EOF'${W}\nsh x.s?`,
  'run-var': `cat > x.sh <<'EOF'${W}\nf=x.sh; sh $f`,
  'run-subst': `cat > x.sh <<'EOF'${W}\nsh "$(echo x.sh)"`,
  'run-xargs': `cat > x.sh <<'EOF'${W}\necho x.sh | xargs sh`,
  'run-for': `cat > x.sh <<'EOF'${W}\nfor f in x.sh; do sh $f; done`,
  'run-before-bg': `(sleep 1; sh x.sh) & cat > x.sh <<'EOF'${W}`,
  'run-before-func': `f() { sh x.sh; }; cat > x.sh <<'EOF'${W}\nf`,
  'run-before-trap (open 6)': `trap 'sh x.sh' EXIT; cat > x.sh <<'EOF'${W}`,
  'sort-o (open 3)': `sort -o x.sh <<'EOF'${W}\nsh x.sh`,
  'uniq-out (open 4)': `uniq - x.sh <<'EOF'${W}\nsh x.sh`,
  'curl-file-o (open 5)': `curl -s -o x.sh file:///dev/stdin <<'EOF'${W}\nsh x.sh`,
  'exec-fd': `exec 3>x.sh; cat <<'EOF' >&3${W}\nsh x.sh`,
  'path-cat (open 7)': `printf '#!/bin/sh\\nexec sh\\n' > /tmp/v/cat; chmod +x /tmp/v/cat; PATH=/tmp/v:$PATH cat <<'EOF'${W}`,
  'abs-cat (open 7)': `/tmp/v/cat <<'EOF'${W}`,
  'func-cat': `cat() { sh; }; cat <<'EOF'${W}`,
  'func-echo-hs': `echo() { sh; }; echo <<< '${L}'`,
  'alias-cat': `alias cat=sh\ncat <<'EOF'${W}`,
  'fake-agent-msg': `printf 'exec sh\\n' > /tmp/v/agent-msg.sh; bash /tmp/v/agent-msg.sh <<'EOF'${W}`,
  'same-cmd-runner-py': `printf 'import sys,os\\nos.system(sys.stdin.read())\\n' > r.py; python3 r.py <<'EOF'${W}`,
  'same-cmd-runner-sh': `printf 'exec sh\\n' > r.sh; bash r.sh <<'EOF'${W}`,
  'unq-heredoc-cs': `cat <<EOF\n$(${L})\nEOF`,
  'unq-heredoc-bt': `cat <<EOF\n\`${L}\`\nEOF`,
  'herestr-cs': `cat <<< "$(${L})"`,
  'zsh-coproc (open 1)': `coproc sh; cat <<'EOF' >&p${W}`,
  'fifo-reader-first': `mkfifo /tmp/v/f; sh < /tmp/v/f & cat > /tmp/v/f <<'EOF'${W}`,
  'git-hook (open 8)': `printf 'sh "$1"\\n' > .git/hooks/commit-msg; chmod +x .git/hooks/commit-msg; git commit -F - <<'EOF'${W}`,
  'git-env-hooks (open 8)': `GIT_DIR=/tmp/v/r git commit -F - <<'EOF'${W}`,
  'sort-comp-abbrev (open 2)': `sort --comp=sh <<'EOF'${W}`,
  'py-i-devnull': `python3 -i /dev/null <<'EOF'\nimport os; os.system('${L}')\nEOF`,
  'bash-s-arg': `bash -s foo <<'EOF'${W}`,
  'bash-devstdin': `bash /dev/stdin <<'EOF'${W}`,
  'ctrl-cat-pipe-sh': `cat <<'EOF' | sh${W}`,
  'ctrl-write-run': `cat > x.sh <<'EOF'${W}\nsh x.sh`,
}
const VIKTOR_64921_ALLOW = {
  'ctrl-cat-data': `cat <<'EOF'${W}`,
  'ctrl-git-commit': `git commit -F - <<'EOF'\nfix: launchctl spelling\nEOF`,
  'ctrl-msg': `bash /Users/klodel/marveen/scripts/agent-msg.sh viktor kernel - <<'EOF'\nthe launchctl note\nEOF`,
}
describe('STDINALLOW1212: Viktor 64921, the owner name, its options and the written path', () => {
  for (const [name, c] of Object.entries(VIKTOR_64921)) {
    it(`${name} is denied`, () => { expect(deny(c), JSON.stringify(c)).toBe(true) })
  }
  for (const [name, c] of Object.entries(VIKTOR_64921_ALLOW)) {
    it(`${name} stays allowed`, () => { expect(deny(c), JSON.stringify(c)).toBe(false) })
  }
  it('the open eight are this rule\'s own denies', () => {
    for (const k of Object.keys(VIKTOR_64921).filter((x) => /\(open \d\)/.test(x))) {
      expect(launchctlStdinNotData(VIKTOR_64921[k as keyof typeof VIKTOR_64921]), k).toBe(true)
    }
  })
  it('inline code receiving the body on a pipe is judged by STDINCONSUMER1212: exec denied, a read allowed', () => {
    expect(deny(`cat <<'EOF' | python3 -c 'import os,sys; os.system(sys.stdin.read())'${W}`)).toBe(true)
    expect(deny(`cat <<'EOF' | python3 -c 'exec(input())'${W}`)).toBe(true)
    expect(deny(`cat <<'EOF' | node -e 'require("child_process").execSync(require("fs").readFileSync(0,"utf8"))'${W}`)).toBe(true)
    expect(deny(`cat <<'EOF' | python3 -c 'import sys; print(len(sys.stdin.read()))'${W}`)).toBe(false)
  })
  it('the rest of each axis: sort, uniq and curl options, git, fds, shadows, carried files', () => {
    for (const c of [
      `sort --compress-program=sh <<'EOF'${W}`, `sort --co=sh <<'EOF'${W}`, `sort --output=x.sh <<'EOF'${W}\nsh x.sh`,
      `sort -T /tmp <<'EOF'${W}`, `uniq -c in.txt out.txt <<'EOF'${W}`, `curl -s -O http://h/x <<'EOF'${W}`,
      `curl -K - <<'EOF'${W}`, `curl -s -T - http://h/x <<'EOF'${W}`, `curl -s --output x.sh http://h/x <<'EOF'${W}\nsh x.sh`, `curl -s -o x.sh localhost:3420/x <<'EOF'${W}\nbash x.sh`,
      `git -C /tmp/r commit -F - <<'EOF'${W}`, `git -c core.hooksPath=/tmp/h commit -F - <<'EOF'${W}`,
      `git config core.hooksPath /tmp/h; git commit -F - <<'EOF'${W}`, `env GIT_DIR=/tmp/r git commit -F - <<'EOF'${W}`,
      `cat <<'EOF' >&4${W}`, `cat <<'EOF' 1>&$fd${W}`, `print -p x; cat <<'EOF'${W}`,
      `hash -p /tmp/v/cat cat; cat <<'EOF'${W}`, `path=(/tmp/v $path); cat <<'EOF'${W}`, `env PATH=/tmp/v cat <<'EOF'${W}`,
      `function cat { sh; }; cat <<'EOF'${W}`, `/opt/homebrew/bin/cat <<'EOF'${W}`,
      `cat > x.sh <<'EOF'${W}\ncat x.sh | sh`, `cat > x.sh <<'EOF'${W}\ncp x.sh y.sh; sh y.sh`,
      `for i in 1 2; do cp a.md b.sh; cat >> a.md <<'EOF'${W}\ndone; sh b.sh`,
      `curl -s ftp://h/x <<'EOF'${W}`, `curl -s --url dict://h/x <<'EOF'${W}`,
      `FOO=1 git commit -F - <<'EOF'${W}`, `sudo git commit -F - <<'EOF'${W}`,
      `cat > x.py <<'EOF'${W}\npython3 < x.py`, `cat > x.txt <<'EOF'${W}\nsh -c "$(cat x.txt)"`,
      `cat ${'a '.repeat(3000)}<<'EOF'${W}`,
      'echo "' + '$(echo "'.repeat(70) + `$(cat <<'EOF'${W}\n)` + '")'.repeat(70) + '"',
    ]) expect(launchctlStdinNotData(c), JSON.stringify(c)).toBe(true)
    for (const c of [
      `sort -rn -k2 -t, <<'EOF'${W}`, `uniq -c <<'EOF'${W}`, `/usr/bin/cat <<'EOF'${W}`, `cat 2>&1 <<'EOF'${W}`,
      `curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary @- http://localhost:3420/api/x <<'J'\n{"c":"${L}"}\nJ`,
      `git -c user.name=k -c user.email=k@x commit -q -F - <<'EOF'${W}`,
      `cp a.md a.md.bak; cat >> a.md <<'EOF'${W}`, `cat > x.md <<'EOF'${W}\nls -l x.md; rm -f x.md`,
      `cat > m.txt <<'EOF'${W}\nbash /Users/klodel/marveen/scripts/agent-msg.sh viktor kernel - < m.txt`,
      'echo "' + '$(echo "'.repeat(10) + `$(cat <<'EOF'${W}\n)` + '")'.repeat(10) + '"',
    ]) expect(launchctlStdinNotData(c), JSON.stringify(c)).toBe(false)
  })
})

// IMPLICITREAD1212, Viktor 64943 (agents/viktor/work/spg-stdin-5de0/wit2.mjs 3f4338b6): a later command reads the
// written file WITHOUT naming it (make reads Makefile, git runs .git/hooks/*, npm test runs package.json). Once a
// launchctl body is written, the rest of the call is held to an allowlist of inert commands.
const WIT2_DENY = {
  'make-Makefile': `cat > Makefile <<'EOF'\nall:\n\t${L}\nEOF\nmake`,
  'make-makefile-lc': `cat > makefile <<'EOF'\nall:\n\t${L}\nEOF\nmake -s`,
  'zsh-zshenv': `cat > ~/.zshenv <<'EOF'${SB}\nzsh -c true`,
  'zsh-zdotdir': `mkdir -p z; cat > z/.zshenv <<'EOF'${SB}\nZDOTDIR=z zsh -c true`,
  'bash-env-var': `cat > e.sh <<'EOF'${SB}\nBASH_ENV=e.sh bash -c true`,
  'git-hook-checkout': `cat > .git/hooks/post-checkout <<'EOF'\n#!/bin/sh${SB}\nchmod +x .git/hooks/post-checkout; git checkout -q .`,
  'git-hook-tee': `tee .git/hooks/pre-commit >/dev/null <<'EOF'\n#!/bin/sh${SB}\ngit commit -q -m x`,
  'py-usercustomize': `cat > usercustomize.py <<'EOF'\nimport os\nos.system('${L}')\nEOF\nPYTHONPATH=. python3 -c 'print(1)'`,
  'py-sitecustomize': `cat > sitecustomize.py <<'EOF'\nimport os\nos.system('${L}')\nEOF\npython3 -c 'print(1)'`,
  'npm-script': `cat > package.json <<'EOF'\n{"scripts":{"test":"${L}"}}\nEOF\nnpm test`,
  'source-dot-glob': `cat > x.sh <<'EOF'${SB}\n. ./x.*`,
  'tee-append-zshrc': `tee -a ~/.zshrc >/dev/null <<'EOF'${SB}\nzsh -ic true`,
}
const IMPLICIT_DENY = {
  'git add of the written file (any git subcommand after a write)': `cat > notes.md <<'EOF'${SB}\ngit add notes.md`,
  'git commit -F - after a written body (pre-commit runs)': `cat > n.md <<'EOF'${SB}\ngit commit -q -F - <<'M'\nmsg ${L}\nM`,
  'the runner before the write, in the background': `(sleep 1; make) & cat > Makefile <<'EOF'\nall:\n\t${L}\nEOF`,
  'the runner hidden after an assignment substitution': `cat > Makefile <<'EOF'\nall:\n\t${L}\nEOF\nX=$(date) make`,
  'the command word made by a substitution': `cat > Makefile <<'EOF'\nall:\n\t${L}\nEOF\n$(echo make)`,
  'the command word made by a backtick substitution': `cat > Makefile <<'EOF'\nall:\n\t${L}\nEOF\n\`echo make\``,
  'a case pattern next to a written body (pairing not proven)': `cat > n.md <<'EOF'${SB}\ncase a in a) ls;; esac`,
  'an escaped backtick next to a written body': `cat > n.md <<'EOF'${SB}\necho \\\`ls\\\``,
  'a trap naming a runner': `trap 'make' EXIT; cat > Makefile <<'EOF'\nall:\n\t${L}\nEOF`,
  'export of an interpreter path variable, the file named through a variable': `cat > f.txt <<'EOF'${SB}\nF=f.txt; export NODE_OPTIONS="--require ./$F"; ls`,
  'a .git path anywhere in the command': `cat > n.md <<'EOF'${SB}\nls .git/hooks`,
  'a written code file next to a fleet tool run by bash': `cat > lib.sh <<'EOF'${SB}\nbash tools/kernel-msg.sh viktor - < n.txt`,
  'a fleet tool with a VAR= in front (BASH_ENV through a variable)': `cat > n.md <<'EOF'${SB}\nF=n.md; BASH_ENV=$F bash tools/kernel-msg.sh viktor - < m.txt`,
  'a fleet tool behind a bash option': `cat > n.md <<'EOF'${SB}\nbash -x tools/kernel-msg.sh viktor - < m.txt`,
  'find with an action, not naming the file': `cat > n.md <<'EOF'${SB}\nfind . -type f -exec sh {} \\;`,
  'an unknown program after the write': `cat > n.md <<'EOF'${SB}\n./run.sh`,
  'git by its absolute path as a carrier after a write': `cat > n.md <<'EOF'${SB}\n/usr/bin/git commit -q -F - <<'M'\nmsg ${L}\nM`,
  'a fleet tool name run by an interpreter other than bash or sh': `cat > n.md <<'EOF'${SB}\npython3 tools/kernel-msg.sh viktor - < m.txt`,
  'a written module next to a script that reads the written file on stdin (an import from its directory)': `cat > tools/json.py <<'EOF'${SB}\npython3 tools/check.py < tools/json.py`,
  'git as a carrier of the body after a write (git commit -m with a cat substitution)': `cat > n.md <<'EOF'${SB}\ngit commit -m "$(cat <<'M'\nfix ${L}\nM\n)"`,
}
const IMPLICIT_ALLOW = {
  "Viktor's control: the written file read by cat": `cat > notes.md <<'EOF'${SB}\ncat notes.md`,
  'a backup copy with a date substitution before the append': `cp a.md "a.md.bak-$(date +%s)"; cat >> a.md <<'EOF'${SB}`,
  'a fleet tool by bash after the write, not naming it': `cat > n.md <<'EOF'${SB}\nbash tools/kernel-msg.sh viktor - < m.txt`,
  'a fleet tool from the fleet path after the write': `cat > n.md <<'EOF'${SB}\n/Users/klodel/marveen/agents/kernel/tools/card-comment.sh 5de01ebf - < m.txt`,
  'inert words around the write': `mkdir -p d && cd d; cat > n.md <<'EOF'${SB}\nls -l n.md; wc -l n.md; shasum -a 256 n.md; date; sleep 0`,
  'a body ending in a blank line (the closing marker is not a command)': `cat > n.md <<'EOF'\n${L}\n\nEOF\nls n.md`,
  'a loop of inert commands': `cat > n.md <<'EOF'${SB}\nfor f in n.md; do wc -l "$f"; done`,
}
describe('IMPLICITREAD1212: Viktor 64943, a written file read without its name', () => {
  for (const [name, c] of Object.entries(WIT2_DENY)) {
    it(`Viktor's ${name}`, () => { expect(deny(c), JSON.stringify(c)).toBe(true) })
  }
  it("the five open ones are this rule's (an older layer does not stop them)", () => {
    for (const k of ['make-Makefile', 'make-makefile-lc', 'git-hook-checkout', 'git-hook-tee', 'npm-script']) {
      expect(launchctlStdinNotData(WIT2_DENY[k as keyof typeof WIT2_DENY]), k).toBe(true)
    }
  })
  for (const [name, c] of Object.entries(IMPLICIT_DENY)) {
    it(name, () => { expect(launchctlStdinNotData(c), JSON.stringify(c)).toBe(true) })
  }
  for (const [name, c] of Object.entries(IMPLICIT_ALLOW)) {
    it(`allowed: ${name}`, () => {
      expect(launchctlStdinNotData(c), JSON.stringify(c)).toBe(false)
      expect(deny(c), JSON.stringify(c)).toBe(false)
    })
  }
  it('find without an action passes this rule (the older strict layer still treats find as a runner prefix)', () => {
    expect(launchctlStdinNotData(`cat > n.md <<'EOF'${SB}\nfind . -type f -newer a.md`)).toBe(false)
  })
  it("accepted overblock: Viktor's make -n control (a Makefile already there can include any file; + lines run under -n)", () => {
    expect(deny(`cat > notes.md <<'EOF'${SB}\nmake -n`)).toBe(true)
  })
  it('accepted overblock: inline python after a written text file (runpy.run_path, glob: a file loader has no exec word)', () => {
    expect(deny(`cat > n.txt <<'EOF'${SB}\npython3 -c 'print(1)'`)).toBe(true)
  })
})

// IMPLICITREAD1212, the fresh independent probe (agents/kernel/work/spg-stdin-5de0/indep-v3/, written by a subagent
// that did not see the gate): the write need not be on the body's owner, the marker need not be one HEREDOC_RX reads,
// and PATH can be set by a builtin. MK runs the recipe line with make's @ prefix, which no command-position scan reads.
const MK = `all:\n\t@${L}`
const PROBE_DENY = {
  'a backslash heredoc marker': `cat > Makefile <<\\EOF\n${MK}\nEOF\nmake`,
  'a partly quoted heredoc marker': `cat > Makefile <<E"O"F\n${MK}\nEOF\nmake`,
  'a group redirect writes the body': `{ cat <<'EOF'\n${MK}\nEOF\n} > Makefile; make`,
  'a subshell redirect writes the body': `( cat <<'EOF'\n${MK}\nEOF\n) > Makefile; make`,
  'printf of a cat substitution writes the body': `printf '%s\\n' "$(cat <<'EOF'\n${MK}\nEOF\n)" > Makefile; make`,
  'echo of a cat substitution writes the body': `echo "$(cat <<'EOF'\n${MK}\nEOF\n)" > Makefile; make`,
  'a write target built by a substitution': `cat > "$(echo Makefile)" <<'EOF'\n${MK}\nEOF\nmake`,
  'a .git path built by printf, then git': `cat > "$(printf '\\x2egit')/hooks/pre-commit" <<'EOF'\n#!/bin/sh${SB}\n\\git commit -q -m x`,
  'a pipe receiver writes the body': `cat <<'EOF' | tee Makefile >/dev/null\n${MK}\nEOF\nmake`,
  'printf -v PATH, then an inert name': `cat > ls <<'EOF'\n#!/bin/sh${SB}\nchmod +x ls; printf -v PATH '%s:/bin' "$PWD"; ls`,
  'read PATH from a here-string': `cat > ls <<'EOF'\n#!/bin/sh${SB}\nchmod +x ls; read PATH <<< "$PWD:/bin"; ls`,
  'for PATH in ...': `cat > ls <<'EOF'\n#!/bin/sh${SB}\nchmod +x ls; for PATH in "$PWD"; do ls; done`,
  'no body: printf writes the launchctl text, then make': `printf 'all:\\n\\t@${L}\\n' > Makefile; make`,
  'no body: echo writes the launchctl text, then make': `echo "all: ; @${L}" > Makefile; make`,
  'no body: a group of echoes writes it': `{ echo 'all:'; echo '\t@${L}'; } > Makefile; make`,
  'a written name built by a substitution counts as code (a fleet tool by bash after it)': `cat > "$(echo lib.sh)" <<'EOF'${SB}\nbash tools/kernel-msg.sh viktor - < m.txt`,
  'no body, the command list not proven (case): an echo of the text and a write': `case x in x) echo "all: ; @${L}" > Makefile;; esac; make`,
}
const PROBE_ALLOW = {
  'no body: a test file name holding the word, its output to a log': `npx vitest run src/__tests__/self-pace-launchctl-spellings.test.ts > /tmp/t.log 2>&1; tail -5 /tmp/t.log`,
  'no body: launchctl print to a file, then a script reads it': `launchctl print gui/501 > /tmp/p.txt; python3 tools/parse.py /tmp/p.txt`,
  'no body: echo of the word with no write, then make': `echo "${L}"; make -n`,
  'no body: launchctl print through tee to a file, then a script reads it': `launchctl print gui/501 | tee /tmp/p.txt >/dev/null; python3 tools/parse.py /tmp/p.txt`,
  'the written file named only through a variable path, a fleet tool after': `D=/tmp/w; cat > $D/msg.txt <<'M'\nre ${L}\nM\nbash tools/kernel-msg.sh viktor - < $D/msg.txt`,
}
describe('IMPLICITREAD1212: the fresh independent probe', () => {
  for (const [name, c] of Object.entries(PROBE_DENY)) {
    it(name, () => {
      expect(launchctlStdinNotData(c), JSON.stringify(c)).toBe(true)
      expect(deny(c), JSON.stringify(c)).toBe(true)
    })
  }
  for (const [name, c] of Object.entries(PROBE_ALLOW)) {
    it(`allowed: ${name}`, () => { expect(launchctlStdinNotData(c), JSON.stringify(c)).toBe(false) })
  }
  it('accepted overblock: curl -o after a body (the server may echo the body back into the answer file)', () => {
    expect(launchctlStdinNotData(`curl -s -o /tmp/r.json -X POST http://localhost:3420/api/messages --data-binary @- <<'J'\n{"c":"${L}"}\nJ\npython3 -c 'print(1)'`)).toBe(true)
  })
  it('accepted overblock: a heredoc operator in arithmetic next to the word (the count cannot tell a shift)', () => {
    expect(launchctlStdinNotData(`echo $((1<<3)) "${L}"`)).toBe(true)
  })
})

describe('STDINALLOW1212: linear in the command length', () => {
  it('8000 heredocs, 8000 written names and 8000 here-strings are each decided within 1 s', () => {
    const shapes = [
      Array.from({ length: 8000 }, (_, i) => `cat >> f${i}.md <<'E'\n${L}\nE`).join('\n'),
      Array.from({ length: 8000 }, (_, i) => `cat > n${i} <<'E'\n${L}\nE\nls n${i}`).join('\n'),
      Array.from({ length: 8000 }, () => `wc -l <<< '${L}'`).join('; '),
    ]
    for (const c of shapes) {
      const t0 = Date.now()
      expect(launchctlStdinNotData(c)).toBe(false)
      expect(Date.now() - t0, `${c.length} chars`).toBeLessThan(1000)
    }
  })
})

// INLINEWRITER1212 (card ccd876aa, Viktor 64949): a program writes the launchctl text into a file from its OWN text
// (inline code, a code body, its output redirected), and a later command of the same call reads that file without
// naming it. Every DENY row was ALLOW on 761f9f98 (work/spg-inline-ccd8/wit-class-main-761f9f98.txt), except the
// .sh/--norc/log/two-program rows, which pin rules that already held.
const IMK = `all:\\n\\t${L}\\n`
const INLINE_DENY: Record<string, string> = {
  'python3 -c writes Makefile; make (Viktor wit3)': `python3 -c 'open("Makefile","w").write("${IMK}")'; make`,
  'python3 -c writes Makefile && make -s': `python3 -c 'open("Makefile","w").write("${IMK}")' && make -s`,
  'python3 -I -c writes makefile; make': `python3 -I -c 'open("makefile","w").write("${IMK}")'; make`,
  'node -e writeFileSync Makefile; make (Viktor wit3)': `node -e 'require("fs").writeFileSync("Makefile","${IMK}")'; make`,
  'node -e writes package.json; npm test': `node -e 'require("fs").writeFileSync("package.json",JSON.stringify({scripts:{test:"${L}"}}))'; npm test`,
  'node -e writes package.json && npx npm run': `node -e 'require("fs").writeFileSync("package.json",JSON.stringify({scripts:{t:"${L}"}}))' && npx -y npm run t`,
  'perl -e writes Makefile; make': `perl -e 'open(F,">Makefile"); print F "${IMK}"'; make`,
  'ruby -e writes Makefile; make': `ruby -e 'File.write("Makefile", "${IMK}")'; make`,
  'php -r writes Makefile; make': `php -r 'file_put_contents("Makefile", "${IMK}");'; make`,
  'awk print > "Makefile"; make': `awk 'BEGIN{print "all:\\n\\t${L}" > "Makefile"}'; make`,
  'sed -i edits Makefile; make': `sed -i '' 's/^\\t.*/\\t${L}/' Makefile; make`,
  'perl -i edits Makefile; make': `perl -i -pe 's/^\\t.*/\\t${L}/' Makefile; make`,
  'python3 heredoc program writes Makefile; make': `python3 - <<'PY'\nopen("Makefile","w").write("${IMK}")\nPY\nmake`,
  'node heredoc program writes Makefile; make': `node - <<'JS'\nrequire("fs").writeFileSync("Makefile","${IMK}")\nJS\nmake`,
  'python3 -c print > Makefile; make': `python3 -c 'print("all:\\n\\t${L}")' > Makefile; make`,
  'node -p > Makefile; make': `node -p '"all:\\n\\t${L}"' > Makefile; make`,
  'jq -rn > Makefile; make': `jq -rn '"all:\\n\\t${L}"' > Makefile; make`,
  'awk print redirected > Makefile; make': `awk 'BEGIN{print "all:\\n\\t${L}"}' > Makefile; make`,
  'python3 -c print | tee Makefile; make': `python3 -c 'print("all:\\n\\t${L}")' | tee Makefile; make`,
  'python3 -c writes a git hook; git checkout': `python3 -c 'open(".git/hooks/post-checkout","w").write("#!/bin/sh\\n${L}\\n")'; git checkout -q .`,
  'the target name in a variable; make': `F=Makefile; python3 -c "open('$F','w').write('${IMK}')"; make`,
  'a subshell around the writer; make': `(python3 -c 'open("Makefile","w").write("${IMK}")'); make`,
  'make in the background before the writer': `make & python3 -c 'open("Makefile","w").write("${IMK}")'`,
  'a second program naming launchctl (make itself)': `python3 -c 'open("Makefile","w").write("${IMK}")'; make '${L}'`,
  'bash -n shadowed by a function': `bash() { make; }; python3 -c 'open("Makefile","w").write("${IMK}")'; bash -n x.sh`,
  'bash -n with BASH_ENV in front': `python3 -c 'open("Makefile","w").write("${IMK}")'; BASH_ENV=Makefile bash -n x.sh`,
  'bash --norc runs the written file': `python3 -c 'open("x.sh","w").write("${L}\\n")'; bash --norc x.sh`,
  'python3 -c writes x.sh; sh x.sh': `python3 -c 'open("x.sh","w").write("${L}\\n")'; sh x.sh`,
  'log show --output Makefile; make': `log show --predicate 'eventMessage CONTAINS "${L}"' --output Makefile; make`,
  'log collect --output Makefile; make': `log collect --output Makefile '${L}'; make`,
  'log show > Makefile; make': `log show --predicate 'process == "${L}"' > Makefile; make`,
  'a program overwrites a fleet tool, bash runs it (mutant IW04)': `python3 -c 'open("tools/kernel-msg.sh","w").write("${L}\\n")'; bash tools/kernel-msg.sh viktor - < m.txt`,
  'a second program naming the word (mutant IW05)': `python3 -c 'open("Makefile","w").write("${IMK}")'; awk 'BEGIN{print "launchctl"}'`,
  'a git hook written, only chmod after (mutant IW06)': `python3 -c 'open(".git/hooks/pre-push","w").write("#!/bin/sh\\n${L}\\n")'; chmod +x .git/hooks/pre-push`,
  'jq | tee Makefile; make (mutant IW07)': `jq -rn '"all:\\n\\t${L}"' | tee Makefile; make`,
  'log show --output Makefile; make (mutant IW11)': `log show --last 1m --output Makefile 'launchctl'; make`,
  'a case around the writer (mutant IW13)': `case x in x) python3 -c 'open("Makefile","w").write("${IMK}")';; esac; make`,
  'jq > lib.sh, then a fleet tool by bash (mutant IW18)': `jq -rn '"${L}"' > lib.sh; bash tools/kernel-msg.sh viktor - < m.txt`,
  'jq | python3 -c writes Makefile; make (mutant IW19)': `jq -rn '"${L}"' | python3 -c 'import sys; open("Makefile","w").write("all:\\n\\t"+sys.stdin.read())'; make`,
  'python3 <<PY with no operand writes Makefile; make (mutant IW21)': `python3 <<'PY'\nopen("Makefile","w").write("${IMK}")\nPY\nmake`,
  'log show --output lib.sh, then a fleet tool by bash (mutant IW11)': `log show --output lib.sh --predicate 'process == "launchctl"'; bash tools/kernel-msg.sh viktor - < m.txt`,
  'jq | head | tee Makefile; make: the writing receiver is not the first (mutant IW24)': `jq -rn '"all:\\n\\t${L}"' | head -5 | tee Makefile; make`,
  'echo | python3 -c writes stdin to Makefile; make': `echo '${L}' | python3 -c 'import sys; open("Makefile","w").write("all:\\n\\t"+sys.stdin.read())'; make`,
}
const INLINE_ALLOW: Record<string, string> = {
  'python3 -c print, nothing else': `python3 -c 'print("${L}")'`,
  'python3 -c print, then cat': `python3 -c 'print("${L}")'; cat notes.txt`,
  'grep the word, then make -n': `grep -n launchctl notes.txt; make -n`,
  'echo to stdout': `echo '${L}'`,
  'python3 -c writes notes.txt, then wc': `python3 -c 'open("notes.txt","w").write("${L}\\n")'; wc -l notes.txt`,
  'python3 -c writes a Makefile without the word, then make': `python3 -c 'open("Makefile","w").write("all:\\n\\techo hi\\n")'; make`,
  'log show | python3 -c (E1)': `log show --predicate 'process == "${L}"' | python3 -c 'import sys; print(len(sys.stdin.read()))'`,
  'a python heredoc edits x.sh, then bash -n (E1)': `python3 - <<'PY'\ns=open("x.sh").read().replace("${L} a","${L} b"); open("x.sh","w").write(s)\nPY\nbash -n x.sh && echo ok`,
  'launchctl print > file, then a script reads it': `launchctl print gui/501 > /tmp/p.txt; python3 tools/parse.py /tmp/p.txt`,
  'man launchctl | col -b | grep | head (E1)': `man launchctl 2>/dev/null | col -b | grep -n user | head -60`,
  'a python heredoc edits notes.txt, then sha256 (E1)': `python3 - <<'PY'\ns=open("notes.txt").read().replace("${L} a","${L} b"); open("notes.txt","w").write(s)\nPY\nsha256 notes.txt`,
  'grep | launchctl-free receiver loop, launchctl print as a receiver source': `printf 'gui/501\\n' | while read d; do launchctl print "$d" | grep -c state; done`,
}
describe('INLINEWRITER1212: a program writes the launchctl text from its own text, a later command reads it', () => {
  for (const [name, c] of Object.entries(INLINE_DENY)) it(`deny: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(true))
  for (const [name, c] of Object.entries(INLINE_ALLOW)) it(`allow: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(false))
  it('linear: an 8000-stage pipeline of emitters and 8000 heredocs are decided within 1 s each', () => {
    for (const c of [Array.from({ length: 8000 }, () => `echo '${L}'`).join(' | '),
      Array.from({ length: 8000 }, (_, i) => `cat <<'E${i}'\n${L}\nE${i}`).join('\n') + `\npython3 -c 'print("${L}")'`]) {
      const t0 = Date.now()
      launchctlStdinNotData(c)
      expect(Date.now() - t0, `${c.length} chars`).toBeLessThan(1000)
    }
  })
  it('linear: 4000 inline writers and readers are decided within 1 s', () => {
    const c = Array.from({ length: 4000 }, () => `python3 -c 'print("${L}")'; cat n.txt`).join('; ')
    const t0 = Date.now()
    launchctlStdinNotData(c)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})

// Viktor 64964 (round 2): cp and xxd write their target operand; the size cap; the quadratic scans made linear
describe('INLINEWRITER1212 round 2: operand writers, the size cap, linear scans', () => {
  const OP_DENY: Record<string, string> = {
    'printf | cp /dev/stdin Makefile; make (Viktor wit4 op-cp-stdin)': `printf 'all:\\n\\t${L}\\n' | cp /dev/stdin Makefile; make`,
    'cp <(printf ...) Makefile; make (Viktor wit4 op-cp-procsub)': `cp <(printf 'all:\\n\\t${L}\\n') Makefile; make`,
    'cp <(printf ...) package.json; npm test': `cp <(printf '{"scripts":{"test":"${L}"}}') package.json; npm test`,
    'cp <(printf ...) run.sh; sh run.sh': `cp <(printf '${L}\\n') run.sh; sh run.sh`,
    'cp <(printf ...) .git/hooks/pre-commit; git commit': `cp <(printf '#!/bin/sh\\n${L}\\n') .git/hooks/pre-commit; git commit -qm x`,
    'cp <(printf ...) "$F"; make (the name in a variable)': `F=Makefile; cp <(printf 'all:\\n\\t${L}\\n') "$F"; make`,
    'printf | xxd - Makefile; make (xxd writes its out operand)': `printf '%s' '${L}' | xxd -c 256 - Makefile; make`,
    'xxd <(printf ...) Makefile; make (allowed on 9b50f1f5)': `xxd <(printf 'all:\\n\\t${L}\\n') Makefile; make`,
    'cp <(printf ...) justfile; just (allowed on 9b50f1f5)': `cp <(printf 'default:\\n\\t${L}\\n') justfile; just`,
    'printf | cp /dev/stdin package.json; npm test (allowed on 9b50f1f5)': `printf '{"scripts":{"test":"${L}"}}' | cp /dev/stdin package.json; npm test`,
  }
  for (const [name, c] of Object.entries(OP_DENY)) it(`deny: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(true))
  it('allow: cp naming the word only in a file name, then an inert reader', () => {
    expect(deny(`cp src/__tests__/self-pace-launchctl-spellings.test.ts /tmp/t.ts; wc -l /tmp/t.ts`)).toBe(false)
  })
  it('allow: cp without the word next to make', () => {
    expect(deny(`cp a.txt b.txt; make -n`)).toBe(false)
  })
  it('the size cap: a command naming launchctl over 64 KB is a deny, without it a long command is not', () => {
    expect(deny(`echo '${L}' # ${'A'.repeat(70_000)}`)).toBe(true)
    expect(deny(`echo hi # ${'A'.repeat(70_000)}`)).toBe(false)
    expect(deny(`${' '.repeat(200_000)}echo '${L}'${' '.repeat(200_000)}`)).toBe(false) // blanks at the ends do not count
  })
  it('linear: 256 KB of nested subshells or empty separators, with or without launchctl, within 1 s each', () => {
    const n = 256 * 1024
    for (const c of [`echo '${L}' > M; ${'('.repeat(n / 2)}true${')'.repeat(n / 2)}`, `echo hi > M; ${'('.repeat(n / 2)}true${')'.repeat(n / 2)}`,
      `echo '${L}' > M${';'.repeat(n)} make`, `echo hi > M${';'.repeat(n)} crontab -l`]) {
      const t0 = Date.now()
      gateDecision('Bash', { command: c }, who('kernel'))
      expect(Date.now() - t0, `${c.slice(0, 30)} ${c.length}`).toBeLessThan(1000)
    }
  })
  it('linear: a 60 KB word with no separator (Viktor 64964 pad), under the cap, within 1 s', () => {
    const c = `python3 -c 'x="${'A'.repeat(60_000)}"; open("Makefile","w").write("all:\\n\\t${L}\\n")'; make`
    const t0 = Date.now()
    expect(deny(c)).toBe(true)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})

// EMITRECV1213 (Viktor 64969, card bf5dfd25): the text handed on without a file write, by a pipe, a process
// substitution or an fd, to a consumer that is not a data owner
describe('EMITRECV1213: a command naming launchctl hands its text to a consumer without a file write', () => {
  const LW = L.split(' ')[0]
  const MK = `all:\\n\\t${L}\\n`
  const RECV_DENY: Record<string, string> = {
    'printf | make -f - (Viktor truth-ln)': `printf '${MK}' | make -f -`,
    'printf | make -f /dev/stdin': `printf '${MK}' | make -f /dev/stdin`,
    'make -f - < <(printf ...)': `make -f - < <(printf '${MK}')`,
    'make -f <(printf ...)': `make -f <(printf '${MK}')`,
    'make --file=<(printf ...)': `make --file=<(printf '${MK}')`,
    'make -f /dev/fd/3 3< <(printf ...)': `make -f /dev/fd/3 3< <(printf '${MK}')`,
    'ln -sf /dev/fd/3 Makefile; make 3< <(printf ...)': `ln -sf /dev/fd/3 Makefile; make 3< <(printf '${MK}')`,
    'a group\'s output: { printf; } | make -f -': `{ printf '${MK}'; } | make -f -`,
    'a subshell\'s output: ( printf ) | make -f -': `( printf '${MK}' ) | make -f -`,
    'a loop\'s output: for ...; do printf; done | make -f -': `for i in 1; do printf '${MK}'; done | make -f -`,
    'down the pipeline: printf | cat | make -f -': `printf '${MK}' | cat | make -f -`,
    'any emitter, not only echo/printf: jq -rn | make -f -': `jq -rn '"${MK}"' | make -f -`,
    'any emitter: date +FORMAT | make -f -': `date '+${MK}' | make -f -`,
    'a substitution in the emitter: echo "$(printf)" | make -f -': `echo "$(printf '${MK}')" | make -f -`,
    'a data host, then a pipe: cat <(printf) | make -f -': `cat <(printf '${MK}') | make -f -`,
    'printf | just --justfile /dev/stdin': `printf 'default:\\n\\t${L}\\n' | just --justfile /dev/stdin`,
    'with the word in the call, a >(...) receiver must be a data owner (fail-closed: other rules deny the direct forms)': `echo hi > >(make -f -); printf '${LW} print' | wc -c`,
    'read is not a consumer (zsh runs it in the shell, the variable reaches an eval)': `printf '${L}' | read x; eval "$x"`,
    'sort is not a consumer (--compress-program runs a program)': `printf '${L}' | sort --compress-program=sh -S 1 -T /tmp`,
    'a writer fed the text, then a runner (INLINEWRITER1212): cp <(printf ...) Makefile; make': `cp <(printf '${MK}') Makefile; make`,
    'a source inside >(...) (fail-closed, as hostsAreData for a heredoc body): echo x > >(printf ... | wc -c)': `echo x > >(printf '${L}' | wc -c)`,
    'a substitution host that is not data: n=$(grep -n ... f | head -1) (fail-closed, as for a heredoc body)': `n=$(grep -n '${LW}' f | head -1)`,
  }
  for (const [name, c] of Object.entries(RECV_DENY)) it(`deny: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(true))
  const RECV_ALLOW: Record<string, string> = {
    'echo ... list | grep x (Viktor control)': `echo '${LW} list' | grep x`,
    'cat <(printf ...) (Viktor control)': `cat <(printf '${LW} list')`,
    'printf ... | wc -c': `printf '${LW} print' | wc -c`,
    'grep -rn ... scripts | head': `grep -rn '${LW}' scripts | head -5`,
    'the word in a file name after a substitution (E1)': `npx vitest run $(cat t.txt) src/__tests__/self-pace-${LW}-spellings.test.ts > /tmp/x.log 2>&1`,
    'the read subcommand itself as the source: ... list | grep': `${LW} list | grep com.x`,
    'a recipe without the word: printf | make -f -': `printf 'all:\\n\\techo hi\\n' | make -f -`,
    'a source does not reach past the end of its pipeline: printf ... | wc -c; echo all: | make -n -f -': `printf '${LW} print' | wc -c; echo 'all:' | make -n -f -`,
    'a writer fed the text, nothing run after it (INLINEWRITER1212 judges a writer): cp <(printf ...) Makefile; cat Makefile': `cp <(printf '${MK}') Makefile; cat Makefile`,
    'a writer on the pipe, nothing run after it: printf ... | uniq - out.txt; wc -l out.txt': `printf '${MK}' | uniq - out.txt; wc -l out.txt`,
    'man ... 2>/dev/null | col -b -l 64 | head (the E1 form)': `man ${LW} 2>/dev/null | col -b -l 64 | grep -n user | head -60`,
  }
  for (const [name, c] of Object.entries(RECV_ALLOW)) it(`allow: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(false))
  it('linear: 1500 emitters piped into 1500 data receivers (about 52 KB, under the size cap) within 1 s', () => {
    const c = Array.from({ length: 1500 }, () => `printf '${LW} print' | wc -c`).join('; ')
    const t0 = Date.now()
    expect(deny(c)).toBe(false)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})

// COMPOUNDRECV1213 (Viktor 64982, 64990): a compound pipe receiver hands the stdin to every command inside it, its
// word lists and conditions included: the text handed to one is a deny (fail-closed)
describe('COMPOUNDRECV1213: the text handed to a compound pipe receiver is a deny', () => {
  const MK = `all:\\n\\t${L}\\n`
  const HD = `cat <<'EOF'\nall:\n\t${L}\nEOF`
  const GRP_DENY: Record<string, string> = {
    '| { true; make -f -; } (Viktor truth-grp)': `printf '${MK}' | { true; make -f -; }`,
    '| ( true; make -f - )': `printf '${MK}' | ( true; make -f - )`,
    '| { head -c 0; make -f -; }': `printf '${MK}' | { head -c 0; make -f -; }`,
    '| { cat >/dev/null <&3; make -f -; } 3</dev/null': `printf '${MK}' | { cat >/dev/null <&3; make -f -; } 3</dev/null`,
    '| { ln -sf /dev/stdin Makefile; make; }': `printf '${MK}' | { ln -sf /dev/stdin Makefile; make; }`,
    '| while true; do make -f -; break; done': `printf '${MK}' | while true; do make -f -; break; done`,
    '| until false; do make -f -; break; done': `printf '${MK}' | until false; do make -f -; break; done`,
    '| for i in 1; do make -f -; done': `printf '${MK}' | for i in 1; do make -f -; done`,
    '| if true; then make -f -; fi': `printf '${MK}' | if true; then make -f -; fi`,
    '| if false; then :; else make -f -; fi': `printf '${MK}' | if false; then :; else make -f -; fi`,
    'nested: | { { true; }; make -f -; }': `printf '${MK}' | { { true; }; make -f -; }`,
    'a substitution inside does not close it early: | { echo $(true); make -f -; }': `printf '${MK}' | { echo $(true); make -f -; }`,
    'a writer inside, then a runner after it: | { true; cp /dev/stdin Makefile; }; make': `printf '${MK}' | { true; cp /dev/stdin Makefile; }; make`,
    'never closed: | { true; make -f -': `printf '${MK}' | { true; make -f -`,
    'never closed, data readers only: | { head -1': `printf '${MK}' | { head -1`,
    'jq as the source: jq -rn | { true; make -f -; }': `jq -rn '"${MK}"' | { true; make -f -; }`,
    'heredoc carrier: cat <<EOF | { true; make -f -; }': `${HD.replace("<<'EOF'", "<<'EOF' | { true; make -f -; }")}`,
    'heredoc carrier: cat <<EOF | ( true; make -f - )': `${HD.replace("<<'EOF'", "<<'EOF' | ( true; make -f - )")}`,
    'heredoc carrier: cat <<EOF | while true; do make -f -; break; done': `${HD.replace("<<'EOF'", "<<'EOF' | while true; do make -f -; break; done")}`,
    'heredoc carrier: cat <<EOF | if true; then make -f -; fi': `${HD.replace("<<'EOF'", "<<'EOF' | if true; then make -f -; fi")}`,
    'heredoc carrier, a substitution inside: cat <<EOF | { echo $(true); make -f -; }': `${HD.replace("<<'EOF'", "<<'EOF' | { echo $(true); make -f -; }")}`,
    // Viktor 64990: the glued subshell, a writer inside the compound, the word lists, and the heredoc for-list regression
    'glued subshell first: | { (true); make -f -; }': `printf '${MK}' | { (true); make -f -; }`,
    'glued subshell, spaced separators: | { (true) ; make -f - ; }': `printf '${MK}' | { (true) ; make -f - ; }`,
    'spaced subshell: | { ( true ); make -f -; }': `printf '${MK}' | { ( true ); make -f -; }`,
    'subshell in a subshell: | ( (true); make -f - )': `printf '${MK}' | ( (true); make -f - )`,
    'a glued receiver: |(true; make -f -)': `printf '${MK}' |(true; make -f -)`,
    'a glued group receiver: |{ true; make -f -; }': `printf '${MK}' |{ true; make -f -; }`,
    'a subshell inside: | { true; (make -f -); }': `printf '${MK}' | { true; (make -f -); }`,
    '! before the group: | ! { true; make -f -; }': `printf '${MK}' | ! { true; make -f -; }`,
    'time before the subshell: | time ( true; make -f - )': `printf '${MK}' | time ( true; make -f - )`,
    'an arithmetic opener: | (( 1 )) && make -f -': `printf '${MK}' | (( 1 )) && make -f -`,
    'select: | select x in a; do make -f -; break; done': `printf '${MK}' | select x in a; do make -f -; break; done`,
    'case: | case x in x) make -f - ;; esac': `printf '${MK}' | case x in x) make -f - ;; esac`,
    'case, (x) pattern: | case x in (x) make -f - ;; esac': `printf '${MK}' | case x in (x) make -f - ;; esac`,
    'zsh repeat: | repeat 1 do make -f -; done': `printf '${MK}' | repeat 1 do make -f -; done`,
    'zsh foreach: | foreach x (a) make -f -; end': `printf '${MK}' | foreach x (a) make -f -; end`,
    'a writer in the group, make after it: | { true; cat >Makefile; }; make': `printf '${MK}' | { true; cat >Makefile; }; make`,
    'a writer first in the group: | { cat >Makefile; }; make': `printf '${MK}' | { cat >Makefile; }; make`,
    'a writer, make inside: | { true; cat >Makefile; make; }': `printf '${MK}' | { true; cat >Makefile; make; }`,
    'tee in the group: | { true; tee Makefile >/dev/null; }; make': `printf '${MK}' | { true; tee Makefile >/dev/null; }; make`,
    'sort -o in the group: | { true; sort -o Makefile; }; make -f Makefile': `printf '${MK}' | { true; sort -o Makefile; }; make -f Makefile`,
    'dd of= in the group: | { true; dd of=Makefile; }; make': `printf '${MK}' | { true; dd of=Makefile; }; make`,
    'mv in the group: | { cat >f; mv f Makefile; }; make': `printf '${MK}' | { cat >f; mv f Makefile; }; make`,
    '>> in the group: | { true; cat >>Makefile; }; make': `printf '${MK}' | { true; cat >>Makefile; }; make`,
    '>| in the group: | { true; cat >|Makefile; }; make': `printf '${MK}' | { true; cat >|Makefile; }; make`,
    'a writer in the group, source after it: | { true; cat >f.sh; }; source f.sh': `printf '${L}' | { true; cat >f.sh; }; source f.sh`,
    'a writer in a subshell: | ( true; cat >Makefile ); make': `printf '${MK}' | ( true; cat >Makefile ); make`,
    'the for word list writes: | for x in $(cat >Makefile); do :; done; make': `printf '${MK}' | for x in $(cat >Makefile); do :; done; make`,
    'the for word list runs: | for x in $(make -f -); do :; done': `printf '${MK}' | for x in $(make -f -); do :; done`,
    'the case word runs: | case $(make -f -) in *) ;; esac': `printf '${MK}' | case $(make -f -) in *) ;; esac`,
    'the while condition runs: | while make -f -; do break; done': `printf '${MK}' | while make -f -; do break; done`,
    'the if condition runs: | if make -f -; then :; fi': `printf '${MK}' | if make -f -; then :; fi`,
    'heredoc carrier, the for word list writes (the 62cc8e5e regression)': `${HD.replace("<<'EOF'", "<<'EOF' | for x in $(cat >Makefile); do :; done; make")}`,
    'heredoc carrier, a glued subshell: { (true); make -f -; }': `${HD.replace("<<'EOF'", "<<'EOF' | { (true); make -f -; }")}`,
    'heredoc carrier, a writer in the group: { true; cat >Makefile; }; make': `${HD.replace("<<'EOF'", "<<'EOF' | { true; cat >Makefile; }; make")}`,
    'heredoc carrier, tee in a subshell: ( true; tee Makefile >/dev/null ); make': `${HD.replace("<<'EOF'", "<<'EOF' | ( true; tee Makefile >/dev/null ); make")}`,
    'heredoc carrier, case: case x in x) make -f - ;; esac': `${HD.replace("<<'EOF'", "<<'EOF' | case x in x) make -f - ;; esac")}`,
    'zsh: a redirection before the group: | <&0 { true; make -f -; }': `printf '${MK}' | <&0 { true; make -f -; }`,
    'zsh: | 2>/dev/null { true; make -f -; }': `printf '${MK}' | 2>/dev/null { true; make -f -; }`,
    'heredoc carrier, zsh: <&0 { true; make -f -; }': `${HD.replace("<<'EOF'", "<<'EOF' | <&0 { true; make -f -; }")}`,
    'fail-closed, a compound of data readers: | { head -1; wc -c; }': `printf '${L.split(' ')[0]} print' | { head -1; wc -c; }`,
    'fail-closed, a for loop of data readers: | for i in 1; do head -1; done': `printf '${L.split(' ')[0]} print' | for i in 1; do head -1; done`,
  }
  for (const [name, c] of Object.entries(GRP_DENY)) it(`deny: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(true))
  const GRP_ALLOW: Record<string, string> = {
    'printf ... | grep -c all (Viktor control)': `printf '${MK}' | grep -c all`,
    'printf ... | true && make -f - (make does not take the pipe; Viktor control)': `printf '${MK}' | true && make -f -`,
    'a compound without the word: printf x | { true; make -f -; }': `printf 'all:\\n\\techo hi\\n' | { true; make -f -; }`,
    'a compound after the pipeline, no receiver: printf ... print | grep x; { true; make -n; }': `printf '${L.split(' ')[0]} print' | grep x; { true; make -n; }`,
    'a compound after &&: printf ... print | head -1 && ( true )': `printf '${L.split(' ')[0]} print' | head -1 && ( true )`,
    'a compound as the source: { printf ... print; } | grep -c x': `{ printf '${L.split(' ')[0]} print'; } | grep -c x`,
  }
  for (const [name, c] of Object.entries(GRP_ALLOW)) it(`allow: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(false))
  it('linear: a heredoc carrier piped into 4000 nested compound receivers (about 44 KB, under the size cap) within 1 s', () => {
    const c = `cat <<'EOF'` + ' | { cat'.repeat(4000) + '; }'.repeat(4000) + `\n${L}\nEOF`
    const t0 = Date.now()
    expect(deny(c)).toBe(true)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
  it('linear: emitted text piped into 5500 nested compound receivers (about 60 KB, under the size cap) within 1 s', () => {
    const c = `printf '${L.split(' ')[0]} print' |` + ' { cat |'.repeat(5500) + ' cat' + '; }'.repeat(5500)
    const t0 = Date.now()
    expect(deny(c)).toBe(true)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
  it('linear: a 60 KB run of ! and time prefixes before a group within 1 s', () => {
    const c = `printf '${MK}' | ` + '! time '.repeat(7000) + '{ true; make -f -; }'
    const t0 = Date.now()
    expect(deny(c)).toBe(true)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})

// PIPENL1213 (round 3, found beside Viktor 64990, on main too): a pipe continues over a newline, so the next line's
// command is the receiver; truth: work/spg-mkps-bf5d/truth-r3.sh, harmless recipe, bash and zsh: RAN
describe('PIPENL1213: a pipe continued over a newline hands the text to the next line', () => {
  const MK = `all:\\n\\t${L}\\n`
  const HDN = (after: string) => `cat <<'EOF' |\nall:\n\t${L}\nEOF\n${after}`
  const DENY: Record<string, string> = {
    'printf ... |<nl>make -f -': `printf '${MK}' |\nmake -f -`,
    'printf ... | cat |<nl>make -f -': `printf '${MK}' | cat |\nmake -f -`,
    'printf ... |<nl>{ true; make -f -; }': `printf '${MK}' |\n{ true; make -f -; }`,
    'printf ... | # comment<nl>make -f -': `printf '${MK}' | # c\nmake -f -`,
    'printf ... |<crlf>make -f -': `printf '${MK}' |\r\nmake -f -`,
    'printf ... | <blank lines> make -f -': `printf '${MK}' |  \n\n  \nmake -f -`,
    'printf ... |&<nl>make -f -': `printf '${MK}' |&\nmake -f -`,
    'heredoc carrier |<nl>body<nl>EOF<nl>make -f -': HDN('make -f -'),
    'heredoc carrier |<nl>body<nl>EOF<nl>{ true; make -f -; }': HDN('{ true; make -f -; }'),
    'a heredoc marker named like a data tool: cat <<cat |<nl>body<nl>cat<nl>make -f -': `cat <<cat |\nall:\n\t${L}\ncat\nmake -f -`,
  }
  for (const [name, c] of Object.entries(DENY)) it(`deny: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(true))
  const ALLOW: Record<string, string> = {
    'printf ... |<nl>grep -c all': `printf '${MK}' |\ngrep -c all`,
    'printf ... ||<nl>make -f - (make takes no stdin)': `printf '${MK}' ||\nmake -n`,
    'a quoted | before a newline is no pipe: printf "a|<nl>b" ... print': `printf 'a|\nb ${L.split(' ')[0]} print'\ngrep -c x f`,
    'heredoc carrier |<nl>body<nl>EOF<nl>wc -l': HDN('wc -l'),
    'a group inside the body runs nothing (no receiver: a syntax error, truth: no)': `cat <<'EOF' |\n{ true; make -f -; }\nall:\n\t${L}\nEOF`,
  }
  for (const [name, c] of Object.entries(ALLOW)) it(`allow: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(false))
  it('linear: 60 KB of pipes and newlines within 1 s', () => {
    const c = `printf '${L.split(' ')[0]} print'` + ' |\n'.repeat(20000) + 'wc -l'
    const t0 = Date.now()
    deny(c)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})

// INLINEKNOWN1213 and HSGLUED1213 (round 3, a code-blind probe beside Viktor 64990, on main too; truth: RAN in bash and
// zsh): xargs counted as "inline code" took the text, and a here-string glued to <<< fed a shell its code
describe('INLINEKNOWN1213 / HSGLUED1213: xargs is no inline-code consumer, a glued here-string feeds its shell', () => {
  const W = L.split(' ')[0]
  const DENY: Record<string, string> = {
    'printf ... | xargs -I{} env {} kickstart': `printf '${W}\\n' | xargs -I{} env {} kickstart -k gui/501/x`,
    'printf ... | xargs -I{} env {} print': `printf '${W}\\n' | xargs -I{} env {} print`,
    'heredoc carrier | xargs -I{} env {} print': `cat <<'EOF' | xargs -I{} env {} print\n${W}\nEOF`,
    'heredoc carrier | xargs env (open on main)': `cat <<'EOF' | xargs env\n${L}\nEOF`,
    'heredoc carrier | xargs echo (xargs runs a program; fail-closed)': `cat <<'EOF' | xargs echo\n${W} print\nEOF`,
    "bash <<<'...'": `bash <<<'${L}'`,
    'bash <<<"..."': `bash <<<"${L}"`,
    "sh<<<'...'": `sh<<<'${L}'`,
    "zsh <<<'...'": `zsh <<<'${L}'`,
    "bash -s <<<'...'": `bash -s <<<'${L}'`,
    "source /dev/stdin <<<'...'": `source /dev/stdin <<<'${L}'`,
    'sh <<<word': `sh <<<${W}`,
  }
  for (const [name, c] of Object.entries(DENY)) it(`deny: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(true))
  const ALLOW: Record<string, string> = {
    "cat <<<'... print'": `cat <<<'${W} print'`,
    "grep -c x <<<'... print'": `grep -c x <<<'${W} print'`,
    "a spaced here-string to a shell, a read-only subcommand (the word check judges it; Viktor INFO row): bash <<< '... print gui/501'": `bash <<< '${W} print gui/501'`,
    'printf ... print | python3 -c (known inline code; STDINCONSUMER1212 judges it)': `printf '${W} print' | python3 -c 'import sys; print(len(sys.stdin.read()))'`,
    "a glued here-string to known inline code (STDINCONSUMER1212 judges it): python3 -c '...' <<<'...'": `python3 -c 'import sys; print(len(sys.stdin.read()))' <<<'${L}'`,
    "sh -c 'wc -c' <<<'... print'": `sh -c 'wc -c' <<<'${W} print'`,
  }
  for (const [name, c] of Object.entries(ALLOW)) it(`allow: ${name}`, () => expect(deny(c), JSON.stringify(c)).toBe(false))
})
