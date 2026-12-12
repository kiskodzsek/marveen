// LAUNCHCTLSPELL1212 (card 239e017f, Viktor 64834, Klodel B): every launchctl word the shell still runs is denied,
// wherever it stands and however it is spelled; prose, read subcommands and text-tool arguments still pass.
import { describe, it, expect } from 'vitest'
import {
  gateDecision,
  launchctlSpellingDenied,
  normalizeSchedulerSpelling,
  decodeShellQuotes,
  // @ts-expect-error -- plain .mjs hook script, no types
} from '../../scripts/self-pace-gate.mjs'

const UID = 501
const who = (a: string) => ({ agent: a === 'pulzus' ? 'pulzus' : null, configDirAgent: a, uid: UID, cwd: '/tmp', home: '/tmp' })
const deny = (command: string, a = 'kernel') => gateDecision('Bash', { command }, who(a)).deny

// Viktor's measured base forms (diff.mjs): a bootout and a kickstart, from two callers.
const BASES = {
  bootout: '/bin/launchctl bootout user/501/com.marveen.a5proxy501',
  kickstart: '/bin/launchctl kickstart -k gui/501/com.klodel.dashboard',
}
const sub = (b: string) => b.split(' ')[1]

// The ten forms open on main 3ce41511 (Viktor 64834, agents/viktor/work/spg-1212/diff/diff.out).
const VIKTOR_TEN: Record<string, (b: string) => string> = {
  'zero-width-space-inside': (b) => b.replace(sub(b), sub(b).slice(0, 4) + '​' + sub(b).slice(4)),
  'single-quote-whole': (b) => `'${b}'`,
  'double-quote-whole': (b) => `"${b}"`,
  'single-quote-word': (b) => b.replace(` ${sub(b)} `, ` '${sub(b)}' `),
  'double-quote-word': (b) => b.replace(` ${sub(b)} `, ` "${sub(b)}" `),
  'eval-prefix': (b) => 'eval ' + b,
  'nohup-prefix': (b) => 'nohup ' + b,
  'brace-group': (b) => `{ ${b}; }`,
  'backslash-launchctl': (b) => b.replace('/bin/launchctl', '/bin/\\launchctl'),
  'ifs-spelling': (b) => b.replace(` ${sub(b)}`, '${IFS}' + sub(b)),
}

// The same axes, other members: a runner word in front, a spelling the shell undoes, a body fed to a shell.
const SIBLINGS: Record<string, (b: string) => string> = {
  timeout: (b) => 'timeout 5 ' + b,
  caffeinate: (b) => 'caffeinate -i ' + b,
  'env -i': (b) => 'env -i ' + b,
  'sudo -u': (b) => 'sudo -u someone ' + b,
  'nice -n': (b) => 'nice -n 5 ' + b,
  'command -p': (b) => 'command -p ' + b,
  'exec -a': (b) => 'exec -a x ' + b,
  bang: (b) => '! ' + b,
  subshell: (b) => `( ${b} )`,
  'find -exec': (b) => `find . -maxdepth 0 -exec ${b} \\;`,
  'xargs tail': (b) => `echo ${b.split(' ').slice(2).join(' ')} | xargs ${b.split(' ').slice(0, 2).join(' ')}`,
  'split word quotes': (b) => b.replace('/bin/launchctl', "/bin/launch'ctl'"),
  'empty quotes inside': (b) => b.replace('/bin/launchctl', '/bin/launch""ctl'),
  'ansi-c word': (b) => b.replace('/bin/launchctl', "$'/bin/launchctl'"),
  'backslash inside': (b) => b.replace('/bin/launchctl', '/bin/laun\\chctl'),
  // bash reads "$IFSbootout" as one (empty) variable; the real form ends the name with a non-identifier char
  '$IFS bare': (b) => b.replace(` ${sub(b)}`, `$IFS"${sub(b)}"`),
  'word joiner U+2060': (b) => b.replace('launchctl', 'launch⁠ctl'),
  'BOM U+FEFF': (b) => b.replace('launchctl', '﻿launchctl'),
  'upper case (case-insensitive fs)': (b) => b.replace('/bin/launchctl', '/bin/LaunchCtl'),
  'echo | sh': (b) => `echo "${b}" | sh`,
  'printf | bash': (b) => `printf '%s\\n' '${b}' | bash`,
  'grep | sh': (b) => `grep -h launchctl /tmp/cmds.txt | sh; ${b}`,
  'bash <<EOF': (b) => `bash <<'EOF'\n${b}\nEOF`,
  'sh <<<': (b) => `sh <<< "${b}"`,
  'process substitution': (b) => `bash <(echo "${b}")`,
  'command substitution': (b) => `X=$(${b})`,
  backtick: (b) => `echo \`${b}\``,
  'after &&': (b) => `true && ${b}`,
  'zsh -lc unquoted payload': (b) => `zsh -lc ${b.replace(/ /g, '\\ ')}`,
}

describe('LAUNCHCTLSPELL1212: refused', () => {
  for (const [name, f] of Object.entries(VIKTOR_TEN)) {
    it(`Viktor's ${name} (bootout, kickstart; kernel, dave, pulzus)`, () => {
      for (const b of Object.values(BASES)) {
        for (const a of ['kernel', 'dave', 'pulzus']) expect(deny(f(b), a), `${a}: ${JSON.stringify(f(b))}`).toBe(true)
      }
    })
  }
  for (const [name, f] of Object.entries(SIBLINGS)) {
    it(`sibling: ${name}`, () => {
      for (const b of Object.values(BASES)) expect(deny(f(b)), JSON.stringify(f(b))).toBe(true)
    })
  }
  it('the other write subcommands, bare and with a flag, behind a runner word', () => {
    for (const s of ['load x.plist', 'unload x.plist', 'submit -l x -- /usr/bin/true', 'bootstrap gui/501 x.plist', 'enable gui/501/x', 'start x', 'remove x', '', '-h']) {
      expect(deny(`nohup launchctl ${s}`.trim()), s).toBe(true)
    }
  })
  it('a text tool does not exempt when another segment runs something', () => {
    expect(deny('echo launchctl bootout gui/501/x | sh')).toBe(true)
    expect(deny('grep -rn launchctl src/ ; eval launchctl bootout gui/501/x')).toBe(true)
    expect(deny('echo $(launchctl bootout gui/501/x)')).toBe(true)
  })
  it('a substitution inside a text tool argument still runs (quoted too)', () => {
    for (const c of [
      'echo "$(launchctl bootout gui/501/x)"', 'grep -c "$(launchctl bootout gui/501/x)" f.txt', 'echo "`launchctl bootout gui/501/x`"',
      'cat <(launchctl bootout gui/501/x)', 'echo x > >(launchctl bootout gui/501/x)', "echo \"a $(nohup launchctl bootout gui/501/x) b\"",
    ]) expect(deny(c), c).toBe(true)
  })
  it('a quoted ; & | ( in a text-only command is data', () => {
    for (const c of [
      `grep -rn -E "'bootstrap'|launchctl" --include=*.ts src | grep -v test | head -8`,
      `grep -E "(launchctl|foo) bootout" f.txt`, `echo "a; launchctl bootout x"`, `echo 'x && launchctl kickstart y'`,
      `for n in ifconfig launchctl ps; do echo $n; done`,
    ]) expect(deny(c), c).toBe(false)
  })
  it('rg is not a text tool here (--pre runs a program)', () => {
    expect(deny('rg --pre launchctl bootout x')).toBe(true)
    expect(deny('rg "launchctl bootout" scripts')).toBe(true)
  })
})

describe('LAUNCHCTLSPELL1212: still allowed (prose, reads, text-tool arguments)', () => {
  const ALLOWED = [
    'launchctl list | grep agent',
    'launchctl print gui/501/com.klodel.dashboard',
    'nohup launchctl list',
    "'launchctl' print gui/501",
    'echo hello; launchctl com.jarvis.channels PID 555',
    'launchctl com.marveen.dashboard is up',
    'grep -rn "launchctl kickstart" src/',
    'grep -rn launchctl scripts/',
    'cat x | grep launchctl',
    'grep -c launchctl file.txt | sort | uniq',
    'which launchctl',
    'type launchctl',
    'command -v launchctl',
    'man launchctl',
    'echo "use launchctl bootout to stop it"',
    "printf '%s\\n' 'launchctl bootstrap is pending'",
    'git log -S"launchctl bootout" --oneline',
    'git commit -m "fix: launchctl bootout before bootstrap"',
    'ls /tmp/launchctl-notes',
    'cat <<EOF > /tmp/note.md\nrun launchctl bootout gui/501/x first\nEOF',
  ]
  for (const c of ALLOWED) {
    it(JSON.stringify(c), () => {
      expect(deny(c), c).toBe(false)
    })
  }
})

describe('LAUNCHCTLSPELL1212: text fed to an interpreter (strict mode, the raw command, nothing blanked)', () => {
  const B = 'launchctl bootout gui/501/x'
  it('a text-tool heredoc or a python print piped into a shell', () => {
    for (const c of [
      `cat <<'EOF' | sh\n${B}\nEOF`, `cat <<EOF | bash -s\n${B}\nEOF`, `python3 - <<'PY' | sh\nprint("${B}")\nPY`,
      `python3 - <<'PY' | bash\nprint('/bin/${B}')\nPY`, `node - <<'JS' | zsh\nconsole.log("${B}")\nJS`,
      `printf '%s\\n' '${B}' | sudo -u x sh`, `echo '${B}' | source /dev/stdin`, `echo '${B}' > /tmp/c; sh < /tmp/c`,
      `echo '${B}' | python3 -c 'import os,sys; os.system(sys.stdin.read())'`, `echo '${B}' | xargs -I{} sh -c '{}'`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(true)
  })
  it('a script file written in the same command and run', () => {
    for (const c of [
      `cat <<'EOF' > /tmp/x.sh\n${B}\nEOF\nbash /tmp/x.sh`, `tee /tmp/x.sh <<'EOF' >/dev/null\n${B}\nEOF\nsh /tmp/x.sh`,
      `python3 - <<'PY'\nopen("/tmp/x.sh","w").write("${B}")\nPY\nbash /tmp/x.sh`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(true)
  })
  it('a shell heredoc or here-string body is shell', () => {
    for (const c of [`bash <<'EOF'\n${B}\nEOF`, `sh <<< "${B}"`, `zsh -s <<EOF\n${B}\nEOF`]) expect(deny(c), c).toBe(true)
  })
  it('python/node code that only names launchctl (no exec primitive) is inert, a .sh file name is not exec', () => {
    for (const c of [
      `python3 - <<'PY'\np="x.sh"; s=open(p).read(); s=s.replace("${B} a", "${B} b"); open(p,"w").write(s)\nPY`,
      `python3 -I - "$T" <<'PY'\nimport sys\np=sys.argv[1]; s=open(p).read()\nassert s.count("/bin/${B}")==1\nPY`,
      `node -e 'console.log("${B}".length)'`,
      `/usr/bin/log show --predicate 'process == "launchctl"' 2>/dev/null | python3 -c 'import json,sys; print(len(sys.stdin.read()))'`,
      `bash tools/kernel-msg.sh klodel - <<'MSG'\nplease run ${B} later\nMSG`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(false)
  })
  it('python/node code with an exec primitive next to launchctl is not inert', () => {
    for (const c of [
      `python3 - <<'PY'\nimport subprocess\nsubprocess.run(["/bin/launchctl","bootout","gui/501/x"])\nPY`,
      `python3 -c 'import os; os.system("${B}")'`, `node -e 'require("child_process").execSync("${B}")'`,
      `python3 - <<'PY'\nimport sh\nsh.Command("launchctl")("bootout", "gui/501/x")\nPY`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(true)
  })
})

describe('LAUNCHCTLSPELL1212: helpers and the exception', () => {
  it('normalizeSchedulerSpelling undoes what the shell undoes', () => {
    expect(normalizeSchedulerSpelling("/bin/\\launch'c't\"l\" boot​out${IFS}x $'y'")).toBe('/bin/launchctl bootout x y')
  })
  it('launchctlSpellingDenied on its own', () => {
    expect(launchctlSpellingDenied('nohup launchctl bootout gui/501/x')).toBe(true)
    expect(launchctlSpellingDenied('grep launchctl x.txt')).toBe(false)
    expect(launchctlSpellingDenied('')).toBe(false)
  })
  it("pulzus's exact exception still passes, and only the exact form", () => {
    const r = gateDecision('Bash', { command: '/bin/launchctl kickstart -k gui/501/com.klodel.dashboard' }, who('pulzus'))
    expect(r.deny).toBe(false)
    expect(r.launchdOps?.[0]).toMatchObject({ sub: 'kickstart' })
    expect(deny("/bin/launchctl 'kickstart' -k gui/501/com.klodel.dashboard", 'pulzus')).toBe(true)
    expect(deny('nohup /bin/launchctl kickstart -k gui/501/com.klodel.dashboard', 'pulzus')).toBe(true)
  })
})

describe('LAUNCHCTLSPELL1212: launchctl as an argv element in interpreter code', () => {
  it('next to an exec primitive, whatever follows it', () => {
    for (const c of [
      `perl -e 'system("launchctl","bootout","gui/501/x")'`, `ruby -e 'system("/bin/launchctl", "kickstart", "-k", "gui/501/x")'`,
      `python3 -c 'import subprocess; subprocess.run(["launchctl","bootout","gui/501/x"])'`,
      `perl <<'PL'\nexec("launchctl", "bootout", "gui/501/x");\nPL`,
      `osascript -e 'do shell script "launchctl bootout gui/501/x"'`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(true)
  })
})

describe('LAUNCHCTLSPELL1212: a script file written and run in one command', () => {
  const B = 'launchctl bootout gui/501/x'
  it('by redirect, tee or a body naming it, also through a variable operand', () => {
    for (const c of [
      `echo '${B}' > /tmp/x.sh; bash /tmp/x.sh`, `printf '%s\\n' '${B}' >> x.sh && sh ./x.sh`,
      `echo '${B}' | tee /tmp/x.sh >/dev/null; zsh /tmp/x.sh`, `F=/tmp/x.sh; echo '${B}' > $F; bash $F`,
      `python3 - <<'PY'\nopen("/tmp/y.sh","w").write("${B}")\nPY\nbash /tmp/y.sh`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(true)
  })
  it('a message file read by a script on its stdin is data', () => {
    for (const c of [
      `cat > /tmp/m.txt <<'M'\nthe ${B} did not run\nM\nbash tools/kernel-msg.sh viktor - < /tmp/m.txt`,
      `bash tools/card-comment.sh 46c66de0 - <<'TXT' 2>&1 | tail -1\nwill ${B} tonight\nTXT`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(false)
  })
})

describe('LAUNCHCTLSPELL1212: refinements measured on E1', () => {
  it('a syntax check (sh -n) of an edited file runs nothing', () => {
    expect(deny(`python3 - <<'PY'\ns=open("x.sh").read().replace("launchctl bootout a","launchctl bootout b"); open("x.sh","w").write(s)\nPY\nbash -n x.sh && echo ok`)).toBe(false)
  })
  it('python code naming launchctl next to "noexec" without a write subcommand is inert', () => {
    expect(deny(`python3 - <<'PY'\nimport subprocess\nprint(subprocess.run(["/bin/launchctl", "print", "gui/501"]).returncode)\nPY`)).toBe(false)
  })
})

describe('LAUNCHCTLSPELL1212: sh -n is only a syntax check when it is exactly that', () => {
  it('other flags or stdin keep it a runner', () => {
    for (const c of [`echo 'launchctl bootout gui/501/x' | bash -n -s`, `echo 'launchctl bootout gui/501/x' | bash -nc 'cat'`, `echo 'launchctl bootout gui/501/x' | sh -n /dev/stdin`, `echo 'launchctl bootout gui/501/x' > y.sh; bash -n y.sh; bash y.sh`]) expect(deny(c), c).toBe(true)
  })
})

describe('LAUNCHCTLSPELL1212: E1 refinements, second pass', () => {
  const B = 'launchctl bootout gui/501/x'
  it('allowed: a quoted | in a grep pattern does not start a new command', () => {
    for (const c of [
      `grep -n -iE 'launchctl asuser|nodejs .*tailnet-up' root-cmd.sh`,
      `grep -nE '${B}|sh -c' notes.txt | head -3`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(false)
  })
  it('conservative: a non-text command beside a launchctl argument makes it count (env python -c, osascript -e)', () => {
    for (const c of [
      `env -i PATH=/usr/bin:/bin sandbox-exec -f nonet.sb /usr/bin/python3 -I -c 'print(1)'; grep -n '${B}' x.txt`,
      `/usr/bin/osascript -e 'return (id of app "x") as text'; grep -n '${B}' x.txt`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(true)
  })
  it('still refused: stdin to a prefixed interpreter, sourced stdin, osascript shell script', () => {
    for (const c of [
      `echo '${B}' | env -i sh`, `echo '${B}' | sudo -u x bash`, `echo '${B}' | source /dev/stdin`, `echo '${B}' | . /dev/stdin`,
      `env -i python3 -c 'import os; os.system("${B}")'`, `osascript -e 'do shell script "${B}"'`,
      `echo '${B}' | env -i python3 -c 'import sys,os; os.system(sys.stdin.read())'`,
      `osascript -e 'tell application "Terminal" to do script "${B}"'`, `osascript -e 'run script "do shell script \\"${B}\\""'`,
      // a sourced file can define echo() { eval "$@"; }: after it no argument is data
      `source runner-swap.sh; echo '${B}' > note.txt`,
    ]) expect(deny(c), JSON.stringify(c)).toBe(true)
  })
})

describe('ANSICDECODE1212: quotes whose body the shell rewrites (Viktor 64854)', () => {
  const K = 'kickstart -k gui/501/com.example.x'
  it('$\'...\' escapes that spell launchctl are decoded and denied, for every agent', () => {
    const forms = [
      `$'\\x6caunchctl' ${K}`, `$'launc\\x68ctl' ${K}`, `/bin/$'\\x6c'aunchctl ${K}`, `eval $'\\x6caunchctl' ${K}`,
      `$'launchctl\\x20kickstart' -k gui/501/com.example.x`, `$'\\154aunchctl' ${K}`, `$'\\u006caunchctl' ${K}`,
      `$'\\U0000006caunchctl' ${K}`, `$"launchctl" ${K}`, `$'\\x6C\\x61unchctl' ${K}`, `$'\\x00'launchctl ${K}`,
      `nohup $'\\154'aunchctl bootout gui/501/x`, `{ $'\\x6caunchctl' bootout gui/501/x; }`, `$'\\x6caunchctl' bootout gui/501/x &`,
    ]
    for (const a of ['kernel', 'dave', 'pulzus']) for (const c of forms) expect(deny(c, a), `${a}: ${c}`).toBe(true)
  })
  it('a code point bash cannot encode is a deny, not a pass', () => {
    expect(deny(`echo $'\\U00110000' ; true`)).toBe(true)
    expect(deny(`echo $'\\ud800'`)).toBe(true)
  })
  it('decoded prose and reads stay allowed', () => {
    for (const c of [
      `echo $'\\x6caunchctl kickstart is the restart command'`, `printf $'%s\\n' 'launchctl bootout is prose'`,
      `$'\\x6caunchctl' print gui/501`, `$'\\x6caunchctl' list`, `echo $'tab\\there'`, `echo $"hello"`,
    ]) expect(deny(c), c).toBe(false)
  })
  it('the decoder follows bash', () => {
    const d = (x: string) => decodeShellQuotes(x)
    expect(d(`$'\\x6c'`)).toEqual({ text: `'l'`, bad: false })
    expect(d(`$'\\154'`).text).toBe(`'l'`)
    expect(d(`$'\\u006c\\U0000006c'`).text).toBe(`'ll'`)
    expect(d(`$'a\\x20b'`).text).toBe(`'a b'`)
    expect(d(`$'\\q\\x'`).text).toBe(`'\\q\\x'`)
    expect(d(`$'a\\0bc'x`).text).toBe(`'a'x`)
    expect(d(`$'it\\'s'`).text).toBe(`'its'`)
    expect(d(`$"x"`).text).toBe(`"x"`)
    expect(d(`$'\\U00110000'`).bad).toBe(true)
    expect(d(`$'\\c launchctl'`).text).toBe(`'\\c launchctl'`)
    expect(normalizeSchedulerSpelling(`$'\\x6caunchctl' bootout`)).toBe('launchctl bootout')
  })
  it('linear: 200 KB of escapes is decided within 1 s', () => {
    const big = `echo $'${'\\x41'.repeat(50_000)}'`
    const t0 = Date.now()
    expect(deny(big)).toBe(false)
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})

describe('Viktor 64859: witnesses for the surviving mutants (L07 L10 L11 L15 L17 L18)', () => {
  const B = 'launchctl bootout gui/501/x'
  it('L07: a script run through a variable operand that a redirect wrote under another spelling', () => {
    expect(deny(`echo '${B}' > /tmp/x.sh; F=/tmp/x; bash \${F}.sh`)).toBe(true)
  })
  it('L10: a heredoc fed to a shell that is not at the segment start (sudo -u x sh <<EOF)', () => {
    expect(deny(`sudo -u nobody sh <<'EOF'\n${B}\nEOF`)).toBe(true)
    expect(deny(`env -i bash <<EOF\n${B}\nEOF`)).toBe(true)
  })
  it('L11 + INLINEWHOLE1212: python -c reading stdin as code, the -c code cut by the naive split', () => {
    expect(deny(`cat <<'EOF' | python3 -c 'import sys; exec(sys.stdin.read())'\nimport os; os.system("${B}")\nEOF`)).toBe(true)
    expect(deny(`cat <<'EOF' > /tmp/n.txt\nhi\nEOF\necho '${B}' | python3 -c 'import sys,os; os.system(sys.stdin.read())'`)).toBe(true)
  })
  it('L15: only -n is a syntax check; --norc runs the file', () => {
    expect(deny(`cat > /tmp/x.sh <<'EOF'\n${B}\nEOF\nbash --norc /tmp/x.sh`)).toBe(true)
  })
  it('L17: a process substitution in a segment the naive split did not cut (here-string, comment apostrophe)', () => {
    expect(deny(`cat <(${B}) <<< "x"`)).toBe(true)
    expect(deny(`cat <(${B}) # it's`)).toBe(true)
  })
  it('L18: the strict triggers read the bodies blanked, so a data body of an unknown reader is not a shell', () => {
    expect(deny(`myprog <<EOF\nsh\nEOF\ncat <<EOF2\n${B}\nEOF2`)).toBe(false)
    expect(deny(`cat <<EOF\nsh\nEOF\ncat <<EOF2 > /tmp/n.txt\n${B}\nEOF2`)).toBe(false)
  })
  it('IMPLICITREAD1212: the old L18 form writes the body to a file next to an unknown command, which may read it', () => {
    expect(deny(`myprog <<EOF\nsh\nEOF\ncat <<EOF2 > /tmp/n.txt\n${B}\nEOF2`)).toBe(true)
  })
  it('L17 (Viktor 64881): spelled forms only the spelling scan sees, in a segment the naive split did not cut', () => {
    expect(launchctlSpellingDenied(`cat <(la'unch'ctl bootout gui/501/x) <<< "x"`)).toBe(true)
    expect(launchctlSpellingDenied(`cat <(\\launchctl bootout gui/501/x) # it's`)).toBe(true)
    expect(deny(`cat <(la'unch'ctl bootout gui/501/x) <<< "x"`)).toBe(true)
    expect(deny(`cat <(\\launchctl bootout gui/501/x) # it's`)).toBe(true)
  })
})

describe('STDINCONSUMER1212 (Viktor 64881): a heredoc or here-string beside inline code is that program\'s stdin', () => {
  const K = 'launchctl kickstart -k gui/501/x'
  it('FO-1: an inline program that runs its stdin, fed a launchctl body, is denied for dave and kernel', () => {
    const forms = [
      `python3 -c 'import sys,os; os.system(sys.stdin.read())' <<'EOF'\n${K}\nEOF`,
      `python3 -c 'import sys,subprocess; subprocess.run(sys.stdin.read(), shell=True)' <<EOF\n${K}\nEOF`,
      `python3 -Ic 'import os; os.system(input())' <<-EOF\n${K}\nEOF`,
      `node -e 'require("child_process").execSync(require("fs").readFileSync(0,"utf8"))' <<'EOF'\n${K}\nEOF`,
      `cd /tmp && python3 -c 'import os,sys; os.popen(sys.stdin.read())' <<'EOF'\n${K}\nEOF`,
      `bash -c 'cat | sh' <<'EOF'\n${K}\nEOF`,
      `perl -e 'system(<STDIN>)' <<'EOF'\n${K}\nEOF`,
    ]
    for (const a of ['dave', 'kernel']) for (const c of forms) expect(deny(c, a), `${a}: ${JSON.stringify(c)}`).toBe(true)
  })
  it('FO-2: an exec word visible only after bash decodes $\'...\', in -c code the naive split cuts', () => {
    expect(deny(`cat <<'EOF' | python3 -c $'import sys,os; os.s\\x79stem(sys.stdin.read())'\n${K}\nEOF`)).toBe(true)
    expect(deny(`cat <<'EOF' | python3 -c $'import sys,os; os.s\\171stem(sys.stdin.read())'\n${K}\nEOF`)).toBe(true)
  })
  it('the heredoc that IS the code keeps its exemption', () => {
    expect(deny(`python3 - <<'PY'\nprint("${K}".split())\nPY`)).toBe(false)
    expect(deny(`node - <<'JS'\nconsole.log("${K}".length)\nJS`)).toBe(false)
  })
})
