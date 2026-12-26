#!/usr/bin/env node
/**
 * Repository hygiene, generic de-branding, strict structural whitelists, UUID guard,
 * multi-squad manifest integrity, link check, stale-script check, and unit tests.
 *
 * Keeps the public repo completely free of personal/org literals. Maintainers may
 * optionally supply local private terms via gitignored `local.mapping.json` (`bannedTerms`)
 * or the `ORCA_SQUAD_EXTRA_BANNED_TERMS` env var (comma-separated).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'squad.manifest.json');
const EXAMPLE_MAPPING = path.join(ROOT, 'local.mapping.example.json');
const LOCAL_MAPPING = path.join(ROOT, 'local.mapping.json');

// Generic legacy orchestration terms (public/non-private), constructed so check.mjs self-scans cleanly.
const GENERIC_LEGACY_TERMS = [
  ['hub', 'orchestration'].join('-'),
  ['team', 'collab', 'sop'].join('-'),
  ['dispatch', 'policy.md'].join('-'),
  ['guarded', 'worker', 'start'].join('-'),
  ['implementation', 'task'].join('-'),
];

const STALE_PY_REFS = [
  ['runtime_inspect', 'py'].join('.'),
  ['scripts/check', 'py'].join('.'),
  ['scripts/sync', 'py'].join('.'),
  ['test_runtime_inspect', 'py'].join('.'),
  ['python3', '-B'].join(' '),
];

// Character-class regexes detect absolute home paths without matching their own source literals.
const FORBIDDEN_ABS_HOME_PATTERNS = [
  { label: 'macOS home path', re: /\/[U]sers\//i },
  { label: 'Linux home path', re: /\/[h]ome\//i },
  { label: 'Windows home path', re: /[A-Za-z]:\\+[U]sers\\+/i },
];

const TILDE_PATH_RE = /~\/[A-Za-z0-9._-]+(?:\/[^\s"'`<>()[\],;:（）「」【】、，；：]*)?/g;
const ALLOWED_TILDE_PREFIX_RE = /^~\/(?:\.orca|\.agents|\.claude|\.codex|\.config)(?:\/|$)/;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/gi;
const ALLOWED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'users.noreply.github.com',
]);

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const MD_LINK_RE = /\]\(([^)]+)\)/g;

const ALLOWED_ROLE_FILES = new Set([
  'SOUL.md',
  'role.json',
  'memory/engineering-principles.md',
]);
const ALLOWED_ROLE_DIRS = new Set(['memory']);

const FORBIDDEN_REPO_FILENAMES = new Set([
  ['bot', 'json'].join('.'),
  ['MEMORY', 'md'].join('.'),
  ['AGENTS', 'md'].join('.'),
  ['CLAUDE', 'md'].join('.'),
]);

const FORBIDDEN_ROLE_SPEC_BLOCKS = [
  '## 阶段交接',
  '## 总控什么时候换新对话',
  '通用启动 Prompt 模板',
  '### 下游对话与 Worker 用完即关',
  '## 下游对话与 Worker 用完即关',
  'orca bot chats close',
  'orca orchestration worker-release',
  'orca chat rename',
];

const COORDINATOR_SESSION_HANDOFF_RE = /(?:换新对话|切分总控对话|阶段交接)/;
const COORDINATOR_HANDOFF_PROMPT_RE = /启动\s*Prompt/i;
const COORDINATOR_CHAT_NAMING_RE = /(?:下游(?:任务)?对话.*命名|清晰命名|<项目\s*·\s*任务>)/;
const COORDINATOR_CLOSE_ON_DONE_RE = /(?:关闭(?:或|与|和|并|\/)释放|用完即关)/;
const SPECIALIST_FORBIDDEN_COORDINATOR_RULES_RE = /(?:换新对话|切分总控对话|启动\s*Prompt|用完的(?:下游)?(?:专职\s*Bot\s*)?对话|下游对话与\s*Worker\s*用完即关|关闭(?:或|\/)释放|用完即关)/i;

function walkAll(dir, { skipNames = new Set() } = {}) {
  const out = [];
  function walk(cur) {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (skipNames.has(entry.name)) continue;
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

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function lineCount(text) {
  if (!text) return 0;
  return text.replace(/\r?\n$/, '').split(/\r?\n/).length;
}

export function loadExtraBannedTerms({ localMappingPath = LOCAL_MAPPING, env = process.env } = {}) {
  const terms = [];
  const seen = new Set();

  function addTerm(raw) {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      terms.push(trimmed);
    }
  }

  if (localMappingPath && fs.existsSync(localMappingPath)) {
    const parsed = JSON.parse(fs.readFileSync(localMappingPath, 'utf8'));
    if (parsed && parsed.bannedTerms !== undefined) {
      assert.ok(Array.isArray(parsed.bannedTerms), 'local.mapping.json bannedTerms must be an array of strings');
      for (const item of parsed.bannedTerms) {
        assert.ok(typeof item === 'string', 'local.mapping.json bannedTerms entries must be strings');
        addTerm(item);
      }
    }
  }

  const rawEnv = env?.ORCA_SQUAD_EXTRA_BANNED_TERMS || '';
  if (rawEnv) {
    for (const part of rawEnv.split(',')) {
      addTerm(part);
    }
  }

  return terms;
}

function checkNoRealUuids(text, rel) {
  for (const match of text.matchAll(UUID_RE)) {
    if (match[0].toLowerCase() !== NIL_UUID) {
      throw new assert.AssertionError({
        message: `Non-nil UUID found in public file ${rel}`,
      });
    }
  }
}

export function checkTextHygiene(filePath, extraBannedTerms = []) {
  const text = fs.readFileSync(filePath, 'utf8');
  const lower = text.toLowerCase();
  const rel = toPosix(path.relative(ROOT, filePath));

  for (const { label, re } of FORBIDDEN_ABS_HOME_PATTERNS) {
    if (re.test(text)) {
      throw new assert.AssertionError({
        message: `Forbidden ${label} found in ${rel}`,
      });
    }
  }

  for (const match of text.matchAll(TILDE_PATH_RE)) {
    const token = match[0];
    if (!ALLOWED_TILDE_PREFIX_RE.test(token)) {
      throw new assert.AssertionError({
        message: `Non-allowlisted home-relative path ${JSON.stringify(token)} found in ${rel}`,
      });
    }
  }

  for (const term of GENERIC_LEGACY_TERMS) {
    if (lower.includes(term.toLowerCase())) {
      throw new assert.AssertionError({
        message: `Forbidden legacy term ${JSON.stringify(term)} found in ${rel}`,
      });
    }
  }

  for (let i = 0; i < extraBannedTerms.length; i += 1) {
    const term = extraBannedTerms[i];
    if (lower.includes(term.toLowerCase())) {
      throw new assert.AssertionError({
        message: `External banned term #${i + 1} (len=${term.length}) matched in ${rel}`,
      });
    }
  }

  if (text.includes('@')) {
    for (const match of text.matchAll(EMAIL_RE)) {
      const domain = match[1].toLowerCase();
      if (!ALLOWED_EMAIL_DOMAINS.has(domain)) {
        throw new assert.AssertionError({
          message: `Possible personal email (domain not allowlisted) found in ${rel}`,
        });
      }
    }
  }

  checkNoRealUuids(text, rel);
}

function checkNoStalePyRefs(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  const rel = toPosix(path.relative(ROOT, filePath));
  for (const term of STALE_PY_REFS) {
    if (text.includes(term)) {
      throw new assert.AssertionError({
        message: `Stale Python script reference ${JSON.stringify(term)} found in ${rel}`,
      });
    }
  }
}

function isInside(parentDir, childPath) {
  const rel = path.relative(parentDir, childPath);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function checkSquads(manifest) {
  assert.equal(manifest.schemaVersion, 2, `Expected schemaVersion 2, got ${manifest.schemaVersion}`);
  const squads = manifest.squads;
  assert.ok(Array.isArray(squads) && squads.length >= 1, 'Manifest must declare at least one squad');
  const validSquadIds = new Set();
  for (const sq of squads) {
    assert.ok(typeof sq.id === 'string' && sq.id.length > 0, 'Squad missing valid id');
    assert.ok(!validSquadIds.has(sq.id), `Duplicate squad id: ${sq.id}`);
    assert.ok(typeof sq.name === 'string' && sq.name.length > 0, `Squad ${sq.id} missing name`);
    assert.ok(typeof sq.coordinator === 'string' && sq.coordinator.length > 0, `Squad ${sq.id} missing coordinator slug`);
    validSquadIds.add(sq.id);
  }
  return validSquadIds;
}

function checkSkills(manifest, validSquadIds) {
  const skills = manifest.skills;
  assert.ok(Array.isArray(skills) && skills.length >= 1, 'Manifest must list at least one skill');
  const validSkillNames = new Set();
  const registeredSkillDirs = new Set();

  for (const sk of skills) {
    assert.ok(typeof sk.name === 'string' && sk.name.length > 0, 'Skill missing name');
    assert.ok(!validSkillNames.has(sk.name), `Duplicate skill name: ${sk.name}`);
    validSkillNames.add(sk.name);

    assert.equal(sk.path, `skills/${sk.name}`, `Skill ${sk.name} path must be flat skills/${sk.name}`);
    registeredSkillDirs.add(sk.name);

    assert.ok(Array.isArray(sk.squads) && sk.squads.length >= 1, `Skill ${sk.name} must declare non-empty squads`);
    for (const sqId of sk.squads) {
      assert.ok(validSquadIds.has(sqId), `Skill ${sk.name} references unknown squad: ${sqId}`);
    }

    const sdir = path.join(ROOT, sk.path);
    assert.ok(fs.existsSync(sdir) && fs.lstatSync(sdir).isDirectory(), `Missing skill dir: ${sdir}`);
    const skillMd = path.join(sdir, 'SKILL.md');
    assert.ok(fs.existsSync(skillMd) && fs.lstatSync(skillMd).isFile(), `Missing SKILL.md: ${skillMd}`);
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

  // Top-level skills/ whitelist: no unregistered dirs, files, or symlinks
  for (const entry of fs.readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), `Symlink not allowed under skills/: ${entry.name}`);
    assert.ok(entry.isDirectory(), `Unexpected non-directory entry under skills/: ${entry.name}`);
    assert.ok(
      registeredSkillDirs.has(entry.name),
      `Unregistered directory under skills/: ${entry.name}`,
    );
  }

  const inspector = path.join(ROOT, 'skills/squad-orchestration/scripts/runtime_inspect.mjs');
  assert.ok(fs.existsSync(inspector) && fs.statSync(inspector).isFile(), `Missing inspector script: ${inspector}`);
  if (process.platform !== 'win32') {
    assert.ok((fs.statSync(inspector).mode & 0o111) !== 0, `Inspector script must be executable: ${inspector}`);
  }
  return validSkillNames;
}

function checkRoles(manifest, validSquadIds, validSkillNames) {
  const roles = manifest.roles;
  assert.ok(Array.isArray(roles) && roles.length >= 1, 'Manifest must list at least one role');

  const seenSlugs = new Set();
  const bySquad = new Map([...validSquadIds].map((id) => [id, []]));

  for (const role of roles) {
    assert.ok(typeof role.slug === 'string' && role.slug.length > 0, 'Role missing slug');
    assert.ok(!seenSlugs.has(role.slug), `Duplicate role slug: ${role.slug}`);
    seenSlugs.add(role.slug);

    assert.equal(role.path, `roles/${role.slug}`, `Role ${role.slug} path must be roles/${role.slug}`);
    assert.ok(validSquadIds.has(role.squad), `Role ${role.slug} has invalid squad: ${role.squad}`);
    assert.ok(
      role.kind === 'coordinator' || role.kind === 'specialist',
      `Role ${role.slug} has invalid kind: ${role.kind}`,
    );
    bySquad.get(role.squad).push(role);

    const rdir = path.join(ROOT, role.path);
    assert.ok(fs.existsSync(rdir) && fs.lstatSync(rdir).isDirectory(), `Missing role dir: ${rdir}`);

    // Strict structural whitelist inside roles/<slug>/
    const foundFiles = new Set();
    for (const entryPath of walkAll(rdir)) {
      const lstat = fs.lstatSync(entryPath);
      const rel = toPosix(path.relative(rdir, entryPath));
      assert.ok(!lstat.isSymbolicLink(), `Symlink not allowed inside ${role.path}: ${rel}`);
      if (lstat.isDirectory()) {
        assert.ok(
          ALLOWED_ROLE_DIRS.has(rel),
          `Disallowed subdirectory inside ${role.path}: ${rel}`,
        );
      } else if (lstat.isFile()) {
        assert.ok(
          ALLOWED_ROLE_FILES.has(rel),
          `Disallowed file inside ${role.path}: ${rel}`,
        );
        foundFiles.add(rel);
      } else {
        throw new assert.AssertionError({ message: `Disallowed entry type inside ${role.path}: ${rel}` });
      }
    }
    for (const reqFile of ALLOWED_ROLE_FILES) {
      assert.ok(foundFiles.has(reqFile), `Missing required file ${reqFile} in ${role.path}`);
    }

    const roleJsonPath = path.join(rdir, 'role.json');
    const meta = JSON.parse(fs.readFileSync(roleJsonPath, 'utf8'));
    assert.equal(meta.slug, role.slug, `role.json slug mismatch in ${rdir}`);
    assert.equal(meta.squad, role.squad, `role.json squad mismatch in ${rdir}`);
    assert.equal(meta.defaultName, role.defaultName, `role.json defaultName mismatch in ${rdir}`);
    assert.equal(meta.kind, role.kind, `role.json kind mismatch in ${rdir}`);
    assert.equal(meta.purpose, role.purpose, `role.json purpose mismatch in ${rdir}`);
    assert.ok(Array.isArray(meta.recommendedSkills), `role.json missing recommendedSkills array in ${rdir}`);
    for (const skName of meta.recommendedSkills) {
      assert.ok(validSkillNames.has(skName), `role.json references unknown skill ${JSON.stringify(skName)} in ${rdir}`);
    }

    const soul = path.join(rdir, 'SOUL.md');
    const soulText = fs.readFileSync(soul, 'utf8');
    const epText = fs.readFileSync(path.join(rdir, 'memory/engineering-principles.md'), 'utf8');
    const lines = lineCount(soulText);
    assert.ok(lines <= 25, `SOUL.md exceeds 25-line lean cap (${lines}L) in ${rdir}`);
    assert.ok(
      soulText.startsWith(`# ${role.defaultName}\n`),
      `SOUL.md heading must match defaultName (# ${role.defaultName}) in ${rdir}`,
    );
    for (const [docLabel, docText] of [['SOUL.md', soulText], ['memory/engineering-principles.md', epText]]) {
      for (const block of FORBIDDEN_ROLE_SPEC_BLOCKS) {
        assert.ok(
          !docText.includes(block),
          `${docLabel} must not duplicate session-handoff/naming/cleanup spec (${JSON.stringify(block)}) in ${rdir}`,
        );
      }
    }

    if (role.kind === 'coordinator') {
      assert.ok(soulText.includes('squad-orchestration'), `Coordinator SOUL.md missing squad-orchestration in ${rdir}`);
      assert.ok(
        COORDINATOR_SESSION_HANDOFF_RE.test(soulText)
          && COORDINATOR_HANDOFF_PROMPT_RE.test(soulText)
          && COORDINATOR_CHAT_NAMING_RE.test(soulText)
          && COORDINATOR_CLOSE_ON_DONE_RE.test(soulText),
        `Coordinator SOUL.md missing concise session-handoff/naming/close-on-done trigger in ${rdir}`,
      );
      assert.ok(
        meta.recommendedSkills.includes('squad-orchestration'),
        `Coordinator role.json missing squad-orchestration in ${rdir}`,
      );
      if (role.squad === 'godot') {
        assert.ok(
          soulText.includes('godot-squad-protocol'),
          `Godot coordinator SOUL.md missing godot-squad-protocol in ${rdir}`,
        );
        assert.ok(
          meta.recommendedSkills.includes('godot-squad-protocol'),
          `Godot coordinator role.json missing godot-squad-protocol in ${rdir}`,
        );
      }
    } else {
      // v2 anti-regression: specialists do not perform turn-1 four-field self-verification or coordinator phase handoff
      assert.ok(
        !soulText.includes('完成本回合四项运行配置核验'),
        `Specialist SOUL.md regressed to v1 self-verification wording in ${rdir}`,
      );
      assert.ok(
        !SPECIALIST_FORBIDDEN_COORDINATOR_RULES_RE.test(soulText)
          && !SPECIALIST_FORBIDDEN_COORDINATOR_RULES_RE.test(epText),
        `Specialist role files should not include coordinator phase-switching or close-on-done rule in ${rdir}`,
      );
      assert.ok(
        !meta.recommendedSkills.includes('squad-orchestration'),
        `Specialist role.json should not mandate squad-orchestration in v2 (${rdir})`,
      );
      if (role.squad === 'godot') {
        const godotSkills = meta.recommendedSkills.filter((s) => s.startsWith('godot-'));
        assert.ok(godotSkills.length >= 1, `Godot specialist role.json must reference a public godot-* skill in ${rdir}`);
        for (const gs of godotSkills) {
          assert.ok(
            soulText.includes(gs),
            `Godot specialist SOUL.md missing referenced skill ${JSON.stringify(gs)} in ${rdir}`,
          );
        }
      }
    }
  }

  // Top-level roles/ whitelist: no unregistered dirs, files, or symlinks
  for (const entry of fs.readdirSync(path.join(ROOT, 'roles'), { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), `Symlink not allowed under roles/: ${entry.name}`);
    assert.ok(entry.isDirectory(), `Unexpected non-directory entry under roles/: ${entry.name}`);
    assert.ok(
      seenSlugs.has(entry.name),
      `Unregistered directory under roles/: ${entry.name}`,
    );
  }

  for (const sq of manifest.squads) {
    const sqRoles = bySquad.get(sq.id) || [];
    const coordinators = sqRoles.filter((r) => r.kind === 'coordinator');
    assert.equal(
      coordinators.length,
      1,
      `Squad ${sq.id} must have exactly 1 coordinator, found ${coordinators.length}`,
    );
    assert.equal(
      coordinators[0].slug,
      sq.coordinator,
      `Squad ${sq.id} coordinator mismatch: manifest says ${sq.coordinator}, found ${coordinators[0].slug}`,
    );
  }

  console.log(
    `[OK] roles (${roles.length} across ${manifest.squads.length} squads): manifest, strict whitelist, role.json, SOUL.md, and engineering-principles.md verified`,
  );
  return seenSlugs;
}

function checkExampleMapping(validRoleSlugs) {
  const example = JSON.parse(fs.readFileSync(EXAMPLE_MAPPING, 'utf8'));
  assert.ok(example.roles && typeof example.roles === 'object', 'local.mapping.example.json missing roles object');
  const mappedSlugs = new Set(Object.keys(example.roles));
  for (const slug of mappedSlugs) {
    assert.ok(validRoleSlugs.has(slug), `local.mapping.example.json references unknown role: ${slug}`);
  }
  for (const slug of validRoleSlugs) {
    assert.ok(mappedSlugs.has(slug), `local.mapping.example.json missing example entry for role: ${slug}`);
  }
  console.log(`[OK] local.mapping.example.json covers all ${validRoleSlugs.size} roles`);
}

function checkRepoFiles(extraBannedTerms) {
  const skipNames = new Set(['.git', '.backups', 'node_modules', 'local.mapping.json', '.sync-state.json']);
  const allEntries = walkAll(ROOT, { skipNames });
  const badMatches = [];
  const pyMatches = [];
  let scannedFiles = 0;

  for (const entry of allEntries) {
    const lstat = fs.lstatSync(entry);
    const base = path.basename(entry);
    const rel = toPosix(path.relative(ROOT, entry));
    if (FORBIDDEN_REPO_FILENAMES.has(base)) {
      badMatches.push(rel);
    }
    if (base.endsWith('.py')) {
      pyMatches.push(rel);
    }
    if (lstat.isFile()) {
      checkTextHygiene(entry, extraBannedTerms);
      if (rel !== 'CHANGELOG.md') {
        checkNoStalePyRefs(entry);
      }
      scannedFiles += 1;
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
  console.log(
    `[OK] repo-wide hygiene (${scannedFiles} files incl. check.mjs), tilde/email/UUID guards & stale-reference checks passed`,
  );
}

function discoverTests() {
  const testsDir = path.join(ROOT, 'tests');
  assert.ok(fs.existsSync(testsDir) && fs.statSync(testsDir).isDirectory(), 'Missing tests/ directory');
  const files = fs.readdirSync(testsDir)
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => path.join(testsDir, name));
  assert.ok(files.length >= 1, 'Expected at least one *.test.mjs file under tests/');
  return files;
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const extraBannedTerms = loadExtraBannedTerms();
  if (extraBannedTerms.length > 0) {
    console.log(`[OK] external banned-term guard active (${extraBannedTerms.length} term(s))`);
  }

  const validSquadIds = checkSquads(manifest);
  const validSkillNames = checkSkills(manifest, validSquadIds);
  const validRoleSlugs = checkRoles(manifest, validSquadIds, validSkillNames);
  checkExampleMapping(validRoleSlugs);
  checkRepoFiles(extraBannedTerms);

  const testFiles = discoverTests();
  execFileSync(process.execPath, ['--test', ...testFiles], { stdio: 'inherit' });
  console.log('[OK] all checks passed');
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
  main();
}
