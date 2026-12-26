/**
 * Unit tests for multi-engine runtime_inspect.mjs (offline synthetic fixtures).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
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
  DEFAULT_CONTEXT_COMPACT_THRESHOLD,
  checkSession,
  classifyContextZone,
  inspectSession,
  preflightDispatch,
  readCodexConfigProvider,
  resolveActiveProvider,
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

function makePreflightFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-squad-preflight-'));
  const sessionDbPath = path.join(root, 'agent-session-domain.db');
  const profileDir = path.join(root, 'profiles', 'local-default');
  fs.mkdirSync(profileDir, { recursive: true });
  const profileDbPath = path.join(profileDir, 'profile-state.db');

  fs.writeFileSync(
    path.join(root, 'orca-profile-index.json'),
    JSON.stringify({ schemaVersion: 1, activeProfileId: 'local-default' }),
  );

  const sdb = new DatabaseSync(sessionDbPath);
  try {
    sdb.exec('CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT)');
  } finally {
    sdb.close();
  }

  const pdb = new DatabaseSync(profileDbPath);
  try {
    pdb.exec('CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT)');
  } finally {
    pdb.close();
  }

  function putSession(sid, rec) {
    const db = new DatabaseSync(sessionDbPath);
    try {
      db.prepare('INSERT OR REPLACE INTO agent_session_records VALUES (?, ?)').run(sid, JSON.stringify(rec));
    } finally {
      db.close();
    }
  }

  function putBots(bots) {
    const db = new DatabaseSync(profileDbPath);
    try {
      db.prepare('INSERT OR REPLACE INTO profile_state_documents VALUES (?, ?)').run('bots', JSON.stringify(bots));
    } finally {
      db.close();
    }
  }

  function makeAgySession({
    sid = uid(),
    model = 'gemini-4-neon',
    effort = 'xhigh',
    compoundOptions = false,
    auth = 'agy-login',
    cursorModel = null,
    state = 'open',
    at = Date.now(),
    workspaceId = 'folder:bot-self',
    host = 'local',
  } = {}) {
    const nativeId = uid();
    const cursor = JSON.stringify({
      v: 1,
      auth,
      model: cursorModel ?? `${model}-${effort}`,
      mcp: [],
    });
    const options = compoundOptions ? { model: `${model}-${effort}` } : { model, effort };
    putSession(sid, {
      provider: 'antigravity',
      location: { executionHostId: host, workspaceId, workspaceKind: 'folder' },
      options,
      launchedAccount: { accountId: 'auth:oauth-personal', route: 'unknown' },
      providerHandleChain: [{ handle: { agent: 'antigravity', nativeId, resumeCursor: cursor } }],
      lastTurn: { state, at },
    });
    return { sid, nativeId };
  }

  function writeCodexAccountConfig(accountId, tomlText) {
    const dir = accountId
      ? path.join(root, 'codex-accounts', accountId, 'home')
      : path.join(root, 'default-codex-home');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.toml'), tomlText, 'utf8');
    return dir;
  }

  function cleanup() {
    fs.rmSync(root, { recursive: true, force: true });
  }

  return {
    root,
    sessionDbPath,
    profileDbPath,
    putSession,
    putBots,
    makeAgySession,
    writeCodexAccountConfig,
    cleanup,
  };
}

function defaultAccounts(codexAcctId = uid()) {
  return {
    antigravity: {
      agyInstalled: true,
      chatUsesAgy: true,
      chatAgySignedOut: false,
      activeAccountId: uid(),
      currentAccount: { identityKnown: true },
    },
    codex: {
      activeAccountId: codexAcctId,
      activeAccountIdsByRuntime: { host: codexAcctId, wsl: {} },
      systemDefault: { hasAuth: true },
    },
    claude: {
      activeAccountId: null,
      activeAccountIdsByRuntime: { host: null, wsl: {} },
    },
  };
}

describe('runtime_inspect preflight', () => {
  it('returns SEND_NEW when bot defaults match expected config (accepts bot: prefix)', () => {
    const fx = makePreflightFixture();
    try {
      const now = 1_800_000_000_000;
      const self = fx.makeAgySession({ at: now });
      const archFolderId = uid();
      fx.putBots([
        {
          id: uid(),
          name: '架构师',
          agent: 'antigravity',
          paused: false,
          folderWorkspaceId: archFolderId,
          launch: { model: 'gemini-4-neon', options: { effort: 'xhigh' } },
        },
      ]);
      const accounts = defaultAccounts();
      const res = preflightDispatch(
        { targetBot: 'bot:架构师' },
        {
          platform: 'darwin',
          dbPath: fx.sessionDbPath,
          profileDbPath: fx.profileDbPath,
          supportDir: fx.root,
          now,
          env: { ORCA_AGENT_SESSION_ID: self.sid, ANTIGRAVITY_CONVERSATION_ID: self.nativeId },
          getAccountState: () => accounts,
        },
      );
      assert.equal(res.status, 'READY');
      assert.equal(res.action, 'SEND_NEW');
      assert.deepEqual(res.dispatch.sendArgs, ['orchestration', 'send', '--to', 'bot:架构师', '--chat', 'new']);
    } finally {
      fx.cleanup();
    }
  });

  it('returns EXPLICIT_LAUNCH for lightweight effort downgrade, cross-engine bot, or missing bot.launch', () => {
    const fx = makePreflightFixture();
    try {
      const now = 1_800_000_000_000;
      const self = fx.makeAgySession({ at: now });
      const archFolderId = uid();
      const godotFolderId = uid();
      const blankFolderId = uid();
      fx.putBots([
        {
          id: uid(),
          name: '架构师',
          agent: 'antigravity',
          paused: false,
          folderWorkspaceId: archFolderId,
          launch: { model: 'gemini-4-neon', options: { effort: 'xhigh' } },
        },
        {
          id: uid(),
          name: 'Kojima桑',
          agent: 'codex',
          paused: false,
          folderWorkspaceId: godotFolderId,
          launch: { model: 'gpt-6.3-astra', options: { effort: 'xhigh' } },
        },
        {
          id: uid(),
          name: '新机器人',
          agent: 'antigravity',
          paused: false,
          folderWorkspaceId: blankFolderId,
        },
      ]);
      const accounts = defaultAccounts();
      const baseOpts = {
        platform: 'darwin',
        dbPath: fx.sessionDbPath,
        profileDbPath: fx.profileDbPath,
        supportDir: fx.root,
        now,
        env: { ORCA_AGENT_SESSION_ID: self.sid, ANTIGRAVITY_CONVERSATION_ID: self.nativeId },
        getAccountState: () => accounts,
      };

      // 1. Lightweight downgrade to high -> compound model, no --effort
      const down = preflightDispatch({ targetBot: '架构师', effort: 'high' }, baseOpts);
      assert.equal(down.action, 'EXPLICIT_LAUNCH');
      assert.deepEqual(down.dispatch.launchArgs, [
        'agent', 'launch',
        '--agent', 'antigravity',
        '--model', 'gemini-4-neon-high',
        '--worktree', `folder:${archFolderId}`,
        '--surface', 'chat', '--json',
      ]);

      // 2. Cross-engine target bot (Antigravity coordinator -> Codex-default bot)
      const cross = preflightDispatch({ targetBot: 'Kojima桑' }, baseOpts);
      assert.equal(cross.action, 'EXPLICIT_LAUNCH');
      assert.deepEqual(cross.dispatch.launchArgs, [
        'agent', 'launch',
        '--agent', 'antigravity',
        '--model', 'gemini-4-neon-xhigh',
        '--worktree', `folder:${godotFolderId}`,
        '--surface', 'chat', '--json',
      ]);

      // 3. Missing bot.launch -> conservative EXPLICIT_LAUNCH
      const blank = preflightDispatch({ targetBot: '新机器人' }, baseOpts);
      assert.equal(blank.action, 'EXPLICIT_LAUNCH');
      assert.equal(blank.target.defaultConfig.model, null);
    } finally {
      fx.cleanup();
    }
  });

  it('handles HOT_RESUME and safely falls back to new session on stale idle or stale resumeCursor drift', () => {
    const fx = makePreflightFixture();
    try {
      const now = 1_800_000_000_000;
      const self = fx.makeAgySession({ at: now });
      const feFolderId = uid();
      const feWorkspace = `folder:${feFolderId}`;
      fx.putBots([
        {
          id: uid(),
          name: '前端工程师',
          agent: 'antigravity',
          paused: false,
          folderWorkspaceId: feFolderId,
          launch: { model: 'gemini-4-neon', options: { effort: 'xhigh' } },
        },
      ]);
      const accounts = defaultAccounts();
      const baseOpts = {
        platform: 'darwin',
        dbPath: fx.sessionDbPath,
        profileDbPath: fx.profileDbPath,
        supportDir: fx.root,
        now,
        env: { ORCA_AGENT_SESSION_ID: self.sid, ANTIGRAVITY_CONVERSATION_ID: self.nativeId },
        getAccountState: () => accounts,
      };

      // Hot resume eligible (idle 10m < 45m)
      const fresh = fx.makeAgySession({ state: 'settled', at: now - 600_000, workspaceId: feWorkspace });
      const resHot = preflightDispatch({ targetBot: '前端工程师', session: fresh.sid }, baseOpts);
      assert.equal(resHot.action, 'HOT_RESUME');
      assert.equal(resHot.activeProvider, 'agy-login');
      assert.equal(resHot.session.idleSeconds, 600);
      assert.deepEqual(resHot.dispatch.sendArgs, ['orchestration', 'send', '--to', 'bot:前端工程师', '--chat', fresh.sid]);

      // Stale session (idle 50m >= 45m) -> falls back to SEND_NEW
      const stale = fx.makeAgySession({ state: 'settled', at: now - 3_000_000, workspaceId: feWorkspace });
      const resStale = preflightDispatch({ targetBot: '前端工程师', session: stale.sid }, baseOpts);
      assert.equal(resStale.action, 'SEND_NEW');
      assert.equal(resStale.resumeDecision.eligible, false);
      assert.match(resStale.resumeDecision.reason, /Idle 3000s >= 2700s/);

      // Drift reproduction: options=xhigh but stale resumeCursor=gemini-4-neon-high -> rejected & opens new
      const drifted = fx.makeAgySession({
        state: 'settled',
        at: now - 300_000,
        workspaceId: feWorkspace,
        model: 'gemini-4-neon',
        effort: 'xhigh',
        cursorModel: 'gemini-4-neon-high',
      });
      const resDrift = preflightDispatch({ targetBot: '前端工程师', session: drifted.sid }, baseOpts);
      assert.equal(resDrift.action, 'SEND_NEW');
      assert.equal(resDrift.resumeDecision.eligible, false);
      assert.match(resDrift.resumeDecision.reason, /cursor model/);
    } finally {
      fx.cleanup();
    }
  });

  it('blocks active candidate sessions, cross-workspace sessions, paused bots, non-macOS, and provider mismatches', () => {
    const fx = makePreflightFixture();
    try {
      const now = 1_800_000_000_000;
      const self = fx.makeAgySession({ at: now });
      const feFolderId = uid();
      const otherFolderId = uid();
      fx.putBots([
        {
          id: uid(),
          name: '前端工程师',
          agent: 'antigravity',
          paused: false,
          folderWorkspaceId: feFolderId,
          launch: { model: 'gemini-4-neon', options: { effort: 'xhigh' } },
        },
        {
          id: uid(),
          name: '暂停Bot',
          agent: 'antigravity',
          paused: true,
          folderWorkspaceId: uid(),
        },
      ]);
      const accounts = defaultAccounts();
      const baseOpts = {
        platform: 'darwin',
        dbPath: fx.sessionDbPath,
        profileDbPath: fx.profileDbPath,
        supportDir: fx.root,
        now,
        env: { ORCA_AGENT_SESSION_ID: self.sid, ANTIGRAVITY_CONVERSATION_ID: self.nativeId },
        getAccountState: () => accounts,
      };

      // Active candidate -> BLOCK (no duplicate dispatch)
      const busy = fx.makeAgySession({ state: 'open', at: now, workspaceId: `folder:${feFolderId}` });
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师', session: busy.sid }, baseOpts),
        (err) => err instanceof Block && /currently active/.test(err.message),
      );

      // Candidate belonging to another bot workspace -> BLOCK
      const wrongWs = fx.makeAgySession({ state: 'settled', at: now - 60_000, workspaceId: `folder:${otherFolderId}` });
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师', session: wrongWs.sid }, baseOpts),
        (err) => err instanceof Block && /different workspace/.test(err.message),
      );

      // Paused bot -> BLOCK
      assert.throws(
        () => preflightDispatch({ targetBot: '暂停Bot' }, baseOpts),
        (err) => err instanceof Block && /paused/.test(err.message),
      );

      // Cross-engine override without explicit model/provider -> BLOCK
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师', agent: 'codex' }, baseOpts),
        (err) => err instanceof Block && /Cross-engine preflight requires explicit/.test(err.message),
      );

      // Antigravity signed out -> BLOCK
      const signedOut = defaultAccounts();
      signedOut.antigravity.chatAgySignedOut = true;
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师' }, { ...baseOpts, getAccountState: () => signedOut }),
        (err) => err instanceof Block && /signed out/.test(err.message),
      );

      // Non-macOS platform -> BLOCK
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师' }, { ...baseOpts, platform: 'linux' }),
        (err) => err instanceof Block && /macOS/.test(err.message),
      );
    } finally {
      fx.cleanup();
    }
  });

  it('verifies Codex config.toml top-level model_provider & Worker launch args across engines', () => {
    const fx = makePreflightFixture();
    try {
      const codexAcctId = uid();
      // Top-level omits model_provider, [model_providers.custom-gw] section must NOT be misread as top-level
      fx.writeCodexAccountConfig(
        codexAcctId,
        [
          'model = "codex/gpt-6.3-astra"',
          '[model_providers.custom-gw]',
          'model_provider = "wrong_nested"',
          'base_url = "http://127.0.0.1:3425/v1"',
        ].join('\n'),
      );
      const accounts = defaultAccounts(codexAcctId);
      assert.equal(resolveActiveProvider('codex', accounts, { supportDir: fx.root }), 'openai');

      const workerCodex = preflightDispatch(
        {
          targetWorker: true,
          agent: 'codex',
          provider: 'openai',
          model: 'gpt-6.3-astra',
          effort: 'high',
        },
        { platform: 'darwin', dbPath: fx.sessionDbPath, supportDir: fx.root, env: {}, getAccountState: () => accounts },
      );
      assert.equal(workerCodex.action, 'WORKER_START');
      assert.deepEqual(workerCodex.dispatch.workerStartArgs, [
        'orchestration', 'worker-start', '--agent', 'codex', '--model', 'gpt-6.3-astra', '--effort', 'high',
      ]);

      // Top-level explicit model_provider = "custom-gw"
      const codexHome2 = fx.writeCodexAccountConfig(
        codexAcctId,
        'model_provider = "custom-gw" # inline comment\n[model_providers.custom-gw]\nbase_url = "http://127.0.0.1:3425/v1"\n',
      );
      assert.equal(readCodexConfigProvider(codexHome2), 'custom-gw');

      // Mismatch expected openai vs actual custom-gw -> BLOCK
      assert.throws(
        () => preflightDispatch(
          { targetWorker: true, agent: 'codex', provider: 'openai', model: 'gpt-6.3-astra', effort: 'xhigh' },
          { platform: 'darwin', dbPath: fx.sessionDbPath, supportDir: fx.root, env: {}, getAccountState: () => accounts },
        ),
        (err) => err instanceof Block && /provider mismatch/.test(err.message),
      );

      // Antigravity worker -> compound model, no --effort
      const workerAgy = preflightDispatch(
        { targetWorker: true, agent: 'antigravity', provider: 'agy-login', model: 'gemini-4-neon', effort: 'xhigh' },
        { platform: 'darwin', dbPath: fx.sessionDbPath, supportDir: fx.root, env: {}, getAccountState: () => accounts },
      );
      assert.deepEqual(workerAgy.dispatch.workerStartArgs, [
        'orchestration', 'worker-start', '--agent', 'antigravity', '--model', 'gemini-4-neon-xhigh',
      ]);
    } finally {
      fx.cleanup();
    }
  });

  it('F1/F2/F3/O3 regressions: active fail-closed, hot-resume account/provider guard, group session block, no double effort suffix', () => {
    const fx = makePreflightFixture();
    try {
      const now = 1_800_000_000_000;
      const self = fx.makeAgySession({ at: now });
      const feFolderId = uid();
      const feWorkspace = `folder:${feFolderId}`;
      const codexBotFolderId = uid();
      const codexBotWorkspace = `folder:${codexBotFolderId}`;
      const codexAcctA = uid();
      const codexAcctB = uid();
      const codexHomeA = fx.writeCodexAccountConfig(codexAcctA, 'model = "gpt-6.3-astra"\n');
      fx.writeCodexAccountConfig(codexAcctB, 'model = "gpt-6.3-astra"\n');

      fx.putBots([
        {
          id: uid(),
          name: '前端工程师',
          agent: 'antigravity',
          paused: false,
          folderWorkspaceId: feFolderId,
          launch: { model: 'gemini-4-neon', options: { effort: 'xhigh' } },
        },
        {
          id: uid(),
          name: 'Kojima桑',
          agent: 'codex',
          paused: false,
          folderWorkspaceId: codexBotFolderId,
          launch: { model: 'gpt-6.3-astra', options: { effort: 'xhigh' } },
        },
      ]);

      const accounts = defaultAccounts(codexAcctA);
      const baseOpts = {
        platform: 'darwin',
        dbPath: fx.sessionDbPath,
        profileDbPath: fx.profileDbPath,
        supportDir: fx.root,
        now,
        env: { ORCA_AGENT_SESSION_ID: self.sid, ANTIGRAVITY_CONVERSATION_ID: self.nativeId },
        getAccountState: () => accounts,
      };

      // F1a: Active session with drifted resumeCursor must BLOCK (not fail open to SEND_NEW)
      const activeDrifted = fx.makeAgySession({
        state: 'open',
        at: now - 5_000,
        workspaceId: feWorkspace,
        model: 'gemini-4-neon',
        effort: 'xhigh',
        cursorModel: 'gemini-4-neon-high',
      });
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师', session: activeDrifted.sid }, baseOpts),
        (err) => err instanceof Block && /currently active/.test(err.message),
      );

      // F1b: Active newly-started session missing providerHandleChain must BLOCK (not fail open)
      const activeIncompleteSid = uid();
      fx.putSession(activeIncompleteSid, {
        provider: 'antigravity',
        location: { executionHostId: 'local', workspaceId: feWorkspace, workspaceKind: 'folder' },
        options: { model: 'gemini-4-neon', effort: 'xhigh' },
        providerHandleChain: [],
        lastTurn: { state: 'open', at: now - 1_000 },
      });
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师', session: activeIncompleteSid }, baseOpts),
        (err) => err instanceof Block && /currently active/.test(err.message),
      );

      // F2a: Antigravity signed out must BLOCK even when valid 45m candidate session exists
      const freshAgy = fx.makeAgySession({ state: 'settled', at: now - 60_000, workspaceId: feWorkspace });
      const signedOut = defaultAccounts(codexAcctA);
      signedOut.antigravity.chatAgySignedOut = true;
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师', session: freshAgy.sid }, { ...baseOpts, getAccountState: () => signedOut }),
        (err) => err instanceof Block && /signed out/.test(err.message),
      );

      // F2b: Codex hot-resume with active account home matching -> HOT_RESUME with activeProvider
      const codexTurnThread = uid();
      const codexTurnId = uid();
      const codexSuffix = `2026/12/26/rollout-hot-${codexTurnThread}.jsonl`;
      const codexRollout = path.join(codexHomeA, 'sessions', codexSuffix);
      fs.mkdirSync(path.dirname(codexRollout), { recursive: true });
      fs.writeFileSync(
        codexRollout,
        `${[
          JSON.stringify({ type: 'session_meta', payload: { id: codexTurnThread, source: 'cli', model_provider: 'openai' } }),
          JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: codexTurnId } }),
          JSON.stringify({ type: 'turn_context', payload: { turn_id: codexTurnId, model: 'gpt-6.3-astra', effort: 'xhigh' } }),
          JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: codexTurnId } }),
        ].join('\n')}\n`,
        'utf8',
      );
      const codexCandSid = uid();
      fx.putSession(codexCandSid, {
        provider: 'codex',
        location: { executionHostId: 'local', workspaceId: codexBotWorkspace, workspaceKind: 'folder' },
        accountHome: { path: codexHomeA },
        options: { model: 'gpt-6.3-astra', effort: 'xhigh' },
        providerHandleChain: [{ handle: { provider: 'codex', threadId: codexTurnThread }, codexRolloutSuffix: codexSuffix }],
        lastTurn: { state: 'settled', at: now - 120_000 },
      });
      const codexOpts = {
        ...baseOpts,
        env: {},
      };
      const hotCodex = preflightDispatch(
        { targetBot: 'Kojima桑', session: codexCandSid, agent: 'codex', provider: 'openai', model: 'gpt-6.3-astra', effort: 'xhigh' },
        codexOpts,
      );
      assert.equal(hotCodex.action, 'HOT_RESUME');
      assert.equal(hotCodex.activeProvider, 'openai');

      // F2c: Active Codex account switched to acctB -> candidate from acctA must NOT hot-resume, falls back to SEND_NEW
      const switchedAcct = defaultAccounts(codexAcctB);
      const switchedRes = preflightDispatch(
        { targetBot: 'Kojima桑', session: codexCandSid, agent: 'codex', provider: 'openai', model: 'gpt-6.3-astra', effort: 'xhigh' },
        { ...codexOpts, getAccountState: () => switchedAcct },
      );
      assert.equal(switchedRes.action, 'SEND_NEW');
      assert.equal(switchedRes.resumeDecision.eligible, false);
      assert.match(switchedRes.resumeDecision.reason, /different account home/);

      // F2d: Active Codex config.toml top-level model_provider switched to custom-gw -> BLOCK even on hot-resume
      fx.writeCodexAccountConfig(codexAcctA, 'model_provider = "custom-gw"\n');
      assert.throws(
        () => preflightDispatch(
          { targetBot: 'Kojima桑', session: codexCandSid, agent: 'codex', provider: 'openai', model: 'gpt-6.3-astra', effort: 'xhigh' },
          codexOpts,
        ),
        (err) => err instanceof Block && /provider mismatch/.test(err.message),
      );

      // F3: Shared group chat session cannot be passed as preflight --session
      const groupSid = `bot-group-member-${uid()}`;
      fx.makeAgySession({ sid: groupSid, state: 'settled', at: now - 60_000, workspaceId: feWorkspace });
      assert.throws(
        () => preflightDispatch({ targetBot: '前端工程师', session: groupSid }, baseOpts),
        (err) => err instanceof Block && /group chat session/.test(err.message),
      );

      // O3: Antigravity explicit --model already ending with -<effort> must BLOCK to avoid double suffix
      assert.throws(
        () => preflightDispatch(
          { targetWorker: true, agent: 'antigravity', provider: 'agy-login', model: 'gemini-4-neon-xhigh', effort: 'xhigh' },
          baseOpts,
        ),
        (err) => err instanceof Block && /base model ID without -xhigh suffix/.test(err.message),
      );
    } finally {
      fx.cleanup();
    }
  });

  it('CLI handles --help and invalid target flag combinations cleanly', () => {
    const helpOut = execFileSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' });
    assert.match(helpOut, /preflight --target-bot/);
    assert.throws(
      () => execFileSync(process.execPath, [SCRIPT, 'preflight'], { encoding: 'utf8', stdio: 'pipe' }),
      (err) => err.status === 2,
    );
  });
});

describe('runtime_inspect context telemetry', () => {
  let tmpRoot;
  let dbPath;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-squad-ctx-test-'));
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

  function writeTranscript(baseDir, nativeId, lines) {
    const filePath = path.join(baseDir, 'brain', nativeId, '.system_generated', 'logs', 'transcript.jsonl');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8');
    return filePath;
  }

  function makeCodexWithLines(extraLines, { ended = false } = {}) {
    const sid = uid();
    const thread = uid();
    const turn = uid();
    const suffix = `2026/12/27/rollout-ctx-${thread}.jsonl`;
    const home = path.join(tmpRoot, 'codex-home');
    const rollout = path.join(home, 'sessions', suffix);
    fs.mkdirSync(path.dirname(rollout), { recursive: true });
    const lines = [
      JSON.stringify({ type: 'session_meta', payload: { id: thread, source: 'cli', model_provider: 'openai' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } }),
      JSON.stringify({ type: 'turn_context', payload: { turn_id: turn, model: 'gpt-6.3-astra', effort: 'xhigh' } }),
      ...extraLines,
    ];
    if (ended) {
      lines.push(JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: turn } }));
    }
    fs.writeFileSync(rollout, `${lines.join('\n')}\n`, 'utf8');
    putRow(sid, {
      provider: 'codex',
      location: { executionHostId: 'local' },
      accountHome: { path: home },
      options: { model: 'gpt-6.3-astra', effort: 'xhigh' },
      providerHandleChain: [{ handle: { provider: 'codex', threadId: thread }, codexRolloutSuffix: suffix }],
    });
    return { sid, thread };
  }

  function makeAgy({ sid = uid(), nativeId = uid(), state = 'open' } = {}) {
    putRow(sid, {
      provider: 'antigravity',
      location: { executionHostId: 'local' },
      options: { model: 'gemini-4-neon', effort: 'xhigh' },
      launchedAccount: { accountId: 'auth:oauth-personal', route: 'unknown' },
      providerHandleChain: [{
        handle: {
          agent: 'antigravity',
          nativeId,
          resumeCursor: JSON.stringify({ v: 1, auth: 'agy-login', model: 'gemini-4-neon-xhigh', mcp: [] }),
        },
      }],
      lastTurn: { state },
    });
    return { sid, nativeId };
  }

  it('classifyContextZone enforces all green/yellow/red/unknown boundaries and custom thresholds', () => {
    assert.equal(DEFAULT_CONTEXT_COMPACT_THRESHOLD, 500_000);

    // 0 compactions -> always green (never interrupts first 0 -> C ramp)
    assert.equal(classifyContextZone(0, 0, 500_000), 'green');
    assert.equal(classifyContextZone(450_000, 0, 500_000), 'green');
    assert.equal(classifyContextZone(600_000, 0, 500_000), 'green');

    // 1 compaction -> <60% green, 60%..80% yellow, >=80% red
    assert.equal(classifyContextZone(299_000, 1, 500_000), 'green');
    assert.equal(classifyContextZone(299_999, 1, 500_000), 'green');
    assert.equal(classifyContextZone(300_000, 1, 500_000), 'yellow');
    assert.equal(classifyContextZone(399_000, 1, 500_000), 'yellow');
    assert.equal(classifyContextZone(399_999, 1, 500_000), 'yellow');
    assert.equal(classifyContextZone(400_000, 1, 500_000), 'red');

    // >=2 compactions -> always red regardless of low post-compact token count
    assert.equal(classifyContextZone(60_000, 2, 500_000), 'red');
    assert.equal(classifyContextZone(0, 3, 500_000), 'red');

    // null or invalid inputs -> unknown
    assert.equal(classifyContextZone(null, 0, 500_000), 'unknown');
    assert.equal(classifyContextZone(100_000, null, 500_000), 'unknown');
    assert.equal(classifyContextZone(null, null, 500_000), 'unknown');
    assert.equal(classifyContextZone(-1, 0, 500_000), 'unknown');
    assert.equal(classifyContextZone(100_000, -1, 500_000), 'unknown');
    assert.equal(classifyContextZone(100_000, 1, 0), 'unknown');
    assert.equal(classifyContextZone(Number.NaN, 1, 500_000), 'unknown');

    // Custom threshold C = 200_000 -> 60% = 120_000, 80% = 160_000
    assert.equal(classifyContextZone(119_999, 1, 200_000), 'green');
    assert.equal(classifyContextZone(120_000, 1, 200_000), 'yellow');
    assert.equal(classifyContextZone(159_999, 1, 200_000), 'yellow');
    assert.equal(classifyContextZone(160_000, 1, 200_000), 'red');
  });

  it('extracts Codex rollout context telemetry (0/1/2 compactions, missing token_count, threshold precedence)', () => {
    // 0 compactions + 450k -> green
    const c0 = makeCodexWithLines([
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 450_000, cached_input_tokens: 300_000 } } },
      }),
    ]);
    const r0 = inspectSession(undefined, {
      dbPath,
      platform: 'darwin',
      env: { ORCA_AGENT_SESSION_ID: c0.sid, CODEX_THREAD_ID: c0.thread },
    });
    assert.deepEqual(r0.context, {
      tokens: 450_000,
      compactions: 0,
      compactThreshold: 500_000,
      zone: 'green',
      source: 'codex-rollout',
    });

    // 1 compaction (top === 'compacted') + 350k -> yellow; trailing null-info token_count ignored
    const c1 = makeCodexWithLines([
      JSON.stringify({ type: 'compacted', payload: { summary: 'compacted' } }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 350_000 } } },
      }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'token_count', info: null },
      }),
    ]);
    const r1 = checkSession(
      { agent: 'codex', provider: 'openai', model: 'gpt-6.3-astra', effort: 'xhigh' },
      undefined,
      {
        dbPath,
        platform: 'darwin',
        env: {
          ORCA_AGENT_SESSION_ID: c1.sid,
          CODEX_THREAD_ID: c1.thread,
          // AGY override must be ignored for Codex
          AGY_CLI_AUTO_COMPACT_OVERRIDE: '100000',
        },
      },
    );
    assert.equal(r1.status, 'MATCH');
    assert.deepEqual(r1.actual.context, {
      tokens: 350_000,
      compactions: 1,
      compactThreshold: 500_000,
      zone: 'yellow',
      source: 'codex-rollout',
    });

    // 2 compactions (top compacted + event_msg context_compacted) + 60k -> red
    const c2 = makeCodexWithLines([
      JSON.stringify({ type: 'compacted', payload: {} }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'context_compacted' } }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 60_000 } } },
      }),
    ]);
    const r2 = inspectSession(undefined, {
      dbPath,
      platform: 'darwin',
      env: {
        ORCA_AGENT_SESSION_ID: c2.sid,
        CODEX_THREAD_ID: c2.thread,
        ORCA_CONTEXT_COMPACT_THRESHOLD: '400000',
      },
    });
    assert.deepEqual(r2.context, {
      tokens: 60_000,
      compactions: 2,
      compactThreshold: 400_000,
      zone: 'red',
      source: 'codex-rollout',
    });

    // Missing token_count -> tokens: null, compactions preserved, zone: unknown, never blocks check
    const cNone = makeCodexWithLines([
      JSON.stringify({ type: 'event_msg', payload: { type: 'context_compacted' } }),
    ]);
    const rNone = checkSession(
      { agent: 'codex', provider: 'openai', model: 'gpt-6.3-astra', effort: 'xhigh' },
      undefined,
      {
        dbPath,
        platform: 'darwin',
        env: {
          ORCA_AGENT_SESSION_ID: cNone.sid,
          CODEX_THREAD_ID: cNone.thread,
          ORCA_CONTEXT_COMPACT_THRESHOLD: 'not-a-number',
        },
      },
    );
    assert.equal(rNone.status, 'MATCH');
    assert.deepEqual(rNone.actual.context, {
      tokens: null,
      compactions: 1,
      compactThreshold: 500_000,
      zone: 'unknown',
      source: 'codex-rollout',
    });
  });

  it('extracts Antigravity transcript context via ANTIGRAVITY_APP_DATA_DIR and agy-sessions fallback without blocking', () => {
    // 1. Direct ANTIGRAVITY_APP_DATA_DIR for self + AGY_CLI_AUTO_COMPACT_OVERRIDE + corrupted lines
    const selfAppDir = path.join(tmpRoot, 'direct-app-data');
    const a1 = makeAgy();
    writeTranscript(selfAppDir, a1.nativeId, [
      '{corrupted-json-line',
      '12345',
      JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', input_tokens: 50_000, cache_read_tokens: 150_000 }),
      JSON.stringify({ type: 'CHECKPOINT', status: 'RUNNING', input_tokens: 999_999 }),
      JSON.stringify({ type: 'CHECKPOINT', status: 'DONE', input_tokens: 999_999 }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', input_tokens: 12_000, cache_read_tokens: 240_000 }),
    ]);
    const res1 = inspectSession(undefined, {
      dbPath,
      platform: 'darwin',
      supportDir: path.join(tmpRoot, 'empty-support'),
      env: {
        ORCA_AGENT_SESSION_ID: a1.sid,
        ANTIGRAVITY_CONVERSATION_ID: a1.nativeId,
        ANTIGRAVITY_APP_DATA_DIR: selfAppDir,
        AGY_CLI_AUTO_COMPACT_OVERRIDE: '400000',
      },
    });
    // tokens = 12_000 + 240_000 = 252_000, compactions = 1, threshold = 400_000 (60%=240k, 80%=320k -> yellow)
    assert.deepEqual(res1.context, {
      tokens: 252_000,
      compactions: 1,
      compactThreshold: 400_000,
      zone: 'yellow',
      source: 'antigravity-transcript',
    });

    // ORCA_CONTEXT_COMPACT_THRESHOLD takes precedence over AGY_CLI_AUTO_COMPACT_OVERRIDE
    const res1Override = inspectSession(undefined, {
      dbPath,
      platform: 'darwin',
      supportDir: path.join(tmpRoot, 'empty-support'),
      env: {
        ORCA_AGENT_SESSION_ID: a1.sid,
        ANTIGRAVITY_CONVERSATION_ID: a1.nativeId,
        ANTIGRAVITY_APP_DATA_DIR: selfAppDir,
        AGY_CLI_AUTO_COMPACT_OVERRIDE: '400000',
        ORCA_CONTEXT_COMPACT_THRESHOLD: '300000',
      },
    });
    // 252_000 >= Math.floor(300_000 * 0.8) = 240_000 -> red
    assert.equal(res1Override.context.compactThreshold, 300_000);
    assert.equal(res1Override.context.zone, 'red');

    // 2. Fallback scan under <orcaSupportDir>/agy-sessions/<hash>/ for non-self inspect
    const supportRoot = path.join(tmpRoot, 'orca-support');
    const a2 = makeAgy({ state: 'settled' });
    writeTranscript(path.join(supportRoot, 'agy-sessions', 'abc123session'), a2.nativeId, [
      JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', input_tokens: 10_000, cache_read_tokens: 180_000 }),
    ]);
    const res2 = inspectSession(a2.sid, {
      dbPath,
      platform: 'darwin',
      env: { ORCA_APP_SUPPORT_DIR: supportRoot },
    });
    assert.deepEqual(res2.context, {
      tokens: 190_000,
      compactions: 0,
      compactThreshold: 500_000,
      zone: 'green',
      source: 'antigravity-transcript',
    });

    // 3. Missing transcript never triggers BLOCK -> returns safe unknown
    const aMissing = makeAgy({ state: 'settled' });
    const resMissing = checkSession(
      { agent: 'antigravity', provider: 'agy-login', model: 'gemini-4-neon', effort: 'xhigh' },
      aMissing.sid,
      {
        dbPath,
        platform: 'darwin',
        supportDir: supportRoot,
        env: {},
      },
    );
    assert.equal(resMissing.status, 'MATCH');
    assert.deepEqual(resMissing.actual.context, {
      tokens: null,
      compactions: null,
      compactThreshold: 500_000,
      zone: 'unknown',
      source: null,
    });

    // 4. Symlink escaping baseDir is rejected safely without blocking
    const outsideFile = path.join(tmpRoot, 'outside-secret.jsonl');
    fs.writeFileSync(
      outsideFile,
      `${JSON.stringify({ type: 'PLANNER_RESPONSE', input_tokens: 490_000, cache_read_tokens: 0 })}\n`,
      'utf8',
    );
    const aSymlink = makeAgy();
    const symlinkBase = path.join(tmpRoot, 'symlink-app-data');
    const linkPath = path.join(symlinkBase, 'brain', aSymlink.nativeId, '.system_generated', 'logs', 'transcript.jsonl');
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    fs.symlinkSync(outsideFile, linkPath);
    const resSymlink = inspectSession(undefined, {
      dbPath,
      platform: 'darwin',
      supportDir: path.join(tmpRoot, 'empty-support'),
      env: {
        ORCA_AGENT_SESSION_ID: aSymlink.sid,
        ANTIGRAVITY_CONVERSATION_ID: aSymlink.nativeId,
        ANTIGRAVITY_APP_DATA_DIR: symlinkBase,
      },
    });
    assert.deepEqual(resSymlink.context, {
      tokens: null,
      compactions: null,
      compactThreshold: 500_000,
      zone: 'unknown',
      source: null,
    });
  });

  it('degrades Claude context telemetry safely to unknown without blocking', () => {
    const sid = uid();
    putRow(sid, {
      provider: 'claude',
      location: { executionHostId: 'local' },
      options: { model: 'chan-a/claude-model', effort: 'xhigh' },
      launchedAccount: { route: 'system', accountId: null },
      providerHandleChain: [{ handle: { provider: 'claude', sessionId: uid() } }],
      lastTurn: { state: 'open' },
    });
    const info = inspectSession(undefined, {
      dbPath,
      platform: 'darwin',
      env: {
        ORCA_AGENT_SESSION_ID: sid,
        AGY_CLI_AUTO_COMPACT_OVERRIDE: '100000',
      },
    });
    assert.deepEqual(info.context, {
      tokens: null,
      compactions: null,
      compactThreshold: 500_000,
      zone: 'unknown',
      source: null,
    });
  });

  it('attaches callerContext to preflight outputs (SEND_NEW, EXPLICIT_LAUNCH, HOT_RESUME, WORKER_START)', () => {
    const fx = makePreflightFixture();
    try {
      const now = 1_800_000_000_000;
      const self = fx.makeAgySession({ at: now });
      const transcriptPath = path.join(
        fx.root,
        'agy-sessions',
        'caller-hash',
        'brain',
        self.nativeId,
        '.system_generated',
        'logs',
        'transcript.jsonl',
      );
      fs.mkdirSync(path.dirname(transcriptPath), { recursive: true });
      fs.writeFileSync(
        transcriptPath,
        `${[
          JSON.stringify({ type: 'CHECKPOINT', status: 'DONE' }),
          JSON.stringify({ type: 'PLANNER_RESPONSE', input_tokens: 20_000, cache_read_tokens: 340_000 }),
        ].join('\n')}\n`,
        'utf8',
      );

      const archFolderId = uid();
      const feFolderId = uid();
      const feWorkspace = `folder:${feFolderId}`;
      fx.putBots([
        {
          id: uid(),
          name: '架构师',
          agent: 'antigravity',
          paused: false,
          folderWorkspaceId: archFolderId,
          launch: { model: 'gemini-4-neon', options: { effort: 'xhigh' } },
        },
        {
          id: uid(),
          name: '前端工程师',
          agent: 'antigravity',
          paused: false,
          folderWorkspaceId: feFolderId,
          launch: { model: 'gemini-4-neon', options: { effort: 'xhigh' } },
        },
      ]);

      const accounts = defaultAccounts();
      const baseOpts = {
        platform: 'darwin',
        dbPath: fx.sessionDbPath,
        profileDbPath: fx.profileDbPath,
        supportDir: fx.root,
        now,
        env: { ORCA_AGENT_SESSION_ID: self.sid, ANTIGRAVITY_CONVERSATION_ID: self.nativeId },
        getAccountState: () => accounts,
      };
      const expectedCallerCtx = {
        tokens: 360_000,
        compactions: 1,
        compactThreshold: 500_000,
        zone: 'yellow',
        source: 'antigravity-transcript',
      };

      // SEND_NEW
      const resNew = preflightDispatch({ targetBot: '架构师' }, baseOpts);
      assert.equal(resNew.action, 'SEND_NEW');
      assert.deepEqual(resNew.callerContext, expectedCallerCtx);

      // EXPLICIT_LAUNCH
      const resExplicit = preflightDispatch({ targetBot: '架构师', effort: 'high' }, baseOpts);
      assert.equal(resExplicit.action, 'EXPLICIT_LAUNCH');
      assert.deepEqual(resExplicit.callerContext, expectedCallerCtx);

      // HOT_RESUME
      const hotCand = fx.makeAgySession({ state: 'settled', at: now - 120_000, workspaceId: feWorkspace });
      const resHot = preflightDispatch({ targetBot: '前端工程师', session: hotCand.sid }, baseOpts);
      assert.equal(resHot.action, 'HOT_RESUME');
      assert.deepEqual(resHot.callerContext, expectedCallerCtx);

      // WORKER_START (inherited caller)
      const resWorker = preflightDispatch({ targetWorker: true }, baseOpts);
      assert.equal(resWorker.action, 'WORKER_START');
      assert.deepEqual(resWorker.callerContext, expectedCallerCtx);

      // WORKER_START (explicit all 4 fields without caller env -> safe unknown, never blocks)
      const resWorkerNoCaller = preflightDispatch(
        { targetWorker: true, agent: 'antigravity', provider: 'agy-login', model: 'gemini-4-neon', effort: 'xhigh' },
        { ...baseOpts, env: {} },
      );
      assert.equal(resWorkerNoCaller.action, 'WORKER_START');
      assert.deepEqual(resWorkerNoCaller.callerContext, {
        tokens: null,
        compactions: null,
        compactThreshold: 500_000,
        zone: 'unknown',
        source: null,
      });
    } finally {
      fx.cleanup();
    }
  });
});
