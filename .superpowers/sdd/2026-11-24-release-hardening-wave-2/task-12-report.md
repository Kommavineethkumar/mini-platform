# Task 12 report: host-version range (`minHost`, `maxHost`) refused at install and update

Branch `release-hardening`. Commits: ca8e5fa3, 3c40c61a, 0c1f9c83, 0d8cf571, 76f36a4f, 9a64590d, 276e19d5, and the commit holding this report.

## Per-step account
1. Hold check: settled by ruling 8 (branch isolated); edited `crates/mini-contract` and `apps.rs`, listed as merge risks.
2. Failing test first: `host_range_tests.rs` written with a stub `check_host_range`. `cargo test -p mini-host --lib host_range`: `test result: FAILED. 2 passed; 6 failed; 0 ignored; 0 measured; 448 filtered out` (the six: maxhost-below refused, minhost-above refused, inclusive at both ends, update outside refused, not-versions is a manifest error, developer-mode link held to the range).
3. Change (ca8e5fa3): fields in schema and `KNOWN_FIELDS`, validation, `check_host_range`, calls in `parse_package` and `dev_link`. After: `test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 448 filtered out; finished in 0.06s`.
4. Docs (3c40c61a), e2e (0c1f9c83), schema test count (0d8cf571), clippy ratchet (76f36a4f).
5. e2e twice at 76f36a4f: 81/81, 1 GAP, both runs (lines below). Records: 9a64590d (gate-list header), 276e19d5 (EVIDENCE RL-08 fixed, open-items struck, wave-2-log).

## Commands
- Env: `CARGO_INCREMENTAL=0`, `CARGO_TARGET_DIR=<scratchpad>/target`, `PATH` with `$HOME/.cargo/bin`.
- `cargo test --locked -p mini-host --lib host_range`; `cargo build --locked -p mini`; `node tools/e2e/app-release.e2e.mjs --binary $CARGO_TARGET_DIR/debug/mini --scratch <dir>` x2; `bash tools/gate.sh --fast` x3; `pnpm typecheck` (exit 0); `pnpm lint` (ratchet ok, clippy 98 after the fix).
- e2e run 1 and 2: exit 0, 81 checks, 81 passed, 0 failed, 1 GAP (`[migration]`), about 2 s, load 4.08 8.75 13.80.
- Gate runs: exit 1 (lint ratchet, fixed), exit 1 (6 ui/shell tests at load ~18; passes alone 2308/2308), exit 0 (247 s).

## Files changed (merge risks marked)
- RISK `crates/mini-contract/src/lib.rs`, `crates/mini-contract/src/schema.rs`; RISK `crates/mini-host/src/apps.rs` (uncommitted change in main's checkout); RISK `crates/mini-host/src/dispatch.rs` (1 line: `max_host: None` in `blank_manifest`).
- `crates/mini-host/src/apps/host_range_tests.rs` (new), `developer/manifest.md`, `docs/CONTRACT.md`, `sdk/types/index.ts`, `sdk/types/manifest.schema.json`, `tools/e2e/app-release.e2e.mjs`, `tools/e2e/gate-list.txt`, `docs/release/EVIDENCE.md`, `docs/release/open-items.md`, `docs/release/wave-2-log.md`.
- `packages/catalog.json` is modified in the worktree by the build and is deliberately not committed.

## Self-review notes
- One check function; all package routes funnel through `parse_package`; dev-link calls it directly; rollback is deliberately unchecked.
- Rows 2 and 4 of the paths table (confirm_install, portal-pushed per-app error handling) were read from the code, not exercised by a dedicated test.
- The P4 research document still lists the GAP.

## Concerns
See the wave-log section below (publish refuses outside-range packages; ui/shell load flake; unexplained 2 s e2e time).

---

## Task 12 (2026-11-25): an app outside its declared Mini range is refused at install and update

**What changed.** `minHost` and `maxHost` are now both manifest fields: in `KNOWN_FIELDS` and the schema (`crates/mini-contract/src/schema.rs`), validated in `Manifest::validate` (`crates/mini-contract/src/lib.rs`), documented (`developer/manifest.md`, `docs/CONTRACT.md`, `sdk/types/index.ts`, `sdk/types/manifest.schema.json`). One function, `check_host_range` (`crates/mini-host/src/apps.rs:115`), refuses a package whose range does not contain this Mini. The app-release e2e's GAP became 28 checks. Commits: ca8e5fa3 (code and Rust tests), 3c40c61a (docs), 0c1f9c83 (e2e), 0d8cf571 (schema test counts `maxHost`), 76f36a4f (clippy ratchet fix in the new test), 9a64590d (gate-list header), plus the record commit that holds this section.

**Semantics.** Both fields are optional; a manifest with neither behaves as before. Plain semver versions, not range expressions. `minHost` is an inclusive lower bound and `maxHost` an inclusive upper bound. Comparison is by semver precedence: build metadata is ignored (`0.1.1+7` equals `0.1.1`), and a pre-release sorts below its release (host `0.1.1-beta.1` is below `minHost 0.1.1`, inside `maxHost 0.1.1`, above `maxHost 0.1.0`). A value that is not a semver version, or `minHost` greater than `maxHost`, is a manifest validation error naming the field (`maxHost must be a version like 1.2.3, not "banana"`; `minHost 2.0.0 is above maxHost 1.0.0`). A refusal names the app, the range it declares and this Mini, with detail reason `host_too_old` or `host_too_new`; nothing is written (no row, no files, no grants). A refused update leaves the installed version in place, enabled, with its data.

**Every install and update path (8 listed).**

| # | Path | file:line | Through the one check? |
|---|---|---|---|
| 1 | Install (API, CLI, catalog, team-pushed, first-party first install): `begin_install_with_options` → `parse_package` | apps.rs:828 → apps.rs:107 | yes |
| 2 | Review confirm: `confirm_install` finishes a package already parsed in row 1 | apps.rs:891 | yes (checked when the review was opened, before anything is stored) |
| 3 | Update, manual and automatic: `begin_update` | updates.rs:455 (callers 550, 598) → apps.rs:107 | yes |
| 4 | Portal-pushed install in the catalog sync: `begin_install` | portal.rs:750 → apps.rs:828 | yes; a refused app is not installed, the error is per app |
| 5 | Bundled apps at startup: `refresh_bundled_installs` | apps.rs:707 → apps.rs:107 | yes; a refused bundled copy logs "was not refreshed" and the installed copy stays (a bundled app is built with this Mini, so this does not fire in practice) |
| 6 | Developer-mode link: `dev_link` (reads the folder itself) | apps.rs:1334 | yes, calls `check_host_range` directly |
| 7 | `mini app check` | appdev.rs:561 → apps.rs:107 | yes, same message |
| 8 | Rollback of a failed start: `rollback` | updates.rs:717 | no, by design: it restores the version that was installed before, which was accepted when installed |

Corrected in fix round 1: publish, `mini app check` and `parse_package` check the syntax only; see the Fix round 1 section.

**P4 acceptance checks (handoff lines 32-37, audit-a.md P4 table).** Only the range check is new; P4 as a whole is not verified.

| # | Check | Assertion | Status |
|---|---|---|---|
| 4.1 | Package, install v1, upgrade v2 | app-release.e2e.mjs:158, :172-:176 | proven (e2e) |
| 4.2 | Package trust (wrong checksum refused) | :153 | proven |
| 4.3 | Host version ranges | e2e :232, :254-:260, :264-:272; crates/mini-host/src/apps/host_range_tests.rs (8 tests) | proven for minHost/maxHost at install, update, developer-mode link. Not proven: other host versions |
| 4.4 | Permission changes reviewed | :156, :206-:215 | proven |
| 4.5 | Data migration, safe recovery | :313 prints GAP | not proven: no migration contract; only "data survives" is proven |
| 4.6 | Rollback | :186-:194 | proven |
| 4.7 | Neighbouring app/terminal not restarted | :143, :282, :292, :306, :308 | proven |
| 4.8 | Headless pilot | :162 | proven |
| 4.9 | Uninstall stops owned work | :278-:291 | proven (fixed in Task 4) |
| 4.10 | Matrix, rollback result, gaps documented | docs/research/prompt-04-app-release-pilot-2026-11-22.md | document only; its compat row is out of date (still the GAP); not updated here |
| 4.11 | Repeatable on supported host versions without rebuilding the host | none | not proven: the matrix across two host versions is deferred to Phase 7 because it needs two built releases |

**e2e runs** (binary built from HEAD 76f36a4f; `node tools/e2e/app-release.e2e.mjs --binary <debug mini> --scratch <dir>`). Host-range checks print as `ok [compat]` (24) and `ok [compat-update]` (4); the one GAP left is `[migration]` (host-run data migration).
- Run 1: exit 0, 81 checks, 81 passed, 0 failed, 1 GAP line, about 2 s, load average 4.08 8.75 13.80.
- Run 2: exit 0, 81 checks, 81 passed, 0 failed, 1 GAP line, about 2 s, load average 4.08 8.75 13.80 (3.91 8.63 13.73 after).
(An earlier pair at the same commit, before the final record edits, gave the same 81/81, 1 gap.)

**Gate runs (`bash tools/gate.sh --fast`).**
- Run 1: exit 1, 335 s. The lint step failed: `clippy::field_reassign_with_default` rose 3 → 4 (the new test). Fixed in 76f36a4f.
- Run 2: exit 1, 379 s, load about 18. check-case, typecheck, lint, cargo-test passed; test failed in 6 `ui/shell` tests in 5 files (2302 passed). `ui/shell` run alone afterwards: 2308 passed, 8 skipped, 0 failed. One failing test named in the output: "opening a view that is already open › posts view.params to its running frame, every time"; I did not capture the other five names.
- Run 3 (nothing else of mine running): exit 0, 247 s, all five steps PASS (load 7.10 9.92 14.47 at the end).

**`crates/mini-host/src/dispatch.rs` (1 line).** `blank_manifest()` builds a `Manifest` field by field; adding `max_host` to `Manifest` made it a compile error, so it gets `max_host: None`. A merge risk under ruling 8, with `crates/mini-contract` and `crates/mini-host/src/apps.rs` (the main checkout has an uncommitted change in apps.rs).

**Concerns.** (1) [Superseded by fix round 1: publish does not check the range.] (2) The P4 research document still shows the GAP. (3) The e2e wall time of about 2 s per run is what the shell measured; not independently explained. (4) Run 2's ui/shell failures are load timeouts, not reproduced alone.

## Fix round 1 (final)
Code commit d009de05 (after 57b2e832). Details are in docs/release/wave-2-log.md, "Fix round 1".
- `parse_package` callers: apps.rs:828 install (check yes), updates.rs:455 update (yes), apps.rs:710 bundled refresh (yes), apps.rs:1338 dev link (yes, direct), portal.rs:746 suggestion list (yes), portal.rs:771 publish (no), appdev.rs:561 `mini app check` (no; prints a note).
- Failing-first shown for each site; wording asserted exactly; pre-release example documented and tested; open-items entry for installed apps after a host upgrade and for rollback; UI shows the host's message (InstallFlow.tsx:43, ErrorNote :66/:93).
- e2e at d009de05: run 1 exit 0, 84/84, 1 GAP ([migration]), load 12.31; run 2 exit 0, 84/84, 1 GAP, load 12.31.
- Gates: cargo test -p mini-contract -p mini-host -p mini exit 0; cargo clippy workspace no new warnings (ratchet passes); typecheck 0, lint 0, `gate.sh --fast` 0 (check-case, typecheck, lint, test, cargo-test all PASS).
- Concerns: the e2e cannot publish out of range through the host (no HTTP publish route); cargo fmt --check reports diffs in files I did not touch (build.rs, other lines of appdev.rs).

