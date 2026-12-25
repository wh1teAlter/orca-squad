# Changelog

All notable changes to `orca-squad` will be documented in this file.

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
