# Task 16 report
Built: worker.ts calls observeBots after a bot run is saved (bounded look, THRESHOLDS.alertSweepBudgetMs) and in the health sweep after backfillStamps. Alerts go out as high-priority island activity (start then end with dismissAfterMs), honouring do-not-disturb (Ruling 23).
Files: apps/agent/src/worker.ts, apps/agent/test/run-health-alerts-worker.test.ts (8 tests).
Commands: vitest run test/run-health-alerts-worker.test.ts (8 passed); pnpm --filter @mini-app/agent typecheck (clean); full agent suite 5306 passed, 63 skipped, 0 failed; pnpm lint:style (216 files, zero new debt); CARGO_TARGET_DIR=/private/tmp/run-health-target pnpm lint ok (biome 15616, clippy 77).
Fixed: the first lint run rose noNonNullAssertion by 5; I replaced the test's `!` with `.at()?.`.
Rulings: none. Concerns: none.
