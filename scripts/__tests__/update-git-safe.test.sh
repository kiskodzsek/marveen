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
# The config gate (both scripts): a local config key outside the allowlist stops the run before any other git call;
# so does a failing config list or a failing member of the check's pipe. An empty config passes, and the answer is
# the same under the C, en_US.UTF-8 and hu_HU.UTF-8 locales (a subsection name with invalid UTF-8 bytes).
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

TD="${TMPDIR:-/tmp}"
T="$(mktemp -d "${TD%/}/ugs.XXXXXX")"
[ -n "$T" ] && [ -d "$T" ] || { echo "FAIL mktemp under $TD"; exit 1; }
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
BLOCK="$(awk '/^# BEGIN git-safe$/{f=1} f{print} /^# END git-safe$/{exit}' "$ROOT/update.sh")"
[ -n "$BLOCK" ]; check "update.sh has the git-safe block" $?
eval "$BLOCK"
sh_git() { (cd "$R" && git "$@"); }
py_git() {
  python3 -I - "$ROOT/scripts/marveen-update-safe.py" "$R" "$@" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location('mus', sys.argv[1])
mus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mus)
# The options are the second layer: these cases skip the config gate (the fixture's config names programs on
# purpose); the gate has its own cases below. The rc is the git command's own, so a python that did not run fails.
mus._CONFIG_OK.add(sys.argv[2])
rc, _ = mus.git(sys.argv[2], *sys.argv[3:])
sys.exit(rc)
PY
}
plain_git() { (cd "$R" && command git "$@"); }

fired() { [ -s "$M" ]; }
reset() { rm -f "$M"; }
branch=0
run_case() {  # run_case <runner> <label>
  local runner="$1" label="$2"
  reset; "$runner" status --porcelain >/dev/null 2>&1; local rc=$?
  if [ "$runner" = plain_git ]; then fired; check "control $label: plain git status runs core.fsmonitor" $?
  else ! fired && [ "$rc" -eq 0 ]; check "$label: git status runs no core.fsmonitor (rc $rc)" $?; fi

  branch=$((branch + 1))
  reset; "$runner" checkout -q -b "b$branch" >/dev/null 2>&1; rc=$?
  if [ "$runner" = plain_git ]; then grep -q 'hook post-checkout' "$M" 2>/dev/null; check "control $label: plain git checkout runs post-checkout" $?
  else ! fired && [ "$rc" -eq 0 ]; check "$label: git checkout runs no hook (rc $rc)" $?; fi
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

# --- The config gate (review of the first version: hook.<name>.command runs despite core.hooksPath=/dev/null, and
# other keys name programs too; the finalizer's rollback reset ran plain git). One more repository, own config.
G="$T/gate"
command git init -q "$G"
echo a > "$G/f"
command git -C "$G" add f
command git -C "$G" commit -qm init
command git -C "$G" config remote.origin.url "$T/none.git"
command git -C "$G" config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
command git -C "$G" config branch.main.remote origin
command git -C "$G" config branch.main.merge refs/heads/main
command git -C "$G" config pull.rebase false
py_gate() {  # py_gate <repo> <git args...>: the module's own git(), gate included; exit 1 = the gate, 100+rc = past it
  python3 -I - "$ROOT/scripts/marveen-update-safe.py" "$@" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location('mus', sys.argv[1])
mus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mus)
rc, _ = mus.git(sys.argv[2], *sys.argv[3:])
sys.exit(100 + rc)
PY
}
# update.sh's gate in a fresh /bin/bash with update.sh's own options (set -e, no pipefail) and its own call form
# (if ! GATE_OUT=$(...)): the eval'd function in this shell would inherit this test's pipefail and hide a gate that
# no longer sets it itself.
sh_gate() { /bin/bash -c 'set -e; eval "$1"; if ! GATE_OUT=$(git_config_gate "$2"); then echo "$GATE_OUT"; exit 1; fi; echo "$GATE_OUT"' _ "$BLOCK" "$1"; }
sh_gate "$G" >/dev/null; check "gate update.sh: an allowlisted local config passes" $?
py_gate "$G" rev-parse -q --verify HEAD >/dev/null; rc=$?
[ "$rc" -eq 100 ]; check "gate marveen-update-safe.py: an allowlisted local config passes (rc $rc)" $?

# Control: on this git a config-defined hook runs through plain git AND through the option wrapper alone. An older
# git (the CI runner's may be one) has no config-defined hooks: then the control is skipped, loudly; the gate cases
# below stop on the key either way.
command git -C "$G" config hook.x.command "$T/prog"
command git -C "$G" config hook.x.event post-checkout
reset; command git -C "$G" checkout -q -b ctl1 >/dev/null 2>&1
if fired; then
  check "control gate: plain git checkout runs hook.x.command" 0
  reset; (cd "$G" && git checkout -q -b ctl2 >/dev/null 2>&1); fired; check "control gate: the option wrapper alone runs hook.x.command" $?
else
  echo "skip control gate: $(command git --version) runs no hook.x.command (no config-defined hooks)"
fi
command git -C "$G" -c core.hooksPath=/dev/null checkout -q main 2>/dev/null || command git -C "$G" -c core.hooksPath=/dev/null checkout -q - 2>/dev/null
command git -C "$G" config --remove-section hook.x

printf '[core]\n\tfsmonitor = %s\n' "$T/prog" > "$T/inc.cfg"
n=0
while IFS='|' read -r key val; do
  n=$((n + 1))
  command git -C "$G" config "$key" "$val"
  [ "$key" = hook.x.command ] && command git -C "$G" config hook.x.event post-checkout
  lab="${key//$T/<tmp>}"
  out="$(sh_gate "$G")"; rc=$?
  [ "$rc" -eq 1 ] && printf '%s' "$out" | grep -qiF "  ${key}"; check "gate update.sh: stops on $lab (rc $rc)" $?
  reset
  out="$(py_gate "$G" checkout -q -b "g$n" 2>&1)"; rc=$?
  ! fired && [ "$rc" -eq 1 ] && printf '%s' "$out" | grep -qiF "  ${key}" \
    && ! command git -C "$G" rev-parse -q --verify "refs/heads/g$n" >/dev/null
  check "gate marveen-update-safe.py: stops on $lab before any git call (rc $rc)" $?
  command git -C "$G" config --unset-all "$key"
  [ "$key" = hook.x.command ] && command git -C "$G" config --remove-section hook.x
  [ "$key" = filter.x.clean ] && command git -C "$G" config --remove-section filter.x 2>/dev/null
done <<EOF
hook.x.command|$T/prog
include.path|$T/inc.cfg
core.fsmonitor|$T/prog
core.sshCommand|$T/prog
filter.x.clean|$T/prog
remote.origin.uploadpack|$T/prog
credential.helper|$T/prog
gpg.program|$T/prog
url.$T/x.insteadOf|$T/none.git
extensions.worktreeConfig|true
EOF
sh_gate "$G" >/dev/null; check "gate update.sh: passes again after the keys are removed" $?

# The check fails closed: a command in the list's pipe that errors must not read as "no key outside the list"
# (the second review: the first version looked only at the last member's exit code).
mkdir -p "$T/fakebin"
printf '#!/bin/sh\nexit 2\n' > "$T/fakebin/tr"
chmod +x "$T/fakebin/tr"
PATH="$T/fakebin:$PATH" sh_gate "$G" >/dev/null; rc=$?
[ "$rc" -eq 1 ]; check "gate update.sh: a failing pipe member (tr) stops the update (rc $rc)" $?

# The config list itself fails (a broken line in the local config): both scripts stop, git runs nothing else.
B="$T/broken"
command git init -q "$B"
printf '[core\n' >> "$B/.git/config"
! command git -C "$B" config --local --list >/dev/null 2>&1; check "control broken config: plain git config --list fails" $?
out="$(sh_gate "$B" 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && printf '%s' "$out" | grep -q 'git config --local --list failed'
check "gate update.sh: a failing config list stops the update (rc $rc)" $?
out="$(py_gate "$B" rev-parse --git-dir 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && printf '%s' "$out" | grep -q 'git config --local --list failed'
check "gate marveen-update-safe.py: a failing config list stops the run (rc $rc)" $?

# An empty local config holds no key outside the list: both pass (no blank line may count as a key).
E="$T/empty"
command git init -q "$E"
: > "$E/.git/config"
sh_gate "$E" >/dev/null; rc=$?
[ "$rc" -eq 0 ]; check "gate update.sh: an empty local config passes (rc $rc)" $?
py_gate "$E" rev-parse --git-dir >/dev/null 2>&1; rc=$?
[ "$rc" -eq 100 ]; check "gate marveen-update-safe.py: an empty local config passes (rc $rc)" $?

# The caller's locale does not change the answer (the second review: under a UTF-8 locale the BSD sed of the first
# version quit at a subsection name with invalid UTF-8 bytes, and the keys after it never reached the check).
L="$T/locale"
command git init -q "$L"
printf '[remote "\377\376"]\n\turl = %s\n' "$T/none.git" >> "$L/.git/config"
command git -C "$L" config --local --list --name-only | LC_ALL=C grep -q "$(printf '^remote\\.\377\376\\.url$')"
check "control locale: git lists the key with the invalid bytes" $?
for loc in "LC_ALL=C" "LC_ALL=en_US.UTF-8" "LANG=hu_HU.UTF-8"; do
  out="$(env -u LC_ALL -u LANG "$loc" /bin/bash -c 'set -e; eval "$1"; if ! GATE_OUT=$(git_config_gate "$2"); then echo "$GATE_OUT"; exit 1; fi; echo "$GATE_OUT"' _ "$BLOCK" "$L" 2>&1)"; rc=$?
  [ "$rc" -eq 0 ]; check "gate update.sh: $loc, the key with invalid bytes alone passes (rc $rc)" $?
done
printf '[filter "x"]\n\tclean = %s\n' "$T/prog" >> "$L/.git/config"
for loc in "LC_ALL=C" "LC_ALL=en_US.UTF-8" "LANG=hu_HU.UTF-8"; do
  out="$(env -u LC_ALL -u LANG "$loc" /bin/bash -c 'set -e; eval "$1"; if ! GATE_OUT=$(git_config_gate "$2"); then echo "$GATE_OUT"; exit 1; fi; echo "$GATE_OUT"' _ "$BLOCK" "$L" 2>&1)"; rc=$?
  [ "$rc" -eq 1 ] && printf '%s' "$out" | grep -qF '  filter.x.clean'
  check "gate update.sh: $loc, a program key after the invalid bytes stops (rc $rc)" $?
  out="$(env -u LC_ALL -u LANG "$loc" python3 -I - "$PY" "$L" <<'PY' 2>&1
import importlib.util, sys
spec = importlib.util.spec_from_file_location('mus', sys.argv[1])
mus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mus)
mus.git(sys.argv[2], 'rev-parse', '--git-dir')
sys.exit(100)
PY
)"; rc=$?
  [ "$rc" -eq 1 ] && printf '%s' "$out" | grep -qF '  filter.x.clean'
  check "gate marveen-update-safe.py: $loc, a program key after the invalid bytes stops (rc $rc)" $?
done

# hash_files calls git without git(): it runs the gate itself, whichever caller comes first.
out="$(python3 -I - "$PY" "$L" <<'PY' 2>&1
import importlib.util, sys
spec = importlib.util.spec_from_file_location('mus', sys.argv[1])
mus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mus)
mus.hash_files(sys.argv[2], ['.git/config'])
sys.exit(100)
PY
)"; rc=$?
[ "$rc" -eq 1 ] && printf '%s' "$out" | grep -qF '  filter.x.clean'
check "gate marveen-update-safe.py: hash_files runs the gate first (rc $rc)" $?

# Static: Guard 0 runs before the first git call of the update, outside the two blocks.
U="$ROOT/update.sh"
outside_first_git=$(awk '/^# BEGIN git-safe$/{b=1} !b && !/^[[:space:]]*#/ && /(^|[^_[:alnum:]-])git +[a-z-]/{print NR; exit} /^# END git-safe$/{b=0}' "$U")
guard0=$(grep -n '^if ! GATE_OUT=$(git_config_gate "$INSTALL_DIR"); then$' "$U" | head -1 | cut -d: -f1)
[ -n "$guard0" ] && [ -n "$outside_first_git" ] && [ "$guard0" -lt "$outside_first_git" ]
check "update.sh: Guard 0 (line ${guard0:-none}) is before the first git call (line ${outside_first_git:-none})" $?

# Static: the finalizer carries a byte-identical copy of the block, and gates its rollback reset.
b1="$(awk '/^# BEGIN git-safe$/{c++} c==1{print} /^# END git-safe$/ && c==1{exit}' "$U")"
b2="$(awk '/^# BEGIN git-safe$/{c++} c==2{print} /^# END git-safe$/ && c==2{exit}' "$U")"
[ -n "$b2" ] && [ "$b1" = "$b2" ]; check "update.sh: the finalizer's git-safe block is byte-identical to the top one" $?
fin="$(sed -n "/<<'FINALIZE_EOF'$/,/^FINALIZE_EOF$/p" "$U")"
fin_gate=$(printf '%s\n' "$fin" | grep -n 'if ! GATE_OUT=$(git_config_gate "$INSTALL_DIR"); then' | head -1 | cut -d: -f1)
fin_reset=$(printf '%s\n' "$fin" | grep -n 'git reset --hard "$OLD_FULL"' | head -1 | cut -d: -f1)
fin_b2=$(printf '%s\n' "$fin" | grep -n '^# BEGIN git-safe$' | head -1 | cut -d: -f1)
[ -n "$fin_b2" ] && [ -n "$fin_gate" ] && [ -n "$fin_reset" ] && [ "$fin_b2" -lt "$fin_gate" ] && [ "$fin_gate" -lt "$fin_reset" ]
check "update.sh: the finalizer defines the block (line ${fin_b2:-none}) and gates (line ${fin_gate:-none}) before its reset (line ${fin_reset:-none})" $?
printf '%s\n' "$fin" | sed -n "${fin_gate:-1},${fin_reset:-1}p" | grep -q '_finish failed rollback'
check "update.sh: a stopped gate ends the finalizer before the reset (_finish failed rollback)" $?

# Static: the two allowlists are the same text.
ere_sh=$(grep -o "^  allow='[^']*'" <<<"$b1" | head -1 | sed "s/^  allow='//; s/'\$//")
ere_py=$(grep -o "^CONFIG_ALLOW_ERE = r'[^']*'" "$PY" | sed "s/^CONFIG_ALLOW_ERE = r'//; s/'\$//")
[ -n "$ere_sh" ] && [ "$ere_sh" = "$ere_py" ]; check "update.sh and marveen-update-safe.py: the same allowlist" $?

if [ "$FAILS" -ne 0 ]; then echo "$FAILS failed"; exit 1; fi
echo "all passed"
