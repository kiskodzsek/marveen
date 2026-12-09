#!/usr/bin/env python3
"""Tests for the este-blokk-drain.py command line: ANY argument is refused before the block is touched.

Why (Klodel 62919, 2026-12-09): the drain ignored its arguments, so a "--help" run emptied the live
store/patrik-este-blokk.json (4 items; restored from .utolso-drain.json). Now any argument prints a usage line on
stderr and exits 2; the block, its .hiba.jsonl and the .utolso-drain.json copy stay exactly as they were.
The drain's own behaviour (lock, parked items, copies) is tested in scripts/hooks/revocation-evening-note_test.py.
Hermetic: ESTE_BLOKK_PATH points into a temp folder; nothing outside it is read or written.
Run: python3 -I scripts/este-blokk-drain_test.py
"""
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
DRAIN = os.path.join(HERE, 'este-blokk-drain.py')


def run(args, path):
    return subprocess.run([sys.executable, '-I', DRAIN, *args], capture_output=True, text=True, timeout=20,
                          env={'PATH': '/usr/bin:/bin', 'ESTE_BLOKK_PATH': path})


def snapshot(d):
    out = {}
    for name in sorted(os.listdir(d)):
        with open(os.path.join(d, name), 'rb') as f:
            out[name] = f.read()
    return out


def main():
    fails = []
    n = 0
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, 'blokk.json')
        with open(path, 'w', encoding='utf-8') as f:
            json.dump([{'mi': 'marad 1'}, {'mi': 'marad 2'}], f)
        with open(path + '.hiba.jsonl', 'w', encoding='utf-8') as f:
            f.write(json.dumps({'mi': 'parkolt'}) + '\n')
        with open(path + '.utolso-drain.json', 'w', encoding='utf-8') as f:
            json.dump({'tetelek': [{'mi': 'korabbi'}]}, f)
        before = snapshot(d)
        for args in (['--help'], ['-h'], ['--dry-run'], ['--'], [''], ['x'], ['--help', 'x']):
            n += 1
            p = run(args, path)
            after = snapshot(d)
            # the .lock file may not appear either: the refusal comes before the lock is taken
            if p.returncode != 2 or p.stdout != '' or 'usage' not in p.stderr or after != before:
                fails.append(f'{args}: want rc 2, empty stdout, usage on stderr and the folder unchanged; got rc '
                             f'{p.returncode}, stdout {p.stdout[:80]!r}, changed {sorted(set(after) ^ set(before)) or [k for k in after if after[k] != before.get(k)]}')
        n += 1  # the positive path still drains (no argument)
        p = run([], path)
        try:
            out = json.loads(p.stdout)
        except ValueError:
            out = {}
        with open(path, encoding='utf-8') as f:
            left = json.load(f)
        if p.returncode != 0 or [x.get('mi') for x in out.get('tetelek', [])] != ['marad 1', 'marad 2'] or left != []:
            fails.append(f'no argument: want rc 0, both items drained and [] left; got rc {p.returncode} {left!r}')
    for f in fails:
        print('FAIL ' + f)
    print(f'este-blokk-drain_test: {n - len(fails)}/{n} ok')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
