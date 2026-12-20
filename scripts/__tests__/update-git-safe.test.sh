#!/usr/bin/env bash
# GITREADNOEXEC1220 (card 97b761d9): the updaters' git calls run no program the repository's own config names for
# fsmonitor or a hook, and a read does not rewrite the index.
#
# The install's .git/config is writable from a kc-v7 sandbox, and update.sh and scripts/marveen-update-safe.py run
# outside any sandbox. Both now pass -c core.fsmonitor=false -c core.hooksPath=/dev/null --no-optional-locks to every
# git call (update.sh: the git() function between "# BEGIN git-safe" and "# END git-safe"; the Python script: GIT_SAFE).
#
# One temporary repository: core.fsmonitor and core.hooksPath point at programs that only append to a marker file.
# Each case runs first with plain git (the control: the marker MUST appear, else the fixture proves nothing), then
# through the updater's wrapper (the marker must stay absent):
#   1. fsmonitor - git status
#   2. hook      - git checkout -b (post-checkout)
#   3. index     - git status after a tracked file's mtime changed: plain git rewrites .git/index, the wrapper not
# Static: every git subprocess in marveen-update-safe.py carries GIT_SAFE, and update.sh calls git by no other route.
# A filter's clean command is not covered on purpose (it still runs; the kc-v9 write allowlist closes it).
#
# Run:  bash scripts/__tests__/update-git-safe.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
FAILS=0
check() {  # check <name> <0=ok>
  if [ "$2" -eq 0 ]; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi
}

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid

T="$(mktemp -d)"
trap 'rm -rf "${T:?}"' EXIT
R="$T/repo"
M="$T/marker"
mkdir -p "$R" "$T/hooks"
printf '#!/bin/sh\necho "$0 $*" >> "%s"\nexit 1\n' "$M" > "$T/prog"
chmod +x "$T/prog"
for h in post-checkout post-merge pre-commit reference-transaction; do
  printf '#!/bin/sh\necho "hook %s" >> "%s"\nexit 0\n' "$h" "$M" > "$T/hooks/$h"
  chmod +x "$T/hooks/$h"
done
command git -C "$R" init -q
echo a > "$R/f"
command git -C "$R" add f
command git -C "$R" commit -qm init
command git -C "$R" config core.fsmonitor "$T/prog"
command git -C "$R" config core.hooksPath "$T/hooks"

# The update.sh wrapper, taken from the script itself.
BLOCK="$(sed -n '/^# BEGIN git-safe$/,/^# END git-safe$/p' "$ROOT/update.sh")"
[ -n "$BLOCK" ]; check "update.sh has the git-safe block" $?
eval "$BLOCK"
sh_git() { (cd "$R" && git "$@"); }
py_git() {
  python3 -I - "$ROOT/scripts/marveen-update-safe.py" "$R" "$@" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location('mus', sys.argv[1])
mus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mus)
rc, _ = mus.git(sys.argv[2], *sys.argv[3:])
sys.exit(0 if rc in (0, 1) else rc)
PY
}
plain_git() { (cd "$R" && command git "$@"); }

fired() { [ -s "$M" ]; }
reset() { rm -f "$M"; }
branch=0
run_case() {  # run_case <runner> <label>
  local runner="$1" label="$2"
  reset; "$runner" status --porcelain >/dev/null 2>&1
  if [ "$runner" = plain_git ]; then fired; check "control $label: plain git status runs core.fsmonitor" $?
  else ! fired; check "$label: git status runs no core.fsmonitor" $?; fi

  branch=$((branch + 1))
  reset; "$runner" checkout -q -b "b$branch" >/dev/null 2>&1
  if [ "$runner" = plain_git ]; then grep -q 'hook post-checkout' "$M" 2>/dev/null; check "control $label: plain git checkout runs post-checkout" $?
  else ! fired; check "$label: git checkout runs no hook" $?; fi
  command git -C "$R" -c core.fsmonitor=false -c core.hooksPath=/dev/null checkout -q - 2>/dev/null

  touch -t 202001010000 "$R/f"
  command git -C "$R" -c core.fsmonitor=false -c core.hooksPath=/dev/null status --porcelain >/dev/null 2>&1
  touch "$R/f"
  local before after
  before="$(cksum < "$R/.git/index")"
  sleep 1
  "$runner" -c core.fsmonitor=false status --porcelain >/dev/null 2>&1 || true
  after="$(cksum < "$R/.git/index")"
  if [ "$runner" = plain_git ]; then [ "$before" != "$after" ]; check "control $label: plain git status rewrites the index" $?
  else [ "$before" = "$after" ]; check "$label: git status leaves the index unchanged" $?; fi
}
# The index case passes -c core.fsmonitor=false itself, so the control's rewrite is not the fsmonitor's doing; for the
# wrappers the extra -c only repeats what they set.
run_case plain_git plain
run_case sh_git update.sh
run_case py_git marveen-update-safe.py

# Static: no git route around the wrappers.
PY="$ROOT/scripts/marveen-update-safe.py"
n_all=$(grep -c "subprocess.run(\['git'" "$PY")
n_safe=$(grep -c "subprocess.run(\['git', \*GIT_SAFE" "$PY")
[ "$n_all" -gt 0 ] && [ "$n_all" = "$n_safe" ]; check "marveen-update-safe.py: every git subprocess carries GIT_SAFE ($n_safe/$n_all)" $?
! grep -nE '(command|exec|env|sudo|xargs) +git\b|/usr/(local/)?bin/git\b' "$ROOT/update.sh" | grep -v '^[0-9]*:git() { command git ' | grep -q .
check "update.sh: git is called only through the git-safe function" $?
first_def=$(grep -n '^git() {' "$ROOT/update.sh" | head -1 | cut -d: -f1)
first_use=$(grep -nE '^[^#]*\bgit +[a-z-]' "$ROOT/update.sh" | grep -v '^[0-9]*:git() {' | head -1 | cut -d: -f1)
[ -n "$first_def" ] && [ -n "$first_use" ] && [ "$first_def" -lt "$first_use" ]; check "update.sh: the function is defined before the first git call (line $first_def < $first_use)" $?

if [ "$FAILS" -ne 0 ]; then echo "$FAILS failed"; exit 1; fi
echo "all passed"
