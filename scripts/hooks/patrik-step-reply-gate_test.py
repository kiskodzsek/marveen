#!/usr/bin/env python3
"""Tests for patrik-step-reply-gate.py (Klodel 41154): the step_phrase() core, the PATRIK-LEPES value check, and the
hook end to end against a temporary reply-mark ledger and agents directory (synthetic chat and message ids)."""
import importlib.util
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
GATE = os.path.join(HERE, 'patrik-step-reply-gate.py')
SPEND = os.path.join(HERE, 'reply-marks-spend.py')
spec = importlib.util.spec_from_file_location('gate', GATE)
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'lib'))
import reply_marks  # noqa: E402

PRIV, GROUP, OTHER = '111', '-222', '333'
TOOL = 'mcp__plugin_telegram_telegram__reply'
GOOD = 'mira 41144: a Reel a profil posztja, API-n nem hirdethető'


class StepPhrase(unittest.TestCase):
    def test_steps_put_on_the_reader(self):
        # Klodel 41154's own examples, and the TG 6048 sentence shape.
        for text in ('Nyomd meg a Kiemelés gombot.', 'Ezt te nyomod, mi nem tudjuk.', 'Kattints a linkre.',
                     'Lépj be a Metába, és kész.', 'Töltsd fel a videót az Ads Managerbe.', 'Holnap te indítod.',
                     'Futtasd le ezt a parancsot.', 'Másold be a kódot.', 'Ehhez a gépnél kell lenned.',
                     'Kérlek, jelentkezz be.', 'Elindítod reggel?', 'Fel kell töltened a fájlt.',
                     'Állítsd be a keretet.', 'Kapcsold be a kétlépcsős azonosítást.'):
            self.assertIsNotNone(gate.step_phrase(text), text)

    def test_negated_or_past_or_ours_passes(self):
        for text in ('Nem kell nyomnod semmit, mi intézzük.', 'Ne töltsd fel, már fent van.',
                     'Nem te indítod, hanem Pulzus.', 'Megnyomtad, köszönöm, élesben van.',
                     'Feltöltöttük, a videó a fiókban van.', 'Mi elindítjuk ma éjjel.', 'Kész, kiment.',
                     'Patrik kérte: „nyomd meg”, ezt már megcsináltuk.', 'Balázs, töltsd fel a számlát.',
                     'A link: https://example.com/kattints', 'Beírtam a gépnél-teendőid közé.',
                     'Poszt-szöveg: „Idén karácsonyra indítsd el anyukádnak a Meséld el!-t.”'):
            self.assertIsNone(gate.step_phrase(text), text)

    def test_hole_old_card_c4f0b5bb(self):
        # Viktor 7c4bd122 HOLE-OLD: words between the verb and "be", the conditional, English, "engedélyezd"
        for text in ('Kérlek jelentkezz már be.', 'Lépnél be újra?', 'lépj már végre be', 'Please log in again',
                     'engedélyezd a Codexet', 'Log in again, please.', 'Kész. Sign in again a Metában.',
                     'Engedélyezned kell a hozzáférést.'):
            self.assertIsNotNone(gate.step_phrase(text), text)
        self.assertEqual(gate.step_phrase('Kész. Sign in again a Metában.'), 'Sign in again')
        for text in ('A log in again gomb nálunk volt.', 'Belépett a Metába.', 'Nem kell engedélyezned semmit.',
                     'Engedélyeztük a Codexet.', 'Ne lépj már be, Pulzus intézi.', 'A belépés rendben van.'):
            self.assertIsNone(gate.step_phrase(text), text)

    def test_hidden_characters_do_not_hide_a_step(self):
        self.assertIsNotNone(gate.step_phrase('Nyomd​ meg a gombot.'))
        self.assertIsNotNone(gate.step_phrase('ＮＹＯＭＤ ＭＥＧ.'))

    def test_negation_applies_to_its_own_sentence_only(self):
        self.assertIsNotNone(gate.step_phrase('Ezt nem kell. Nyomd meg a gombot.'))


class HolLine(unittest.TestCase):
    """Card 793ef49d (Patrik TG 7586): a step message says where, and why there when it is tied to a device."""
    def test_the_two_messages_behind_tg_7586(self):
        # TG 7576 (an iPhone probe) and TG 7582 (a sign-in on the mini) went out without where and why
        self.assertIn('nincs benne "Hol:"', gate.hol_problem('Nyisd meg iPhone-on a linket, és nyomd meg a gombot.'))
        self.assertIn('eszközt', gate.hol_problem('Lépj be a Codexbe.\nHol: a minin'))
        self.assertIn('eszközt', gate.hol_problem('Próbáld ki.\nHol: iPhone-on, Safariban'))

    def test_where_lines_that_pass(self):
        for text in ('Nyomd meg.\nHol: a dashboardon (bubek.tail1e217c.ts.net), bármelyik eszközön',
                     'Nyomd meg.\nHol: a minin, mert a Codex-belépés csak ott él',
                     'Nyomd meg.\n*Hol:* iPhone-on, mert a hiba csak mobil Safariban jön elő',
                     'Nyomd meg.\n- Hol: a Meta Ads Managerben',
                     'Nyomd meg.\nhol: Vercel konzol, Settings > Domains',
                     'Nyomd meg.\nHOL: telefonon vagy gépen, akármelyiken',
                     'Nyomd meg.\nHol: a MacBookon, mert, a nyomtató csak arra van telepítve'):
            self.assertIsNone(gate.hol_problem(text), text)

    def test_neg_where_lines_that_block(self):
        for text, want in (('Nyomd meg.', 'nincs benne'), ('Nyomd meg.\nHol:', 'nincs benne'),
                           ('Nyomd meg.\nHol: -', 'nincs benne'), ('Nyomd meg.\nHol: ?', 'nincs benne'),
                           ('Nyomd meg. Hol: a minin', 'nincs benne'),       # not at the start of a line
                           ('Nyomd meg.\nHol: a Mac minin', 'eszközt'), ('Nyomd meg.\nHol: telefonon', 'eszközt'),
                           ('Nyomd meg.\nHol: a gépeden', 'eszközt'), ('Nyomd meg.\nHol: az iPaden', 'eszközt'),
                           ('Nyomd meg.\nHol: a laptopon', 'eszközt'), ('Nyomd meg.\nHol: Androidon', 'eszközt'),
                           ('Nyomd meg.\nHol: a minin, mert', 'eszközt'),        # "mert" with no reason
                           ('Nyomd meg.\nHol: a minin, mert kell', 'eszközt'),   # under three words
                           ('Nyomd meg.\nHol: a dashboardon\nHol: utána a minin', 'eszközt')):   # every Hol line
            self.assertIn(want, gate.hol_problem(text) or 'PASSED', text)

    def test_device_words_are_words(self):
        for text in ('Nyomd meg.\nHol: a minimum keretnél, az Ads Managerben',
                     'Nyomd meg.\nHol: a gépelési mezőben, a Vercel konzolon',
                     'Nyomd meg.\nHol: a telefonszám-mezőben, a Stripe-oldalon'):
            self.assertIsNone(gate.hol_problem(text), text)

    def test_neg_inflected_device_viktor_66098(self):   # FAIL-OPEN on 2f6b96fc: listed suffixes only
        for where in ('a telefonodban', 'a telefonomon', 'a gépben', 'a gépemen', 'géppel', 'a mobilodban',
                      'a minisen', 'az iPhone-odon', 'a MacBookomon', 'a laptopodon', 'a számítógépeden'):
            self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: ' + where) or 'PASSED', where)

    def test_neg_negated_any_device_viktor_66098(self):
        for where in ('nem bármelyik gépen', 'ne bármelyik telefonon', 'nem akármelyik gépen', 'sem bárhol a minin'):
            self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: ' + where) or 'PASSED', where)
        self.assertIsNone(gate.hol_problem('Nyomd meg.\nHol: bármelyik gépen, nem kell a mini'))

    def test_words_sharing_a_stem_are_no_device(self):   # the exception list; admin and minimum stay right
        for where in ('a gépelés mezőben, a Vercel konzolon', 'a gépi fordítás fülön, a Stripe-ban',
                      'a minimum keret mezőben', 'a miniszteri oldal linkjén', 'a minimál nézetben',
                      'a miniatűr képeknél, a Metricoolban', 'a telefonszám mezőben, a Billingóban',
                      'az admin felületen', 'a gépjármű rovatban, a NAV-oldalon'):
            self.assertIsNone(gate.hol_problem('Nyomd meg.\nHol: ' + where), where)

    def test_hidden_characters_and_accents(self):
        self.assertIsNone(gate.hol_problem('Nyomd meg.\nH​ol: a Vercel konzolon'))
        self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: a számítógépen'))

    def test_neg_viktor_66109_axes(self):   # FAIL-OPEN on 97c55a2f, one row set per assumption
        # (a) a letter before the stem: a compound names the device too (the macminin row is the regression)
        for where in ('a macminin', 'az okostelefonodon', 'a táblagépen', 'a munkagépemen', 'a fejlesztőgépen',
                      'a kliensgépen', 'a céglaptopon', 'a teszttelefonon', 'az ügyfélgépen', 'a virtuális gépen'):
            self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: ' + where) or 'PASSED', where)
        for where in ('a megépített dashboardon', 'az adminisztrátori felületen', 'a Supabase adminban'):
            self.assertIsNone(gate.hol_problem('Nyomd meg.\nHol: ' + where), where)   # a free prefix stays out
        # (b) folding must not change the meaning: "mért" is not "mert"; a real accented reason still counts
        for where in ('a telefonon, a mért értékek alapján jó', 'a minin, mért adatok szerint az a jobb'):
            self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: ' + where) or 'PASSED', where)
        self.assertIsNone(gate.hol_problem('Nyomd meg.\nHol: a minin, mert a Codex-belépés csak ott él'))
        self.assertIsNone(gate.hol_problem('Nyomd meg.\nHol: a gépeden, MERT a böngésződ már be van lépve'))
        # (c) a numbered list item is a Hol line too
        for text in ('Nyomd meg.\nHol: a dashboardon\n1. Hol: a minin', 'Nyomd meg.\nHol: a dashboardon\n2) Hol: a minin',
                     'Nyomd meg.\n10. Hol: a telefonodon'):
            self.assertIn('eszközt', gate.hol_problem(text) or 'PASSED', text)
        self.assertIsNone(gate.hol_problem('Nyomd meg.\n1. Hol: a Vercel konzolon'))
        # (d) an exception stem must not cover a real device compound
        self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: a telefonalkalmazásban') or 'PASSED')
        self.assertIsNone(gate.hol_problem('Nyomd meg.\nHol: a dashboardon, telefonálj, ha elakadsz'))

    def test_neg_viktor_66500_any_hol_any_mark(self):   # FAIL-OPEN on 799d6c91 next to a good Hol line
        good = 'Nyomd meg.\nHol: a dashboardon\n'
        # (1) whatever stands before "Hol:" in the line, the device after it needs a reason
        for line in ('– Hol: a minin', '—Hol: a minin', 'a) Hol: a minin', '(1) Hol: a minin', 'iv. Hol: a minin',
                     '· Hol: a minin', '◦ Hol: a minin', '▪ Hol: a minin', '→ Hol: a minin', '» Hol: a minin',
                     '📌 Hol: a minin', '✅ Hol: a minin', '# Hol: a minin', '### Hol: a minin', '+ Hol: a minin',
                     '- [ ] Hol: a minin', '***Hol:*** a minin', '**_Hol:_** a minin', '`Hol:` a minin',
                     '2. lépés – Hol: az iPhone-on'):
            self.assertIn('eszközt', gate.hol_problem(good + line) or 'PASSED', line)
        for line in ('– Hol: a Vercel konzolon', 'Megnézzük ott, ahol: a minin is fut'):   # no device / "ahol" is no Hol
            self.assertIsNone(gate.hol_problem(good + line), line)
        # (2) a mark or quote around the negation or the "any" word hides nothing
        for where in ('*nem* bármelyik gépen', '**nem** bármelyik gépen', '_nem_ bármelyik gépen',
                      'nem *bármelyik* gépen', 'nem „bármelyik” gépen'):
            self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: ' + where) or 'PASSED', where)
        self.assertIsNone(gate.hol_problem('Nyomd meg.\nHol: a minin, mert a _Codex_ belépés csak ott él'))
        # (3) dashes alone are no place
        for where in ('———', '– – –'):
            self.assertIn('nincs benne', gate.hol_problem('Nyomd meg.\nHol: ' + where) or 'PASSED', where)

    def test_neg_reason_shapes_viktor_66500_mutants(self):   # M13, M14, M15/M20, M07
        for where in ('a minin, mert ott van', 'a minin, mert . . . -', 'a minin, mertek szerint ez a jobb hely',
                      'az okosgépeden'):
            self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: ' + where) or 'PASSED', where)

    def test_neg_segment_rule_viktor_66511_mutants(self):   # N12, N18, N19, N10, N04, N05, N16
        for where in ('a dashboardon; hol: az iPhone-on',                                  # every "hol:" is read
                      'az iPhone-on, aztán hol: a minin, mert ott a Codex-belépés él',   # a later reason: fail-closed
                      'az iPhone-on, hol: bármelyik böngészőben',                         # a later "any": fail-closed
                      'a minin, `nem` bármelyik gépen', 'a minin, "nem" bármelyik gépen'):
            self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol: ' + where) or 'PASSED', where)
        self.assertIn('eszközt', gate.hol_problem('Nyomd meg.\nHol : az iPhone-on') or 'PASSED')
        self.assertIn('nincs benne', gate.hol_problem('Nyomd meg.\nHol: ab') or 'PASSED')

    def test_because_is_linear_viktor_66109(self):   # the old BECAUSE regex was quadratic on a repeated "mert,"
        for body in ('mert,' * 13000, 'mert' * 16000, 'mert, ' * 11000):   # each about 64 KB; no space is the slow one
            t0 = time.time()
            gate.hol_problem('Nyomd meg.\nHol: a telefonon ' + body)
            self.assertLess(time.time() - t0, 0.5, body[:12])
        for tail in (' a dashboardon', ' a minin, bármelyik gépen'):   # every "hol:" is read only to the next one
            t0 = time.time()
            gate.hol_problem('Nyomd meg.\nHol: a dashboardon\n' + 'hol:' * 16000 + tail)
            self.assertLess(time.time() - t0, 0.5, tail)


class Hook(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.marks = os.path.join(self.tmp, 'reply-marks.jsonl')
        self.agents = os.path.join(self.tmp, 'agents')
        for n in ('mira', 'kernel', 'dave', 'pulzus'):
            os.makedirs(os.path.join(self.agents, n))
        os.environ['REPLY_MARKS_PATH'] = self.marks
        # The inter-agent queue (store/claudeclaw.db agent_messages), synthetic rows: the writer is "main".
        self.db = os.path.join(self.tmp, 'claudeclaw.db')
        con = sqlite3.connect(self.db)
        con.execute('CREATE TABLE agent_messages (id INTEGER PRIMARY KEY, from_agent TEXT NOT NULL, to_agent TEXT NOT NULL,'
                    ' content TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL)')
        now = int(time.time())
        for row in ((41144, 'mira', 'main', now - 3600), (41154, 'main', 'kernel', now - 60),
                    (40001, 'kernel', 'main', now - 8 * 86400), (41200, 'main', 'main', now - 60)):
            con.execute("INSERT INTO agent_messages VALUES (?, ?, ?, 'x', 'done', ?)", row)
        # Sign-in steps (hibanapló 2026-11-16 09:31, TG 6174): a measured failed probe, and a team claim without one.
        for row in ((41300, 'pulzus', 'main', 'A meglévő belépéssel claude -p: 401 authentication_failed.', now - 60),
                    (41301, 'dave', 'main', 'A flotta-token tilos, a BubekAI-hoz külön belépés kell.', now - 60),
                    (41302, 'pulzus', 'main', 'A meglévő belépéssel a claude -p nem bukott el, megy.', now - 60),
                    (41303, 'mira', 'main', 'A Meta hirdetési API hívás 403-at adott.', now - 60)):
            con.execute("INSERT INTO agent_messages VALUES (?, ?, ?, ?, 'done', ?)", row)
        con.commit()
        con.close()
        os.environ['LEDGER_DB_PATH'] = self.db
        reply_marks._pending.clear()
        reply_marks.bind_call(None)

    def tearDown(self):
        os.environ.pop('LEDGER_DB_PATH', None)
        shutil.rmtree(self.tmp, ignore_errors=True)
        reply_marks._pending.clear()
        reply_marks.bind_call(None)

    def mark(self, chat=GROUP, value=GOOD, agent='main', kind='PATRIK-LEPES'):
        reply_marks.add(kind, chat, agent, value)

    def run_gate(self, chat, text, agent='main', tool=TOOL, call=None, raw=None, owner_env=True, root=None, hol=True):
        # hol=True: the older tests measure the mark logic; a neutral where-line (card 793ef49d) keeps them about that
        if hol:
            text = text + '\nHol: a Meta Ads Managerben, bármelyik eszközön.'
        env = dict(os.environ, MAIN_AGENT_ID='main', MARVEEN_AGENT_ID=agent, MARVEEN_OWNER_CHATS=f'{PRIV},{GROUP}',
                   REPLY_MARKS_PATH=self.marks, MARVEEN_AGENTS_DIR=self.agents, LEDGER_DB_PATH=self.db,
                   CLAUDE_PROJECT_DIR=root or self.tmp)
        if not owner_env:
            env.pop('MARVEEN_OWNER_CHATS')
        payload = {'tool_name': tool, 'tool_input': {'chat_id': chat, 'text': text}}
        if call:
            payload['tool_use_id'] = call
        p = subprocess.run([sys.executable, '-I', GATE], input=raw if raw is not None else json.dumps(payload),
                           env=env, capture_output=True, text=True, timeout=30)
        return p.returncode, p.stderr

    def test_neg_step_without_mark_blocks(self):
        rc, err = self.run_gate(GROUP, 'Nyomd meg a Kiemelés gombot.')
        self.assertEqual(rc, 2)
        self.assertIn('LÉPÉS-KAPU', err)
        self.assertIn('PATRIK-LEPES', err)
        self.assertEqual(self.run_gate(PRIV, 'Te indítod holnap.')[0], 2)

    def test_step_with_mark_passes(self):
        self.mark()
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a Kiemelés gombot.')[0], 0)

    def test_neg_step_with_mark_without_hol_blocks_and_keeps_the_mark(self):   # card 793ef49d
        self.mark()
        rc, err = self.run_gate(GROUP, 'Nyomd meg a Kiemelés gombot.', hol=False)
        self.assertEqual(rc, 2)
        self.assertIn('Hol:', err)
        self.assertIn('7586', err)
        self.assertIn('megmarad', err)
        # the same mark, the line added: passes without a new mark
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a Kiemelés gombot.\nHol: az Ads Managerben, bárhol.',
                                       hol=False)[0], 0)

    def test_neg_device_without_reason_blocks_end_to_end(self):
        self.mark()
        rc, err = self.run_gate(PRIV, 'Lépj be a Codexbe.\nHol: a minin', hol=False)
        self.assertEqual(rc, 2)
        self.assertIn('mert', err)

    def test_neg_no_mark_no_hol_names_both(self):   # one round tells both problems
        rc, err = self.run_gate(GROUP, 'Nyomd meg a gombot.', hol=False)
        self.assertEqual(rc, 2)
        self.assertIn('Hol:', err)
        self.assertIn('PATRIK-LEPES', err)

    def test_non_step_needs_no_hol(self):
        self.assertEqual(self.run_gate(GROUP, 'Kész, kiment az élesre.', hol=False)[0], 0)
        self.assertEqual(self.run_gate(GROUP, 'Nem kell nyomnod semmit.', hol=False)[0], 0)

    def test_negated_step_passes_without_mark(self):
        self.assertEqual(self.run_gate(GROUP, 'Nem kell nyomnod semmit, mi intézzük.')[0], 0)
        self.assertEqual(self.run_gate(GROUP, 'Megnyomtad, köszönöm.')[0], 0)

    def test_neg_mark_without_msg_id_or_name_blocks(self):
        self.mark(value='nincs belső út, mértem')
        rc, err = self.run_gate(GROUP, 'Nyomd meg a gombot.')
        self.assertEqual(rc, 2)
        self.assertIn('msg_id', err)
        self.mark(value='valaki 41144: nincs belső út')
        rc, err = self.run_gate(GROUP, 'Nyomd meg a gombot.')
        self.assertEqual(rc, 2)
        self.assertIn('csapattag', err)

    def test_value_is_a_reference_to_the_queue(self):
        # Viktor 41257 LOW 2 (Klodel 41260): the msg_id is a queue row of the last 7 days with the named agent as
        # sender or recipient, and the named agent is not the writer.
        names = {'mira', 'kernel', 'dave', 'main'}
        self.assertIsNone(gate.value_problem(GOOD, names, 'main'))
        self.assertIsNone(gate.value_problem('Kernel 41154: a targeting search csak Patrik tokenjével', names, 'main'))
        # the missing msg_id is named as such, not as an unreadable queue (an empty IN () would also fail)
        self.assertIn('nincs benne a mérés msg_id', gate.value_problem('mira mérte, nincs belső út', names, 'main'))
        self.assertIn('nincs benne a mérés msg_id', gate.value_problem('mira 123: rövid id', names, 'main'))
        self.assertIn('csapattag', gate.value_problem('valaki 41144: nincs belső út', names, 'main'))
        self.assertIn('saját', gate.value_problem('main 41200: én mértem', names, 'main'))   # own name
        self.assertIn('üzenetsor', gate.value_problem('dave 41144: nincs út', names, 'main'))  # dave not a party
        self.assertIn('üzenetsor', gate.value_problem('kernel 40001: régi', names, 'main'))   # 8 days old
        self.assertIn('üzenetsor', gate.value_problem('kernel 2026: az év', names, 'main'))    # no such row
        self.assertIn('üzenetsor', gate.value_problem('mira 8080: port', names, 'main'))
        os.environ['LEDGER_DB_PATH'] = os.path.join(self.tmp, 'nincs.db')
        self.assertIn('nem olvasható', gate.value_problem(GOOD, names, 'main'))             # fail closed

    def test_neg_own_name_or_unknown_msg_id_blocks_end_to_end(self):
        self.mark(value='main 41154: én néztem meg')
        rc, err = self.run_gate(GROUP, 'Nyomd meg a gombot.')
        self.assertEqual(rc, 2)
        self.assertIn('saját', err)
        self.mark(value='kernel 2026: nincs belső út')
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot.')[0], 2)
        self.mark(value='kernel 41154: nincs belső út')
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot.')[0], 0)

    def test_login_topic(self):
        for text in ('Lépj be a Codexbe.', 'A BubekAI-hoz külön belépés kell, kérlek nyomd meg.',
                     'Jelentkezz be a GitHubra.', 'Futtasd a /login parancsot.', 'Kell egy OAuth hitelesítés.',
                     'Sign in, majd kattints.', 'Futtasd: claude setup-token'):
            self.assertTrue(gate.login_topic(text), text)
        for text in ('Nyomd meg a Kiemelés gombot.', 'Töltsd fel a videót.', 'Poszt: „Lépj be a családi körbe”.',
                     'A link: https://example.com/login', 'Kattints az author mezőre.'):
            self.assertFalse(gate.login_topic(text), text)

    def test_login_topic_viktor_7c4bd122(self):
        # L1: separable-prefix forms, log in / authenticate; L3: no over-match; L4: normalised before matching
        for text in ('Be kell lépned a Claude-ba a gépen.', 'Be kell jelentkezned a Codex fiókba.',
                     'Lépnél be újra a Claude-ba?', 'Jelentkezz már be.', 'Kérlek lépj már végre be a gépen.',
                     'Be tudsz lépni a gépen?', 'Please log in again.', 'Log-in kell.', 'Authenticate again.',
                     'Re-authentication kell.', 'A Codexhez új bel​épés kell.', 'Futtasd: ｌｏｇｉｎ'):
            self.assertTrue(gate.login_topic(text), text)
        for text in ('Nyomd meg a gombot a signing oldalon.', 'Írd alá a hitelesített másolatot.',
                     'A belépő ára 5000 Ft, fizesd ki.', 'A csomag belépett a rendszerbe, nyomd meg az OK-t.',
                     'Be van töltve a lap, nyomd meg.', 'A blogin oldalon kattints.'):
            self.assertFalse(gate.login_topic(text), text)

    def test_failure_words_viktor_7c4bd122(self):
        # L3: the words of a genuine failed-probe report; L2: a negation after the word, or a few words before it
        for text in ('sikertelen volt', 'nem sikerült', 'a próba nem ment át', 'visszautasította', 'elutasítva',
                     'rejected', 'denied', 'error 400', 'a Codex elutasította'):
            self.assertTrue(gate.has_failure(gate.fold(text)), text)
        for text in ('hiba nélkül lefutott', 'nem volt hiba', 'nem adott 401-et', 'a 401 megszűnt', 'without failure',
                     'never failed', '0 hiba', 'a hiba nem jött elő', 'Klodel utasítása szerint megy',
                     'nem kaptunk 403-at', 'nem kaptunk  401-et'):   # two spaces (a wrapped paste): 13 chars back
            self.assertFalse(gate.has_failure(gate.fold(text)), text)
        self.assertTrue(gate.has_failure(gate.fold('10 hiba')))   # "0 hiba" only as its own number
        # Viktor 48114 I1: three survivors of his round-3 mutants (post-verb "nem kaptam", "nem volt"; ";" ends a sentence)
        self.assertFalse(gate.has_failure(gate.fold('401-et nem kaptam')))
        self.assertFalse(gate.has_failure(gate.fold('hiba nem volt')))
        self.assertFalse(gate.sentence_with(gate.fold('a meglévő belépés rendben; a deploy elbukott'),
                                            gate.EXISTING.search, gate.has_failure))

    def test_round2_viktor_48105(self):
        # R2: "be" + a lép-/jelentkez- word that is no sign-in
        for text in ('Írd be lépésenként a parancsokat.', 'Állítsd be lépcsőzetesen a fényerőt.',
                     'Add be jelentkezését a tanfolyamra.', 'Tedd be lépés közben a kártyát.'):
            self.assertFalse(gate.login_topic(text), text)
        self.assertTrue(gate.login_topic('Be kell lépned a Claude-ba a gépen.'))
        # R3: a post-verb negation, "semmi(lyen)", "egy ... sem", a word after "nem volt"; m24: "nem jött"
        for text in ('hibát nem kaptunk', '401-et nem adott', 'semmi hiba', 'nem kaptunk semmilyen hibát',
                     'egy 401-et sem kaptunk', 'nem volt semmi hiba', 'nem volt permission denied', 'nem jött 401',
                     'nem adott egy 401-et', '401-et nem dobott', 'hibát nem jelzett'):
            self.assertFalse(gate.has_failure(gate.fold(text)), text)
        # R1: a dot inside a word or a version is no sentence end, and "2.0 401" is no "0 401"
        names = {'mira', 'kernel', 'dave', 'pulzus', 'main'}
        con = sqlite3.connect(self.db)
        now = int(time.time())
        rows = ((41320, 'A meglévő belépéssel futtattam (v2.1.3): 401.'),
                (41321, 'A meglévő belépés a ~/.claude/.credentials.json mellett: 401.'),
                (41322, 'claude 2.0 401 a meglévő belépéssel'),
                (41323, 'A meglévő belépéssel: authentication_failed\n(claude -p)'),
                (41324, 'A Vercel deploy elbukott\nKülön téma: a belépés rendben van'))
        for mid, content in rows:
            con.execute("INSERT INTO agent_messages VALUES (?, 'pulzus', 'main', ?, 'done', ?)", (mid, content, now - 60))
        con.commit()
        con.close()
        for mid, _ in rows[:-1]:
            self.assertIsNone(gate.value_problem('pulzus %d: a meglévő belépéssel elbukott, 401' % mid, names, 'main',
                                                 login=True), mid)
        self.assertIsNone(gate.value_problem('pulzus 41320: a meglévő belépéssel (claude.ai) 401', names, 'main',
                                             login=True))
        # a line break alone also ends a sentence: the failure and the sign-in word are apart
        p = gate.value_problem('pulzus 41324: a meglévő belépéssel elbukott, 401', names, 'main', login=True)
        self.assertIsNotNone(p)
        self.assertIn('elbukott belépés-próbáról', p)

    def test_neg_failure_and_sign_in_in_one_sentence(self):
        # L2: the failure word and the sign-in word (the queue row) / the existing word (the mark) in ONE sentence
        names = {'mira', 'kernel', 'dave', 'pulzus', 'main'}
        con = sqlite3.connect(self.db)
        now = int(time.time())
        for row in ((41315, 'pulzus', 'main', 'A Vercel deploy elbukott. Külön téma: a belépés rendben van.', now - 60),
                    (41316, 'pulzus', 'main', 'A meglévő belépéssel a próba sikertelen volt, a Codex elutasította.',
                     now - 60)):
            con.execute("INSERT INTO agent_messages VALUES (?, ?, ?, ?, 'done', ?)", row)
        con.commit()
        con.close()
        p = gate.value_problem('pulzus 41315: a meglévő belépéssel elbukott', names, 'main', login=True)
        self.assertIsNotNone(p)   # a FAIL, not a TypeError ERROR, when the gate lets it through (Viktor 48105 INFO)
        self.assertIn('elbukott belépés-próbáról', p)
        self.assertIsNone(gate.value_problem('pulzus 41316: a meglévő belépéssel elbukott', names, 'main', login=True))
        p = gate.value_problem('pulzus 41316: a meglévő belépés rendben. A deploy elbukott.', names, 'main', login=True)
        self.assertIsNotNone(p)
        self.assertIn('MEGLÉVŐ', p)

    def test_neg_separable_sign_in_step_end_to_end(self):
        # L1 end to end: TG 6174's claim mark no longer lets "Be kell lépned ..." through; a probe mark does
        self.mark(value='dave 41301: a flotta-token tilos, külön belépés kell')
        rc, err = self.run_gate(GROUP, 'Be kell lépned a Claude-ba a gépen.')
        self.assertEqual(rc, 2)
        self.assertIn('MEGLÉVŐ', err)
        self.mark(value='pulzus 41300: a meglévő belépéssel claude -p: 401')
        self.assertEqual(self.run_gate(GROUP, 'Be kell lépned a Claude-ba a gépen.')[0], 0)
        # L3: "signing" is no sign-in, so a plain reference mark passes it
        self.mark(value='dave 41301: a flotta-token tilos, külön belépés kell')
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot a signing oldalon.')[0], 0)

    def test_failure_words(self):
        for text in ('401', 'a próba elbukott', 'authentication_failed', 'nem működik', 'not logged in', 'lejárt'):
            self.assertTrue(gate.has_failure(gate.fold(text)), text)
        for text in ('nem bukott el', 'nem hibás', 'not failed', 'minden rendben, megy', ''):
            self.assertFalse(gate.has_failure(gate.fold(text)), text)

    def test_neg_login_step_needs_a_failed_existing_sign_in_probe(self):
        # TG 6174: the mark named a team claim ("flotta-token tilos", Dave 43852), not a probe; that must not pass.
        names = {'mira', 'kernel', 'dave', 'pulzus', 'main'}
        ok = 'pulzus 41300: a meglévő belépéssel claude -p: 401'
        self.assertIsNone(gate.value_problem(ok, names, 'main', login=True))
        self.assertIsNone(gate.value_problem(ok, names, 'main', login=False))
        self.assertIn('MEGLÉVŐ', gate.value_problem('dave 41301: a flotta-token tilos', names, 'main', login=True))
        self.assertIn('MEGLÉVŐ', gate.value_problem('pulzus 41300: 401', names, 'main', login=True))  # no "existing"
        self.assertIn('MEGLÉVŐ', gate.value_problem('pulzus 41300: a meglévő belépés nem bukott el', names, 'main',
                                                    login=True))
        # the value says it, but the referenced row is a claim, a non-failure, or an unrelated message
        for ref in ('dave 41301', 'pulzus 41302', 'mira 41144', 'mira 41303'):  # 41303: a failure, not a sign-in
            p = gate.value_problem(ref + ': a meglévő belépéssel elbukott', names, 'main', login=True)
            self.assertIn('elbukott belépés-próbáról', p, ref)
        self.assertIn('üzenetsor', gate.value_problem('kernel 40001: a meglévő belépés elbukott', names, 'main',
                                                      login=True))
        # without login the old rule is unchanged: a reference is enough
        self.assertIsNone(gate.value_problem('dave 41301: nincs belső út', names, 'main', login=False))

    def test_neg_login_step_end_to_end(self):
        self.mark(value='dave 41301: a flotta-token tilos, külön belépés kell')
        rc, err = self.run_gate(GROUP, 'A BubekAI-hoz lépj be a Claude-ba és a Codexbe.')
        self.assertEqual(rc, 2)
        self.assertIn('MEGLÉVŐ', err)
        self.mark(value='pulzus 41300: a meglévő belépéssel claude -p: 401')
        self.assertEqual(self.run_gate(GROUP, 'A BubekAI-hoz lépj be a Claude-ba és a Codexbe.')[0], 0)
        # the same claim mark still passes a step that is not about signing in
        self.mark(value='dave 41301: a flotta-token tilos, külön belépés kell')
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a Kiemelés gombot.')[0], 0)

    def projektek(self, data):
        root = os.path.join(self.tmp, 'root')
        os.makedirs(os.path.join(root, 'store'), exist_ok=True)
        with open(os.path.join(root, 'store', 'projektek.json'), 'w', encoding='utf-8') as f:
            f.write(data if isinstance(data, str) else json.dumps(data))
        return root

    def test_neg_owner_chats_from_projektek_json(self):
        # Viktor 41257 MEDIUM: production reads store/projektek.json (no MARVEEN_OWNER_CHATS); TG 6049 was the group.
        root = self.projektek({'elo_uzenet': {'privat': {'chat_id': int(PRIV), 'message_id': 1},
                                              'csoport': {'chat_id': int(GROUP), 'message_id': 2}}})
        self.assertEqual(self.run_gate(PRIV, 'Nyomd meg a gombot.', owner_env=False, root=root)[0], 2)
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot.', owner_env=False, root=root)[0], 2)
        self.assertEqual(self.run_gate(OTHER, 'Nyomd meg a gombot.', owner_env=False, root=root)[0], 0)
        root = self.projektek({'elo_uzenet': {'privat': PRIV, 'csoport': GROUP}})  # bare ids
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot.', owner_env=False, root=root)[0], 2)

    def test_unknown_owner_chats_pass_and_say_so(self):
        for data in (None, 'not json', {'elo_uzenet': None}, {'elo_uzenet': {'privat': {}}}):
            root = self.projektek(data) if data is not None else os.path.join(self.tmp, 'ures')
            rc, err = self.run_gate(GROUP, 'Nyomd meg a gombot.', owner_env=False, root=root)
            self.assertEqual(rc, 0, data)
            self.assertIn('the gate is off', err, data)

    def test_main_agent_id_counts_as_a_name_for_another_writer(self):
        reply_marks.add('PATRIK-LEPES', GROUP, 'kernel', 'main 41154: a Kiemelés csak a Meta felületén')
        self.assertEqual(self.run_gate(GROUP, 'Kattints a Kiemelés gombra.', agent='kernel')[0], 0)

    def test_neg_mark_of_another_chat_kind_or_agent_blocks(self):
        self.mark(chat=PRIV)
        self.mark(kind='KESZ-EREDMENY')
        self.mark(agent='dave')
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot.')[0], 2)

    def test_one_mark_one_message(self):
        self.mark()
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot.')[0], 0)
        self.assertEqual(self.run_gate(GROUP, 'És kattints a linkre.')[0], 2)

    def test_one_mark_one_sent_message_in_hold_mode(self):
        self.mark()
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot.', call='toolu_A')[0], 0)
        with open(self.marks, encoding='utf-8') as f:
            rows = [json.loads(line) for line in f if line.strip()]
        # Held for toolu_A, not spent: a reply another gate blocks keeps the mark (Klodel 41147).
        self.assertEqual([(r.get('call'), 'used' in r) for r in rows if 'nonce' not in r], [('toolu_A', False)])
        subprocess.run([sys.executable, '-I', SPEND], input=json.dumps({'tool_use_id': 'toolu_A'}),
                       env=dict(os.environ, REPLY_MARKS_PATH=self.marks), capture_output=True, text=True, timeout=30)
        self.assertEqual(self.run_gate(GROUP, 'És kattints a linkre.', call='toolu_B')[0], 2)

    def test_other_chat_edit_and_bad_input_pass(self):
        self.assertEqual(self.run_gate(OTHER, 'Nyomd meg a gombot.')[0], 0)
        self.assertEqual(self.run_gate(GROUP, 'Nyomd meg a gombot.',
                                       tool='mcp__plugin_telegram_telegram__edit_message')[0], 0)
        self.assertEqual(self.run_gate(GROUP, '', raw='not json')[0], 0)
        self.assertEqual(self.run_gate(GROUP, '', raw='[]')[0], 0)

    def test_plain_report_passes_and_writes_no_ledger(self):
        self.assertEqual(self.run_gate(GROUP, 'Kész: a videó a Meta-fiókban van.')[0], 0)
        self.assertFalse(os.path.exists(self.marks))


if __name__ == '__main__':
    unittest.main()
