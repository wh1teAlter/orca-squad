/**
 * Unit tests for multi-engine runtime_inspect.mjs (offline synthetic fixtures).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  Block,
  checkSession,
  inspectSession,
} from '../skills/squad-orchestration/scripts/runtime_inspect.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'skills/squad-orchestration/scripts/runtime_inspect.mjs');

function uid() {
  return randomUUID();
}

describe('runtime_inspect.mjs', () => {
  let tmpRoot;
  let dbPath;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-squad-test-'));
    dbPath = path.join(tmpRoot, 'sessions.db');
    const db = new DatabaseSync(dbPath);
    try {
      db.exec('CREATE TABLE agent_session_records(session_id TEXT PRIMARY KEY, record_json TEXT)');
    } finally {
      db.close();
    }
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function putRow(sid, rec) {
    const db = new DatabaseSync(dbPath);
    try {
      db.prepare('INSERT OR REPLACE INTO agent_session_records VALUES (?, ?)').run(sid, JSON.stringify(rec));
    } finally {
      db.close();
    }
  }

  function opts(env = {}, extra = {}) {
    return {
      dbPath,
      platform: 'darwin',
      env,
      ...extra,
    };
  }

  function makeCodex({
    sid = uid(),
    provider = 'custom-gw',
    model = 'chan-a/model-x',
    effort = 'xhigh',
    host = 'local',
    lines = null,
    optModel = undefined,
    optEffort = undefined,
    ended = false,
    suffix = null,
    lastTurn = undefined,
    updatedAt = undefined,
  } = {}) {
    const thread = uid();
    const turn = uid();
    const rolloutSuffix = suffix || `2026/12/25/rollout-test-${thread}.jsonl`;
    const home = path.join(tmpRoot, 'codex-home');
    const rollout = path.join(home, 'sessions', rolloutSuffix);
    fs.mkdirSync(path.dirname(rollout), { recursive: true });
    let finalLines = lines;
    if (finalLines === null) {
      finalLines = [
        JSON.stringify({ type: 'session_meta', payload: { id: thread, source: 'cli', model_provider: provider } }),
        JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } }),
        JSON.stringify({ type: 'turn_context', payload: { turn_id: turn, model, effort } }),
      ];
      if (ended) {
        finalLines.push(JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: turn } }));
      }
    }
    fs.writeFileSync(rollout, `${finalLines.join('\n')}\n`, 'utf8');
    const rec = {
      provider: 'codex',
      location: { executionHostId: host },
      accountHome: { path: home },
      options: {
        model: optModel !== undefined ? optModel : model,
        effort: optEffort !== undefined ? optEffort : effort,
      },
      providerHandleChain: [{ handle: { provider: 'codex', threadId: thread }, codexRolloutSuffix: rolloutSuffix }],
    };
    if (lastTurn !== undefined) rec.lastTurn = lastTurn;
    if (updatedAt !== undefined) rec.updatedAt = updatedAt;
    putRow(sid, rec);
    return { sid, thread, turn };
  }

  function makeAntigravity({
    sid = uid(),
    nativeId = uid(),
    model = 'gemini-model-a',
    effort = 'xhigh',
    auth = 'agy-login',
    cursorModel = undefined,
    nullCursor = false,
    state = 'open',
    host = 'local',
    omitModel = false,
    omitEffort = false,
    includeCursorModel = true,
    lastTurnAt = undefined,
    omitLastTurn = false,
    updatedAt = undefined,
  } = {}) {
    let cursor = null;
    if (!nullCursor) {
      const cursorObj = { v: 1, auth, mcp: [] };
      if (includeCursorModel) {
        cursorObj.model = cursorModel !== undefined
          ? cursorModel
          : (omitEffort ? model : `${model}-${effort}`);
      }
      cursor = JSON.stringify(cursorObj);
    }
    const recOptions = {};
    if (!omitModel) recOptions.model = model;
    if (!omitEffort) recOptions.effort = effort;
    const rec = {
      provider: 'antigravity',
      location: { executionHostId: host },
      options: recOptions,
      launchedAccount: { accountId: 'auth:oauth-personal', route: 'unknown' },
      providerHandleChain: [{ handle: { agent: 'antigravity', nativeId, resumeCursor: cursor } }],
    };
    if (!omitLastTurn) {
      rec.lastTurn = lastTurnAt !== undefined ? { state, at: lastTurnAt } : { state };
    }
    if (updatedAt !== undefined) rec.updatedAt = updatedAt;
    putRow(sid, rec);
    return { sid, nativeId };
  }

  function makeClaude({
    sid = uid(),
    model = 'chan-a/claude-model',
    effort = 'xhigh',
    route = 'system',
    state = 'open',
    lastTurnAt = undefined,
    updatedAt = undefined,
  } = {}) {
    const nativeId = uid();
    const rec = {
      provider: 'claude',
      location: { executionHostId: 'local' },
      options: { model, effort },
      launchedAccount: { route, accountId: null },
      providerHandleChain: [{ handle: { provider: 'claude', sessionId: nativeId } }],
      lastTurn: lastTurnAt !== undefined ? { state, at: lastTurnAt } : { state },
    };
    if (updatedAt !== undefined) rec.updatedAt = updatedAt;
    putRow(sid, rec);
    return { sid, nativeId };
  }

  it('codex inspect and check', () => {
    const { sid, thread } = makeCodex();
    const res = checkSession(
      { agent: 'codex', provider: 'custom-gw', model: 'chan-a/model-x', effort: 'xhigh' },
      undefined,
      opts({ ORCA_AGENT_SESSION_ID: sid, CODEX_THREAD_ID: thread }),
    );
    assert.equal(res.status, 'MATCH');
    assert.equal(res.actual.active, true);
    assert.equal(res.actual.idleSeconds, 0);
  });

  it('codex unicode-escaped conflict and abort blocked', () => {
    const sid = uid();
    const thread = uid();
    const turn = uid();
    const base = [
      JSON.stringify({ type: 'session_meta', payload: { id: thread, source: 'cli', model_provider: 'custom-gw' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } }),
      JSON.stringify({ type: 'turn_context', payload: { turn_id: turn, model: 'chan-a/model-x', effort: 'xhigh' } }),
    ];
    const conflict = JSON.stringify({
      type: 'turn_context',
      payload: { turn_id: turn, model: 'chan-a/model-x', effort: 'high' },
    }).replace('turn_context', 'turn\\u005fcontext');
    const suffix = `2026/12/25/rollout-test-${thread}.jsonl`;
    const home = path.join(tmpRoot, 'codex-home');
    const rollout = path.join(home, 'sessions', suffix);
    fs.mkdirSync(path.dirname(rollout), { recursive: true });
    fs.writeFileSync(rollout, `${[...base, conflict].join('\n')}\n`, 'utf8');
    putRow(sid, {
      provider: 'codex',
      location: { executionHostId: 'local' },
      accountHome: { path: home },
      options: { model: 'chan-a/model-x', effort: 'xhigh' },
      providerHandleChain: [{ handle: { provider: 'codex', threadId: thread }, codexRolloutSuffix: suffix }],
    });

    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sid, CODEX_THREAD_ID: thread })),
      (err) => err instanceof Block && /Conflicting/.test(err.message),
    );

    const aborted = JSON.stringify({
      type: 'event_msg',
      payload: { type: 'turn_aborted', turn_id: turn },
    }).replace('turn_aborted', 'turn\\u005faborted');
    fs.writeFileSync(rollout, `${[...base, aborted].join('\n')}\n`, 'utf8');

    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sid, CODEX_THREAD_ID: thread })),
      (err) => err instanceof Block && /aborted/.test(err.message),
    );
  });

  it('codex top-level unrecognized abort blocked', () => {
    const sid = uid();
    const thread = uid();
    const turn = uid();
    const lines = [
      JSON.stringify({ type: 'session_meta', payload: { id: thread, source: 'cli', model_provider: 'custom-gw' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } }),
      JSON.stringify({ type: 'turn_context', payload: { turn_id: turn, model: 'chan-a/model-x', effort: 'xhigh' } }),
      JSON.stringify({ type: 'turn_aborted', payload: { turn_id: turn } }),
    ];
    const suffix = `2026/12/25/rollout-j-${thread}.jsonl`;
    const home = path.join(tmpRoot, 'codex-home');
    const rollout = path.join(home, 'sessions', suffix);
    fs.mkdirSync(path.dirname(rollout), { recursive: true });
    fs.writeFileSync(rollout, `${lines.join('\n')}\n`, 'utf8');
    putRow(sid, {
      provider: 'codex',
      location: { executionHostId: 'local' },
      accountHome: { path: home },
      options: { model: 'chan-a/model-x', effort: 'xhigh' },
      providerHandleChain: [{ handle: { provider: 'codex', threadId: thread }, codexRolloutSuffix: suffix }],
    });

    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sid, CODEX_THREAD_ID: thread })),
      (err) => err instanceof Block && /Unsupported top-level/.test(err.message),
    );
  });

  it('codex duplicate JSON keys blocked (including unicode-escaped duplicates)', () => {
    for (const kind of ['source', 'effort', 'escaped_effort']) {
      const sid = uid();
      const thread = uid();
      const turn = uid();
      let meta = JSON.stringify({ type: 'session_meta', payload: { id: thread, source: 'cli', model_provider: 'custom-gw' } });
      let ctx = JSON.stringify({ type: 'turn_context', payload: { turn_id: turn, model: 'chan-a/model-x', effort: 'xhigh' } });
      if (kind === 'source') {
        meta = meta.replace('"source":"cli"', '"source":" ","source":"cli"');
      } else if (kind === 'effort') {
        ctx = ctx.replace('"effort":"xhigh"', '"effort":"high","effort":"xhigh"');
      } else {
        ctx = ctx.replace('"effort":"xhigh"', '"eff\\u006frt":"high","effort":"xhigh"');
      }
      const suffix = `2026/12/25/rollout-dup-${kind}-${thread}.jsonl`;
      const home = path.join(tmpRoot, 'codex-home');
      const rollout = path.join(home, 'sessions', suffix);
      fs.mkdirSync(path.dirname(rollout), { recursive: true });
      fs.writeFileSync(
        rollout,
        `${[meta, JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } }), ctx].join('\n')}\n`,
        'utf8',
      );
      putRow(sid, {
        provider: 'codex',
        location: { executionHostId: 'local' },
        accountHome: { path: home },
        options: { model: 'chan-a/model-x', effort: 'xhigh' },
        providerHandleChain: [{ handle: { provider: 'codex', threadId: thread }, codexRolloutSuffix: suffix }],
      });

      assert.throws(
        () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sid, CODEX_THREAD_ID: thread })),
        (err) => err instanceof Block && /Duplicate JSON key/.test(err.message),
      );
    }
  });

  it('codex channel required provider env and option drift', () => {
    const { sid, thread } = makeCodex({ provider: 'my-gateway', model: 'bare-model' });
    assert.throws(
      () => inspectSession(
        undefined,
        opts({
          ORCA_AGENT_SESSION_ID: sid,
          CODEX_THREAD_ID: thread,
          ORCA_CHANNEL_REQUIRED_PROVIDERS: 'my-gateway',
        }),
      ),
      (err) => err instanceof Block && /channel prefix/.test(err.message),
    );

    const { sid: sid2, thread: thread2 } = makeCodex({ optEffort: 'high' });
    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sid2, CODEX_THREAD_ID: thread2 })),
      (err) => err instanceof Block && /differ/.test(err.message),
    );
  });

  it('antigravity inspect check and drift', () => {
    const { sid, nativeId } = makeAntigravity();
    const res = checkSession(
      { agent: 'antigravity', provider: 'agy-login', model: 'gemini-model-a', effort: 'xhigh' },
      undefined,
      opts({ ORCA_AGENT_SESSION_ID: sid, ANTIGRAVITY_CONVERSATION_ID: nativeId }),
    );
    assert.equal(res.status, 'MATCH');

    const { sid: sidDrift, nativeId: nativeDrift } = makeAntigravity({ cursorModel: 'gemini-model-a-medium' });
    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sidDrift, ANTIGRAVITY_CONVERSATION_ID: nativeDrift })),
      (err) => err instanceof Block && /cursor model/.test(err.message),
    );
  });

  it('antigravity compound agent launch and guards', () => {
    const { sid, nativeId } = makeAntigravity({ model: 'gemini-model-a-xhigh', omitEffort: true });
    const res = checkSession(
      { agent: 'antigravity', provider: 'agy-login', model: 'gemini-model-a', effort: 'xhigh' },
      undefined,
      opts({ ORCA_AGENT_SESSION_ID: sid, ANTIGRAVITY_CONVERSATION_ID: nativeId }),
    );
    assert.equal(res.status, 'MATCH');
    assert.equal(res.actual.model, 'gemini-model-a');
    assert.equal(res.actual.effort, 'xhigh');

    const { sid: sidDrift, nativeId: nativeDrift } = makeAntigravity({
      model: 'gemini-model-a-xhigh',
      omitEffort: true,
      cursorModel: 'gemini-model-a-high',
    });
    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sidDrift, ANTIGRAVITY_CONVERSATION_ID: nativeDrift })),
      (err) => err instanceof Block && /cursor model/.test(err.message),
    );

    const { sid: sidNoCursor, nativeId: nativeNoCursor } = makeAntigravity({
      model: 'gemini-model-a-xhigh',
      omitEffort: true,
      includeCursorModel: false,
    });
    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sidNoCursor, ANTIGRAVITY_CONVERSATION_ID: nativeNoCursor })),
      (err) => err instanceof Block && /cursor model/.test(err.message),
    );

    const { sid: sidBadSuffix, nativeId: nativeBadSuffix } = makeAntigravity({
      model: 'gemini-model-a',
      omitEffort: true,
    });
    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sidBadSuffix, ANTIGRAVITY_CONVERSATION_ID: nativeBadSuffix })),
      (err) => err instanceof Block && /effort/.test(err.message),
    );

    const { sid: sidAuto, nativeId: nativeAuto } = makeAntigravity({
      model: 'gemini-model-a-xhigh',
      effort: 'auto',
    });
    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sidAuto, ANTIGRAVITY_CONVERSATION_ID: nativeAuto })),
      (err) => err instanceof Block && /effort/.test(err.message),
    );
  });

  it('claude inspect and check', () => {
    const { sid } = makeClaude();
    const res = checkSession(
      { agent: 'claude', provider: 'system', model: 'chan-a/claude-model', effort: 'xhigh' },
      undefined,
      opts({ ORCA_AGENT_SESSION_ID: sid }),
    );
    assert.equal(res.status, 'MATCH');
  });

  it('mismatch, unresolved, remote, and non-macOS platform blocked', () => {
    const { sid } = makeAntigravity();
    assert.throws(
      () => checkSession(
        { agent: 'antigravity', provider: 'agy-login', model: 'gemini-model-a', effort: 'high' },
        undefined,
        opts({ ORCA_AGENT_SESSION_ID: sid }),
      ),
      (err) => err instanceof Block && /effort mismatch/.test(err.message),
    );
    assert.throws(
      () => checkSession(
        { agent: 'antigravity', provider: 'agy-login', model: 'auto/gemini-model-a', effort: 'xhigh' },
        undefined,
        opts({ ORCA_AGENT_SESSION_ID: sid }),
      ),
      (err) => err instanceof Block && /Unresolved/.test(err.message),
    );

    const { sid: sidRem } = makeAntigravity({ host: 'remote-box' });
    assert.throws(
      () => inspectSession(undefined, opts({ ORCA_AGENT_SESSION_ID: sidRem })),
      (err) => err instanceof Block && /Remote/.test(err.message),
    );

    assert.throws(
      () => inspectSession(sid, opts({}, { platform: 'linux' })),
      (err) => err instanceof Block && /macOS/.test(err.message),
    );
  });

  it('group session ID valid vs invalid prefixes and strict internal UUIDs', () => {
    const groupSid = `bot-group-member-${uid()}`;
    const { nativeId } = makeAntigravity({ sid: groupSid, model: 'gemini-4-neon', effort: 'xhigh' });
    const res = checkSession(
      { agent: 'antigravity', provider: 'agy-login', model: 'gemini-4-neon', effort: 'xhigh' },
      groupSid,
      opts({ ORCA_AGENT_SESSION_ID: groupSid, ANTIGRAVITY_CONVERSATION_ID: nativeId }),
    );
    assert.equal(res.status, 'MATCH');
    assert.equal(res.actual.session, groupSid);
    assert.equal(res.actual.nativeId, nativeId);

    for (const badSid of [
      'bot-group-member-bad',
      `other-${uid()}`,
      'bot-group-member-00000000-0000-0000-0000-000000000000',
      'bot-group-member-',
    ]) {
      assert.throws(
        () => inspectSession(badSid, opts({})),
        (err) => err instanceof Block && /Invalid UUID identity/.test(err.message),
      );
    }

    // Internal nativeId must remain strictly pure UUID (not group-prefixed)
    const { sid: badNativeSid } = makeAntigravity({
      sid: `bot-group-member-${uid()}`,
      nativeId: `bot-group-member-${uid()}`,
    });
    assert.throws(
      () => inspectSession(badNativeSid, opts({})),
      (err) => err instanceof Block && /Invalid UUID identity/.test(err.message),
    );
  });

  it('group session UI model-switch fallback guards against silent downgrade and non-group bypass', () => {
    // Valid: group session with missing options.model, explicit options.effort === 'xhigh', matching resumeCursor.model
    const okGroupSid = `bot-group-member-${uid()}`;
    makeAntigravity({
      sid: okGroupSid,
      omitModel: true,
      effort: 'xhigh',
      cursorModel: 'gemini-4-neon-xhigh',
      state: 'settled',
    });
    const res = checkSession(
      { agent: 'antigravity', provider: 'agy-login', model: 'gemini-4-neon', effort: 'xhigh' },
      okGroupSid,
      opts({}),
    );
    assert.equal(res.status, 'MATCH');
    assert.equal(res.actual.model, 'gemini-4-neon');
    assert.equal(res.actual.effort, 'xhigh');

    // Silent downgrade: options.effort === 'xhigh' vs resumeCursor.model === 'gemini-4-neon-high' -> BLOCK
    const downgradeSid = `bot-group-member-${uid()}`;
    makeAntigravity({
      sid: downgradeSid,
      omitModel: true,
      effort: 'xhigh',
      cursorModel: 'gemini-4-neon-high',
      state: 'settled',
    });
    assert.throws(
      () => inspectSession(downgradeSid, opts({})),
      (err) => err instanceof Block && /cursor model/.test(err.message),
    );

    // Group session with resumeCursor === null and missing options.model -> BLOCK
    const nullCursorSid = `bot-group-member-${uid()}`;
    makeAntigravity({
      sid: nullCursorSid,
      omitModel: true,
      effort: 'xhigh',
      nullCursor: true,
      state: 'settled',
    });
    assert.throws(
      () => inspectSession(nullCursorSid, opts({})),
      (err) => err instanceof Block && /cursor model/.test(err.message),
    );

    // Group session with missing options.model AND missing options.effort -> BLOCK
    const noEffortSid = `bot-group-member-${uid()}`;
    makeAntigravity({
      sid: noEffortSid,
      omitModel: true,
      omitEffort: true,
      cursorModel: 'gemini-4-neon-xhigh',
      state: 'settled',
    });
    assert.throws(
      () => inspectSession(noEffortSid, opts({})),
      (err) => err instanceof Block && /effort/.test(err.message),
    );

    // Group session with unresolved options.model ('auto') -> strictly BLOCK (not treated as missing)
    const autoModelSid = `bot-group-member-${uid()}`;
    makeAntigravity({
      sid: autoModelSid,
      model: 'auto',
      effort: 'xhigh',
      cursorModel: 'gemini-4-neon-xhigh',
      state: 'settled',
    });
    assert.throws(
      () => inspectSession(autoModelSid, opts({})),
      (err) => err instanceof Block && /Unresolved/.test(err.message),
    );

    // Non-group session with missing options.model -> strictly BLOCK even with matching cursor
    const nonGroupSid = uid();
    makeAntigravity({
      sid: nonGroupSid,
      omitModel: true,
      effort: 'xhigh',
      cursorModel: 'gemini-4-neon-xhigh',
      state: 'settled',
    });
    assert.throws(
      () => inspectSession(nonGroupSid, opts({})),
      (err) => err instanceof Block && /model/.test(err.message),
    );
  });

  it('idleSeconds and lastTurnAt branches (lastTurn.at, updatedAt fallback, active=true, future clamp, missing timestamps)', () => {
    const now = 1_800_000_000_000;

    // 1. Inactive with lastTurn.at (preferred over updatedAt)
    const { sid: sidTurnAt } = makeAntigravity({
      state: 'settled',
      lastTurnAt: now - 90_500,
      updatedAt: now - 10_000,
    });
    const info1 = inspectSession(sidTurnAt, opts({}, { now }));
    assert.equal(info1.active, false);
    assert.equal(info1.idleSeconds, 90);
    assert.equal(info1.lastTurnAt, now - 90_500);

    // 2. Inactive with missing lastTurn.at -> falls back to updatedAt
    const { sid: sidUpdatedAt } = makeAntigravity({
      state: 'settled',
      updatedAt: now - 3_000_000,
    });
    const info2 = inspectSession(sidUpdatedAt, opts({}, { now }));
    assert.equal(info2.active, false);
    assert.equal(info2.idleSeconds, 3000);
    assert.equal(info2.lastTurnAt, now - 3_000_000);

    // 3. Active === true -> idleSeconds is always 0
    const { sid: sidActive } = makeAntigravity({
      state: 'open',
      lastTurnAt: now - 120_000,
    });
    const info3 = inspectSession(sidActive, opts({}, { now }));
    assert.equal(info3.active, true);
    assert.equal(info3.idleSeconds, 0);
    assert.equal(info3.lastTurnAt, now - 120_000);

    // 4. Future timestamp clamped to 0 via Math.max(0, ...)
    const { sid: sidFuture } = makeAntigravity({
      state: 'settled',
      lastTurnAt: now + 5_000,
    });
    const info4 = inspectSession(sidFuture, opts({}, { now }));
    assert.equal(info4.active, false);
    assert.equal(info4.idleSeconds, 0);
    assert.equal(info4.lastTurnAt, now + 5_000);

    // 5. Inactive with neither lastTurn.at nor updatedAt -> null
    const { sid: sidNone } = makeAntigravity({
      state: 'settled',
    });
    const info5 = inspectSession(sidNone, opts({}, { now }));
    assert.equal(info5.active, false);
    assert.equal(info5.idleSeconds, null);
    assert.equal(info5.lastTurnAt, null);
  });

  it('CLI outputs pure JSON on stdout (empty stderr on Node 24) and BLOCK on stderr', () => {
    const { sid } = makeAntigravity({ state: 'settled', lastTurnAt: Date.now() - 5000 });
    const env = { PATH: process.env.PATH || '', ORCA_AGENT_SESSION_DB: dbPath };
    const res = spawnSync(process.execPath, [SCRIPT, 'inspect', '--session', sid], {
      env,
      encoding: 'utf8',
    });
    if (process.platform === 'darwin') {
      assert.equal(res.status, 0, res.stderr);
      const nodeMajor = Number(process.versions.node.split('.')[0]);
      if (nodeMajor >= 24) {
        assert.equal(res.stderr, '');
      }
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.session, sid);
      assert.equal(parsed.agent, 'antigravity');
      assert.equal(typeof parsed.idleSeconds, 'number');

      const chk = spawnSync(
        process.execPath,
        [
          SCRIPT,
          'check',
          '--session',
          sid,
          '--agent',
          'antigravity',
          '--provider',
          'agy-login',
          '--model',
          'gemini-model-a',
          '--effort',
          'high',
        ],
        { env, encoding: 'utf8' },
      );
      assert.equal(chk.status, 1);
      assert.equal(chk.stdout, '');
      assert.match(chk.stderr, /^BLOCK: effort mismatch/);
    } else {
      assert.equal(res.status, 1);
      assert.equal(res.stdout, '');
      assert.match(res.stderr, /BLOCK: Only local macOS Orca is supported/);
    }
  });
});
