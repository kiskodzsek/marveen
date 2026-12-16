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

level 70; hj --name t1 -- bash -c 'echo ran > "$0"; exit 3' "$SB/ran1"
check "runs the job and passes its exit code through (3)" "$(ok "$RC" = 3 -a -f "$SB/ran1")" "rc=$RC $OUT"
check "the lock is released after the job" "$(ok ! -e "$LOCK")"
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

sleep 60 & LIVE=$!
mkdir "$LOCK"; echo "$LIVE other $(date +%s)" > "$LOCK/owner"
hj --wait 1 -- touch "$SB/ran5"
check "lock held by a live job -> not started (75), says who holds it" "$(ok "$RC" = 75 -a ! -e "$SB/ran5" -a -n "$(echo "$OUT" | grep 'lock held by: '"$LIVE"' other')")" "rc=$RC $OUT"
check "a refused start leaves the other job's lock alone" "$(ok -n "$(grep "^$LIVE " "$LOCK/owner" 2>/dev/null)")"
kill "$LIVE" 2>/dev/null; wait "$LIVE" 2>/dev/null
hj --wait 2 -- touch "$SB/ran6"
check "stale lock (owner pid dead) is taken over and the job runs" "$(ok "$RC" = 0 -a -f "$SB/ran6" -a ! -e "$LOCK")" "rc=$RC $OUT"

# L1 (Viktor 9013): pid reuse, ownerless locks, the takeover mutex, the race.
true & DEAD=$!; wait "$DEAD"
clean() { chflags nouappnd "$SB/store" 2>/dev/null; rm -rf "$LOCK" "$LOCK.takeover"; }
clean; sleep 60 & LIVE=$!
mkdir "$LOCK"; echo "$LIVE other 1000" > "$LOCK/owner"
hj --wait 2 -- touch "$SB/ran7"
check "owner pid alive but started after the lock (reused pid) -> taken over" "$(ok "$RC" = 0 -a -f "$SB/ran7")" "rc=$RC $OUT"
kill "$LIVE" 2>/dev/null; wait "$LIVE" 2>/dev/null

# FAIL-OPEN (Viktor 67903): kill -0 on a live pid the caller may not signal (pid 1; a signal-blocking sandbox; another
# uid) fails with EPERM, and the old owner_is_stale read ANY kill -0 failure as death, so it took a live owner's lock
# and two heavy jobs ran at once. Only ESRCH is death; the owner line must stay byte for byte.
clean; mkdir "$LOCK"; echo "1 other $(date +%s)" > "$LOCK/owner"; cp "$LOCK/owner" "$SB/owner-eperm.before"
hj --wait 2 -- touch "$SB/ran7b"
check "live owner that kill -0 answers with EPERM (pid 1) -> not taken over (75), job did not run" "$(ok "$RC" = 75 -a ! -e "$SB/ran7b")" "rc=$RC $OUT"
check "...and its owner file is unchanged, byte for byte" "$(ok -n "$(cmp -s "$LOCK/owner" "$SB/owner-eperm.before" && echo same)")"

# The lock is the owner FILE, not the folder (card b1ef18f0, 2026-12-16): the kc-v5 sandbox refuses rmdir below
# store/ (src/web/sandbox/kc-v5-template.ts:33-37), so a sandboxed release leaves an empty folder behind. An empty
# folder is a free lock; an owner file with no line yet is the "being written / died while writing" case.
clean; mkdir "$LOCK"
hj --wait 0 -- touch "$SB/ran8"
check "an empty lock folder (left by a sandboxed release) is free: the job runs at once" "$(ok "$RC" = 0 -a -f "$SB/ran8")" "rc=$RC $OUT"
clean; mkdir "$LOCK"; : > "$LOCK/owner"
hj --wait 1 -- touch "$SB/ran8b"
check "an empty owner file younger than 60 s is left alone (75)" "$(ok "$RC" = 75 -a ! -e "$SB/ran8b" -a -f "$LOCK/owner")" "rc=$RC $OUT"
touch -t 202001010000 "$LOCK/owner"
hj --wait 2 -- touch "$SB/ran9"
check "an empty owner file older than 60 s is taken over" "$(ok "$RC" = 0 -a -f "$SB/ran9" -a ! -e "$LOCK/owner")" "rc=$RC $OUT"

clean; mkdir "$LOCK"; : > "$LOCK/takeover"; echo "$DEAD gone 1000" > "$LOCK/owner"
hj --wait 1 -- touch "$SB/ran10"
check "a fresh takeover mutex blocks the takeover; the stale lock stays" "$(ok "$RC" = 75 -a ! -e "$SB/ran10" -a -n "$(grep "^$DEAD gone" "$LOCK/owner" 2>/dev/null)")" "rc=$RC $OUT"
touch -t 202001010000 "$LOCK/takeover"
hj --wait 3 -- touch "$SB/ran11"
check "a takeover mutex older than 60 s is cleared, then the job runs" "$(ok "$RC" = 0 -a -f "$SB/ran11" -a ! -e "$LOCK/owner" -a ! -e "$LOCK/takeover")" "rc=$RC $OUT"

# The pre-12-16 mutex was a folder next to the lock; one left by a sandboxed takeover must not block anything.
clean; mkdir "$LOCK.takeover"
hj --wait 0 -- touch "$SB/ran11b"
check "an old-style takeover folder does not block a free lock" "$(ok "$RC" = 0 -a -f "$SB/ran11b")" "rc=$RC $OUT"
clean; mkdir "$LOCK" "$LOCK.takeover"; echo "$DEAD gone 1000" > "$LOCK/owner"
hj --wait 2 -- touch "$SB/ran11c"
check "an old-style takeover folder does not block a stale-lock takeover" "$(ok "$RC" = 0 -a -f "$SB/ran11c")" "rc=$RC $OUT"

# Six waiters see the same stale owner at once; the jobs must never overlap.
clean; mkdir "$LOCK"; echo "$DEAD gone 1000" > "$LOCK/owner"; : > "$SB/race"
for i in 1 2 3 4 5 6; do
  ( env HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
      HEAVY_JOB_DF_KB=99999999 bash "$HJ" --wait 30 -- bash -c 'echo S >> "$0"; sleep 0.3; echo E >> "$0"' "$SB/race" >/dev/null 2>&1 ) &
done
wait
RACE="$(tr -d '\n' < "$SB/race")"
check "six waiters on one stale lock: all six ran, never two at once" "$(ok "$RACE" = SESESESESESE)" "sequence=$RACE"
check "no lock or takeover mutex is left behind" "$(ok ! -e "$LOCK/owner" -a ! -e "$LOCK/takeover")"

# M08 / M12 (Viktor 67903): two takeover branches the race above never reaches (its window is milliseconds), driven
# deterministically on the lock functions alone, sourced from the script (the "--- lock:" block up to "child=0").
# excl_create is wrapped so a live owner line appears at the exact step under test:
#   reread: right after this caller wins the takeover mutex -> the owner re-read must see it and keep it (9013 L1);
#   late:   right before the takeover's own take_lock -> try_lock must report the lock as not taken.
LOCKFNS="$SB/lockfns.sh"
sed -n '/^# --- lock: the OWNER FILE/,/^child=0$/p' "$HJ" | sed '$d' > "$LOCKFNS"
check "the lock functions were extracted from heavy-job.sh" "$(ok -n "$(grep '^try_lock()' "$LOCKFNS")" -a -n "$(grep '^owner_is_stale()' "$LOCKFNS")")"
tl() {  # $1: none | reread | late. Prints "<try_lock rc> <have_lock> <owner line>".
  rm -rf "$SB/tl.lock"; mkdir "$SB/tl.lock"; echo "$DEAD gone 1000" > "$SB/tl.lock/owner"
  ( MODE="$1"; LOCK="$SB/tl.lock"; NAME=tl; log() { :; }
    . "$LOCKFNS"
    eval "real_$(declare -f excl_create)"
    excl_create() {
      if [ "$MODE" = late ] && [ "$1" = "$LOCK/owner" ] && [ ! -e "$LOCK/owner" ]; then printf '%s\n' "$LIVELINE" > "$LOCK/owner"; fi
      real_excl_create "$@" || return 1
      if [ "$MODE" = reread ] && [ "$1" = "$LOCK/takeover" ]; then printf '%s\n' "$LIVELINE" > "$LOCK/owner"; fi
      return 0
    }
    try_lock; echo "$? $have_lock $(cat "$LOCK/owner" 2>/dev/null)" )
}
LIVELINE="$$ live $(date +%s)"; export LIVELINE
R="$(tl none)"
check "takeover harness: a dead owner is taken over (rc 0, have_lock 1)" "$(ok "${R%% *}" = 0 -a -n "$(echo "$R" | grep '^0 1 [0-9]* tl ')")" "$R"
R="$(tl reread)"
check "M08: a live owner written while the mutex is held is re-read and kept; try_lock 1" "$(ok "$R" = "1 0 $LIVELINE" -a ! -e "$SB/tl.lock/takeover")" "$R"
R="$(tl late)"
check "M12: an owner created just before the takeover's take_lock -> try_lock 1, no lock held" "$(ok "$R" = "1 0 $LIVELINE" -a ! -e "$SB/tl.lock/takeover")" "$R"
R="$( ( LOCK="$SB/tl.lock"; NAME=tl; log() { :; }; . "$LOCKFNS"; owner_is_stale "1 other $(date +%s)"; echo $? ) )"
check "owner_is_stale: pid 1 (kill -0 EPERM) with a fresh epoch is not stale" "$(ok "$R" = 1)" "rc=$R"
R="$( ( LOCK="$SB/tl.lock"; NAME=tl; log() { :; }; . "$LOCKFNS"; owner_is_stale "$DEAD gone $(date +%s)"; echo $? ) )"
check "owner_is_stale: a pid that is gone (ESRCH) is stale" "$(ok "$R" = 0)" "rc=$R"

# The sandbox itself (b1ef18f0): macOS uappnd on store/ refuses rmdir of a folder in it but lets the files inside the
# lock folder go, which is exactly the kc-v5 rule. Measured 2026-12-16: 14:24, 15:03 and 15:52 each start waited on
# the empty folder the previous sandboxed run left, until Klodel removed it by hand.
if [ "$(uname)" = Darwin ]; then
  clean
  chflags uappnd "$SB/store"
  hj --name sb1 --wait 0 -- touch "$SB/ran-sb1"
  check "sandbox: a job runs, and its release leaves at most an empty folder" "$(ok "$RC" = 0 -a -f "$SB/ran-sb1" -a ! -e "$LOCK/owner")" "rc=$RC $OUT"
  hj --name sb2 --wait 0 -- touch "$SB/ran-sb2"
  check "sandbox: the next job starts at once (no wait on the left-over folder)" "$(ok "$RC" = 0 -a -f "$SB/ran-sb2")" "rc=$RC $OUT"
  mkdir -p "$LOCK"; echo "$DEAD gone 1000" > "$LOCK/owner"
  hj --name sb3 --wait 2 -- touch "$SB/ran-sb3"
  check "sandbox: a stale owner is taken over, no takeover mutex left" "$(ok "$RC" = 0 -a -f "$SB/ran-sb3" -a ! -e "$LOCK/takeover" -a ! -e "$LOCK/owner")" "rc=$RC $OUT"
  echo "$DEAD gone 1000" > "$LOCK/owner"; : > "$SB/race-sb"
  for i in 1 2 3 4 5 6; do
    ( env HEAVY_JOB_STORE="$SB/store" HEAVY_JOB_POLL=1 MEMGATE_PROC_MEMINFO="$SB/no-such-meminfo" MEMGATE_SYSCTL="$SB/sysctl" \
        HEAVY_JOB_DF_KB=99999999 bash "$HJ" --wait 30 -- bash -c 'echo S >> "$0"; sleep 0.3; echo E >> "$0"' "$SB/race-sb" >/dev/null 2>&1 ) &
  done
  wait
  RACE="$(tr -d '\n' < "$SB/race-sb")"
  check "sandbox: six waiters on one stale lock, all ran, never two at once" "$(ok "$RACE" = SESESESESESE)" "sequence=$RACE"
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
check "the lock is released after a watchdog stop" "$(ok ! -e "$LOCK")"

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
check "...and takes no lock" "$(ok ! -e "$LOCK")"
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
check "detached: the lock is released after it" "$(ok ! -e "$SB/store/.heavy-job.lock")"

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
