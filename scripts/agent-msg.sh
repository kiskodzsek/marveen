#!/usr/bin/env bash
# agent-msg.sh -- reliable inter-agent message send for the Marveen fleet.
#
# WHY: the common `curl -s ... >/dev/null && echo sent` pattern is DANGEROUS -- curl exits 0 even when
# the server REJECTED the request (401/400/5xx), producing a SILENT send failure: the recipient never
# gets the message and two agents can wait on each other forever. The /api/messages router itself is
# fine (HTTP 200 + a message id); the bug is that the SENDER never checks the result. This helper checks
# the HTTP status AND the returned message id, and RETRIES on failure. A message counts as sent only
# when an id came back.
#
# Usage:  bash scripts/agent-msg.sh [--urgent] <from> <to> "<content>"
#   --urgent (Klodel 35737, Patrik group TG 4465 "mehet"): the message jumps the recipient's queue and is typed
#   into its pane even while it is busy (Claude Code takes it in at the running turn's next step); never into a
#   permission prompt, a first-run gate or the usage limit. Only for what carries Patrik's or Balázs's request
#   (CLAUDE.md "SÜRGŐS ÜZENET ÉS KÖZVETLEN ÁTADÁS"); everything else stays normal.
#   content: plain text (quotes / newlines OK) -- the body is built with json.dumps (no quoting pitfalls).
#   large / multi-line content may come from STDIN when the 3rd arg is "-":
#     echo "<long text>" | bash scripts/agent-msg.sh <from> <to> -
# Output: success -> "OK id=<n> queue=<depth> (~<n> min)"; failure -> "FAIL <reason>"
#         + a line in store/agent-msg-failures.log, exit 1.
#   The queue fields come from the POST response: a message is accepted instantly
#   but only DELIVERED into an idle gap in the recipient's pane, which on a busy
#   agent was measured at 80+ minutes. "queue=" is the recipient's pending count
#   including this message; "(~n min)" is the median delivery delay of its recent
#   messages and is OMITTED when there is no history (unknown is not "instant").
#   Both are absent against a server that does not return them, so the line is
#   then exactly "OK id=<n>" as before.
#   At MARVEEN_QUEUE_WARN_AT (default 3) or more waiting, a stderr notice says so
#   at the moment the sender decides whether to send the next one.
#
# LOG FORMAT, store/agent-msg-failures.log (tab-separated, one line per failure):
#   <YYYY-MM-DD HH:MM:SS>  FAIL  from=<a>  to=<b>  url=<endpoint>  http=<code>  resp=<first 200 bytes>
# CHANGED 2026-09: the `url=` field is NEW. It was added together with the
# env-overridable base URL, because from that point a failure can mean "posted to
# the wrong address" and the old line could not distinguish that from a dead
# server. A parser written against the pre-2026-09 format sees one extra field;
# parse by the `key=` names, not by position.
# Env:
#   MARVEEN_API_BASE   full base URL, e.g. https://marveen.example.com (overrides host+port)
#   MARVEEN_WEB_PORT   port for the default localhost base (default 3420)
#   MARVEEN_TOKEN_FILE bearer token file (default <repo>/store/.dashboard-token)
#   MARVEEN_HOMOGLYPH_BIN  the checker (default <repo>/scripts/lib/homoglyph.py)
#   MARVEEN_QUEUE_WARN_AT  queue depth that triggers the stderr notice (default 3, 0 = off)
#   MARVEEN_MAJSZTRO_STATE Majsztro's usage state (default <repo>/store/mod-state/majsztro.json)
#   MARVEEN_MSG_GATE_BIN   the send gate (default <repo>/scripts/lib/msg_gate.py; its own env is documented there)
# Exit 3: a gate refused the text (homoglyph, secret shape, Majsztro length/e-mail); exit 4: a gate crashed.
# MAJSZTRO SUBSTITUTE COPY (Klodel 36866, CLAUDE.md MÁJSZTRÓ HELYETTES): on 2026-11-10 18:35 Radar delivered research
# Patrik was waiting for to Majsztro while his budget stood at 100 %; Patrik asked "Na?" (private TG 17341) before it
# reached Klodel, who substitutes for Majsztro then. So after a successful send to majsztro, when his seven_day limit
# is >= 100 % or his five_hour limit is >= 100 % before its resetsAt (the same rule as majsztro_budget_full() in
# scripts/hooks/product-image-gate.py), the same text goes to klodel too, prefixed "[MAJSZTRO-HELYETTES MÁSOLAT]".
# Not when klodel himself is the sender. A missing or unreadable state file means no copy. A failed copy does not
# fail the send (the original was accepted): it is said on stderr and logged.
# MEASURED 2026-09-13: a remote agent runs this helper OUTSIDE this repo, where localhost:3420
# does not exist -- it had to fall back to raw curl, i.e. exactly the unchecked pattern this file was
# written to eliminate. A hardcoded base URL silently un-installs the helper for everyone not on this
# VM, so the base is env-overridable and the two endpoints stay ONE script.
set -uo pipefail

# base dir = the parent of this script's dir (scripts/..), so it works from any CWD / any install. The script's own
# path is resolved first (review Viktor 60558): called through a link from outside the tree, the base is still the
# install the script lives in, not the link's folder.
SELF="$(python3 -I -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "${BASH_SOURCE[0]}" 2>/dev/null)" || SELF=""
[ -n "$SELF" ] || SELF="${BASH_SOURCE[0]}"
BASE="$(cd "$(dirname "$SELF")/.." && pwd)"
PORT="${MARVEEN_WEB_PORT:-3420}"
API_BASE="${MARVEEN_API_BASE:-http://localhost:${PORT}}"
API_BASE="${API_BASE%/}"
TOKEN_FILE="${MARVEEN_TOKEN_FILE:-$BASE/store/.dashboard-token}"
URL="${API_BASE}/api/messages"
LOG="$BASE/store/agent-msg-failures.log"

PRIORITY=normal
if [ "${1:-}" = "--urgent" ]; then PRIORITY=urgent; shift; fi
FROM="${1:?from required}"; TO="${2:?to required}"; C="${3:?content required (or - for STDIN)}"
[ "$C" = "-" ] && C="$(cat)"
# SANDBOXED SENDER (card d2c4f99c P1, decision Klodel 60478, review Viktor 60474 F4): an agent started under the
# kc-v4/kc-v5 profile cannot read the shared token -- the profile refuses every copy by name (block (3)) -- and may
# read its own agent key only (block (7)). Then, and only then, the sender's own key is used:
#   - only when MARVEEN_TOKEN_FILE is NOT set (an explicit file is used as given, success or FAIL);
#   - only when reading the shared token fails with a PERMISSION error (EPERM/EACCES). A missing token (ENOENT) or any
#     other error stays the old FAIL: no silent switch;
#   - the path is fixed: <repo>/agents/<from>/.claude-config/agent-api-key, the file the dashboard writes at the
#     agent's start (src/web/agent-key-provision.ts). No environment variable or extra argument can name another file;
#   - the script checks the source itself (review Viktor 60506), the profile is the second layer: <from> is matched
#     as a WHOLE string (a newline cannot hide a second line), the key file is a regular file with ONE name (a hard
#     link to another agent's key has two), opened without following a final link and without blocking (a FIFO
#     in its place is a FAIL, not a hang), the open file must BE the expected path's file (same device and inode,
#     against a swap between the open and the check) and its resolved path must equal the expected path under the
#     resolved repo root, so a link anywhere on the way (the key, the .claude-config or the agent folder) is a FAIL;
#     at most 4096 bytes are read (a longer file is a FAIL, its head is never sent), and the content must be exactly
#     one agent key (mvag_ + 43 characters, trailing whitespace dropped). Calling this script through a link to it,
#     from inside or outside the tree, still works: its own path is resolved first. The server also accepts a key's
#     message only with from = the key's agent;
#   - never back to the shared token, and no silent success: a missing own key is a FAIL.
# On every path (shared, explicit, own) an empty token is a FAIL: nothing is sent with an empty Bearer.
# Without a profile the shared token is readable, so the own-key part does not run and the old path is unchanged.
token_read_error() {
  python3 -I -c '
import sys
try:
    open(sys.argv[1], "rb").close()
except PermissionError:
    print("PERMISSION")
except FileNotFoundError:
    print("MISSING")
except OSError:
    print("OTHER")
else:
    print("OK")' "$1" 2>/dev/null || echo "OTHER"
}
# read_own_key <base> <from>: prints the own key file's content, or nothing with exit 1 (the reason on stderr).
read_own_key() {
  python3 -I -c '
import os, re, stat, sys
base, frm = sys.argv[1], sys.argv[2]
if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", frm, re.ASCII):
    sys.stderr.write("from is not a canonical agent id\n"); sys.exit(1)
path = os.path.join(base, "agents", frm, ".claude-config", "agent-api-key")
want = os.path.join(os.path.realpath(base), "agents", frm, ".claude-config", "agent-api-key")
try:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
except OSError as e:
    sys.stderr.write("the own agent key is not readable (%s)\n" % type(e).__name__); sys.exit(1)
with os.fdopen(fd, "rb") as fh:
    st = os.fstat(fh.fileno())
    if not stat.S_ISREG(st.st_mode):
        sys.stderr.write("the own agent key is not a regular file\n"); sys.exit(1)
    if st.st_nlink != 1:
        sys.stderr.write("the own agent key file has another name too (a hard link)\n"); sys.exit(1)
    if os.path.realpath(path) != want:
        sys.stderr.write("the own agent key path goes through a link\n"); sys.exit(1)
    try:
        wst = os.stat(want, follow_symlinks=False)
    except OSError:
        sys.stderr.write("the own agent key path is not readable\n"); sys.exit(1)
    if (st.st_dev, st.st_ino) != (wst.st_dev, wst.st_ino):
        sys.stderr.write("the opened file is not the file at the own agent key path\n"); sys.exit(1)
    data = fh.read(4097)
if len(data) > 4096:
    sys.stderr.write("the own agent key file is too long\n"); sys.exit(1)
key = data.rstrip(b" \t\r\n")
if not re.fullmatch(rb"mvag_[A-Za-z0-9_-]{43}", key):
    sys.stderr.write("the own agent key file holds no agent key\n"); sys.exit(1)
sys.stdout.write(key.decode("ascii"))' "$1" "$2"
}
if [ -z "${MARVEEN_TOKEN_FILE:-}" ] && [ "$(token_read_error "$TOKEN_FILE")" = "PERMISSION" ]; then
  OWN_KEY="$BASE/agents/$FROM/.claude-config/agent-api-key"
  if ! TOKEN="$(read_own_key "$BASE" "$FROM" 2>/dev/null)"; then
    WHY="$(read_own_key "$BASE" "$FROM" 2>&1 >/dev/null | head -1)"
    echo "FAIL: the shared token is refused (sandbox) and the own agent key cannot be used: ${WHY:-unknown} (from '$FROM')"; exit 1
  fi
  TOKEN_FILE="$OWN_KEY"
else
  [ -r "$TOKEN_FILE" ] || { echo "FAIL: no token file at $TOKEN_FILE"; exit 1; }
  TOKEN="$(cat "$TOKEN_FILE" 2>/dev/null)"
fi
if [ -z "${TOKEN//[[:space:]]/}" ]; then
  echo "FAIL: the token at $TOKEN_FILE is empty or not a readable file; nothing is sent"; exit 1
fi

# --- Homoglyph gate, BEFORE the payload is built (MSGGATE924) --------------
# On the RAW text, not on the JSON: json.dumps escapes a Cyrillic letter into
# \uXXXX, and a checker reading the encoded body would be looking at a string
# where the problem is no longer visible as a letter. The gate has to see what
# the sender typed.
#
# WHY IT IS HERE AND NOT IN EACH AGENT'S TOOLBOX. Measured 2026-09-24 across
# three agents: two had built this guard for themselves, independently, because
# both had been bitten by it; the third had no guard at all. And no CLAUDE.md
# prescribes those private wrappers -- they all name THIS helper. The result was
# predictable in hindsight: the agent who WROTE such a wrapper spent a whole day
# calling this script directly, with the check run beside it in a separate
# command instead of in front of it. One message went out contaminated while the
# checker printed "NEM KULDOM EL" next to it. The rule that needs remembering is
# not a rule; it has to sit in the path of the action.
#
# FAIL-OPEN ON A MISSING CHECKER, AND LOUDLY -- a deliberate exception to the
# repo's usual fail-closed stance for gates (see .git/hooks/pre-commit.d). This
# helper is the fleet's mandated message route: blocking every inter-agent
# message on an install whose lib file is absent would be a far worse failure
# than the one being prevented, and it would be a NEW failure, not today's. A
# missing checker is exactly today's state, so the honest behaviour is to send
# and say so. Contaminated text with the checker PRESENT is refused, which is
# where the closed direction belongs.
# Overridable so the suite can measure the missing-checker branch too.
HG="${MARVEEN_HOMOGLYPH_BIN:-$BASE/scripts/lib/homoglyph.py}"
if [ -r "$HG" ] && command -v python3 >/dev/null 2>&1; then
  # THE CHECKER IS A VERDICT, NOT A FILTER: what goes out is the text the
  # sender typed, never the checker's stdout. Measured in the 2026-09-24 review
  # of #1541: a checker that exits 0 with EMPTY stdout made this helper send an
  # empty message and report OK -- a broken tool silently replaced the message
  # instead of failing. The exit code is the only thing read here.
  printf '%s' "$C" | python3 "$HG" >/dev/null
  HG_RC=$?
  case "$HG_RC" in
    0) : ;;
    # 3 is the checker's one documented refusal code; anything else is the
    # CHECKER failing, not the text. They must not share a message: "refused"
    # sends the sender to rewrite a word that may be perfectly fine, while a
    # crashed checker is an unmeasured send and the operator's problem.
    3) echo "FAIL: homoglyph gate refused the message; nothing was sent." >&2
       exit 3 ;;
    *) echo "FAIL: homoglyph checker CRASHED (rc=$HG_RC) at $HG; nothing was sent." >&2
       echo "  This is not a verdict on the text -- fix or unset MARVEEN_HOMOGLYPH_BIN." >&2
       exit 4 ;;
  esac
else
  echo "WARN: homoglyph checker not found at $HG -- sending UNCHECKED." >&2
fi

# --- Send gate: secret shapes, and Majsztro's length / e-mail rule (card aba42256) ---
# What it refuses and why, with the measurements: scripts/lib/msg_gate.py. Same contract as the
# homoglyph gate above: the raw text in, the exit code is the verdict, the text that goes out is
# always the sender's own. 3 = refused (reasons on stderr), anything else = the gate broke, and
# nothing is sent either way. A missing gate file is today's state on an install without it, so
# that one sends, loudly (the reasoning above, FAIL-OPEN ON A MISSING CHECKER).
MG="${MARVEEN_MSG_GATE_BIN:-$BASE/scripts/lib/msg_gate.py}"
# Viktor 37183 (a): the fail-open is for the DEFAULT path only (an install without the file). An
# explicitly named gate that cannot be read is a misconfiguration, not today's state: refuse.
if [ -n "${MARVEEN_MSG_GATE_BIN:-}" ] && [ ! -r "$MG" ]; then
  echo "FAIL: MARVEEN_MSG_GATE_BIN is set but $MG is not readable; nothing was sent." >&2
  exit 4
fi
if [ -r "$MG" ] && command -v python3 >/dev/null 2>&1; then
  MG_ERR="$(printf '%s' "$C" | python3 -I "$MG" --from "$FROM" --to "$TO" 2>&1 >/dev/null)"
  MG_RC=$?
  case "$MG_RC" in
    0) if [ -n "$MG_ERR" ]; then printf '%s\n' "$MG_ERR" >&2; fi ;;  # a pass with a warning (rule 9) shows it
    3) echo "FAIL: send gate refused the message to $TO; nothing was sent." >&2
       printf '%s\n' "$MG_ERR" >&2
       exit 3 ;;
    *) echo "FAIL: send gate CRASHED (rc=$MG_RC) at $MG; nothing was sent." >&2
       printf '%s\n' "$MG_ERR" | head -5 >&2
       echo "  This is not a verdict on the text -- fix the gate or unset MARVEEN_MSG_GATE_BIN." >&2
       exit 4 ;;
  esac
else
  echo "WARN: send gate not found at $MG -- sending UNCHECKED." >&2
fi

BODY="$(FROM="$FROM" TO="$TO" C="$C" P="$PRIORITY" python3 -c 'import json,os; d={"from":os.environ["FROM"],"to":os.environ["TO"],"content":os.environ["C"]}; d.update({"priority":"urgent"} if os.environ["P"]=="urgent" else {}); print(json.dumps(d))')"

MAJSZTRO_STATE="${MARVEEN_MAJSZTRO_STATE:-$BASE/store/mod-state/majsztro.json}"

majsztro_budget_full() {
  [ -r "$MAJSZTRO_STATE" ] || return 1
  python3 - "$MAJSZTRO_STATE" <<'PY' 2>/dev/null
import datetime as dt, json, sys
try:
    rl = json.load(open(sys.argv[1])).get('usage', {}).get('rateLimits', [])
    sd = [r for r in rl if r.get('kind') == 'seven_day']
    if sd and float(sd[0].get('percentUsed', 0)) >= 100:
        sys.exit(0)
    fh = [r for r in rl if r.get('kind') == 'five_hour']
    if fh and float(fh[0].get('percentUsed', 0)) >= 100:
        ra = fh[0].get('resetsAt')
        if not ra or dt.datetime.fromisoformat(ra.replace('Z', '+00:00')) > dt.datetime.now(dt.timezone.utc):
            sys.exit(0)
except Exception:
    pass
sys.exit(1)
PY
}

majsztro_copy() {
  # $1 = id of the accepted original
  local to_lc from_lc cbody cresp ccode cid i
  to_lc="$(printf '%s' "$TO" | tr '[:upper:]' '[:lower:]')"
  from_lc="$(printf '%s' "$FROM" | tr '[:upper:]' '[:lower:]')"
  [ "$to_lc" = "majsztro" ] || return 0
  [ "$from_lc" = "klodel" ] && return 0
  majsztro_budget_full || return 0
  cbody="$(FROM="$FROM" C="$C" P="$PRIORITY" OID="$1" python3 -c 'import json,os
c="[MAJSZTRO-HELYETTES MÁSOLAT] (eredeti: id=%s, %s -> majsztro; Májsztró kerete 100 %%)\n%s" % (os.environ["OID"], os.environ["FROM"], os.environ["C"])
d={"from":os.environ["FROM"],"to":"klodel","content":c}
d.update({"priority":"urgent"} if os.environ["P"]=="urgent" else {})
print(json.dumps(d))')"
  for i in 1 2 3; do
    cresp="$(curl -s -X POST "$URL" -H "Content-Type: application/json" -H "Authorization: Bearer $TOKEN" -d "$cbody" -w $'\n%{http_code}' 2>/dev/null || true)"
    ccode="$(printf '%s' "$cresp" | tail -n1)"
    cid="$(printf '%s' "$cresp" | sed '$d' | python3 -c 'import sys,json
try:
  d=json.load(sys.stdin); print(d.get("id","") if isinstance(d,dict) else "")
except Exception:
  print("")' 2>/dev/null)"
    if { [ "$ccode" = "200" ] || [ "$ccode" = "201" ]; } && [ -n "$cid" ]; then
      echo "MAJSZTRO-HELYETTES: Májsztró kerete 100 %, másolat klodelnek: id=$cid" >&2
      return 0
    fi
    sleep 1
  done
  echo "WARN: Májsztró kerete 100 %, de a klodel-másolat NEM ment ki (http=${ccode:-?}); szólj Klodelnek kézzel." >&2
  printf '%s\tFAIL\tfrom=%s\tto=klodel\turl=%s\thttp=%s\tresp=majsztro-substitute-copy of id=%s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$FROM" "$URL" "${ccode:-?}" "$1" >> "$LOG" 2>/dev/null || true
  return 0
}

attempt=0; max=3; CODE=""; ID=""
while [ "$attempt" -lt "$max" ]; do
  attempt=$((attempt+1))
  RESP="$(curl -s -X POST "$URL" -H "Content-Type: application/json" -H "Authorization: Bearer $TOKEN" -d "$BODY" -w $'\n%{http_code}' 2>/dev/null || true)"
  CODE="$(printf '%s' "$RESP" | tail -n1)"
  JSON="$(printf '%s' "$RESP" | sed '$d')"
  # An id ALONE is not delivery. The router answers 200 WITH an id even when the
  # recipient is not running, and says so in a separate `warning` field
  # (src/web/routes/messages.ts) whose text spells out that such a message is
  # LOST rather than queued. This helper read only the id, so it printed
  # "OK id=..." for a message that never arrived -- the exact failure the header
  # above says it exists to prevent, one field further in. The exit code stays 0
  # on purpose: the row really was accepted, so this is not a send failure. It
  # just must not be silent.
  #
  # The queue state rides in the same parse. "-" stands for an empty field so
  # `read` cannot shift the warning text into it. The delay is rounded UP to at
  # least one minute: a 20-second median printed as "~0 min" would read as
  # "instant", the same lie a NULL flattened to 0 would tell.
  read -r ID DEPTH MINS WARN <<EOF
$(printf '%s' "$JSON" | python3 -c 'import sys,json,math
try:
  d=json.load(sys.stdin)
  if not isinstance(d,dict): d={}
except Exception:
  d={}
q=d.get("queue") if isinstance(d.get("queue"),dict) else {}
depth=q.get("queueDepth")
delay=q.get("estimatedDelaySec")
depth="-" if not isinstance(depth,int) or isinstance(depth,bool) else str(depth)
mins="-" if not isinstance(delay,(int,float)) or isinstance(delay,bool) else str(max(1,math.ceil(delay/60)))
w=" ".join(str(d.get("warning","")).split())
print((d.get("id","") or "-"), depth, mins, w)' 2>/dev/null)
EOF
  [ "$ID" = "-" ] && ID=""
  [ "${DEPTH:-}" = "-" ] && DEPTH=""
  [ "${MINS:-}" = "-" ] && MINS=""
  if { [ "$CODE" = "200" ] || [ "$CODE" = "201" ]; } && [ -n "$ID" ]; then
    # "OK id=<n>" stays the prefix: callers and docs grep for it.
    LINE="OK id=$ID"
    [ -n "${DEPTH:-}" ] && LINE="$LINE queue=$DEPTH"
    [ -n "${MINS:-}" ] && LINE="$LINE (~${MINS} min)"
    if [ -n "${WARN:-}" ]; then
      echo "$LINE  WARNING: $WARN" >&2
      echo "$LINE (warning)"
    else
      echo "$LINE"
    fi
    # Printing the number is not enough on its own: the sender has already
    # sent by the time they read it. Say it on stderr, at the moment the next
    # send is being decided. Not a refusal -- an urgent message must still get
    # through.
    WARN_AT="${MARVEEN_QUEUE_WARN_AT:-3}"
    case "$WARN_AT" in ''|*[!0-9]*) WARN_AT=3 ;; esac
    if [ -n "${DEPTH:-}" ] && [ "$WARN_AT" -gt 0 ] && [ "$DEPTH" -ge "$WARN_AT" ]; then
      echo "NOTICE: $DEPTH message(s) are waiting for $TO${MINS:+, measured delay ~${MINS} min}." >&2
      echo "  It is busy; prefer adding to an existing message or a shared card over another message." >&2
    fi
    majsztro_copy "$ID"
    exit 0
  fi
  sleep 1
done
echo "FAIL from=$FROM to=$TO url=$URL http=${CODE:-?} id='$ID' (after $max tries)"
printf '%s\tFAIL\tfrom=%s\tto=%s\turl=%s\thttp=%s\tresp=%s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$FROM" "$TO" "$URL" "${CODE:-?}" "$(printf '%s' "${JSON:-}" | head -c 200)" >> "$LOG" 2>/dev/null || true
exit 1
