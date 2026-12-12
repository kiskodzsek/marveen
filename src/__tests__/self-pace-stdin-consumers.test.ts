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
  'a card tool run directly': `tools/card-comment.sh 5de01ebf - <<'C'\nre: ${L}\nC`,
  'Viktor\'s stamped sender reading a written file': `cat > m.txt <<'EOF'${SB}\ntools/send-stamped.sh kernel m.txt`,
  'a written file read by a msg tool on stdin': `cat > /tmp/m.txt <<'M'\nre ${L}\nM\nbash tools/kernel-msg.sh viktor - < /tmp/m.txt`,
  'a written file then git add': `cat > notes.md <<'EOF'${SB}\ngit add notes.md`,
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
  it('a written file run by node or vitest in the same command', () => {
    expect(deny(`cat > p.mjs <<'EOF'\nconsole.log("${L}")\nEOF\nnode p.mjs`)).toBe(true)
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
