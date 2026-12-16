#!/usr/bin/env bash
# heavy-job.sh -- run ONE heavy job at a time, only with free memory, under a watchdog.
#
# LEZÁRVA (card eed30a93 merged into b1ef18f0, Klodel 67944 A): the two fail-opens of the owner-file lock, (1) the
# old takeover mutex aged and removed in two steps, (2) a job orphaned by kill -9 of its supervisor running on while
# the lock read stale, are gone with it: the lock is a kernel lock (flock on the root folder /), see "--- lock:" below.
#
#   heavy-job.sh [--name N] [--min-free PCT] [--kill-below PCT] [--min-disk-gb GB] [--kill-disk-gb GB]
#                [--wait SEC] [--ignore-host-disk] [--ignore-host-swap] [--allow-vm]
#                [--vm-max-swap-pct PCT] [--vm-min-disk-gb GB]
#                -- <command> [args...]
#
# Why: the Mac mini (16 GB) panicked at 07:02:20 on 2026-10-20 ("no checkins
# from watchdogd in 93 seconds"). In the panic stackshot free memory was 871
# pages and the compressor held ~12 GiB, while an mflux image job (9.7 GB MLX
# peak), a 6 GB Colima VM, ollama and 14 claude sessions shared the machine.
# Nothing stopped two heavy jobs from overlapping, and the fleet memory gate
# was fail-open on macOS. This wrapper is the shared rule for mflux, whisper,
# render/video and `colima start`:
#
#   1. a single machine-wide lock (a flock on the root folder /): one heavy job at a time;
#   2. start only when free memory >= --min-free (default 40%), the data
#      volume has >= --min-disk-gb (default 5; it was 3 until card 024b8ac4:
#      on 2026-10-31 the disk filled in 11 minutes, Patrik TG 12573) free, and a fresh
#      store/.host-state (host-monitor.sh) is not warn/critical; otherwise wait up to --wait
#      seconds (default 600), then give up with exit 75. --ignore-host-disk
#      lets a warn/critical through when EVERY reason in it is the disk: the
#      disk cleanup (daily-cleanup.sh) needs it, since a low disk would block
#      the one job that frees disk. Any memory, swap, load or thermal reason
#      still blocks (Viktor 9834). --ignore-host-swap also lets through the
#      WARN-level swap reason ("swap 94%"): macOS gives swap back slowly, so
#      that warn can stand for hours while free memory is fine (2026-10-20
#      23:5x: swap 94%, free memory 57-62%), and it kept the disk cleanup from
#      ever starting. Free memory is still measured here (--min-free,
#      --kill-below). The CRITICAL swap reason ("swap 95% with free memory
#      20%") and every memory, load or thermal reason still block. Since
#      2026-10-30 (Patrik TG 11833, card 1350a5e6) the WARN-level swap reason
#      passes WITHOUT the flag too whenever free memory is >= --min-free: on
#      2026-10-28 host-monitor sat 13.7 h on a swap-only warn, with 31-64%
#      free memory at each warn entry (store/host-monitor.log). The swap reason
#      is checked after the free-memory floor, so in practice it no longer
#      blocks on its own. --ignore-host-swap stays for the
#      callers that pass it (same effect). Likewise since 2026-11-03 (Klodel 24390,
#      card a635c116) the WARN-level disk reason ("free disk 5 GiB": host-monitor
#      warns under 10 GiB) passes WITHOUT --ignore-host-disk: this script's own disk
#      floor (--min-disk-gb, default 5, measured this poll before the host state)
#      already decides the start, and the 10 GiB warn held every heavy job at 5-9 GiB
#      free, against the 5 GiB rule (2026-11-03 10:40-11:00, the recipe-book print
#      check: "host-monitor says warn (free disk 5 GiB)"). The CRITICAL disk reason
#      (< 3 GiB) still needs --ignore-host-disk;
#   2b. a running Colima/Lima VM counts as a held heavy job: other jobs wait
#      until `colima stop`. `colima start` returns as soon as the VM is up, so
#      the lock alone only serialised the start, while the VM kept its 6 GB
#      for hours (Viktor 9013 L2; on 2026-10-20 one ran from 10:34 outside
#      any lock). --allow-vm lets a job past it: the VM's own start
#      (`heavy-job.sh --name colima --allow-vm -- colima start`) and light
#      jobs such as the disk cleanup;
#   2c. a VM START (the command is colima or limactl with a `start` argument) also
#      needs swap use <= --vm-max-swap-pct (default 80) and free disk >= 10 GiB
#      (--vm-min-disk-gb). On 2026-11-03 16:41 the VM was started again minutes
#      after it had been stopped by hand at 11 GB swap and 0.9 GiB free disk, and
#      the Mac panicked at 16:56:57 (shared/cleanup-1103/panic-1103-elemzes.md,
#      Klodel 25411). --allow-vm does not lift this; only an explicit
#      --vm-max-swap-pct 100 --vm-min-disk-gb 0 does. Only the direct forms count
#      (`colima start`, `limactl start`): `bash -c "colima start"` or `env colima
#      start` is not seen, so this is a soft gate, not a boundary; mem-relief.sh
#      stops a VM that was started anyway;
#   3. while the job runs, a 3 s watchdog stops the WHOLE process group (TERM,
#      then KILL after 10 s) if free memory drops below --kill-below (default
#      25%) or the disk below --kill-disk-gb (default 3, never above
#      --min-disk-gb: a job started at 5.1 GiB must not die on its first
#      100 MB, and --min-disk-gb 0 means no disk floor at all). Exit 70 then, so the caller can
#      tell "the watchdog stopped it" from the job's own failure.
#
# Unreadable memory = do not start (exit 75). This is deliberately the
# opposite of fleet-memory-gate.sh, which fails open so a broken gate never
# freezes the fleet: a heavy job is optional work, and starting it blind is
# exactly what caused the panic.
#
# 5. FILM EXPORT GATES (retro R4, card 686f1b5f; Klodel 41236). A film export may start only after the
#    film gate and the size gate, whichever script starts it: on 2026-11-13 the Meséld el! v10 export ran
#    from a new script without ops/film_export_gate.py (Patrik TG 3735: "ezek a hibák ... előbb ki kellett
#    vna derüljenek.. nem render és export után"), and the v10c went out small and cut at the bottom (Patrik
#    csoport TG 5798: "7-8 masodperc utan emgint kicsi minden levagott az alba"). A command is a film export
#    when its text (every argument, also inside `bash -c "..."`) has `render.mjs` with an `export` word, a
#    `hyperframes`/`hf` `render`, or a .mp4/.mov/.webm path under shared/marketing/. Then both are required:
#      --film-gate "<stills dir>|<glob>"    ops/film_export_gate.py on the stills (fresh .ok, MAJSZTRO: MEHET)
#      --size-gate "<frames dir> [args]"    scripts/reel-size-gate.py on one rendered frame per second
#                                           (args: --end N --skip a,b --zone y1,y2)
#    or, for either, "nincs: <reason, >= 10 chars>" (not a marketing film, not a 9:16 product reel, ...),
#    which goes to store/heavy-job.log. A missing flag or a failing gate refuses with exit 77 before the
#    lock; the gates run once, on the caller side. Detection reads the command text, so a film export
#    hidden behind a script (`bash export.sh`) is not seen: the gate is for the direct render call, which
#    is where the fleet's export scripts start it. This is a discipline gate against a forgotten step, not a
#    security boundary (Viktor 41284 INFO 9): an agent can call the renderer directly, set HEAVY_JOB_RUN or
#    the *_GATE_BIN test overrides, waive with any 10-character reason (logged), or weaken --skip/--zone/--end;
#    paths with spaces in --size-gate are not supported (read -a).
#
# Exit codes: the job's own exit code; 77 = refused by a film export gate (point 5); 75 = not started (lock busy, low memory
# or disk, unreadable memory, until --wait ran out); 70 = stopped by the
# watchdog; 64 = usage error.
#
# Every start/stop/refusal is one line in store/heavy-job.log.
#
# 4. DETACHED by default from an agent session (CLAUDECODE=1; Klodel 34435): on 2026-11-09 16:20 Dave's
#    context-guard restart (tmux kill-session) took the session's shells and their children with it, and
#    heavy-job's own TERM handler stopped a 10-minute film export. Now the supervisor (lock, watchdog, job)
#    is double-forked into its own session under launchd: a dying caller no longer stops it. The caller
#    waits for it and relays its stdout/stderr and exit code as before; if the caller is killed, the job
#    runs on. Output and exit code also stay in store/heavy-jobs/<run>/{out,err,rc} (kept 2 days).
#    --attached keeps the old behaviour (the caller IS the supervisor; a signal stops the job);
#    --detach forces detaching outside an agent session; HEAVY_JOB_DETACH=0/1 is the env form.
#    Stop a detached job on purpose: heavy-job.sh --stop <name>  (TERM to its supervisor = the old Ctrl-C).
#    --max-run SEC stops the job (exit 70, like the watchdog) after SEC seconds; 0 (default) = no limit.
#    The run dir is 0700 (out/err 0600); the job never sees HEAVY_JOB_RUN (Viktor 34439).
# Test hooks: MEMGATE_PROC_MEMINFO / MEMGATE_SYSCTL (lib/mem-read.sh),
# HEAVY_JOB_STORE (state dir), HEAVY_JOB_LOCK_DIR (the folder flocked, default /),
# HEAVY_JOB_DF_KB (fixed free-disk KB), HEAVY_JOB_DF_KB_FILE
# (free-disk KB read from a file at every check),
# HEAVY_JOB_POLL (seconds between checks, default 3), HEAVY_JOB_DETACH (see point 4).

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STORE="${HEAVY_JOB_STORE:-$HERE/../store}"
LOCK="$STORE/.heavy-job.lock"
LOCK_DIR="${HEAVY_JOB_LOCK_DIR:-/}"
LOG="$STORE/heavy-job.log"
POLL="${HEAVY_JOB_POLL:-3}"

ORIG_ARGS=("$@")
# Viktor 34439 L1: the run dir reaches only the supervisor, never the job: a heavy-job.sh called by the job
# would otherwise write the outer run's pid/rc. Read once, unset, and passed to perl explicitly.
RUN_DIR="${HEAVY_JOB_RUN:-}"; unset HEAVY_JOB_RUN
SELF="$HERE/$(basename "${BASH_SOURCE[0]}")"
RUNS="$STORE/heavy-jobs"
DETACH="${HEAVY_JOB_DETACH:-}"
[[ -n "$DETACH" ]] || { [[ "${CLAUDECODE:-}" == "1" ]] && DETACH=1 || DETACH=0; }
MAX_RUN=0
FILM_GATE=""; SIZE_GATE=""
NAME="job"; MIN_FREE=40; KILL_BELOW=25; MIN_DISK_GB=5; KILL_DISK_GB=3; WAIT=600; IGNORE_HOST_DISK=0; IGNORE_HOST_SWAP=0; ALLOW_VM=0; VM_MAX_SWAP_PCT=80; VM_MIN_DISK_GB=10
usage() { echo "usage: heavy-job.sh [--attached|--detach] [--name N] [--min-free PCT] [--kill-below PCT] [--min-disk-gb GB] [--kill-disk-gb GB] [--wait SEC] [--ignore-host-disk] [--ignore-host-swap] [--allow-vm] [--vm-max-swap-pct PCT] [--vm-min-disk-gb GB] [--max-run SEC] [--film-gate SPEC] [--size-gate SPEC] -- cmd [args...]   |   heavy-job.sh --stop NAME" >&2; exit 64; }
num() { [[ "${1:-}" =~ ^[0-9]+$ ]] || usage; }
# Viktor 34439 L2: a run's supervisor is alive only if the pid file's pid still runs heavy-job.sh AND started
# at the recorded time (a SIGKILLed supervisor leaves its pid file; macOS reuses pids).
run_alive() { # <run dir> -> 0 if its supervisor still runs
  local sp st
  [[ -e "$1/rc" ]] && return 1
  sp="$(sed -n 1p "$1/pid" 2>/dev/null)"; st="$(sed -n 2p "$1/pid" 2>/dev/null)"
  [[ "$sp" =~ ^[0-9]+$ && -n "$st" ]] || return 1
  [[ "$(ps -o lstart= -p "$sp" 2>/dev/null)" == "$st" ]] || return 1
  [[ "$(ps -o command= -p "$sp" 2>/dev/null)" == *heavy-job.sh* ]]
}
# The run dir name is <yyyymmdd>-<hhmmss>-<NAME>-<caller pid>; true if it is exactly NAME (no "x-job-1" for "job").
run_named() { # <run dir> <name>
  local b="${1##*/}" core
  [[ "$b" =~ ^[0-9]{8}-[0-9]{6}-.+-[0-9]+$ ]] || return 1
  core="${b#*-*-}"; core="${core%-*}"
  [[ "$core" == "$2" ]]
}
# --stop NAME: TERM to the newest live detached supervisor of that name (its handler stops the job group).
if [[ "${1:-}" == "--stop" ]]; then
  [[ $# -eq 2 ]] || usage
  want="$(printf '%s' "$2" | tr -c 'A-Za-z0-9._-' '_' | cut -c1-40)"
  for d in $(ls -1dt "$RUNS"/*/ 2>/dev/null); do
    d="${d%/}"
    run_named "$d" "$want" && run_alive "$d" || continue
    sp="$(sed -n 1p "$d/pid")"
    kill -TERM "$sp" && { echo "heavy-job: stop sent to $want (supervisor pid $sp, run $d)" >&2; exit 0; }
  done
  echo "heavy-job: no running detached job named $want" >&2; exit 1
fi
while [[ $# -gt 0 ]]; do
  case "$1" in
    --attached)    DETACH=0; shift ;;
    --detach)      DETACH=1; shift ;;
    --name)        [[ $# -ge 2 ]] || usage; NAME="$2"; shift 2 ;;
    --min-free)    [[ $# -ge 2 ]] || usage; num "$2"; MIN_FREE="$2"; shift 2 ;;
    --kill-below)  [[ $# -ge 2 ]] || usage; num "$2"; KILL_BELOW="$2"; shift 2 ;;
    --min-disk-gb) [[ $# -ge 2 ]] || usage; num "$2"; MIN_DISK_GB="$2"; shift 2 ;;
    --kill-disk-gb) [[ $# -ge 2 ]] || usage; num "$2"; KILL_DISK_GB="$2"; shift 2 ;;
    --wait)        [[ $# -ge 2 ]] || usage; num "$2"; WAIT="$2"; shift 2 ;;
    --ignore-host-disk) IGNORE_HOST_DISK=1; shift ;;
    --ignore-host-swap) IGNORE_HOST_SWAP=1; shift ;;
    --allow-vm)    ALLOW_VM=1; shift ;;
    --vm-max-swap-pct) [[ "${2:-}" =~ ^[0-9]+$ ]] || usage; VM_MAX_SWAP_PCT="$2"; shift 2 ;;
    --vm-min-disk-gb)  [[ "${2:-}" =~ ^[0-9]+$ ]] || usage; VM_MIN_DISK_GB="$2"; shift 2 ;;
    --max-run)     [[ $# -ge 2 ]] || usage; num "$2"; MAX_RUN="$2"; shift 2 ;;
    --film-gate)   [[ $# -ge 2 ]] || usage; FILM_GATE="$2"; shift 2 ;;
    --size-gate)   [[ $# -ge 2 ]] || usage; SIZE_GATE="$2"; shift 2 ;;
    --) shift; break ;;
    *) usage ;;
  esac
done
[[ $# -ge 1 ]] || usage
(( KILL_BELOW < MIN_FREE )) || { echo "heavy-job: --kill-below must be lower than --min-free" >&2; exit 64; }
NAME="$(printf '%s' "$NAME" | tr -c 'A-Za-z0-9._-' '_' | cut -c1-40)"

mkdir -p "$STORE" 2>/dev/null
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') [$NAME pid=$$] $*" >>"$LOG" 2>/dev/null; echo "heavy-job: $*" >&2; }

# --- point 5: film export gates, once, on the caller side (the detached supervisor re-runs with RUN_DIR set) ---
FILM_GATE_BIN="${HEAVY_JOB_FILM_GATE_BIN:-$HERE/../ops/film_export_gate.py}"
SIZE_GATE_BIN="${HEAVY_JOB_SIZE_GATE_BIN:-$HERE/reel-size-gate.py}"
is_film_export() { # the whole command text
  local t="$*"
  [[ "$t" =~ render\.mjs ]] && [[ "$t" =~ (^|[[:space:]])export([[:space:]]|$) ]] && return 0
  [[ "$t" =~ (hyperframes|(^|[/[:space:]])hf)[[:space:]]+([^[:space:]]+[[:space:]]+)*render([[:space:]]|$) ]] && return 0
  [[ "$t" =~ shared/marketing/[^[:space:]\"\']*\.(mp4|mov|webm)([^[:alnum:]_.]|$) ]] && return 0
  return 1
}
gate_waived() { # <flag> <spec>: 0 if "nincs: <reason>" with a real reason (logged), 1 if not a waiver
  local r
  [[ "$2" =~ ^nincs: ]] || return 1
  r="${2#nincs:}"; r="${r#"${r%%[![:space:]]*}"}"
  (( ${#r} >= 10 )) || { log "REFUSED film export: $1 \"nincs:\" needs a reason of at least 10 characters"; exit 77; }
  log "film export: $1 waived: $r"
  return 0
}
if [[ -z "$RUN_DIR" ]] && is_film_export "$@"; then
  [[ -n "$FILM_GATE" && -n "$SIZE_GATE" ]] || {
    log "REFUSED film export without gates: give --film-gate \"<stills dir>|<glob>\" and --size-gate \"<frames dir> [--end N --skip a,b --zone y1,y2]\" (or \"nincs: <reason>\"); Patrik TG 3735, csoport TG 5798"
    exit 77; }
  if ! gate_waived --film-gate "$FILM_GATE"; then
    [[ "$FILM_GATE" == *"|"* ]] || { log "REFUSED film export: --film-gate must be \"<stills dir>|<glob>\""; exit 77; }
    [[ -f "$FILM_GATE_BIN" ]] || { log "REFUSED film export: film gate not found ($FILM_GATE_BIN)"; exit 77; }
    python3 -I "$FILM_GATE_BIN" "${FILM_GATE%%|*}" "${FILM_GATE#*|}" || { log "REFUSED film export: the film gate failed (${FILM_GATE%%|*})"; exit 77; }
  fi
  if ! gate_waived --size-gate "$SIZE_GATE"; then
    read -r -a size_args <<<"$SIZE_GATE"
    [[ -d "${size_args[0]}" ]] || { log "REFUSED film export: --size-gate frames dir not found (${size_args[0]})"; exit 77; }
    [[ -f "$SIZE_GATE_BIN" ]] || { log "REFUSED film export: size gate not found ($SIZE_GATE_BIN)"; exit 77; }
    python3 -I "$SIZE_GATE_BIN" "${size_args[@]}" || { log "REFUSED film export: the size gate failed (${size_args[0]})"; exit 77; }
  fi
  log "film export gates passed"
fi

# --- point 4: the caller side of a detached run. Everything below this block runs in the supervisor. ---
if (( DETACH )) && [[ -z "$RUN_DIR" ]]; then
  mkdir -p "$RUNS" || { echo "heavy-job: cannot create $RUNS" >&2; exit 75; }
  # runs older than 2 days go, unless their supervisor still runs (Viktor 34439 I2: mtime is the creation time)
  while IFS= read -r old; do run_alive "$old" || rm -rf -- "$old"; done < <(find "$RUNS" -mindepth 1 -maxdepth 1 -type d -mtime +2 2>/dev/null)
  run="$RUNS/$(date +%Y%m%d-%H%M%S)-$NAME-$$"
  # Viktor 34439 I1: the job's whole output is kept for 2 days, so the run dir is 0700 and out/err 0600; the
  # umask is set only in this subshell, so the job keeps its usual one.
  ( umask 077; mkdir "$run" && : >"$run/out" && : >"$run/err" ) || { echo "heavy-job: cannot create $run" >&2; exit 75; }
  # fork, setsid, fork: the supervisor is reparented to launchd, in its own session and process group, with
  # no terminal; neither the caller's process group nor a walk of its descendants reaches it.
  HEAVY_JOB_RUN="$run" /usr/bin/perl -e 'use POSIX (); my $p = fork; exit 71 unless defined $p; exit 0 if $p;
    POSIX::setsid(); $p = fork; exit 71 unless defined $p; exit 0 if $p; exec { $ARGV[0] } @ARGV or exit 72' \
    -- /bin/bash "$SELF" "${ORIG_ARGS[@]}" </dev/null >"$run/out" 2>"$run/err"
  sp=""
  for _ in $(seq 1 50); do sp="$(sed -n 1p "$run/pid" 2>/dev/null)"; [[ "$sp" =~ ^[0-9]+$ ]] && break; sleep 0.2; done
  [[ "$sp" =~ ^[0-9]+$ ]] || { echo "heavy-job: the detached supervisor did not start (run $run)" >&2; cat "$run/err" >&2; exit 75; }
  trap 'echo "heavy-job: caller stopped; the job runs on detached (supervisor pid $sp, run $run). Stop it: heavy-job.sh --stop $NAME" >&2; exit 130' INT TERM HUP
  o_off=0; e_off=0
  relay() { # file fd offset-var: copy what was appended since the last call
    local sz; sz="$(wc -c <"$1" 2>/dev/null | tr -d ' ')"; [[ "$sz" =~ ^[0-9]+$ ]] || return 0
    if (( sz > ${!3} )); then tail -c +$(( ${!3} + 1 )) "$1" | head -c $(( sz - ${!3} )) >&"$2"; printf -v "$3" '%s' "$sz"; fi
  }
  while kill -0 "$sp" 2>/dev/null && [[ ! -e "$run/rc" ]]; do relay "$run/out" 1 o_off; relay "$run/err" 2 e_off; sleep "$POLL"; done
  for _ in 1 2 3 4 5; do [[ -e "$run/rc" ]] && break; sleep 0.2; done
  relay "$run/out" 1 o_off; relay "$run/err" 2 e_off
  rc="$(cat "$run/rc" 2>/dev/null)"
  [[ "$rc" =~ ^[0-9]+$ ]] || { echo "heavy-job: the detached supervisor ended without an exit code (run $run)" >&2; exit 70; }
  exit "$rc"
fi
if [[ -n "$RUN_DIR" ]]; then
  printf '%s\n%s\n' "$$" "$(ps -o lstart= -p $$)" >"$RUN_DIR/pid"
  trap '' HUP
fi

. "$HERE/lib/mem-read.sh" || { echo "heavy-job: cannot load lib/mem-read.sh" >&2; exit 75; }

disk_free_kb() {
  # Test hooks: a fixed value, or a file read at every call (so a test can drop the disk mid-run).
  if [[ -n "${HEAVY_JOB_DF_KB_FILE:-}" ]]; then cat "$HEAVY_JOB_DF_KB_FILE" 2>/dev/null; return; fi
  if [[ -n "${HEAVY_JOB_DF_KB:-}" ]]; then echo "$HEAVY_JOB_DF_KB"; return; fi
  df -Pk "$STORE" 2>/dev/null | awk 'NR==2{print $4}'
}
MIN_DISK_KB=$(( MIN_DISK_GB * 1024 * 1024 ))
# The watchdog floor is the lower of the two (see the header, point 3).
(( KILL_DISK_GB <= MIN_DISK_GB )) || KILL_DISK_GB=$MIN_DISK_GB
KILL_DISK_KB=$(( KILL_DISK_GB * 1024 * 1024 ))

# host-monitor.sh's verdict (store/.host-state): a FRESH warn/critical blocks
# the start (it also covers swap, load and heat, which this script does not
# measure). A missing or stale file is ignored: no monitor installed, or it
# stopped running -- then the memory and disk checks above still apply.
host_state() {
  local b e r now; now="$(date +%s)"
  read -r b e r < "$STORE/.host-state" 2>/dev/null || return 0
  [[ "$e" =~ ^[0-9]+$ ]] || return 0
  (( now - e <= ${HEAVY_JOB_STATE_MAX_AGE:-300} )) || return 0
  [[ "$b" == "warn" || "$b" == "critical" ]] || return 0
  # The swap warn alone says nothing the free-memory floor does not: it passes
  # whenever free memory (measured this poll, before this check) is >= --min-free.
  local swap_ok=$IGNORE_HOST_SWAP
  [[ "${MEM_FREE_PCT:-}" =~ ^[0-9]+$ ]] && (( MEM_FREE_PCT >= MIN_FREE )) && swap_ok=1
  # The disk warn alone says nothing the disk floor (--min-disk-gb, checked before
  # this) does not: on a warn band it passes; a critical disk needs the flag.
  local disk_ok=$IGNORE_HOST_DISK
  [[ "$b" == "warn" ]] && disk_ok=1
  if (( disk_ok || swap_ok )) && [[ -n "$r" ]]; then
    # host-monitor joins its reasons with ';' ("free disk 2 GiB;swap 80%").
    # Only the exact warn forms pass: the critical swap reason carries
    # " with free memory N%" and does not match.
    local x others=0; local -a parts
    IFS=';' read -r -a parts <<< "$r"
    for x in "${parts[@]}"; do
      if (( disk_ok )) && [[ "$x" == "free disk "* ]]; then continue; fi
      # "swap N GB" is host-monitor's macOS form of the same warn (Klodel 26862).
      if (( swap_ok )) && [[ "$x" =~ ^swap\ [0-9]+(%|\ GB)$ ]]; then continue; fi
      others=1
    done
    (( others )) || return 0
  fi
  echo "$b (${r:-no reason})"
  return 0
}

# The pid of a running Colima/Lima VM (its `limactl hostagent`), or nothing.
# Test hook: HEAVY_JOB_VM_PID (set and empty = no VM).
vm_pid() {
  if [[ -n "${HEAVY_JOB_VM_PID+x}" ]]; then echo "$HEAVY_JOB_VM_PID"; return; fi
  pgrep -f '(^|/)limactl hostagent ' 2>/dev/null | head -1
}
# Is this job a VM start (point 2c)? colima/limactl as the command, `start` among its arguments.
VM_START=0
case "${1##*/}" in colima|limactl) for a in "${@:2}"; do [[ "$a" == start ]] && VM_START=1; done ;; esac
# Swap use in percent, or nothing when it cannot be read. Test hook: HEAVY_JOB_SWAP_PCT.
swap_pct() {
  if [[ -n "${HEAVY_JOB_SWAP_PCT+x}" ]]; then echo "$HEAVY_JOB_SWAP_PCT"; return; fi
  if [[ -r /proc/meminfo ]]; then
    awk '/^SwapTotal:/{t=$2}/^SwapFree:/{f=$2}END{if(t>0)printf "%d",(t-f)*100/t; else print 0}' /proc/meminfo
  else
    "${MEMGATE_SYSCTL:-/usr/sbin/sysctl}" -n vm.swapusage 2>/dev/null | awk '{t=$3;u=$6;gsub(/M/,"",t);gsub(/M/,"",u);if(t>0)printf "%d",u*100/t; else print 0}'
  fi
}
# Why a VM start must wait, or nothing. $1: the free disk in KB, measured this poll.
vm_start_block() {
  local sp; sp="$(swap_pct)"
  if [[ ! "$sp" =~ ^[0-9]+$ ]]; then echo "VM start: swap unreadable"; return; fi
  if (( sp > VM_MAX_SWAP_PCT )); then echo "VM start: swap ${sp}% > ${VM_MAX_SWAP_PCT}%"; return; fi
  if (( $1 < VM_MIN_DISK_GB * 1024 * 1024 )); then echo "VM start: free disk $(( $1 / 1048576 )) GiB < ${VM_MIN_DISK_GB} GiB"; fi
}
[[ -n "${HEAVY_JOB_SWAP_PCT+x}" ]] && log "WARN test hook HEAVY_JOB_SWAP_PCT='${HEAVY_JOB_SWAP_PCT}' overrides the swap reading"
# A stray export (e.g. from a test shell) would silently turn the VM rule off.
[[ -n "${HEAVY_JOB_VM_PID+x}" ]] && log "WARN test hook HEAVY_JOB_VM_PID='${HEAVY_JOB_VM_PID}' overrides the VM check"
[[ -n "${HEAVY_JOB_DF_KB_FILE:-}${HEAVY_JOB_DF_KB:-}" ]] && log "WARN test hook HEAVY_JOB_DF_KB${HEAVY_JOB_DF_KB_FILE:+_FILE} overrides the disk reading"
[[ -n "${HEAVY_JOB_LOCK_DIR+x}" ]] && log "WARN test hook HEAVY_JOB_LOCK_DIR='${HEAVY_JOB_LOCK_DIR}' replaces the machine-wide lock on /"

# --- lock: a KERNEL lock, flock(2) on the ROOT FOLDER / through fd 9 (card b1ef18f0, Klodel 67944 A, 67966 A, 67982) ---
# History. Until 2026-12-16 the lock was the folder store/.heavy-job.lock (mkdir / rm -rf); the kc-v5 sandbox refuses
# rmdir of any folder below store/ (src/web/sandbox/kc-v5-template.ts:33-37, the database-exfiltration rule), so every
# sandboxed run left an empty folder that the next start waited on until someone removed it by hand (14:24, 15:03,
# 15:52). Every owner-file design then had to decide "the owner is dead, take over", and every such measurement had a
# hole (Viktor 67903, 67918): EPERM read as death; the aged takeover mutex measured and removed in two steps; a job
# orphaned by kill -9 of its supervisor running on while the next job started. A flock on a lock FILE fixed those, but
# the file and its folder can be deleted, replaced or renamed from outside, and the next caller then locks a new inode
# while the old holder runs (Viktor 67965, four reproduced cases).
# The store folder was next (exec 9<"$STORE"), but it too can be renamed and made anew from outside the sandbox
# (Kernel's own probe 2026-12-16: SNE, two jobs at once); any path but / can.
# Now the lock is a flock(LOCK_EX|LOCK_NB) on an fd of the root folder / (exec 9<"$LOCK_DIR"; perl, as macOS has no
# flock(1)): / cannot be renamed, removed or replaced (rename(2) of / is refused: "Is a directory", measured), so no
# caller can be steered to another object. HEAVY_JOB_LOCK_DIR replaces it only for tests (a WARN line in the log).
# Any other program holding a flock on / blocks every heavy job: 75, and the line says another program may hold it
# (fail-closed by design, Klodel 67983).
# After the flock, "$LOCK_DIR" must still name that same folder (dev + inode of the fd and of the path), so a folder
# swapped mid-acquire (possible only under the test hook) is never taken. The job
# inherits fd 9: the lock is held while the supervisor OR any process of the job lives, and the kernel drops it when
# the last of them exits, however it dies. No stale rule, no takeover, no mutex, no lock file; releasing deletes
# nothing. "$STORE/.heavy-job.holder" ("pid name epoch") only names the holder; it is created O_EXCL|O_NOFOLLOW and
# read O_NONBLOCK|O_NOFOLLOW as a regular file only, so a symlink or FIFO there neither redirects a write nor hangs
# a read (and with it --wait).
# Exception: a VM START runs with fd 9 closed: `colima start` leaves a VM daemon running for hours, which would hold
# the lock and block its own `colima stop`; the running VM is its own rule (2b, vm_pid).
# Transition: an "$LOCK/owner" line is the pre-flock lock (mkdir era). It is honoured while its pid exists; only
# "No such process" (ESRCH) frees it, then the file is removed. EPERM, any other answer, or an owner path that is not
# a regular file keeps it.
have_lock=0
lock_why=""
# exit 0 = this process holds the flock on fd 9 and fd 9 is the folder at $1 now; 1 = held by another; 2/3 = no.
FLOCK_TRY='use Fcntl qw(:flock); open(my $fh, "<&=", 9) or exit 2; flock($fh, LOCK_EX|LOCK_NB) or exit 1;
  my @a = stat($fh); my @b = stat($ARGV[0]); exit 3 unless @b && -d _ && $a[0] == $b[0] && $a[1] == $b[1]; exit 0'
flock_try() { /usr/bin/perl -e "$FLOCK_TRY" "$LOCK_DIR"; }
# A regular file's first line, never following a link and never blocking on a FIFO; nothing (rc 1) otherwise.
read_regular() {
  /usr/bin/perl -e 'use Fcntl; sysopen(my $f, $ARGV[0], O_RDONLY|O_NONBLOCK|O_NOFOLLOW) or exit 1; -f $f or exit 1;
    my $l = <$f>; defined $l or exit 1; chomp $l; print substr($l, 0, 200), "\n"; exit 0' "$1" 2>/dev/null
}
# One O_EXCL|O_NOFOLLOW create: a symlink, FIFO or any file already there makes it fail instead of writing through it.
write_new() {
  /usr/bin/perl -e 'use Fcntl; sysopen(my $f, $ARGV[0], O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW, 0644) or exit 1;
    print $f "$ARGV[1]\n"; close $f or exit 1; exit 0' "$1" "$2" 2>/dev/null
}
HOLDER="$STORE/.heavy-job.holder"
# A pre-flock owner line still in force? 0 = yes (wait), 1 = no (none, or its pid is gone: removed).
old_owner_holds() {
  local line opid err
  [[ -e "$LOCK/owner" || -L "$LOCK/owner" ]] || return 1
  line="$(read_regular "$LOCK/owner")" || { lock_why="pre-flock owner $LOCK/owner is not a readable regular file"; return 0; }
  read -r opid _ <<< "$line"
  if [[ "$opid" =~ ^[0-9]+$ ]]; then
    err="$(export LC_ALL=C; kill -0 "$opid" 2>&1)" && { lock_why="pre-flock owner $line"; return 0; }
    [[ "$err" == *"No such process"* ]] || { lock_why="pre-flock owner $line (kill -0: ${err##*- })"; return 0; }
  elif [[ -n "$line" ]]; then
    lock_why="pre-flock owner line not understood: $line"; return 0
  fi
  log "pre-flock lock (owner: ${line:-none}) removed: its pid is gone"
  rm -f "$LOCK/owner" 2>/dev/null
  return 1
}
try_lock() {
  lock_why=""
  old_owner_holds && return 1
  { exec 9<"$LOCK_DIR"; } 2>/dev/null || { lock_why="cannot open $LOCK_DIR"; return 1; }
  local r=0; flock_try || r=$?
  if (( r != 0 )); then
    exec 9<&-
    if (( r == 1 )); then
      lock_why="$(read_regular "$HOLDER" || echo '? (no holder line: a process of the last job, or another program, holds it)')"
      lock_why+=" [flock on $LOCK_DIR]"
    else lock_why="$LOCK_DIR changed under the lock (rc $r)"; fi
    return 1
  fi
  have_lock=1
  rm -f "$HOLDER" 2>/dev/null; write_new "$HOLDER" "$$ $NAME $(date +%s)"
  return 0
}
# The holder line goes first, then fd 9: a job process that still runs keeps the lock until it exits.
release() {
  (( have_lock )) || return 0
  rm -f "$HOLDER" 2>/dev/null; exec 9<&-; have_lock=0
}

child=0
on_signal() {
  if (( child > 0 )); then kill -TERM -- "-$child" 2>/dev/null; fi
  log "interrupted, job stopped"; release; exit 130
}
trap on_signal INT TERM
trap 'ec=$?; release; [[ -n "$RUN_DIR" ]] && echo "$ec" >"$RUN_DIR/rc"' EXIT

# --- wait for lock + memory + disk ---
deadline=$(( $(date +%s) + WAIT )); reason=""
while :; do
  if ! mem_read; then
    reason="memory unreadable"
  elif (( MEM_FREE_PCT < MIN_FREE )); then
    reason="free memory ${MEM_FREE_PCT}% < ${MIN_FREE}%"
  elif d="$(disk_free_kb)"; [[ ! "$d" =~ ^[0-9]+$ ]] || (( d < MIN_DISK_KB )); then
    reason="free disk ${d:-?} KB < ${MIN_DISK_GB} GB"
  elif hs="$(host_state)"; [[ -n "$hs" ]]; then
    reason="host-monitor says $hs"
  elif vm="$(vm_pid)"; (( ! ALLOW_VM )) && [[ -n "$vm" ]]; then
    reason="a Colima VM is running (limactl pid $vm): it holds its memory until colima stop"
  elif vb="$( (( VM_START )) && vm_start_block "$d")"; [[ -n "$vb" ]]; then
    reason="$vb (colima stop / the dev servers first; see mem-relief.sh)"
  elif try_lock; then
    break
  else
    reason="lock held by: $lock_why"
  fi
  if (( $(date +%s) >= deadline )); then
    log "NOT STARTED after ${WAIT}s: $reason"; exit 75
  fi
  sleep "$POLL"
done

# Only the command's basename goes to the log: the full argv can carry a
# customer file path or a prompt, and a newline in it would forge a log line
# (Viktor 9013 I1).
cmd="$(printf '%s' "${1##*/}" | tr -c 'A-Za-z0-9._+-' '_' | cut -c1-60)"
log "START free=${MEM_FREE_PCT}% src=${MEM_SOURCE}${RUN_DIR:+ detached run=${RUN_DIR##*/}}: $cmd"
# Job control gives the background job its own process group, so the watchdog
# can stop the job AND everything it spawned (panna.sh -> mflux -> python).
set -m
if (( VM_START )); then "$@" 9>&- & else "$@" & fi
child=$!
set +m

stopped=""
started=$SECONDS
while kill -0 "$child" 2>/dev/null; do
  sleep "$POLL"
  kill -0 "$child" 2>/dev/null || break
  if ! mem_read; then
    stopped="memory unreadable while running"
  elif (( MEM_FREE_PCT < KILL_BELOW )); then
    stopped="free memory ${MEM_FREE_PCT}% < ${KILL_BELOW}%"
  elif d="$(disk_free_kb)"; [[ "$d" =~ ^[0-9]+$ ]] && (( d < KILL_DISK_KB )); then
    stopped="free disk ${d} KB < ${KILL_DISK_GB} GB"
  elif (( MAX_RUN > 0 && SECONDS - started >= MAX_RUN )); then
    # Viktor 34439 I2: a detached job no longer ends with its caller's session; --max-run bounds it (0 = no limit)
    stopped="max run time ${MAX_RUN} s"
  fi
  if [[ -n "$stopped" ]]; then
    kill -TERM -- "-$child" 2>/dev/null
    for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$child" 2>/dev/null || break; sleep 1; done
    kill -KILL -- "-$child" 2>/dev/null
    wait "$child" 2>/dev/null
    log "WATCHDOG STOP: $stopped"
    exit 70
  fi
done
wait "$child"; rc=$?
log "END rc=$rc"
exit "$rc"
