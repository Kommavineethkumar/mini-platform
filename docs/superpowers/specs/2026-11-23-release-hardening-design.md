# Release hardening: Mini's first public beta

Date: 2026-11-23. Owner: Vinny. Status: awaiting approval.

## Intent

Mini has more features than it has proof. About sixty prompts were merged in a few days, many by subagents, and several were never checked against their briefs. The goal is a public macOS beta in which every feature a user can reach has been run end to end, and anything that could not be proven is hidden rather than shipped broken.

Quality and a complete, honest feature set come before speed and before new features.

## Goals

1. A feature evidence matrix covering every reachable feature, each row marked `verified`, `fixed`, `hidden` or `blocked`, with the command or run that proves it.
2. A merge gate that every change passes before reaching `main`.
3. The pending prompts finished: 2–5, 29, 32, 34, 39, 43, 51–52, 54–55, 60 (verify and close gaps) and 61–70 (build new).
4. A rehearsed release: clean install, upgrade over the previous build, rollback, uninstall, on macOS.
5. Windows and Linux test infrastructure built and running in CI, with results recorded, so those platforms can follow.
6. A third party can build, test, pack and publish an app using only `developer/` docs and the SDK.

## Non-goals

- A Windows or Linux public release. Their results are recorded, not gating.
- New features beyond prompts 61–70.
- Visual redesign. UI changes are limited to fixing defects.
- Publishing, tagging, pushing or deploying. Each of those needs Vinny's explicit go-ahead at the time.

## Anti-goals

- Reporting a feature as working on the strength of unit tests or a code read. Only a live run counts.
- Merging feature work that has no e2e test.
- Weakening or deleting a failing test to turn a gate green.
- Describing Windows or Linux as supported on the basis of a compile.

## Constraints

- Preserve the uncommitted `packages/catalog.json` change and untracked `prompts/`. No stash, reset or overwrite of existing work.
- Standing rules: phases of at most five files per task, verification before any completion claim, re-read before edit, parallel subagents for work across more than five files.
- Subagents for the pending prompts run on Opus 5.5, each in its own git worktree.
- Builds use an isolated target directory and a disposable `MINI_HOME` profile so the working install is untouched. Earlier runs left 109 GB of build output; each track cleans up its own.
- macOS is the only machine available locally. Windows and Linux run on GitHub Actions runners.

## Approaches

1. **Harden first, features after.** Safest release; 61–70 arrive last.
2. **Two tracks behind one gate.** Hardening runs on `main` while subagents finish the pending prompts in worktrees; nothing merges without passing the gate; unproven features ship hidden. **Chosen**, because the missing piece so far has been the gate, not the order.
3. **Finish every prompt, then harden once.** Tests everything a single time but keeps `main` unstable longest and repeats the pattern that caused the problem.

## Design

### The merge gate

One script, `tools/gate.sh`, run locally and by CI. A change merges only when all of these pass:

- `node tools/check-case.mjs`, `pnpm typecheck`, `pnpm build`, `pnpm test`
- `cargo test --workspace --locked`, `cargo clippy --workspace -- -D warnings`, `cargo deny check`
- a JS/TS lint (Biome, added in Phase 1 with a baseline so existing code is fixed incrementally, not suppressed wholesale)
- the e2e suite in `tools/e2e`, including a test for the change itself
- for a prompt: each acceptance check in its brief, listed with evidence in the PR description

### The evidence matrix

`docs/release/EVIDENCE.md`, one row per feature, grouped by area:

| Area | Covers |
|---|---|
| Shell and host | launch, reopen, layouts, palette, search, settings, updates |
| Apps | each of the 26 apps: open, core task, persistence across restart |
| Portal | setup, enrollment, identity provider, projects, access, health console, private catalog |
| Collaboration | shares, reviews, inbox, decisions, dependencies, cross-Portal partner review |
| Agent harness | runs, interruption and resume, parent/worker, handoff, change sets, policy and budget, cross-team flows |
| Cross-app | intents and handoffs between apps, project home, research packets |
| Developer | create-app, SDK, dev host, testing, pack, publish, install from catalog |
| Release | install, upgrade, rollback, uninstall, signing, notices, SBOM |

Rows use four statuses, `verified`, `fixed`, `blocked` and `hidden`, plus a working status, `unproven`, for a feature with no passing script or test yet. `unproven` must be empty before the release cut; `hidden` is only for a feature actually removed from the user's reach, and the row names the policy or catalog entry that hides it.

Rows come from three sources: the handoff briefs, `docs/PUNCHLIST.md`, and what the running app actually exposes. A feature with no row is a finding.

### What counts as proof, and what counts as a blocker

These are the author's calls, made after a reviewer's read of this document.

- **Proof is a scripted run.** A row is `verified` or `fixed` only when a script in `tools/e2e` (or a Rust or vitest test that drives the real code path) passes. A manual walk counts only where automation is impossible, such as an OS permission prompt, and is recorded with a screenshot and the exact steps.
- **Phase 2 sizes Phase 3.** There are 32 e2e scripts and 26 apps, so many rows will have no script. Phase 2 reports the count of unscripted rows before Phase 3 starts; writing those scripts is part of Phase 3.
- **A blocker** is any of: data loss or corruption, a security or privacy leak, a crash or hang, or a core flow a user cannot complete. Everything else is ranked by the punch list and can ship as a known issue.
- **Baseline failures do not stop the second track.** Phase 4 starts with Phase 2. Phase 5 starts only once the gate from Phase 1 exists.
- **CI calls the gate; the gate does not call CI.** `.github/workflows/build.yml` runs `tools/gate.sh` on macOS. Its Linux and Windows matrix entries stay `continue-on-error`. No workflow runs e2e today, so that is new work; if the scripts cannot run on a hosted runner inside the 90-minute limit, e2e stays a local gate and the document says so.
- **Lint baselines are measured, not assumed.** Phase 0 records the current clippy warning count. If the tree is not clean, clippy gets the same treatment as Biome: a recorded baseline that may only shrink. `deny.toml` already exists.
- **Signing follows the repository.** `docs/RELEASING.md` says the direct beta is self-signed and unnotarized with a Minisign-signed checksum manifest. Phase 7 rehearses that path unless Vinny chooses Developer ID.

### Hiding what is not proven

A feature that fails and cannot be fixed inside its phase is removed from the user's reach through the existing policy and catalog mechanisms, and its row says `hidden` with the reason. Vinny sees the hidden list before the release cut and can overrule any entry.

### Phases

Each phase ends with a short report: what ran, what passed, what did not run. Irreversible steps wait for approval.

| Phase | Work | Exit |
|---|---|---|
| 0. Baseline | Re-run every check on current `main` in an isolated worktree. Run all 32 e2e scripts. Record failures without fixing. | Baseline report with real numbers |
| 1. Gate | `tools/gate.sh`, clippy and Biome config, CI wiring, e2e in CI on macOS. Windows and Linux jobs run build, unit tests and install scripts. | Gate green on `main`, or every red item ticketed |
| 2. Matrix | Build `EVIDENCE.md`; walk every row live on macOS. | Every row has a status |
| 3. Fix | Work the failures in ranked order: data loss and security, then broken core flows, then the punch list's foundation ranking, then polish. | No open blocker rows |
| 4. Pending prompts A | Opus 5.5 subagents verify 2–5, 29, 32, 34, 39, 43, 51–52, 54–55, 60 against their briefs and close gaps, including the four known ones from the merge audit. Runs alongside Phases 2–3. | Each prompt `verified` with evidence |
| 5. Pending prompts B | Opus 5.5 subagents build 61–70, one worktree each, in dependency order. | Each passes the gate, or stays unmerged |
| 6. Developer path | A fresh subagent, given only `developer/` and the SDK, builds and publishes a small app. Every place it gets stuck is a defect. | The app installs from a catalog and runs |
| 7. Release rehearsal | `docs/RELEASING.md` checklist steps 1–4 on macOS; adversarial review of the whole diff; blast-radius check; go/no-go. | Go/no-go with evidence per gate |

Phases 4 and 5 are the second track. A prompt from 61–70 that has not passed the gate when Phase 7 starts waits for the next release.

### Skills in use

- `poteto-mode`: working style, multi-phase plan and autonomous-run playbooks, worker briefs.
- `pstack-create-verification-skill`: turns the evidence matrix into a repeatable harness in Phase 2.
- `pstack-blast-radius`: before each merge in Phase 3 onward.
- `pstack-interrogate`: adversarial review in Phase 7.
- `pstack-correct`: when the same mistake shows up twice, add the smallest guard to the gate.

## Left to the builder

- The exact Biome rule set and how the baseline is recorded.
- How e2e scripts are grouped and parallelised in CI.
- The order of prompts 61–70, from the dependencies stated in their briefs.
- Which mechanism hides each unproven feature.

## Open decisions for Vinny (not blocking Phase 0)

- Signing mode for the beta: the default is the self-signed, unnotarized path in `docs/RELEASING.md`. Say so if you want Developer ID with notarization instead.
- Where the release draft is published.
- Whether the first beta includes cross-Portal features, which need a second Portal to rehearse.
