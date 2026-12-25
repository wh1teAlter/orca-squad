#!/usr/bin/env python3
"""Sync orca-squad managed files between this Git repo and local Orca installation."""
import argparse
from datetime import datetime
import difflib
import json
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
MANIFEST_PATH = ROOT / 'squad.manifest.json'
DEFAULT_MAPPING = ROOT / 'local.mapping.json'
TECH_SKILL_SLOT = '本岗位专业技术 Skill'


def load_json(path: Path):
    return json.loads(path.read_text(encoding='utf-8'))


def expand(raw: str) -> Path:
    return Path(raw).expanduser().resolve()


def render_soul(text: str, default_name: str, cfg: dict) -> str:
    name = (cfg.get('name') or default_name).strip()
    if name and name != default_name:
        lines = text.splitlines(keepends=True)
        if lines and lines[0].startswith('# '):
            lines[0] = f'# {name}\n'
            text = ''.join(lines)
    tech_skill = (cfg.get('techSkill') or '').strip()
    if tech_skill:
        text = text.replace(TECH_SKILL_SLOT, f' `{tech_skill}`', 1)
    return text


def unrender_soul(text: str, default_name: str, cfg: dict) -> str:
    name = (cfg.get('name') or default_name).strip()
    if name and name != default_name:
        lines = text.splitlines(keepends=True)
        if lines and lines[0].strip() == f'# {name}':
            lines[0] = f'# {default_name}\n'
            text = ''.join(lines)
    tech_skill = (cfg.get('techSkill') or '').strip()
    if tech_skill:
        text = text.replace(f' `{tech_skill}`', TECH_SKILL_SLOT, 1)
    return text


def collect_pairs(manifest: dict, mapping: dict):
    """Yield (label, repo_path, live_path, expected_bytes, is_exec, unrender_fn)."""
    skills_root = expand(mapping.get('agentsSkillsRoot', '~/.agents/skills'))
    mirror_roots = [expand(p) for p in (mapping.get('mirrorTargets') or [])]
    for sk in manifest['skills']:
        sdir = ROOT / sk['path']
        for src in sorted(sdir.rglob('*')):
            if not src.is_file():
                continue
            rel = src.relative_to(sdir)
            data = src.read_bytes()
            is_exec = src.suffix == '.py'
            yield (
                f"skill:{sk['name']}/{rel.as_posix()}",
                src,
                skills_root / sk['name'] / rel,
                data,
                is_exec,
                None,
            )
            for mroot in mirror_roots:
                yield (
                    f"mirror({mroot.parent.name}/{mroot.name}):{sk['name']}/{rel.as_posix()}",
                    src,
                    mroot / sk['name'] / rel,
                    data,
                    is_exec,
                    None,
                )

    bots_root = expand(mapping.get('botsRoot', '~/.orca/bots'))
    role_map = mapping.get('roles') or {}
    for role in manifest['roles']:
        slug = role['slug']
        cfg = role_map.get(slug)
        if not cfg or not cfg.get('dir'):
            continue
        rdir = ROOT / role['path']
        bdir = bots_root / cfg['dir']
        default_name = role['defaultName']

        soul_src = rdir / 'SOUL.md'
        soul_rendered = render_soul(soul_src.read_text(encoding='utf-8'), default_name, cfg).encode('utf-8')
        yield (
            f"role:{slug}/SOUL.md -> {cfg['dir']}/SOUL.md",
            soul_src,
            bdir / 'SOUL.md',
            soul_rendered,
            False,
            lambda raw, dn=default_name, c=cfg: unrender_soul(raw, dn, c),
        )

        ep_src = rdir / 'memory/engineering-principles.md'
        yield (
            f"role:{slug}/engineering-principles.md -> {cfg['dir']}/memory/engineering-principles.md",
            ep_src,
            bdir / 'memory/engineering-principles.md',
            ep_src.read_bytes(),
            False,
            None,
        )


def check_symlinks(manifest: dict, mapping: dict):
    skills_root = expand(mapping.get('agentsSkillsRoot', '~/.agents/skills'))
    issues = []
    for raw_target in mapping.get('symlinkTargets') or []:
        tdir = expand(raw_target)
        for sk in manifest['skills']:
            expected_dest = (skills_root / sk['name']).resolve()
            link = tdir / sk['name']
            if not link.is_symlink() or link.resolve() != expected_dest:
                issues.append((link, expected_dest))
    return issues


def cmd_diff(manifest: dict, mapping: dict) -> int:
    changed = 0
    for label, _, dst, expected, _, _ in collect_pairs(manifest, mapping):
        if not dst.exists():
            print(f'[MISSING] {label} ({dst})')
            changed += 1
            continue
        actual = dst.read_bytes()
        if actual != expected:
            print(f'[DIFF] {label}')
            diff = difflib.unified_diff(
                actual.decode('utf-8', errors='replace').splitlines(keepends=True),
                expected.decode('utf-8', errors='replace').splitlines(keepends=True),
                fromfile=f'live:{dst}',
                tofile=f'repo:{label}',
            )
            sys.stdout.writelines(diff)
            changed += 1
    for link, dest in check_symlinks(manifest, mapping):
        print(f'[SYMLINK] {link} -> expected {dest}')
        changed += 1
    if changed == 0:
        print('In sync: 0 differences.')
    else:
        print(f'\nTotal differences: {changed}')
    return 1 if changed else 0


def cmd_apply(manifest: dict, mapping: dict, dry_run: bool) -> int:
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    backup_dir = ROOT / '.backups' / stamp
    written = 0
    for label, _, dst, expected, is_exec, _ in collect_pairs(manifest, mapping):
        if dst.exists() and dst.read_bytes() == expected:
            continue
        print(f"{'[DRY-RUN] ' if dry_run else ''}APPLY {label} -> {dst}")
        if not dry_run:
            if dst.exists():
                bpath = backup_dir / dst.relative_to(Path.home())
                bpath.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(dst, bpath)
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(expected)
            dst.chmod(0o755 if is_exec else 0o644)
        written += 1

    for link, dest in check_symlinks(manifest, mapping):
        print(f"{'[DRY-RUN] ' if dry_run else ''}LINK  {link} -> {dest}")
        if not dry_run:
            link.parent.mkdir(parents=True, exist_ok=True)
            if link.is_symlink() or link.is_file():
                link.unlink()
            elif link.is_dir():
                raise RuntimeError(f'Refusing to replace real directory with symlink: {link}')
            link.symlink_to(dest)
        written += 1

    if written == 0:
        print('Already up to date.')
    elif not dry_run and backup_dir.exists():
        print(f'Backup saved at: {backup_dir}')
    return 0


def cmd_export(manifest: dict, mapping: dict, dry_run: bool) -> int:
    exported = 0
    for label, repo_path, live_path, _, _, unrender_fn in collect_pairs(manifest, mapping):
        if label.startswith('mirror('):
            continue
        if not live_path.exists():
            print(f'[SKIP MISSING] {live_path}')
            continue
        raw = live_path.read_text(encoding='utf-8')
        normalized = unrender_fn(raw) if unrender_fn else raw
        data = normalized.encode('utf-8')
        if repo_path.read_bytes() == data:
            continue
        print(f"{'[DRY-RUN] ' if dry_run else ''}EXPORT {live_path} -> {repo_path.relative_to(ROOT)}")
        if not dry_run:
            repo_path.write_bytes(data)
        exported += 1
    if exported == 0:
        print('Repo already matches live managed files.')
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('diff', 'apply', 'export'))
    parser.add_argument('--mapping', type=Path, default=DEFAULT_MAPPING, help='Path to local.mapping.json')
    parser.add_argument('--dry-run', action='store_true', help='Preview changes without writing')
    args = parser.parse_args()
    if not args.mapping.exists():
        sys.exit(f'Mapping file not found: {args.mapping}\nCopy local.mapping.example.json to local.mapping.json first.')
    manifest = load_json(MANIFEST_PATH)
    mapping = load_json(args.mapping)
    if args.action == 'diff':
        sys.exit(cmd_diff(manifest, mapping))
    elif args.action == 'apply':
        sys.exit(cmd_apply(manifest, mapping, args.dry_run))
    else:
        sys.exit(cmd_export(manifest, mapping, args.dry_run))


if __name__ == '__main__':
    main()
