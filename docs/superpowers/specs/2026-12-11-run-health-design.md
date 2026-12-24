# Run health: noticing when an agent run went wrong

Status: Draft for the owner's review (2026-12-11). Nothing here is built. Companion to `docs/research/2026-12-11-raindrop-ideas-for-mini.md` (untracked; read as images, so fine detail from it is marked approximate).

Evidence convention. A claim about code carries `path:line`. Line numbers are approximate wherever the working tree is dirty. "Inferred" means reasoned from nearby code, not read. "Not verified" means nobody checked, and the builder must check before relying on it. "Not found" means searched for and absent.

**Binding versus approximate.** Binding: file paths, symbol and constant names, quoted decision and contract text, and wire shapes. Line numbers are navigation hints and may drift, especially in dirty files; a builder who finds a different line should trust the symbol.

## Intent

Today a Mini agent run can go wrong and nobody is told. A bot's circuit opens, a hand-off lands in the dead-letter list, a tool breaks for the third day running, and the only place it shows is a ledger row the owner has to go and read. Foreground chats are worse: a run that quietly stopped at a limit, or answered with nothing, just looks like a finished chat.

Run health is a thin layer over finished runs. It stamps each run with plain facts, applies a small set of rules to those facts, groups repeats into Issues, tells the person when something needs them, and (only when the person allows it) lets a cheaper model read finished runs and propose fixes.

### Decisions the owner has made (recorded, not reopened)

1. **Bots and ordinary Mini agent chats get this in the same release.** So the layer is run-level. It is not bolted onto the bot ledger.
2. **Mini may spend the person's tokens** on model-judged signals, custom signals and "Diagnose this run", but on cheaper models. This needs a deliberate cheap-model choice (none exists globally) with cost guardrails.
3. **A team-wide view is wanted**, on condition the person is in a team, and it lives in the portal. It conflicts with recorded decisions D7, D8, D19 and D35, so it needs a new recorded decision plus contract and portal changes.

Answers the owner gave on this draft (2026-12-11), also recorded and not reopened:

4. **The release is the whole stage list.** The stage order stays, but the release counts as done only after stage 8. Judged signals, Diagnose, custom signals and the portal build are inside the release, not below a cut line.
5. **Chats get a dry-run in this release**: "try this setting on my last N prompts". It needs a replay path for chats, which does not exist today, so it is a new stage (6b).
6. **The team view is opt-in per org, default off** (`agent.teamHealth` = `off|allow`, absent = off). A workspace aggregate shows only once at least 3 people report.
7. **Failure alerts are a plain Agent setting**, not a Labs row. Still off by default.
8. **The agent building this may run git and make the commits itself**, including the separate Step 0 cleanup commits. This is the owner's explicit exception to `docs/AGENTS.md:29` for this work; it does not change that rule for other lanes.

Everything else in the research doc stands. The research doc predates these decisions: it put model features last and optional, tied hits to the bot ledger, and treated chats as an extension. All three change here.

## Goals

- A person can see, on any finished run (chat or bot), what went wrong in plain words, without opening logs.
- Repeats become one Issue with a state, not a pile of rows.
- A bot owner hears about the few things that truly need them (circuit opened, dead letter, unattended run failed), once, not repeatedly.
- Every number is labelled with the model, bot version and cost that produced it.
- A bot owner can check a proposed edit against past inputs before saving it, and can undo an applied fix.
- A team lead in a team can see counts of what is breaking across the workspace, in the portal, without seeing any run content.

## Non-goals

- No bundled hosted analytics or telemetry service. No export to third-party tools.
- No per-person ranking, score, or leaderboard. (D37 is the Capital app's own principles, so it does not bind this feature; the same principle is applied here by choice.)
- No auto-applied fixes. Diagnose only proposes.
- No change to how runs execute, retry, or fail. This layer only reads.
- Not moving memory "dream" or compaction onto the cheap model in this work.
- No "problem" dot in the sidebar yet (`ui/sidebar.ts:18-45` knows only going/unread/interrupted/waiting; contract unverified).
- No dashboard "Needs you" source yet (needs a `docs/CHANGE_REQUESTS.md` row; `apps/dashboard/src/core/needs.ts` uses run status only).

## Anti-goals (what must not happen)

1. **False alarms that train people to ignore it.** Every rule must be deterministic, have a floor, and be checked against the owner's real runs before anything can alert.
2. **Surprise token spend.** No model call without a visible switch, a visible price and a daily cap. Default off.
3. **Run content leaving a device unasked.** Run text goes only to the person's own configured model (when they allowed it) and never to the portal. The portal gets closed-vocabulary counts only, and only with two consents.

## Constraints

- **Recorded decisions.** D7 (chats and terminal text encrypted at rest; handed to external tools only per configuration and approval; transcripts 30 days, audit 90). D8 (self-hosted deployments must be possible; the portal today is SQLite only because Postgres is not built, `docs/PORTAL_API.md:1016`). D19 (org admins cannot read a member's private memory; explicit share step). D35 (app-distribution answers, "Telemetry (Q6): none"; scoped to app distribution, not a global ban, but it gives no permission for a device-to-portal push). D37 (the Capital app's principles: no streaks, no surveillance, no guilt messages, no single score; it governs `dev.mini.capital` only, so here it is a design choice, not a rule).
- **Decision numbers.** D52 is not free: the canvas and channels branches each took D52 onward (cumulative commits: canvas `b32a8b5f3` D52-D56, `909d49b0d` D52-D59; channels `468792b4b` D52-D57, `05c10fd3c` D52-D61). On the integrated, unmerged branches `feat/canvas-expansion` and `feat/canvas-whimsical` the highest is **D81** (channels D52-D62, canvas D63-D81). On `main` the highest is D51. So the next free number is **D82 or later**, never D62. This spec writes the new record as **D-new**, a placeholder in all text; the integrator assigns the number at merge and does one find-and-replace. App and portal copy must not contain the number.
- **Contract and API docs** (`docs/CONTRACT.md`, `docs/PORTAL_API.md`, `docs/DECISIONS.md`) belong to the integrator lane. This spec proposes text. It edits none of them.
- **Lanes** (`docs/AGENTS.md`): `apps/agent` agent-app; `apps/portal` portal-app; `crates/mini-portal` portal-server; `ui/shell` shell-frame; docs, `crates/mini-contract`, `sdk/types` integrator. Cross-lane needs go as rows in `docs/CHANGE_REQUESTS.md` (`| # | From | Needs | Status |`). `docs/AGENTS.md` says "no git commands, the integrator commits", which conflicts with the owner's separate cleanup commits. So: the owner or integrator commits each phase. Builders do not.
- **Data protection** (`docs/design/data-protection.md`). Agent chats, runs and KV are sealed at rest. Whether *new* KV prefixes are sealed is not verified. Stage 1 must check the mini-store protect rules and stop if the new records land in plaintext. When the store is locked, compute and send nothing.
- **Gates.** `tools/gate.sh` (`--fast`: check-case, typecheck, lint ratchet, lint-style, JS tests, cargo test). Per phase: `pnpm --filter @mini-app/agent typecheck` and `test`, `pnpm lint` (`--update` only if the count fell), `pnpm lint:style` (zero budget for new files; tokens only), and for the portal `cargo test -p mini-portal` and `cargo clippy -p mini-portal`. Never `--workspace` until the full gate. E2E scripts join `tools/e2e/gate-list.txt` only after passing on the real binary. Agent tests are `*.test.ts(x)`; UI tests are mostly `*-ui.test.tsx` (15 files) but three are `*.ui.test.tsx` (`changes-discard`, `changes-worktree-remove`, `shared-action-rehearsal`). Both forms match the vitest default include, and each opens with `// @vitest-environment happy-dom` (preact, a fake `mini` stub). Name new ones `*-ui.test.tsx`. The lint baseline is not zero: `tools/lint-baseline.json` holds `noUnusedVariables` 36, `noUnusedImports` 47, `noUnusedFunctionParameters` 21, `noUnusedPrivateClassMembers` 2. The ratchet (`pnpm lint`) lets a count fall but never rise; `--update` locks in a fall (commit `6881c374d` did that for one). There is no ESLint config; Biome is the linter (`biome.json`).
- **Owner's phase rules.** At most 5 files per phase. Type-check and lint after each phase. Approval between phases. A separate dead-code cleanup commit before any structural refactor of a file over 300 lines. This spec stays at the stage level. File-level phases belong in the plan.
- **Dirty hot files** (uncommitted, owner's): `apps/agent/src/core/hook-config.ts`, `core/resume.ts`, `core/store.ts`, `ui/controller.ts`, `ui/copy.ts`, `ui/ChangesPane.tsx`, `ui/ReplayScrubber.tsx`, `ui/run/OutputViewer.tsx`, `ui/WorkView.tsx`, many agent tests (the 8 dirty agent source files match `git status`; `crates/mini-portal/tests/partner_review.rs` is dirty too but not touched here), and portal files (`apps/portal/src/kitx.tsx`, `sections/Devices.tsx`, `sections/Members.tsx`, others). The `git status` shown to me was truncated at 81 entries, so this list may be incomplete. Verified clean: `core/loop.ts`, `worker.ts`, `types.ts`, `settings.ts`, `pricing.ts`, `manifest.json`, `ui/RunView.tsx`, `ui/parts.tsx` (these are not under `ui/run/`; that folder holds `OutputViewer.tsx`, `RunClock.tsx`, `branches.ts`, `model.ts`), `ui/bot.ts`, `core/bot-ledger.ts`.
- **File sizes** (all over 300 lines, so each needs a Step 0 cleanup commit before structural edits): `loop.ts` 3546, `worker.ts` 2644, `store.ts` 2754, `types.ts` 1893, `controller.ts` 6505, `controllerBots.ts` 927, `BotStudio.tsx` 1438, `bot.ts` 800, `parts.tsx` ~796, `Inspector.tsx` 578, `RunView.tsx` 421, `resume.ts` 405, `crates/mini-portal/src/http.rs` 5780.

## Approaches considered

Three architectures were drafted and scored by three judges.

1. **Run-first core** (score 21). One stamp per run, rules over stamps, everything else hangs off that. Strong on data model; weak on switches and rollback.
2. **Owner-experience first** (19.5). Starts from the screens. Good surfaces; leaned on the Labs gate, which hides the layer from the chat users the owner wants covered, and on a caller-supplied hook that has no product implementation.
3. **Risk-and-rules first** (21.5, **chosen**). Starts from false alarms, spend and consent: deterministic rules with floors, one spend switch, closed vocabularies, de-duplicated alerts, a two-consent team path. Grafted in: the stamp record and recent-runs ring from (1), and the Noticed marker, single health vocabulary and per-version strip from (2).

Earlier alternatives from the research doc §7.2 (wording approximate; read as images), one line each:
- Judge-with-a-model first, no rule layer: rejected. Costly, noisy, and a model-only layer cannot be checked against real runs.
- Build a bundled hosted analytics service (Raindrop style): rejected. Run content would leave the device; conflicts with D7/D35.
- Export runs to a third-party tool or MCP: rejected. Same reason.
- Use a user-configured Stop hook as the seam: rejected. Opt-in per user, never sees circuit or dead-letter events (`core/hook-config.ts`, `loop.ts` ~3239, 1445, 1582, 2608).
- Trajectories, embeddings, PII redaction: rejected as unneeded for counts and rules.

## The design

### 1. Where it hooks in (the settle seam)

`runTurn` in `apps/agent/src/core/loop.ts` (~470-486) is a thin wrapper over `dispatchTurn`, inside `try/finally` with no catch. After it, `if (!input.options.parent)` emits a `settled` event and calls `input.options.hooks?.onSettled?.(...)` through `boundedHook` (`core/hooks.ts`; 5 s default, 30 s cap) in its own try/catch. The hook type is at `types.ts:1286`.

Checked, and why the caller-supplied hook cannot be the seam:
- `onSettled` has no product implementation. Only tests set it (`test/hooks-hardening.test.ts`, `test/harness-v2-core.test.ts`).
- Hooks are stripped or wrapped on resume (`resume.ts:71`), bot-test (`bot-test.ts:195`), team-turn and playbook-run.
- A thrown `dispatchTurn` skips both `settled` and `onSettled`.

So the design uses a **direct guarded call in `runTurn`**, after the settled emit, in its own try/catch. It is skipped for sub-agent runs (`options.parent`; children roll up into the parent), ephemeral runs, sandbox runs and dry runs. Three supports:

- **Idempotent stamper.** A pure function `factsOf(run, conversation)` keyed by run id. Settle, backfill and dry-run replay all call it. Writing the same run twice yields the same record.
- **Backfill sweep** for thrown dispatches and for runs saved directly (`resume.ts:171` calls `saveRun`). Backfilled stamps carry `backfilled: true`. **Not found:** where the worker's idle or periodic sweep runs, and what API enumerates runs outside `store.ts`. Locating both is the first task of stage 1 and is listed under "Left to the builder".
- **`observeBot` diff.** Bot health changes in three places, all inside a retryable `modifyConversation` mutator: `worker.ts:654`, `store.ts:218` (private `accountRun`, recovery path, called ~1146) and `resume.ts:271` (`settleResumedBot`). All call `updateBotHealthAfterRun` (`bot-engine.ts:620-645`; circuit opens at 632-634; default threshold 3). Rather than edit the dirty files, a small observer diffs `circuitOpen` and pending dead letters (`ensureDeadLetter` at `worker.ts:779`, 1182, 1283) after the write and emits alerts then, keyed on the idempotent `countedRunIds` check, so a mutator retry cannot alert twice. The uncommitted hunks in `store.ts` (~2568, 2592) and `resume.ts` (line 9, ~297-312) do not overlap those caller lines (inferred).

### 2. Data model

New agent-KV prefixes (the builder picks the names, e.g. `runstamp:` and `rh:`), declared in `manifest.json` and in the manifest `retention` array (`docs/CONTRACT.md` ~138-148: entries `{prefix` 1-100 chars, `class: transcripts|history`, `days?` 1-3650}, at most 32 entries; the `transcripts` class follows the person's `retention.transcripts.days`, default 30). `apps/agent/manifest.json` declares no retention today, so the stage that adds prefixes adds the array. Writes use `updateKv` (`store.ts:782`, non-atomic read-modify-write, already used by `bot-ledger.ts:5,123`, no `store.ts` edit needed). Counters, the ring, spend and alert de-duplication use `updateKvAtomic` (`store.ts:787-791`), which may throw or return `atomicUnavailable` on hosts without atomic storage (handle both; fail closed for spend).

The existing bot ledger cannot carry this: `bot-runs:<botId>` is bot-only, 200 entries (`MAX_BOT_RUN_ENTRIES`), and has no USD. `bot-payload:<runId>` holds 50 payloads (`MAX_STORED_PAYLOADS`) of at most 16 KiB (`MAX_LEDGER_PAYLOAD_BYTES`).

Record shapes (names indicative):

| Record | Holds | Limits |
|---|---|---|
| `stamp` per run | run id, subject, `model`, `fallbackUsed`, `escalated`, `botVersionAt`, `instrHash`, status, reason, counts (steps, tool errors, attempts), `costUsd`, `costEstimated`, rule hits `[{id, level}]`, `backfilled?` | counts, enums and ids only. ≤ ~1-2 KiB |
| recent ring | compact rows per subject for median and "3 of last 5" checks | ~1000 rows total |
| `issue` | fingerprint, signal id, subject, state (open/resolved/snoozed/muted/ignored), first/last seen, counts, "came back" flag | cap 200; fingerprint from closed values only (signal key + tool name or errorClass) |
| text records (separate) | judge reasons (≤120 chars), diagnoses, self-report notes (≤280 chars) | deleted with the run or conversation, not only by a daily sweep |
| judge record | per run: model, tokens, verdicts, evidence step ids | with run |
| diagnosis, change report | proposal, before/after table | with bot |
| custom signal defs | question text | ≤5, ≤200 chars each |
| spend ledger | per-day USD reserved and settled | per day |
| bot alert state | last seen circuit/dead-letter, last alert times | per bot |
| team share state | on/off, last payload sent verbatim | one per org |

Subject key: `bot:<botId>` or `chats` (with `chat:<convId>` for display). A cross-chat roll-up handles "the same tool is broken everywhere".

Retention: 30 days (matches D7 transcripts), plus the caps above. Free text is never in the stamp, so a stamp survives only as counts.

Run fields used (`types.ts`): `Run` at :265 (`status`, `reason`, `error`, `startedAt`, `endedAt`, `model`, `tokens`, `steps`, `origin`, `triggerSource`, `result`, `attempts`); `Step` at :120-175 (`StepStatus` includes "error" and "denied"); `RunStatus` at :112; augmentations `childJobs` (~1631), `cost`/`costBudgetUsd` (~1664; populated for every run through `costPlatform`, `loop.ts:1401`), `mail` (~1752), `work.taskId` (~1785), `changeSet` (~1787), `unresolved` (~1824). `unresolved` is set only when a *done* run left open failed changes (`loop.ts:1527-1529`). It is not a general failure signal. **Field names are re-read in stage 1; any rule whose field is absent is dropped.**

### 3. Preset rule signals

Computed from Run and Step only. Each has a floor so a single odd run does not shout. Level is `bad` (can show the Noticed marker) or `info` (detail view only).

| Signal | How it is computed | Level |
|---|---|---|
| `run_failed` | status failed; fingerprint = errorClass | bad |
| `unknown_outcome` | no terminal status. Shown as "outcome unknown", never "failed" | info |
| `stopped_by_limit` | reason in max_steps / cost_budget / max_cost / output_limit / token budget | bad |
| `repeated_tool_error` | ≥3 error steps for one tool in a run | bad |
| `broken_tool_across_runs` | same tool errored in 3 of the last 5 runs in scope | bad, Issue at once |
| `high_tool_error_rate` | error steps over tool steps above a floor | info |
| `retry_storm` | `attempts` ≥3 | bad |
| `no_progress_loop` | same tool and args repeated with no new result | bad |
| `empty_answer` | done, no final text, no tools, no change set | bad |
| `escalated`, `used_fallback_model`, `guard_tripped` | flags on run/steps | info |
| `undelivered_handoff`, `dead_lettered`, `circuit_opened` | bot only; from mail/work fields and bot health | bad |
| `cost_spike` | ≥5 earlier runs in scope, cost ≥3× median and ≥$0.02 | info |
| `slow_run` | same floors, duration ≥3× median and ≥60 s | info |
| `finished_clean` | the denominator | none |

Never signals: stopped by the person, waiting for approval or a question, interrupted. Dropped as too noisy: `user_rephrased`, `compaction_churn`, `approval_denied` (kept at most as info).

### 4. Issues

An Issue opens when a soft `bad` signal occurs in 2 of the scope's last 5 runs, or immediately for `broken_tool_across_runs` or a circuit opening. A single failure is shown on its run and is not an Issue until it repeats. An Issue auto-resolves after 5 clean runs in scope, or after a bot version change plus clean runs. If it recurs, it reopens marked "came back". States: open, resolved, snoozed, muted, ignored.

### 5. Failure alerts

- **Default: off** as a plain Agent setting (author's call; see Calls made). A plain setting avoids the cross-lane `ui/shell/src/state/labs.ts` change; a Labs row (precedents `labsNightCrew`, `labsWakeLater`, `manifest.json:3407,3435`, `labs.ts:801-848`) is the alternative. Graduate to default-on after one release if false-alarm data is clean.
- **Channel:** the island "needs" state, so host do-not-disturb and native rules apply. Path: `loop.ts:1141-1143` (`island` helper), `loop.ts:1567`, `platform/worker.ts:149-150` into `ctx.cap("notify","island",...)`. The island is the only built-in default push; a circuit opening and dead letters emit nothing today. User command hooks (`hook-config.ts`, Stop/Notification) are a separate opt-in channel and never see those events. First-party notifications are not exempt: under DND (`dnd.enabled/until`) or system DND only `urgent` passes, and island text here is not urgent, so DND wins (`docs/CONTRACT.md:804,835`). Native banners are off by default, limited to 6 an hour per app, and show a neutral `glance` line unless Show details is on. User hooks are not exempt either; they simply never see these events.
- Amended 2026-12-12 (stage 4): the channel is a declared top-bar activity (`topbar.activities`, priority `high`, never `urgent`) fired through a disabled `rh.alert.*` schedule entry (`schedule/run`, then the entry is removed), not the island "needs" path named above. Why: the host's do-not-disturb gate covers declared activities and native banners (`delivery.rs`, `proactive.rs`) and does not cover `notify/*`, so the island path would not have been silent. A drop under do-not-disturb is still not retried or queued.
- **Triggers (deterministic only):** circuit opened; dead letter exhausted; an unattended run failed. Never judged hits. Never foreground chats.
- **Throttle:** one per issue per 6 h; one per bot per hour; at most 3-5 per hour per device; coalesced into "N things need a look".
- Amended 2026-12-12 (stage 4): the per-issue, per-bot and per-device limits are unchanged; "coalesced into 'N things need a look'" becomes: several things at once are one alert reading "Several things need a look", because a schedule event carries only `{ id, status, at }` and a declared text cannot hold a count.
- **Text:** closed templates, no run text.
- Amended 2026-12-12 (stage 4): the text is closed templates, no run text, and no bot name and no count until the host lets a worker pass event data (CR RH4).
- **Consent text:** the manifest `notify` reason, "Show progress in the island." (`manifest.json:3123-3125`), must be widened to cover this.
  - Amended 2026-12-12 (stage 4): the `notify` reason was widened in stage 3 (manifest 1.15.0; Amended 2026-12-12 (stage 5): 1.17.0 is the first release over origin/main that carries it) to "Show progress in the island, and, if you turn on failure alerts, tell you when a bot fails while you are away." The alert itself is a declared top-bar activity and does not use `notify`; `notify` is auto-granted (`AUTO_GRANTED` in `crates/mini-contract/src/lib.rs`), so the 1.17.0 bump delivers the new manifest content and does not re-prompt consent.

### 6. Version and cost stamps

Each stamp records model, whether fallback or escalation was used, `botVersionAt` (the latest bot-history version with `at ≤ run.startedAt`, or "edited-during-run" if saved mid-run), `instrHash`, and USD cost with `costEstimated`. Pricing (`core/pricing.ts`) flags every model `estimated` unless it is in the `modelPrices` setting. Ledger rows can show "v3 · $0.012". A per-version strip reads "v4: 14 runs · 2 problems · $0.011 avg", labelled "not a test, just what happened".

### 7. Self-report tool

`report_issue`, a virtual tool modelled on `escalate_model` (`loop.ts` ~1791-1803). Closed `kind` enum: missing_context, tool_broken, instruction_unclear, blocked, other. At most 3 per run. Note ≤280 chars. Local only, never sent to the portal. Registered in the virtual tools list and in `MAIL_RUN_FREE_TOOLS`. Shown in quotes as "The agent said…". The instruction that teaches the agent when to call it lives in the system prompt and costs a few tokens per run (builder measures).

### 8. Background model, spend cap and what is sent

No global cheap model exists today. Related, but not it: `memoryDreamModel` (`memory/config.ts:49,87,117`; `dream-run.ts:85`; empty means the chat's model), per-bot `botTriageModel` (`worker.ts:555`), `fallbackModel` (failover, not cheap). Cost is capped per run (`costBudgetUsd`) and per goal (`maxCostUsd`, `pricing.ts:70-78`) but not per day or per person. A daily ledger is new code.

**Resolution order:**
1. An explicit setting `backgroundModel` (`provider::model`, parsed by `parseModelKey`).
2. Otherwise the lowest-priced *known-price* model among the person's configured providers under a ceiling (input price + output price ≤ 6, context ≥16k), using `FAMILY_PRICES` (`pricing.ts:15-22`: haiku 1/5, gpt-5-nano 0.05/0.4, gpt-4.1-nano 0.1/0.4, gpt-5-mini 0.25/2). No new price rows are added, so the Rust table in `crates/mini-portal/src/gateway_proxy/pricing.rs` stays in step (`test/cost-observability.test.ts:218-226`). `FALLBACK_PRICE=[3,15]` (:24) is never a "cheap" price.
3. Otherwise none, and the layer stays rule-only. Never fall back to the chat's own model. Exclude `local_agent`.
An explicit Ollama model counts $0 against the cap.

Amended 2026-12-12 (stage 5): auto-pick only proposes. Spending needs the stored `backgroundModel`; an explicit id offered by two providers is refused as ambiguous. Per-call upper bounds use the larger figure of each range above (judge 3,000 in and 400 out; Diagnose 6,000 in and 1,200 out), and these bounds, the digest budgets and the byte-per-token estimate live in `THRESHOLDS` (`bg*` keys in `core/run-health.ts`).

**Cap.** `backgroundDailyBudgetUsd`, default $0.25 (0 = off). Reserve-then-settle through atomic KV in a shared day ledger. A typed `BgCapReached` ends the call with "skipped". A manual Diagnose may go to 2× the cap after an explicit "Run anyway for about $0.01".

**Per-call limits.** Judge ~1,500-3,000 tokens in, 300-400 out. Diagnose ~6,000 in, 700-1,200 out.

**What is sent.** A digest, never the transcript: no tool arguments, no tool output; stained and instruction-like text dropped; run text marked as untrusted; credentials stripped locally; strict JSON schema; no retry on invalid output; evidence step ids must exist. Org policy refusals (`allowedProviders`, `gatewayAllowedModels`, `maxTokensPerRun`, `blockSecretsInPrompts`, `budget_exceeded`) read as "skipped", never as a failed run. "Skip private chats" cannot be promised: there is no private routing rule in `crates/mini-caps/src/model/policy.rs` (not found).

**Visible spend.** "Background AI today: $x of $y" in Settings and the Issues header. Every spending button says "Uses <model> · about $0.003".

Amended 2026-12-12 (stage 5): the line is on the Issues tab's header row and in a read-only Settings entry (Apps, Background AI: a `settings-page` surface, because the host does not let a surface token save settings). The switch, the model choice and the preview are in the Issues tab.

**Not done here.** The host has task-keyed routing (`core:models/routing`) but the agent never sends `task`; adopting it needs a shell `ROUTING_TASKS` row and a `task` field on `CompleteRequest`, filed as a change request. The org gateway meter (`docs/PORTAL_API.md:1051-1058`, table `org_gateway_usage` keyed by org/workspace/user/day) has no purpose, run or signal dimension, so background spend cannot be read back from the portal, and the local ledger is the source of truth. Compaction uses the run's model and bot drafting uses the caller's model unpriced; both stay as they are.

### 9. Judged and custom signals

Judged presets: task_incomplete, unsupported_claim, ignored_instruction, needless_refusal, looping, user_frustrated. Plus up to 5 custom yes/no questions per person (≤200 chars). One call per run covers all of them. It runs on finished runs with ≥2 steps or tool-using chats, at most 20-40 calls a day (Amended 2026-12-12 (stage 5): this limit is stage 7a's to build, and 7a adds a `v: 2` ledger for it; stage 5's per-day ledger counts money only), queued and run outside the settle hook. Hits need confidence ≥0.7, are capped at severity 2, never alert, never go to the portal, and show as "Mini thinks…" with the model name and a "Not right" button (3 presses mute that signal in that scope).

### 10. Dry-run of an edit (bots)

Before saving a bot edit, replay up to 5 (max 10) saved ledger trigger payloads through the existing sandbox (`runSandbox` / `runBotSandboxTest`, ephemeral; `ui/bots/TestBench.tsx`) against the saved and the edited definition. Re-run the pure signal functions on both. Show a before/after table (same / better / worse, tokens, cost). Replays use the bot's own model, show an estimate and ask first, and are outside the cheap-model cap (said on screen). For chats, see 10b.

**Blocking check (read from code on 2026-12-11, not yet run as a test).** The sandbox stubs every write: `sandboxPlatform` (`core/bot-test.ts:64-86`) sends any action whose `sideEffect` is not `"none"` to `simulateDryRunTool`, and the loop does the same under `dryRun` (`loop.ts:2521`, `:2598`); memory writes, mail sends and background shells are skipped. **One leak found:** a person's configured hook commands. `loop.ts:967` loads them for every non-sub-agent run, dry or not, and they run through `p.runHookCommand` (`core/hook-config.ts:75`), which `sandboxPlatform` does not override. So a sandbox test today can run a real hook command. Stage 6 starts by closing this (no configured hooks in a dry, ephemeral run) with a failing test first. If it cannot be closed, stages 6 and 6b stop.

Amended 2026-12-24 (stage 6): built as "Check this change" beside Save on Bot Studio's Behaviour and Automation tabs (`2026-12-24-check-a-bot-edit-design.md`). What differs from the above: 5 inputs at most, with no choice of up to 10; an input the change does not touch is not run or paid for; one the edited trigger no longer takes is named with the reason instead of being compared; the bot's chat is taken back to before each input where that can be worked out; a bot with no recorded input uses its Test Bench cases; reports are not stored, for the same reason as in 10b; and a check with an outside agent on either side is refused. The hook leak named above was already closed (`loop.ts` loads no configured hooks in a dry or ephemeral run and `sandboxPlatform` has no `runHookCommand`; `test/sandbox-hooks.test.ts`). One other leak was found and closed: a sub-agent asked to work in its own git worktree made a real one.

### 10b. Dry-run of a setting change (chats)

Decided by the owner on 2026-12-11 (decision 7). Before changing a chat's model or effort, replay its last 3 prompts (max 5) with the current and the changed setting, and compare.

- **Entry:** a "Check this setting" link beside the model and effort controls. The person picks one change and how many prompts.
- **What is replayed:** each prompt and its attachments, on the conversation as it stood before that prompt, from the pure `rewindTo(conv, itemId, runs)` (`ui/rewind.ts`). If `rewindTo` refuses (history was compacted, or images were pruned), that prompt is skipped and the table says so. No fallback to an empty conversation.
- **Both sides are re-run,** not compared with the recorded run, so the comparison is like for like. A new `core/chat-test.ts` (`runChatSandboxTest`) reuses `SandboxKv` and `sandboxPlatform` (exported from `bot-test.ts`) and calls `runTurn` with `dryRun`, `ephemeral`, `memory: false`, `rememberTasks: false`.
- **Simulated:** every action with a side effect. Reads are real and see today's state.
- **Table:** as for bots (same / better / worse, tokens, cost), plus steps and "N writes simulated". Signals are the pure `factsOf` rules run on both sides. Dry runs are never stamped, never counted towards Issues, and never alert.
- **Storage:** `chat-check:<convId>`, last 3 reports, 30 days.
- **Cost:** 2 × N real turns on the chat's own models. Estimate first (from the recorded `Run.cost` and `estimatedPrice`), the person confirms, a time limit applies. Outside the cheap-model cap, said on screen.
- **Said on screen, every time:** one sample per side, so answers vary run to run; tools were simulated; the world has changed since the original turn. A chat whose replayed prompts changed files or ran a shell shows "Not comparable: this chat changes files" instead of a table, because later steps would read files the dry run never changed. Slash commands and `team:` prompts are left out.
- **First version:** model and effort only (both are window-level state in `controller.ts:475-517`, so the check passes them as run options and changes nothing until the person applies). Later: memory, mode, judged signals on the two sides.

Amended 2026-12-23 (stage 6b): built as "Move to another model…" (`2026-12-23-move-to-another-model-design.md`). Reports are not stored, and a check with a local agent is refused.

### 11. Diagnose

User-triggered, shows a cost estimate, uses the background model. For a **bot**, the proposal is a find/replace patch on `instructions` (within `BOT_VERSION_FIELDS`), validated locally, tested by dry-run first, and applied through `recordBotVersion` / `restorePatch` (`controllerBots.ts` ~145, ~168) so Restore undoes it. For a **chat**, the result is advice plus a copyable prompt, with no undo claimed (`ReviewCard` `applyReviewFix`, `controller.ts:4054`, is not undoable). Never auto-applies. If the spend switch is off, show the digest preview and offer to turn it on in one click.

Amended 2026-12-24 (stage 7b): built as "What went wrong?" (`2026-12-24-what-went-wrong-design.md`), beside the Noticed line, on a failed run, and on an open Issue for its latest run. What differs: a bot's change is not applied from the sheet; it lands in Bot Studio's unsaved draft, where Save keeps a version (`recordBotVersion`) and Restore undoes it, so the dry run of stage 6 is the person's to run on that draft and is not required first. The answer is kept in memory only, so there is no `diagnosis` record. The digest's answer now also leaves out a sentence that quotes a step's input or output in part. The preview in the sheet holds the bot's instructions and Mini's question (Call 21).

### 12. The switch set

| Switch | Default | Covers |
|---|---|---|
| Run health (rule signals, Noticed marker, Issues) | on | chats and bots; a kill setting plus "Clear run health data" |
| Let Mini read finished runs with a cheaper model | **off** | judged, custom, Diagnose; has "Preview a digest" |
| Failure alerts | **off** | circuit, dead letter, unattended failure |
| Let chats report problems (reportIssueChats) | **off** | chats only; bots have report_issue whenever Run health is on |
| Share health counts with my team | **off** | portal only; also needs org policy |

Amended 2026-12-12 (stage 4): this is the fifth switch; Run health off also turns off report_issue for everyone, the "The agent said..." display and the version and cost strip.

Amended 2026-12-12 (stage 5): the settings behind the "Let Mini read finished runs with a cheaper model" row are `backgroundAi` (the switch, off by default), `backgroundModel` (the model id, empty until chosen) and `backgroundDailyBudgetUsd` (a string, `0` meaning off). Stage 5 builds the resolver, the cap, the spend line and the preview, but the switch has no effect until stages 7a/7b add the first background call. A call also needs the person's confirmation of the model with its price (`bg:consent`, written by the Issues tab's consent step: a model typed in Settings is not used until then; Call 16).

Amended 2026-12-24 (stage 7b): the switch now covers one thing, a question the person presses for, and its words say so. The price shown with a model is that question's (`bgDiagnose*`), because it is the only call there is. The sheet writes the same `bg:consent`. A confirmation given so far was for questions a person presses for, so stage 7a, which reads runs unasked, must ask again.

Rule signals are on by default so chat users get them without a Labs flag. The one spend switch is what makes rollback simple: turning it off stops all model calls.

### 13. Team view (portal)

**Needs a new recorded decision first.** Proposed text for `docs/DECISIONS.md` (format: dated H2, then table `| # | Topic | Decision | Consequence |`, newest first). The id is **D-new**:

> ## 2026-12-11: Run-health counts to the org portal, opt-in (see 2026-12-11-run-health-design.md)
>
> | # | Topic | Decision | Consequence |
> |---|---|---|---|
> | D-new | Team run health | D35 Q6 "Telemetry: none" is scoped to app distribution: no data goes to Mini's vendor, a CDN or any third party. A device may send closed-vocabulary counts about its own agent runs to the org's own portal, and only when the org allows it (`agent.teamHealth`) and the person turns it on. Counts only: no text, titles, tool arguments, paths, URLs, tokens, cost or model-judged results. D7 and D19 still forbid content leaving. No per-person views, rankings or scores are built (the Capital app's D37 principle, applied here by choice, not required). | Portal gets a store, a route, a screen and a retention sweep. The person can see the last payload, stop sharing and delete what was sent. A silent device reads "no report", never "healthy". |
>
> A second record (D-new+1) covers the background model and daily cap consent, if the owner wants it recorded separately.

This must be approved, and the id re-checked in git, before any portal code. This spec does not edit `docs/DECISIONS.md`.

**Consent.** Two keys. Org policy `agent.teamHealth` (author's call: `off|allow`, absent = off; an admin can never force it on) and the person's own toggle. The toggle shows the exact next payload ("leaves this Mac / stays here"), a "Stop sharing and delete what was sent" action (`DELETE …?mine=1`), and keeps the last payload locally. Send nothing when locked, offline, signed out or outside a team context.

**Payload** (author's call). `PUT /orgs/{org}/agent-health/{workspaceId}/{day}` (UTC day; idempotent per org, workspace, user, device, day):

```
{ schema: 1, catalogue: <version>, day, workspaceId,
  items: [ { subject: "bot:<ownerId>/<botId>" | "bots" | "chat",
             runs, finished, failed, unknown,
             stopped: { <reason enum>: n },
             signals: { <closed RULE signal id>: n },
             issuesOpen, issuesResolved } ] }
```

At most 50 items, 4-8 KiB, `deny_unknown_fields`, secret scan, unknown catalogue keys become `other`, only enums and integers. **Excluded:** all text, titles, tool arguments, paths, URLs, judged, custom and self-reported counts, tokens, and cost (the gateway meter carries real spend; link to it, do not duplicate), and personal (non-project) chats. A bot reports into the org owning its registered workspace; a project chat via `projectWorkspace`; a device in several orgs sends one payload per org (multi-org behaviour not verified).

**Who sees it** (author's call). The person sees their own rows through a mine-only route. Workspace members see workspace aggregates and per-bot counts only where the bot is already team-visible (org `sharedBots` on; otherwise "A bot"). Org owner and admin see all workspaces. Approvers and guests do not. No per-person view, ranking or score for anyone, admins included (the D37 principle, applied by choice). One visibility rule for every role: a named per-bot row shows only when the effective org `sharedBots` is on (`PORTAL_API.md:1063`: when off, "a person's bots are theirs alone"), evaluated by the portal at read time; otherwise the row reads "A bot". Owners and admins differ only in scope (all workspaces). The `subject` `bot:<ownerId>/<botId>` reuses the portal's existing registered-bot identity (`PORTAL_API.md:226`); an unregistered bot folds into `"bots"`. A bot's id is its conversation id (`bot-ledger.ts:123`; `Conversation.bot === true`, `types.ts:462-463`). A minimum of 3 reporting people before a workspace aggregate shows (open question). Labelled "reported by devices", with last-report time and named missing devices.

**Portal work** (portal-server and portal-app lanes; nothing like it exists: no run-health store, route or screen). Precedents: check-digests (`crates/mini-portal/src/service/check_digests.rs`, `docs/PORTAL_API.md:298`; idempotent per project, checkKey, period; refuses secrets; audited by ids only) and the gateway meter. `service/agent_progress.rs` sits behind the opt-in Cargo feature `agent-progress-checkpoints` (`Cargo.toml:9-11`; rehearsal only, in no default or release build, not in `PORTAL_API.md`) and is a design reference only. Also existing: `crates/mini-portal/src/task_run_control.rs` (work-order bot-run control room), `ProjectHealth` (`apps/portal/src/types.ts:31`, `on_track|at_risk|off_track`, the project owner's own status; it is not run health, so do not reuse the name) and `/admin/health` (`http.rs:953`; unchanged). What decision 3 forces as new: the `teamHealth` store, route, screen and policy key, nothing more. Pieces needed:
- migration in `store/sqlite.rs` (SQLite only: `PORTAL_API.md:1016`; D8 only requires self-hosting to stay possible); service module `src/service/agent_health.rs` (name indicative); one-line `.route()` in `http.rs` (no more; it is 5,780 lines); permission entry in `perm.rs`; retention in `sweep.rs`.
- retention: 30 days, one constant in `sweep.rs` (author's call; it matches the 30-day transcript default in D7, and overturning it means changing one number). Per-day rows only; no history beyond that. Purge on stop-sharing, member removal, device revoke, offboarding (offboarding behaviour not read).
- audit by ids and counts only (webhooks receive every audit row).
- `docs/PORTAL_API.md` section with "Who sees it" lines; `docs/CONTRACT.md` policy key `agent.teamHealth`; Agent `manifest.json` `portal.api` reason string updated (it is consent text).
- Portal UI: section `teamhealth` next to `controlroom` (`apps/portal/src/perms.ts` `SectionId`/`ALL_SECTIONS`, `app.tsx` `SECTION_VIEWS`, `sections/*.tsx`, `portal.ts`, `types.ts`) plus an admin Overview tile.
- Device side: `portal.api` is worker-only (`platform/work.ts`, `workerPortal`), so the daily flush needs a worker-side trigger.

## What each person sees

### A chat user

On a finished chat run with a `bad` hit, a quiet line under the answer (banner stack in `ui/RunView.tsx` ~334-355; run body shared in `ui/parts.tsx` ~694-748; `ErrorNote` ~748):

```
 ◦ Noticed: a tool failed 3 times in this run.            [Details]
```
Details:
```
 What happened   search_files returned an error 3 times
 Also            Used the backup model
 Mini thinks…    (only if the switch is on)  "The question was only partly answered."  · model-x · [Not right]
 [Explain this run · Uses model-x · about $0.004]
```
Info hits appear only in Details. Stopped, waiting, interrupted runs show nothing. The Issues list (new view; a Settings or Inspector tab, see Left to the builder):
```
 Issues (2 open)                 Background AI today: $0.04 of $0.25
 ● search_files keeps failing    seen in 4 of last 5 chats    [Snooze] [Mute]
 ● Runs stopping at the step limit   2 of last 5            [Resolve]
```

### A bot owner

Everything above, plus in the bot ledger (`ui/bots/Ledger.tsx`) a version and cost on each row, and a strip per version:
```
 v3 · $0.012        v4: 14 runs · 2 problems · $0.011 avg   (not a test, just what happened)
```
Three disagreeing health vocabularies today (`ui/bots/Fleet.tsx` `fleetTone` :20-27; `BotStudio.tsx` `botHealthTone` :183-189; `Inspector.tsx` BotTab :471) collapse to one (via `ui/bot.ts` `botStanding` :184, `BotStandingWhy` :143-149, `STANDING_WORDS` :214-228; adding a `why` forces a copy entry; `bots/roster.ts` `rank` :76-79). Alerts, if on:
```
 Island:  "Daily digest bot paused after 3 failures."   (closed text, no run content)
 Island:  "3 things need a look."
```
Alerts, if on (texts as amended in section 5: no bot name and no count, "Several things need a look").
Edit flow: "Check this change" shows an estimate, then:
```
 5 past inputs     before   after
 same               3        3
 better             –        1
 worse              –        1     tokens 4.1k → 3.2k   cost $0.012 → $0.010
```
"Diagnose" returns a proposed patch; "Apply" makes a new version; Restore undoes it.

### A team lead in the portal

Section "Team health" (everyone in the team sees workspace aggregates; named per-bot rows only where org `sharedBots` is on; owners and admins see all workspaces):
```
 Team health          reported by devices · last report 09:12 · 2 devices not reporting
 Workspace Acme       runs 412   failed 9   stopped by limit 4
   Top signals        broken tool across runs 3 · retry storm 2
   Bots               Digest bot: 2 open issues     A bot: 1 open issue
 No names. No run text. No ranking.   [How this works]
```
Overview tile: "Agent problems this week: 14 (counts only)".

## Delivery stages

Order, dependencies and what is visible after each. Sizes are indicative (S ≈ a few days, M ≈ 1-2 weeks, L longer). Each stage is split into phases of ≤5 files by the plan, with Step 0 cleanup commits where needed.

| # | Stage | Depends on | Visible after | Size |
|---|---|---|---|---|
| 0 | Decisions, docs, baseline: D-new text approved; change-request rows (dashboard source, host routing task, optional Labs row); record baseline lint/typecheck counts | none | nothing in product | S |
| 1 | Stamps, rules, issues core, plus a read-only printout over the owner's last ~200 runs to judge false alarms. Also: locate the sweep call site, verify KV sealing, verify field names | 0 | a printout; no UI | M |
| 2 | Noticed marker, Issues view, one bot-health vocabulary | 1 (and the printout looks clean) | chat and bot users see Noticed and Issues | M |
| 3 | Version/cost stamps in ledger rows and strip; failure alerts, off by default | 1, 2 | "v3 · $0.012"; alerts can be turned on | M |
| 4 | `report_issue` self-report | 1, 2 | "The agent said…" in details | S |
| 5 | Background model resolver, daily cap, visible spend (no calls yet). The switch ships with nothing behind it until stage 7a/7b, so its copy says "coming with judged signals" until then | 1 | Settings spend line, switch, digest preview | M |
| 6 | Close the hook leak in the sandbox, then dry-run before/after for bots | 1, 5 | "Check this change" | M |
| 6b | Dry-run of a model or effort change for chats (10b) | 6 | "Check this setting" | M |
| 7a | Judged signals | 5 | "Mini thinks…" hits | M |
| 7b | Diagnose: for a bot, an undoable patch proposal (needs 6); for a chat, advice plus a copyable prompt (needs only 5), so decision 1 holds for Diagnose | 5, 6 (bots) | Diagnose button in both chats and bots | M |
| 7c | Custom signals | 7a | custom questions | S |
| 8 | Portal: decision merged, then portal server, portal UI, device publisher and consent card (can run in parallel once the decision is approved) | 0 (approved), 1 | Team health section; sharing toggle | L |

Release line (decided by the owner on 2026-12-11, decision 8): there is no cut line. The release is the whole table and counts as done only after stage 8. The order stays, so stages 0-5 are still usable on their own while the rest is built. Check against the owner's decisions: (1) chats and bots share every stage from 1 to 5; dry-run covers bots in stage 6 and chats in 6b; stage 7 covers both for judged signals and Diagnose. (2) Every model-judged piece (7a, 7b, 7c) runs on the background resolver with the cap; the only exception is dry-run replays (6, 6b), which use the bot's or chat's own models by design, ask first with an estimate, and are not judged calls. (3) The team view is stage 8 only, portal only, and only for people in a team (the device publisher sends nothing outside a team context).

**Departures from the research doc** (`docs/research/2026-12-11-raindrop-ideas-for-mini.md`). Forced by the owner's decisions: stored Issues instead of derived-on-read (chats have no ledger, so decision 1 needs a store); the portal stage. The author's calls, not forced: failure alerts moved from the first stage to stage 3 (they need the stamps); the Issue threshold is "2 of the last 5" instead of "3 hits or 2 in a row"; rule signals are on by default instead of behind a Labs gate; the 5-value `kind` enum on `report_issue` differs from the research's category set; the chat version of dry-run (research §6) is kept but narrowed to model and effort changes (10b).

`controller.ts` (6505 lines, dirty) is touched last, by a thin forward only, after the owner commits it, or avoided entirely by using existing Inspector tabs. A new `ui/controllerHealth.ts` follows the lazy slice pattern of `loadBots()` (`controller.ts` ~1315-1335, `controllerBots.ts`). New copy goes in a new pure module (e.g. `ui/runHealth.ts`), not in the dirty `ui/copy.ts` (39 lines, clipboard only). Whether to wait for the uncommitted `resume.ts`/`store.ts` work: **no**. The design edits neither (stamping is in `loop.ts`; alerts use the observer diff and the worker; backfill covers bypassing writes).

## Testing and gates

All stages: typecheck, tests and lint for the touched package, lint ratchet not worse, `lint:style` zero new debt, owner approval before the next phase. Stage specifics:

- **1:** unit tests for `factsOf` and each rule with edge cases (no steps, missing fields, stopped-by-person, double settle, thrown dispatch via backfill). A test that settle never runs for `options.parent`, ephemeral, sandbox or dry runs. Printout reviewed by the owner; a rule that fires on more than a handful of the last 200 clean-looking runs is retuned or dropped before stage 2.
- **2:** UI tests (happy-dom, preact, fake `mini`): marker appears for `bad` only, never for stopped/waiting; Issue opens on the 2-of-5 rule; one vocabulary used by Fleet, BotStudio and Inspector.
- **3:** alert tests: throttling, coalescing, no double alert on mutator retry (`countedRunIds`), off by default, closed text only.
- **4:** tool schema tests: cap of 3, note length, local only.
- **5:** cap tests: reserve-then-settle, `BgCapReached`, `atomicUnavailable` fails closed, explicit-model and none-available paths, Ollama $0.
- **6:** sandbox read-only check as the first test; replay determinism; before/after table.
- **7:** digest content tests (no tool args or output, no credentials, injection text dropped); invalid JSON not retried; org-policy refusal reads "skipped"; Diagnose patch applies and Restore reverts.
- **8:** `cargo test -p mini-portal` and `cargo clippy -p mini-portal`: schema `deny_unknown_fields`, secret scan, idempotent PUT, visibility matrix (person, member, admin, approver, guest), purge on stop/removal/revoke, retention sweep, audit has ids only, minimum-reporters rule. Portal UI tests. Agent-side: payload contains only enums and integers; nothing sent when locked, signed out or consent missing. A real-binary E2E script joins `tools/e2e/gate-list.txt` only once passing. Visual gate on demand.

## Questions a builder asked, and the answers

A builder read this spec and asked these. Each answer is also placed where it applies in the body.

1. **D-new or D62?** D-new, a placeholder in every text. D52-D81 are taken on unmerged branches (`feat/canvas-expansion`: channels D52-D62, canvas D63-D81); `main` ends at D51. The next free number is D82 or later. The integrator assigns it at merge and does one replace. (Constraints, "Decision numbers".)
2. **What leaves the device?** Closed-vocabulary integers and enums only (section 13, "Payload"). A bot is named by the portal's existing `bot:<ownerId>/<botId>` identity, shown by name only where the effective org `sharedBots` is on. There is no "agent-health-checkpoints" payload: that reads the rehearsal-only Cargo feature `agent-progress-checkpoints`, which is not this feature. Retention is 30 days.
3. **Chat versus bot?** A bot conversation is `Conversation.bot === true` (`types.ts:462-463`), and its id is the bot's id (`bot-ledger.ts:123`). Personal chats are never in the team payload; project chats go via `projectWorkspace`. No private-chat flag exists. Private-tab runs are excluded from digests and counts.
4. **Which cheap model?** The resolver in section 8: explicit setting, else lowest known-price model under a ceiling, else none. An unknown price is never cheap (`FALLBACK_PRICE=[3,15]`, `pricing.ts:24`). A policy refusal means "skipped". New settings are read with defaults (`settings.ts:87`, `memory/config.ts:117`), so no migration is needed; `backgroundModel` and `backgroundDailyBudgetUsd` do not exist yet.
5. **Budget caps?** The cap lives in local KV, so it is per device. The org gateway meters only calls routed through it, with no purpose or task dimension (`gateway_proxy/mod.rs:1-7`, `PORTAL_API.md:1051-1058`); calls on a person's own key are not metered. A manual Diagnose may exceed the cap, to 2x, only after an explicit "Run anyway". Reserve-then-settle follows section 8.
6. **Wait for `resume.ts` and `store.ts`?** No. The design edits neither; the functions it calls (`updateKv`, `updateKvAtomic`, `atomicUnavailable`, `accountRun`, `settleResumedBot`) sit outside the uncommitted hunks (`store.ts` ~2568 and ~2592; `resume.ts` line 9 and 297-312). See call 18 for the safeguard.
7. **Alerts default, Labs key, DND?** Off by default, a plain `AgentSettings` key, no new `labs*` key. DND wins: native notifications are skipped under DND unless `urgent`. The spec never exempted user hooks; that was a misreading.
8. **Stages versus the five-file rule, cleanup, gate?** Each stage is split into phases of at most 5 files by the plan. Gate: `pnpm --filter @mini-app/agent typecheck` and `test`, `pnpm lint`, `pnpm lint:style` (Constraints, "Gates"). There is no ESLint; the lint baseline is not 0 (36 unused variables and more). Cleanup scope: call 19.
9. **Who edits `DECISIONS.md` and `CONTRACT.md`?** The integrator lane. Builders file rows in `docs/CHANGE_REQUESTS.md`. `/admin/health` is existing and not modified. Stage 8 order: decision approved, then the server phase (migration, service, route, perm, sweep), then the portal UI and device publisher in parallel.
10. **Retention for stored judgments?** Issue state is independent of the 200-entry ledger (`MAX_BOT_RUN_ENTRIES` 200, `MAX_STORED_PAYLOADS` 50, payloads of at most 16 KiB, `bot-ledger.ts:9,11,13`). Call 20 gives the aging rules.

**Contradictions and vague spots**

- *"No new work unless the decisions force it", yet new `teamHealth` surfaces.* `ProjectHealth` and `/admin/health` already exist and are not changed. `teamHealth` and its route are forced by decision 3.
- *"Text never leaves the device", yet Diagnose sends content to a model.* "Never leaves" means not sent to the portal or any third party. Judge and Diagnose send a digest to the person's own configured model, with local credential stripping and, host-side, `blockSecretsInPrompts` (`crates/mini-caps/src/model/policy.rs:9`).
- *Line numbers versus "approximate".* Binding: paths, symbols, constants, quoted decision and contract text, and wire shapes. Line numbers are navigation hints only.

## Calls made on your behalf

Each is the author's call, reason given, and easy to overturn.

1. **Failure alerts off by default, plain Agent setting, island channel.** Reason: no false-alarm data exists yet; a plain setting avoids a shell-lane edit; the island respects DND.
2. **Rule signals on by default for chats and bots.** Reason: decision 1 covers chat users, and a Labs gate would hide it from them.
3. **One spend switch, default off, daily cap $0.25.** Reason: simplest rollback; surprise spend is an anti-goal.
4. **Direct call in `runTurn`, not the `onSettled` hook.** Reason: no product code sets the hook and it is stripped on resume, bot-test, team-turn and playbook-run.
5. **Do not wait for the uncommitted `resume.ts` and `store.ts` changes.** Reason: the design edits neither.
6. **Alerts only for deterministic triggers.** Reason: a model's guess should not wake anyone.
7. **Cheap-model rule:** explicit setting, else lowest known-price model under a ceiling, else none; never the chat model. Reason: no new price rows, honest costs.
8. **Team payload shape, visibility, `off|allow` policy default off.** Reason: smallest data that answers "what is breaking"; D19 (content stays on the device). No per-person view is built, by choice (the Capital D37 principle), not by rule.
9. **Chat Diagnose has no undo; only bot patches do.** Reason: only bot version history is undoable.
10. **Leave out the sidebar dot, dashboard source, Dream/compaction migration, and host `task` routing.** Reason: each crosses a lane or a contract; filed as change requests.
11. **Spec writes the decision id as D-new.** Reason: D52-D81 are taken on unmerged branches; the next free number is D82 or later.
12. **Dry-run uses the bot's or chat's own models and is outside the cap.** Reason: a replay on a different model would not test the change. A chat check costs two real turns per prompt, so it always shows an estimate and asks.

13. **One visibility rule for the team view; subject is `"bot:<ownerId>/<botId>" | "bots" | "chat"`.** Reason: reuses the portal's existing registered-bot identity and the org `sharedBots` setting instead of inventing a second rule. Unregistered bots fold into `"bots"`.
14. **Portal retention is 30 days, one constant.** Reason: matches the 30-day transcript default (D7); changing it is one number. Removed from the open questions.
15. **Runs that touched an incognito or private tab are left out of judge digests and team counts.** Reason: precedent in `ui/run-card.ts:35` (`marksPrivate`). There is no "private chat" flag on a conversation (not found), so the design cannot promise to skip "private chats"; it skips private-tab runs.
16. **Background model is chosen when the person turns the switch on**, shown with its provider and price, stored as `backgroundModel`, and never silently re-picked. The price ceiling also applies to an explicit choice; an explicit model with an unknown price is refused unless it is Ollama or local ($0). An org-policy refusal (`allowedProviders`, gateway allow-list) means "skipped", with no fallback to another model. Reason: spend must not drift.
17. **The cap's day is the device's local calendar day; the team payload's day is UTC.** Reason: the person sees their own day; the portal needs one boundary.
18. **Re-run `git diff` on `core/store.ts` and `core/resume.ts` before each stage that touches nearby code.** If a phase ever has to edit either file, it stops and waits for the owner's commit. Reason: makes the "no wait" call (item 5) safe.
19. **Step 0 dead-code cleanup applies to a file over 300 lines only when a phase restructures it.** Additive lines, imports and declaration-merging additions are not treated as refactors, so you may waive them. Strict reading, if you prefer it: a cleanup commit before the first edit of `loop.ts`, `types.ts`, `controller.ts`, `controllerBots.ts`, `BotStudio.tsx`, `Inspector.tsx`, `ui/RunView.tsx`, `ui/parts.tsx` and `ui/bot.ts`. `http.rs` needs only a one-line route. Reason: the owner's rule says "structural refactor".
20. **Issue state is independent of the 200-entry bot ledger.** Evidence links degrade to "run no longer kept". Open Issues with no new run for 30 days auto-resolve as "aged out". Resolved, muted, snoozed and ignored Issues are dropped 30 days after last seen. Reason: the ledger ages out far faster than a problem is worth forgetting.
21. **A bot Diagnose digest includes the bot's current `instructions` text** (needed to write a find/replace patch). "Preview a digest" shows the exact payload. Reason: a patch cannot be written blind. Amended 2026-12-12 (stage 5): stage 5 previews the digest object only; the judge's prompt and schema (7a) and the bot-instructions digest (7b) are added to the preview when those stages ship.
22. **`report_issue` is on for bots by default and off for chats** (research §5.3 and §6).
23. **Alerts: DND is not retried or queued.** The OS banner text is `glance` level unless Show details is on. Reason: matches `CONTRACT.md:804,835`, where the island "needs" state is skipped under DND unless `urgent`, and the island text here is not urgent.
    Amended 2026-12-12 (stage 4): the channel is the declared top-bar activity, whose `high` priority is what lets do-not-disturb win; a do-not-disturb drop is still not retried or queued.

## Left to the builder

- Exact KV prefix names and record field names. (The retention format is known: see section 2.)
- Where the worker's idle or periodic sweep runs, and how to enumerate runs outside `store.ts` (not found). Where the team flush gets its worker-side trigger.
- Where the Issues view lives (an Inspector tab versus Settings), and the `InspectorTab` union change (in dirty `controller.ts`).
- Exact thresholds, tuned against the stage 1 printout.
- Exact wording of every closed template and digest prompt.
- The `AgentSettings`/`readSettings` fields (`core/settings.ts`) and manifest `settings` entries. Amended 2026-12-12 (stage 5): the background fields are named `backgroundAi`, `backgroundModel` and `backgroundDailyBudgetUsd`.
- Portal module names, migration numbers, route paths within the pattern above.

## Open questions only the owner can answer

Still open:

1. Should Dream and compaction move onto the background-model resolver later? Until answered: no, they stay as they are and a change request is filed.
2. Do you want the background-model consent recorded as its own decision? Until answered: it is covered inside the one new decision.

Answered on 2026-12-11 and moved to "Decisions the owner has made" (items 4-8): the minimum of 3 reporters, alerts as a plain setting, org opt-in default off, who commits, the chat dry-run, and the release line.

(Moved out: portal retention is now a call, below, item 14.)

## Appendix. What I checked, and what I could not

Re-verified on 2026-12-11 against the repo (over 25 claims; the list below covers every correction made). Navigation line numbers: see "Binding versus approximate" above.

Corrected in this pass:
- Decision numbers: D52-D81 are taken on unmerged branches (not D52-D61); next free is D82 or later.
- `RunView.tsx` and `parts.tsx` live in `apps/agent/src/ui/`, not `ui/run/`.
- D37 is the Capital app's principles, not a general rule on per-person views. D8 only requires self-hosting; "SQLite only" comes from `PORTAL_API.md:1016`.
- Agent UI tests: 15 `*-ui.test.tsx` and 3 `*.ui.test.tsx`; both run.
- Lint baseline is not zero (`tools/lint-baseline.json`).
- Line numbers: `accountRun` is at `store.ts:218`; circuit opens at `bot-engine.ts:632-634`; `FALLBACK_PRICE` at `pricing.ts:24`.
- Retention format is known (`CONTRACT.md` ~138-148); the Agent manifest declares none today.
- Resolved earlier "not verified" items: notification versus DND (DND wins, `CONTRACT.md:804,835`); gateway metering (no purpose dimension; own-key calls unmetered); no private-chat flag; bot identity and `sharedBots` semantics.

Still not verified: the research doc's fine detail; Run/Step field names beyond the ones cited; sealing of new KV prefixes; `updateKv`/`updateKvAtomic` contention behaviour; the sweep call site and run enumeration; the sandbox read-only guarantee as a running test (read from code only, with one leak found, see section 10); whether a permission rule set to "ask" stalls a sandbox that has no `ask`; whether `rewindTo` refuses or degrades when images were pruned; whether any cap meters model spend in a dry run; the sidebar entry contract; the `activities` manifest schema; offboarding behaviour; multi-org behaviour.
