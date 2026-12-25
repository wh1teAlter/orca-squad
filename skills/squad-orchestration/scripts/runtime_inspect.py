#!/usr/bin/env python3
"""Read-only local Orca runtime configuration inspector (codex / antigravity / claude)."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys
import uuid

FIELDS = ('agent', 'provider', 'model', 'effort')
UNRESOLVED = {'', 'default', 'inherit', 'auto', 'unknown', 'null', 'none'}
ANTIGRAVITY_EFFORTS = {'low', 'medium', 'high', 'xhigh', 'max'}
CODEX_META_KINDS = {'session_meta', 'turn_context'}
CODEX_EVENT_KINDS = {'task_started', 'task_complete', 'turn_aborted'}
CODEX_SOURCES = {'cli', 'vscode', 'exec'}


class Block(Exception):
    pass


def require(ok, message):
    if not ok:
        raise Block(message)


def ident(value):
    try:
        parsed = uuid.UUID(str(value))
    except ValueError:
        raise Block('Invalid UUID identity') from None
    require(isinstance(value, str) and parsed.int and str(parsed) == value, 'Invalid UUID identity')
    return value


def pinned(value, key):
    require(
        isinstance(value, str)
        and value.isprintable()
        and not any(c.isspace() for c in value)
        and all(part.lower() not in UNRESOLVED for part in value.split('/')),
        f'Unresolved or invalid {key}',
    )
    return value


def no_duplicate_keys(pairs):
    obj = {}
    for k, v in pairs:
        if k in obj:
            raise Block(f'Duplicate JSON key: {k}')
        obj[k] = v
    return obj


def loads_strict(raw):
    return json.loads(raw, object_pairs_hook=no_duplicate_keys)


def database_path():
    default = Path.home() / 'Library/Application Support/orca/agent-session-domain.db'
    return Path(os.environ.get('ORCA_AGENT_SESSION_DB', default)).expanduser()


DB = database_path()


def channel_required_providers():
    raw = os.environ.get('ORCA_CHANNEL_REQUIRED_PROVIDERS', '')
    return {item.strip().lower() for item in raw.split(',') if item.strip()}


def check_codex_source(source):
    if isinstance(source, dict):
        require(set(source) == {'subagent'}, 'Unknown Codex source')
        child = source['subagent']
        require(isinstance(child, dict) and set(child) == {'thread_spawn'}, 'Unknown Codex child source')
        spawn = child['thread_spawn']
        require(isinstance(spawn, dict), 'Invalid Codex child metadata')
        ident(spawn.get('parent_thread_id'))
    else:
        require(source in CODEX_SOURCES, 'Unknown Codex source')
    return source


def read_codex_rollout(path, thread):
    meta = current_turn = end_kind = None
    seen_turns, contexts = set(), []
    with path.open('rb') as stream:
        for raw in stream:
            if not raw.strip():
                continue
            probe = json.loads(raw)
            require(isinstance(probe, dict), 'Malformed rollout line')
            top = probe.get('type')
            payload = probe.get('payload')
            if top in CODEX_EVENT_KINDS:
                raise Block(f'Unsupported top-level runtime event: {top}')
            if top == 'event_msg':
                evt = payload.get('type') if isinstance(payload, dict) else None
                if evt not in CODEX_EVENT_KINDS:
                    continue
                entry = loads_strict(raw)
                kind, data = entry['payload']['type'], entry['payload']
            elif top in CODEX_META_KINDS:
                entry = loads_strict(raw)
                kind, data = entry['type'], entry.get('payload')
            else:
                continue
            require(isinstance(data, dict), 'Malformed rollout payload')
            if kind == 'session_meta':
                candidate = (
                    ident(data.get('id')),
                    pinned(data.get('model_provider'), 'provider'),
                    check_codex_source(data.get('source')),
                )
                require(meta is None or meta == candidate, 'Conflicting session metadata')
                meta = candidate
                continue
            turn = ident(data.get('turn_id'))
            if kind == 'task_started':
                require(turn not in seen_turns, 'Repeated turn ID')
                seen_turns.add(turn)
                current_turn, end_kind, contexts = turn, None, []
                continue
            require(turn == current_turn, 'Unattributed turn evidence')
            require(end_kind is None, 'Evidence after turn end')
            if kind == 'turn_context':
                contexts.append({k: data[k] for k in ('model', 'effort', 'model_provider') if k in data})
            else:
                end_kind = kind
    require(meta and current_turn and contexts, 'Incomplete Codex turn evidence')
    require(meta[0] == thread, 'Rollout thread mismatch')
    require(end_kind != 'turn_aborted', 'Codex turn aborted')
    provider = meta[1]
    model = pinned(contexts[0].get('model'), 'model')
    effort = pinned(contexts[0].get('effort'), 'effort')
    require(provider.lower() not in channel_required_providers() or '/' in model, 'Missing required channel prefix')
    for ctx in contexts:
        require(
            (ctx.get('model'), ctx.get('effort'), ctx.get('model_provider', provider)) == (model, effort, provider),
            'Conflicting Codex turn configuration',
        )
    return dict(provider=provider, model=model, effort=effort, thread=thread, turn=current_turn, active=end_kind is None)


def inspect_codex(rec, sid, is_self):
    chain = rec.get('providerHandleChain') or []
    require(chain and isinstance(chain[-1], dict), 'Missing Codex handle')
    link = chain[-1]
    handle = link.get('handle') or {}
    require(handle.get('provider') == 'codex', 'Mismatched Codex native handle')
    thread = ident(handle.get('threadId'))
    if is_self and os.environ.get('CODEX_THREAD_ID'):
        require(ident(os.environ['CODEX_THREAD_ID']) == thread, 'Current Codex thread mismatch')
    suffix = link.get('codexRolloutSuffix')
    require(isinstance(suffix, str) and suffix and not Path(suffix).is_absolute(), 'Missing Codex rollout suffix')
    acct_home = (rec.get('accountHome') or {}).get('path')
    require(acct_home is None or (isinstance(acct_home, str) and Path(acct_home).is_absolute()), 'Invalid account home')
    root = ((Path(acct_home) if acct_home else Path.home() / '.codex') / 'sessions').resolve()
    path = (root / suffix).resolve()
    require(path.is_relative_to(root) and path.name.endswith(f'-{thread}.jsonl') and path.is_file(), 'Invalid rollout path')
    info = read_codex_rollout(path, thread)
    opts = rec.get('options') or {}
    require((opts.get('model'), opts.get('effort')) == (info['model'], info['effort']), 'Orca options differ from Codex turn')
    if is_self:
        require(info['active'], 'Current Codex turn ended')
    return dict(agent='codex', session=sid, **info)


def inspect_antigravity(rec, sid, is_self):
    opts = rec.get('options') or {}
    raw_model = pinned(opts.get('model'), 'model')
    raw_effort = opts.get('effort')
    compound = False
    if raw_effort is None:
        base, sep, suffix = raw_model.rpartition('-')
        require(sep == '-' and base and suffix in ANTIGRAVITY_EFFORTS, 'Unresolved or invalid effort')
        model = pinned(base, 'model')
        effort = pinned(suffix, 'effort')
        compound = True
    else:
        model = raw_model
        effort = pinned(raw_effort, 'effort')
    chain = rec.get('providerHandleChain') or []
    require(chain and isinstance(chain[-1], dict), 'Missing Antigravity handle')
    handle = chain[-1].get('handle') or {}
    require(handle.get('agent') == 'antigravity', 'Mismatched Antigravity handle')
    native_id = ident(handle.get('nativeId'))
    if is_self and os.environ.get('ANTIGRAVITY_CONVERSATION_ID'):
        require(ident(os.environ['ANTIGRAVITY_CONVERSATION_ID']) == native_id, 'Current Antigravity conversation mismatch')
    cursor = loads_strict(handle['resumeCursor']) if isinstance(handle.get('resumeCursor'), str) else {}
    require(isinstance(cursor, dict), 'Invalid Antigravity resumeCursor')
    if compound:
        cmodel = pinned(cursor.get('model'), 'cursor model')
        require(cmodel == f'{model}-{effort}', 'Antigravity cursor model differs from Orca options')
    elif cursor.get('model'):
        cmodel = pinned(cursor['model'], 'cursor model')
        require(cmodel in (model, f'{model}-{effort}'), 'Antigravity cursor model differs from Orca options')
    acct = rec.get('launchedAccount') or {}
    provider = pinned(cursor.get('auth') or acct.get('accountId'), 'provider')
    turn_state = (rec.get('lastTurn') or {}).get('state')
    active = turn_state == 'open'
    if is_self and turn_state is not None:
        require(active, 'Current Antigravity turn ended')
    return dict(agent='antigravity', provider=provider, model=model, effort=effort,
                session=sid, nativeId=native_id, active=active)


def inspect_claude(rec, sid, is_self):
    opts = rec.get('options') or {}
    model = pinned(opts.get('model'), 'model')
    effort = pinned(opts.get('effort'), 'effort')
    chain = rec.get('providerHandleChain') or []
    require(chain and isinstance(chain[-1], dict), 'Missing Claude handle')
    handle = chain[-1].get('handle') or {}
    require(handle.get('provider') == 'claude', 'Mismatched Claude handle')
    native_id = ident(handle.get('sessionId'))
    acct = rec.get('launchedAccount') or {}
    provider = pinned(acct.get('accountId') or acct.get('route'), 'provider')
    turn_state = (rec.get('lastTurn') or {}).get('state')
    active = turn_state == 'open'
    if is_self and turn_state is not None:
        require(active, 'Current Claude turn ended')
    return dict(agent='claude', provider=provider, model=model, effort=effort,
                session=sid, nativeId=native_id, active=active)


ADAPTERS = {
    'codex': inspect_codex,
    'antigravity': inspect_antigravity,
    'claude': inspect_claude,
}


def inspect_session(sid=None):
    require(sys.platform == 'darwin', 'Only local macOS Orca is supported')
    require(DB.is_absolute(), 'Database path must be absolute')
    env_sid = os.environ.get('ORCA_AGENT_SESSION_ID')
    is_self = sid is None or (env_sid is not None and sid == env_sid)
    target = ident(sid if sid is not None else env_sid)
    with closing(sqlite3.connect(DB.as_uri() + '?mode=ro', uri=True, timeout=2)) as db:
        row = db.execute('SELECT record_json FROM agent_session_records WHERE session_id=?', (target,)).fetchone()
    require(row, 'Orca session not found')
    rec = loads_strict(row[0])
    require(isinstance(rec, dict), 'Malformed Orca session record')
    host = (rec.get('location') or {}).get('executionHostId')
    require(host == 'local', 'Remote host is not supported')
    agent = rec.get('provider')
    adapter = ADAPTERS.get(agent)
    require(adapter is not None, f'Unsupported agent adapter: {agent}')
    return adapter(rec, target, is_self)


def check_session(expected, sid=None):
    actual = inspect_session(sid)
    for key in FIELDS:
        want = pinned(expected[key], f'expected {key}')
        if actual[key] != want:
            raise Block(f'{key} mismatch (expected {want}, actual {actual[key]})')
    return dict(status='MATCH', actual=actual)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    p_ins = sub.add_parser('inspect', help='Inspect current or target Orca session runtime config')
    p_ins.add_argument('--session', help='Target Orca session UUID (defaults to ORCA_AGENT_SESSION_ID)')
    p_chk = sub.add_parser('check', help='Verify session runtime config matches all four expected fields')
    p_chk.add_argument('--agent', required=True)
    p_chk.add_argument('--provider', required=True)
    p_chk.add_argument('--model', required=True)
    p_chk.add_argument('--effort', required=True)
    p_chk.add_argument('--session', help='Target Orca session UUID (defaults to ORCA_AGENT_SESSION_ID)')
    args = parser.parse_args()
    if args.action == 'inspect':
        out = inspect_session(args.session)
    else:
        expected = {k: getattr(args, k) for k in FIELDS}
        out = check_session(expected, args.session)
    print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except Block as exc:
        sys.exit('BLOCK: ' + str(exc))
    except (OSError, sqlite3.Error, ValueError, TypeError, KeyError, AttributeError) as exc:
        sys.exit(f'BLOCK: incomplete runtime evidence ({type(exc).__name__})')
