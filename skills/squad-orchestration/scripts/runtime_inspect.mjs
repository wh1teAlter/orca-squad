#!/usr/bin/env node
/**
 * Read-only local Orca runtime configuration inspector (codex / antigravity / claude).
 * Requires Node.js 22.5+ (Node 24 recommended) with built-in node:sqlite.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

export const FIELDS = ['agent', 'provider', 'model', 'effort'];
const UNRESOLVED = new Set(['', 'default', 'inherit', 'auto', 'unknown', 'null', 'none']);
const ANTIGRAVITY_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const CODEX_META_KINDS = new Set(['session_meta', 'turn_context']);
const CODEX_EVENT_KINDS = new Set(['task_started', 'task_complete', 'turn_aborted']);
const CODEX_SOURCES = new Set(['cli', 'vscode', 'exec']);
const GROUP_SESSION_PREFIX = 'bot-group-member-';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const NON_PRINTABLE_OR_WS_RE = /[\s\p{C}]/u;
const JSON_NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const MAX_JSON_DEPTH = 512;

export class Block extends Error {
  constructor(message) {
    super(message);
    this.name = 'Block';
  }
}

function requireCond(ok, message) {
  if (!ok) {
    throw new Block(message);
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function ident(value) {
  requireCond(
    typeof value === 'string' && UUID_RE.test(value) && value !== NIL_UUID,
    'Invalid UUID identity',
  );
  return value;
}

export function isGroupSession(value) {
  return typeof value === 'string' && value.startsWith(GROUP_SESSION_PREFIX);
}

export function sessionIdent(value) {
  requireCond(typeof value === 'string', 'Invalid UUID identity');
  if (value.startsWith(GROUP_SESSION_PREFIX)) {
    ident(value.slice(GROUP_SESSION_PREFIX.length));
    return value;
  }
  return ident(value);
}

export function pinned(value, key) {
  requireCond(
    typeof value === 'string'
      && value.length > 0
      && !NON_PRINTABLE_OR_WS_RE.test(value)
      && value.split('/').every((part) => !UNRESOLVED.has(part.toLowerCase())),
    `Unresolved or invalid ${key}`,
  );
  return value;
}

/**
 * RFC 8259 strict JSON parser that rejects duplicate object keys (including unicode-escaped duplicates).
 */
export function loadsStrict(raw) {
  if (typeof raw !== 'string') {
    throw new TypeError('JSON input must be a string');
  }
  const len = raw.length;
  let pos = 0;

  function skipWs() {
    while (pos < len) {
      const code = raw.charCodeAt(pos);
      if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
        pos += 1;
      } else {
        break;
      }
    }
  }

  function parseString() {
    if (raw.charCodeAt(pos) !== 0x22) {
      throw new SyntaxError(`Expected string at position ${pos}`);
    }
    const start = pos;
    pos += 1;
    while (pos < len) {
      const ch = raw.charCodeAt(pos);
      if (ch === 0x22) {
        pos += 1;
        return JSON.parse(raw.slice(start, pos));
      }
      if (ch === 0x5c) {
        pos += 2;
      } else {
        pos += 1;
      }
    }
    throw new SyntaxError('Unterminated JSON string');
  }

  function parseNumber() {
    JSON_NUMBER_RE.lastIndex = pos;
    const match = JSON_NUMBER_RE.exec(raw);
    if (!match) {
      throw new SyntaxError(`Invalid JSON number at position ${pos}`);
    }
    pos = JSON_NUMBER_RE.lastIndex;
    return JSON.parse(match[0]);
  }

  function parseObject(depth) {
    if (depth > MAX_JSON_DEPTH) {
      throw new RangeError('JSON nesting depth exceeded');
    }
    pos += 1; // '{'
    skipWs();
    const obj = {};
    if (pos < len && raw.charCodeAt(pos) === 0x7d) {
      pos += 1;
      return obj;
    }
    const seen = new Set();
    while (pos < len) {
      skipWs();
      const key = parseString();
      if (seen.has(key)) {
        throw new Block(`Duplicate JSON key: ${key}`);
      }
      seen.add(key);
      skipWs();
      if (pos >= len || raw.charCodeAt(pos) !== 0x3a) {
        throw new SyntaxError(`Expected ':' at position ${pos}`);
      }
      pos += 1;
      const val = parseValue(depth + 1);
      Object.defineProperty(obj, key, {
        value: val,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      skipWs();
      if (pos < len && raw.charCodeAt(pos) === 0x2c) {
        pos += 1;
        continue;
      }
      if (pos < len && raw.charCodeAt(pos) === 0x7d) {
        pos += 1;
        return obj;
      }
      throw new SyntaxError(`Expected ',' or '}' at position ${pos}`);
    }
    throw new SyntaxError('Unterminated JSON object');
  }

  function parseArray(depth) {
    if (depth > MAX_JSON_DEPTH) {
      throw new RangeError('JSON nesting depth exceeded');
    }
    pos += 1; // '['
    skipWs();
    const arr = [];
    if (pos < len && raw.charCodeAt(pos) === 0x5d) {
      pos += 1;
      return arr;
    }
    while (pos < len) {
      arr.push(parseValue(depth + 1));
      skipWs();
      if (pos < len && raw.charCodeAt(pos) === 0x2c) {
        pos += 1;
        continue;
      }
      if (pos < len && raw.charCodeAt(pos) === 0x5d) {
        pos += 1;
        return arr;
      }
      throw new SyntaxError(`Expected ',' or ']' at position ${pos}`);
    }
    throw new SyntaxError('Unterminated JSON array');
  }

  function parseValue(depth) {
    skipWs();
    if (pos >= len) {
      throw new SyntaxError('Unexpected end of JSON input');
    }
    const ch = raw.charCodeAt(pos);
    if (ch === 0x7b) return parseObject(depth);
    if (ch === 0x5b) return parseArray(depth);
    if (ch === 0x22) return parseString();
    if (ch === 0x74 && raw.startsWith('true', pos)) {
      pos += 4;
      return true;
    }
    if (ch === 0x66 && raw.startsWith('false', pos)) {
      pos += 5;
      return false;
    }
    if (ch === 0x6e && raw.startsWith('null', pos)) {
      pos += 4;
      return null;
    }
    if (ch === 0x2d || (ch >= 0x30 && ch <= 0x39)) {
      return parseNumber();
    }
    throw new SyntaxError(`Unexpected token at position ${pos}`);
  }

  const value = parseValue(0);
  skipWs();
  if (pos !== len) {
    throw new SyntaxError(`Unexpected trailing data at position ${pos}`);
  }
  return value;
}

function expandHome(rawPath) {
  if (typeof rawPath !== 'string') return '';
  if (rawPath === '~') return os.homedir();
  if (rawPath.startsWith('~/')) return path.join(os.homedir(), rawPath.slice(2));
  return rawPath;
}

export function databasePath(env = process.env) {
  if (Object.prototype.hasOwnProperty.call(env, 'ORCA_AGENT_SESSION_DB') && env.ORCA_AGENT_SESSION_DB !== undefined) {
    return expandHome(env.ORCA_AGENT_SESSION_DB);
  }
  return path.join(os.homedir(), 'Library/Application Support/orca/agent-session-domain.db');
}

function channelRequiredProviders(env = process.env) {
  const raw = env.ORCA_CHANNEL_REQUIRED_PROVIDERS || '';
  const out = new Set();
  for (const item of raw.split(',')) {
    const trimmed = item.trim().toLowerCase();
    if (trimmed) out.add(trimmed);
  }
  return out;
}

function checkCodexSource(source) {
  if (isPlainObject(source)) {
    const keys = Object.keys(source);
    requireCond(keys.length === 1 && keys[0] === 'subagent', 'Unknown Codex source');
    const child = source.subagent;
    const childKeys = isPlainObject(child) ? Object.keys(child) : [];
    requireCond(childKeys.length === 1 && childKeys[0] === 'thread_spawn', 'Unknown Codex child source');
    const spawn = child.thread_spawn;
    requireCond(isPlainObject(spawn), 'Invalid Codex child metadata');
    ident(spawn.parent_thread_id);
  } else {
    requireCond(typeof source === 'string' && CODEX_SOURCES.has(source), 'Unknown Codex source');
  }
  return source;
}

function readCodexRollout(rolloutPath, thread, env) {
  let meta = null;
  let currentTurn = null;
  let endKind = null;
  const seenTurns = new Set();
  let contexts = [];

  const text = fs.readFileSync(rolloutPath, 'utf8');
  for (const rawLine of text.split('\n')) {
    if (!rawLine.trim()) continue;
    const probe = JSON.parse(rawLine);
    requireCond(isPlainObject(probe), 'Malformed rollout line');
    const top = probe.type;
    const payload = probe.payload;
    if (typeof top === 'string' && CODEX_EVENT_KINDS.has(top)) {
      throw new Block(`Unsupported top-level runtime event: ${top}`);
    }
    let kind;
    let data;
    if (top === 'event_msg') {
      const evt = isPlainObject(payload) ? payload.type : undefined;
      if (typeof evt !== 'string' || !CODEX_EVENT_KINDS.has(evt)) {
        continue;
      }
      const entry = loadsStrict(rawLine);
      requireCond(isPlainObject(entry.payload), 'Malformed rollout payload');
      kind = entry.payload.type;
      data = entry.payload;
    } else if (typeof top === 'string' && CODEX_META_KINDS.has(top)) {
      const entry = loadsStrict(rawLine);
      kind = entry.type;
      data = entry.payload;
    } else {
      continue;
    }

    requireCond(isPlainObject(data), 'Malformed rollout payload');
    if (kind === 'session_meta') {
      const candidate = [
        ident(data.id),
        pinned(data.model_provider, 'provider'),
        checkCodexSource(data.source),
      ];
      requireCond(meta === null || isDeepStrictEqual(meta, candidate), 'Conflicting session metadata');
      meta = candidate;
      continue;
    }

    const turn = ident(data.turn_id);
    if (kind === 'task_started') {
      requireCond(!seenTurns.has(turn), 'Repeated turn ID');
      seenTurns.add(turn);
      currentTurn = turn;
      endKind = null;
      contexts = [];
      continue;
    }

    requireCond(turn === currentTurn, 'Unattributed turn evidence');
    requireCond(endKind === null, 'Evidence after turn end');
    if (kind === 'turn_context') {
      const ctx = {};
      for (const k of ['model', 'effort', 'model_provider']) {
        if (Object.prototype.hasOwnProperty.call(data, k)) {
          ctx[k] = data[k];
        }
      }
      contexts.push(ctx);
    } else {
      endKind = kind;
    }
  }

  requireCond(meta !== null && currentTurn !== null && contexts.length > 0, 'Incomplete Codex turn evidence');
  requireCond(meta[0] === thread, 'Rollout thread mismatch');
  requireCond(endKind !== 'turn_aborted', 'Codex turn aborted');

  const provider = meta[1];
  const model = pinned(contexts[0].model, 'model');
  const effort = pinned(contexts[0].effort, 'effort');
  requireCond(
    !channelRequiredProviders(env).has(provider.toLowerCase()) || model.includes('/'),
    'Missing required channel prefix',
  );
  for (const ctx of contexts) {
    const ctxProvider = Object.prototype.hasOwnProperty.call(ctx, 'model_provider')
      ? ctx.model_provider
      : provider;
    requireCond(
      ctx.model === model && ctx.effort === effort && ctxProvider === provider,
      'Conflicting Codex turn configuration',
    );
  }
  return {
    provider,
    model,
    effort,
    thread,
    turn: currentTurn,
    active: endKind === null,
  };
}

function inspectCodex(rec, sid, isSelf, env) {
  const chain = Array.isArray(rec.providerHandleChain) ? rec.providerHandleChain : [];
  requireCond(chain.length > 0 && isPlainObject(chain[chain.length - 1]), 'Missing Codex handle');
  const link = chain[chain.length - 1];
  const handle = isPlainObject(link.handle) ? link.handle : {};
  requireCond(handle.provider === 'codex', 'Mismatched Codex native handle');
  const thread = ident(handle.threadId);
  if (isSelf && env.CODEX_THREAD_ID) {
    requireCond(ident(env.CODEX_THREAD_ID) === thread, 'Current Codex thread mismatch');
  }
  const suffix = link.codexRolloutSuffix;
  requireCond(typeof suffix === 'string' && suffix.length > 0 && !path.isAbsolute(suffix), 'Missing Codex rollout suffix');
  const acctHomeObj = isPlainObject(rec.accountHome) ? rec.accountHome : {};
  const acctHome = acctHomeObj.path;
  requireCond(
    acctHome === undefined || acctHome === null || (typeof acctHome === 'string' && path.isAbsolute(acctHome)),
    'Invalid account home',
  );
  const rawRoot = path.join(acctHome ?? path.join(os.homedir(), '.codex'), 'sessions');
  requireCond(fs.existsSync(rawRoot), 'Invalid rollout path');
  const root = fs.realpathSync(rawRoot);
  const candidate = path.resolve(root, suffix);
  requireCond(fs.existsSync(candidate), 'Invalid rollout path');
  const resolved = fs.realpathSync(candidate);
  const rel = path.relative(root, resolved);
  const isInside = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  requireCond(
    isInside && path.basename(resolved).endsWith(`-${thread}.jsonl`) && fs.statSync(resolved).isFile(),
    'Invalid rollout path',
  );
  const info = readCodexRollout(resolved, thread, env);
  const opts = isPlainObject(rec.options) ? rec.options : {};
  requireCond(
    opts.model === info.model && opts.effort === info.effort,
    'Orca options differ from Codex turn',
  );
  if (isSelf) {
    requireCond(info.active, 'Current Codex turn ended');
  }
  return { agent: 'codex', session: sid, ...info };
}

function splitCompoundModel(rawCompound, effortErrorMessage) {
  const dash = rawCompound.lastIndexOf('-');
  const base = dash > 0 ? rawCompound.slice(0, dash) : '';
  const suffix = dash > 0 ? rawCompound.slice(dash + 1) : '';
  requireCond(dash > 0 && base.length > 0 && ANTIGRAVITY_EFFORTS.has(suffix), effortErrorMessage);
  return {
    model: pinned(base, 'model'),
    effort: pinned(suffix, 'effort'),
  };
}

function inspectAntigravity(rec, sid, isSelf, env) {
  const opts = isPlainObject(rec.options) ? rec.options : {};
  const chain = Array.isArray(rec.providerHandleChain) ? rec.providerHandleChain : [];
  requireCond(chain.length > 0 && isPlainObject(chain[chain.length - 1]), 'Missing Antigravity handle');
  const handle = isPlainObject(chain[chain.length - 1].handle) ? chain[chain.length - 1].handle : {};
  requireCond(handle.agent === 'antigravity', 'Mismatched Antigravity handle');
  const nativeId = ident(handle.nativeId);
  if (isSelf && env.ANTIGRAVITY_CONVERSATION_ID) {
    requireCond(ident(env.ANTIGRAVITY_CONVERSATION_ID) === nativeId, 'Current Antigravity conversation mismatch');
  }
  const rawCursor = handle.resumeCursor;
  requireCond(
    rawCursor === undefined || rawCursor === null || typeof rawCursor === 'string',
    'Invalid Antigravity resumeCursor',
  );
  const cursor = typeof rawCursor === 'string' ? loadsStrict(rawCursor) : {};
  requireCond(isPlainObject(cursor), 'Invalid Antigravity resumeCursor');

  let model;
  let effort;
  const optModelMissing = opts.model === undefined || opts.model === null;
  const optEffortMissing = opts.effort === undefined || opts.effort === null;

  if (optModelMissing) {
    // Only shared group chats may resolve model from resumeCursor.model, and ONLY when
    // options.effort is explicitly pinned and matches the cursor model's effort suffix verbatim.
    requireCond(isGroupSession(sid), 'Unresolved or invalid model');
    const expectedEffort = pinned(opts.effort, 'effort');
    const cmodel = pinned(cursor.model, 'cursor model');
    const parsed = splitCompoundModel(cmodel, 'Antigravity cursor model differs from Orca options');
    requireCond(parsed.effort === expectedEffort, 'Antigravity cursor model differs from Orca options');
    model = parsed.model;
    effort = expectedEffort;
  } else if (optEffortMissing) {
    const rawModel = pinned(opts.model, 'model');
    const parsed = splitCompoundModel(rawModel, 'Unresolved or invalid effort');
    model = parsed.model;
    effort = parsed.effort;
    const cmodel = pinned(cursor.model, 'cursor model');
    requireCond(cmodel === `${model}-${effort}`, 'Antigravity cursor model differs from Orca options');
  } else {
    model = pinned(opts.model, 'model');
    effort = pinned(opts.effort, 'effort');
    if (cursor.model !== undefined && cursor.model !== null) {
      const cmodel = pinned(cursor.model, 'cursor model');
      requireCond(
        cmodel === model || cmodel === `${model}-${effort}`,
        'Antigravity cursor model differs from Orca options',
      );
    }
  }

  const acct = isPlainObject(rec.launchedAccount) ? rec.launchedAccount : {};
  const provider = pinned(cursor.auth || acct.accountId, 'provider');
  const turnState = isPlainObject(rec.lastTurn) ? rec.lastTurn.state : undefined;
  const active = turnState === 'open';
  if (isSelf && turnState !== undefined && turnState !== null) {
    requireCond(active, 'Current Antigravity turn ended');
  }
  return {
    agent: 'antigravity',
    provider,
    model,
    effort,
    session: sid,
    nativeId,
    active,
  };
}

function inspectClaude(rec, sid, isSelf) {
  const opts = isPlainObject(rec.options) ? rec.options : {};
  const model = pinned(opts.model, 'model');
  const effort = pinned(opts.effort, 'effort');
  const chain = Array.isArray(rec.providerHandleChain) ? rec.providerHandleChain : [];
  requireCond(chain.length > 0 && isPlainObject(chain[chain.length - 1]), 'Missing Claude handle');
  const handle = isPlainObject(chain[chain.length - 1].handle) ? chain[chain.length - 1].handle : {};
  requireCond(handle.provider === 'claude', 'Mismatched Claude handle');
  const nativeId = ident(handle.sessionId);
  const acct = isPlainObject(rec.launchedAccount) ? rec.launchedAccount : {};
  const provider = pinned(acct.accountId || acct.route, 'provider');
  const turnState = isPlainObject(rec.lastTurn) ? rec.lastTurn.state : undefined;
  const active = turnState === 'open';
  if (isSelf && turnState !== undefined && turnState !== null) {
    requireCond(active, 'Current Claude turn ended');
  }
  return {
    agent: 'claude',
    provider,
    model,
    effort,
    session: sid,
    nativeId,
    active,
  };
}

const ADAPTERS = {
  codex: inspectCodex,
  antigravity: inspectAntigravity,
  claude: inspectClaude,
};

function validEpochMs(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function inspectSession(sid = undefined, options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const now = options.now ?? Date.now();
  const dbPath = options.dbPath ?? databasePath(env);

  requireCond(platform === 'darwin', 'Only local macOS Orca is supported');
  requireCond(path.isAbsolute(dbPath), 'Database path must be absolute');

  const envSid = env.ORCA_AGENT_SESSION_ID;
  const isSelf = sid === undefined || sid === null || (envSid !== undefined && sid === envSid);
  const target = sessionIdent(sid !== undefined && sid !== null ? sid : envSid);

  let row;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 2000');
    row = db.prepare('SELECT record_json FROM agent_session_records WHERE session_id = ?').get(target);
  } finally {
    db.close();
  }

  requireCond(Boolean(row) && typeof row.record_json === 'string', 'Orca session not found');
  const rec = loadsStrict(row.record_json);
  requireCond(isPlainObject(rec), 'Malformed Orca session record');

  const location = isPlainObject(rec.location) ? rec.location : {};
  requireCond(location.executionHostId === 'local', 'Remote host is not supported');

  const agent = rec.provider;
  const adapter = typeof agent === 'string' && Object.prototype.hasOwnProperty.call(ADAPTERS, agent)
    ? ADAPTERS[agent]
    : undefined;
  requireCond(adapter !== undefined, `Unsupported agent adapter: ${agent}`);

  const info = adapter(rec, target, isSelf, env);
  const lastTurnAt = validEpochMs(isPlainObject(rec.lastTurn) ? rec.lastTurn.at : undefined)
    ?? validEpochMs(rec.updatedAt);
  const idleSeconds = info.active
    ? 0
    : (lastTurnAt !== null ? Math.max(0, Math.floor((now - lastTurnAt) / 1000)) : null);

  return {
    ...info,
    idleSeconds,
    lastTurnAt,
  };
}

export function checkSession(expected, sid = undefined, options = {}) {
  const actual = inspectSession(sid, options);
  for (const key of FIELDS) {
    const want = pinned(expected?.[key], `expected ${key}`);
    if (actual[key] !== want) {
      throw new Block(`${key} mismatch (expected ${want}, actual ${actual[key]})`);
    }
  }
  return { status: 'MATCH', actual };
}

function usage() {
  return [
    'Usage:',
    '  runtime_inspect.mjs inspect [--session <session_id>]',
    '  runtime_inspect.mjs check --agent <agent> --provider <provider> --model <model> --effort <effort> [--session <session_id>]',
  ].join('\n');
}

function main(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
    if (argv.length === 0) {
      console.error(usage());
      process.exit(2);
    }
    console.log(usage());
    return;
  }

  const action = argv[0];
  if (action !== 'inspect' && action !== 'check') {
    console.error(`Unknown action: ${action}\n${usage()}`);
    process.exit(2);
  }

  let parsed;
  try {
    const cliOptions = action === 'inspect'
      ? {
          session: { type: 'string' },
          help: { type: 'boolean', short: 'h' },
        }
      : {
          agent: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          effort: { type: 'string' },
          session: { type: 'string' },
          help: { type: 'boolean', short: 'h' },
        };
    parsed = parseArgs({ args: argv.slice(1), options: cliOptions, allowPositionals: false, strict: true });
  } catch (err) {
    console.error(`${err.message}\n${usage()}`);
    process.exit(2);
  }

  if (parsed.values.help) {
    console.log(usage());
    return;
  }

  if (action === 'inspect') {
    const out = inspectSession(parsed.values.session);
    console.log(JSON.stringify(out));
    return;
  }

  const missing = FIELDS.filter((k) => parsed.values[k] === undefined);
  if (missing.length > 0) {
    console.error(`Missing required options: ${missing.map((k) => `--${k}`).join(', ')}\n${usage()}`);
    process.exit(2);
  }
  const expected = Object.fromEntries(FIELDS.map((k) => [k, parsed.values[k]]));
  const out = checkSession(expected, parsed.values.session);
  console.log(JSON.stringify(out));
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
  try {
    main();
  } catch (err) {
    if (err instanceof Block) {
      console.error(`BLOCK: ${err.message}`);
      process.exit(1);
    }
    const name = err && typeof err === 'object' && err.name ? err.name : 'Error';
    console.error(`BLOCK: incomplete runtime evidence (${name})`);
    process.exit(1);
  }
}
