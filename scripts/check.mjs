#!/usr/bin/env node
/**
 * Repository hygiene, de-branding, manifest integrity, link check, stale-script check, and unit tests.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'squad.manifest.json');

const BANNED_TERMS = [
  '/Users/',
  '/home/',
  'tripo-',
  'fe-tripo-',
  'tripotica',
  'magpie',
  'yescode',
  'hub-orchestration',
  'team-collab-sop',
  'dispatch-policy.md',
  'guarded-worker-start',
  'implementation-task',
];

const STALE_PY_REFS = [
  'runtime_inspect.py',
  'scripts/check.py',
  'scripts/sync.py',
  'test_runtime_inspect.py',
  'python3 -B',
];

const SCAN_FILES = [
  'README.md',
  'IMPORT.md',
  'CHANGELOG.md',
  'squad.manifest.json',
  'local.mapping.example.json',
];

const STALE_SCAN_FILES = [
  'README.md',
  'IMPORT.md',
  'squad.manifest.json',
  'local.mapping.example.json',
  '.github/workflows/check.yml',
];

const PERSONAL_EMAIL_RE = /[A-Za-z0-9._%+-]+@(gmail|outlook|qq|163|icloud|bytedance|vast)\.[A-Za-z]{2,}/;
const MD_LINK_RE = /\]\(([^)]+)\)/g;

function walkAll(dir, { skipDirs = new Set() } = {}) {
  const out = [];
  function walk(cur) {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (skipDirs.has(entry.name)) continue;
      const full = path.join(cur, entry.name);
      out.push(full);
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        walk(full);
      }
    }
  }
  walk(dir);
  out.sort();
  return out;
}

function lineCount(text) {
  if (!text) return 0;
  return text.replace(/\r?\n$/, '').split(/\r?\n/).length;
}

function checkTextHygiene(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  const lower = text.toLowerCase();
  const rel = path.relative(ROOT, filePath);
  for (const term of BANNED_TERMS) {
    if (lower.includes(term.toLowerCase())) {
      throw new assert.AssertionError({ message: `Forbidden term ${JSON.stringify(term)} found in ${rel}` });
    }
  }
  if (text.includes('@') && PERSONAL_EMAIL_RE.test(text)) {
    throw new assert.AssertionError({ message: `Possible personal email found in ${rel}` });
  }
}

function checkNoStalePyRefs(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  const rel = path.relative(ROOT, filePath);
  for (const term of STALE_PY_REFS) {
    if (text.includes(term)) {
      throw new assert.AssertionError({ message: `Stale Python script reference ${JSON.stringify(term)} found in ${rel}` });
    }
  }
}

function isInside(parentDir, childPath) {
  const rel = path.relative(parentDir, childPath);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function checkSkills(manifest) {
  const skills = manifest.skills;
  assert.ok(Array.isArray(skills) && skills.length >= 1, 'Manifest must list at least one skill');
  for (const sk of skills) {
    const sdir = path.join(ROOT, sk.path);
    assert.ok(fs.existsSync(sdir) && fs.statSync(sdir).isDirectory(), `Missing skill dir: ${sdir}`);
    const skillMd = path.join(sdir, 'SKILL.md');
    assert.ok(fs.existsSync(skillMd) && fs.statSync(skillMd).isFile(), `Missing SKILL.md: ${skillMd}`);
    const content = fs.readFileSync(skillMd, 'utf8');
    assert.ok(
      content.startsWith(`---\nname: ${sk.name}\ndescription: `),
      `Bad frontmatter in ${skillMd}`,
    );

    const resolvedSkillDir = fs.realpathSync(sdir);
    let links = 0;
    for (const f of walkAll(sdir)) {
      const lstat = fs.lstatSync(f);
      assert.ok(!lstat.isSymbolicLink(), `Symlink not allowed inside repo skill: ${f}`);
      if (!lstat.isFile()) continue;
      checkTextHygiene(f);
      checkNoStalePyRefs(f);
      if (f.endsWith('.md')) {
        const body = fs.readFileSync(f, 'utf8');
        for (const match of body.matchAll(MD_LINK_RE)) {
          const target = match[1];
          if (target.startsWith('http://') || target.startsWith('https://') || target.startsWith('#')) {
            continue;
          }
          const dest = path.resolve(path.dirname(f), target);
          assert.ok(fs.existsSync(dest), `Broken link ${JSON.stringify(target)} in ${f}`);
          const realDest = fs.realpathSync(dest);
          assert.ok(
            isInside(resolvedSkillDir, realDest) && fs.statSync(realDest).isFile(),
            `Broken link ${JSON.stringify(target)} in ${f}`,
          );
          links += 1;
        }
      }
    }
    console.log(`[OK] skill ${sk.name}: frontmatter valid, ${links} internal links verified`);
  }

  const inspector = path.join(ROOT, 'skills/squad-orchestration/scripts/runtime_inspect.mjs');
  assert.ok(fs.existsSync(inspector) && fs.statSync(inspector).isFile(), `Missing inspector script: ${inspector}`);
  if (process.platform !== 'win32') {
    assert.ok((fs.statSync(inspector).mode & 0o111) !== 0, `Inspector script must be executable: ${inspector}`);
  }
}

function checkRoles(manifest) {
  const roles = manifest.roles;
  const coordinators = roles.filter((r) => r.kind === 'coordinator');
  assert.equal(coordinators.length, 1, `Expected exactly 1 coordinator, found ${coordinators.length}`);
  for (const role of roles) {
    const rdir = path.join(ROOT, role.path);
    assert.ok(fs.existsSync(rdir) && fs.statSync(rdir).isDirectory(), `Missing role dir: ${rdir}`);
    const roleJsonPath = path.join(rdir, 'role.json');
    const meta = JSON.parse(fs.readFileSync(roleJsonPath, 'utf8'));
    assert.ok(
      meta.slug === role.slug && meta.defaultName === role.defaultName,
      `role.json mismatch in ${rdir}`,
    );
    const soul = path.join(rdir, 'SOUL.md');
    const ep = path.join(rdir, 'memory/engineering-principles.md');
    assert.ok(
      fs.existsSync(soul) && fs.statSync(soul).isFile() && fs.existsSync(ep) && fs.statSync(ep).isFile(),
      `Missing SOUL.md or engineering-principles.md in ${rdir}`,
    );
    const soulText = fs.readFileSync(soul, 'utf8');
    assert.ok(soulText.includes('squad-orchestration'), `SOUL.md missing squad-orchestration in ${rdir}`);
    const lines = lineCount(soulText);
    assert.ok(lines <= 25, `SOUL.md exceeds 25-line lean cap (${lines}L) in ${rdir}`);
    for (const f of [roleJsonPath, soul, ep]) {
      checkTextHygiene(f);
      checkNoStalePyRefs(f);
    }
  }
  console.log(`[OK] roles (${roles.length}): manifest, role.json, SOUL.md, and engineering-principles.md verified`);
}

function checkRepoFiles() {
  const forbiddenNames = new Set(['bot.json', 'MEMORY.md', 'AGENTS.md', 'CLAUDE.md']);
  const allEntries = walkAll(ROOT, { skipDirs: new Set(['.git', '.backups', 'node_modules']) });
  const badMatches = [];
  const pyMatches = [];

  for (const entry of allEntries) {
    const base = path.basename(entry);
    if (forbiddenNames.has(base)) {
      badMatches.push(path.relative(ROOT, entry));
    }
    if (base.endsWith('.py')) {
      pyMatches.push(path.relative(ROOT, entry));
    }
  }

  assert.equal(
    badMatches.length,
    0,
    `Runtime/personal file must not exist in repo: ${badMatches.join(', ')}`,
  );
  assert.equal(
    pyMatches.length,
    0,
    `Obsolete Python file must not exist in repo: ${pyMatches.join(', ')}`,
  );

  for (const rel of STALE_SCAN_FILES) {
    checkNoStalePyRefs(path.join(ROOT, rel));
  }
  const testsDir = path.join(ROOT, 'tests');
  if (fs.existsSync(testsDir)) {
    for (const f of walkAll(testsDir)) {
      if (fs.lstatSync(f).isFile()) {
        checkTextHygiene(f);
        checkNoStalePyRefs(f);
      }
    }
  }
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  for (const rel of SCAN_FILES) {
    checkTextHygiene(path.join(ROOT, rel));
  }
  checkSkills(manifest);
  checkRoles(manifest);
  checkRepoFiles();
  console.log('[OK] hygiene, de-branding & stale-reference checks passed');

  const testFile = path.join(ROOT, 'tests/runtime_inspect.test.mjs');
  execFileSync(process.execPath, ['--test', testFile], { stdio: 'inherit' });
  console.log('[OK] all checks passed');
}

main();
