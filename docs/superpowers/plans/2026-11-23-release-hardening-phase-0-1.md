# Release Hardening, Phases 0 and 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure the real state of `main`, then put one merge gate in front of it.

**Architecture:** Phase 0 runs every existing check in a detached worktree and writes a baseline report; it changes no product code. Phase 1 adds `tools/gate.sh` as the single entry point that developers and CI both call, with lint baselines that may only shrink. Phases 2–7 of the spec get their own plans, written from Phase 0's evidence.

**Tech Stack:** Rust 1.99.1 workspace (10 crates, wry/tao), pnpm 10.28 + TypeScript 5.9.3 + Preact + vitest, playwright-core e2e in `tools/e2e`, GitHub Actions (`.github/workflows/build.yml`).

**Spec:** `docs/superpowers/specs/2026-11-23-release-hardening-design.md`

**Execution:** subagent-driven. The owner delegated the choice; tasks are independent and a wrong baseline would misdirect every later phase, so each task gets a fresh reviewer.

## Global Constraints

- Preserve the uncommitted `packages/catalog.json` change and untracked `prompts/`. No stash, reset, checkout or overwrite in the main checkout.
- Builds run in a detached worktree with `CARGO_TARGET_DIR` under the session scratchpad and a disposable `MINI_HOME`. Remove the worktree and target directory when the phase ends.
- At most five files per task. Re-read a file before editing it. Verify after editing.
- No push, tag, publish or deploy. `gh` is used read-only.
- A failing test is never weakened or deleted to make a gate pass.
- Proof is a scripted run. Report what was not run.

## Review Focus

1. **An e2e script that passes without checking anything** (dev host instead of the real binary, or zero `check()` calls). Expect: the baseline records which host each script used and its check count. Owned by Task 2.
2. **A gate that exits 0 when a step is skipped** because a tool is missing (`cargo-deny`, Chrome, Biome). Expect: a missing tool fails the gate with the tool's name. Owned by Task 4.
3. **A lint baseline that silently grows.** Expect: one more warning than the recorded count fails the gate. Owned by Task 5.
4. **The gate mutating the developer's checkout** (`pnpm build` rewrites `packages/catalog.json` and `*.minipkg`). Expect: the gate reports a dirty tree it caused, and does not hide it. Owned by Task 4.
5. **CI green on macOS while Linux or Windows is red and unnoticed.** Expect: each platform's result is a separate line in the baseline and in the CI summary. Owned by Tasks 1 and 6.

---

## Phase 0: Baseline (no product code changes)

### Task 1: Static and unit baseline

**Files:**
- Create: `docs/release/baseline-2026-11-23.md`

**Interfaces:**
- Produces: a results table with columns `Check | Command | Result | Counts | Log`, and a section `## CI` with the latest `build` workflow conclusion per platform. Task 2 appends to this file.

- [ ] **Step 1:** Create the worktree: `git worktree add --detach <scratchpad>/baseline HEAD`. Record the commit hash at the top of the report.
- [ ] **Step 2:** In the worktree run, in order, capturing each log to `<scratchpad>/logs/<name>.log` and continuing after a failure: `node tools/check-case.mjs`; `pnpm install --frozen-lockfile`; `pnpm typecheck`; `pnpm build`; `pnpm test`; `cargo build --workspace --locked`; `cargo test --workspace --locked`; `cargo clippy --workspace --all-targets --locked` (count warnings and errors; do not pass `-D warnings`); `cargo deny check` if installed, else record "not installed".
- [ ] **Step 3:** Run `gh run list --workflow build.yml --branch main --limit 5` and `gh run view <latest> --json jobs`. Record each matrix job's conclusion. If `gh` is unauthenticated, record that.
- [ ] **Step 4:** Write the table. Each row: exact command, pass/fail, counts (tests passed/failed/ignored; warning count), first failing item.
- [ ] **Step 5:** Verify: every command in Step 2 has a row; no row says "pass" without a log path.

### Task 2: End-to-end baseline

**Files:**
- Modify: `docs/release/baseline-2026-11-23.md` (append `## End to end`)

**Interfaces:**
- Consumes: the worktree and `target/debug/mini` binary from Task 1.
- Produces: a table `Script | Host (real binary / dev host) | Checks run | Result | First failure`, one row for each of the 32 files in `tools/e2e` (`lib.mjs` and the two non-test helpers are listed as "helper").

- [ ] **Step 1:** For each `tools/e2e/*.e2e.mjs`, read its header comment and `tools/README.md` to find its required arguments (`--binary`, `--out`, `--evidence`) and whether it needs the real host or a local `mini portal`.
- [ ] **Step 2:** Run each script one at a time with `MINI_SHOTS` and `--out` under the scratchpad, a 10-minute timeout, and `--binary <target>/debug/mini` where supported. Capture the log.
- [ ] **Step 3:** Record result, check count, host kind and first failure. A script that needs something unavailable is `not run` with the reason, never `pass`.
- [ ] **Step 4:** Append `## Not covered`: every app in `apps/` and every area in the spec's matrix table that no script exercises.
- [ ] **Step 5:** Verify: 32 files accounted for; totals line matches the rows.

### Task 3: Baseline review and Phase 0 report

**Files:**
- Modify: `docs/release/baseline-2026-11-23.md` (add `## Summary` at the top)

- [ ] **Step 1:** A fresh reviewer re-runs three rows chosen from the failures and three from the passes and confirms the recorded result.
- [ ] **Step 2:** Write the summary: totals, blockers by the spec's definition, what was not run, and the clippy and CI state that Phase 1 depends on.
- [ ] **Step 3:** Remove the worktree and target directory. Commit `docs/release/baseline-2026-11-23.md`, the spec and this plan.

---

## Phase 1: The gate

### Task 4: `tools/gate.sh`

**Files:**
- Create: `tools/gate.sh`
- Create: `tools/gate.test.sh`
- Modify: `tools/README.md` (one table row and a usage block)

**Interfaces:**
- Produces: `tools/gate.sh [--fast] [--e2e] [--binary <path>]`. Exit 0 only if every step passed. `--fast` runs check-case, typecheck, lint, `pnpm test`, `cargo clippy`, `cargo test`. Default adds `pnpm build`, `cargo build`, `cargo deny check`. `--e2e` adds the e2e list from `tools/e2e/gate-list.txt` (Task 6). Prints one line per step: `PASS|FAIL|MISSING <step> <seconds>s`, then a summary. A required tool that is absent prints `MISSING` and fails the gate.

- [ ] **Step 1:** Write `tools/gate.test.sh` with three cases using a `GATE_STEPS_OVERRIDE` environment variable that replaces the step list with stub commands: all stubs succeed → exit 0 and "PASS" lines; one stub fails → non-zero exit, later steps still run, summary names the failed step; a stub naming a non-existent tool → `MISSING` line and non-zero exit.
- [ ] **Step 2:** Run `bash tools/gate.test.sh`. Expected: fails, `tools/gate.sh` not found.
- [ ] **Step 3:** Implement `tools/gate.sh` (bash, `set -u`, no `set -e`; run every step, collect results). After the steps, run `git status --porcelain` and print any path the gate itself dirtied under a `DIRTIED` heading.
- [ ] **Step 4:** Run `bash tools/gate.test.sh`. Expected: three cases pass.
- [ ] **Step 5:** Run `tools/gate.sh --fast` on `main`; the result must match the Phase 0 baseline for the same checks.
- [ ] **Step 6:** Commit.

### Task 5: Lint baselines

**Files:**
- Create: `biome.json`
- Create: `tools/lint-baseline.json`
- Create: `tools/lint-ratchet.mjs`
- Create: `tools/lint-ratchet.test.mjs`
- Modify: `package.json` (add `@biomejs/biome` pinned to an exact version, and `"lint": "node tools/lint-ratchet.mjs"`)

**Interfaces:**
- Produces: `node tools/lint-ratchet.mjs [--update]`. Runs Biome (`biome lint --reporter json`) and `cargo clippy --message-format json`, counts diagnostics per rule, compares with `tools/lint-baseline.json` shaped `{ "biome": { "<rule>": n }, "clippy": { "<lint>": n } }`. Exits non-zero if any count exceeds its baseline or a new rule appears; prints rules whose count dropped and tells the developer to run `--update`. `--update` rewrites the file and refuses to raise any count.
- Exported for tests: `compare(baseline, current) -> { worse: string[], better: string[] }`.

- [ ] **Step 1:** Write `tools/lint-ratchet.test.mjs` (node:test): equal counts → `worse` empty; `{a:2}` vs `{a:3}` → `worse` is `["a"]`; a rule absent from the baseline → in `worse`; `{a:3}` vs `{a:1}` → `better` is `["a"]`; `--update` given higher counts leaves the file unchanged and exits non-zero.
- [ ] **Step 2:** Run `node --test tools/lint-ratchet.test.mjs`. Expected: fails, module not found.
- [ ] **Step 3:** Add `biome.json` with the recommended rule set, formatter disabled, and `files.ignore` covering `node_modules`, `dist`, `target`, `packages`, `spikes`. Implement `tools/lint-ratchet.mjs`.
- [ ] **Step 4:** Run the tests. Expected: pass.
- [ ] **Step 5:** Run `node tools/lint-ratchet.mjs --update` once to record today's counts, then `pnpm lint`. Expected: exit 0. Wire `pnpm lint` into `tools/gate.sh` in place of the bare clippy step.
- [ ] **Step 6:** Commit. No existing diagnostics are fixed in this task.

### Task 6: CI wiring and the e2e gate list

**Files:**
- Create: `tools/e2e/gate-list.txt`
- Modify: `.github/workflows/build.yml`
- Modify: `CONTRIBUTING.md` (the gate is required before merge)

**Interfaces:**
- Consumes: `tools/gate.sh` from Task 4; the pass list from the Phase 0 baseline.
- Produces: `tools/e2e/gate-list.txt`, one script path and its arguments per line; only scripts that passed in Phase 0. Scripts are added as Phase 3 fixes them and never removed without a recorded reason.

- [ ] **Step 1:** Write `gate-list.txt` from the baseline's passing rows.
- [ ] **Step 2:** In `build.yml`, add a `gate` job on `macos-15` that installs Chrome's path into `CHROME`, runs `tools/gate.sh --e2e`, and uploads logs and screenshots as an artifact on failure. Add a step to the Linux and Windows matrix entries that runs `tools/test-install.sh` and `tools/test-install.ps1` respectively. Add a final job that writes a per-platform result table to `$GITHUB_STEP_SUMMARY`.
- [ ] **Step 3:** Validate the workflow file with `actionlint` if installed, otherwise parse it as YAML and record that `actionlint` was not run.
- [ ] **Step 4:** Run `tools/gate.sh --e2e` locally. Expected: exit 0, every listed script `PASS`.
- [ ] **Step 5:** Commit. The CI job is unproven until the branch is pushed, which needs the owner's go-ahead; say so in the phase report.

---

## Phase 1 exit

`tools/gate.sh --e2e` exits 0 on `main` locally; lint baselines are recorded; the CI change is committed and awaiting a push. The Phase 1 report lists each red item from Phase 0 that the gate currently excludes, which becomes the opening backlog for Phase 3.
