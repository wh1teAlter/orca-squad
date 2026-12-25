#!/usr/bin/env python3
"""Repository hygiene, de-branding, manifest integrity, link check, and unit tests."""
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / 'squad.manifest.json'

BANNED_TERMS = (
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
)
SCAN_DIRS = ('skills', 'roles')
SCAN_FILES = ('README.md', 'IMPORT.md', 'CHANGELOG.md', 'squad.manifest.json', 'local.mapping.example.json')


def check_text_hygiene(path: Path):
    text = path.read_text(encoding='utf-8')
    lower = text.lower()
    for term in BANNED_TERMS:
        if term.lower() in lower:
            raise AssertionError(f'Forbidden term {term!r} found in {path.relative_to(ROOT)}')
    if '@' in text and re.search(r'[A-Za-z0-9._%+-]+@(gmail|outlook|qq|163|icloud|bytedance|vast)\.[A-Za-z]{2,}', text):
        raise AssertionError(f'Possible personal email found in {path.relative_to(ROOT)}')


def check_skills(manifest: dict):
    skills = manifest['skills']
    assert len(skills) >= 1, 'Manifest must list at least one skill'
    for sk in skills:
        sdir = ROOT / sk['path']
        assert sdir.is_dir(), f'Missing skill dir: {sdir}'
        skill_md = sdir / 'SKILL.md'
        assert skill_md.is_file(), f'Missing SKILL.md: {skill_md}'
        content = skill_md.read_text(encoding='utf-8')
        assert content.startswith(f"---\nname: {sk['name']}\ndescription: "), f'Bad frontmatter in {skill_md}'
        links = 0
        for f in sorted(sdir.rglob('*')):
            assert not f.is_symlink(), f'Symlink not allowed inside repo skill: {f}'
            if not f.is_file():
                continue
            check_text_hygiene(f)
            if f.suffix == '.md':
                body = f.read_text(encoding='utf-8')
                for target in re.findall(r'\]\(([^)]+)\)', body):
                    if target.startswith(('http://', 'https://', '#')):
                        continue
                    dest = (f.parent / target).resolve()
                    assert dest.is_relative_to(sdir.resolve()) and dest.is_file(), f'Broken link {target!r} in {f}'
                    links += 1
        print(f"[OK] skill {sk['name']}: frontmatter valid, {links} internal links verified")


def check_roles(manifest: dict):
    roles = manifest['roles']
    coordinators = [r for r in roles if r.get('kind') == 'coordinator']
    assert len(coordinators) == 1, f'Expected exactly 1 coordinator, found {len(coordinators)}'
    for role in roles:
        rdir = ROOT / role['path']
        assert rdir.is_dir(), f'Missing role dir: {rdir}'
        meta = json.loads((rdir / 'role.json').read_text(encoding='utf-8'))
        assert meta['slug'] == role['slug'] and meta['defaultName'] == role['defaultName'], f'role.json mismatch in {rdir}'
        soul = rdir / 'SOUL.md'
        ep = rdir / 'memory/engineering-principles.md'
        assert soul.is_file() and ep.is_file(), f'Missing SOUL.md or engineering-principles.md in {rdir}'
        soul_text = soul.read_text(encoding='utf-8')
        assert 'squad-orchestration' in soul_text, f'SOUL.md missing squad-orchestration in {rdir}'
        assert len(soul_text.splitlines()) <= 25, f'SOUL.md exceeds 25-line lean cap ({len(soul_text.splitlines())}L) in {rdir}'
        for f in (rdir / 'role.json', soul, ep):
            check_text_hygiene(f)
    print(f'[OK] roles ({len(roles)}): manifest, role.json, SOUL.md, and engineering-principles.md verified')


def main():
    manifest = json.loads(MANIFEST.read_text(encoding='utf-8'))
    for rel in SCAN_FILES:
        check_text_hygiene(ROOT / rel)
    check_skills(manifest)
    check_roles(manifest)
    # Verify no forbidden personal files tracked/present in repo root
    for bad in ('bot.json', 'MEMORY.md', 'AGENTS.md', 'CLAUDE.md'):
        matches = list(ROOT.rglob(bad))
        assert not matches, f'Runtime/personal file must not exist in repo: {matches}'
    print('[OK] hygiene & de-branding checks passed')

    # Run unit tests
    test_file = ROOT / 'tests/test_runtime_inspect.py'
    subprocess.run([sys.executable, '-B', str(test_file)], check=True)
    print('[OK] all checks passed')


if __name__ == '__main__':
    main()
