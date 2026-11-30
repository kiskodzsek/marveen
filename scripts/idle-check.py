#!/usr/bin/env python3
"""Tétlen ágens + nyitott in_progress kártya felderítése (Patrik, 2026-10-13 19:17).

Kimenet soronként: <ágens> <in_progress+planned kártyák száma>. Csak azok az ágensek, akiknek a
tmux-paneje üres promptnál áll (nem dolgozik) ÉS van in_progress, vagy urgent/high planned kártyájuk. A normal/low planned kártyát Klodel adja ki, mérlegelve a plan-tartalékot (Patrik 19:28: "nem kell automatikusan daráljunk mindent, te koordinálsz"). Üres kimenet =
nincs teendő. Csak olvas, semmit nem küld.

IDLEDEFER1017 (Bella jelzése, D20261017-1800 [1], Klodel 7526): a fókusz miatt halasztott
tervezett kártya nem számít nyitottnak, amíg a jelölt dátum el nem jön. Jelölés a kártya
címében vagy az UTOLSÓ kommentjében: "fókusz" vagy "halasztva" szó, utána legfeljebb 40
karakteren belül egy dátum (ÉÉÉÉ-HH-NN vagy HH-NN), opcionális utótaggal:
  "fókusz, 10-16 után" / "(fókusz 10-16)" / "fókusz ... 10-19-ig"  -> halasztva a dátum NAPJÁIG,
  "fókusz ... 10-19-től"                                           -> halasztva a dátum ELŐTTI napig.
Csak a planned kártyára vonatkozik; az in_progress mindig számít (azon valaki aktívan dolgozik).
Hiba (komment nem olvasható, rossz dátum) esetén a kártya számít: a hiba iránya a régi viselkedés,
nem a csend. A halasztás legfeljebb MAX_DEFER_DAYS napra szól: távolabbi dátumnál a kártya számít
(Viktor L1, df41a35c), így egy elírt vagy szándékos "fókusz 2099-12-31" nem némít el végleg egy kártyát.
Az assignee csak ágensnév-alakú lehet (Viktor L2): a kimeneti sor a Klodel-promptba és az
agent-msg hívásba kerül, ezért a más alakú assignee kártyái kimaradnak (stderr-re egy darabszám). Ennek a fájlnak az élő példánya az ops/idle-check.py (symlink ide).

IDLEBG1121 (Klodel 49636): an idle-looking agent that waits for its own background run is still printed, but
marked: "<agent> <n> hatter-futas <mark>" (and "dave-szabad 0 hatter-futas <mark>"). On 11-21 10:42-11:51 Dave was
reported "dave 2" in 5 rounds while his mutation run (bg-run.py, 00c714ea-r4) was going, and every round had to be
checked by hand. <mark> is the lowest pid of a live background runner of that agent (bg-run.py or detach.py whose
script path, or else whose working folder, is under agents/<agent>/), else "shell-<N>" when the pane's last lines
say "N shell(s) still running" (the Claude Code status of a finished turn: "✻ Baked for 34s · done 10:46 AM · 2
shells still running"). Only digits reach the line, never a command line. A ps or lsof error means no mark (the old
line), never a dropped line. The other lines are unchanged.

KERETATALL1129 (card 47cc8d46, hibanapló 2026-11-29 10:05, Patrik TG 6896 "Masszon at oda ahol van keret"): an
agent on its OWN Claude seat with a weekly quota >= OWN_PCT_MIN while the fleet seat is < FLEET_PCT_MAX gets the line
"keret-atallitas <agent> <own %> flotta <fleet %>", whether it is idle or not. On 11-29 Dave's own seat stood at 97 %,
the idle watcher read it as an intended pause and Patrik was told "after Monday's reset" (TG 6895), with the fleet at
36 %. The source is the last line of store/fleet-quota.jsonl only:
  - the fleet seat must be status "ok", its sevenDay not expired, and the line at most FLEET_MAX_AGE_S old;
  - an own seat is any other seat whose sources name the agent; its sevenDay reading counts while it is not expired and
    its resetsAt is still ahead, even when the seat is "stale": a weekly percentage only rises until its reset, and an
    idle agent's seat goes stale exactly when it stands (11-28 21:28 - 11-29 07:45, own:dave);
  - the agent must still run on its own auth (agent-config.json authMode / claudePlan / claudeConfigDir /
    oauthTokenFile, as tools/seat/fleet-switch.sh reads it), so a seat left behind after a switch prints nothing.
Any read or parse error prints nothing for this check (the old output); the other lines are unchanged.
"""
import collections
import datetime
import json
import math
import os
import re
import subprocess
import sys
import time
import urllib.request

API = 'http://localhost:3420'
ROOT = '/Users/klodel/marveen'
BG_RUNNERS = ('bg-run.py', 'detach.py')
# Only flag options without an argument may stand before the runner script; anything else (-c, -m, -W x, -X x,
# a lone '-' for stdin) means the runner name is not the script (Viktor 49637, independent probe).
_PY_FLAGS = re.compile(r'-[BEIOPSbdqsuv]+|-[WX].+')  # flags (also grouped, -IB), or -W/-X with the value glued on
_PY_RE = re.compile(r'python[0-9.]*', re.IGNORECASE)
TOKEN_PATH = '/Users/klodel/marveen/store/.dashboard-token'

# Dave a saját seatjén fut, és nem állhat (Patrik TG 2307, 2026-10-14 15:18): ha üres a panelje,
# akkor is jelezzük ("dave-szabad"), ha nincs nyitott kártyája -- Klodel ilyenkor munkát ad neki
# a többi fejlesztőtől (Pixel, Kernel).
ALWAYS_BUSY = ('dave',)
SKIP_AGENTS = ('klodel', 'patrik')
MAX_DEFER_DAYS = 14
_AGENT_RE = re.compile(r'[a-z][a-z0-9_-]{0,31}')

_DEFER_RE = re.compile(
    r'(?:fókusz|fokusz|halasztva)[^\n]{0,40}?(?<!\d)(?:(\d{4})-)?(\d{1,2})-(\d{1,2})(?!\d)'
    r'(\s*után|-?\s*ig\b|-?\s*t[óő]l\b)?',
    re.IGNORECASE)


def defer_until(text, today):
    """The last day the text defers a card to (inclusive), or None. Several markers: the latest wins."""
    best = None
    for m in _DEFER_RE.finditer(text or ''):
        year, month, day, suffix = m.group(1), int(m.group(2)), int(m.group(3)), (m.group(4) or '').strip().lower()
        try:
            d = datetime.date(int(year) if year else today.year, month, day)
        except ValueError:
            continue
        # A bare HH-NN written in December for January means next year.
        if not year and (today - d).days > 183:
            d = d.replace(year=d.year + 1)
        if suffix.endswith(('tól', 'től')):
            d -= datetime.timedelta(days=1)
        if best is None or d > best:
            best = d
    return best


def is_deferred(card, last_comment, today):
    if card.get('status') != 'planned':
        return False
    until = [u for u in (defer_until(card.get('title', ''), today), defer_until(last_comment, today)) if u]
    # Each source's latest marker; one beyond the cap is ignored, so the card counts again.
    until = [u for u in until if (u - today).days <= MAX_DEFER_DAYS]
    return bool(until) and today <= max(until)


def counted(card):
    return not card.get('archived_at') and (
        card.get('status') == 'in_progress'
        or (card.get('status') == 'planned' and card.get('priority') in ('urgent', 'high')))


def idle_report(cards, pane_idle, last_comment, today, bg_wait=None):
    """The output lines. `last_comment(card_id)` may raise: then the card counts (fail toward the old behaviour).
    `bg_wait(agent)`: None, or the mark of a background run the agent waits for (IDLEBG1121); asked only for an
    agent that is printed."""
    def mark(agent):
        m = bg_wait(agent) if bg_wait else None
        return f' hatter-futas {m}' if m else ''

    by_agent = collections.defaultdict(list)
    for c in cards:
        if counted(c):
            by_agent[c.get('assignee')].append(c)
    lines = []
    open_agents = set()
    invalid = [a for a in by_agent if a and not _AGENT_RE.fullmatch(a)]
    if invalid:
        # Count only: the raw value is exactly what must not reach a prompt or a command line.
        print(f'idle-check: skipped {len(invalid)} assignee(s) not shaped like an agent name', file=sys.stderr)
    for agent in sorted(a for a in by_agent if a and a not in invalid):
        if agent in SKIP_AGENTS:
            continue
        if not pane_idle(agent):
            # A busy agent is never reported; it still "has open cards" for the ALWAYS_BUSY check.
            open_agents.add(agent)
            continue
        n = 0
        for c in by_agent[agent]:
            try:
                deferred = c.get('status') == 'planned' and is_deferred(c, last_comment(c['id']), today)
            except Exception:
                deferred = False
            if not deferred:
                n += 1
        if n:
            open_agents.add(agent)
            lines.append(f'{agent} {n}{mark(agent)}')
    for agent in ALWAYS_BUSY:
        if agent not in open_agents and pane_idle(agent):
            lines.append(f'{agent}-szabad 0{mark(agent)}')
    return lines


# IDLEPANE1108 (Klodel 32781): the input box keeps its empty "❯" line while a turn runs, and
# a narrow pane cuts the "esc to interrupt" tail off the spinner line ("· Unfurling… (2m 27s"
# at 19:54 on Dave's pane, reported idle). So the last BUSY_TAIL non-empty lines are read for a
# turn in progress, not only for that tail:
#   - "esc to interrupt" / "to interrupt)" (the old check);
#   - a spinner line: a glyph, then a word ending in "…" ("✻ Befuddling… (14s · ↓ 802 tokens");
#   - a token counter "· ↓ 159.6k tokens" (the running sub-agent rows of a working pane).
# A FINISHED turn looks different and stays idle: "✻ Sautéed for 35s · done 7:20 PM", or
# "✻ Churned for 2m 3s" -- past tense with "for", no ellipsis, no counter (measured on the
# Mira and Kernel panes, 2026-11-08 19:5x). Matching "Churned" would keep an idle agent busy.
BUSY_TAIL = 10
_SPINNER_RE = re.compile(r'^\s*\S\s+[^\W\d_][\w-]*…', re.UNICODE)
_TOKENS_RE = re.compile(r'·\s*↓\s*[\d.,]+\s*k?\s*tokens')


def pane_text_idle(pane):
    """The pane text shows an empty prompt and no turn in progress."""
    if not pane:
        return False
    lines = [l for l in pane.splitlines() if l.strip()]
    tail = lines[-BUSY_TAIL:]
    if any('esc to interrupt' in l or 'to interrupt)' in l for l in tail):
        return False
    if any(_SPINNER_RE.match(l) or _TOKENS_RE.search(l) for l in tail):
        return False
    return any(l.strip() == '❯' for l in lines[-4:])


def capture_pane(agent):
    try:
        return subprocess.run(['tmux', 'capture-pane', '-p', '-t', f'agent-{agent}'],
                              capture_output=True, text=True, timeout=5).stdout
    except Exception:
        return ''


def pane_idle(agent):
    return pane_text_idle(capture_pane(agent))


_SHELLS_RE = re.compile(r'(?<!\d)(\d{1,3}) shells? still running\b')


def pane_shells_running(pane):
    """N from "N shell(s) still running" in the pane's last BUSY_TAIL non-empty lines, else 0."""
    tail = [l for l in (pane or '').splitlines() if l.strip()][-BUSY_TAIL:]
    found = [int(m.group(1)) for l in tail for m in _SHELLS_RE.finditer(l)]
    return max(found) if found else 0


def _agent_of(path):
    """The <agent> of a path under ROOT/agents/<agent>/, else None."""
    rel = os.path.relpath(os.path.normpath(path), os.path.join(ROOT, 'agents')) if os.path.isabs(path) else '..'
    name = rel.split(os.sep)[0]
    return name if not rel.startswith('..') and os.sep in rel and _AGENT_RE.fullmatch(name) else None


def _cwd(pid):
    try:
        # absolute: /usr/sbin is not on the agents' PATH (a bare 'lsof' failed there on 11-21)
        out = subprocess.run(['/usr/sbin/lsof', '-a', '-p', str(pid), '-d', 'cwd', '-Fn'],
                             capture_output=True, text=True, timeout=5).stdout
    except Exception:
        return ''
    return next((l[1:] for l in out.splitlines() if l.startswith('n')), '')


def bg_runs(ps_text, cwd=_cwd):
    """{agent: [pid, ...]} of the live background runners in `ps -A -o pid=,command=` output."""
    runs = collections.defaultdict(list)
    for line in ps_text.splitlines():
        parts = line.split()
        if len(parts) < 2 or not parts[0].isdigit():
            continue
        if not _PY_RE.fullmatch(os.path.basename(parts[1])):
            continue  # only a runner script started by a Python interpreter, not e.g. `grep bg-run.py`
        args = parts[2:]
        while args and _PY_FLAGS.fullmatch(args[0]):
            args = args[1:]
        script = args[0] if args else ''
        if script.startswith('-') or os.path.basename(script) not in BG_RUNNERS:
            continue
        pid = int(parts[0])
        agent = _agent_of(script) if os.path.isabs(script) else _agent_of(os.path.join(cwd(pid), script))
        if agent:
            runs[agent].append(pid)
    return runs


def make_bg_wait(capture=capture_pane, ps=None, cwd=_cwd):
    """bg_wait(agent) for idle_report: the lowest runner pid, else "shell-<N>" from the pane, else None."""
    cache = []

    def runs():
        if not cache:
            try:
                text = ps() if ps else subprocess.run(['ps', '-A', '-o', 'pid=,command='], capture_output=True,
                                                      text=True, timeout=5).stdout
                cache.append(bg_runs(text, cwd))
            except Exception:
                cache.append({})
        return cache[0]

    def bg_wait(agent):
        try:  # any error here means no mark (the old line), never a lost report
            pids = runs().get(agent)
            if pids:
                return str(min(pids))
            n = pane_shells_running(capture(agent))
        except Exception:
            return None
        return f'shell-{n}' if n else None
    return bg_wait


QUOTA_LOG = os.path.join(ROOT, 'store', 'fleet-quota.jsonl')
OWN_PCT_MIN = 97  # Patrik TG 7027 (Klodel 56954): move at 97 %, do not wait for the reset; was 90
FLEET_PCT_MAX = 80
FLEET_MAX_AGE_S = 30 * 60
OWN_AUTH_KEYS = ('authMode', 'claudePlan', 'claudeConfigDir', 'oauthTokenFile')


def _last_line(path, max_bytes=65536):
    with open(path, 'rb') as fh:
        fh.seek(0, os.SEEK_END)
        size = fh.tell()
        fh.seek(max(0, size - max_bytes))
        lines = [l for l in fh.read().splitlines() if l.strip()]
    return lines[-1].decode('utf-8') if lines else ''


def own_auth(agent):
    """True if the agent's agent-config.json names its own auth (not the fleet token)."""
    try:
        with open(os.path.join(ROOT, 'agents', agent, 'agent-config.json'), encoding='utf-8') as fh:
            cfg = json.load(fh)
    except Exception:
        return False
    return isinstance(cfg, dict) and any(cfg.get(k) for k in OWN_AUTH_KEYS)


def _pct(seven):
    p = seven.get('pct') if isinstance(seven, dict) else None
    # a finite number only: NaN read as 0 % and printed a line (Viktor 57118, indep7)
    return p if isinstance(p, (int, float)) and not isinstance(p, bool) and math.isfinite(p) else None


def keret_report(line, now, own_auth=own_auth):
    """The KERETATALL1129 lines for one fleet-quota.jsonl line (text). Any malformed part prints nothing."""
    try:
        d = json.loads(line)
        seats = d.get('seats') if isinstance(d, dict) else None
        ts = d.get('ts') if isinstance(d, dict) else None
        if not isinstance(seats, dict) or not isinstance(ts, (int, float)) or not 0 <= now - ts <= FLEET_MAX_AGE_S:
            return []
        fleet = seats.get('fleet')
        if not isinstance(fleet, dict) or fleet.get('status') != 'ok':
            return []
        fseven = fleet.get('sevenDay')
        fpct = _pct(fseven)
        # expired must be exactly False (the writer always sets a bool); missing or null is not "live" (Viktor 57118)
        if fpct is None or fseven.get('expired') is not False or fpct >= FLEET_PCT_MAX:
            return []
        out = {}
        for key, seat in seats.items():
            if key == 'fleet' or not isinstance(seat, dict):
                continue
            seven = seat.get('sevenDay')
            pct = _pct(seven)
            resets = seven.get('resetsAt') if isinstance(seven, dict) else None
            if pct is None or pct < OWN_PCT_MIN or seven.get('expired') is not False:
                continue
            if not isinstance(resets, (int, float)) or isinstance(resets, bool) or not math.isfinite(resets) or resets <= now:
                continue
            sources = seat.get('sources')
            if not isinstance(sources, list):  # a dict or a string iterated its keys or letters (Viktor 57118)
                continue
            for agent in sources:
                if (isinstance(agent, str) and _AGENT_RE.fullmatch(agent) and agent not in SKIP_AGENTS
                        and own_auth(agent)):
                    out[agent] = max(out.get(agent, 0), pct)
        return [f'keret-atallitas {a} {int(p)} flotta {int(fpct)}' for a, p in sorted(out.items())]
    except Exception:
        return []


def _get(path, token, timeout):
    req = urllib.request.Request(API + path, headers={'Authorization': f'Bearer {token}'})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.load(resp)


def main():
    with open(TOKEN_PATH) as fh:
        token = fh.read().strip()
    cards = _get('/api/kanban', token, 10)

    def last_comment(card_id):
        rows = _get(f'/api/kanban/{card_id}/comments', token, 3)
        rows = rows.get('comments', rows) if isinstance(rows, dict) else rows
        return max(rows, key=lambda r: r.get('id', 0)).get('content', '') if rows else ''

    for line in idle_report(cards, pane_idle, last_comment, datetime.date.today(), make_bg_wait()):
        print(line)
    try:
        quota_line = _last_line(QUOTA_LOG)
    except Exception:
        quota_line = ''
    for line in keret_report(quota_line, time.time()):
        print(line)


if __name__ == '__main__':
    main()
