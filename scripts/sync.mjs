#!/usr/bin/env node
/**
 * Sync orca-squad managed files between this Git repo and local Orca installation.
 * Zero-dependency Node.js ESM (Node 22.5+ / 24).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'squad.manifest.json');
const DEFAULT_MAPPING = path.join(ROOT, 'local.mapping.json');
const TECH_SKILL_SLOT = '本岗位专业技术 Skill';

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function expand(raw) {
  if (typeof raw !== 'string') return '';
  if (raw === '~') return path.resolve(os.homedir());
  if (raw.startsWith('~/')) return path.resolve(os.homedir(), raw.slice(2));
  return path.resolve(raw);
}

function hasNonEmptyDir(cfg) {
  return Boolean(cfg && typeof cfg.dir === 'string' && cfg.dir.trim().length > 0);
}

function walkFilesSorted(dir) {
  const results = [];
  function walk(cur) {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        results.push(full);
      }
    }
  }
  walk(dir);
  results.sort((a, b) => {
    const ra = path.relative(dir, a).split(path.sep).join('/');
    const rb = path.relative(dir, b).split(path.sep).join('/');
    return ra < rb ? -1 : ra > rb ? 1 : 0;
  });
  return results;
}

export function renderSoul(text, defaultName, cfg = {}) {
  const name = (cfg.name || defaultName || '').trim();
  let out = text;
  if (name && name !== defaultName) {
    const match = out.match(/^# [^\r\n]*(\r?\n|$)/);
    if (match) {
      out = `# ${name}\n${out.slice(match[0].length)}`;
    }
  }
  const techSkill = (cfg.techSkill || '').trim();
  if (techSkill) {
    out = out.replace(TECH_SKILL_SLOT, () => ` \`${techSkill}\``);
  }
  return out;
}

export function unrenderSoul(text, defaultName, cfg = {}) {
  const name = (cfg.name || defaultName || '').trim();
  let out = text;
  if (name && name !== defaultName) {
    const match = out.match(/^([^\r\n]*)(\r?\n|$)/);
    if (match && match[1].trim() === `# ${name}`) {
      out = `# ${defaultName}\n${out.slice(match[0].length)}`;
    }
  }
  const techSkill = (cfg.techSkill || '').trim();
  if (techSkill) {
    out = out.replace(` \`${techSkill}\``, () => TECH_SKILL_SLOT);
  }
  return out;
}

export function resolveActiveSquads(manifest, mapping = {}) {
  const validSquadIds = Array.isArray(manifest.squads)
    ? new Set(manifest.squads.map((sq) => sq.id))
    : null;

  if (Object.prototype.hasOwnProperty.call(mapping, 'enabledSquads') && mapping.enabledSquads !== undefined) {
    if (!Array.isArray(mapping.enabledSquads) || mapping.enabledSquads.length === 0) {
      throw new Error('mapping.enabledSquads must be a non-empty array of squad IDs when specified');
    }
    const active = new Set();
    for (const rawId of mapping.enabledSquads) {
      if (typeof rawId !== 'string' || !rawId.trim()) {
        throw new Error(`Invalid squad ID in mapping.enabledSquads: ${JSON.stringify(rawId)}`);
      }
      const sqId = rawId.trim();
      if (validSquadIds && !validSquadIds.has(sqId)) {
        throw new Error(`Unknown squad in mapping.enabledSquads: ${JSON.stringify(sqId)}`);
      }
      active.add(sqId);
    }
    return active;
  }

  const derived = new Set();
  const roleMap = mapping.roles || {};
  for (const role of manifest.roles || []) {
    const cfg = roleMap[role.slug];
    if (hasNonEmptyDir(cfg) && role.squad) {
      derived.add(role.squad);
    }
  }
  return derived;
}

export function resolveTargetSkills(manifest, mapping = {}) {
  const allSkills = Array.isArray(manifest.skills) ? manifest.skills : [];
  const byName = new Map(allSkills.map((sk) => [sk.name, sk]));

  if (Object.prototype.hasOwnProperty.call(mapping, 'skills') && mapping.skills !== undefined) {
    if (!Array.isArray(mapping.skills)) {
      throw new Error('mapping.skills must be an array of skill names when specified');
    }
    const out = [];
    const seen = new Set();
    for (const rawName of mapping.skills) {
      if (typeof rawName !== 'string' || !byName.has(rawName)) {
        throw new Error(`Unknown skill in mapping.skills: ${JSON.stringify(rawName)}`);
      }
      if (!seen.has(rawName)) {
        seen.add(rawName);
        out.push(byName.get(rawName));
      }
    }
    return out;
  }

  const activeSquads = resolveActiveSquads(manifest, mapping);
  if (activeSquads.size === 0) {
    return allSkills;
  }

  return allSkills.filter(
    (sk) => !Array.isArray(sk.squads)
      || sk.squads.length === 0
      || sk.squads.some((sq) => activeSquads.has(sq)),
  );
}

function resolveSkillTargetDir(sk, mapping, skillsRoot) {
  const overrides = mapping && mapping.skillTargetOverrides && typeof mapping.skillTargetOverrides === 'object'
    ? mapping.skillTargetOverrides
    : {};
  const rawOverride = overrides[sk.name];
  if (typeof rawOverride === 'string' && rawOverride.trim()) {
    return { dir: expand(rawOverride.trim()), overridden: true };
  }
  return { dir: path.join(skillsRoot, sk.name), overridden: false };
}

export function collectPairs(manifest, mapping) {
  const pairs = [];
  const skillsRoot = expand(mapping.agentsSkillsRoot || '~/.agents/skills');
  const mirrorRoots = (mapping.mirrorTargets || []).map(expand);
  const activeSquads = resolveActiveSquads(manifest, mapping);
  const selectedSkills = resolveTargetSkills(manifest, mapping);

  for (const sk of selectedSkills) {
    const sdir = path.join(ROOT, sk.path);
    const { dir: targetSkillDir, overridden } = resolveSkillTargetDir(sk, mapping, skillsRoot);
    const resolvedPrimary = path.resolve(targetSkillDir);

    for (const src of walkFilesSorted(sdir)) {
      const rel = path.relative(sdir, src);
      const relPosix = rel.split(path.sep).join('/');
      const data = fs.readFileSync(src);
      const isExec = src.endsWith('.mjs');
      pairs.push({
        label: `skill:${sk.name}/${relPosix}`,
        repoPath: src,
        livePath: path.join(targetSkillDir, rel),
        expectedBytes: data,
        isExec,
        unrenderFn: null,
      });
      if (!overridden) {
        for (const mroot of mirrorRoots) {
          const mirrorSkillDir = path.join(mroot, sk.name);
          if (path.resolve(mirrorSkillDir) === resolvedPrimary) continue;
          const parentName = path.basename(path.dirname(mroot));
          const baseName = path.basename(mroot);
          pairs.push({
            label: `mirror(${parentName}/${baseName}):${sk.name}/${relPosix}`,
            repoPath: src,
            livePath: path.join(mirrorSkillDir, rel),
            expectedBytes: data,
            isExec,
            unrenderFn: null,
          });
        }
      }
    }
  }

  const botsRoot = expand(mapping.botsRoot || '~/.orca/bots');
  const roleMap = mapping.roles || {};
  for (const role of manifest.roles) {
    if (activeSquads.size > 0 && role.squad && !activeSquads.has(role.squad)) {
      continue;
    }
    const slug = role.slug;
    const cfg = roleMap[slug];
    if (!hasNonEmptyDir(cfg)) continue;
    const botDirName = cfg.dir.trim();
    const rdir = path.join(ROOT, role.path);
    const bdir = path.join(botsRoot, botDirName);
    const defaultName = role.defaultName;

    const soulSrc = path.join(rdir, 'SOUL.md');
    const soulRendered = Buffer.from(
      renderSoul(fs.readFileSync(soulSrc, 'utf8'), defaultName, cfg),
      'utf8',
    );
    pairs.push({
      label: `role:${slug}/SOUL.md -> ${botDirName}/SOUL.md`,
      repoPath: soulSrc,
      livePath: path.join(bdir, 'SOUL.md'),
      expectedBytes: soulRendered,
      isExec: false,
      unrenderFn: (raw) => unrenderSoul(raw, defaultName, cfg),
    });

    const epSrc = path.join(rdir, 'memory/engineering-principles.md');
    pairs.push({
      label: `role:${slug}/engineering-principles.md -> ${botDirName}/memory/engineering-principles.md`,
      repoPath: epSrc,
      livePath: path.join(bdir, 'memory/engineering-principles.md'),
      expectedBytes: fs.readFileSync(epSrc),
      isExec: false,
      unrenderFn: null,
    });
  }

  return pairs;
}

function findLegacyScripts(manifest, mapping) {
  const found = [];
  const skillsRoot = expand(mapping.agentsSkillsRoot || '~/.agents/skills');
  const mirrorRoots = (mapping.mirrorTargets || []).map(expand);
  const selectedSkills = resolveTargetSkills(manifest, mapping);

  for (const sk of selectedSkills) {
    const sdir = path.join(ROOT, sk.path);
    const { dir: targetSkillDir, overridden } = resolveSkillTargetDir(sk, mapping, skillsRoot);
    const dirs = [targetSkillDir];
    if (!overridden) {
      for (const mroot of mirrorRoots) {
        const mdir = path.join(mroot, sk.name);
        if (path.resolve(mdir) !== path.resolve(targetSkillDir)) {
          dirs.push(mdir);
        }
      }
    }
    for (const src of walkFilesSorted(sdir)) {
      if (!src.endsWith('.mjs')) continue;
      const rel = path.relative(sdir, src);
      const legacyRel = `${rel.slice(0, -4)}.py`;
      for (const dir of dirs) {
        const legacyPath = path.join(dir, legacyRel);
        try {
          fs.lstatSync(legacyPath);
          found.push({
            legacyPath,
            replacement: path.basename(src),
          });
        } catch {
          // Not present
        }
      }
    }
  }
  return found;
}

function safeRealpath(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

function checkSymlinks(manifest, mapping) {
  const skillsRoot = expand(mapping.agentsSkillsRoot || '~/.agents/skills');
  const selectedSkills = resolveTargetSkills(manifest, mapping);
  const issues = [];
  for (const rawTarget of mapping.symlinkTargets || []) {
    const tdir = expand(rawTarget);
    for (const sk of selectedSkills) {
      const { dir: targetSkillDir } = resolveSkillTargetDir(sk, mapping, skillsRoot);
      const expectedDest = safeRealpath(targetSkillDir);
      const link = path.join(tdir, sk.name);
      let ok = false;
      try {
        const st = fs.lstatSync(link);
        if (st.isSymbolicLink() && safeRealpath(link) === expectedDest) {
          ok = true;
        }
      } catch {
        ok = false;
      }
      if (!ok) {
        issues.push({ link, expectedDest });
      }
    }
  }
  return issues;
}

function splitLines(text) {
  if (!text) return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function unifiedDiff(oldText, newText, fromFile, toFile, context = 3) {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const ops = [];

  if (a.length * b.length <= 4_000_000) {
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i][j] = a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) {
        ops.push({ type: ' ', line: a[i], oldNo: i + 1, newNo: j + 1 });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: '-', line: a[i], oldNo: i + 1, newNo: j + 1 });
        i += 1;
      } else {
        ops.push({ type: '+', line: b[j], oldNo: i + 1, newNo: j + 1 });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: '-', line: a[i], oldNo: i + 1, newNo: j + 1 });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: '+', line: b[j], oldNo: i + 1, newNo: j + 1 });
      j += 1;
    }
  } else {
    a.forEach((line, idx) => ops.push({ type: '-', line, oldNo: idx + 1, newNo: 1 }));
    b.forEach((line, idx) => ops.push({ type: '+', line, oldNo: a.length + 1, newNo: idx + 1 }));
  }

  const changeIndices = [];
  ops.forEach((op, idx) => {
    if (op.type !== ' ') changeIndices.push(idx);
  });
  if (changeIndices.length === 0) return '';

  const hunks = [];
  let start = Math.max(0, changeIndices[0] - context);
  let end = Math.min(ops.length - 1, changeIndices[0] + context);
  for (let k = 1; k < changeIndices.length; k += 1) {
    const nextStart = Math.max(0, changeIndices[k] - context);
    const nextEnd = Math.min(ops.length - 1, changeIndices[k] + context);
    if (nextStart <= end + 1) {
      end = nextEnd;
    } else {
      hunks.push([start, end]);
      start = nextStart;
      end = nextEnd;
    }
  }
  hunks.push([start, end]);

  const out = [`--- ${fromFile}`, `+++ ${toFile}`];
  for (const [hStart, hEnd] of hunks) {
    const slice = ops.slice(hStart, hEnd + 1);
    const oldCount = slice.filter((o) => o.type !== '+').length;
    const newCount = slice.filter((o) => o.type !== '-').length;
    const oldStart = oldCount === 0 ? Math.max(0, slice[0].oldNo - 1) : slice[0].oldNo;
    const newStart = newCount === 0 ? Math.max(0, slice[0].newNo - 1) : slice[0].newNo;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      out.push(`${op.type}${op.line}`);
    }
  }
  return `${out.join('\n')}\n`;
}

function timestampStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function backupRelativePath(dst) {
  const home = path.resolve(os.homedir());
  const rel = path.relative(home, dst);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel;
  }
  return dst.replace(/^\/+/, '');
}

function cmdDiff(manifest, mapping) {
  let changed = 0;
  for (const { label, livePath: dst, expectedBytes: expected, isExec } of collectPairs(manifest, mapping)) {
    if (!fs.existsSync(dst)) {
      console.log(`[MISSING] ${label} (${dst})`);
      changed += 1;
      continue;
    }
    const actual = fs.readFileSync(dst);
    if (!actual.equals(expected)) {
      console.log(`[DIFF] ${label}`);
      const diff = unifiedDiff(
        actual.toString('utf8'),
        expected.toString('utf8'),
        `live:${dst}`,
        `repo:${label}`,
      );
      if (diff) process.stdout.write(diff);
      changed += 1;
    }
    if (process.platform !== 'win32' && isExec) {
      const mode = fs.statSync(dst).mode & 0o777;
      if ((mode & 0o111) === 0) {
        console.log(`[MODE] ${label} (${dst}): 0${mode.toString(8)} -> expected 0755`);
        changed += 1;
      }
    }
  }
  for (const { link, expectedDest } of checkSymlinks(manifest, mapping)) {
    console.log(`[SYMLINK] ${link} -> expected ${expectedDest}`);
    changed += 1;
  }
  const legacyList = findLegacyScripts(manifest, mapping);
  for (const { legacyPath, replacement } of legacyList) {
    console.log(
      `[LEGACY] ${legacyPath} (superseded by ${replacement}; not removed automatically — delete manually once unused)`,
    );
  }
  if (changed === 0) {
    if (legacyList.length > 0) {
      console.log(`In sync: 0 managed differences (${legacyList.length} legacy script notice(s) above).`);
    } else {
      console.log('In sync: 0 differences.');
    }
  } else {
    console.log(`\nTotal differences: ${changed}`);
  }
  return changed ? 1 : 0;
}

function cmdApply(manifest, mapping, dryRun) {
  const stamp = timestampStamp();
  const backupDir = path.join(ROOT, '.backups', stamp);
  let written = 0;

  for (const { label, livePath: dst, expectedBytes: expected, isExec } of collectPairs(manifest, mapping)) {
    const exists = fs.existsSync(dst);
    const sameBytes = exists && fs.readFileSync(dst).equals(expected);
    const needsModeFix = exists && process.platform !== 'win32' && isExec && (fs.statSync(dst).mode & 0o111) === 0;
    if (sameBytes && !needsModeFix) {
      continue;
    }
    console.log(`${dryRun ? '[DRY-RUN] ' : ''}APPLY ${label} -> ${dst}`);
    if (!dryRun) {
      if (exists && !sameBytes) {
        const bpath = path.join(backupDir, backupRelativePath(dst));
        fs.mkdirSync(path.dirname(bpath), { recursive: true });
        fs.copyFileSync(dst, bpath);
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (!sameBytes) {
        fs.writeFileSync(dst, expected);
      }
      fs.chmodSync(dst, isExec ? 0o755 : 0o644);
    }
    written += 1;
  }

  for (const { link, expectedDest } of checkSymlinks(manifest, mapping)) {
    console.log(`${dryRun ? '[DRY-RUN] ' : ''}LINK  ${link} -> ${expectedDest}`);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(link), { recursive: true });
      let stat = null;
      try {
        stat = fs.lstatSync(link);
      } catch {
        stat = null;
      }
      if (stat) {
        if (stat.isSymbolicLink() || stat.isFile()) {
          fs.unlinkSync(link);
        } else if (stat.isDirectory()) {
          throw new Error(`Refusing to replace real directory with symlink: ${link}`);
        }
      }
      fs.symlinkSync(expectedDest, link);
    }
    written += 1;
  }

  for (const { legacyPath, replacement } of findLegacyScripts(manifest, mapping)) {
    console.log(
      `[NOTE] Legacy script kept (not removed automatically): ${legacyPath} (superseded by ${replacement})`,
    );
  }

  if (written === 0) {
    console.log('Already up to date.');
  } else if (!dryRun && fs.existsSync(backupDir)) {
    console.log(`Backup saved at: ${backupDir}`);
  }
  return 0;
}

function cmdExport(manifest, mapping, dryRun) {
  let exported = 0;
  for (const { label, repoPath, livePath, unrenderFn } of collectPairs(manifest, mapping)) {
    if (label.startsWith('mirror(')) continue;
    if (!fs.existsSync(livePath)) {
      console.log(`[SKIP MISSING] ${livePath}`);
      continue;
    }
    const raw = fs.readFileSync(livePath, 'utf8');
    const normalized = unrenderFn ? unrenderFn(raw) : raw;
    const data = Buffer.from(normalized, 'utf8');
    if (fs.readFileSync(repoPath).equals(data)) {
      continue;
    }
    console.log(`${dryRun ? '[DRY-RUN] ' : ''}EXPORT ${livePath} -> ${path.relative(ROOT, repoPath)}`);
    if (!dryRun) {
      fs.writeFileSync(repoPath, data);
    }
    exported += 1;
  }
  if (exported === 0) {
    console.log('Repo already matches live managed files.');
  }
  return 0;
}

function usage() {
  return 'Usage: node scripts/sync.mjs <diff|apply|export> [--mapping <path>] [--dry-run]';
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
  if (!['diff', 'apply', 'export'].includes(action)) {
    console.error(`Unknown action: ${action}\n${usage()}`);
    process.exit(2);
  }

  let parsed;
  try {
    parsed = parseArgs({
      args: argv.slice(1),
      options: {
        mapping: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (err) {
    console.error(`${err.message}\n${usage()}`);
    process.exit(2);
  }

  if (parsed.values.help) {
    console.log(usage());
    return;
  }

  const mappingPath = parsed.values.mapping ? path.resolve(parsed.values.mapping) : DEFAULT_MAPPING;
  if (!fs.existsSync(mappingPath)) {
    console.error(
      `Mapping file not found: ${mappingPath}\nCopy local.mapping.example.json to local.mapping.json first.`,
    );
    process.exit(1);
  }

  const manifest = loadJson(MANIFEST_PATH);
  const mapping = loadJson(mappingPath);
  const dryRun = Boolean(parsed.values['dry-run']);

  let code = 0;
  if (action === 'diff') {
    code = cmdDiff(manifest, mapping);
  } else if (action === 'apply') {
    code = cmdApply(manifest, mapping, dryRun);
  } else {
    code = cmdExport(manifest, mapping, dryRun);
  }
  process.exit(code);
}

if (process.argv[1] && safeRealpath(process.argv[1]) === safeRealpath(fileURLToPath(import.meta.url))) {
  main();
}
