
## Fix round 1

Commands (same worktree, env exports as before):
- `pnpm lint` -> exit 0. `lint-ratchet: biome 12467 diagnostics in 75 rules; clippy 98 in 40 lints` / `lint-ratchet: ok` (no baseline change).
- `pnpm typecheck` -> exit 0.
- `bash tools/gate.sh --fast` -> exit 0: PASS check-case 0s, PASS typecheck 35s, PASS lint 2s, PASS test 65s, PASS cargo-test 197s.
- `node tools/e2e/app-release.e2e.mjs --binary $CARGO_TARGET_DIR/debug/mini` run 1 (after `cargo build --locked -p mini`): 58/58 checks, 2 known gaps. Run 2: `58/58 checks passed, 2 known gaps` (GAP [compat], GAP [migration]).
- Docs: docs/release/open-items.md (app-release row struck, "Found during Phase 3" table with rollback/upgrade/disable rows), docs/release/EVIDENCE.md (RL-11 verified; Sizing unproven 239->238, verified 113->114, Release unproven 14->13), tools/e2e/gate-list.txt note changed to "58/58 ... 2 known gaps" (not changed in the first commit).
- Upgrade trace: `apps::finish_install_with` apps.rs:915; app_upsert 1003; previous dir removed 1007; no stop before either.
