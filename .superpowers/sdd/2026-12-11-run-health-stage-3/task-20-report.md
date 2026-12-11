# Task 20: stage 3 gates

Built `apps/agent/test/run-health-stage3-gates.test.ts` (14 tests, one per gate in the plan: stamps with version/cost, strip, alerts off by default incl. manifest, throttling/coalescing/no double alert/closed text, circuit Issue, deterministic triggers, tuning values, guarded settle, off means not recorded, locked store). Tests only; no source changed.

Commands: typecheck (0 errors); full agent suite 361 files passed / 7 skipped, 5348+14 tests passed / 63 skipped; lint:style ok; lint ratchet ok (biome 15616, clippy 77).

Rulings: (1) Gate 9 raises the floor at `p.now() + 5` in the test: FakePlatform's clock gives the run's start and the floor the same tick, and a run that starts at exactly the floor is stamped (`startedAt >= floor`). Real-world risk is a same-millisecond tie only.
Concerns: that `>=` tie is worth a look in a later stage.
