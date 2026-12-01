#!/usr/bin/env python3
"""PreToolUse gate (telegram reply + edit_message): the owner's private topics do not go to the team group.

Why: Patrik privát TG 14479 and group TG 2251 (2026-11-06, "az ssd ügyem nem marabel"): non-Marabel matters
(SSD, YouTube trial) appeared in the group, where Balázs reads too. On 2026-11-06 13:41 and 13:47 the private
Meta ad project (store/projektek.json, chat "privat") leaked into the group twice (shared/hibanaplo.md 13:52,
card 6dbeadad); an edit_message would have carried it the same way, so both tools are gated.

What blocks (exit 2): a message to the group chat whose text (or a file name) matches
  - a built-in Family OS pattern (FAMILY_OS below, on a case-kept and an accent-folded view; card 579a9b3f), or
  - a regex in store/privat-temak.json "minta" (an invalid regex is matched as plain text), or
  - a keyword (plain text) in store/projektek.json, "kulcsszavak" of every project with "chat": "privat"
    (the live list and the archive).
Matching is case-insensitive, over normalised text: NFKC, zero-width characters dropped, "-" and "_" read as a
space, whitespace collapsed (a no-break space in "12 500 Ft" matches; "meta_hirdetés" matches "Meta-hirdetés").
A keyword is a substring match, so suffixed forms match too; a keyword ending in a/e also matches the lengthened
á/é stem ("Meta" -> "Metában").
Wiring: .claude/settings.json PreToolUse, matcher "mcp__plugin_telegram_telegram__reply|...__edit_message"; the
test checks it (SETTINGS_JSON=<path> measures another copy, e.g. the live one).
Which chats are gated: every chat except the owner's private one (MARVEEN_OWNER_PRIVATE_CHAT, else
store/projektek.json elo_uzenet.privat): the group, and any other chat the bot writes to (Viktor 29635 INFO-3).
When the private chat is unknown, every chat is gated (fail-closed). Any error while matching blocks too
(Viktor 29635: an OverflowError from re.compile used to exit 1, which Claude Code does not treat as a block).
No chat id is written in this file: the ids are personal data. One exception: Balázs's Telegram sender id
(BALAZS_USER_ID, the own-words exemption, Klodel 39569), the same constant product-image-gate.py already carries.
Tests: private-topic-group-gate_test.py next to this file.
"""
import json
import os
import re
import sys
import unicodedata

ROOT = os.environ.get('CLAUDE_PROJECT_DIR', '/Users/klodel/marveen')
STORE = os.path.join(ROOT, 'store')
# The prod copy's fallback (2026-11-06) when store/privat-temak.json is missing or unreadable.
FALLBACK = [r'\bSSD', r'vidIQ', r'\bYT\b']

# Family OS is the owner's private household project (Patrik privát TG 19145; group TG 19885/19890, 2026-12-01: "miért
# küldted a csoportba a family os-re kért updatet? az nem tartozik Balázsra", second case, card 579a9b3f). Its project
# in store/projektek.json is "privat" but carries no keywords, so nothing matched. These patterns are built in: they
# hold whatever the store files say, and the own-words exemption below does not lift them (it is Patrik's private
# matter even when a word of it comes up in the group).
# Two views of the text (reviews 58770, 58802):
#   'cs'   case kept: NFKC (a full-width FOS reads as FOS), zero-width characters dropped, typographic hyphens read as
#          "-", "-" and "_" kept. For what depends on case: "fos" in lower case is an everyday Hungarian word, "eb" a
#          common one, and "a lower-case letter follows" decides "Family ostor" vs "FamilyOSApp" (a case-blind part
#          is written (?i:...)).
#   'fold' casefolded, "-" and "_" read as a space (norm), and the accents folded away (NFD, combining marks dropped),
#          so the patterns are written without accents and "gepnel-csomag" matches like "gépnél-csomag".
# A short name is bounded by (Unicode) LETTERS, not word characters: FOS_DATA_DIR, FOS_PORT, FOS2, MY_FOS and
# fos_private_dir are the project's own identifiers (the Family OS repository uses them in a technical update), "FOSZ",
# "FOSÁS" and "fosztó" are not.
# "bank" and "blokk" alone are NOT here: the Marabel group uses both (a bank transfer, a code block); only their Family
# OS compounds are. "blokk fotójából" with a space is not either: the 11-11 group line about a fuel receipt (14289,
# measured 58770) was not Family OS; the compound blokkfotó / blokk-fotó is, and "blokk felismerés" with any separator
# (the app's own text, 58802 L3).
# Separators between the parts of a name: whitespace, "_", the ASCII hyphen and the typographic ones (U+2010-U+2015,
# U+2043 hyphen bullet, U+2212; reviews 58802 L4a, 58827 L2). The views map the typographic hyphens to "-", so
# "Family‑OS" reads like "Family-OS".
TYPO_DASH = dict.fromkeys(map(ord, '\u2010\u2011\u2012\u2013\u2014\u2015\u2043\u2212'), '-')
SEP = r'[\s_-]*'
LETTER_BEFORE, LETTER_AFTER = r'(?<![^\W\d_])', r'(?![^\W\d_])'  # a Unicode letter (not a digit, not "_")
# an upper-case letter after FOS makes another word (FOSZ, FOSÁS); a lower-case one is a suffix (FOSnál, FOSról)
UPPER_AFTER = r'(?![A-ZÁÉÍÓÖŐÚÜŰ])'
FAMILY_OS = [
    # Family OS, FamilyOS, family-os, _familyos, FamilyOSApp, Family OSben, familyosapp, family-osapp. Fail-closed on
    # purpose (KLODEL-DÖNTÉS 58829, A): no letter test after "os", because the all-lower-case identifiers cannot be
    # told from "Family ostorcsapás" by case; that rare overblock only asks for a rewording.
    (r'(?i:family)' + SEP + r'(?i:os)', 'cs'),
    # the short name in upper case: FOS, FOS_DATA_DIR, FOS2, MY_FOS, FOSnál, FOSról (a suffix, review 58827 L1); not
    # FOSZ, FOSÁS (an upper-case letter after it is another word)
    (LETTER_BEFORE + r'FOS' + UPPER_AFTER, 'cs'),
    # a path element: /srv/fos/, fos/ (KLODEL-DÖNTÉS 58829, review 58827 L3)
    (r'[/\\]fos' + LETTER_AFTER + r'|' + LETTER_BEFORE + r'fos[/\\]', 'cs'),
    # the lower-case identifiers: fos-diag2, fos_private_dir, fos2/, fos.install.dismissed; not "fos" or a sentence's
    # "fos." (no letter after the dot), not "photofos-x"
    (LETTER_BEFORE + r'fos(?:[-_][A-Za-z]|\d|\.[A-Za-z])', 'cs'),
    (r'gepnel\s*csomag', 'fold'),                                         # gépnél-csomag
    (r'enable\s*banking', 'fold'),                                        # the bank aggregator
    (r'\bpsd\s*2\b', 'fold'),                                             # PSD2, PSD 2, PSD-2
    # bank-összekötés, banki szinkron, bank_sync; not "banki kapcsolattartó"
    (r'banki?\s*(?:osszekot|szinkron|sync|kapcsolat(?!tart)|serve|callback|loop)', 'fold'),
    # the EB-alkalmazás (redirect URL step), EB-ALKALMAZÁS, EB_alkalmazas; not "eb alkalmazkodik", not "WEB-alkalmazás"
    (LETTER_BEFORE + r'EB' + SEP + r'(?i:alkalmaz)', 'cs'),
    # the receipt feature: blokkfelismerés with or without a separator ("Most egy másik blokk felismerése fut.", the
    # app's own text); the photo only as a compound (blokkfotó, blokk-fotó, blokk_foto), "blokk fotójából" passes (14289)
    (r'blokk\s*felismer', 'fold'),
    (r'(?i:blokk)[-_]?(?i:fot[oó])', 'cs'),
]


def views(text):
    """The two views of <text> the Family OS patterns run on (the raw text is matched too)."""
    cs = unicodedata.normalize('NFKC', str(text)).translate(ZERO_WIDTH).translate(TYPO_DASH)
    fold = ''.join(c for c in unicodedata.normalize('NFD', norm(cs)) if not unicodedata.combining(c))
    return {'cs': cs, 'fold': fold}


def family_os_matches(text):
    """(pattern, view text, match) for each Family OS pattern found in <text>."""
    v = views(text)
    out = []
    for p, view in FAMILY_OS:
        rx = re.compile(p)
        for src in ((str(text), v['cs']) if view == 'cs' else (v['fold'],)):
            m = rx.search(src)
            if m:
                out.append((p, src, m))
                break
    return out


def family_os_hits(text):
    """Labels of the Family OS patterns found in <text>."""
    return [f'family-os: {p}' for p, _src, _m in family_os_matches(text)]


def load(name):
    try:
        with open(os.path.join(STORE, name), encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return None


ZERO_WIDTH = dict.fromkeys(map(ord, '\u200b\u200c\u200d\u2060\ufeff\u00ad'))


def norm(text):
    text = unicodedata.normalize('NFKC', str(text)).translate(ZERO_WIDTH).replace('-', ' ').replace('_', ' ')
    return ' '.join(text.split()).casefold()


def patterns(temak, projektek):
    """(label, compiled regex) pairs: privat-temak.json regexes, then the private projects' keywords."""
    out = []
    raw = temak.get('minta') if isinstance(temak, dict) else None
    for p in (raw if isinstance(raw, list) else FALLBACK):
        p = str(p)
        try:
            out.append((p, re.compile(p, re.I)))
        except Exception:  # re.error, but also OverflowError/RecursionError (Viktor 29635)
            out.append((p, re.compile(re.escape(norm(p)))))
    if isinstance(projektek, dict):
        for key in ('projektek', 'archiv'):
            items = projektek.get(key)
            for proj in items if isinstance(items, list) else []:
                if not isinstance(proj, dict) or str(proj.get('chat', '')).lower() != 'privat':
                    continue
                words = proj.get('kulcsszavak')
                for w in words if isinstance(words, list) else []:
                    w = norm(w)
                    if not w:
                        continue
                    # A keyword is matched as a substring, so a suffixed form ("hirdetésben") is caught already. A final
                    # a/e lengthens before a suffix in Hungarian ("Meta" -> "Metában", "csatorna" -> "csatornán"), so
                    # both vowels match there (Klodel 30145, card 6dbeadad).
                    rx = re.escape(w[:-1]) + {'a': '[aá]', 'e': '[eé]'}[w[-1]] if w[-1] in 'ae' else re.escape(w)
                    out.append((f'{proj.get("id", "?")}: {w}', re.compile(rx)))
    return out


def owner_private(projektek):
    elo = projektek.get('elo_uzenet') if isinstance(projektek, dict) else None
    elo = elo if isinstance(elo, dict) else {}
    # The live store keeps each chat as {"chat_id": ..., "message_id": ...} (the status card's message); a plain id
    # is read too. Reading the dict as text made no chat private, so the owner's own chat was gated (2026-11-06).
    priv = elo.get('privat')
    if isinstance(priv, dict):
        priv = priv.get('chat_id')
    return (os.environ.get('MARVEEN_OWNER_PRIVATE_CHAT') or str(priv if priv is not None else '')).strip()


def gated(chat, projektek):
    private = owner_private(projektek)
    return not private or chat != private


# Klodel 39569 (Patrik TG 18102 "nagyon lassú vagy"; Balázs group TG 5511 "Kulfoldon nezz inkabb korbe mi a trend"):
# the "trend" keyword of a private project blocked the answer to Balázs's own group request. A hit is let through
# when the same pattern matches the LATEST group message of Balázs or of Patrik in that chat: they raised the word
# themselves. Who wrote it comes from what only the Telegram plugin writes: <state>/inbound-senders.jsonl (chat_id,
# message_id, user_id) and the text from <state>/inbound-evidence.jsonl (the same records as the Creatorz gate).
# Patrik's user id is his private chat id (a Telegram private chat id is the user id). No record = no exemption.
BALAZS_USER_ID = '8366648365'


def _jsonl_rows(name):
    base = os.path.join(os.environ.get('TELEGRAM_STATE_DIR') or os.path.join(ROOT, '.claude', 'channels', 'telegram'), name)
    for path in (base + '.1', base):
        try:
            with open(path, encoding='utf-8') as f:
                for ln in f:
                    try:
                        row = json.loads(ln)
                    except Exception:
                        continue
                    if isinstance(row, dict):
                        yield row
        except OSError:
            continue


def own_words(chat, projektek):
    """Texts of the latest message in <chat> from Balázs and from Patrik (each), as recorded by the plugin."""
    people = {BALAZS_USER_ID, owner_private(projektek)} - {''}
    latest = {}
    for r in _jsonl_rows('inbound-senders.jsonl'):
        uid, mid = str(r.get('user_id')), str(r.get('message_id'))
        if str(r.get('chat_id')) == chat and uid in people and mid.isdigit():
            if int(mid) > latest.get(uid, -1):
                latest[uid] = int(mid)
    want = {str(m) for m in latest.values()}
    return [str(r.get('text') or '') for r in _jsonl_rows('inbound-evidence.jsonl')
            if str(r.get('chat_id')) == chat and str(r.get('message_id')) in want]


def main():
    try:
        ti = json.load(sys.stdin).get('tool_input') or {}
    except Exception:
        return 0
    if not isinstance(ti, dict):
        return 0
    projektek = load('projektek.json')
    if not gated(str(ti.get('chat_id') or '').strip(), projektek):
        return 0
    files = ti.get('files')
    text = str(ti.get('text') or '') + ' ' + ' '.join(map(str, files if isinstance(files, list) else []))
    chat = str(ti.get('chat_id') or '').strip()
    try:
        plain = norm(text)
        pats = patterns(load('privat-temak.json'), projektek)
        hits = [(label, rx) for label, rx in pats if rx.search(text) or rx.search(plain)]
        if hits:
            theirs = own_words(chat, projektek)
            hits = [label for label, rx in hits if not any(rx.search(w) or rx.search(norm(w)) for w in theirs)]
        hits = family_os_hits(text) + hits  # never exempted (card 579a9b3f)
    except Exception as e:  # fail-closed: no error may switch the gate off (Viktor 29635)
        hits = [f'a kapu hibára futott ({e.__class__.__name__}), ezért blokkol']
    if hits:
        sys.stderr.write(
            f'PRIVÁT-TÉMA-KAPU: privát téma a csoportban: {hits}. Patrik privát ügyei (nem-Marabel ügyek, a "privat" '
            'projektek, pl. a fizetett hirdetés, és a Family OS teljes egészében: TG 19885/19890, nem tartozik '
            'Balázsra) csak a privát chatbe mehetnek (TG 14479/2251, hibanapló 11-06 13:52). '
            'Vedd ki a szövegből, vagy küldd privátba. Hamis találatnál: store/privat-temak.json, ill. a projekt '
            '"kulcsszavak" listája a store/projektek.json-ban.\n')
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
