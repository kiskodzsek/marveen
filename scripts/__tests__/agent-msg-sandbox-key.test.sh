#!/usr/bin/env bash
# agent-msg.sh, sandboxed sender (card d2c4f99c P1, Klodel 60478, Viktor 60474 F4): when the shared token cannot be
# read for PERMISSION reasons, and only then, the sender's own agent key is used; every other case keeps the old
# FAIL, and nothing ever falls back to the shared token.
#
# The helper is copied into a temp root (its default token path is <root>/store/.dashboard-token); curl is a PATH stub
# that records the Authorization header. A PERMISSION error is made with chmod 000. Under a kc-v4/kc-v5 profile a file
# named .dashboard-token can be neither created nor looked up (block (3)): then the profile itself gives the PERMISSION
# error, and the two cases that need a readable or a missing shared token are reported SKIP (they run in CI).
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
HELPER="${HELPER_BIN:-$ROOT/scripts/agent-msg.sh}"
FAILS=0; N=0; SKIPS=0
ok() { N=$((N+1)); if [ "$2" = "0" ]; then echo "PASS  $1"; else echo "FAIL  $1${3:+  -- $3}"; FAILS=$((FAILS+1)); fi; }
skip() { SKIPS=$((SKIPS+1)); echo "SKIP  $1 -- $2"; }

[ -r "$HELPER" ] || { echo "FATAL: the helper is missing: $HELPER" >&2; exit 2; }

T="$(mktemp -d "${TMPDIR:-/tmp}/msgsbx.XXXXXX")"
trap 'chmod -R u+rwX "$T" 2>/dev/null; rm -rf "$T"' EXIT
BIN="$T/bin"; mkdir -p "$BIN"
cat > "$BIN/curl" <<'STUB'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  if [ "$1" = "-H" ]; then case "$2" in Authorization:*) printf '%s\n' "$2" >> "$AUTH_OUT";; esac; shift; fi
  shift
done
printf '{"id":7,"status":"pending"}\n200'
STUB
chmod +x "$BIN/curl"
printf '#!/usr/bin/env bash\nexit 0\n' > "$BIN/sleep"; chmod +x "$BIN/sleep"
# the reader accepts exactly one agent key (mvag_ + 43 characters, review Viktor 60558): well-shaped fake keys
RADAR_KEY="mvag_radar$(printf 'r%.0s' $(seq 1 38))"
KERNEL_KEY="mvag_kernel$(printf 'k%.0s' $(seq 1 37))"
NL_KEY="mvag_newline$(printf 'n%.0s' $(seq 1 36))"

# a fresh fake install: <r>/scripts/agent-msg.sh, <r>/store, <r>/agents
mkroot() {
  local r="$T/$1"
  mkdir -p "$r/scripts" "$r/store/mod-state" "$r/agents"
  cp "$HELPER" "$r/scripts/agent-msg.sh"
  echo "$r"
}
ownkey() { mkdir -p "$1/agents/$2/.claude-config"; printf '%s\n' "$3" > "$1/agents/$2/.claude-config/agent-api-key"; }
# the shared token, made unreadable; rc 1 when the profile already refuses creating it
shared_denied() { if printf 'shared-token\n' > "$1/store/.dashboard-token" 2>/dev/null; then chmod 000 "$1/store/.dashboard-token"; fi; return 0; }

send() { # <root> <from> [env...]; SCRIPT=<path> calls the helper through another path
  local r="$1" from="$2"; shift 2
  local script="${SCRIPT:-$r/scripts/agent-msg.sh}"
  rm -f "$T/auth.txt"
  OUT="$(env PATH="$BIN:$PATH" AUTH_OUT="$T/auth.txt" MARVEEN_QUEUE_WARN_AT=0 \
    MARVEEN_HOMOGLYPH_BIN="$ROOT/scripts/lib/homoglyph.py" MARVEEN_MSG_GATE_BIN="$ROOT/scripts/lib/msg_gate.py" \
    MARVEEN_MAJSZTRO_STATE="$T/none.json" "$@" /bin/bash "$script" "$from" hex "sima uzenet" 2>&1)"
  RC=$?
  AUTH="$(cat "$T/auth.txt" 2>/dev/null | head -1)"
}

# Under a kc-v4/kc-v5 profile neither a file named .dashboard-token nor another agent's agent-api-key can be created
# (blocks (3), (7)), so the fake install below cannot be built: those cases run in CI. The profile's own behaviour on
# the real files (PermissionError on the shared token, the own key readable) is measured live, not here.
CAN_FAKE=1
PROBE0="$T/probe0"; mkdir -p "$PROBE0/store" "$PROBE0/agents/radar/.claude-config"
{ printf 'x\n' > "$PROBE0/store/.dashboard-token" && printf 'x\n' > "$PROBE0/agents/radar/.claude-config/agent-api-key"; } 2>/dev/null || CAN_FAKE=0
if [ "$CAN_FAKE" = 1 ]; then
# 1. shared token PERMISSION, own key present -> the own key, OK
r="$(mkroot a)"; shared_denied "$r"; ownkey "$r" radar "$RADAR_KEY"
send "$r" radar
ok "permission error + own key: sent" "$([ "$RC" = 0 ] && printf '%s' "$OUT" | grep -q '^OK id=7' && echo 0 || echo 1)" "rc=$RC out=$OUT"
ok "permission error + own key: Bearer is the own key" "$([ "$AUTH" = "Authorization: Bearer $RADAR_KEY" ] && echo 0 || echo 1)" "auth='$AUTH'"

# 2. shared token PERMISSION, own key missing -> FAIL, curl never called
r="$(mkroot b)"; shared_denied "$r"
send "$r" radar
ok "permission error, no own key: FAIL rc 1" "$([ "$RC" = 1 ] && printf '%s' "$OUT" | grep -q 'own agent key is not readable' && echo 0 || echo 1)" "rc=$RC out=$OUT"
ok "permission error, no own key: nothing sent" "$([ -z "$AUTH" ] && echo 0 || echo 1)" "auth='$AUTH'"

# 3. another agent's key only -> FAIL (the path is the sender's own, no search)
r="$(mkroot c)"; shared_denied "$r"; ownkey "$r" kernel "$KERNEL_KEY"
send "$r" radar
ok "only another agent's key: FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH'"

# 4. own key present but unreadable -> FAIL
r="$(mkroot d)"; shared_denied "$r"; ownkey "$r" radar "$RADAR_KEY"; chmod 000 "$r/agents/radar/.claude-config/agent-api-key"
send "$r" radar
ok "own key unreadable: FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH'"

# 5. a non-canonical from -> FAIL before any path is built
for bad in 'Radar' '../kernel' 'radar/../kernel' '-radar' 'radar x' ''; do
  r="$(mkroot "e$N")"; shared_denied "$r"; ownkey "$r" kernel "$KERNEL_KEY"; ownkey "$r" radar "$RADAR_KEY"
  send "$r" "$bad"
  ok "from '$bad': FAIL, nothing sent" "$([ "$RC" != 0 ] && [ -z "$AUTH" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
done

# 5b. a newline in from (review Viktor 60506 class 1): the id is matched as a WHOLE string, so a folder whose name
# holds a newline -- a real one with its own key file, or a link to another agent's folder -- is never used
NL=$'\n'
for bad in "radar${NL}x" "radar${NL}" "${NL}radar" "Radar${NL}radar" "dave${NL}kernel"; do
  r="$(mkroot "n$N")"; shared_denied "$r"; ownkey "$r" kernel "$KERNEL_KEY"; ownkey "$r" radar "$RADAR_KEY"
  if [ "$bad" = "dave${NL}kernel" ]; then ln -s "$r/agents/kernel" "$r/agents/$bad"; else ownkey "$r" "$bad" "$NL_KEY"; fi
  send "$r" "$bad"
  ok "from with a newline ($(printf '%s' "$bad" | tr '\n' '|')): FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
done

# 5c. a link on the own key's way (class 2): the key file, the .claude-config folder or the agent folder pointing at
# another agent's key -> FAIL, nothing sent
for shape in key-file config-dir agent-dir; do
  r="$(mkroot "l$shape")"; shared_denied "$r"; ownkey "$r" kernel "$KERNEL_KEY"
  case "$shape" in
    key-file) mkdir -p "$r/agents/radar/.claude-config"; ln -s "$r/agents/kernel/.claude-config/agent-api-key" "$r/agents/radar/.claude-config/agent-api-key" ;;
    config-dir) mkdir -p "$r/agents/radar"; ln -s "$r/agents/kernel/.claude-config" "$r/agents/radar/.claude-config" ;;
    agent-dir) ln -s "$r/agents/kernel" "$r/agents/radar" ;;
  esac
  send "$r" radar
  ok "a link on the own key's way ($shape): FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'through a link\|not readable' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
done

# 5c2. the own key a hard link to another agent's key, or longer than 4096 bytes (review Viktor 60550) -> FAIL
r="$(mkroot hl)"; shared_denied "$r"; ownkey "$r" kernel "$KERNEL_KEY"; mkdir -p "$r/agents/radar/.claude-config"
ln "$r/agents/kernel/.claude-config/agent-api-key" "$r/agents/radar/.claude-config/agent-api-key"
send "$r" radar
ok "own key a hard link to another agent's key: FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'hard link' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
r="$(mkroot big)"; shared_denied "$r"; ownkey "$r" radar "$RADAR_KEY$(printf 'x%.0s' $(seq 1 5000))"
send "$r" radar
ok "own key file longer than 4096 bytes: FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'too long' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"

# 5d. an empty or whitespace-only own key (class 3) -> FAIL, no empty Bearer
for empty in '' '   '; do
  r="$(mkroot "y$N")"; shared_denied "$r"; ownkey "$r" radar "$empty"
  send "$r" radar
  ok "own key empty ('$empty'): FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'no agent key' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
done

# 5d2. the content is exactly one agent key (review Viktor 60558): a size of 4096 bytes passes, 4097 does not; anything
# but mvag_ + 43 characters with trailing whitespace only (a non-key word, leading whitespace, a NUL, a non-ASCII byte,
# two keys) is a FAIL, nothing is sent
r="$(mkroot k4096)"; shared_denied "$r"; mkdir -p "$r/agents/radar/.claude-config"
{ printf '%s' "$RADAR_KEY"; printf ' %.0s' $(seq 1 $((4096 - ${#RADAR_KEY}))); } > "$r/agents/radar/.claude-config/agent-api-key"
send "$r" radar
ok "own key file of 4096 bytes (key + trailing spaces): sent with the key" "$([ "$RC" = 0 ] && [ "$AUTH" = "Authorization: Bearer $RADAR_KEY" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
r="$(mkroot k4097)"; shared_denied "$r"; mkdir -p "$r/agents/radar/.claude-config"
{ printf '%s' "$RADAR_KEY"; printf ' %.0s' $(seq 1 $((4097 - ${#RADAR_KEY}))); } > "$r/agents/radar/.claude-config/agent-api-key"
send "$r" radar
ok "own key file of 4097 bytes: FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'too long' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
for shape in word lead nul nonascii two; do
  r="$(mkroot "c$shape")"; shared_denied "$r"; mkdir -p "$r/agents/radar/.claude-config"; kf="$r/agents/radar/.claude-config/agent-api-key"
  case "$shape" in
    word) printf 'radar-own-key\n' > "$kf" ;;
    lead) printf ' %s\n' "$RADAR_KEY" > "$kf" ;;
    nul) printf '%s\0x\n' "$RADAR_KEY" > "$kf" ;;
    nonascii) printf '%s\303\251\n' "${RADAR_KEY%?}" > "$kf" ;;
    two) printf '%s\n%s\n' "$RADAR_KEY" "$KERNEL_KEY" > "$kf" ;;
  esac
  send "$r" radar
  ok "own key content not one agent key ($shape): FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'no agent key' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
done

# 5d3. a FIFO in the key's place: a FAIL at once, not a hang (opened without blocking; a 10 s alarm kills the whole process group, so a regression is a FAIL rc 124, not a hung run)
r="$(mkroot fifo)"; shared_denied "$r"; mkdir -p "$r/agents/radar/.claude-config"; mkfifo "$r/agents/radar/.claude-config/agent-api-key"
rm -f "$T/auth.txt"
OUT="$(env PATH="$BIN:$PATH" AUTH_OUT="$T/auth.txt" MARVEEN_QUEUE_WARN_AT=0 MARVEEN_HOMOGLYPH_BIN="$ROOT/scripts/lib/homoglyph.py" \
  MARVEEN_MSG_GATE_BIN="$ROOT/scripts/lib/msg_gate.py" MARVEEN_MAJSZTRO_STATE="$T/none.json" \
  perl -e '$p = fork; if (!$p) { setpgrp(0, 0); exec @ARGV } $SIG{ALRM} = sub { kill "KILL", -$p; exit 124 }; alarm 10; waitpid($p, 0); exit($? >> 8)' /bin/bash "$r/scripts/agent-msg.sh" radar hex "sima uzenet" 2>&1)"; RC=$?
AUTH="$(cat "$T/auth.txt" 2>/dev/null | head -1)"
ok "own key a FIFO: FAIL without hanging, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'not a regular file' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"

# 5d4. the own key a hard link to a file outside the tree -> FAIL (two names), nothing sent
r="$(mkroot hlo)"; shared_denied "$r"; mkdir -p "$r/agents/radar/.claude-config" "$T/outside-hlo"
printf '%s\n' "$RADAR_KEY" > "$T/outside-hlo/k"; ln "$T/outside-hlo/k" "$r/agents/radar/.claude-config/agent-api-key"
send "$r" radar
ok "own key a hard link to a file outside the tree: FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'hard link' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"

# 5e. the helper called through a link to the install root still finds the own key (the root is resolved)
r="$(mkroot s)"; shared_denied "$r"; ownkey "$r" radar "$RADAR_KEY"; ln -s "$r" "$T/alias-s"
send "$T/alias-s" radar
ok "called through a linked install root: own key used" "$([ "$RC" = 0 ] && [ "$AUTH" = "Authorization: Bearer $RADAR_KEY" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"

# 5f. the helper called through a link to the script from OUTSIDE the tree (review Viktor 60558 OVERBLOCK): its own path
# is resolved first, so the base is the install it lives in and the own key is used
r="$(mkroot so)"; shared_denied "$r"; ownkey "$r" radar "$RADAR_KEY"; mkdir -p "$T/outside-so"; ln -s "$r/scripts/agent-msg.sh" "$T/outside-so/msg.sh"
SCRIPT="$T/outside-so/msg.sh" send "$r" radar
ok "called through a link to the script from outside the tree: own key used" "$([ "$RC" = 0 ] && [ "$AUTH" = "Authorization: Bearer $RADAR_KEY" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"

else
  for c in "permission error + own key: sent with the own key" "permission error, no own key: FAIL" "only another agent's key: FAIL" "own key unreadable: FAIL" "non-canonical from: FAIL (6 shapes)" "newline in from: FAIL (5 shapes)" "link on the own key's way: FAIL (3 shapes)" "empty own key: FAIL (2 shapes)" "own key a hard link or too long: FAIL (2 shapes)" "own key 4096 bytes: sent" "own key 4097 bytes: FAIL" "own key content not one agent key: FAIL (5 shapes)" "own key a FIFO: FAIL without hanging" "own key a hard link outside the tree: FAIL" "linked install root: own key used" "linked script from outside the tree: own key used"; do
    skip "$c" "a sandbox profile refuses creating the fake key and token files here"
  done
fi

# 6. MARVEEN_TOKEN_FILE set and unreadable -> the old FAIL, no switch to the own key
r="$(mkroot f)"; shared_denied "$r"; ownkey "$r" radar "$RADAR_KEY"
printf 'explicit\n' > "$T/explicit-tok"; chmod 000 "$T/explicit-tok"
send "$r" radar MARVEEN_TOKEN_FILE="$T/explicit-tok"
ok "explicit token file unreadable: old FAIL, own key unused" "$([ "$RC" = 1 ] && printf '%s' "$OUT" | grep -q 'no token file' && [ -z "$AUTH" ] && echo 0 || echo 1)" "rc=$RC out=$OUT auth='$AUTH'"

# 7. explicit readable token file -> used as given (old path)
send "$r" radar MARVEEN_TOKEN_FILE="$T/ok-tok" ; : # file missing on purpose first
printf 'explicit-ok\n' > "$T/ok-tok"
send "$r" radar MARVEEN_TOKEN_FILE="$T/ok-tok"
ok "explicit readable token file: used as given" "$([ "$RC" = 0 ] && [ "$AUTH" = 'Authorization: Bearer explicit-ok' ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH'"

# 7b. explicit token file empty, whitespace-only, or a directory -> FAIL, no empty Bearer (review Viktor 60506 class 3)
printf '' > "$T/empty-tok"; printf '  \n\n' > "$T/blank-tok"; mkdir -p "$T/dir-tok"
for f in "$T/empty-tok" "$T/blank-tok" "$T/dir-tok"; do
  send "$r" radar MARVEEN_TOKEN_FILE="$f"
  ok "explicit token $(basename "$f"): FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && printf '%s' "$OUT" | grep -q 'empty' && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
done

# Cases that need a READABLE or a MISSING shared token: impossible under a profile that refuses the name.
if [ "$CAN_FAKE" = 1 ]; then
  # 8. shared readable -> the shared token, the own key ignored (the old path, unchanged)
  r="$(mkroot g)"; printf 'shared-token\n' > "$r/store/.dashboard-token"; ownkey "$r" radar "$RADAR_KEY"
  send "$r" radar
  ok "shared token readable: used, own key ignored" "$([ "$RC" = 0 ] && [ "$AUTH" = 'Authorization: Bearer shared-token' ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH'"
  # 8b. shared token an empty file or a directory -> FAIL, no empty Bearer (on the base these sent "Bearer ")
  r="$(mkroot g2)"; : > "$r/store/.dashboard-token"; ownkey "$r" radar "$RADAR_KEY"
  send "$r" radar
  ok "shared token empty file: FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
  r="$(mkroot g3)"; mkdir "$r/store/.dashboard-token"; ownkey "$r" radar "$RADAR_KEY"
  send "$r" radar
  ok "shared token a directory: FAIL, nothing sent" "$([ "$RC" = 1 ] && [ -z "$AUTH" ] && echo 0 || echo 1)" "rc=$RC auth='$AUTH' out=$OUT"
  # 9. shared MISSING (ENOENT) -> the old FAIL, no switch to the own key
  r="$(mkroot h)"; ownkey "$r" radar "$RADAR_KEY"
  send "$r" radar
  ok "shared token missing: old FAIL, own key unused" "$([ "$RC" = 1 ] && printf '%s' "$OUT" | grep -q 'no token file' && [ -z "$AUTH" ] && echo 0 || echo 1)" "rc=$RC out=$OUT auth='$AUTH'"
else
  skip "shared token readable: used, own key ignored" "a sandbox profile refuses the name .dashboard-token here"
  skip "shared token missing: old FAIL, own key unused" "a sandbox profile refuses the name .dashboard-token here"
  skip "shared token empty file or directory: FAIL (2 shapes)" "a sandbox profile refuses the name .dashboard-token here"
fi

echo "---"; echo "$((N-FAILS))/$N passed, $SKIPS skipped"
# In CI (no profile) a skipped case would be a vacuous pass.
if [ -n "${CI:-}" ] && [ "$SKIPS" != 0 ]; then echo "FAIL  $SKIPS case(s) skipped under CI"; exit 1; fi
[ "$FAILS" = "0" ]
