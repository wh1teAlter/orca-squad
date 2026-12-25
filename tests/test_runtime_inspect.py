"""Unit tests for multi-engine runtime_inspect.py (offline synthetic fixtures)."""
from contextlib import closing
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

SCRIPT = Path(__file__).resolve().parents[1] / 'skills/squad-orchestration/scripts/runtime_inspect.py'
SPEC = importlib.util.spec_from_file_location('runtime_inspect', SCRIPT)
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


def uid():
    return str(uuid4())


class RuntimeInspectTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db = self.root / 'sessions.db'
        with closing(sqlite3.connect(self.db)) as con:
            con.execute('create table agent_session_records(session_id text primary key, record_json text)')
            con.commit()
        p = patch.object(MOD, 'DB', self.db)
        p.start()
        self.addCleanup(p.stop)
        p2 = patch.object(MOD.sys, 'platform', 'darwin')
        p2.start()
        self.addCleanup(p2.stop)

    def put_row(self, sid, rec):
        with closing(sqlite3.connect(self.db)) as con:
            con.execute('insert or replace into agent_session_records values(?,?)', (sid, json.dumps(rec)))
            con.commit()

    def make_codex(self, sid=None, provider='custom-gw', model='chan-a/model-x', effort='xhigh',
                   host='local', lines=None, opt_model=None, opt_effort=None, ended=False, suffix=None):
        sid = sid or uid()
        thread, turn = uid(), uid()
        suffix = suffix or f'2026/12/25/rollout-test-{thread}.jsonl'
        home = self.root / 'codex-home'
        rollout = home / 'sessions' / suffix
        rollout.parent.mkdir(parents=True, exist_ok=True)
        if lines is None:
            entries = [
                json.dumps(dict(type='session_meta', payload=dict(id=thread, source='cli', model_provider=provider))),
                json.dumps(dict(type='event_msg', payload=dict(type='task_started', turn_id=turn))),
                json.dumps(dict(type='turn_context', payload=dict(turn_id=turn, model=model, effort=effort))),
            ]
            if ended:
                entries.append(json.dumps(dict(type='event_msg', payload=dict(type='task_complete', turn_id=turn))))
            lines = entries
        rollout.write_text('\n'.join(lines) + '\n', encoding='utf-8')
        rec = dict(
            provider='codex',
            location=dict(executionHostId=host),
            accountHome=dict(path=str(home)),
            options=dict(model=opt_model if opt_model is not None else model,
                         effort=opt_effort if opt_effort is not None else effort),
            providerHandleChain=[dict(handle=dict(provider='codex', threadId=thread), codexRolloutSuffix=suffix)],
        )
        self.put_row(sid, rec)
        return sid, thread, turn

    def make_antigravity(self, sid=None, model='gemini-model-a', effort='xhigh', auth='agy-login',
                         cursor_model=None, state='open', host='local', omit_effort=False, include_cursor_model=True):
        sid = sid or uid()
        native = uid()
        cursor_obj = dict(v=1, auth=auth, mcp=[])
        if include_cursor_model:
            cursor_obj['model'] = cursor_model if cursor_model is not None else (model if omit_effort else f'{model}-{effort}')
        cursor = json.dumps(cursor_obj)
        opts = dict(model=model) if omit_effort else dict(model=model, effort=effort)
        rec = dict(
            provider='antigravity',
            location=dict(executionHostId=host),
            options=opts,
            launchedAccount=dict(accountId='auth:oauth-personal', route='unknown'),
            providerHandleChain=[dict(handle=dict(agent='antigravity', nativeId=native, resumeCursor=cursor))],
            lastTurn=dict(state=state),
        )
        self.put_row(sid, rec)
        return sid, native

    def make_claude(self, sid=None, model='chan-a/claude-model', effort='xhigh', route='system', state='open'):
        sid = sid or uid()
        native = uid()
        rec = dict(
            provider='claude',
            location=dict(executionHostId='local'),
            options=dict(model=model, effort=effort),
            launchedAccount=dict(route=route, accountId=None),
            providerHandleChain=[dict(handle=dict(provider='claude', sessionId=native))],
            lastTurn=dict(state=state),
        )
        self.put_row(sid, rec)
        return sid, native

    def test_codex_inspect_and_check(self):
        sid, thread, _ = self.make_codex()
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid, 'CODEX_THREAD_ID': thread}, clear=True):
            res = MOD.check_session(dict(agent='codex', provider='custom-gw', model='chan-a/model-x', effort='xhigh'))
            self.assertEqual(res['status'], 'MATCH')
            self.assertTrue(res['actual']['active'])

    def test_codex_unicode_escaped_conflict_and_abort_blocked(self):
        sid, thread, turn = uid(), uid(), uid()
        base = [
            json.dumps(dict(type='session_meta', payload=dict(id=thread, source='cli', model_provider='custom-gw'))),
            json.dumps(dict(type='event_msg', payload=dict(type='task_started', turn_id=turn))),
            json.dumps(dict(type='turn_context', payload=dict(turn_id=turn, model='chan-a/model-x', effort='xhigh'))),
        ]
        conflict = json.dumps(dict(type='turn_context', payload=dict(turn_id=turn, model='chan-a/model-x', effort='high'))).replace('turn_context', r'turn\u005fcontext')
        suffix = f'2026/12/25/rollout-test-{thread}.jsonl'
        p = self.root / 'codex-home/sessions' / suffix
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text('\n'.join(base + [conflict]) + '\n', encoding='utf-8')
        self.put_row(sid, dict(provider='codex', location=dict(executionHostId='local'),
                               accountHome=dict(path=str(self.root / 'codex-home')),
                               options=dict(model='chan-a/model-x', effort='xhigh'),
                               providerHandleChain=[dict(handle=dict(provider='codex', threadId=thread), codexRolloutSuffix=suffix)]))
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid, 'CODEX_THREAD_ID': thread}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'Conflicting'):
                MOD.inspect_session()
        aborted = json.dumps(dict(type='event_msg', payload=dict(type='turn_aborted', turn_id=turn))).replace('turn_aborted', r'turn\u005faborted')
        p.write_text('\n'.join(base + [aborted]) + '\n', encoding='utf-8')
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid, 'CODEX_THREAD_ID': thread}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'aborted'):
                MOD.inspect_session()

    def test_codex_top_level_unrecognized_abort_blocked(self):
        sid, thread, turn = uid(), uid(), uid()
        lines = [
            json.dumps(dict(type='session_meta', payload=dict(id=thread, source='cli', model_provider='custom-gw'))),
            json.dumps(dict(type='event_msg', payload=dict(type='task_started', turn_id=turn))),
            json.dumps(dict(type='turn_context', payload=dict(turn_id=turn, model='chan-a/model-x', effort='xhigh'))),
            json.dumps(dict(type='turn_aborted', payload=dict(turn_id=turn))),
        ]
        suffix = f'2026/12/25/rollout-j-{thread}.jsonl'
        p = self.root / 'codex-home/sessions' / suffix
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text('\n'.join(lines) + '\n', encoding='utf-8')
        self.put_row(sid, dict(provider='codex', location=dict(executionHostId='local'),
                               accountHome=dict(path=str(self.root / 'codex-home')),
                               options=dict(model='chan-a/model-x', effort='xhigh'),
                               providerHandleChain=[dict(handle=dict(provider='codex', threadId=thread), codexRolloutSuffix=suffix)]))
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid, 'CODEX_THREAD_ID': thread}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'Unsupported top-level'):
                MOD.inspect_session()

    def test_codex_duplicate_json_keys_blocked(self):
        for kind in ('source', 'effort'):
            sid, thread, turn = uid(), uid(), uid()
            meta = json.dumps(dict(type='session_meta', payload=dict(id=thread, source='cli', model_provider='custom-gw')))
            ctx = json.dumps(dict(type='turn_context', payload=dict(turn_id=turn, model='chan-a/model-x', effort='xhigh')))
            if kind == 'source':
                meta = meta.replace('"source": "cli"', '"source": " ", "source": "cli"')
            else:
                ctx = ctx.replace('"effort": "xhigh"', '"effort": "high", "effort": "xhigh"')
            suffix = f'2026/12/25/rollout-dup-{kind}-{thread}.jsonl'
            p = self.root / 'codex-home/sessions' / suffix
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text('\n'.join([meta, json.dumps(dict(type='event_msg', payload=dict(type='task_started', turn_id=turn))), ctx]) + '\n', encoding='utf-8')
            self.put_row(sid, dict(provider='codex', location=dict(executionHostId='local'),
                                   accountHome=dict(path=str(self.root / 'codex-home')),
                                   options=dict(model='chan-a/model-x', effort='xhigh'),
                                   providerHandleChain=[dict(handle=dict(provider='codex', threadId=thread), codexRolloutSuffix=suffix)]))
            with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid, 'CODEX_THREAD_ID': thread}, clear=True):
                with self.assertRaisesRegex(MOD.Block, 'Duplicate JSON key'):
                    MOD.inspect_session()

    def test_codex_channel_required_provider_env_and_option_drift(self):
        sid, thread, _ = self.make_codex(provider='my-gateway', model='bare-model')
        with patch.dict(os.environ, {
            'ORCA_AGENT_SESSION_ID': sid,
            'CODEX_THREAD_ID': thread,
            'ORCA_CHANNEL_REQUIRED_PROVIDERS': 'my-gateway',
        }, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'channel prefix'):
                MOD.inspect_session()
        sid2, thread2, _ = self.make_codex(opt_effort='high')
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid2, 'CODEX_THREAD_ID': thread2}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'differ'):
                MOD.inspect_session()

    def test_antigravity_inspect_check_and_drift(self):
        sid, native = self.make_antigravity()
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid, 'ANTIGRAVITY_CONVERSATION_ID': native}, clear=True):
            res = MOD.check_session(dict(agent='antigravity', provider='agy-login', model='gemini-model-a', effort='xhigh'))
            self.assertEqual(res['status'], 'MATCH')
        sid_drift, native_drift = self.make_antigravity(cursor_model='gemini-model-a-medium')
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid_drift, 'ANTIGRAVITY_CONVERSATION_ID': native_drift}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'cursor model'):
                MOD.inspect_session()

    def test_antigravity_compound_agent_launch_and_guards(self):
        sid, native = self.make_antigravity(model='gemini-model-a-xhigh', omit_effort=True)
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid, 'ANTIGRAVITY_CONVERSATION_ID': native}, clear=True):
            res = MOD.check_session(dict(agent='antigravity', provider='agy-login', model='gemini-model-a', effort='xhigh'))
            self.assertEqual(res['status'], 'MATCH')
            self.assertEqual(res['actual']['model'], 'gemini-model-a')
            self.assertEqual(res['actual']['effort'], 'xhigh')

        sid_drift, native_drift = self.make_antigravity(
            model='gemini-model-a-xhigh', omit_effort=True, cursor_model='gemini-model-a-high'
        )
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid_drift, 'ANTIGRAVITY_CONVERSATION_ID': native_drift}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'cursor model'):
                MOD.inspect_session()

        sid_nocursor, native_nocursor = self.make_antigravity(
            model='gemini-model-a-xhigh', omit_effort=True, include_cursor_model=False
        )
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid_nocursor, 'ANTIGRAVITY_CONVERSATION_ID': native_nocursor}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'cursor model'):
                MOD.inspect_session()

        sid_bad_suffix, native_bad_suffix = self.make_antigravity(model='gemini-model-a', omit_effort=True)
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid_bad_suffix, 'ANTIGRAVITY_CONVERSATION_ID': native_bad_suffix}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'effort'):
                MOD.inspect_session()

        sid_auto, native_auto = self.make_antigravity(model='gemini-model-a-xhigh', effort='auto')
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid_auto, 'ANTIGRAVITY_CONVERSATION_ID': native_auto}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'effort'):
                MOD.inspect_session()

    def test_claude_inspect_and_check(self):
        sid, _ = self.make_claude()
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid}, clear=True):
            res = MOD.check_session(dict(agent='claude', provider='system', model='chan-a/claude-model', effort='xhigh'))
            self.assertEqual(res['status'], 'MATCH')

    def test_mismatch_unresolved_remote_platform_blocked(self):
        sid, _ = self.make_antigravity()
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'effort mismatch'):
                MOD.check_session(dict(agent='antigravity', provider='agy-login', model='gemini-model-a', effort='high'))
            with self.assertRaisesRegex(MOD.Block, 'Unresolved'):
                MOD.check_session(dict(agent='antigravity', provider='agy-login', model='auto/gemini-model-a', effort='xhigh'))
        sid_rem, _ = self.make_antigravity(host='remote-box')
        with patch.dict(os.environ, {'ORCA_AGENT_SESSION_ID': sid_rem}, clear=True):
            with self.assertRaisesRegex(MOD.Block, 'Remote'):
                MOD.inspect_session()
        with patch.object(MOD.sys, 'platform', 'linux'), self.assertRaisesRegex(MOD.Block, 'macOS'):
            MOD.inspect_session(sid)


if __name__ == '__main__':
    unittest.main(verbosity=2)
