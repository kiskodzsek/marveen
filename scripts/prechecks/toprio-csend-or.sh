#!/usr/bin/env bash
# preCheck of the toprio-csend-or schedule (Klodel 66644, owner TG 8112). runPreCheck runs `bash <this file>`;
# exactly "SKIP" on stdout = no model turn. check.py sends the urgent nudge to klodel itself (--send): rc 0 (nothing
# to say) and rc 10 (nudge sent) print SKIP; rc 2 (ERROR) or any other code prints the error and no SKIP, so the
# round runs and Kernel reports it: never a silent green. -X pycache_prefix: no stale .pyc runs.
# The error branch's first line is a fixed prefix (Viktor 67693): a guard that prints "SKIP" on a failed run
# (stdout or stderr, with a CR, or before blank lines) must not read as the scheduler's exact "SKIP".
out=$(python3 -I -X pycache_prefix=/dev/null/x /Users/klodel/marveen/agents/kernel/tools/toprio-csend-or/check.py --send 2>&1)
rc=$?
case $rc in
  0|10) echo SKIP ;;
  *) printf 'precheck toprio-csend-or: guard exit %s\n' "$rc"; printf '%s\n' "$out" | head -4 ;;
esac
exit 0
