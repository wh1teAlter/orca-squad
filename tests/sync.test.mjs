/**
 * Offline unit tests for scripts/sync.mjs (multi-squad filtering, overrides, and SOUL rendering).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  collectPairs,
  renderSoul,
  resolveActiveSquads,
  resolveTargetSkills,
  unrenderSoul,
} from '../scripts/sync.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'squad.manifest.json'), 'utf8'));
const EXAMPLE_MAPPING = JSON.parse(fs.readFileSync(path.join(ROOT, 'local.mapping.example.json'), 'utf8'));
const SYNC_SCRIPT = path.join(ROOT, 'scripts/sync.mjs');

function roleSlugsFromPairs(pairs) {
  const out = new Set();
  for (const p of pairs) {
    const match = /^role:([^/]+)\//.exec(p.label);
    if (match) out.add(match[1]);
  }
  return [...out].sort();
}

function skillNamesFromPairs(pairs) {
  const out = new Set();
  for (const p of pairs) {
    const match = /^skill:([^/]+)\//.exec(p.label);
    if (match) out.add(match[1]);
  }
  return [...out].sort();
}

describe('scripts/sync.mjs', () => {
  let tmpRoot;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-squad-sync-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function basePaths(sub = 'run') {
    const dir = path.join(tmpRoot, sub);
    return {
      botsRoot: path.join(dir, 'bots'),
      agentsSkillsRoot: path.join(dir, 'skills'),
    };
  }

  it('derives skills and roles automatically for single-squad mappings', () => {
    const engMapping = {
      ...basePaths('eng'),
      roles: {
        coordinator: { dir: 'bot', name: 'Tony桑' },
        'product-manager': { dir: 'bot-2', name: '产品经理', techSkill: '' },
        architect: { dir: 'bot-3', name: '架构师', techSkill: '' },
        'frontend-engineer': { dir: 'bot-4', name: '前端工程师', techSkill: '' },
        'backend-engineer': { dir: 'bot-5', name: '后端工程师', techSkill: '' },
        'qa-engineer': { dir: 'bot-6', name: '测试工程师', techSkill: '' },
      },
    };
    assert.deepEqual([...resolveActiveSquads(MANIFEST, engMapping)], ['engineering']);
    assert.deepEqual(
      resolveTargetSkills(MANIFEST, engMapping).map((s) => s.name).sort(),
      ['knowledge-retrospective', 'squad-orchestration'],
    );
    const engPairs = collectPairs(MANIFEST, engMapping);
    assert.deepEqual(skillNamesFromPairs(engPairs), ['knowledge-retrospective', 'squad-orchestration']);
    assert.deepEqual(roleSlugsFromPairs(engPairs), [
      'architect',
      'backend-engineer',
      'coordinator',
      'frontend-engineer',
      'product-manager',
      'qa-engineer',
    ]);

    const godotMapping = {
      ...basePaths('godot'),
      roles: {
        'godot-producer': { dir: 'bot-7', name: 'Kojima桑' },
        'godot-game-designer': { dir: 'bot-8', name: '游戏策划' },
        'godot-engine-architect': { dir: 'bot-9', name: '引擎架构师' },
        'godot-gameplay-engineer': { dir: 'bot-10', name: '玩法系统工程师' },
        'godot-ui-techart-engineer': { dir: 'bot-11', name: '表现与界面工程师' },
        'godot-qa-engineer': { dir: 'bot-12', name: '游戏测试工程师' },
      },
    };
    assert.deepEqual([...resolveActiveSquads(MANIFEST, godotMapping)], ['godot']);
    const godotPairs = collectPairs(MANIFEST, godotMapping);
    assert.equal(skillNamesFromPairs(godotPairs).length, 8);
    assert.deepEqual(roleSlugsFromPairs(godotPairs), [
      'godot-engine-architect',
      'godot-game-designer',
      'godot-gameplay-engineer',
      'godot-producer',
      'godot-qa-engineer',
      'godot-ui-techart-engineer',
    ]);
  });

  it('filters BOTH skills and roles when mapping.enabledSquads is specified', () => {
    // Copy all 12 roles from local.mapping.example.json and restrict to engineering only
    const engOnly = {
      ...basePaths('enabled-eng'),
      enabledSquads: ['engineering'],
      roles: EXAMPLE_MAPPING.roles,
    };
    assert.deepEqual([...resolveActiveSquads(MANIFEST, engOnly)], ['engineering']);
    const engPairs = collectPairs(MANIFEST, engOnly);
    assert.deepEqual(skillNamesFromPairs(engPairs), ['knowledge-retrospective', 'squad-orchestration']);
    assert.deepEqual(roleSlugsFromPairs(engPairs), [
      'architect',
      'backend-engineer',
      'coordinator',
      'frontend-engineer',
      'product-manager',
      'qa-engineer',
    ]);

    // Restrict all 12 roles to godot only
    const godotOnly = {
      ...basePaths('enabled-godot'),
      enabledSquads: ['godot'],
      roles: EXAMPLE_MAPPING.roles,
    };
    assert.deepEqual([...resolveActiveSquads(MANIFEST, godotOnly)], ['godot']);
    const godotPairs = collectPairs(MANIFEST, godotOnly);
    assert.equal(skillNamesFromPairs(godotPairs).length, 8);
    assert.deepEqual(roleSlugsFromPairs(godotPairs), [
      'godot-engine-architect',
      'godot-game-designer',
      'godot-gameplay-engineer',
      'godot-producer',
      'godot-qa-engineer',
      'godot-ui-techart-engineer',
    ]);
  });

  it('rejects empty or invalid mapping.enabledSquads and ignores whitespace-only role dirs consistently', () => {
    const emptyEnabled = {
      ...basePaths('empty-enabled'),
      enabledSquads: [],
      roles: EXAMPLE_MAPPING.roles,
    };
    assert.throws(() => resolveActiveSquads(MANIFEST, emptyEnabled), /non-empty array/);
    assert.throws(() => resolveTargetSkills(MANIFEST, emptyEnabled), /non-empty array/);
    assert.throws(() => collectPairs(MANIFEST, emptyEnabled), /non-empty array/);

    assert.throws(
      () => resolveActiveSquads(MANIFEST, { ...basePaths('bad-sq'), enabledSquads: ['unknown-squad'] }),
      /Unknown squad/,
    );

    // Whitespace-only dir must be skipped consistently in squad derivation and role collection
    const wsMapping = {
      ...basePaths('ws-dir'),
      roles: {
        coordinator: { dir: '  bot  ', name: 'Tony桑' },
        'godot-producer': { dir: '   ', name: 'Kojima桑' },
      },
    };
    assert.deepEqual([...resolveActiveSquads(MANIFEST, wsMapping)], ['engineering']);
    const wsPairs = collectPairs(MANIFEST, wsMapping);
    assert.deepEqual(skillNamesFromPairs(wsPairs), ['knowledge-retrospective', 'squad-orchestration']);
    assert.deepEqual(roleSlugsFromPairs(wsPairs), ['coordinator']);
    assert.ok(wsPairs.some((p) => p.label === 'role:coordinator/SOUL.md -> bot/SOUL.md'));
  });

  it('supports explicit mapping.skills override and rejects unknown skills', () => {
    const mapping = {
      ...basePaths('explicit-skills'),
      skills: ['squad-orchestration', 'squad-orchestration'],
      roles: EXAMPLE_MAPPING.roles,
    };
    assert.deepEqual(
      resolveTargetSkills(MANIFEST, mapping).map((s) => s.name),
      ['squad-orchestration'],
    );
    const pairs = collectPairs(MANIFEST, mapping);
    assert.deepEqual(skillNamesFromPairs(pairs), ['squad-orchestration']);
    assert.equal(roleSlugsFromPairs(pairs).length, 12);

    assert.throws(
      () => resolveTargetSkills(MANIFEST, { skills: ['non-existent-skill'] }),
      /Unknown skill/,
    );
  });

  it('round-trips renderSoul and unrenderSoul for custom names, TECH_SKILL_SLOT, and Godot roles', () => {
    const pmSoul = fs.readFileSync(path.join(ROOT, 'roles/product-manager/SOUL.md'), 'utf8');
    const pmCfg = { name: 'PM Lead', techSkill: 'custom-prd' };
    const renderedPm = renderSoul(pmSoul, '产品经理', pmCfg);
    assert.ok(renderedPm.startsWith('# PM Lead\n'));
    assert.ok(renderedPm.includes('按需加载 `custom-prd`，'));
    assert.equal(unrenderSoul(renderedPm, '产品经理', pmCfg), pmSoul);

    const feSoul = fs.readFileSync(path.join(ROOT, 'roles/frontend-engineer/SOUL.md'), 'utf8');
    const feCfg = { name: '前端工程师', techSkill: 'custom-fe' };
    const renderedFe = renderSoul(feSoul, '前端工程师', feCfg);
    assert.ok(renderedFe.includes('按需加载 `custom-fe` 及项目对应技术栈 Skill'));
    assert.equal(unrenderSoul(renderedFe, '前端工程师', feCfg), feSoul);

    const prodSoul = fs.readFileSync(path.join(ROOT, 'roles/godot-producer/SOUL.md'), 'utf8');
    const prodCfg = { name: '游戏制作人' };
    const renderedProd = renderSoul(prodSoul, 'Kojima桑', prodCfg);
    assert.ok(renderedProd.startsWith('# 游戏制作人\n'));
    assert.equal(unrenderSoul(renderedProd, 'Kojima桑', prodCfg), prodSoul);
  });

  it('handles skillTargetOverrides with mirrorTargets, symlinkTargets, and CLI apply/diff/export', () => {
    const envDir = path.join(tmpRoot, 'cli-dual');
    const customProtoDir = path.join(envDir, 'custom-godot/godot-squad-protocol');
    const mapPath = path.join(envDir, 'mapping.json');
    fs.mkdirSync(envDir, { recursive: true });
    fs.writeFileSync(
      mapPath,
      JSON.stringify({
        botsRoot: path.join(envDir, 'bots'),
        agentsSkillsRoot: path.join(envDir, 'skills'),
        mirrorTargets: [path.join(envDir, 'mirror/skills')],
        symlinkTargets: [path.join(envDir, 'claude-skills')],
        skillTargetOverrides: {
          'godot-squad-protocol': customProtoDir,
        },
        roles: {
          ...EXAMPLE_MAPPING.roles,
          'product-manager': { dir: 'bot-2', name: '产品经理', techSkill: 'custom-prd' },
          'godot-producer': { dir: 'bot-7', name: '制作人' },
        },
      }, null, 2),
    );

    const run = (args) => spawnSync(process.execPath, [SYNC_SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });

    const diffBefore = run(['diff', '--mapping', mapPath]);
    assert.equal(diffBefore.status, 1);

    const dryApply = run(['apply', '--mapping', mapPath, '--dry-run']);
    assert.equal(dryApply.status, 0, dryApply.stderr);
    assert.ok(!fs.existsSync(path.join(envDir, 'skills')));

    const applyRes = run(['apply', '--mapping', mapPath]);
    assert.equal(applyRes.status, 0, applyRes.stderr);

    // 7 skills under agentsSkillsRoot + 1 overridden under customProtoDir
    assert.deepEqual(fs.readdirSync(path.join(envDir, 'skills')).sort(), [
      'godot-architecture',
      'godot-game-design',
      'godot-gameplay',
      'godot-qa',
      'godot-ui-techart',
      'knowledge-retrospective',
      'squad-orchestration',
    ]);
    assert.ok(fs.existsSync(path.join(customProtoDir, 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(customProtoDir, 'references/godot-gates.md')));

    // Overridden skill must NOT duplicate into mirrorTargets
    assert.ok(!fs.existsSync(path.join(envDir, 'mirror/skills/godot-squad-protocol')));
    assert.equal(fs.readdirSync(path.join(envDir, 'mirror/skills')).length, 7);

    // Symlink target has all 8 symlinks, with overridden skill pointing to customProtoDir
    assert.equal(fs.readdirSync(path.join(envDir, 'claude-skills')).length, 8);
    assert.equal(
      fs.realpathSync(path.join(envDir, 'claude-skills/godot-squad-protocol')),
      fs.realpathSync(customProtoDir),
    );

    if (process.platform !== 'win32') {
      const mode = fs.statSync(path.join(envDir, 'skills/squad-orchestration/scripts/runtime_inspect.mjs')).mode & 0o777;
      assert.equal(mode, 0o755);
    }

    const diffAfter = run(['diff', '--mapping', mapPath]);
    assert.equal(diffAfter.status, 0, diffAfter.stdout + diffAfter.stderr);
    assert.match(diffAfter.stdout, /In sync: 0 differences/);

    const exportClean = run(['export', '--mapping', mapPath, '--dry-run']);
    assert.equal(exportClean.status, 0, exportClean.stderr);
    assert.match(exportClean.stdout, /Repo already matches live managed files/);

    // Verify enabledSquads CLI apply only writes engineering bots & skills
    const engMapPath = path.join(envDir, 'eng-only-mapping.json');
    const engRoot = path.join(envDir, 'eng-run');
    fs.writeFileSync(
      engMapPath,
      JSON.stringify({
        botsRoot: path.join(engRoot, 'bots'),
        agentsSkillsRoot: path.join(engRoot, 'skills'),
        enabledSquads: ['engineering'],
        roles: EXAMPLE_MAPPING.roles,
      }, null, 2),
    );
    const applyEng = run(['apply', '--mapping', engMapPath]);
    assert.equal(applyEng.status, 0, applyEng.stderr);
    assert.deepEqual(fs.readdirSync(path.join(engRoot, 'skills')).sort(), [
      'knowledge-retrospective',
      'squad-orchestration',
    ]);
    assert.deepEqual(fs.readdirSync(path.join(engRoot, 'bots')).sort(), [
      'bot',
      'bot-2',
      'bot-3',
      'bot-4',
      'bot-5',
      'bot-6',
    ]);
    assert.equal(run(['diff', '--mapping', engMapPath]).status, 0);
  });
});
