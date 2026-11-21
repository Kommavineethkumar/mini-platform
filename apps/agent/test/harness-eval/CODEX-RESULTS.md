# Codex live eval results

> Historical run (2026-11-17), before the provider-neutral gate. It predates the shared scenarios, the "estimated"/"unknown" usage labels and the live budget requirement; later live runs append to the generated report instead.

Validated on 2026-11-17, starting from commit `028e2a6`, using the logged-in Codex CLI with `gpt-6-astra` and low reasoning effort.

Command: `pnpm -C apps/agent eval:harness:codex`. All four scenarios passed. Stall recovery performed three unchanged reads, then produced a final answer after the corrective note. No harness bugs were found; no production source files changed.

Model: gpt-6-astra

| Scenario | Pass/fail | Model calls | Tool calls | Input tokens | Output tokens | Outcome |
|---|---|---:|---:|---:|---:|---|
| goal / read release | PASS | 4 | 4 | 0 | 83482 | done / end_turn / goal complete |
| hooks / denied write | PASS | 2 | 1 | 0 | 26831 | done / end_turn |
| stall / unchanged reads | PASS | 4 | 3 | 0 | 73610 | done / end_turn |
| plan / step updates | PASS | 3 | 5 | 0 | 19639 | done / end_turn |

Token counts are CLI aggregate estimates, recorded as output tokens without an input/output breakdown. An initial four-scenario run stopped the stall scenario at the inherited 60,000-token budget after three calls, before the correction could be delivered. Raising only the Codex eval budget to 250,000 resolved this configuration issue; the eight-step bound remains. No assertions were loosened.

Validation:

- Agent typecheck passed.
- Agent full suite: 1,412 passed, four live tests skipped; 75 test files passed and one skipped.
- Real Codex live suite: four passed, 13 model calls total, all stopped with `end_turn`.
- Offline gating tests intercepted fetch and Codex spawn, and confirmed all live tests skip without opt-in. The scripted Anthropic scenarios still pass.
- Repository-root `pnpm test` failed outside this change in `ui/kit/src/textScale.test.ts` (eight failures under Node 26's unavailable native localStorage). Retrying with `NODE_OPTIONS=--no-experimental-webstorage` passed that package but failed `apps/browser/src/viewHandoff.startup.test.ts` (one failed, 870 passed in the browser package): the expected second handoff acknowledgment was missing. Those unrelated files were left unchanged.
