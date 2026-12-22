#!/usr/bin/env python3
"""PreToolUse gate (telegram reply): short replies, and one reply per owner message, in the owner's chats.

Why (card 9df14a4c, Klodel 40007): on 2026-11-13 between 10:39 and 11:00 the main agent sent 11 messages
to the team group, several of them 10+ lines. Patrik, private TG 18129: "miért spammels ezzel a sok
szarral te idiota?".

What blocks (exit 2), only for the MAIN agent's reply into one of the owner's chats (store/projektek.json
elo_uzenet "privat" / "csoport", or MARVEEN_OWNER_CHATS):
  1. size: more than MAX_LINES non-empty lines or more than MAX_CHARS characters of text;
  2. volume: the agent already replied in this chat since the latest inbound message there (store/claudeclaw.db
     conversation_log, by row id), unless a mark lets it through: KESZ-EREDMENY (a finished deliverable, e.g. the
     images Patrik asked for, may follow the answer it was promised in), KIADAS-ELOTTE (below) or KIESES. KIESES
     lifts this rule ON PURPOSE, on a calm day too (Viktor 48627 INFO 1): an outage report goes out at 5 minutes and
     then every 15 (CLAUDE.md "Kiesés"), whether or not Patrik answered in between.
  3. count (Klodel 48564, hibanapló 2026-11-20: 13 replies to the team group between 09:40 and 09:58 UTC while Patrik
     was upset; rule 2 let each through, because an inbound message came between them): WHILE PATRIK IS UPSET -- a
     frustrated line of his within the last hour, the same test as patrik-mood-reply-gate.py (frustrated_line, loaded
     from that file, one definition) -- WINDOW_MAX of the agent's own replies in this chat within the last WINDOW_S
     seconds (conversation_log out rows by created_at) block the next one. On a calm day there is no count limit
     (Klodel 48590: unconditioned, the 9-day replay blocked 643 of 1022 owner-chat replies). Escapes: a KESZ-EREDMENY
     mark (a finished result) or a KIESES mark (an outage report, CLAUDE.md: 5 minutes, then every 15), and a
     KIADAS-ELOTTE mark as for rule 2. Each lets ONE message through.
  Guided step (card 8c5f49d8, Klodel 56914; 2026-11-30, 4 cases within 10 minutes, Patrik TG 19339, 19348 "mi ez a
  like jel te idiota?"): while the agent walks Patrik through steps at the machine, his answers ("done", a screenshot)
  come fast, and rule 3 blocked the reply to them. Rule 3 does not apply to the FIRST reply to Patrik's newest message
  (rule 2 still allows one per message) when a PATRIK-LEPES-marked step went to this chat within GUIDED_S seconds
  before that message (reply_marks.last_spent: the mark's message went out). No mark is taken for it. Unrequested
  messages stay limited: a second reply to the same message is rule 2, and without a recent step rule 3 counts as
  before.
  Direct question (Klodel 57452, hibanapló 2026-11-30 13:13; 2nd case, Patrik TG 19638 "Megint nem reagalaz csak ket
  emojival", 1st TG 19339): while Patrik is upset, rule 3 blocked the answer to his own question and he got an emoji
  only. Rule 3 does not apply to the FIRST reply to the chat's newest inbound message when that message is a direct
  question (is_question: a "?" anywhere, or the word "meddig", "mikor" or "min"). Rules 1 and 2 stay: the size limit,
  and one reply per message (a second reply to the same question blocks). No mark is taken for it. Viktor 57496: a
  hyphen is part of a word ("min-max"), format characters are dropped and the text is lower-cased before matching
  (L1); the exception opens only on a MEASURED count of replies, never on the 0 an unreadable ledger falls back to
  (L2). Known limit: the ledger has no sender column, so in the group a question of another member (Balázs) counts
  the same way.
  The announced step (card cb7f0f73, 2026-12-22 14:46): CLAUDE.md ADMIN-ABLAK asks for ONE line to Patrik with the
  window's exact text BEFORE the window; it came after an answer to Patrik's last message and rule 2 blocked it, in
  the private chat and in the group. The guided-step exception above only helps Patrik's NEXT message. A PATRIK-LEPES
  mark now lets ONE such line through rules 2 and 3, like KESZ-EREDMENY; rule 1 (size) stays. Its value must pass
  patrik-step-reply-gate.py's own value_problem (one definition: another fleet agent and that agent's queue row of
  the last 7 days, and for a sign-in step the failed probe with the existing sign-in), so only a measured step opens
  it; a bad value blocks and the mark is not spent. When the text itself asks a step of Patrik, the step gate takes
  the same mark in the same call (reply_marks: a hold by the same call does not count as taken), so one mark is
  still one message.
  The release line (card 36731203, 2026-11-16 23:16): CLAUDE.md asks for one line to Patrik BEFORE and one AFTER a
  release; the "before" line came after an answer to Patrik's last message and was blocked. A KIADAS-ELOTTE mark lets
  ONE such line through; its value must hold the msg_id of Pulzus's release message to the main agent in the
  inter-agent queue (store/claudeclaw.db agent_messages), at most RELEASE_MSG_MAX_AGE_S old. The "after" line is a
  finished result (KESZ-EREDMENY).
Edits (edit_message) are not gated: the live status message is edited in place and is long by design.
The inbound side counts every inbound row of the chat (the ledger has no sender column); in the owner's
chats those are the owner's (and the team's) human messages.
Anything unreadable (bad payload, no ledger, other agent, other tool) passes: the gate must never block an
unrelated reply.
Wiring: .claude/settings.json PreToolUse, matcher "mcp__plugin_telegram_telegram__reply" (main agent only).
Tests: patrik-reply-volume-gate_test.py next to this file.
"""
import importlib.util
import json
import os
import re
import unicodedata
import sqlite3
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
STORE = os.path.join(os.path.dirname(os.path.dirname(HERE)), 'store')

MAX_LINES = 6
MAX_CHARS = 600
RELEASER = 'pulzus'  # CLAUDE.md "Kiadás és éles üzem": Pulzus collects, merges and deploys the batch
RELEASE_MSG_MAX_AGE_S = 6 * 3600
WINDOW_S = 20 * 60   # rule 3 (Klodel 48564): at most WINDOW_MAX own replies per chat in this window
WINDOW_MAX = 4
GUIDED_S = 15 * 60  # the guided-step exception (card 8c5f49d8): a PATRIK-LEPES step at most this old
# the direct-question exception (Klodel 57452): a "?" anywhere, or one of these words on its own (any case). Before
# matching (question_text): NFC, format characters (Cf: soft hyphen, zero-width space) dropped, lower-cased instead
# of re.IGNORECASE ("MİN", "mıkor" do not match; Viktor 57496 L1). "On its own" is an ALLOW-list of the boundary
# (KLODEL-DÖNTÉS A, 57566; Viktor 57559 L1c): a word stands only between the text edge, whitespace (str.isspace) or a
# character of QUESTION_BOUNDARY. Every other character (any dash, minus, mark, symbol, digit, letter, an unknown
# one) is a word part, so "min-max", "min\u207bmax", "Benja\u0301min" stay one word, and a character nobody listed
# can only CLOSE the exception (fail-closed by construction; three rounds of a deny-list each opened on a new family).
# A dash between spaces ("min \u2013 max") still leaves "min" on its own.
QUESTION_BOUNDARY = frozenset('.,!?;:()[]{}"\'\u201e\u201d\u201c\u2018\u2019\u00ab\u00bb\u2026')
QUESTION_WORDS = re.compile(r'meddig|mikor|min')
MSG_ID = re.compile(r'(?<!\d)\d{4,7}(?!\d)')


def owner_chats():
    """The owner's chats (same rule as mea-culpa-reply-gate.py): MARVEEN_OWNER_CHATS, else projektek.json."""
    env = os.environ.get('MARVEEN_OWNER_CHATS')
    if env:
        return {c.strip() for c in env.split(',') if c.strip()}
    try:
        with open(os.path.join(STORE, 'projektek.json'), encoding='utf-8') as f:
            elo = json.load(f).get('elo_uzenet')
    except Exception:
        return set()
    out = set()
    for key in ('privat', 'csoport'):
        v = elo.get(key) if isinstance(elo, dict) else None
        if isinstance(v, dict):
            v = v.get('chat_id')
        if v is not None and str(v).strip():
            out.add(str(v).strip())
    return out


def is_question(text):
    """Patrik's message asks something directly (Klodel 57452): a question mark, or meddig / mikor / min as a word."""
    text = question_text(text)
    if '?' in text:
        return True
    for m in QUESTION_WORDS.finditer(text):
        a, b = m.start(), m.end()
        if (a == 0 or _boundary(text[a - 1])) and (b == len(text) or _boundary(text[b])):
            return True
    return False


def _boundary(c):
    return c.isspace() or c in QUESTION_BOUNDARY


def question_text(text):
    """The text the question words are matched in (see QUESTION_BOUNDARY): NFC, no Cf, lower case."""
    text = unicodedata.normalize('NFC', str(text or ''))
    return ''.join(c for c in text if unicodedata.category(c) != 'Cf').lower()


def question_open(upset, n, n_read, guided, newest_text):
    """The direct-question exception applies: Patrik upset, no reply yet to his newest message, MEASURED (n_read: the
    count was read, not the 0 an unreadable ledger falls back to; Viktor 57496 L2), no guided step, and the newest
    inbound text (a callable, read only then) is a question."""
    if upset is None or not n_read or n != 0 or guided is not None:
        return False
    try:
        return is_question(newest_text())
    except Exception:
        return False  # unreadable: no exception, rule 3 counts as before


def check(text, replies_since_inbound, escaped=False, recent=0, upset=None, guided=None, question=False):
    """Pure decision: the block message, or None. escaped: a KESZ-EREDMENY reply mark was taken for this message
    (scripts/reply-mark.py; one mark lets ONE more message through, Viktor 40894; it is spent only when the reply
    is sent, so a reply another gate blocks keeps it, Klodel 41147). upset: the TG message id of Patrik's frustrated
    line within the last hour, or None; rule 3 counts only while he is upset. guided: the time a PATRIK-LEPES step
    went out before Patrik's newest message (guided_step), or None; rule 3 does not count against that answer.
    question: the chat's newest inbound message is a direct question (is_question) not yet answered; rule 3 does not
    count against that one answer either."""
    text = str(text or '')
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if len(lines) > MAX_LINES or len(text.strip()) > MAX_CHARS:
        return (f'VÁLASZ-KAPU (Patrik TG 18129: "miért spammels ezzel a sok szarral"): Patrik chatjébe legfeljebb '
                f'{MAX_LINES} sor és {MAX_CHARS} karakter mehet (most {len(lines)} sor, {len(text.strip())} karakter). '
                'Írd egy rövid sorba a lényeget; a részlet a kártyára megy.')
    if replies_since_inbound >= 1 and not escaped:
        return ('VÁLASZ-KAPU (Patrik TG 18129): Patrik utolsó üzenete óta már válaszoltál ebben a chatben. '
                'Egy Patrik-üzenetre egy válasz. Kész anyag (pl. a kért képek) mehet, ha előtte jelölöd (a szövegbe '
                'nem kerül): python3 -I scripts/reply-mark.py KESZ-EREDMENY --chat <chat_id> "<mi>"; kiadás ELŐTTI sor: '
                'python3 -I scripts/reply-mark.py KIADAS-ELOTTE --chat <chat_id> "<Pulzus kiadás-üzenetének msg_id-je>"; '
                'kiesés-jelzés: python3 -I scripts/reply-mark.py KIESES --chat <chat_id> "<mi áll>"; bejelentett '
                'gépnél-lépés (pl. admin-ablak szövege): python3 -I scripts/reply-mark.py PATRIK-LEPES --chat <chat_id> '
                '"<ki mérte> <msg_id>: <miért nincs belső út>"; minden más a kártyára.')
    # Patrik TG 19992 (2026-12-01): "hát ha 50 választ várok akk 50-et küldjön": rule 3 (the 20-minute count while he
    # is upset) never blocks the one answer to his unanswered message; rule 2 above still stops a second unsolicited
    # reply, so the count only applies when replies_since_inbound >= 1, which rule 2 has already refused.
    if replies_since_inbound >= 1 and upset is not None and recent >= WINDOW_MAX and not escaped and guided is None and not question:
        return (f'VÁLASZ-KAPU (Patrik TG 18129 "spammels", Klodel 48564): Patrik az elmúlt órában frusztrált volt '
                f'(TG {upset}), és ebben a chatben az utolsó {WINDOW_S // 60} percben már {recent} válaszod ment ki '
                f'(legfeljebb {WINDOW_MAX}). Kész eredmény '
                'mehet: python3 -I scripts/reply-mark.py KESZ-EREDMENY --chat <chat_id> "<mi>"; kiesés-jelzés: '
                'python3 -I scripts/reply-mark.py KIESES --chat <chat_id> "<mi áll>"; vezetett gépnél-lépés után '
                f'(PATRIK-LEPES jel az utolsó {GUIDED_S // 60} percben) Patrik következő üzenetére egy válasz átmegy; '
                'Patrik közvetlen kérdésére (? vagy meddig/mikor/min) egy válasz átmegy; minden más a kártyára.')
    return None


def release_problem(value, main_agent, db, now=None):
    """Why a KIADAS-ELOTTE value does not name Pulzus's release message, or None: one of its msg_ids must be a row of
    the inter-agent queue from RELEASER to the main agent, at most RELEASE_MSG_MAX_AGE_S old."""
    ids = [int(x) for x in MSG_ID.findall(str(value or ''))]
    if not ids:
        return 'nincs benne Pulzus kiadás-üzenetének msg_id-je (4-7 jegyű szám)'
    now = time.time() if now is None else now
    try:
        con = sqlite3.connect(f'file:{db}?mode=ro', uri=True, timeout=5)
        try:
            rows = con.execute('SELECT from_agent, to_agent, created_at FROM agent_messages WHERE id IN (%s)'
                               % ','.join('?' * len(ids)), ids).fetchall()
        finally:
            con.close()
    except Exception:
        return 'az üzenetsor nem olvasható, a msg_id nem ellenőrizhető'
    for frm, to, at in rows:
        if (str(frm) == RELEASER and str(to) == str(main_agent) and isinstance(at, int)
                and 0 <= now - at <= RELEASE_MSG_MAX_AGE_S):
            return None
    return (f'a msg_id ({", ".join(map(str, ids))}) nem {RELEASER} -> {main_agent} üzenet az utolsó '
            f'{RELEASE_MSG_MAX_AGE_S // 3600} órából')


def replies_since_inbound(agent_id, chat_id):
    import ledger_lib
    con = sqlite3.connect(f'file:{ledger_lib.db_path()}?mode=ro', uri=True, timeout=5)  # never create a ledger
    try:
        row = con.execute(
            "SELECT COUNT(*) FROM conversation_log WHERE agent_id=? AND chat_id=? AND direction='out'"
            " AND id > COALESCE((SELECT MAX(id) FROM conversation_log"
            "                    WHERE agent_id=? AND chat_id=? AND direction='in'), 0)",
            (str(agent_id), str(chat_id), str(agent_id), str(chat_id)),
        ).fetchone()
        return int(row[0]) if row else 0
    finally:
        con.close()


def replies_in_window(agent_id, chat_id, now=None):
    """Rule 3: the agent's outbound rows in this chat within the last WINDOW_S seconds."""
    import ledger_lib
    now = int(time.time() if now is None else now)
    con = sqlite3.connect(f'file:{ledger_lib.db_path()}?mode=ro', uri=True, timeout=5)  # never create a ledger
    try:
        row = con.execute(
            "SELECT COUNT(*) FROM conversation_log WHERE agent_id=? AND chat_id=? AND direction='out'"
            " AND created_at >= ?", (str(agent_id), str(chat_id), now - WINDOW_S)).fetchone()
        return int(row[0]) if row else 0
    finally:
        con.close()


def guided_step(agent_id, chat_id, now=None):
    """The guided-step exception (card 8c5f49d8): the time the last PATRIK-LEPES-marked step went out to this chat, if
    that is at most GUIDED_S old and Patrik's newest message in the chat (conversation_log 'in', created_at) came at or
    after it; else None. The caller also requires that the agent has not answered that message yet (rule 2's count)."""
    import ledger_lib
    sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'lib'))
    import reply_marks
    now = time.time() if now is None else now
    spent = reply_marks.last_spent('PATRIK-LEPES', chat_id, agent_id, now)
    if spent is None or not 0 <= now - spent <= GUIDED_S:
        return None
    con = sqlite3.connect(f'file:{ledger_lib.db_path()}?mode=ro', uri=True, timeout=5)  # never create a ledger
    try:
        row = con.execute("SELECT MAX(created_at) FROM conversation_log WHERE agent_id=? AND chat_id=? AND direction='in'",
                          (str(agent_id), str(chat_id))).fetchone()
    finally:
        con.close()
    inbound = row[0] if row else None
    if not isinstance(inbound, int) or inbound < spent:
        return None
    return spent


def newest_inbound_text(agent_id, chat_id):
    """The text of the chat's newest inbound row (conversation_log, by id), or None."""
    import ledger_lib
    con = sqlite3.connect(f'file:{ledger_lib.db_path()}?mode=ro', uri=True, timeout=5)  # never create a ledger
    try:
        row = con.execute("SELECT text FROM conversation_log WHERE agent_id=? AND chat_id=? AND direction='in'"
                          " ORDER BY id DESC LIMIT 1", (str(agent_id), str(chat_id))).fetchone()
    finally:
        con.close()
    return row[0] if row and isinstance(row[0], str) else None


def frustrated_line():
    """Patrik's frustrated line within the last hour (TG message id) or None, by patrik-mood-reply-gate.py's own
    function: one definition of "upset" for both gates."""
    spec = importlib.util.spec_from_file_location('patrik_mood_reply_gate',
                                                  os.path.join(HERE, 'patrik-mood-reply-gate.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.frustrated_line()


def step_value_problem(value, agent, text):
    """Why a PATRIK-LEPES value does not name a measured step, or None, by patrik-step-reply-gate.py's own value_problem
    (one definition of a valid step mark for both gates)."""
    spec = importlib.util.spec_from_file_location('patrik_step_reply_gate',
                                                  os.path.join(HERE, 'patrik-step-reply-gate.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.value_problem(value, mod.agent_names(), agent, login=mod.login_topic(text))


def main():
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return 0
    if not isinstance(payload, dict):
        return 0
    tool = str(payload.get('tool_name') or '')
    if tool and not tool.endswith('__reply'):
        return 0
    ti = payload.get('tool_input')
    if not isinstance(ti, dict) or not ti.get('chat_id'):
        return 0
    chat = str(ti['chat_id']).strip()
    if chat not in owner_chats():
        return 0
    try:
        import ledger_lib
        agent_id = ledger_lib.agent_id_from_payload(payload) or ledger_lib.main_agent_id()
        if agent_id != ledger_lib.main_agent_id():
            return 0
    except Exception:
        return 0
    n_read = True
    try:
        n = replies_since_inbound(agent_id, chat)
    except Exception:
        n, n_read = 0, False  # no readable ledger: the volume rule cannot decide, the size rule still holds
    try:
        recent = replies_in_window(agent_id, chat)
    except Exception:
        recent = 0  # the same: no ledger, no count
    upset = None
    if recent >= WINDOW_MAX:
        try:
            upset = frustrated_line()
        except Exception:
            upset = None  # unreadable mood: rule 3 cannot decide, rules 1-2 still hold
    guided = None
    if upset is not None and n == 0:
        try:
            guided = guided_step(agent_id, chat)
        except Exception:
            guided = None  # unreadable: no exception, rule 3 counts as before
    question = question_open(upset, n, n_read, guided, lambda: newest_inbound_text(agent_id, chat))
    escaped = False
    mark_kind = 'KESZ-EREDMENY'
    if n >= 1 or (upset is not None and guided is None and not question):
        try:
            sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'lib'))
            import reply_marks
            reply_marks.bind_call(payload)  # held for this call, spent by reply-marks-spend.py once sent (41147)
            escaped = reply_marks.take('KESZ-EREDMENY', chat, agent_id) is not None
            if not escaped and reply_marks.take('KIESES', chat, agent_id) is not None:
                escaped, mark_kind = True, 'KIESES'
            if not escaped:
                rel = reply_marks.take('KIADAS-ELOTTE', chat, agent_id)
                if rel is not None:
                    problem = release_problem(rel, agent_id, ledger_lib.db_path())
                    if problem:
                        print(f'VÁLASZ-KAPU: a KIADAS-ELOTTE jel {problem}; a jel nem fogyott el, javítsd és jelölj '
                              'újra.', file=sys.stderr)
                        return 2
                    escaped = True
                    mark_kind = 'KIADAS-ELOTTE'
            if not escaped and n >= 1:  # only where rule 2 would block: an unanswered message needs no mark
                step = reply_marks.take('PATRIK-LEPES', chat, agent_id)
                if step is not None:
                    problem = step_value_problem(step, agent_id, ti.get('text', ''))
                    if problem:
                        print(f'VÁLASZ-KAPU: a PATRIK-LEPES jel {problem}; a jel nem fogyott el, javítsd és jelölj '
                              'újra.', file=sys.stderr)
                        return 2
                    escaped = True
                    mark_kind = 'PATRIK-LEPES'
        except Exception:
            escaped = False
    msg = check(ti.get('text', ''), n, escaped, recent, upset, guided, question)
    if msg:
        print(msg, file=sys.stderr)
        return 2
    if escaped and not reply_marks.spend_pending():
        print(f'VÁLASZ-KAPU: a {mark_kind} jel közben elfogyott (egy jel = egy üzenet); jelölj újra.', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
