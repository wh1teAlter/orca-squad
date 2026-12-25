# Changelog

All notable changes to `orca-squad` will be documented in this file.

## [1.2.0] - 2026-12-25

### Added
- Cross-platform specialist Bot routing in `roles-and-routing.md`, `runtime-check.md`, and `roles/coordinator/SOUL.md`: when a specialist Bot's default engine differs from the active target runtime, Coordinators launch a matching-engine chat inside the Bot's own `folder:<id>` workspace (`orca agent launch --worktree folder:<id> --surface chat`) and send structured mail via `orca orchestration send --to bot:<name> --chat <id>`, preserving full `SOUL.md`/`MEMORY.md` identity without altering `bot.json` or falling back unnecessarily to generic Workers.
- Compound `<model>-<effort>` normalization and strict `resumeCursor.model` cross-check in `runtime_inspect.py` for Antigravity chats created via `orca agent launch`, plus offline unit tests in `tests/test_runtime_inspect.py`.

### Changed
- Narrowed default `symlinkTargets` in `local.mapping.example.json` to `["~/.claude/skills"]` since Antigravity and Codex natively discover `~/.agents/skills/`.

## [1.1.0] - 2026-12-25

### Added
- Standardized external local task blackboard layout (`status.md`, `plan.md`, `batches/b<N>-<slug>/`, `debug/{scripts,logs}/`, optional `inventory.tsv`) inside `gates-and-safety.md` for seamless multi-phase handoffs without polluting business repos.
- Added 5 effort-preserving context & cost guardrails (`<200k` diff-first slicing, disk-backed logs/scripts, front-loaded batched checks, strict on-demand QA + non-overlapping read sets, concise reports).
- Added 25-line SOUL bloat guard in `scripts/check.py`.

## [1.0.0] - 2026-12-25

### Added
- Initial portable Orca 6-Bot Squad template (`coordinator`, `product-manager`, `architect`, `frontend-engineer`, `backend-engineer`, `qa-engineer`).
- Global shareable `skills/squad-orchestration/` (10-step default R&D workflow, native Orca routing, unified workspace protection & QA gates, multi-engine `runtime_inspect.py` supporting `codex`, `antigravity`, and `claude`).
- Optional `skills/knowledge-retrospective/` skill for verified, deduplicated engineering memory distillation.
- Declarative `squad.manifest.json`, Agent-driven `IMPORT.md`, README copy-paste import prompt, and maintainer `scripts/sync.py` & `scripts/check.py`.
