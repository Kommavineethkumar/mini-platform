# Run health: baseline before stage 0-1

## Date and tree state

- Date: 2026-12-11
- Commit: `b5ac4d92d` (clean worktree on `feat/run-health`, current origin/main)
- Dirty files at capture: 4 (this work's own: `docs/CHANGE_REQUESTS.md` modified, plus the spec, plan and research note, untracked). No source file was changed.
- Full output of each command: `/tmp/run-health-baseline/<name>.log` (not committed).

## Commands and results

| Command | Exit | Summary |
|---|---|---|
| `pnpm --filter @mini-app/agent typecheck` | 0 | `tsc -p tsconfig.json --noEmit`, no errors |
| `pnpm --filter @mini-app/agent test` | 0 | Test Files 317 passed, 7 skipped (324); Tests 4560 passed, 63 skipped (4623) |
| `pnpm lint:biome` | 0 | biome 15628 diagnostics in 82 rules; clippy not run; `lint-ratchet: ok` |
| `pnpm lint` | 0 | biome 15628 diagnostics in 82 rules; clippy 77 in 33 lints; `lint-ratchet: ok` |
| `pnpm lint:style` | 0 | 202 files with literals; color 758, fontSize 656, radius 242, spacing 792, shadow 229, zIndex 196; `lint-style: ok` |
| `git status --short \| wc -l` | 0 | 4 (this work's files only) |

## Pre-existing failures

None. Every command passed on the clean base.

## Lint counts

The ratchet prints totals, not per-rule counts, and passed, so each rule is at or below its recorded value in `tools/lint-baseline.json`.

| Rule | Recorded in `tools/lint-baseline.json` | Observed |
|---|---|---|
| `noUnusedVariables` | 36 | not above 36 (ratchet ok) |
| `noUnusedImports` | 47 | not above 47 (ratchet ok) |
| `noUnusedFunctionParameters` | 21 | not above 21 (ratchet ok) |
| `noUnusedPrivateClassMembers` | 2 | not above 2 (ratchet ok) |
