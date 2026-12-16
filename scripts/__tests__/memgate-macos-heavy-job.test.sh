#!/usr/bin/env bash
# MEMGATEMAC1020 -- the macOS memory source (lib/mem-read.sh), the gate on it,
# and the heavy-job lock + watchdog (heavy-job.sh).
#
# WHAT THIS GUARDS, MEASURED 2026-10-20 on the Mac mini:
#   - fleet-memory-gate.sh on origin/main (a36234b5) printed
#     "meminfo-unreadable: allow" on every call: no /proc on macOS, so the gate
#     never limited anything. That morning the box panicked with free memory
#     at 871 pages, an mflux job, a 6 GB VM and 14 claude sessions running.
#   - Nothing serialised heavy jobs (mflux, whisper, render, colima).
#
# Memory is faked with a sysctl stand-in that reads its level from a file, so
# the watchdog can be driven mid-run. Nothing here touches the real store or
# sends anything (curl is stubbed).
#
# Run:  bash scripts/__tests__/memgate-macos-heavy-job.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
GATE="${MEMGATE_SCRIPT:-$ROOT/scripts/fleet-memory-gate.sh}"
HJ="$ROOT/scripts/heavy-job.sh"
for f in "$GATE" "$HJ" "$ROOT/scripts/lib/mem-read.sh"; do
  [ -e "$f" ] || { echo "FATAL: the script under test is missing: $f" >&2; exit 2; }
done

FAILS=0; DONE=0
check() { DONE=$((DONE+1)); if [ "$2" = "0" ]; then echo "PASS  $1"; else echo "FAIL  $1${3:+  -- $3}"; FAILS=$((FAILS+1)); fi; }
ok() { [ "$@" ] && echo 0 || echo 1; }

SB="$(mktemp -d "${TMPDIR:-/tmp}/memgatemac.XXXXXX")"
trap 'chflags nouappnd "$SB/store" 2>/dev/null; rm -rf "$SB"' EXIT
mkdir -p "$SB/store" "$SB/bin"
printf '#!/usr/bin/env bash\necho %s\n' "'{\"ok\":true,\"result\":{\"message_id\":1}}'" > "$SB/bin/curl"
# sysctl stand-in: 16 GiB, free percentage from $SB/level ("bad" -> garbage).
cat > "$SB/sysctl" <<STUB
#!/usr/bin/env bash
case "\$2" in
  hw.memsize) echo 17179869184 ;;
  kern.memorystatus_level) cat "$SB/level" ;;
  vm.swapusage) cat "$SB/swapusage" 2>/dev/null || exit 1 ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$SB/bin/curl" "$SB/sysctl"
level() { echo "$1" > "$SB/level"; }
# No VM unless a test says so: the host running this test may have a real one.
export HEAVY_JOB_VM_PID=""
# The real lock is a flock on / (machine-wide): every run here flocks its own folder instead, so this test never
# touches the lock of a real job on the machine. It is not the store, so renaming the store is a real test.
mkdir -p "$SB/lockroot"; export HEAVY_JOB_LOCK_DIR="$SB/lockroot"
# The tests below this line test the supervisor itself: attached (the test runner may be an agent session,
# CLAUDECODE=1, which would detach by default). The detached mode has its own section at the end.
export HEAVY_JOB_DETACH=0

# MEMGATE_PROC_MEMINFO points at a file that does not exist, so the Linux path
# is skipped on any host and the sysctl stand-in is the only source.
gate() {
  rm -f "$SB/store/.fleet-safe-mode" "$SB/store/.fleet-memgate-alert"
  OUT="$(env PATH="$SB/bin:$PATH" MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
      MARVEEN_STORE="$SB/store" MARVEEN_ALERT_CHAT_ID="111" MARVEEN_CORE_AGENTS="__no_core__" \
      MARVEEN_MEM_GATE_OBSERVE=0 bash "$GATE" "$@" 2>&1)"; RC=$?
}

echo "== gate on the macOS source"
level 75; gate --status --dry-run
check "free 75% -> used=25%, band ok, src=memorystatus" "$(ok "$RC" = 0 -a -n "$(echo "$OUT" | grep 'used=25% .*band=ok src=memorystatus')")" "rc=$RC $OUT"
level 15; gate --check worker --dry-run
check "free 15% -> non-core start blocked (warn, exit 10)" "$(ok "$RC" = 10 -a -n "$(echo "$OUT" | grep 'block non-core (warn)')")" "rc=$RC $OUT"
level 5; gate --check worker --dry-run
check "free 5% -> hard pause (exit 10)" "$(ok "$RC" = 10 -a -n "$(echo "$OUT" | grep 'band=hard')")" "rc=$RC $OUT"
level bad; gate --check worker --dry-run
check "garbage level -> fail-open allow (the gate never freezes the fleet)" "$(ok "$RC" = 0 -a -n "$(echo "$OUT" | grep 'meminfo-unreadable: allow')")" "rc=$RC $OUT"
printf 'MemTotal:       16000000 kB\nMemAvailable:    8000000 kB\n' > "$SB/meminfo"
OUT="$(env PATH="$SB/bin:$PATH" MEMGATE_PROC_MEMINFO="$SB/meminfo" MARVEEN_STORE="$SB/store" bash "$GATE" --status --dry-run 2>&1)"
check "Linux meminfo path unchanged (used=50%, src=meminfo)" "$(ok -n "$(echo "$OUT" | grep 'used=50% .*src=meminfo')")" "$OUT"
if [ "$(uname)" = "Darwin" ]; then
  OUT="$(env PATH="$SB/bin:$PATH" MARVEEN_STORE="$SB/store" bash "$GATE" --status --dry-run 2>&1)"
  check "real host (Darwin): the gate reads memory, not fail-open" "$(ok -n "$(echo "$OUT" | grep 'src=memorystatus')")" "$OUT"
fi

echo "== heavy-job.sh"
hj() { OUT="$(env HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
      HEAVY_JOB_DF_KB="${DF_KB:-99999999}" bash "$HJ" "$@" 2>&1)"; RC=$?; }
LOCK="$SB/store/.heavy-job.lock"
# The flock probe: 0 = the kernel lock on the store folder is free (taken and dropped at once), 1 = held.
FLOCK_TRY='use Fcntl qw(:flock); open(my $fh, "<&=", 9) or exit 2; flock($fh, LOCK_EX|LOCK_NB) or exit 1; exit 0'
lock_free() { /bin/bash -c 'exec 9<"$1"; /usr/bin/perl -e "$2"' _ "$HEAVY_JOB_LOCK_DIR" "$FLOCK_TRY"; }

level 70; hj --name t1 -- bash -c 'echo ran > "$0"; exit 3' "$SB/ran1"
check "runs the job and passes its exit code through (3)" "$(ok "$RC" = 3 -a -f "$SB/ran1")" "rc=$RC $OUT"
check "the lock is free after the job, no holder line left" "$(ok -n "$(lock_free && echo free)" -a ! -e "$SB/store/.heavy-job.holder")"
check "START and END are logged" "$(ok -n "$(grep 'START free=70%' "$SB/store/heavy-job.log")" -a -n "$(grep 'END rc=3' "$SB/store/heavy-job.log")")"

level 30; hj --wait 0 -- touch "$SB/ran2"
check "free 30% < 40% -> not started (75), job did not run" "$(ok "$RC" = 75 -a ! -e "$SB/ran2")" "rc=$RC $OUT"

level bad; hj --wait 0 -- touch "$SB/ran3"
check "unreadable memory -> not started (fail-closed, 75)" "$(ok "$RC" = 75 -a ! -e "$SB/ran3")" "rc=$RC $OUT"

level 70; DF_KB=1000 hj --wait 0 -- touch "$SB/ran4"
check "disk below --min-disk-gb -> not started (75)" "$(ok "$RC" = 75 -a ! -e "$SB/ran4")" "rc=$RC $OUT"
GIB=1048576
level 70; DF_KB=$((4 * GIB + GIB / 2)) hj --wait 0 -- touch "$SB/ran4b"
check "4.5 GiB free < the 5 GiB default floor -> not started (75), 024b8ac4" "$(ok "$RC" = 75 -a ! -e "$SB/ran4b")" "rc=$RC $OUT"
level 70; DF_KB=$((5 * GIB + GIB / 2)) hj --wait 0 -- touch "$SB/ran4c"
check "5.5 GiB free -> started" "$(ok "$RC" = 0 -a -e "$SB/ran4c")" "rc=$RC $OUT"
level 70; DF_KB=$((4 * GIB + GIB / 2)) hj --wait 0 --min-disk-gb 3 -- touch "$SB/ran4d"
check "--min-disk-gb 3 still lets a job start at 4.5 GiB" "$(ok "$RC" = 0 -a -e "$SB/ran4d")" "rc=$RC $OUT"
check "a disk test hook leaves a WARN in heavy-job.log" "$(ok -n "$(grep 'WARN test hook HEAVY_JOB_DF_KB overrides the disk reading' "$SB/store/heavy-job.log")")"

# --- the lock (card b1ef18f0): a kernel lock, flock(2) on the root folder / through fd 9; the job inherits it ---
# Every case below states a behaviour, so the same file is the red-first for the owner-file and lock-file designs.
true & DEAD=$!; wait "$DEAD"
HOLDER="$SB/store/.heavy-job.holder"
clean() { chflags nouappnd "$SB/store" 2>/dev/null; rm -rf "$LOCK" "$LOCK.takeover" "$LOCK.moved" "$SB/held"; rm -f "$HOLDER"; }
wait_for() { local i; for i in $(seq 1 100); do [ -s "$1" ] && return 0; sleep 0.1; done; return 1; }
# A plain process holding the flock on the store folder until killed (exec sleep keeps fd 9: the pid IS the holder).
hold_lock() {
  rm -f "$SB/held"
  /bin/bash -c 'exec 9<"$1"; /usr/bin/perl -e "$2" || exit 9; echo held > "$3"; exec sleep "$4"' _ "$HEAVY_JOB_LOCK_DIR" "$FLOCK_TRY" "$SB/held" "${1:-60}" &
  HOLDER_PID=$!; wait_for "$SB/held"
}
# Job A runs (S ... E, 3 s); $1 is done to the lock from outside while it runs; then job B (N) must wait for A: SEN.
tamper_case() {
  clean; : > "$SB/tam"
  ( hj --name tamA --wait 0 -- bash -c 'echo S >> "$0"; sleep 3; echo E >> "$0"' "$SB/tam" ) & local A=$!
  wait_for "$SB/tam"; sleep 0.3
  eval "$1"
  hj --name tamB --wait 15 -- bash -c 'echo N >> "$0"' "$SB/tam"
  wait "$A"
  TAM="$(tr -d '\n' < "$SB/tam")"
}

clean; : > "$SB/seq1"
( hj --name holdjob --wait 0 -- bash -c 'echo S >> "$0"; sleep 4; echo E >> "$0"' "$SB/seq1" ) & BG=$!
wait_for "$SB/seq1"
hj --wait 1 -- touch "$SB/ran5"
check "lock held by a live job -> not started (75), says who holds it" "$(ok "$RC" = 75 -a ! -e "$SB/ran5" -a -n "$(echo "$OUT" | grep 'lock held by: [0-9]* holdjob ')")" "rc=$RC $OUT"
wait "$BG"
check "...after that job's END the lock is free again" "$(ok -n "$(lock_free && echo free)")"

clean; hold_lock
hj --wait 1 -- touch "$SB/ran5b"
check "a foreign process holding the flock (no holder line) -> not started (75), and the line says another program may hold it" "$(ok "$RC" = 75 -a ! -e "$SB/ran5b" -a -n "$(echo "$OUT" | grep -F "or another program, holds it) [flock on $SB/lockroot]")")" "rc=$RC $OUT"
kill -9 "$HOLDER_PID"; wait "$HOLDER_PID" 2>/dev/null
hj --wait 0 -- touch "$SB/ran6"
check "its holder killed with -9 -> the lock is free at once, the job runs (no stale rule, no wait)" "$(ok "$RC" = 0 -a -f "$SB/ran6")" "rc=$RC $OUT"

# Viktor 67965: the lock object must not be deletable or replaceable from outside while a job holds it.
tamper_case 'rm -rf "$LOCK"'
check "the lock folder removed while a job runs -> the next job still waits for it (SEN)" "$(ok "$TAM" = SEN)" "sequence=$TAM rc=$RC"
tamper_case 'rm -f "$LOCK/flock"; mkdir -p "$LOCK"; : > "$LOCK/flock"'
check "the lock file replaced while a job runs -> the next job still waits (SEN)" "$(ok "$TAM" = SEN)" "sequence=$TAM rc=$RC"
tamper_case 'mv "$LOCK" "$LOCK.moved"'
check "the lock folder renamed while a job runs -> the next job still waits (SEN)" "$(ok "$TAM" = SEN)" "sequence=$TAM rc=$RC"
tamper_case 'rm -rf "$LOCK" "$HOLDER"; mkdir -p "$LOCK"; ln -s "$SB/elsewhere-l" "$LOCK/flock"'
check "the lock file swapped for a symlink while a job runs -> the next job still waits (SEN)" "$(ok "$TAM" = SEN)" "sequence=$TAM rc=$RC"
# Kernel's probe 2026-12-16: the store folder (the lock of the round before) renamed and made anew while a job runs.
tamper_case 'mv "$SB/store" "$SB/store.moved"; mkdir -p "$SB/store"'
check "the store folder renamed and made anew while a job runs -> the next job still waits (SEN)" "$(ok "$TAM" = SEN)" "sequence=$TAM rc=$RC"
rm -rf "${SB:?}/store"; mv "$SB/store.moved" "$SB/store"
D="$(env -u HEAVY_JOB_LOCK_DIR /bin/bash -c 'set -u; eval "$(sed -n "/^LOCK_DIR=/p" "$1")"; echo "$LOCK_DIR"' _ "$HJ" 2>&1)"
check "without the test hook the lock is the root folder / (nothing anyone can rename)" "$(ok "$D" = /)" "LOCK_DIR=$D"
check "the lock-dir test hook leaves a WARN in heavy-job.log" "$(ok -n "$(grep "WARN test hook HEAVY_JOB_LOCK_DIR='$SB/lockroot'" "$SB/store/heavy-job.log")")"

# The holder line is read as a regular file only: a FIFO there must not hang the waiting caller (nor its --wait).
clean; : > "$SB/fifoh"
( hj --name fifoA --wait 0 -- bash -c 'echo S >> "$0"; sleep 6; echo E >> "$0"' "$SB/fifoh" ) & A=$!
wait_for "$SB/fifoh"; sleep 0.3
rm -f "$HOLDER" "$LOCK/holder"; mkdir -p "$LOCK"; mkfifo "$HOLDER" "$LOCK/holder"
rm -f "$SB/fifo.rc"
( hj --wait 1 -- touch "$SB/ran9b"; echo "$RC" > "$SB/fifo.rc" ) & FB=$!
for _ in $(seq 1 50); do [ -s "$SB/fifo.rc" ] && break; sleep 0.1; done
[ -s "$SB/fifo.rc" ] || { kill -9 "$FB" 2>/dev/null; pkill -9 -f "$SB/ran9b" 2>/dev/null; }
check "a FIFO at the holder path -> the waiting caller is not hung: 75 within seconds" "$(ok "$(cat "$SB/fifo.rc" 2>/dev/null)" = 75 -a ! -e "$SB/ran9b")" "rc=$(cat "$SB/fifo.rc" 2>/dev/null || echo HUNG)"
wait "$FB" 2>/dev/null; wait "$A" 2>/dev/null; rm -f "$HOLDER" "$LOCK/holder"
# ...and a symlink there is never written through: the job runs, the link's target is not created.
clean; ln -s "$SB/elsewhere-h" "$HOLDER"
hj --wait 0 -- touch "$SB/ran9c"
check "a symlink at the holder path -> the job runs, nothing written through the link" "$(ok "$RC" = 0 -a -f "$SB/ran9c" -a ! -e "$SB/elsewhere-h")" "rc=$RC $OUT"

# (2) of eed30a93: kill -9 of the supervisor leaves its job running (own process group). The lock must stay held
# until that orphaned job ends; the owner-file design read the dead supervisor as a stale owner and overlapped it.
clean; : > "$SB/orph"
env HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --attached --name orphan --wait 0 -- bash -c 'echo S >> "$0"; sleep 4; echo E >> "$0"' "$SB/orph" >/dev/null 2>&1 &
SUP=$!
wait_for "$SB/orph"; kill -9 "$SUP"; wait "$SUP" 2>/dev/null
hj --wait 15 -- bash -c 'echo N >> "$0"' "$SB/orph"
check "(2) supervisor killed with -9: its orphaned job keeps the lock, the next job starts only after it (SEN)" "$(ok "$(tr -d '\n' < "$SB/orph")" = SEN -a "$RC" = 0)" "sequence=$(tr -d '\n' < "$SB/orph") rc=$RC"

# (1) of eed30a93: a second waiter B gets the lock while A is in the middle of acquiring it. A must neither get it
# too nor undo B's hold. Driven deterministically on the lock functions sourced from the script ("--- lock:" up to
# "child=0"): flock designs -> B runs the same try_lock in the background between A's open and A's flock; owner-file
# design -> B replaces the aged takeover mutex with its fresh one between A's age check and A's remove.
LOCKFNS="$SB/lockfns.sh"
sed -n '/^# --- lock: /,/^child=0$/p' "$HJ" | sed '$d' > "$LOCKFNS"
check "the lock functions were extracted from heavy-job.sh" "$(ok -n "$(grep '^try_lock()' "$LOCKFNS")")"
R="$( rm -rf "$SB/tl.store" "$SB/tl-held" "$SB/tl-b"; mkdir -p "$SB/tl.store/.heavy-job.lock"
  ( STORE="$SB/tl.store"; LOCK="$STORE/.heavy-job.lock"; LOCK_DIR="$STORE"; NAME=tlA; log() { :; }; . "$LOCKFNS"
    if declare -F flock_try >/dev/null; then
      eval "real_$(declare -f flock_try)"
      flock_try() {
        if [ ! -e "$SB/tl-b" ]; then
          : > "$SB/tl-b"
          ( NAME=tlB; try_lock && { echo held > "$SB/tl-held"; exec sleep 5; } ) &
          echo $! > "$SB/tl-b"; for _ in $(seq 1 100); do [ -s "$SB/tl-held" ] && break; sleep 0.05; done
        fi
        real_flock_try
      }
      try_lock; a=$?
      if [ -s "$SB/tl-held" ] && ( try_lock ); then b=undone; elif [ -s "$SB/tl-held" ]; then b=kept; else b=B-never-held; fi
      kill "$(cat "$SB/tl-b")" 2>/dev/null
    else
      echo "$DEAD gone 1000" > "$LOCK/owner"; : > "$LOCK/takeover"; touch -t 202001010000 "$LOCK/takeover"
      eval "real_$(declare -f mtime)"
      mtime() { local t; t="$(real_mtime "$@")"; if [ "$1" = "$LOCK/takeover" ]; then rm -f "$LOCK/takeover"; echo B > "$LOCK/takeover"; fi; echo "$t"; }
      try_lock; a=$?
      [ "$(cat "$LOCK/takeover" 2>/dev/null)" = B ] && b=kept || b=undone
    fi
    echo "$a $have_lock $b" ) )"
check "(1) B gets the lock while A is mid-acquire: A gets 1, holds nothing, and B's hold stays" "$(ok "$R" = "1 0 kept")" "$R"
# The store folder is swapped (renamed away, a new one made) between A's open and A's flock: A's flock lands on a
# folder no longer at that path, so A must not count it as the lock.
R="$( rm -rf "$SB/tl.store" "$SB/tl.store.x"; mkdir -p "$SB/tl.store/.heavy-job.lock"
  ( STORE="$SB/tl.store"; LOCK="$STORE/.heavy-job.lock"; LOCK_DIR="$STORE"; NAME=tlA; log() { :; }; . "$LOCKFNS"
    if declare -F flock_try >/dev/null; then
      eval "real_$(declare -f flock_try)"
      flock_try() { mv "$STORE" "$STORE.x"; mkdir -p "$STORE/.heavy-job.lock"; real_flock_try; }
      try_lock; echo "$? $have_lock"
    else
      echo "no flock_try"
    fi ) )"
check "the store folder swapped between open and flock -> not taken (1, nothing held)" "$(ok "$R" = "1 0")" "$R"

# Transition (Viktor 67903): an "owner" line is the pre-flock lock. A live owner is honoured even when kill -0
# answers EPERM (pid 1); the file stays byte for byte. Only a pid that is gone (ESRCH) frees it; a FIFO there blocks
# (fail closed) without hanging the caller.
clean; mkdir "$LOCK"; echo "1 other $(date +%s)" > "$LOCK/owner"; cp "$LOCK/owner" "$SB/owner-eperm.before"
hj --wait 2 -- touch "$SB/ran7b"
check "live pre-flock owner that kill -0 answers with EPERM (pid 1) -> not taken over (75), job did not run" "$(ok "$RC" = 75 -a ! -e "$SB/ran7b")" "rc=$RC $OUT"
check "...and its owner file is unchanged, byte for byte" "$(ok -n "$(cmp -s "$LOCK/owner" "$SB/owner-eperm.before" && echo same)")"
clean; mkdir "$LOCK"; echo "$DEAD gone 1000" > "$LOCK/owner"
hj --wait 2 -- touch "$SB/ran7c"
check "a pre-flock owner whose pid is gone (ESRCH) is removed and the job runs" "$(ok "$RC" = 0 -a -f "$SB/ran7c" -a ! -e "$LOCK/owner")" "rc=$RC $OUT"
clean; mkdir "$LOCK"; mkfifo "$LOCK/owner"; rm -f "$SB/fifo2.rc"
( hj --wait 1 -- touch "$SB/ran7d"; echo "$RC" > "$SB/fifo2.rc" ) & FB=$!
for _ in $(seq 1 50); do [ -s "$SB/fifo2.rc" ] && break; sleep 0.1; done
[ -s "$SB/fifo2.rc" ] || { kill -9 "$FB" 2>/dev/null; pkill -9 -f "$SB/ran7d" 2>/dev/null; }
check "a FIFO at the pre-flock owner path -> not started (75) within seconds, no hang" "$(ok "$(cat "$SB/fifo2.rc" 2>/dev/null)" = 75 -a ! -e "$SB/ran7d")" "rc=$(cat "$SB/fifo2.rc" 2>/dev/null || echo HUNG)"
wait "$FB" 2>/dev/null

# Left-overs of the older designs block nothing: the empty folder a sandboxed mkdir-era release left (b1ef18f0: 14:24,
# 15:03, 15:52), its .takeover folder, a takeover file, a lock file.
clean; mkdir "$LOCK" "$LOCK.takeover"; : > "$LOCK/takeover"; : > "$LOCK/flock"
hj --wait 0 -- touch "$SB/ran8"
check "left-overs of older designs (empty lock folder, .takeover folder, takeover and flock files) are free" "$(ok "$RC" = 0 -a -f "$SB/ran8")" "rc=$RC $OUT"

# A process the job leaves behind keeps the lock (it still uses the machine), except a VM start's daemon (2b rule).
clean; rm -f "$SB/bgpid"
hj --name leaves --wait 0 -- bash -c 'sleep 30 >/dev/null 2>&1 & echo $! > "$0"' "$SB/bgpid"
check "a job that leaves a background process: the lock stays held while it runs" "$(ok "$RC" = 0 -a -z "$(lock_free && echo free)")" "rc=$RC"
kill "$(cat "$SB/bgpid")" 2>/dev/null; sleep 0.3
check "...and is free once it is gone" "$(ok -n "$(lock_free && echo free)")"

# Six waiters on one held lock; the holder is killed: they run one after another, never two at once.
clean; hold_lock; : > "$SB/race"
for i in 1 2 3 4 5 6; do
  ( env HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
      HEAVY_JOB_DF_KB=99999999 bash "$HJ" --wait 30 -- bash -c 'echo S >> "$0"; sleep 0.3; echo E >> "$0"' "$SB/race" >/dev/null 2>&1 ) &
done
sleep 1.5; kill -9 "$HOLDER_PID"
wait
RACE="$(tr -d '\n' < "$SB/race")"
check "six waiters on a lock whose holder is killed: all six ran, never two at once" "$(ok "$RACE" = SESESESESESE)" "sequence=$RACE"
check "the lock is free afterwards, no holder line left" "$(ok -n "$(lock_free && echo free)" -a ! -e "$HOLDER")"

# The sandbox itself (b1ef18f0): macOS uappnd on store/ refuses rmdir of a folder in it, the kc-v5 rule. The flock
# design deletes no folder, so nothing is left to wait on.
if [ "$(uname)" = Darwin ]; then
  clean
  chflags uappnd "$SB/store"
  hj --name sb1 --wait 0 -- touch "$SB/ran-sb1"
  check "sandbox: a job runs, and the lock is free after it" "$(ok "$RC" = 0 -a -f "$SB/ran-sb1" -a -n "$(lock_free && echo free)")" "rc=$RC $OUT"
  hj --name sb2 --wait 0 -- touch "$SB/ran-sb2"
  check "sandbox: the next job starts at once" "$(ok "$RC" = 0 -a -f "$SB/ran-sb2")" "rc=$RC $OUT"
  hold_lock; kill -9 "$HOLDER_PID"; wait "$HOLDER_PID" 2>/dev/null
  hj --name sb3 --wait 0 -- touch "$SB/ran-sb3"
  check "sandbox: a holder killed with -9 leaves a free lock" "$(ok "$RC" = 0 -a -f "$SB/ran-sb3")" "rc=$RC $OUT"
  hold_lock; : > "$SB/race-sb"
  for i in 1 2 3 4 5 6; do
    ( env HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
        HEAVY_JOB_DF_KB=99999999 bash "$HJ" --wait 30 -- bash -c 'echo S >> "$0"; sleep 0.3; echo E >> "$0"' "$SB/race-sb" >/dev/null 2>&1 ) &
  done
  sleep 1.5; kill -9 "$HOLDER_PID"
  wait
  RACE="$(tr -d '\n' < "$SB/race-sb")"
  check "sandbox: six waiters, holder killed, all ran, never two at once" "$(ok "$RACE" = SESESESESESE)" "sequence=$RACE"
  chflags nouappnd "$SB/store"
fi

# I1 (Viktor 9013): the log keeps the command name, not its arguments.
clean; SECRET="customer-$$.wav"
hj --name i1 --wait 5 -- bash -c 'exit 0' "$SB/$SECRET" $'two\nSTART forged'
check "the log has the command name only: no argument, no forged line" "$(ok "$RC" = 0 -a -z "$(grep -e "$SECRET" -e 'forged' "$SB/store/heavy-job.log")" -a -n "$(grep 'i1 .*START free=.*: bash$' "$SB/store/heavy-job.log")")" "$(tail -3 "$SB/store/heavy-job.log")"

# Watchdog: the job spawns a grandchild; memory drops mid-run; both must die.
clean
level 70
( sleep 3; level 10 ) &
T0=$(date +%s)
hj --name wd --wait 5 -- bash -c 'sleep 120 & echo $! > "$0"; wait' "$SB/grandchild"
T1=$(date +%s)
GC="$(cat "$SB/grandchild" 2>/dev/null)"
check "memory below --kill-below mid-run -> watchdog stop, exit 70" "$(ok "$RC" = 70)" "rc=$RC $OUT"
check "the watchdog acted within 15 s" "$(ok $((T1-T0)) -le 15)" "took $((T1-T0))s"
GC_ALIVE=no; [ -n "$GC" ] && kill -0 "$GC" 2>/dev/null && GC_ALIVE=yes
check "the grandchild (whole process group) is gone" "$(ok -n "$GC" -a "$GC_ALIVE" = no)" "gc=$GC alive=$GC_ALIVE"
[ "$GC_ALIVE" = yes ] && kill "$GC"
check "WATCHDOG STOP is logged" "$(ok -n "$(grep 'WATCHDOG STOP: free memory 10% < 25%' "$SB/store/heavy-job.log")")"
check "the lock is free after a watchdog stop" "$(ok -n "$(lock_free && echo free)" -a ! -e "$SB/store/.heavy-job.holder")"

# Disk watchdog: started at 5.5 GiB; dropping to 4 GiB (below the start floor, above the
# 3 GiB kill floor) must NOT stop the job; dropping to 2 GiB must (024b8ac4).
clean; level 70
echo $((5 * GIB + GIB / 2)) > "$SB/dfkb"
( sleep 2; echo $((4 * GIB)) > "$SB/dfkb" ) &
hjf() { OUT="$(env HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
      HEAVY_JOB_DF_KB_FILE="$SB/dfkb" bash "$HJ" "$@" 2>&1)"; RC=$?; }
hjf --name dk1 --wait 0 -- bash -c 'sleep 5; echo done > "$0"' "$SB/dk1"
check "disk 5.5 -> 4 GiB mid-run (above the 3 GiB kill floor): the job finishes (rc 0)" "$(ok "$RC" = 0 -a -e "$SB/dk1")" "rc=$RC $OUT"
wait
echo $((5 * GIB + GIB / 2)) > "$SB/dfkb"
( sleep 2; echo $((2 * GIB)) > "$SB/dfkb" ) &
hjf --name dk2 --wait 0 -- bash -c 'sleep 30; echo done > "$0"' "$SB/dk2"
check "disk 5.5 -> 2 GiB mid-run: watchdog stop, exit 70, job did not finish" "$(ok "$RC" = 70 -a ! -e "$SB/dk2")" "rc=$RC $OUT"
check "...logged against the 3 GiB kill floor" "$(ok -n "$(grep 'WATCHDOG STOP: free disk [0-9]* KB < 3 GB' "$SB/store/heavy-job.log")")" "$(grep 'WATCHDOG STOP' "$SB/store/heavy-job.log" | tail -1)"
wait
echo $((GIB / 2)) > "$SB/dfkb"
hjf --name dk3 --wait 0 --min-disk-gb 0 -- bash -c 'sleep 3; echo done > "$0"' "$SB/dk3"
check "--min-disk-gb 0 (the disk cleanup): no disk floor while running either, the job finishes at 0.5 GiB" "$(ok "$RC" = 0 -a -e "$SB/dk3")" "rc=$RC $OUT"

echo "== a running Colima VM holds the machine (Viktor 9013 L2)"
clean; level 70
HEAVY_JOB_VM_PID=4242 hj --name mflux --wait 1 -- bash -c 'echo ran > "$0"' "$SB/vm1"
check "VM running -> another heavy job is not started (75) and does not run" "$(ok "$RC" = 75 -a ! -e "$SB/vm1")" "rc=$RC $OUT"
check "...says it is the VM, with its pid and the way out" "$(ok -n "$(echo "$OUT" | grep 'a Colima VM is running (limactl pid 4242): it holds its memory until colima stop')")" "$OUT"
check "...and takes no lock" "$(ok -n "$(lock_free && echo free)" -a ! -e "$SB/store/.heavy-job.holder")"
check "the test hook leaves a WARN in heavy-job.log (Viktor I1)" "$(ok -n "$(grep "WARN test hook HEAVY_JOB_VM_PID='4242'" "$SB/store/heavy-job.log")")"
HEAVY_JOB_VM_PID=4242 hj --name colima --allow-vm --wait 1 -- bash -c 'echo ran > "$0"' "$SB/vm2"
check "--allow-vm (the VM's own start, the cleanup) runs past a running VM" "$(ok "$RC" = 0 -a -f "$SB/vm2")" "rc=$RC $OUT"
level 30; HEAVY_JOB_VM_PID=4242 hj --name colima --allow-vm --wait 1 -- bash -c 'echo ran > "$0"' "$SB/vm3"
check "--allow-vm still waits for memory (75 at 30% free)" "$(ok "$RC" = 75 -a ! -e "$SB/vm3")" "rc=$RC $OUT"
level 70

echo "== a VM start needs swap <= 80% and 10 GiB free disk (Klodel 25411, the 2026-11-03 panic)"
mkdir -p "$SB/vmbin"; printf '#!/usr/bin/env bash\necho "$*" > "%s/colima.ran"\n' "$SB" > "$SB/vmbin/colima"; chmod +x "$SB/vmbin/colima"
clean; rm -f "$SB/colima.ran"
HEAVY_JOB_VM_PID= HEAVY_JOB_SWAP_PCT=85 hj --name colima --allow-vm --wait 1 -- "$SB/vmbin/colima" start
check "colima start at 85% swap -> not started (75), even with --allow-vm" "$(ok "$RC" = 75 -a ! -e "$SB/colima.ran" -a -n "$(echo "$OUT" | grep 'VM start: swap 85% > 80%')")" "rc=$RC $OUT"
check "...the swap hook leaves a WARN in the log" "$(ok -n "$(grep "WARN test hook HEAVY_JOB_SWAP_PCT='85'" "$SB/store/heavy-job.log")")"
HEAVY_JOB_VM_PID= HEAVY_JOB_SWAP_PCT=40 DF_KB=$(( 9 * 1048576 )) hj --name colima --allow-vm --wait 1 -- "$SB/vmbin/colima" start
check "colima start at 9 GiB free disk -> not started (75)" "$(ok "$RC" = 75 -a ! -e "$SB/colima.ran" -a -n "$(echo "$OUT" | grep 'VM start: free disk 9 GiB < 10 GiB')")" "rc=$RC $OUT"
HEAVY_JOB_VM_PID= HEAVY_JOB_SWAP_PCT=80 DF_KB=$(( 10 * 1048576 )) hj --name colima --allow-vm --wait 1 -- "$SB/vmbin/colima" start
check "colima start at 80% swap and 10 GiB -> runs" "$(ok "$RC" = 0 -a "$(cat "$SB/colima.ran" 2>/dev/null)" = start)" "rc=$RC $OUT"
rm -f "$SB/colima.ran"
HEAVY_JOB_VM_PID= HEAVY_JOB_SWAP_PCT=95 hj --name colima --wait 1 -- "$SB/vmbin/colima" stop
check "colima stop at 95% swap -> runs (only a start is held)" "$(ok "$RC" = 0 -a "$(cat "$SB/colima.ran" 2>/dev/null)" = stop)" "rc=$RC $OUT"
rm -f "$SB/colima.ran"
HEAVY_JOB_VM_PID= HEAVY_JOB_SWAP_PCT=95 hj --name cleanup --allow-vm --wait 1 -- bash -c 'echo ran > "$0"' "$SB/vm5"
check "--allow-vm for a non-VM job (the cleanup) is not held by the swap rule" "$(ok "$RC" = 0 -a -f "$SB/vm5")" "rc=$RC $OUT"
HEAVY_JOB_VM_PID= HEAVY_JOB_SWAP_PCT=99 DF_KB=$(( 10 * 1048576 )) hj --name colima --vm-max-swap-pct 100 --vm-min-disk-gb 10 --wait 1 -- "$SB/vmbin/colima" start
check "--vm-max-swap-pct 100 lifts the swap rule" "$(ok "$RC" = 0 -a -e "$SB/colima.ran")" "rc=$RC $OUT"
rm -f "$SB/colima.ran"
# colima start leaves its VM daemon running: started with fd 9 closed, the daemon must not hold the lock (its own
# colima stop would wait for ever); the running VM is the 2b rule's business.
printf '#!/usr/bin/env bash\nsleep 30 >/dev/null 2>&1 &\necho $! > "%s/vmd.pid"\n' "$SB" > "$SB/vmbin/colima"; chmod +x "$SB/vmbin/colima"
clean; rm -f "$SB/vmd.pid"
HEAVY_JOB_VM_PID= HEAVY_JOB_SWAP_PCT=40 DF_KB=$(( 10 * 1048576 )) hj --name colima --allow-vm --wait 1 -- "$SB/vmbin/colima" start
check "colima start leaves a daemon: the job ends and the lock is free while the daemon runs" "$(ok "$RC" = 0 -a -s "$SB/vmd.pid" -a -n "$(lock_free && echo free)")" "rc=$RC $OUT"
kill "$(cat "$SB/vmd.pid" 2>/dev/null)" 2>/dev/null
echo "total = 3072.00M  used = 2764.80M  free = 307.20M  (encrypted)" > "$SB/swapusage"  # sysctl -n form
OUT="$(env -u HEAVY_JOB_SWAP_PCT HEAVY_JOB_VM_PID= HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name colima --wait 0 -- "$SB/vmbin/colima" start 2>&1)"; RC=$?
check "the macOS reading: sysctl vm.swapusage 2764.8/3072 MB = 90% -> not started" "$(ok "$RC" = 75 -a ! -e "$SB/colima.ran" -a -n "$(echo "$OUT" | grep 'VM start: swap 90% > 80%')")" "rc=$RC $OUT"
rm -f "$SB/swapusage"
OUT="$(env -u HEAVY_JOB_SWAP_PCT HEAVY_JOB_VM_PID= HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name colima --wait 0 -- "$SB/vmbin/colima" start 2>&1)"; RC=$?
check "unreadable swap -> a VM start does not start (75)" "$(ok "$RC" = 75 -a ! -e "$SB/colima.ran" -a -n "$(echo "$OUT" | grep 'VM start: swap unreadable')")" "rc=$RC $OUT"
level 70
# The real probe: a process that looks like Lima's host agent is found.
# No exec in the fake: exec would swap its command line for "sleep 30", and the probe would
# then see it only if it looked before the exec (a timing race; Pulzus 10697). The fake keeps
# its own command line and takes its sleep with it when killed.
mkdir -p "$SB/lima"
printf '#!/usr/bin/env bash\ntrap '"'"'kill $! 2>/dev/null; exit 0'"'"' TERM\nsleep 30 & wait\n' > "$SB/lima/limactl"; chmod +x "$SB/lima/limactl"
"$SB/lima/limactl" hostagent --pidfile x &
FAKE=$!; sleep 0.3
check "the probe's pattern finds the fake host agent itself (not a real VM of the host)" \
  "$(ok -n "$(pgrep -f '(^|/)limactl hostagent ' 2>/dev/null | grep -x "$FAKE")")" "fake=$FAKE pgrep=$(pgrep -f '(^|/)limactl hostagent ' | tr '\n' ' ')"
OUT="$(env -u HEAVY_JOB_VM_PID HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name probe --wait 0 -- bash -c 'echo ran > "$0"' "$SB/vm4" 2>&1)"; RC=$?
kill "$FAKE" 2>/dev/null; wait "$FAKE" 2>/dev/null
check "...and without the hook there is no WARN" "$(ok -z "$(echo "$OUT" | grep 'WARN test hook HEAVY_JOB_VM_PID')")" "$OUT"
check "without the hook, a running 'limactl hostagent' is detected (75)" "$(ok "$RC" = 75 -a ! -e "$SB/vm4" -a -n "$(echo "$OUT" | grep 'a Colima VM is running (limactl pid [0-9]')")" "rc=$RC $OUT"

hj --name x
check "no command -> usage error (64)" "$(ok "$RC" = 64)" "rc=$RC"
hj --min-free 20 --kill-below 30 -- true
check "--kill-below >= --min-free -> usage error (64)" "$(ok "$RC" = 64)" "rc=$RC"

echo "== point 4: detached supervisor (Klodel 34435: a context-guard restart killed a film export)"
level 80
hjd() { OUT="$(env HEAVY_JOB_DETACH=1 HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
      HEAVY_JOB_DF_KB=99999999 bash "$HJ" "$@" 2>&1)"; RC=$?; }
hjd --name d1 --wait 5 -- bash -c 'echo out-line; echo err-line >&2; exit 3'
check "detached: the caller relays stdout, stderr and the job's exit code (3)" \
  "$(ok "$RC" = 3 -a -n "$(echo "$OUT" | grep -x out-line)" -a -n "$(echo "$OUT" | grep -x err-line)")" "rc=$RC $OUT"
check "detached: the START line names the run" "$(ok -n "$(grep '\[d1 pid=.*START .* detached run=.*-d1-' "$SB/store/heavy-job.log")")" "$(tail -3 "$SB/store/heavy-job.log")"
r1="$(ls -1dt "$SB/store/heavy-jobs/"*-d1-* | head -1)"
check "detached: out/err/rc stay in the run dir" "$(ok "$(cat "$r1/rc")" = 3 -a -n "$(grep -x out-line "$r1/out")")" "$(ls "$r1")"

# the caller dies mid-run (what tmux kill-session did): the job must finish anyway
rm -f "$SB/d2"
( env HEAVY_JOB_DETACH=1 HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name d2 --wait 5 -- bash -c 'sleep 3; echo done > "$0"' "$SB/d2" >/dev/null 2>&1 ) &
CALLER=$!
sleep 1.5
r2="$(ls -1dt "$SB/store/heavy-jobs/"*-d2-* 2>/dev/null | head -1)"; SUP="$(sed -n 1p "$r2/pid" 2>/dev/null)"
SUP_PPID="$(ps -o ppid= -p "${SUP:-0}" 2>/dev/null | tr -d ' ')"
SUP_SID_OTHER="$( [ -n "$SUP" ] && [ "$(ps -o pgid= -p "$SUP" | tr -d ' ')" != "$(ps -o pgid= -p $$ | tr -d ' ')" ] && echo yes)"
pkill -TERM -P "$CALLER" 2>/dev/null; kill -TERM "$CALLER" 2>/dev/null; wait "$CALLER" 2>/dev/null
check "detached: the supervisor is not the caller's child (ppid 1) and not in its process group" "$(ok "$SUP_PPID" = 1 -a "$SUP_SID_OTHER" = yes)" "sup=$SUP ppid=$SUP_PPID"
# Wait for the supervisor's rc file too, not only the job's marker: the job writes d2, and the supervisor writes rc
# only after its next poll (up to HEAVY_JOB_POLL later) and the EXIT trap. Breaking on d2 alone read an empty rc
# whenever d2 landed just before a check tick (a loaded machine: two failed pre-push gates on 11-23; reproduced by
# shifting the job's end, agents/kernel/work/memgate-flake-1123/race-sweep.txt; a third failure on a quiet machine
# inside the gate's parallel vitest run). The EXIT trap releases the lock before it writes rc, so the lock check below
# is covered too. The run dir is looked up again while it is missing (a slow start under load). Bounded at about 20 s.
for _ in $(seq 1 67); do
  [ -n "$r2" ] || r2="$(ls -1dt "$SB/store/heavy-jobs/"*-d2-* 2>/dev/null | head -1)"
  [ -e "$SB/d2" ] && [ -n "$r2" ] && [ -e "$r2/rc" ] && break; sleep 0.3
done
check "detached: the caller is killed mid-run, the job still finishes" "$(ok -e "$SB/d2" -a "$(cat "$r2/rc" 2>/dev/null)" = 0)" "rc=$(cat "$r2/rc" 2>/dev/null) $(tail -3 "$SB/store/heavy-job.log")"
check "detached: the lock is free after it, no holder line left" "$(ok -n "$(lock_free && echo free)" -a ! -e "$SB/store/.heavy-job.holder")"

# --stop: the deliberate stop (the old Ctrl-C)
rm -f "$SB/d3"
( env HEAVY_JOB_DETACH=1 HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name d3 --wait 5 -- bash -c 'sleep 20; echo done > "$0"' "$SB/d3" >/dev/null 2>&1 ) &
CALLER=$!
sleep 2
STOP_OUT="$(HEAVY_JOB_STORE="$SB/store" bash "$HJ" --stop d3 2>&1)"; STOP_RC=$?
wait "$CALLER"; CALLER_RC=$?
r3="$(ls -1dt "$SB/store/heavy-jobs/"*-d3-* | head -1)"
check "--stop NAME: the detached job is stopped, rc 130 reaches the waiting caller" \
  "$(ok "$STOP_RC" = 0 -a "$(cat "$r3/rc" 2>/dev/null)" = 130 -a "$CALLER_RC" = 130 -a ! -e "$SB/d3")" "stop=$STOP_RC caller=$CALLER_RC rc=$(cat "$r3/rc" 2>/dev/null) $STOP_OUT"
sleep 1; pgrep -f 'sleep 20; echo done' >/dev/null && LEFT=yes || LEFT=no
check "--stop NAME: nothing of the job is left" "$(ok "$LEFT" = no)"
STOP_OUT="$(HEAVY_JOB_STORE="$SB/store" bash "$HJ" --stop nosuch 2>&1)"; STOP_RC=$?
check "--stop on an unknown name: rc 1" "$(ok "$STOP_RC" = 1)" "$STOP_OUT"

# the default: CLAUDECODE=1 detaches, --attached does not
OUT="$(env -u HEAVY_JOB_DETACH CLAUDECODE=1 HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name d4 --wait 5 -- true 2>&1)"
check "CLAUDECODE=1 without a flag: detached" "$(ok -n "$(grep '\[d4 pid=.*detached run=' "$SB/store/heavy-job.log")")" "$OUT"
OUT="$(env -u HEAVY_JOB_DETACH CLAUDECODE=1 HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --attached --name d5 --wait 5 -- true 2>&1)"
check "--attached: not detached" "$(ok -n "$(grep '\[d5 pid=.*START' "$SB/store/heavy-job.log")" -a -z "$(grep '\[d5 pid=.*detached' "$SB/store/heavy-job.log")")" "$OUT"
OUT="$(env -u HEAVY_JOB_DETACH -u CLAUDECODE HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name d6 --wait 5 -- true 2>&1)"
check "outside an agent session (launchd scripts): attached, as before" "$(ok -z "$(grep '\[d6 pid=.*detached' "$SB/store/heavy-job.log")")" "$OUT"

echo "== Viktor 34439: L1 nested call, L2 stale pid / name match, I1 modes, I2 old live run + --max-run"
# L1: the job calls heavy-job.sh itself (attached inside): the outer run's pid/rc must stay the outer's
hjd --name n1 --wait 5 -- bash -c 'env | grep -c "^HEAVY_JOB_RUN=" > "$0.env"; HEAVY_JOB_DETACH=0 bash "$1" --name n1in --wait 0 -- true; exit 4' "$SB/n1" "$HJ"
rn="$(ls -1dt "$SB/store/heavy-jobs/"*-n1-* | head -1)"
check "L1: the job does not see HEAVY_JOB_RUN" "$(ok "$(cat "$SB/n1.env" 2>/dev/null)" = 0)" "$(cat "$SB/n1.env" 2>/dev/null)"
check "L1: a heavy-job.sh inside the job leaves the outer rc alone (4 = the job's own)" "$(ok "$RC" = 4 -a "$(cat "$rn/rc")" = 4)" "rc=$RC file=$(cat "$rn/rc") $OUT"
# I1: modes
check "I1: the run dir is 0700, out/err 0600" "$(ok "$(stat -f %Lp "$rn")" = 700 -a "$(stat -f %Lp "$rn/out")" = 600 -a "$(stat -f %Lp "$rn/err")" = 600)" "$(stat -f '%Lp %N' "$rn" "$rn/out")"
# L2: a pid file whose pid is alive but is NOT that supervisor (pid reuse) -> --stop must not signal it
sleep 30 & FOREIGN=$!
fake="$SB/store/heavy-jobs/20260101-000000-l2-1"; mkdir -p "$fake"; printf '%s\n%s\n' "$FOREIGN" "Thu Jan  1 00:00:00 2026" > "$fake/pid"
STOP_OUT="$(HEAVY_JOB_STORE="$SB/store" bash "$HJ" --stop l2 2>&1)"; STOP_RC=$?
check "L2: --stop does not signal a reused pid (start time differs)" "$(ok "$STOP_RC" = 1 -a -n "$(kill -0 $FOREIGN 2>/dev/null && echo alive)")" "rc=$STOP_RC $STOP_OUT"
printf '%s\n%s\n' "$FOREIGN" "$(ps -o lstart= -p $FOREIGN)" > "$fake/pid"
STOP_OUT="$(HEAVY_JOB_STORE="$SB/store" bash "$HJ" --stop l2 2>&1)"; STOP_RC=$?
check "L2: ...nor a live process with the right start time that is not heavy-job.sh" "$(ok "$STOP_RC" = 1 -a -n "$(kill -0 $FOREIGN 2>/dev/null && echo alive)")" "rc=$STOP_RC $STOP_OUT"
kill $FOREIGN 2>/dev/null; wait $FOREIGN 2>/dev/null
# L2: name match is exact: a running "x-job" is not stopped by --stop job
( env HEAVY_JOB_DETACH=1 HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name x-job --wait 5 -- bash -c 'sleep 4; echo done > "$0"' "$SB/xjob" >/dev/null 2>&1 ) &
CALLER=$!; sleep 1.5
STOP_OUT="$(HEAVY_JOB_STORE="$SB/store" bash "$HJ" --stop job 2>&1)"; STOP_RC=$?
wait "$CALLER"
check "L2: --stop job does not stop a run named x-job" "$(ok "$STOP_RC" = 1 -a -e "$SB/xjob")" "rc=$STOP_RC $STOP_OUT"
# I2: a >2-day-old run dir whose supervisor still runs is kept by the cleanup; a dead one goes
( env HEAVY_JOB_DETACH=1 HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
    HEAVY_JOB_DF_KB=99999999 bash "$HJ" --name old --wait 5 -- sleep 6 >/dev/null 2>&1 ) &
CALLER=$!; sleep 1.5
rold="$(ls -1dt "$SB/store/heavy-jobs/"*-old-* | head -1)"; touch -t 202601010000 "$rold"
dead="$SB/store/heavy-jobs/20260101-000000-dead-1"; mkdir -p "$dead"; echo 0 > "$dead/rc"; touch -t 202601010000 "$dead"
hjd --name trig --wait 5 -- true
check "I2: the cleanup keeps an old run that still runs, removes an old finished one" "$(ok -d "$rold" -a ! -d "$dead")" "$(ls "$SB/store/heavy-jobs")"
wait "$CALLER"
# I2: --max-run
hjd --name mr --max-run 2 --wait 5 -- sleep 20
check "I2: --max-run 2 stops the job (70), logged" "$(ok "$RC" = 70 -a -n "$(grep '\[mr pid=.*WATCHDOG STOP: max run time 2 s' "$SB/store/heavy-job.log")")" "rc=$RC $(tail -2 "$SB/store/heavy-job.log")"

echo
echo "$((DONE-FAILS))/$DONE passed"
[ "$FAILS" = "0" ] || exit 1
