#!/usr/bin/env python3
"""Tests for private-topic-group-gate.py (card 6dbeadad, shared/hibanaplo.md 2026-11-06 13:52).

Runs the hook as Claude Code does (JSON on stdin; exit 0 allow, 2 block) against a throw-away
CLAUDE_PROJECT_DIR with synthetic chat ids and synthetic store files: the live store is never read.
Run: python3 -I scripts/hooks/private-topic-group-gate_test.py
"""
import json
import os
import subprocess
import sys
import tempfile

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'private-topic-group-gate.py')
GROUP = '-1000000000001'  # synthetic
PRIV = '5040302010'       # synthetic
TEMAK = {'minta': [r'\bSSD', 'vidIQ', '(rossz']}
PROJEKTEK = {
    'elo_uzenet': {'csoport': GROUP, 'privat': PRIV},
    'projektek': [
        {'id': 'hirdetes-x', 'chat': 'privat', 'kulcsszavak': ['hirdetéskép', 'Meta-hirdetés', '12 500 Ft']},
        {'id': 'csoportos-y', 'chat': 'csoport', 'kulcsszavak': ['posztnaptár']},
    ],
    'archiv': [{'id': 'regi-z', 'chat': 'privat', 'kulcsszavak': ['faceless']}],
}


def setup(root, temak=TEMAK, projektek=PROJEKTEK):
    store = os.path.join(root, 'store')
    os.makedirs(store, exist_ok=True)
    if temak is not None:
        json.dump(temak, open(os.path.join(store, 'privat-temak.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    if projektek is not None:
        json.dump(projektek, open(os.path.join(store, 'projektek.json'), 'w', encoding='utf-8'), ensure_ascii=False)


def run(root, tool_input, env_extra=None):
    env = {'PATH': '/usr/bin:/bin', 'CLAUDE_PROJECT_DIR': root, **(env_extra or {})}
    p = subprocess.run([sys.executable, '-I', HOOK], input=json.dumps({'tool_input': tool_input}),
                       capture_output=True, text=True, env=env, timeout=20)
    return p.returncode, p.stderr


CASES = []


def case(fn):
    CASES.append(fn)
    return fn


@case
def group_private_project_keyword_blocked(root):
    setup(root)
    rc, err = run(root, {'chat_id': GROUP, 'text': 'Kész a Meséld el! hirdetéskép, nézd meg.'})
    return rc == 2 and 'hirdetes-x' in err


@case
def group_keyword_case_insensitive_blocked(root):
    setup(root)
    rc, _ = run(root, {'chat_id': GROUP, 'text': 'A META-HIRDETÉS holnap indul'})
    return rc == 2


@case
def group_keyword_nbsp_blocked(root):
    setup(root)
    rc, _ = run(root, {'chat_id': GROUP, 'text': 'a keret 12 500 Ft'})
    return rc == 2


@case
def group_archived_private_project_blocked(root):
    setup(root)
    rc, _ = run(root, {'chat_id': GROUP, 'text': 'faceless csatorna ötlet'})
    return rc == 2


@case
def group_privat_temak_regex_blocked(root):
    setup(root)
    rc, _ = run(root, {'chat_id': GROUP, 'text': 'az SSD megjött'})
    return rc == 2


@case
def group_file_name_blocked(root):
    setup(root)
    rc, _ = run(root, {'chat_id': GROUP, 'text': 'kép', 'files': ['/x/meta-hirdetés-v2.png']})
    return rc == 2


@case
def edit_message_shape_blocked(root):
    # edit_message has chat_id + message_id + text, no files
    setup(root)
    rc, _ = run(root, {'chat_id': GROUP, 'message_id': '7', 'text': 'javítva: hirdetéskép'})
    return rc == 2


@case
def invalid_regex_as_text_no_crash(root):
    setup(root)
    rc, err = run(root, {'chat_id': GROUP, 'text': 'ez (rossz szöveg'})
    return rc == 2 and 'Traceback' not in err


@case
def group_clean_text_allowed(root):
    setup(root)
    rc, _ = run(root, {'chat_id': GROUP, 'text': 'A receptkönyv 2. darabja kész, posztnaptár holnap.'})
    return rc == 0


@case
def private_chat_allowed(root):
    setup(root)
    rc, _ = run(root, {'chat_id': PRIV, 'text': 'Kész a hirdetéskép.'})
    return rc == 0


@case
def private_chat_allowed_live_store_shape(root):
    # The live store: elo_uzenet.privat is {"chat_id", "message_id"} (the status card), not a bare id.
    live = dict(PROJEKTEK, elo_uzenet={'csoport': {'chat_id': int(GROUP), 'message_id': 11}, 'privat': {'chat_id': int(PRIV), 'message_id': 12}})
    setup(root, projektek=live)
    rc_priv, _ = run(root, {'chat_id': PRIV, 'text': 'Kész a hirdetéskép.'})
    rc_group, _ = run(root, {'chat_id': GROUP, 'text': 'Kész a hirdetéskép.'})
    return rc_priv == 0 and rc_group == 2


@case
def third_chat_gated(root):
    # Viktor 29635 INFO-3: any chat but the owner's private one (e.g. a direct chat with Balázs).
    setup(root)
    rc, _ = run(root, {'chat_id': '999', 'text': 'hirdetéskép'})
    return rc == 2


@case
def env_private_overrides_store(root):
    setup(root)
    rc, _ = run(root, {'chat_id': '-42', 'text': 'hirdetéskép'}, {'MARVEEN_OWNER_PRIVATE_CHAT': '-42'})
    return rc == 0


@case
def overflow_regex_fails_closed(root):
    # Viktor 29635: re.compile('a{99999999999}') raises OverflowError, not re.error; it exited 1 (= no block).
    setup(root, temak={'minta': ['a{99999999999}', 'a{4294967296}']})
    rc, err = run(root, {'chat_id': GROUP, 'text': 'Meta-hirdetés holnap'})
    return rc == 2 and 'Traceback' not in err


@case
def overflow_regex_clean_text_still_passes_or_blocks(root):
    # The bad pattern is matched as text, so a clean message still goes through.
    setup(root, temak={'minta': ['a{99999999999}']})
    rc, err = run(root, {'chat_id': GROUP, 'text': 'A receptkönyv kész.'})
    return rc == 0 and 'Traceback' not in err


@case
def zero_width_and_underscore_blocked(root):
    setup(root)
    rc1, _ = run(root, {'chat_id': GROUP, 'text': 'Meta-hirde\u200btés'})
    rc2, _ = run(root, {'chat_id': GROUP, 'text': 'kép', 'files': ['/x/meta_hirdetés_v2.png']})
    return rc1 == 2 and rc2 == 2


@case
def nothing_known_fail_closed(root):
    setup(root, projektek={k: v for k, v in PROJEKTEK.items() if k != 'elo_uzenet'})
    rc, _ = run(root, {'chat_id': PRIV, 'text': 'hirdetéskép'})
    return rc == 2


@case
def missing_temak_uses_fallback(root):
    setup(root, temak=None)
    rc, _ = run(root, {'chat_id': GROUP, 'text': 'vidIQ próba'})
    return rc == 2


@case
def malformed_store_no_crash(root):
    setup(root, temak=None, projektek=None)
    store = os.path.join(root, 'store')
    open(os.path.join(store, 'projektek.json'), 'w').write('{nem json')
    open(os.path.join(store, 'privat-temak.json'), 'w').write('[1, 2')
    rc, err = run(root, {'chat_id': GROUP, 'text': 'SSD'})
    return rc == 2 and 'Traceback' not in err


@case
def klodel_30145_running_ad_sentence_blocked(root):
    # The sentence that went to the group on 11-06 (Klodel 30145), with the keywords added after it.
    setup(root, projektek=dict(PROJEKTEK, projektek=[{'id': 'hirdetes-x', 'chat': 'privat',
                                                      'kulcsszavak': ['futó hirdetés', 'hirdetésben']}]))
    rc, err = run(root, {'chat_id': GROUP, 'text': 'ez a most futó hirdetésben is benne van'})
    return rc == 2 and 'hirdetes-x' in err


@case
def suffixed_form_of_keyword_blocked(root):
    # Substring match: "hirdetés" catches "hirdetésben", "hirdetést", "hirdetéseinkről".
    setup(root, projektek=dict(PROJEKTEK, projektek=[{'id': 'h', 'chat': 'privat', 'kulcsszavak': ['hirdetés']}]))
    return all(run(root, {'chat_id': GROUP, 'text': t})[0] == 2
               for t in ('a hirdetésben', 'láttad a hirdetést?', 'a hirdetéseinkről'))


@case
def lengthened_final_vowel_blocked(root):
    # Hungarian lengthens a final a/e before a suffix: "Meta" -> "Metában", "csatorna" -> "csatornán", "kecske" -> "kecskét".
    setup(root, projektek=dict(PROJEKTEK, projektek=[{'id': 'p', 'chat': 'privat',
                                                      'kulcsszavak': ['Meta', 'arc nélküli csatorna', 'Heni', 'kecske']}]))
    blocked = all(run(root, {'chat_id': GROUP, 'text': t})[0] == 2
                  for t in ('a METÁBAN fut', 'a Metán', 'az arc nélküli csatornán', 'Henivel beszéltem', 'a kecskét'))
    clean = run(root, {'chat_id': GROUP, 'text': 'A receptkönyv kész, holnap posztnaptár.'})[0] == 0
    private = run(root, {'chat_id': PRIV, 'text': 'a Metában fut'})[0] == 0
    return blocked and clean and private


@case
def settings_wire_gate_on_reply_and_edit_message(root):
    # The gate must run on both Telegram send tools. SETTINGS_JSON=<path> measures another copy (e.g. the live one).
    import re
    path = os.environ.get('SETTINGS_JSON') or os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HOOK))),
                                                           '.claude', 'settings.json')
    entries = json.load(open(path, encoding='utf-8')).get('hooks', {}).get('PreToolUse', [])

    def wired(tool):
        for e in entries:
            m = e.get('matcher')
            if m and re.fullmatch(m, tool) and any('private-topic-group-gate.py' in str(h.get('command', ''))
                                                   for h in e.get('hooks', [])):
                return True
        return False
    return all(wired(t) for t in ('mcp__plugin_telegram_telegram__reply', 'mcp__plugin_telegram_telegram__edit_message'))


# Klodel 39569 (Patrik TG 18102; Balázs group TG 5511 "Kulfoldon nezz inkabb korbe mi a trend"): a private keyword
# passes when Balázs's or Patrik's LATEST group message in that chat carries it. Synthetic plugin records.
BALAZS = '8366648365'
TREND = {'elo_uzenet': {'csoport': GROUP, 'privat': PRIV},
         'projektek': [{'id': 'trend-oldal-1111', 'chat': 'privat', 'kulcsszavak': ['trend']},
                       {'id': 'hirdetes-x', 'chat': 'privat', 'kulcsszavak': ['hirdetéskép']}]}
ANSWER = 'Körbenéztem külföldön: a mostani trend a rövid, vicces app-videó. Részletek lent.'


def inbound(root, rows):
    """rows: (chat, message_id, user_id, text); writes the plugin's sender and evidence logs."""
    d = os.path.join(root, '.claude', 'channels', 'telegram')
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, 'inbound-senders.jsonl'), 'w', encoding='utf-8') as f:
        for c, m, u, _t in rows:
            f.write(json.dumps({'chat_id': c, 'message_id': m, 'user_id': u, 'at': 1}) + '\n')
    with open(os.path.join(d, 'inbound-evidence.jsonl'), 'w', encoding='utf-8') as f:
        for c, m, _u, t in rows:
            f.write(json.dumps({'chat_id': c, 'message_id': m, 'text': t, 'at': 1}, ensure_ascii=False) + '\n')


@case
def tg5511_balazs_own_word_allowed(root):
    setup(root, projektek=TREND)
    before = run(root, {'chat_id': GROUP, 'text': ANSWER})[0]
    inbound(root, [(GROUP, '5511', BALAZS, 'Kulfoldon nezz inkabb korbe mi a trend')])
    return before == 2 and run(root, {'chat_id': GROUP, 'text': ANSWER})[0] == 0


@case
def patrik_own_word_allowed(root):
    setup(root, projektek=TREND)
    inbound(root, [(GROUP, '700', PRIV, 'Mi a trend most?')])
    return run(root, {'chat_id': GROUP, 'text': ANSWER})[0] == 0


@case
def own_word_exempts_only_that_word(root):
    # Balázs said "trend"; the other private keyword in the same answer still blocks.
    setup(root, projektek=TREND)
    inbound(root, [(GROUP, '5511', BALAZS, 'mi a trend')])
    rc, err = run(root, {'chat_id': GROUP, 'text': ANSWER + ' Kész a hirdetéskép is.'})
    return rc == 2 and 'hirdetes-x' in err and 'trend-oldal' not in err


@case
def own_word_not_from_them_still_blocked(root):
    # Someone else said it, an older message of Balázs said it, it was said in another chat, or only the evidence
    # exists without the sender record: still blocked.
    setup(root, projektek=TREND)
    res = []
    for rows in ([(GROUP, '5511', '1112223334', 'mi a trend')],
                 [(GROUP, '5510', BALAZS, 'mi a trend'), (GROUP, '5511', BALAZS, 'köszi')],
                 [('-1000000000099', '5511', BALAZS, 'mi a trend')]):
        inbound(root, rows)
        res.append(run(root, {'chat_id': GROUP, 'text': ANSWER})[0])
    inbound(root, [])
    d = os.path.join(root, '.claude', 'channels', 'telegram')
    with open(os.path.join(d, 'inbound-evidence.jsonl'), 'w', encoding='utf-8') as f:
        f.write(json.dumps({'chat_id': GROUP, 'message_id': '5511', 'text': 'mi a trend', 'at': 1}) + '\n')
    res.append(run(root, {'chat_id': GROUP, 'text': ANSWER})[0])
    return res == [2, 2, 2, 2]


@case
def own_word_corrupt_logs_still_block(root):
    setup(root, projektek=TREND)
    d = os.path.join(root, '.claude', 'channels', 'telegram')
    os.makedirs(d, exist_ok=True)
    for name in ('inbound-senders.jsonl', 'inbound-evidence.jsonl'):
        with open(os.path.join(d, name), 'w', encoding='utf-8') as f:
            f.write('[1]\n"x"\n{bad\n')
    rc, err = run(root, {'chat_id': GROUP, 'text': ANSWER})
    return rc == 2 and 'trend-oldal-1111' in err


# ---- Family OS (card 579a9b3f; Patrik group TG 19885/19890, 2026-12-01, second case after privát TG 19145). The
# project is "privat" in the store but has no keywords, so the gate matched nothing; the patterns are built in now.
FOS_PROJEKTEK = {
    'elo_uzenet': {'csoport': {'chat_id': GROUP, 'message_id': 11}, 'privat': {'chat_id': PRIV, 'message_id': 12}},
    'projektek': [{'id': 'family-os-f0', 'chat': 'privat', 'kulcsszavak': None}],
}
# The live status message as it would be edited in the group: Marabel lines plus one Family OS line.
LIVE_STATUS_GROUP = ('Élő állapot\n1. Marabel receptkönyv: CI zöld, merge este\n2. Family OS: bank-összekötés javítás '
                     'Viktornál, a gépnél-csomag utána\n3. Nyomda-minta: kész')


@case
def fos_update_reply_to_group_blocked(root):
    setup(root, projektek=FOS_PROJEKTEK)
    rc, err = run(root, {'chat_id': GROUP, 'text': 'Family OS frissítés: a bank-delta kész, Viktornál ítéleten.'})
    return rc == 2 and 'family-os' in err and 'Balázsra' in err


@case
def fos_live_status_edit_in_group_blocked(root):
    # the live status filter test: the group text of the live status, as an edit_message, with one FOS line in it
    setup(root, projektek=FOS_PROJEKTEK)
    rc, err = run(root, {'chat_id': GROUP, 'message_id': '11', 'text': LIVE_STATUS_GROUP})
    without = LIVE_STATUS_GROUP.replace('2. Family OS: bank-összekötés javítás Viktornál, a gépnél-csomag utána\n', '')
    return rc == 2 and 'family-os' in err and run(root, {'chat_id': GROUP, 'message_id': '11', 'text': without})[0] == 0


@case
def fos_to_private_chat_allowed(root):
    setup(root, projektek=FOS_PROJEKTEK)
    return run(root, {'chat_id': PRIV, 'text': LIVE_STATUS_GROUP})[0] == 0


@case
def fos_forms_blocked(root):
    setup(root, projektek=FOS_PROJEKTEK)
    texts = ['FamilyOS build kész', 'a family-os-bankloop ágon', 'a _familyos felhasználó', 'a FOS probe lefutott',
             'fos-diag2 mappa', 'gépnél csomag v3', 'Enable Banking redirect', 'enablebanking sandbox',
             'PSD2 hozzájárulás', 'bankösszekötés serve_failed', 'bank-szinkron', 'az EB-alkalmazásba kell',
             'blokkfotó felismerés', 'Family OS', 'Fami​ly OS', 'family_os']
    return all(run(root, {'chat_id': GROUP, 'text': t})[0] == 2 for t in texts)


@case
def fos_in_file_name_blocked(root):
    setup(root, projektek=FOS_PROJEKTEK)
    return run(root, {'chat_id': GROUP, 'text': 'csatolva', 'files': ['/tmp/x/familyos-status.png']})[0] == 2


@case
def fos_marabel_group_words_allowed(root):
    # no overblock on the words the Marabel group uses: lowercase "fos", bank and blokk alone, Stripe, gépnél-tételek
    setup(root, projektek=FOS_PROJEKTEK)
    texts = ['ez a kép elég fos, újra', 'banki átutalással fizetett', 'a bankszámlára érkezett', 'bankkártyás fizetés',
             'a (12) blokk kész', 'blokkoló hiba a CI-ban', 'kódblokk a PR-ban', 'Stripe payout', 'gépnél-tételek listája',
             'FOSZLÁNY', 'professzionális', 'a fotós holnap jön']
    return all(run(root, {'chat_id': GROUP, 'text': t})[0] == 0 for t in texts)


@case
def fos_own_word_does_not_exempt(root):
    # Patrik or Balázs saying it in the group does not lift it: Family OS is the owner's private matter
    setup(root, projektek=FOS_PROJEKTEK)
    inbound(root, [(GROUP, '700', PRIV, 'mi van a Family OS-sel?'), (GROUP, '701', BALAZS, 'Family OS?')])
    return run(root, {'chat_id': GROUP, 'text': 'A Family OS-ről privátban írok.'})[0] == 2


@case
def fos_review_58770_fail_open_rows_blocked(root):
    # the reviewer's matrix (58770): the project's own identifiers, accentless writing, the "banki" adjective, a
    # full-width FOS, an upper-case letter after "fos-"; and the two that already blocked stay blocked
    setup(root, projektek=FOS_PROJEKTEK)
    texts = ['FOS_DATA_DIR beallitva, mehet', 'FOS_PORT=4517 kesz', 'a fos_private_dir javitva', 'FOS2 kor kesz',
             'csatolva: fos_status.md', 'hu.myshp.familyos.auth ujrainditva', 'a gepnel-csomag kesz',
             'bank-osszekotes megy', 'a banki szinkron ma megy', 'Enable-Banking redirect kesz',
             'blokkfotó beolvasás kész', 'ＦＯＳ frissites', 'Family​OS kesz', 'fos-Diag kesz',
             'F​OS frissites', 'EB alkalmazás redirect', 'Family OS-sel kész', 'a familyOS-ről']
    bad = [t for t in texts if run(root, {'chat_id': GROUP, 'text': t})[0] != 2]
    return not bad


@case
def fos_review_58770_allow_rows_pass(root):
    # its A group, its two overblocks, and the one measured live hit (group line 14289, 11-11, a fuel receipt: not
    # Family OS)
    setup(root, projektek=FOS_PROJEKTEK)
    texts = ['ez a render fos lett, ujra', 'a bank atutalas megjott', 'a kód blokk hibás', 'a kapu blokkolja a pusht',
             'foszlanyos a kep', 'family csomag a Marabelen', 'a PSD fájl kész',
             'eb alkalmazkodik a gazdihoz', 'a tankolási blokk fotójából kiolvassa', 'FOSZTÓ', 'a fosztogatás',
             'banki átutalással', 'Fos lett']
    bad = [t for t in texts if run(root, {'chat_id': GROUP, 'text': t})[0] != 0]
    return not bad


@case
def fos_review_58802_rows_blocked(root):
    # L1 CamelCase, L2 EB in any case of "alkalmaz", L3 blokk felismerés with a separator (the app's own text) and the
    # photo compound with a hyphen or "_", L4 typographic hyphens, PSD 2, lower-case fos with a digit or dot, bank_sync;
    # and the surviving mutants' target rows (M02, M22, M27)
    setup(root, projektek=FOS_PROJEKTEK)
    texts = ['FamilyOSApp.swift kész', 'a FamilyOSTests zöld', 'EB-Alkalmazás', 'EB-ALKALMAZÁS', 'EB_alkalmazas',
             'blokk-fotó beolvasva', 'blokk_felismeres.py', 'Most egy másik blokk felismerése fut.', 'BLOKKFOTÓ',
             'Family‑OS kész', 'Family–OS kész', 'EB‑alkalmazás', 'PSD 2', 'PSD-2', 'a fos2/ útban',
             'fos.diag lefutott', 'fos.install.dismissed', 'fos.receipt.scope', 'bank_sync kész',
             'MY_FOS', '2FOS', 'X_FOS_PORT', 'blokkfelismerés', 'X_EB-alkalmazás', 'family−os']
    bad = [t for t in texts if run(root, {'chat_id': GROUP, 'text': t})[0] != 2]
    files = run(root, {'chat_id': GROUP, 'text': 'csatolva', 'files': ['/tmp/x/FamilyOSApp.swift']})[0]
    return not bad and files == 2


@case
def fos_review_58802_rows_allowed(root):
    # INFO 1 overblocks, and the mutants' allow-side target rows (M11 WEB, M25 photofos); a sentence's "fos."
    setup(root, projektek=FOS_PROJEKTEK)
    texts = ['FOSÁS', 'a banki kapcsolattartónk írt', 'WEB-alkalmazás', 'photofos-x', 'ez fos.', 'ez fos. Újra kell',
             'a tankolási blokk fotójából kiolvassa', 'eb alkalmazkodik a gazdihoz']
    bad = [t for t in texts if run(root, {'chat_id': GROUP, 'text': t})[0] != 0]
    return not bad


@case
def fos_review_58827_rows_blocked(root):
    # L1 a suffix without a hyphen (FOSnál, Family OSben), L2 the U+2043 hyphen bullet, L3 fail-closed (KLODEL-DÖNTÉS
    # 58829, A): the all-lower-case identifiers and a path element; and the accepted overblock "Family ostorcsapás".
    # The en dash rows are the fold view's target rows (mutant N26: the fold must start from the dash-mapped view).
    setup(root, projektek=FOS_PROJEKTEK)
    texts = ['FOSnál kész', 'a FOSról írok', 'Family OSben', 'FamilyOSben', 'FAMILYOSnak', 'familyosapp indul',
             'familyosd újraindítva', 'family-osapp', '/srv/fos/ alatt', 'fos/data kész', 'C:\\fos\\x',
             'Family\u2043OS kész', 'EB\u2043alkalmazás', 'FOS\u2043PORT', 'Family ostorcsapás',
             'gépnél\u2013csomag kész', 'Enable\u2013Banking redirect', 'gépnél\u2043csomag']
    bad = [t for t in texts if run(root, {'chat_id': GROUP, 'text': t})[0] != 2]
    return not bad


@case
def fos_review_58827_rows_allowed(root):
    # an upper-case letter after FOS is another word; a lower-case "fos" ending a Hungarian word before a hyphen or "_"
    # (mutant N06: the letter bound before "fos" is Unicode, "csúfos-kép" is not fos-kép)
    setup(root, projektek=FOS_PROJEKTEK)
    texts = ['FOSZ', 'FOSÁS', 'FOSZTÓ', 'csúfos-kép', 'csúfos_x', 'a csúfos.Holnap', 'ez fos.', 'Fos lett']
    bad = [t for t in texts if run(root, {'chat_id': GROUP, 'text': t})[0] != 0]
    return not bad


@case
def fos_blocked_without_any_store_file(root):
    # built in: no privat-temak.json, no project keyword list, nothing known -> still blocked (and fail-closed anyway)
    setup(root, temak=None, projektek=FOS_PROJEKTEK)
    return run(root, {'chat_id': GROUP, 'text': 'Family OS kész'})[0] == 2


def main():
    bad = 0
    for fn in CASES:
        with tempfile.TemporaryDirectory() as root:
            ok = fn(root)
        print(('PASS ' if ok else 'FAIL ') + fn.__name__)
        bad += not ok
    print(f'{len(CASES) - bad}/{len(CASES)} pass')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
