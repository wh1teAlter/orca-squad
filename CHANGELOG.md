# Changelog

All notable changes to `orca-squad` will be documented in this file.

## [1.3.1] - 2026-12-25

### Changed
- Added the single-source-of-truth **auto 1-round pure-bugfix & hard-stop gate** in `skills/squad-orchestration/references/gates-and-safety.md`: allows at most 1 automatic targeted fix round (`auto_bugfix_round: 0 → 1` tracked in `status.md` and the mother Item) for pure implementation/test bugs that do not alter approved plans, public contracts, permissions, migrations, or authorized write scope, followed by re-freeze and fresh-context independent Cross Review (plus same-baseline QA when triggered); hard-stops for Owner decision if round 1 is still non-`PASS`, or immediately at round 0 on `BLOCK`, plan/contract/scope changes, baseline drift, or Owner override.
- Updated `skills/squad-orchestration/SKILL.md` (`## 非通过处理与停止铁律`) with a concise summary pointing to `references/gates-and-safety.md`.
- Aligned `roles/coordinator/SOUL.md` boundary #2 with the 1-round pure-bugfix auto-remediation and hard-stop rule.
- Bumped `squad.manifest.json` version from `1.3.0` to `1.3.1` (and updated the upgrade example tag in `README.md`).

## [1.3.0] - 2026-12-25

### Added
- Pure zero-dependency Node.js ESM (`.mjs`, Node 22.5+ / 24) implementations replacing all Python tooling:
  - `skills/squad-orchestration/scripts/runtime_inspect.mjs` using built-in `node:sqlite` (`DatabaseSync(dbPath, { readOnly: true })`) with RFC 8259 strict duplicate-key JSON parsing, `codex`/`antigravity`/`claude` adapters, and clean JSON stdout.
  - `scripts/sync.mjs` (preserving `diff`/`apply`/`export`, automatic backup, `techSkill` unrendering, executable bit preservation for `.mjs`, and non-destructive legacy `.py` notices).
  - `scripts/check.mjs` (preserving hygiene, de-branding, manifest/link/SOUL-cap gates, plus obsolete `.py` file & stale-reference checks, invoking `node --test tests/runtime_inspect.test.mjs`).
  - `tests/runtime_inspect.test.mjs` using native `node:test` + `node:assert/strict`.
- `runtime_inspect.mjs` session inspection enhancements:
  - Top-level `sessionIdent()` accepting both standard `<uuid>` and Orca shared group-chat `bot-group-member-<uuid>` IDs while keeping internal `threadId`/`nativeId`/`turn_id` strictly pure UUIDs.
  - Read-only `idleSeconds` and `lastTurnAt` metadata (`0` when `active === true`; otherwise preferring `lastTurn.at` with `updatedAt` fallback; never reading conversation text or transcripts).
  - Safe shared group-chat UI model-switch fallback for Antigravity when `options.model` is absent: requires explicit `options.effort` matching the `resumeCursor.model` compound suffix verbatim (blocks on silent downgrade, null/missing cursor, or non-group sessions).
- Orchestration spec upgrades (single source of truth in `skills/squad-orchestration/references/`):
  - Hot-resume vs fresh-session policy in `roles-and-routing.md`: mandatory fresh sessions at phase boundaries (PR/commit/merge, new batch, Cross Review/QA), 45-minute (`idleSeconds < 2700`) threshold for same-batch rework, and specialist exploration isolation.
  - Shared group-chat dual-track routing in `roles-and-routing.md` (background `orchestration send --to bot:<name> --type question` without `--chat`, `@Bot` only for public replies, no cross-chat `--chat` from group chats, `worker-start` or non-group project chat for implementation/independent Review/QA, and `ORCA:ITEMS` mother-item reply flow).
  - Coordinator lightweight explicit `effort=high` authorization in `runtime-check.md` (fresh Worker/chat only, strictly risk/determinism-based rather than file count, locked original `effort` for design/contracts/security/Review/high-risk QA, audit line + escalation circuit breaker).
- Mandatory post-import `orca bot set` default pinning step for all 6 Bots in `IMPORT.md` to prevent Home Chat and shared group-chat silent downgrade.

### Changed
- Migrated `.github/workflows/check.yml` from Python 3.12 to `actions/setup-node@v4` (Node 24) running `node scripts/check.mjs`.
- Aligned `gates-and-safety.md`, `SKILL.md`, `roles/coordinator/SOUL.md`, `roles/*/memory/engineering-principles.md`, `README.md`, and `squad.manifest.json` (`1.3.0`) to the new rules and `.mjs` CLI commands without duplicating rule tables.

### Removed
- Deleted legacy Python scripts and test suite (`skills/squad-orchestration/scripts/runtime_inspect.py`, `scripts/sync.py`, `scripts/check.py`, `tests/test_runtime_inspect.py`).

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
