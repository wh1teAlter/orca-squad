#!/usr/bin/env node
/**
 * Read-only local Orca runtime configuration inspector (codex / antigravity / claude).
 * Requires Node.js 22.5+ (Node 24 recommended) with built-in node:sqlite.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

export const FIELDS = ['agent', 'provider', 'model', 'effort'];
export const DEFAULT_HOT_RESUME_MAX_IDLE_SECONDS = 2700;
export const DEFAULT_CONTEXT_COMPACT_THRESHOLD = 500_000;
const UNRESOLVED = new Set(['', 'default', 'inherit', 'auto', 'unknown', 'null', 'none']);
const ANTIGRAVITY_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const SUPPORTED_AGENTS = new Set(['codex', 'antigravity', 'claude']);
const SAFE_PROFILE_ID_RE = /^[A-Za-z0-9._-]+$/;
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

function parsePositiveInt(raw) {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function resolveCompactThreshold(agent, env = process.env) {
  const fromOrca = parsePositiveInt(env?.ORCA_CONTEXT_COMPACT_THRESHOLD);
  if (fromOrca !== null) return fromOrca;
  if (agent === 'antigravity') {
    const fromAgy = parsePositiveInt(env?.AGY_CLI_AUTO_COMPACT_OVERRIDE);
    if (fromAgy !== null) return fromAgy;
  }
  return DEFAULT_CONTEXT_COMPACT_THRESHOLD;
}

export function classifyContextZone(
  tokens,
  compactions,
  compactThreshold = DEFAULT_CONTEXT_COMPACT_THRESHOLD,
) {
  if (
    typeof tokens !== 'number'
    || !Number.isFinite(tokens)
    || tokens < 0
    || typeof compactions !== 'number'
    || !Number.isInteger(compactions)
    || compactions < 0
    || typeof compactThreshold !== 'number'
    || !Number.isFinite(compactThreshold)
    || compactThreshold <= 0
  ) {
    return 'unknown';
  }
  if (compactions >= 2) return 'red';
  if (compactions === 1) {
    if (tokens >= Math.floor(compactThreshold * 0.8)) return 'red';
    if (tokens >= Math.floor(compactThreshold * 0.6)) return 'yellow';
    return 'green';
  }
  return 'green';
}

function unknownContextTelemetry(compactThreshold) {
  return {
    tokens: null,
    compactions: null,
    compactThreshold,
    zone: 'unknown',
    source: null,
  };
}

function buildContextTelemetry(tokens, compactions, compactThreshold, source) {
  const safeTokens = typeof tokens === 'number' && Number.isFinite(tokens) && tokens >= 0
    ? Math.round(tokens)
    : null;
  const safeCompactions = typeof compactions === 'number' && Number.isInteger(compactions) && compactions >= 0
    ? compactions
    : null;
  return {
    tokens: safeTokens,
    compactions: safeCompactions,
    compactThreshold,
    zone: classifyContextZone(safeTokens, safeCompactions, compactThreshold),
    source: source ?? null,
  };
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

export function orcaSupportDir(env = process.env) {
  if (Object.prototype.hasOwnProperty.call(env, 'ORCA_APP_SUPPORT_DIR') && env.ORCA_APP_SUPPORT_DIR !== undefined) {
    return expandHome(env.ORCA_APP_SUPPORT_DIR);
  }
  return path.join(os.homedir(), 'Library/Application Support/orca');
}

export function databasePath(env = process.env) {
  if (Object.prototype.hasOwnProperty.call(env, 'ORCA_AGENT_SESSION_DB') && env.ORCA_AGENT_SESSION_DB !== undefined) {
    return expandHome(env.ORCA_AGENT_SESSION_DB);
  }
  return path.join(orcaSupportDir(env), 'agent-session-domain.db');
}

export function profileDatabasePath(env = process.env) {
  if (Object.prototype.hasOwnProperty.call(env, 'ORCA_PROFILE_STATE_DB') && env.ORCA_PROFILE_STATE_DB !== undefined) {
    return expandHome(env.ORCA_PROFILE_STATE_DB);
  }
  const supportDir = orcaSupportDir(env);
  const indexPath = path.join(supportDir, 'orca-profile-index.json');
  requireCond(fs.existsSync(indexPath), 'Orca profile index not found');
  const index = loadsStrict(fs.readFileSync(indexPath, 'utf8'));
  requireCond(isPlainObject(index), 'Malformed Orca profile index');
  const activeId = index.activeProfileId;
  requireCond(
    typeof activeId === 'string' && SAFE_PROFILE_ID_RE.test(activeId) && activeId !== '.' && activeId !== '..',
    'Invalid active Orca profile ID',
  );
  return path.join(supportDir, 'profiles', activeId, 'profile-state.db');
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
  let compactions = 0;
  let lastInputTokens = null;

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
    if (top === 'compacted') {
      compactions += 1;
      continue;
    }
    let kind;
    let data;
    if (top === 'event_msg') {
      const evt = isPlainObject(payload) ? payload.type : undefined;
      if (evt === 'context_compacted') {
        compactions += 1;
        continue;
      }
      if (evt === 'token_count') {
        const lastUsage = isPlainObject(payload?.info) && isPlainObject(payload.info.last_token_usage)
          ? payload.info.last_token_usage
          : null;
        const inp = lastUsage ? lastUsage.input_tokens : undefined;
        if (typeof inp === 'number' && Number.isSafeInteger(inp) && inp >= 0) {
          lastInputTokens = inp;
        }
        continue;
      }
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
  const compactThreshold = resolveCompactThreshold('codex', env);
  const context = buildContextTelemetry(lastInputTokens, compactions, compactThreshold, 'codex-rollout');
  return {
    provider,
    model,
    effort,
    thread,
    turn: currentTurn,
    active: endKind === null,
    context,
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

function safeTranscriptFile(baseDir, nativeId) {
  if (typeof baseDir !== 'string' || !path.isAbsolute(baseDir)) {
    return null;
  }
  try {
    const realBase = fs.realpathSync(baseDir);
    const candidate = path.resolve(realBase, 'brain', nativeId, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(candidate)) return null;
    const resolved = fs.realpathSync(candidate);
    const rel = path.relative(realBase, resolved);
    const inside = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    if (!inside) return null;
    if (!fs.statSync(resolved).isFile()) return null;
    return resolved;
  } catch {
    return null;
  }
}

function locateAntigravityTranscript(nativeId, isSelf, env, supportDir) {
  if (isSelf && typeof env?.ANTIGRAVITY_APP_DATA_DIR === 'string' && path.isAbsolute(env.ANTIGRAVITY_APP_DATA_DIR)) {
    const direct = safeTranscriptFile(env.ANTIGRAVITY_APP_DATA_DIR, nativeId);
    if (direct !== null) return direct;
  }
  const baseSupport = supportDir ?? orcaSupportDir(env);
  if (typeof baseSupport !== 'string' || !path.isAbsolute(baseSupport)) {
    return null;
  }
  const agyRoot = path.join(baseSupport, 'agy-sessions');
  try {
    const realRoot = fs.realpathSync(agyRoot);
    if (!fs.statSync(realRoot).isDirectory()) return null;
    const entries = fs.readdirSync(realRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const name of entries) {
      const found = safeTranscriptFile(path.join(realRoot, name), nativeId);
      if (found !== null) {
        const relRoot = path.relative(realRoot, found);
        if (relRoot !== '' && !relRoot.startsWith('..') && !path.isAbsolute(relRoot)) {
          return found;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

function readAntigravityContext(nativeId, isSelf, env, supportDir) {
  const compactThreshold = resolveCompactThreshold('antigravity', env);
  const transcriptPath = locateAntigravityTranscript(nativeId, isSelf, env, supportDir);
  if (transcriptPath === null) {
    return unknownContextTelemetry(compactThreshold);
  }
  try {
    const text = fs.readFileSync(transcriptPath, 'utf8');
    let compactions = 0;
    let lastTokens = null;
    for (const rawLine of text.split('\n')) {
      if (!rawLine.trim()) continue;
      let entry;
      try {
        entry = JSON.parse(rawLine);
      } catch {
        continue;
      }
      if (!isPlainObject(entry)) continue;
      if (entry.type === 'CHECKPOINT') {
        if (entry.status === 'DONE') {
          compactions += 1;
        }
        continue;
      }
      if (
        typeof entry.input_tokens === 'number'
        && Number.isFinite(entry.input_tokens)
        && entry.input_tokens >= 0
      ) {
        const cacheRead = typeof entry.cache_read_tokens === 'number'
          && Number.isFinite(entry.cache_read_tokens)
          && entry.cache_read_tokens >= 0
          ? entry.cache_read_tokens
          : 0;
        lastTokens = Math.round(entry.input_tokens + cacheRead);
      }
    }
    return buildContextTelemetry(lastTokens, compactions, compactThreshold, 'antigravity-transcript');
  } catch {
    return unknownContextTelemetry(compactThreshold);
  }
}

function inspectAntigravity(rec, sid, isSelf, env, supportDir) {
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
    context: readAntigravityContext(nativeId, isSelf, env, supportDir),
  };
}

function inspectClaude(rec, sid, isSelf, env) {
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
    context: unknownContextTelemetry(resolveCompactThreshold('claude', env)),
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

function readSessionRecord(target, dbPath) {
  requireCond(path.isAbsolute(dbPath), 'Database path must be absolute');
  let row;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 2000');
    row = db.prepare('SELECT record_json FROM agent_session_records WHERE session_id = ?').get(target);
  } finally {
    db.close();
  }
  if (!row || typeof row.record_json !== 'string') {
    return null;
  }
  const rec = loadsStrict(row.record_json);
  requireCond(isPlainObject(rec), 'Malformed Orca session record');
  return rec;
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

  const rec = readSessionRecord(target, dbPath);
  requireCond(rec !== null, 'Orca session not found');

  const location = isPlainObject(rec.location) ? rec.location : {};
  requireCond(location.executionHostId === 'local', 'Remote host is not supported');

  const agent = rec.provider;
  const adapter = typeof agent === 'string' && Object.prototype.hasOwnProperty.call(ADAPTERS, agent)
    ? ADAPTERS[agent]
    : undefined;
  requireCond(adapter !== undefined, `Unsupported agent adapter: ${agent}`);

  const supportDir = options.supportDir ?? orcaSupportDir(env);
  const info = adapter(rec, target, isSelf, env, supportDir);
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

function parseTomlStringValue(raw) {
  const s = raw.trim();
  if (s.startsWith('"')) {
    let i = 1;
    while (i < s.length) {
      const ch = s.charCodeAt(i);
      if (ch === 0x5c) {
        i += 2;
        continue;
      }
      if (ch === 0x22) {
        const rest = s.slice(i + 1).trim();
        requireCond(rest === '' || rest.startsWith('#'), 'Malformed TOML model_provider value');
        return JSON.parse(s.slice(0, i + 1));
      }
      i += 1;
    }
    throw new Block('Unterminated TOML model_provider string');
  }
  if (s.startsWith('\'')) {
    const end = s.indexOf('\'', 1);
    requireCond(end > 0, 'Unterminated TOML model_provider string');
    const rest = s.slice(end + 1).trim();
    requireCond(rest === '' || rest.startsWith('#'), 'Malformed TOML model_provider value');
    return s.slice(1, end);
  }
  throw new Block('Invalid TOML model_provider syntax');
}

export function readCodexConfigProvider(codexHome) {
  const cfgPath = path.join(codexHome, 'config.toml');
  if (!fs.existsSync(cfgPath)) {
    return 'openai';
  }
  const text = fs.readFileSync(cfgPath, 'utf8');
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    // Top-level keys only: stop at the first [table] section.
    if (line.startsWith('[')) break;
    const match = /^model_provider\s*=\s*(.+)$/.exec(line);
    if (match) {
      return pinned(parseTomlStringValue(match[1]), 'codex model_provider');
    }
  }
  return 'openai';
}

function readOrcaAccounts(env = process.env) {
  const cmd = env.ORCA_CLI_COMMAND || 'orca';
  let stdout;
  try {
    stdout = execFileSync(cmd, ['account', 'list', '--json'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    throw new Block(`Unable to query Orca active accounts (${err?.code || 'cli_error'})`);
  }
  const parsed = loadsStrict(stdout);
  requireCond(isPlainObject(parsed) && parsed.ok === true && isPlainObject(parsed.result), 'Malformed Orca account list');
  return parsed.result;
}

function resolveActiveAccountContext(agent, accounts, options = {}) {
  const env = options.env ?? process.env;
  const supportDir = options.supportDir ?? orcaSupportDir(env);
  requireCond(isPlainObject(accounts), 'Missing Orca account state');

  if (agent === 'antigravity') {
    const agy = accounts.antigravity;
    requireCond(isPlainObject(agy), 'Missing Antigravity account state');
    requireCond(agy.agyInstalled !== false, 'Antigravity CLI is not installed');
    requireCond(agy.chatUsesAgy === true, 'Antigravity chat backend is not enabled');
    requireCond(agy.chatAgySignedOut !== true, 'Antigravity account is signed out');
    const hasAuth = Boolean(agy.activeAccountId)
      || (isPlainObject(agy.currentAccount) && agy.currentAccount.identityKnown === true);
    requireCond(hasAuth, 'No active Antigravity account');
    return { provider: 'agy-login', codexHome: null };
  }

  if (agent === 'codex') {
    const codex = accounts.codex;
    requireCond(isPlainObject(codex), 'Missing Codex account state');
    const byRuntime = isPlainObject(codex.activeAccountIdsByRuntime) ? codex.activeAccountIdsByRuntime : {};
    const activeId = byRuntime.host ?? codex.activeAccountId ?? null;
    let codexHome;
    if (activeId !== null && activeId !== undefined) {
      codexHome = path.join(supportDir, 'codex-accounts', ident(activeId), 'home');
    } else {
      const sysDef = isPlainObject(codex.systemDefault) ? codex.systemDefault : {};
      requireCond(sysDef.hasAuth !== false, 'Codex system default account is not authenticated');
      codexHome = options.defaultCodexHome ?? path.join(os.homedir(), '.codex');
    }
    return { provider: readCodexConfigProvider(codexHome), codexHome };
  }

  if (agent === 'claude') {
    const claude = accounts.claude;
    requireCond(isPlainObject(claude), 'Missing Claude account state');
    const byRuntime = isPlainObject(claude.activeAccountIdsByRuntime) ? claude.activeAccountIdsByRuntime : {};
    const activeId = byRuntime.host ?? claude.activeAccountId ?? null;
    if (activeId !== null && activeId !== undefined) {
      return { provider: pinned(String(activeId), 'claude active account'), codexHome: null };
    }
    return { provider: 'system', codexHome: null };
  }

  throw new Block(`Unsupported agent adapter: ${agent}`);
}

export function resolveActiveProvider(agent, accounts, options = {}) {
  return resolveActiveAccountContext(agent, accounts, options).provider;
}

function parseBotDefaultConfig(bot) {
  const agent = typeof bot.agent === 'string' && SUPPORTED_AGENTS.has(bot.agent) ? bot.agent : null;
  const launch = isPlainObject(bot.launch) ? bot.launch : {};
  const launchOpts = isPlainObject(launch.options) ? launch.options : {};
  let model = null;
  let effort = null;

  const rawModel = typeof launch.model === 'string' ? launch.model : null;
  const rawEffort = typeof launchOpts.effort === 'string' ? launchOpts.effort : null;

  if (rawModel && rawEffort) {
    try {
      model = pinned(rawModel, 'bot launch model');
      effort = pinned(rawEffort, 'bot launch effort');
    } catch {
      model = null;
      effort = null;
    }
  } else if (rawModel && agent === 'antigravity') {
    try {
      const parsed = splitCompoundModel(rawModel, 'Invalid compound model');
      model = parsed.model;
      effort = parsed.effort;
    } catch {
      model = null;
      effort = null;
    }
  }

  return {
    agent,
    model,
    effort,
    complete: Boolean(agent && model && effort),
  };
}

function readBotRecord(targetBot, options = {}) {
  const env = options.env ?? process.env;
  const profileDb = options.profileDbPath ?? profileDatabasePath(env);
  requireCond(path.isAbsolute(profileDb), 'Profile database path must be absolute');
  requireCond(fs.existsSync(profileDb), 'Orca profile database not found');

  const queryName = targetBot.startsWith('bot:') ? targetBot.slice(4) : targetBot;
  requireCond(queryName.length > 0, 'Target bot name is empty');

  let row;
  const db = new DatabaseSync(profileDb, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 2000');
    row = db.prepare('SELECT payload FROM profile_state_documents WHERE domain = ?').get('bots');
  } finally {
    db.close();
  }
  requireCond(Boolean(row) && typeof row.payload === 'string', 'Orca bots configuration not found');
  const bots = loadsStrict(row.payload);
  requireCond(Array.isArray(bots), 'Malformed Orca bots configuration');

  const matches = bots.filter((b) => isPlainObject(b) && (b.name === queryName || b.id === queryName));
  requireCond(matches.length > 0, `Target bot not found: ${queryName}`);
  requireCond(matches.length === 1, `Ambiguous target bot: ${queryName}`);

  const bot = matches[0];
  requireCond(bot.paused !== true, `Target bot is paused: ${bot.name}`);
  const folder = typeof bot.folderWorkspaceId === 'string' && bot.folderWorkspaceId.length > 0
    ? `folder:${bot.folderWorkspaceId}`
    : null;
  const defaultConfig = parseBotDefaultConfig(bot);

  return {
    id: bot.id,
    name: bot.name,
    folder,
    defaultConfig,
  };
}

function buildEngineLaunchFlags(expected) {
  if (expected.agent === 'antigravity') {
    requireCond(ANTIGRAVITY_EFFORTS.has(expected.effort), `Unsupported Antigravity effort: ${expected.effort}`);
    const dash = expected.model.lastIndexOf('-');
    const trailing = dash > 0 ? expected.model.slice(dash + 1) : '';
    requireCond(
      !ANTIGRAVITY_EFFORTS.has(trailing),
      `Antigravity --model must be a base model ID without -${trailing} suffix`,
    );
    return ['--agent', 'antigravity', '--model', `${expected.model}-${expected.effort}`];
  }
  return ['--agent', expected.agent, '--model', expected.model, '--effort', expected.effort];
}

function resolveExpectedConfig(params, options) {
  const env = options.env ?? process.env;
  const explicitAll = FIELDS.every((k) => params[k] !== undefined && params[k] !== null);
  let expected;
  let self = null;

  if (explicitAll) {
    expected = Object.fromEntries(FIELDS.map((k) => [k, params[k]]));
  } else {
    self = inspectSession(undefined, options);
    if (params.agent !== undefined && params.agent !== self.agent) {
      const missing = ['provider', 'model', 'effort'].filter((k) => params[k] === undefined || params[k] === null);
      requireCond(
        missing.length === 0,
        `Cross-engine preflight requires explicit ${missing.map((k) => `--${k}`).join(', ')}`,
      );
    }
    expected = {
      agent: params.agent ?? self.agent,
      provider: params.provider ?? self.provider,
      model: params.model ?? self.model,
      effort: params.effort ?? self.effort,
    };
  }

  for (const key of FIELDS) {
    expected[key] = pinned(expected[key], `expected ${key}`);
  }
  requireCond(SUPPORTED_AGENTS.has(expected.agent), `Unsupported target agent: ${expected.agent}`);
  if (expected.agent === 'antigravity') {
    requireCond(ANTIGRAVITY_EFFORTS.has(expected.effort), `Unsupported Antigravity effort: ${expected.effort}`);
  }
  requireCond(
    !channelRequiredProviders(env).has(expected.provider.toLowerCase()) || expected.model.includes('/'),
    'Missing required channel prefix',
  );

  return { expected, self };
}

function resolveCallerContext(self, options) {
  if (self && self.context) {
    return self.context;
  }
  const env = options.env ?? process.env;
  if (typeof env?.ORCA_AGENT_SESSION_ID === 'string' && env.ORCA_AGENT_SESSION_ID.length > 0) {
    try {
      const inspectedSelf = inspectSession(undefined, options);
      if (inspectedSelf && inspectedSelf.context) {
        return inspectedSelf.context;
      }
    } catch {
      // Read-only context telemetry must never block explicit-config preflight.
    }
  }
  return unknownContextTelemetry(resolveCompactThreshold(null, env));
}

export function preflightDispatch(params, options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const dbPath = options.dbPath ?? databasePath(env);
  const maxIdleSeconds = params.maxIdleSeconds ?? DEFAULT_HOT_RESUME_MAX_IDLE_SECONDS;

  requireCond(platform === 'darwin', 'Only local macOS Orca is supported');
  requireCond(
    Number.isInteger(maxIdleSeconds) && maxIdleSeconds >= 0,
    'maxIdleSeconds must be a non-negative integer',
  );
  const hasBot = typeof params.targetBot === 'string' && params.targetBot.length > 0;
  const hasWorker = params.targetWorker === true;
  requireCond(hasBot !== hasWorker, 'Specify exactly one of --target-bot or --target-worker');

  if (params.session !== undefined && params.session !== null) {
    requireCond(hasBot, '--session can only be used with --target-bot');
    sessionIdent(params.session);
    requireCond(!isGroupSession(params.session), 'Cannot hot-resume a shared group chat session');
  }

  const { expected, self } = resolveExpectedConfig(params, options);
  const callerContext = resolveCallerContext(self, options);
  const getAccounts = options.getAccountState ?? (() => readOrcaAccounts(env));

  if (hasWorker) {
    const activeCtx = resolveActiveAccountContext(expected.agent, getAccounts(), options);
    requireCond(
      activeCtx.provider === expected.provider,
      `Active ${expected.agent} provider mismatch (expected ${expected.provider}, actual ${activeCtx.provider})`,
    );
    return {
      status: 'READY',
      action: 'WORKER_START',
      expected,
      activeProvider: activeCtx.provider,
      callerContext,
      dispatch: {
        workerStartArgs: ['orchestration', 'worker-start', ...buildEngineLaunchFlags(expected)],
      },
    };
  }

  const bot = readBotRecord(params.targetBot, options);
  const activeCtx = resolveActiveAccountContext(expected.agent, getAccounts(), options);
  requireCond(
    activeCtx.provider === expected.provider,
    `Active ${expected.agent} provider mismatch (expected ${expected.provider}, actual ${activeCtx.provider})`,
  );

  let resumeDecision = null;

  if (params.session !== undefined && params.session !== null) {
    const rawRec = readSessionRecord(params.session, dbPath);
    if (rawRec !== null) {
      const recWorkspace = isPlainObject(rawRec.location) ? rawRec.location.workspaceId : null;
      if (bot.folder && typeof recWorkspace === 'string' && recWorkspace.length > 0 && recWorkspace !== bot.folder) {
        throw new Block(`Candidate session belongs to a different workspace (${recWorkspace}, expected ${bot.folder})`);
      }
      // Guard active sessions before inspectSession so malformed/drifted active sessions cannot fail open.
      if (isPlainObject(rawRec.lastTurn) && rawRec.lastTurn.state === 'open') {
        throw new Block(`Candidate session is currently active: ${params.session}`);
      }
    }

    let inspected = null;
    let inspectError = null;
    try {
      inspected = inspectSession(params.session, options);
    } catch (err) {
      inspectError = err instanceof Error ? err.message : String(err);
    }

    if (inspected !== null) {
      if (inspected.active) {
        throw new Block(`Candidate session is currently active: ${params.session}`);
      }
      let codexHomeMismatchReason = null;
      if (expected.agent === 'codex' && inspected.agent === 'codex' && rawRec !== null) {
        const acctHomeObj = isPlainObject(rawRec.accountHome) ? rawRec.accountHome : {};
        const candCodexHome = typeof acctHomeObj.path === 'string' && acctHomeObj.path.length > 0
          ? acctHomeObj.path
          : (options.defaultCodexHome ?? path.join(os.homedir(), '.codex'));
        if (activeCtx.codexHome && path.resolve(candCodexHome) !== path.resolve(activeCtx.codexHome)) {
          codexHomeMismatchReason = 'Candidate Codex session belongs to a different account home';
        } else {
          try {
            const liveHomeProvider = readCodexConfigProvider(candCodexHome);
            if (liveHomeProvider !== expected.provider) {
              codexHomeMismatchReason = `Candidate Codex config.toml provider mismatch (${liveHomeProvider})`;
            }
          } catch (err) {
            codexHomeMismatchReason = err instanceof Error ? err.message : String(err);
          }
        }
      }
      const mismatches = FIELDS.filter((k) => inspected[k] !== expected[k]);
      if (
        codexHomeMismatchReason === null
        && mismatches.length === 0
        && inspected.idleSeconds !== null
        && inspected.idleSeconds < maxIdleSeconds
      ) {
        return {
          status: 'READY',
          action: 'HOT_RESUME',
          expected,
          activeProvider: activeCtx.provider,
          callerContext,
          target: {
            kind: 'bot',
            name: bot.name,
            id: bot.id,
            folder: bot.folder,
            session: params.session,
          },
          session: {
            idleSeconds: inspected.idleSeconds,
            active: false,
            lastTurnAt: inspected.lastTurnAt,
          },
          dispatch: {
            sendArgs: ['orchestration', 'send', '--to', `bot:${bot.name}`, '--chat', params.session],
          },
        };
      }
      if (codexHomeMismatchReason !== null) {
        resumeDecision = {
          eligible: false,
          session: params.session,
          reason: codexHomeMismatchReason,
        };
      } else if (mismatches.length > 0) {
        resumeDecision = {
          eligible: false,
          session: params.session,
          reason: `Config mismatch on ${mismatches.join(', ')}`,
        };
      } else {
        resumeDecision = {
          eligible: false,
          session: params.session,
          reason: inspected.idleSeconds === null
            ? 'Unknown idle time'
            : `Idle ${inspected.idleSeconds}s >= ${maxIdleSeconds}s`,
        };
      }
    } else {
      resumeDecision = {
        eligible: false,
        session: params.session,
        reason: inspectError || 'Session unavailable',
      };
    }
  }

  const defaultMatches = bot.defaultConfig.complete
    && bot.defaultConfig.agent === expected.agent
    && bot.defaultConfig.model === expected.model
    && bot.defaultConfig.effort === expected.effort;

  if (defaultMatches) {
    return {
      status: 'READY',
      action: 'SEND_NEW',
      expected,
      activeProvider: activeCtx.provider,
      callerContext,
      target: {
        kind: 'bot',
        name: bot.name,
        id: bot.id,
        folder: bot.folder,
        defaultConfig: {
          agent: bot.defaultConfig.agent,
          model: bot.defaultConfig.model,
          effort: bot.defaultConfig.effort,
        },
      },
      ...(resumeDecision ? { resumeDecision } : {}),
      dispatch: {
        sendArgs: ['orchestration', 'send', '--to', `bot:${bot.name}`, '--chat', 'new'],
      },
    };
  }

  requireCond(Boolean(bot.folder), `Missing folder workspace ID for bot: ${bot.name}`);
  return {
    status: 'READY',
    action: 'EXPLICIT_LAUNCH',
    expected,
    activeProvider: activeCtx.provider,
    callerContext,
    target: {
      kind: 'bot',
      name: bot.name,
      id: bot.id,
      folder: bot.folder,
      defaultConfig: {
        agent: bot.defaultConfig.agent,
        model: bot.defaultConfig.model,
        effort: bot.defaultConfig.effort,
      },
    },
    ...(resumeDecision ? { resumeDecision } : {}),
    dispatch: {
      launchArgs: ['agent', 'launch', ...buildEngineLaunchFlags(expected), '--worktree', bot.folder, '--surface', 'chat', '--json'],
      sendArgsTemplate: ['orchestration', 'send', '--to', `bot:${bot.name}`, '--chat', '<sessionId>'],
    },
  };
}

function usage() {
  return [
    'Usage:',
    '  runtime_inspect.mjs inspect [--session <session_id>]',
    '  runtime_inspect.mjs check --agent <agent> --provider <provider> --model <model> --effort <effort> [--session <session_id>]',
    '  runtime_inspect.mjs preflight --target-bot <name> [--session <session_id>] [--agent <agent>] [--provider <provider>] [--model <model>] [--effort <effort>] [--max-idle <sec>]',
    '  runtime_inspect.mjs preflight --target-worker [--agent <agent>] [--provider <provider>] [--model <model>] [--effort <effort>]',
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
  if (action !== 'inspect' && action !== 'check' && action !== 'preflight') {
    console.error(`Unknown action: ${action}\n${usage()}`);
    process.exit(2);
  }

  let parsed;
  try {
    let cliOptions;
    if (action === 'inspect') {
      cliOptions = {
        session: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      };
    } else if (action === 'check') {
      cliOptions = {
        agent: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        session: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      };
    } else {
      cliOptions = {
        'target-bot': { type: 'string' },
        'target-worker': { type: 'boolean' },
        session: { type: 'string' },
        agent: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        'max-idle': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      };
    }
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

  if (action === 'check') {
    const missing = FIELDS.filter((k) => parsed.values[k] === undefined);
    if (missing.length > 0) {
      console.error(`Missing required options: ${missing.map((k) => `--${k}`).join(', ')}\n${usage()}`);
      process.exit(2);
    }
    const expected = Object.fromEntries(FIELDS.map((k) => [k, parsed.values[k]]));
    const out = checkSession(expected, parsed.values.session);
    console.log(JSON.stringify(out));
    return;
  }

  const targetBot = parsed.values['target-bot'];
  const targetWorker = parsed.values['target-worker'] === true;
  if (Boolean(targetBot) === targetWorker) {
    console.error(`Specify exactly one of --target-bot or --target-worker\n${usage()}`);
    process.exit(2);
  }
  let maxIdleSeconds;
  if (parsed.values['max-idle'] !== undefined) {
    if (!/^\d+$/.test(parsed.values['max-idle'])) {
      console.error(`Invalid --max-idle value: ${parsed.values['max-idle']}\n${usage()}`);
      process.exit(2);
    }
    maxIdleSeconds = Number.parseInt(parsed.values['max-idle'], 10);
  }

  const out = preflightDispatch({
    targetBot,
    targetWorker,
    session: parsed.values.session,
    agent: parsed.values.agent,
    provider: parsed.values.provider,
    model: parsed.values.model,
    effort: parsed.values.effort,
    maxIdleSeconds,
  });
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
