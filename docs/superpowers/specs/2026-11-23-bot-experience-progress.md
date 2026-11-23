# Bot experience: progress log

Branch `t3/bot-experience-build`, worktree `/Users/vineeth-14679/.t3/worktrees/mini-platform/t3-c9af7dde-0748577617cd973d`.
Companions: `2026-11-23-bot-experience-design.md`, `-plan.md`, `-audit.md`, and `audit-sources/`.

Each phase lists what was done, what was verified and how, and what was skipped and why. A check is written as passing
only when it was run here and seen to pass.

## Phase 0: Baseline (done)

**Done**
- Copied the audit, design and plan, and the six source reports (`audit-sources/`), into `docs/superpowers/specs/`.
- `pnpm install --frozen-lockfile` (pnpm 10.28.0). `pnpm build` passes.
- Read `docs/AGENTS.md`, `docs/dev/CONVENTIONS.md`, `docs/dev/TESTING.md`, `docs/CHANGE_REQUESTS.md`.
- Cleaned `apps/agent/src/ui/BotStudio.tsx` before any structural change:
  - removed `BotHeader`, a wrapper nothing but one test used (the test now renders `BotPresence`);
  - `BotPresence` takes the controller always (its only caller always passed it), so the branch for "no controller" went;
  - removed the `onClose` prop of `BotStudioModal` (no caller passed it) and the `editing` prop of `BotFields` (same);
  - `PlaygroundTab.onChanged` is required (always passed); `BotStudioShell` is no longer exported (only used in the file).
  - `tsc --noUnusedLocals --noUnusedParameters` reports nothing for the file; it has no debug logs.

**Baseline, before any product change**

| Check | Command | Result |
| --- | --- | --- |
| Typecheck, kit | `pnpm --filter @mini/kit typecheck` | pass |
| Typecheck, Agent | `pnpm --filter @mini-app/agent typecheck` | pass |
| Tests, kit | `pnpm --filter @mini/kit test` | 18 files, 278 tests pass |
| Tests, Agent | `pnpm --filter @mini-app/agent test` | 115 files pass, 2 skipped; 1922 tests pass, 5 skipped |
| Lint ratchet | `pnpm lint` | ok: biome 12376 diagnostics in 75 rules; clippy 98 in 40 lints |
| Build | `pnpm build` | pass, 25 packages in the catalog |

No test fails at the baseline.

**Things to know about this machine**
- `pnpm lint` runs clippy, which needs `cargo` on `PATH` (`$HOME/.cargo/bin`) and `ui/shell/dist` to exist, because
  `mini-host` embeds it. On a fresh checkout it fails with a `mini-host` compile error until `pnpm build:ui` has run.
- `pnpm build` rewrites the tracked `packages/catalog.json` (the committed copy is behind the sources: Agent 1.8.0 there,
  1.9.0 in the manifest). I restore it after each build and do not commit it, so this branch does not carry a rebuild of
  every package. It is listed as a follow-up.

**Not run yet**: `tools/gate.sh`, the e2e scripts and the screenshots. They belong to Phase 8.

**After the cleanup**: Agent typecheck passes; the five Bot Studio test files (178 tests) pass.
