#!/usr/bin/env python3
"""Tests for patrik-reply-volume-gate.py: the check() core, and the hook end to end against a temporary
conversation_log ledger (synthetic chat ids, no real data)."""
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
GATE = os.path.join(HERE, 'patrik-reply-volume-gate.py')
spec = importlib.util.spec_from_file_location('gate', GATE)
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

PRIV, GROUP, OTHER = '111', '-222', '333'
PATRIK = PRIV  # Patrik's user id = his private chat id (the mood test's owner_user_id)
TOOL = 'mcp__plugin_telegram_telegram__reply'


sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
import reply_marks  # noqa: E402

class Check(unittest.TestCase):
    def test_six_lines_pass(self):
        self.assertIsNone(gate.check('\n'.join(['sor'] * 6), 0))

    def test_seven_lines_block(self):
        self.assertIsNotNone(gate.check('\n'.join(['sor'] * 7), 0))

    def test_blank_lines_do_not_count(self):
        self.assertIsNone(gate.check('\n\n'.join(['sor'] * 6), 0))

    def test_600_chars_pass(self):
        self.assertIsNone(gate.check('x' * 600, 0))

    def test_601_chars_block(self):
        self.assertIsNotNone(gate.check('x' * 601, 0))

    def test_second_reply_blocks(self):
        self.assertIsNotNone(gate.check('Még egy dolog.', 1))

    def test_second_reply_with_escape_passes(self):
        # The escape is a KESZ-EREDMENY reply mark now (Klodel 40845), not a line of the text.
        self.assertIsNone(gate.check('Itt vannak.', 1, escaped=True))

    def test_text_marker_is_no_escape(self):
        self.assertIsNotNone(gate.check('KÉSZ-EREDMÉNY: a két kért kép\nItt vannak.', 1))

    def test_release_problem_core(self):
        self.assertIn('nincs benne', gate.release_problem('köteg', 'main', '/nonexistent.db'))
        self.assertIn('nem olvasható', gate.release_problem('47210', 'main', '/nonexistent.db'))

    def test_escape_does_not_lift_size(self):
        self.assertIsNotNone(gate.check('\n'.join(['sor'] * 7), 0, escaped=True))


class Hook(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = os.path.join(self.tmp, 'ledger.db')
        con = sqlite3.connect(self.db)
        con.execute('CREATE TABLE conversation_log (id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT, '
                    'chat_id TEXT, direction TEXT, text TEXT, created_at INTEGER)')
        con.execute('CREATE TABLE agent_messages (id INTEGER PRIMARY KEY, from_agent TEXT, to_agent TEXT, '
                    'content TEXT, created_at INTEGER)')
        con.commit()
        con.close()

    def log(self, chat, direction, agent='main'):
        con = sqlite3.connect(self.db)
        con.execute('INSERT INTO conversation_log (agent_id, chat_id, direction, text, created_at) '
                    'VALUES (?, ?, ?, ?, 0)', (agent, chat, direction, 'x'))
        con.commit()
        con.close()

    def marks_path(self):
        return os.path.join(os.path.dirname(self.db), 'reply-marks.jsonl')

    def mark(self, chat, agent='main', kind='KESZ-EREDMENY', value='a kért képek'):
        os.environ['REPLY_MARKS_PATH'] = self.marks_path()
        reply_marks.add(kind, chat, agent, value)

    def queue_msg(self, msg_id, frm='pulzus', to='main', age=60):
        con = sqlite3.connect(self.db)
        con.execute('INSERT INTO agent_messages (id, from_agent, to_agent, content, created_at) VALUES (?, ?, ?, ?, ?)',
                    (msg_id, frm, to, 'kiadás', int(time.time()) - age))
        con.commit()
        con.close()

    def answered(self, chat=GROUP):
        self.log(chat, 'in')
        self.log(chat, 'out')

    def run_gate(self, chat, text, agent='main', tool=TOOL, db=None, env_extra=None):
        # rule 3's mood test reads the plugin state and Patrik's user id: a synthetic, empty state unless upset() wrote
        env = dict(os.environ, LEDGER_DB_PATH=db or self.db, MAIN_AGENT_ID='main', MARVEEN_AGENT_ID=agent,
                   MARVEEN_OWNER_CHATS=f'{PRIV},{GROUP}', REPLY_MARKS_PATH=self.marks_path(),
                   TELEGRAM_STATE_DIR=self.state_dir(), MARVEEN_OWNER_PRIVATE_CHAT=PATRIK,
                   CLAUDE_PROJECT_DIR=self.tmp)
        env.update(env_extra or {})
        payload = {'tool_name': tool, 'tool_input': {'chat_id': chat, 'text': text}}
        p = subprocess.run([sys.executable, '-I', GATE], input=json.dumps(payload), env=env,
                           capture_output=True, text=True, timeout=30)
        return p.returncode, p.stderr

    def test_first_reply_passes(self):
        self.log(PRIV, 'in')
        self.assertEqual(self.run_gate(PRIV, 'Rendben.')[0], 0)

    def test_second_reply_without_inbound_blocks(self):
        self.log(PRIV, 'in')
        self.log(PRIV, 'out')
        rc, err = self.run_gate(PRIV, 'Még egy dolog.')
        self.assertEqual(rc, 2)
        self.assertIn('VÁLASZ-KAPU', err)

    def test_new_inbound_resets(self):
        self.log(GROUP, 'in')
        self.log(GROUP, 'out')
        self.log(GROUP, 'in')
        self.assertEqual(self.run_gate(GROUP, 'Rendben.')[0], 0)

    def test_reply_in_other_chat_does_not_count(self):
        self.log(PRIV, 'in')
        self.log(GROUP, 'out')
        self.assertEqual(self.run_gate(PRIV, 'Rendben.')[0], 0)

    def test_second_reply_with_escape_passes(self):
        self.log(GROUP, 'in')
        self.log(GROUP, 'out')
        self.mark(GROUP)
        self.assertEqual(self.run_gate(GROUP, 'Itt vannak a kért képek.')[0], 0)

    def test_one_mark_lets_one_message_through(self):
        # Viktor 40894 (a): a mark is not a 3-minute pass; the next message needs a new one.
        self.log(GROUP, 'in')
        self.log(GROUP, 'out')
        self.mark(GROUP)
        self.assertEqual(self.run_gate(GROUP, 'Itt vannak.')[0], 0)
        self.log(GROUP, 'out')
        self.assertEqual(self.run_gate(GROUP, 'És még ez.')[0], 2)

    def test_mark_of_another_agent_or_chat_is_no_escape(self):
        self.log(GROUP, 'in')
        self.log(GROUP, 'out')
        self.mark(GROUP, agent='dave')
        self.mark(PRIV)
        self.assertEqual(self.run_gate(GROUP, 'Itt vannak.')[0], 2)

    def test_seven_lines_block(self):
        self.log(PRIV, 'in')
        self.assertEqual(self.run_gate(PRIV, '\n'.join(['sor'] * 7))[0], 2)

    # --- card cb7f0f73 (2026-12-22 14:46): the announced step line (PATRIK-LEPES lets ONE through rule 2) ---
    def step_setup(self, msg_id=74152, frm='viktor'):
        os.makedirs(os.path.join(self.tmp, 'agents', frm), exist_ok=True)
        self.queue_msg(msg_id, frm=frm, to='main')

    def test_step_mark_lets_one_announced_line_through_rule_2(self):
        self.step_setup()
        self.answered(PRIV)
        self.mark(PRIV, kind='PATRIK-LEPES', value='viktor 74152: a fseventsd-ablakhoz root kell, belső út nincs')
        rc, err = self.run_gate(PRIV, 'Admin-ablak jön a mininél, ez a szövege: „Kernel: a fseventsd újraindítása.”')
        self.assertEqual((rc, err), (0, ''))

    def test_without_the_step_mark_rule_2_still_blocks(self):
        self.step_setup()
        self.answered(PRIV)
        rc, err = self.run_gate(PRIV, 'Admin-ablak jön a mininél.')
        self.assertEqual(rc, 2)
        self.assertIn('már válaszoltál', err)
        self.assertIn('PATRIK-LEPES', err)

    def test_one_step_mark_is_one_message(self):
        self.step_setup()
        self.answered(GROUP)
        self.mark(GROUP, kind='PATRIK-LEPES', value='viktor 74152: root kell')
        self.assertEqual(self.run_gate(GROUP, 'Admin-ablak jön.')[0], 0)
        self.log(GROUP, 'out')  # the line went out (the hook ran unbound: the mark was spent at exit 0)
        rc, err = self.run_gate(GROUP, 'És még egy sor.')
        self.assertEqual(rc, 2)
        self.assertIn('már válaszoltál', err)

    def test_step_mark_without_a_measurement_blocks_and_is_kept(self):
        self.step_setup()
        self.answered(PRIV)
        self.mark(PRIV, kind='PATRIK-LEPES', value='root kell, sürgős')
        rc, err = self.run_gate(PRIV, 'Admin-ablak jön.')
        self.assertEqual(rc, 2)
        self.assertIn('PATRIK-LEPES jel', err)
        self.assertIn('msg_id', err)
        rows = [json.loads(x) for x in open(self.marks_path(), encoding='utf-8')]
        self.assertFalse(any('used' in r or 'hold' in r for r in rows))

    def test_step_mark_naming_only_the_writer_blocks(self):
        self.step_setup(msg_id=74153, frm='main')
        self.answered(PRIV)
        self.mark(PRIV, kind='PATRIK-LEPES', value='main 74153: én mértem')
        rc, err = self.run_gate(PRIV, 'Admin-ablak jön.')
        self.assertEqual(rc, 2)
        self.assertIn('MÁSIK csapattagot', err)

    def test_step_mark_with_a_queue_row_of_another_agent_blocks(self):
        self.step_setup(msg_id=74154, frm='pulzus')
        os.makedirs(os.path.join(self.tmp, 'agents', 'viktor'), exist_ok=True)
        self.answered(PRIV)
        self.mark(PRIV, kind='PATRIK-LEPES', value='viktor 74154: root kell')
        rc, err = self.run_gate(PRIV, 'Admin-ablak jön.')
        self.assertEqual(rc, 2)
        self.assertIn('PATRIK-LEPES jel', err)

    def test_step_mark_of_another_chat_does_not_count(self):
        self.step_setup()
        self.answered(PRIV)
        self.mark(GROUP, kind='PATRIK-LEPES', value='viktor 74152: root kell')
        self.assertEqual(self.run_gate(PRIV, 'Admin-ablak jön.')[0], 2)

    def test_step_mark_keeps_the_size_limit(self):
        self.step_setup()
        self.answered(PRIV)
        self.mark(PRIV, kind='PATRIK-LEPES', value='viktor 74152: root kell')
        rc, err = self.run_gate(PRIV, '\n'.join(f'sor {i}' for i in range(9)))
        self.assertEqual(rc, 2)
        self.assertIn('legfeljebb', err)

    # --- card 36731203: the release "before" line (KIADAS-ELOTTE, Pulzus's release message msg_id) ---
    def test_release_mark_with_pulzus_message_passes(self):
        self.answered()
        self.queue_msg(47210)
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='pulzus 47210: éjjeli köteg')
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás: 3 PR, Pulzus viszi.')[0], 0)

    def test_without_any_mark_the_hint_names_the_release_mark(self):
        self.answered()
        rc, err = self.run_gate(GROUP, 'Ma éjjel kiadás.')
        self.assertEqual(rc, 2)
        self.assertIn('KIADAS-ELOTTE', err)

    def test_release_mark_without_msg_id_blocks(self):
        self.answered()
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='éjjeli köteg')
        rc, err = self.run_gate(GROUP, 'Ma éjjel kiadás.')
        self.assertEqual(rc, 2)
        self.assertIn('nincs benne', err)

    def test_release_mark_naming_another_sender_blocks(self):
        self.answered()
        self.queue_msg(47211, frm='dave')
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='47211')
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás.')[0], 2)

    def test_release_mark_naming_pulzus_to_another_agent_blocks(self):
        self.answered()
        self.queue_msg(47212, to='dave')
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='47212')
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás.')[0], 2)

    def test_release_mark_naming_an_old_message_blocks(self):
        self.answered()
        self.queue_msg(47213, age=gate.RELEASE_MSG_MAX_AGE_S + 60)
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='47213')
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás.')[0], 2)

    def test_release_mark_naming_a_missing_message_blocks_and_is_not_spent(self):
        self.answered()
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='47214')
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás.')[0], 2)
        self.queue_msg(47214)  # the same mark passes once the message is there: the block did not spend it
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás.')[0], 0)

    def test_release_mark_lets_one_message_through(self):
        self.answered()
        self.queue_msg(47215)
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='47215')
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás.')[0], 0)
        self.log(GROUP, 'out')
        self.assertEqual(self.run_gate(GROUP, 'És még ez.')[0], 2)

    def test_release_mark_does_not_lift_size(self):
        self.answered()
        self.queue_msg(47216)
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='47216')
        self.assertEqual(self.run_gate(GROUP, '\n'.join(['sor'] * 7))[0], 2)

    def test_release_mark_of_another_chat_is_no_escape(self):
        self.answered()
        self.queue_msg(47217)
        self.mark(PRIV, kind='KIADAS-ELOTTE', value='47217')
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás.')[0], 2)

    def test_release_mark_without_a_queue_table_blocks(self):
        con = sqlite3.connect(self.db)
        con.execute('DROP TABLE agent_messages')
        con.commit()
        con.close()
        self.answered()
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='47218')
        rc, err = self.run_gate(GROUP, 'Ma éjjel kiadás.')
        self.assertEqual(rc, 2)
        self.assertIn('nem olvasható', err)

    def test_finished_result_mark_is_taken_first_the_release_mark_stays(self):
        self.answered()
        self.queue_msg(47219)
        self.mark(GROUP)
        self.mark(GROUP, kind='KIADAS-ELOTTE', value='47219')
        self.assertEqual(self.run_gate(GROUP, 'Itt vannak.')[0], 0)
        self.log(GROUP, 'out')
        self.assertEqual(self.run_gate(GROUP, 'Ma éjjel kiadás.')[0], 0)
        self.log(GROUP, 'out')
        self.assertEqual(self.run_gate(GROUP, 'És még ez.')[0], 2)

    # Viktor 47309: his probe rows that killed mutants these cases missed (V01, V02, V06, V09, V14-V16), and the
    # 6-hour window as a literal (a constant-derived age survived a 6 -> 60 hour mutant).
    def queue_raw(self, msg_id, frm, to, created_at):
        con = sqlite3.connect(self.db)
        con.execute('INSERT INTO agent_messages (id, from_agent, to_agent, content, created_at) VALUES (?, ?, ?, ?, ?)',
                    (msg_id, frm, to, 'kiadás', created_at))
        con.commit()
        con.close()

    def release(self, value):
        self.answered()
        self.mark(GROUP, kind='KIADAS-ELOTTE', value=value)
        return self.run_gate(GROUP, 'Ma éjjel kiadás.')[0]

    def test_v01_future_dated_message_blocks(self):
        self.queue_raw(47230, 'pulzus', 'main', int(time.time()) + 3600)
        self.assertEqual(self.release('47230'), 2)

    def test_v02_real_created_at_blocks(self):
        self.queue_raw(47231, 'pulzus', 'main', time.time() - 60.5)
        self.assertEqual(self.release('47231'), 2)

    def test_v06_three_digit_id_blocks(self):
        self.queue_raw(472, 'pulzus', 'main', int(time.time()) - 60)
        self.assertEqual(self.release('472'), 2)

    def test_v09_sender_case_or_space_variant_blocks(self):
        self.queue_raw(47232, 'Pulzus', 'main', int(time.time()) - 60)
        self.queue_raw(47233, ' pulzus', 'main', int(time.time()) - 60)
        self.queue_raw(47234, 'pulzus', 'Main', int(time.time()) - 60)
        self.assertEqual(self.release('47232 47233 47234'), 2)

    def test_v14_id_after_a_digit_blocks(self):
        # 8 digits: without the lookbehind "1047235" would match from the second digit.
        self.queue_msg(1047235)
        self.assertEqual(self.release('91047235'), 2)

    def test_v15_id_before_a_digit_blocks(self):
        # 8 digits: without the lookahead "1047236" would match from the first digit.
        self.queue_msg(1047236)
        self.assertEqual(self.release('10472369'), 2)

    def test_v16_second_of_two_ids_is_enough(self):
        self.queue_msg(47237, frm='dave')
        self.queue_msg(47238)
        self.assertEqual(self.release('47237 47238'), 0)

    def test_window_is_six_hours_literally(self):
        self.queue_msg(47239, age=7 * 3600)
        self.assertEqual(self.release('47239'), 2)
        self.queue_msg(47240, age=5 * 3600 + 3000)
        self.assertEqual(self.release('47240'), 0)

    def test_spent_message_names_the_release_mark(self):
        self.assertIn("f'VÁLASZ-KAPU: a {mark_kind} jel közben elfogyott", open(GATE, encoding='utf-8').read())

    def test_reply_mark_cli_accepts_the_accented_alias(self):
        env = dict(os.environ, REPLY_MARKS_PATH=self.marks_path(), MARVEEN_AGENT_ID='main', MAIN_AGENT_ID='main')
        env.pop('CLAUDE_CONFIG_DIR', None)
        cli = os.path.join(os.path.dirname(HERE), 'reply-mark.py')
        p = subprocess.run([sys.executable, '-I', cli, 'KIADÁS-ELŐTTE', '--chat', GROUP, 'pulzus 47220'], env=env,
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, 0, p.stderr)
        rows = [json.loads(l) for l in open(self.marks_path(), encoding='utf-8') if l.strip()]
        self.assertEqual(rows[-1]['kind'], 'KIADAS-ELOTTE')

    def test_601_chars_block(self):
        self.log(PRIV, 'in')
        self.assertEqual(self.run_gate(PRIV, 'x' * 601)[0], 2)

    def test_not_owner_chat_passes(self):
        self.log(OTHER, 'in')
        self.log(OTHER, 'out')
        self.assertEqual(self.run_gate(OTHER, '\n'.join(['sor'] * 9))[0], 0)

    def test_other_agent_passes(self):
        self.log(PRIV, 'in', agent='dave')
        self.log(PRIV, 'out', agent='dave')
        self.assertEqual(self.run_gate(PRIV, '\n'.join(['sor'] * 9), agent='dave')[0], 0)

    def test_edit_message_passes(self):
        self.assertEqual(self.run_gate(GROUP, '\n'.join(['sor'] * 20),
                                       tool='mcp__plugin_telegram_telegram__edit_message')[0], 0)

    def test_missing_ledger_passes_and_creates_nothing(self):
        missing = os.path.join(self.tmp, 'nincs.db')
        self.assertEqual(self.run_gate(PRIV, 'Rendben.', db=missing)[0], 0)
        self.assertFalse(os.path.exists(missing))

    # --- rule 3, the 20-minute count while Patrik is upset (Klodel 48564, 48590; 13 group replies 09:40-09:58 UTC) ---
    def state_dir(self):
        d = os.path.join(self.tmp, 'tg')
        os.makedirs(d, exist_ok=True)
        return d

    def upset(self, user=None, text='ettől behányt az agyam', minutes_ago=3, msg_id='6617', chat=None):
        """A line of Patrik's (synthetic ids) in the plugin's inbound logs, as patrik-mood-reply-gate.py reads them."""
        at = int((time.time() - minutes_ago * 60) * 1000)
        chat = chat or GROUP
        with open(os.path.join(self.state_dir(), 'inbound-evidence.jsonl'), 'a') as f:
            f.write(json.dumps({'at': at, 'chat_id': chat, 'message_id': msg_id, 'text': text}) + '\n')
        with open(os.path.join(self.state_dir(), 'inbound-senders.jsonl'), 'a') as f:
            f.write(json.dumps({'at': at, 'chat_id': chat, 'message_id': msg_id, 'user_id': user or PATRIK}) + '\n')

    def log_at(self, chat, direction, at, agent='main'):
        con = sqlite3.connect(self.db)
        con.execute('INSERT INTO conversation_log (agent_id, chat_id, direction, text, created_at) '
                    'VALUES (?, ?, ?, ?, ?)', (agent, chat, direction, 'x', int(at)))
        con.commit()
        con.close()

    def todays_series(self, upto):
        """Replay of 2026-11-20: the group messages and the replies, minutes before now (reply 1 = 17 min ago)."""
        now = time.time()
        offsets = [17, 16, 14, 10, 8, 7, 6, 5, 4, 4, 2, 0.5, 0.2]  # 09:40 ... 09:58 UTC
        for k, m in enumerate(offsets[:upto]):
            self.log_at(GROUP, 'in', now - m * 60 - 5)
            self.log_at(GROUP, 'out', now - m * 60)

    def test_count_fifth_answer_to_an_unanswered_message_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes
        self.upset()
        self.todays_series(4)
        self.log_at(GROUP, 'in', time.time())
        rc, err = self.run_gate(GROUP, 'Megnéztem.')
        self.assertEqual(rc, 0, err)

    def test_count_three_in_window_passes(self):
        self.upset()
        self.todays_series(3)
        self.log_at(GROUP, 'in', time.time())
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_count_todays_thirteen_answer_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes
        # the negative test of Klodel 48590: today's series, with Patrik's frustrated lines (TG 6615, 6617) in it
        self.upset(text='ez szánalmas', minutes_ago=12, msg_id='6615')
        self.upset(minutes_ago=6)
        self.todays_series(13)
        self.log_at(GROUP, 'in', time.time())
        self.assertEqual(self.run_gate(GROUP, 'Még egy poén.')[0], 0)

    def test_count_calm_day_has_no_limit(self):  # Klodel 48590: no general cap
        self.todays_series(13)
        self.log_at(GROUP, 'in', time.time())
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_count_frustration_older_than_an_hour_passes(self):
        self.upset(minutes_ago=61)
        self.todays_series(5)
        self.log_at(GROUP, 'in', time.time())
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_count_someone_elses_frustration_does_not_count(self):
        self.upset(user='999')
        self.todays_series(5)
        self.log_at(GROUP, 'in', time.time())
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_count_private_frustration_answer_in_the_group_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes
        self.upset(chat=PRIV)
        self.todays_series(5)
        self.log_at(GROUP, 'in', time.time())
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_count_no_owner_id_passes(self):  # Patrik's id unknown (no env, no projektek.json): rule 3 cannot decide
        self.upset()
        self.todays_series(5)
        self.log_at(GROUP, 'in', time.time())
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.', env_extra={'MARVEEN_OWNER_PRIVATE_CHAT': ''})[0], 0)

    def test_count_mood_file_missing_passes(self):  # the mood gate's file cannot be loaded: rules 1-2 still hold
        self.upset()
        self.todays_series(5)
        self.log_at(GROUP, 'in', time.time())
        d = tempfile.mkdtemp()
        try:
            for name in os.listdir(HERE):
                if name != 'patrik-mood-reply-gate.py' and not os.path.isdir(os.path.join(HERE, name)):
                    shutil.copy(os.path.join(HERE, name), d)
            env = dict(os.environ, LEDGER_DB_PATH=self.db, MAIN_AGENT_ID='main', MARVEEN_AGENT_ID='main',
                       MARVEEN_OWNER_CHATS=f'{PRIV},{GROUP}', REPLY_MARKS_PATH=self.marks_path(),
                       TELEGRAM_STATE_DIR=self.state_dir(), MARVEEN_OWNER_PRIVATE_CHAT=PATRIK, CLAUDE_PROJECT_DIR=self.tmp)
            payload = {'tool_name': TOOL, 'tool_input': {'chat_id': GROUP, 'text': 'Megnéztem.'}}
            p = subprocess.run([sys.executable, '-I', os.path.join(d, os.path.basename(GATE))],
                               input=json.dumps(payload), env=env, capture_output=True, text=True, timeout=30)
            self.assertEqual(p.returncode, 0, p.stderr)
        finally:
            shutil.rmtree(d, True)

    def test_count_core_needs_upset(self):
        self.assertIsNone(gate.check('Rendben.', 0, recent=9))
        # Patrik TG 19992: the answer to his unanswered message passes whatever the count; a second reply is rule 2
        self.assertIsNone(gate.check('Rendben.', 0, recent=4, upset='6617'))
        self.assertIsNone(gate.check('Rendben.', 0, recent=50, upset='6617'))
        self.assertIsNotNone(gate.check('Rendben.', 1, recent=50, upset='6617'))
        self.assertIsNone(gate.check('Rendben.', 0, recent=3, upset='6617'))
        self.assertIsNone(gate.check('Rendben.', 0, escaped=True, recent=9, upset='6617'))
    def test_count_old_replies_fall_out_of_the_window(self):
        self.upset()
        now = time.time()
        for m in (25, 24, 23, 22, 21):
            self.log_at(GROUP, 'out', now - m * 60)
        self.log_at(GROUP, 'in', now)
        self.assertEqual(self.run_gate(GROUP, 'Rendben.')[0], 0)

    def test_count_is_per_chat(self):
        self.upset()
        self.todays_series(5)
        self.log_at(PRIV, 'in', time.time())
        self.assertEqual(self.run_gate(PRIV, 'Rendben.')[0], 0)

    def test_count_finished_result_mark_passes_once(self):
        self.upset()
        self.todays_series(5)
        self.log_at(GROUP, 'in', time.time())
        self.mark(GROUP)
        self.assertEqual(self.run_gate(GROUP, 'Itt a kész lista.')[0], 0)

    def test_count_outage_mark_passes(self):
        self.upset()
        self.todays_series(5)
        self.log_at(GROUP, 'in', time.time())
        self.mark(GROUP, kind='KIESES', value='a marabel.hu nem válaszol')
        self.assertEqual(self.run_gate(GROUP, 'Kiesés: a marabel.hu áll, Pulzus dolgozik rajta.')[0], 0)

    def test_count_outage_mark_of_another_chat_is_no_escape(self):  # on rule 2 since TG 19992 (rule 3 no longer blocks)
        self.upset()
        self.todays_series(5)
        self.answered(GROUP)
        self.mark(PRIV, kind='KIESES', value='a marabel.hu nem válaszol')
        self.assertEqual(self.run_gate(GROUP, 'Kiesés.')[0], 2)
    def test_outage_mark_lifts_rule_2_on_a_calm_day(self):  # Viktor 48627 INFO 1 (B13): on purpose, CLAUDE.md "Kiesés"
        self.answered(GROUP)
        self.assertEqual(self.run_gate(GROUP, 'Kiesés, 15 perces jelzés.')[0], 2)
        self.mark(GROUP, kind='KIESES', value='a marabel.hu nem válaszol')
        self.assertEqual(self.run_gate(GROUP, 'Kiesés, 15 perces jelzés.')[0], 0)

    def test_rule_2_hint_names_the_outage_mark(self):
        self.answered(GROUP)
        rc, err = self.run_gate(GROUP, 'Még egy.')
        self.assertEqual(rc, 2)
        self.assertIn('KIESES', err)

    def test_count_other_agents_replies_do_not_count(self):  # Viktor 48627 B08: replies_in_window is per agent
        self.upset()
        now = time.time()
        for m in (10, 8, 6, 4, 2):
            self.log_at(GROUP, 'out', now - m * 60, agent='dave')
        self.log_at(GROUP, 'in', now)
        self.assertEqual(self.run_gate(GROUP, 'Rendben.')[0], 0)

    def test_tg19992_every_unanswered_message_gets_its_answer(self):
        # Patrik TG 19992 (2026-12-01) "hát ha 50 választ várok akk 50-et küldjön": upset, 50 question-answer pairs in
        # the window, his 51st message unanswered: its answer passes; a second unsolicited reply is still rule 2
        self.upset()
        now = time.time()
        for k in range(50):
            self.log_at(GROUP, 'in', now - 600 + k * 10)
            self.log_at(GROUP, 'out', now - 600 + k * 10 + 5)
        self.log_at(GROUP, 'in', now)
        rc, err = self.run_gate(GROUP, 'Az 51. válasz.')
        self.assertEqual(rc, 0, err)
        self.log_at(GROUP, 'out', now + 1)
        rc, err = self.run_gate(GROUP, 'Még egy, kérés nélkül.')
        self.assertEqual(rc, 2)
        self.assertIn('Egy Patrik-üzenetre egy válasz', err)

    # --- the guided-step exception (card 8c5f49d8, Klodel 56914; Patrik TG 19339, 19348) ---
    def step(self, minutes_ago, chat=GROUP, agent='main', spent=True):
        """A PATRIK-LEPES-marked step that went out minutes_ago (the mark plus its "used" row, as the spend hook
        writes it); spent=False: the mark was only taken, its message never went out."""
        at = int(time.time() - minutes_ago * 60)
        os.environ['REPLY_MARKS_PATH'] = self.marks_path()
        nonce = reply_marks.add('PATRIK-LEPES', chat, agent, 'mira 41144: a gépnél kell', now=at - 2)
        if spent:
            with open(self.marks_path(), 'a') as f:
                f.write(json.dumps({'used': nonce, 'ts': at}) + '\n')
        return at

    def guided_setup(self, step_min=2, answer_min=1, chat=GROUP, **kw):
        """Patrik upset, 4 replies in the window (the 5th would block), a step step_min ago, Patrik's answer after."""
        self.upset()
        self.todays_series(4)
        at = self.step(step_min, chat=chat, **kw)
        self.log_at(GROUP, 'out', at)  # the step message itself is an out row
        self.log_at(GROUP, 'in', time.time() - answer_min * 60)

    def test_guided_answer_after_a_step_passes_the_count(self):
        self.guided_setup()
        rc, err = self.run_gate(GROUP, 'Látom, jó. Következő: Register.')
        self.assertEqual(rc, 0, err)

    def test_guided_without_a_step_the_count_still_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes  # the old behaviour: no PATRIK-LEPES, no exception
        self.upset()
        self.todays_series(5)
        self.log_at(GROUP, 'in', time.time())
        rc, err = self.run_gate(GROUP, 'Megnéztem.')
        self.assertEqual(rc, 0, err)

    def test_guided_step_older_than_15_minutes_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes
        self.guided_setup(step_min=16)
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_guided_step_mark_taken_but_never_sent_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes
        self.guided_setup(spent=False)
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_guided_step_of_another_chat_or_agent_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes
        self.guided_setup(chat=PRIV)
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)
        self.tearDown(); self.setUp()
        self.guided_setup(agent='dave')
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_guided_message_before_the_step_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes
        # Patrik's newest message came BEFORE the step (no out row logged after it): not an answer to the step
        self.upset()
        self.todays_series(4)
        self.log_at(GROUP, 'in', time.time() - 5 * 60)
        self.step(2)
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_guided_second_reply_to_the_same_message_blocks(self):  # spam protection: one reply per message
        self.guided_setup()
        self.log_at(GROUP, 'out', time.time())
        rc, err = self.run_gate(GROUP, 'Még valami.')
        self.assertEqual(rc, 2)
        self.assertIn('Egy Patrik-üzenetre egy válasz', err)

    def test_guided_unrequested_message_without_inbound_blocks(self):
        self.upset()
        self.todays_series(4)
        self.step(1)  # the step went out, Patrik has not answered: nothing to answer
        self.log_at(GROUP, 'out', time.time() - 60)
        self.assertEqual(self.run_gate(GROUP, 'Szólok, ha kész.')[0], 2)

    def test_guided_answer_still_has_the_size_limit(self):
        self.guided_setup()
        self.assertEqual(self.run_gate(GROUP, '1\n2\n3\n4\n5\n6\n7')[0], 2)

    def test_guided_answer_takes_no_finished_result_mark(self):
        self.guided_setup()
        self.mark(GROUP, kind='KESZ-EREDMENY')
        self.assertEqual(self.run_gate(GROUP, 'Látom, jó.')[0], 0)
        self.assertEqual(reply_marks.take('KESZ-EREDMENY', GROUP, 'main'), 'a kért képek', 'the mark is still free')

    def test_last_spent_reads_only_used_rows(self):
        os.environ['REPLY_MARKS_PATH'] = self.marks_path()
        self.assertIsNone(reply_marks.last_spent('PATRIK-LEPES', GROUP, 'main'))
        at = self.step(3)
        self.step(1, spent=False)
        self.assertEqual(reply_marks.last_spent('PATRIK-LEPES', GROUP, 'main'), at)
        self.assertIsNone(reply_marks.last_spent('PATRIK-LEPES', PRIV, 'main'))
        self.assertIsNone(reply_marks.last_spent('KESZ-EREDMENY', GROUP, 'main'))

    # --- the direct-question exception (Klodel 57452; Patrik TG 19638 "Megint nem reagalaz csak ket emojival") ---
    def log_text_at(self, chat, direction, at, text, agent='main'):
        con = sqlite3.connect(self.db)
        con.execute('INSERT INTO conversation_log (agent_id, chat_id, direction, text, created_at) '
                    'VALUES (?, ?, ?, ?, ?)', (agent, chat, direction, text, int(at)))
        con.commit()
        con.close()

    def question_setup(self, text, chat=GROUP):
        """Patrik upset, 4 replies in the window (the 5th would block), then his newest message with this text."""
        self.upset()
        self.todays_series(4)
        self.log_text_at(chat, 'in', time.time(), text)

    def test_question_mark_passes_the_count(self):  # the case itself: TG 19636 "na gyerünk lássuk meddig tart?"
        self.question_setup('meddig tart még?')
        rc, err = self.run_gate(GROUP, 'Kb. 20 perc, mérve a futó folyamatból.')
        self.assertEqual(rc, 0, err)

    def test_question_words_without_mark_pass(self):
        for q in ('na?', 'mikor lesz kész', 'Min dolgozol', 'MEDDIG', 'és akkor mikor.'):
            with self.subTest(q=q):
                self.tearDown(); self.setUp()
                self.question_setup(q)
                rc, err = self.run_gate(GROUP, 'Válasz.')
                self.assertEqual(rc, 0, f'{q!r}: {err}')

    def test_not_a_question_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes  # "min" only as a word: "minden", "mindig" are no question
        for q in ('ok', 'Megint nem reagalaz csak ket emojival', 'minden jó', 'mindig ez van', 'mintha', 'Mikorra'):
            with self.subTest(q=q):
                self.tearDown(); self.setUp()
                self.question_setup(q)
                rc, err = self.run_gate(GROUP, 'Megnéztem.')
                self.assertEqual(rc, 0, f'{q!r}: {err}')

    def test_question_second_reply_to_the_same_question_blocks(self):  # rule 2 stays: one reply per message
        self.question_setup('meddig tart?')
        self.log_text_at(GROUP, 'out', time.time(), 'Kb. 20 perc.')
        rc, err = self.run_gate(GROUP, 'Még egy dolog.')
        self.assertEqual(rc, 2)
        self.assertIn('Egy Patrik-üzenetre egy válasz', err)

    def test_question_answer_still_has_the_size_limit(self):  # rule 1 stays
        self.question_setup('meddig tart?')
        self.assertEqual(self.run_gate(GROUP, '1\n2\n3\n4\n5\n6\n7')[0], 2)
        self.tearDown(); self.setUp()
        self.question_setup('meddig tart?')
        self.assertEqual(self.run_gate(GROUP, 'x' * 601)[0], 2)

    def test_question_is_the_newest_inbound_only(self):  # Patrik TG 19992: the answer to his unanswered message passes  # an older question, answered, then a plain line: blocks
        self.upset()
        self.todays_series(3)
        now = time.time()
        self.log_text_at(GROUP, 'in', now - 30, 'meddig tart?')
        self.log_text_at(GROUP, 'out', now - 20, 'Kb. 20 perc.')
        self.log_text_at(GROUP, 'in', now, 'ok')
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_question_in_another_chat_passes(self):  # Patrik TG 19992: the answer to his unanswered message passes
        # the newest inbound row overall is a question in the private chat; the group's newest is a plain line
        self.upset()
        self.todays_series(4)
        self.log_text_at(GROUP, 'in', time.time() - 10, 'ok')
        self.log_text_at(PRIV, 'in', time.time(), 'meddig tart?')
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_question_answer_takes_no_finished_result_mark(self):
        self.question_setup('mikor lesz kész?')
        self.mark(GROUP, kind='KESZ-EREDMENY')
        self.assertEqual(self.run_gate(GROUP, 'Ma este.')[0], 0)
        self.assertEqual(reply_marks.take('KESZ-EREDMENY', GROUP, 'main'), 'a kért képek', 'the mark is still free')

    def test_question_calm_day_unchanged(self):  # not upset: rule 3 never counted, nothing changes
        self.todays_series(6)
        self.log_text_at(GROUP, 'in', time.time(), 'ok')
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_is_question_core(self):
        yes = ('?', 'na?', 'meddig', 'Mikor', 'min dolgozol', 'és min?', 'x (mikor) y', 'mikor!')
        no = ('', None, 'ok', 'minden', 'mindig', 'mintha', 'Mikorra', 'meddigre', 'admin', 'kmin', 'mín',
              # Viktor 57496 L1: a hyphen is part of a word, format characters are dropped, no Turkish case folding
              'min-max ertek', 'akkor-mikor nem szamit', 'min\u00adden', 'min\u200bden', 'min\u2011max', 'MİN', 'mıkor')
        for t in yes:
            self.assertTrue(gate.is_question(t), repr(t))
        for t in no:
            self.assertFalse(gate.is_question(t), repr(t))

    # Viktor 57538 L1b: other dash shapes and combining marks next to the word are word parts too
    L1B_NO = ('a min\u2012max mező', 'a min\u2013max mező', 'a min\u2014max mező', 'a min\u2212max mező',
              'a min\ufe63max mező', 'a min\uff0dmax mező', 'a min\u058amax mező', 'a min\u2e3amax mező',
              'akkor\u2013mikor', 'Benja\u0301min jön', 'e\u0301min', 'mikor\u0308 x', 'ad\u034fmin',
              'ad\ufe0fmin', 'min\u0301', 'Mi\u0301kor', 'meddig\u20dd')
    L1B_YES = ('min \u2013 max', 'min \u2014 max', 'mikor \u2212 most', 'min, \u2013 max', 'na de mi\u0301kor?',
               'MIKOR', 'min\u00a0kell', '(meddig)')

    def test_l1b_dashes_and_marks_are_word_parts(self):
        for t in self.L1B_NO:
            self.assertFalse(gate.is_question(t), repr(t))
        for t in self.L1B_YES:
            self.assertTrue(gate.is_question(t), repr(t))

    def test_l1b_question_text_core(self):
        self.assertEqual(gate.question_text('Benja\u0301min'), 'benjámin')  # NFC composes first
        self.assertEqual(gate.question_text('min\u200bden'), 'minden')     # Cf dropped
        self.assertEqual(gate.question_text('MIKOR'), 'mikor')
        self.assertEqual(gate.question_text(None), '')
        # a dash or a mark is not mapped any more: it is simply not a boundary (KLODEL-DÖNTÉS A, 57566)
        for t in ('min\u2013max', 'mikor\u0308', 'MİN'):
            self.assertFalse(gate.is_question(t), repr(t))

    # Viktor 57559 L1c: 16 independent fail-open cases of the deny-list (indep-trial-1, probe 7953e7e4); with the
    # allow-list of the boundary every one of them blocks.
    L1C_CHARS = ('\u207b', '\u208b', '\u2052', '\u02d7', '\u2796', '\u2043', '\u2027')

    def test_l1c_allow_list_boundary_closes_the_16(self):
        for ch in self.L1C_CHARS:
            self.assertFalse(gate.is_question(f'min{ch}max'), repr(ch))
            self.assertFalse(gate.is_question(f'akkor{ch}mikor'), repr(ch))
        self.assertFalse(gate.is_question('min\u2800'))
        self.assertFalse(gate.is_question('\u2800mikor'))

    def test_l1c_boundaries_that_open(self):
        for t in ('min', 'min.', '(meddig)', 'na, mikor', 'mikor\u2026', '\u201emin\u201d', 'min\tkell', 'min\u00a0kell', '\u00abmeddig\u00bb'):
            self.assertTrue(gate.is_question(t), repr(t))

    def test_l1c_every_unlisted_character_closes(self):
        """Fail-closed by construction: over every code point, a character that is not whitespace, not Cf and does not
        become a listed boundary under NFC keeps "min" / "mikor" a word part."""
        import unicodedata
        for cp in range(0x110000):
            if 0xD800 <= cp <= 0xDFFF:
                continue
            c = chr(cp)
            if unicodedata.category(c) == 'Cf' or c.isspace() or unicodedata.normalize('NFC', c) in gate.QUESTION_BOUNDARY:
                continue
            if gate.is_question('min' + c) or gate.is_question(c + 'mikor'):
                self.fail(f'U+{cp:04X} opens the exception')

    def test_l1b_word_parts_pass_in_the_hook(self):  # Patrik TG 19992: the answer to his unanswered message passes
        for q in ('a min\u2013max mező', 'a min\u2014max mező', 'Benja\u0301min jön', 'ad\ufe0fmin'):
            with self.subTest(q=q):
                self.tearDown(); self.setUp()
                self.question_setup(q)
                self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0, repr(q))

    def test_l1b_spaced_dash_still_opens_in_the_hook(self):
        self.question_setup('min \u2013 max')
        self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0)

    def test_l1_word_parts_pass_in_the_hook(self):  # Patrik TG 19992: the answer to his unanswered message passes  # Viktor 57496 L1, the four fail-open rows
        for q in ('min-max ertek', 'akkor-mikor nem szamit', 'min\u00adden', 'min\u200bden'):
            with self.subTest(q=q):
                self.tearDown(); self.setUp()
                self.question_setup(q)
                self.assertEqual(self.run_gate(GROUP, 'Megnéztem.')[0], 0, repr(q))

    def test_l2_question_opens_only_on_a_measured_count(self):  # Viktor 57496 L2
        q = lambda: 'meddig tart?'
        self.assertTrue(gate.question_open('6617', 0, True, None, q))
        self.assertFalse(gate.question_open('6617', 0, False, None, q), 'n unreadable: 0 is a fallback, not a measurement')
        self.assertFalse(gate.question_open('6617', 1, True, None, q), 'already answered')
        self.assertFalse(gate.question_open(None, 0, True, None, q), 'not upset: rule 3 does not count anyway')
        self.assertFalse(gate.question_open('6617', 0, True, 123, q), 'a guided step has its own exception')
        self.assertFalse(gate.question_open('6617', 0, True, None, lambda: 'ok'))
        def boom():
            raise OSError('locked')
        self.assertFalse(gate.question_open('6617', 0, True, None, boom), 'unreadable text: rule 3 as before')
        read = []
        gate.question_open(None, 0, True, None, lambda: read.append(1) or 'meddig?')
        self.assertEqual(read, [], 'the text is read only when it can matter')

    def test_l2_unreadable_count_does_not_block_in_the_hook(self):
        # Viktor 57496 L2 end to end, in process: the count read fails (a lock), the newest text reads 'meddig?'.
        import io
        from unittest import mock
        self.question_setup('meddig tart?')
        env = {'LEDGER_DB_PATH': self.db, 'MAIN_AGENT_ID': 'main', 'MARVEEN_AGENT_ID': 'main',
               'MARVEEN_OWNER_CHATS': f'{PRIV},{GROUP}', 'REPLY_MARKS_PATH': self.marks_path(),
               'TELEGRAM_STATE_DIR': self.state_dir(), 'MARVEEN_OWNER_PRIVATE_CHAT': PATRIK, 'CLAUDE_PROJECT_DIR': self.tmp}
        payload = json.dumps({'tool_name': TOOL, 'tool_input': {'chat_id': GROUP, 'text': 'Válasz.'}})
        def locked(*_a, **_k):
            raise sqlite3.OperationalError('database is locked')
        with mock.patch.dict(os.environ, env), mock.patch.object(gate, 'replies_since_inbound', locked), \
                mock.patch.object(sys, 'stdin', io.StringIO(payload)), mock.patch.object(sys, 'stderr', io.StringIO()):
            # TG 19992: rule 3 needs a reply since Patrik's message; an unreadable count (0) cannot show one
            self.assertEqual(gate.main(), 0, 'rule 3 no longer blocks on the 0 of a failed read')
        with mock.patch.dict(os.environ, env), mock.patch.object(sys, 'stdin', io.StringIO(payload)), \
                mock.patch.object(sys, 'stderr', io.StringIO()):
            self.assertEqual(gate.main(), 0, 'the control: the same state with a readable count passes')

    def test_check_core_question_lifts_only_rule_three(self):
        self.assertIsNone(gate.check('Válasz.', 0, recent=4, upset='6617', question=True))
        self.assertIsNone(gate.check('Válasz.', 0, recent=4, upset='6617', question=False), 'TG 19992: passes anyway')
        self.assertIsNotNone(gate.check('Válasz.', 1, recent=4, upset='6617', question=True), 'rule 2 stays')
        self.assertIsNotNone(gate.check('\n'.join(['s'] * 7), 0, recent=4, upset='6617', question=True), 'rule 1 stays')
    def test_bad_payload_passes(self):
        p = subprocess.run([sys.executable, '-I', GATE], input='nem json', capture_output=True, text=True,
                           timeout=30)
        self.assertEqual(p.returncode, 0)


if __name__ == '__main__':
    unittest.main()
