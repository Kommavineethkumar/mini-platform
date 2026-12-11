# Raindrop's ideas in Mini: what fits the Mini agent and bots, and what to fix in bots anyway

Written 2026-12-11. Answers the owner's question: can ideas from Raindrop (raindrop.ai: Issue Detection, Simulate, Signals, Self Diagnostics, Triage Agent and its other products) go into Mini, in the Mini agent (`apps/agent`) and in the bot experience (`apps/agent/src/core/bot-*.ts`, `apps/agent/src/ui/bots/*`), and where should bot capabilities improve. Nothing was run; every statement about code comes from reading it. Paths are relative to `apps/agent/src/` unless they start with `docs/`.

## 1. Verdict

Yes, most of it fits, as a local, per-device layer and not as Raindrop's hosted, unsupervised, fleet-scale analysis. The real hole is that Mini judges a bot run only by `run.status`, so a run that ends `done` with a wrong or empty result counts as healthy, and nothing reaches the owner when a bot's circuit opens. The recommended path is one design in stages: failure alerts and a version/cost stamp first, then rule-based signals grouped into issues, then a bot self-report tool, then "dry-run an edit" (Raindrop's Simulate), then a "Diagnose this run" button (its Triage Agent). Model-judged signals, a weekly note and a query surface come last and are opt-in. Raindrop's Experiments, Users view, agent sign-up and hosted dashboard do not transfer.

## 2. Raindrop at a glance

Size is my estimate (S: one or two files plus tests; M: one reviewable feature of about five files; L: several phases). "Adopt" = take as is, "Adapt" = take a local version, "Skip" = leave out.

| Raindrop concept | What it is | For Mini | Size | Reason |
| --- | --- | --- | --- | --- |
| Issue Detection | Finds new failure patterns and tracks them as Issues with severity, status, start time, affected events and users; any Issue can become a Signal | Adapt | M | Rule-based grouping with absolute counts; one person's bots lack the volume for statistical baselines. "Affected users" becomes "affected runs". |
| Signals (presets) | Named behaviours (user frustration, task failure, forgetting, refusal, praise) tracked as rates; Signals 2 reads the whole trace with a trained classifier | Adapt | L | Structural rules need no model. Frustration, forgetting and refusal need text or a model, and Mini captures no per-answer feedback. |
| Custom natural-language Signals | You describe a behaviour; an LLM drafts a classifier; you label Match / Not Match; it backfills 90 days | Adapt, later | M | Opt-in because it spends the person's tokens. Preview over the last 200 ledger runs instead of a backfill. |
| Self Diagnostics | A tool the agent calls to report its own failure (missing_context, repeatedly_broken_tool, capability_gap, complete_task_failure) | Adopt (adapted) | M | Cheapest, highest-precision signal; one new non-terminal tool plus a deterministic backstop. |
| Stumbles vs Issues | One-off failures kept apart from patterns | Adopt | S | Matches Mini's ledger and dead-letter layer, with Issues derived on top. |
| Signal Alerts | Slack alert when a signal's rate crosses a threshold | Adapt | S–M | Absolute-count rules ("circuit opened", "3 fails in a row") through Mini's own notify path. |
| Simulations | Replays production traces against a changed agent in a sandboxed "World" with generated tool results, then reviews before/after | Adapt | M | Mini already has a sandbox, stored payloads and bot history. It lacks a draft path, a diff and stored results. |
| Change Reports | Before/after comparison after a prompt, model or flag change, tied to a commit | Adapt | M | The best fit. It is the same diff as Simulate, attributed to a bot version instead of a commit. |
| Triage Agent | Investigates and answers questions about your agents in Slack, web or MCP; proposes, does not edit code | Adapt | L | A "Diagnose this run" button on one run, with a typed proposal the person applies. |
| Trajectories | AI summary and flame graph of a run's tool calls, plus claim-vs-tool-result checks | Adapt | S–M | The claim-vs-tool-result check becomes a local rule (it overlaps the false-success signal). A summary view is optional. |
| Briefs / Daily Digest | Scheduled AI-written summaries to Slack or email | Adapt, later | S | A weekly per-bot health and cost note built from the ledger, no model call. |
| Datasets | Curated event sets used for evals | Adapt | S | `BotTestCase` is already a dataset row; add "promote run to case". |
| Cost Tracking | Cost by model, tool, user, project | Adapt | S | `Run.cost` exists but the bot ledger drops it. |
| Workshop | Local open-source trace debugger that feeds a coding agent | Adapt | S | Mini is already local; the same idea is "save run as test case". |
| Query SDK / search over events | Programmatic and semantic search over events | Adapt (filters only) | S | Start with structured filters over the ledger. Skip embeddings and natural-language search. |
| Skills / MCP / headless-first | Agent skills and a hosted MCP server so coding agents can use the product | Adapt, later | M | A read-only CLI or MCP surface over ledger, health and test results. |
| Experiments | A/B on live traffic against signal rates | Skip | – | Needs production volume. The offline before/after covers the question for one user. |
| Users view | Per-user profile of events and signals | Skip | – | One user or a small team per install. `rollupBotHealth` is the local equivalent. |
| Hosted multi-tenant platform (projects, roles, SSO, org Slack/GitHub installs, cross-customer tuning) and agent sign-up (`create-raindrop`) | Account, team and delivery machinery | Skip | – | No equivalent in Mini; conflicts with the privacy decisions in section 4. |
| PII redaction | Security feature | Not assessed | – | Seen only as a link. |

## 3. What Mini already has to build on

Line numbers are approximate: the working tree is dirty (`core/resume.ts` and `core/store.ts` have uncommitted edits; `core/loop.ts`, `worker.ts`, `core/virtual.ts`, `core/bot-engine.ts`, `core/bot-ledger.ts` and `platform/worker.ts` do not) and several numbers were first read from rendered images. Constants and the lines I re-opened (marked "re-read") are exact for today's tree. Re-read before editing.

**Run ledger** (`core/bot-ledger.ts`)
- One list per bot at `bot-runs:<botId>`, newest first, capped at 200 entries (`MAX_BOT_RUN_ENTRIES`, L9). Exact trigger payloads (`bot-payload:<runId>`) are kept only for the newest 50 entries that have one (`MAX_STORED_PAYLOADS`, L11); a payload over 16 KiB is dropped, not truncated (`MAX_LEDGER_PAYLOAD_BYTES`, L13 and L53). All re-read.
- `ledgerEntryFromRun(run, {...})` (L63) receives the full `Run`. `appendBotRunLedger(store, entry, rawPayload)` (L113) receives an already-built `BotRunEntry`. This difference decides where signals can be computed (section 5.1).
- Writers: `worker.ts` L649-650 (build and append), L686 (re-append with handoffs attached), L1285 (dead-letter path re-appends an existing entry, `{ ...outcome.ledger, deadLetterId }`), and `core/resume.ts` L268. `core/store.ts` never writes the ledger; it only clears it. All re-read.
- Dry-run entries are written (`dryRun: true`, L83), hidden from the default listing (L150) and excluded from `rollupBotHealth` (L185). Re-read.
- `BotRunEntry` (`core/types.ts` ~L1555-1576) holds source, trigger id, status, reason, tool-step count, tokens, duration, model, escalated, dryRun, summary, error, handoffs, `deadLetterId`, payload ref. It has no per-step data, no version field, no cost and no signals.

**Health and the circuit breaker**
- `updateBotHealthAfterRun` (`core/bot-engine.ts` ~L620-645) decides success or failure by `run.status` only: `error` counts as failure and can open the circuit; `done` counts as success and resets the streak; `stopped`, `waiting` and `interrupted` count as neither. It also records `lastRunAt`, `totalTokens`, `lastError` and `circuitReason`, but none of that feeds the verdict.
- Callers: `worker.ts` L654 (not for dry runs), `core/resume.ts` L271, and `core/store.ts` `accountRun` (~L218-225, called at L1146 from claim recovery, guarded by `countedRunIds` so it is idempotent). The store path counts health only: no ledger entry, no handoffs.
- `rollupBotHealth` (`bot-ledger.ts` L183) adds average and p95 duration, average tokens and escalation count over at most the last 200 non-dry entries. These are telemetry, windowed, not lifetime.
- The circuit is reset by hand ("Let it run again" in `ui/Inspector.tsx` and `ui/BotStudio.tsx`). `half_open` is only a label for "has failures but is not open"; nothing probes. A paused bot is skipped silently (`worker.ts` ~L552 and ~L1075; `core/mail-watch.ts` ~L172 and ~L196).

**What a detector can read on a `Run`** (`core/types.ts`)
- `Step.status` is `ok | waiting | denied | error | stopped | running` (L113). Denied steps include user denials and policy blocks, so they are friction, not errors.
- The stop reason is `Run.reason` (a free string: end_turn, max_steps, stopped, error, max_tokens, plus others such as `no_progress`, `quiet_check`, `output_limit`, `cost_budget`). There is no `Run.stopReason` or `Run.errorClass`; `errorClass` exists on `Run.attempts?[]` entries (L680-689, written at `core/loop.ts` ~L2909-2919, optional and absent if the run never retried) and on `DeadLetterEntry`.
- `Run.unresolved?: string[]` holds display strings and is set only when the run ends `done` and a change was denied or failed (`core/loop.ts` L1524-1530, re-read). `Run.cost` is optional and may be flagged unpriced. `Run.guard` flags prompt injection only. `Run.tokens` is always present.

**In-loop detectors** (`core/stall.ts`, `core/resilience.ts`, `core/unresolved.ts`): `StallDetector` (used through `NoProgressDetector`), `classifyError` and `unresolvedSteps` steer or stop the live run. They leave only thin traces: `Run.attempts[].errorClass` and a 300-character error, `Run.unresolved`, a notice segment, the `no_progress` stop reason with its text, and the dead-letter `errorClass`. Detector events (signal type, step, fingerprint) are not persisted and nothing aggregates across runs.

**Bot version history** (`core/bot-history.ts`): at most 10 versions (`BOT_HISTORY_MAX`, L49) and 300,000 bytes (L51), re-read. `BotVersion` is `{at, title, settings, restoredFrom?}`; `at` is a strictly increasing timestamp that serves as its id. It is recorded only on UI saves (`ui/controllerBots.ts` ~L145; errors swallowed at ~L146-147), so a pack import is captured late. `restorePatch` (L179) restores only `BOT_VERSION_FIELDS`, not schedules, triggers, handoffs, mail or work rules. Runs record no version, so a run can be tied to a version only by timestamp, and only while that version is among the last 10.

**Test Bench** (`core/bot-test.ts`, `ui/bots/TestBench.tsx`)
- `runBotSandboxTest` (L154) deep-copies a `Conversation` and runs it on a copy-on-write `SandboxKv` with `dryRun` and `ephemeral` forced. Writes stay in an overlay. The tool wrapper (~L78) simulates every action whose `sideEffect` is not `"none"`; actions declared `"none"` run for real against real data, and the model call is real and billed. So "sandboxed" means no declared side effects, not no real reads.
- Assertions (`evaluateBotAssertions`, ~L297, pure): `contains`, `notContains` (case-insensitive substrings), `maxSteps`, `noMutations`, plus built-in "trigger matched" and "run did not fail". Test cases persist on the bot (`botTestCases`, max 20, `core/bot-pack.ts` L14). Results do not persist; they live in `useState` (`TestBench.tsx` ~L129).
- The UI path re-reads the saved bot (`ui/bots/actions.ts` ~L223-226), so unsaved edits to a saved bot are ignored. The worker action `agent.bot.test.v1` (`worker.ts` ~L2209-2257) loads by `botId` and requires an existing test case. The engine itself accepts any `Conversation`, and `ui/bots/draft.ts` has `draftBot`, which builds an unsaved one (reported to carry only role, instructions, mode and identity; not opened by me).
- "Replay as dry run" (`agent.bot.replay.v1`, `worker.ts` ~L2287-2311) is a different mechanism: it re-fires through `fireBotTrigger` against the real store with scattered `!dryRun` gates, and returns only a trigger result with an `exact` flag. It is not a sandbox run. "Load into Test Bench" (`ledgerTestInput`, `ui/bots/actions.ts` ~L336) is the path that gives a sandboxed run with assertions. A replay's link to its original is only the string `replay:<runId>`.

**Handoffs**: rules on `escalation` with `whenStatus`, `whenJson`, `whenContains`, a 3-hop ceiling (`core/bot-limits.ts` L54 and L60, re-read) and cycle protection. Per-bot reactions only; no matching on signals and no aggregation.

**Virtual in-run tools**: `FINISH_QUIET_CHECK` (`core/virtual-names.ts` L29, spec `core/virtual.ts` ~L422 inside the `o.bot` block, handler `core/loop.ts` ~L1834-1844) ends the run, resets history and finishes `done` with reason `quiet_check`. Only its registration pattern is reusable. `virtualKind` is a closed union `"fanout" | "escalate"` (`core/types.ts` L149, re-read). `MAIL_RUN_FREE_TOOLS` is at `core/virtual.ts` L23.

**Notification and delivery today**
- `eventHook("Notification")` fires at three places only: goal stop (`core/loop.ts` ~L1445), an `ask_user` question (~L1582) and an approval wait (~L2608). Opening a circuit, creating a dead letter or failing a run fires nothing. Hooks are user-configured (`core/hook-config.ts`), swallow errors and time out at 30 s.
- Every top-level run ends by emitting `island("done", "<title> · done|stopped|failed")` (`core/loop.ts` L1567, re-read). `platform/worker.ts` L150 (re-read) forwards `island` events to the host's `notify` capability. By code reading, a headless bot run (`askTurn` builds `createWorkerPlatform(ctx)`, `worker.ts` ~L531-545, re-read) therefore sends a generic "failed" glance, with no bot id, reason or deep link. I did not run it, and I could not confirm what interactive in-app bot runs do.
- The host's native-notification contract (off by default, Do Not Disturb, `notifications.details`, proactive activities) is `docs/CONTRACT.md` §3.11 (~L804-835).

**UI seams** (`ui/bot.ts`, `ui/bots/roster.ts`, `ui/bots/Fleet.tsx`, `ui/bots/Ledger.tsx`, `ui/RunView.tsx`, `ui/PlanReviewCards.tsx`)
- `botStanding` returns `{state, why}`. `why` feeds only text (`STANDING_WORDS`, `botStateLine`, used in Header, Thread, profile and roster). `state`, a closed `BotAvatarState` from `@mini/kit`, drives the avatar and `rank()`. A new "issue" reason shows its words everywhere but gets its look and sort position only by mapping onto an existing state (probably "trouble", which `rank()` sorts after working bots), or by extending the kit type (source not located by the checker).
- `botStanding` is a priority chain (running/waiting, circuit, dead letters, last error, ...), so an issue on a bot that is working needs an explicit override. `Chat.tsx` memoises on `state`, so a new reason that does not change `state` will not re-render.
- `ReviewCard` and `applyReviewFix` are chat-scoped, and `RunView` renders `ReviewCard` without `onApplyFix`; an issue card needs its own bot-scoped action. `loadDeadLetters` (`ui/controllerBots.ts`) is the pattern for a new state loader; `ui/copy.ts` is clipboard-only.

**Model-calling patterns**: `core/memory/dream-run.ts` (`model: cfg.dreamModel || o.model`, `dreamModel` defaults to empty so it falls back to the chat model, `core/memory/config.ts`); `core/nightcrew.ts` (read-only colleagues with a token budget, started only when the person presses "Run the night"); a `submit_review` structured-verdict tool (`core/virtual.ts` ~L321-340) that reviews code, not runs. No global cheap model exists. `botTriageModel` is a per-bot "check-in model" (`core/bot-history.ts` L107, re-read), not a diagnosis model, so do not reuse that name. `core/memory/digest.ts` is a memory roll-up with no bot concept.

**Memory and feedback**: bot memory kinds are `cursor`, `seen`, `summary`, `note` (4 KB values, 64 KB doc, `core/bot-state.ts`), written by the bot, the owner, and also through the open `agent.bot.state.v1` RPC (`worker.ts` ~L1903-1990). Feedback-like features exist but none rates a run: plan revision (`revisePlan`, `applyReviewFix` in `ui/controller.ts`), assigned-task plan feedback (`ui/AssignedTaskPlan.tsx`), Canvas comment threads. No thumbs, rating or correction capture on bot or agent runs; nothing judges bot runs.

**Ordinary agent chats**: the full `Run` exists and is deleted with its chat; the global run index (`RunSummary`, `core/types.ts` L595, capped at 500 by `MAX_INDEX`, `core/store.ts` L481, re-read) keeps `steps` and `tokens` but no USD cost or per-step detail. The Stop hook receives the whole `Run` (`core/loop.ts` L3239, not for subagents).

## 4. What does not transfer and why

- **Volume.** Unsupervised anomaly detection, embeddings, rate thresholds, trend ranking and a 90-day sampled backfill need many runs from many users. One person's bots run a few times a day; the ledger holds 200 entries and 50 payloads per bot.
- **Hosted, multi-tenant machinery.** Projects, roles, plans, org Slack/GitHub installs, cross-customer preset tuning, Raindrop's World (auto-built from traces and a repo scan, with LLM-generated tool responses), the GitHub PR trigger and the "simulation faithfulness" score have no counterpart. Fix targets are bot definitions inside the app, not commits.
- **Privacy and platform decisions** (quoted from `docs/DECISIONS.md` and `docs/design/data-protection.md`, re-read):
  - **D7 (Privacy).** Chats and terminal text are encrypted at rest and only Mini decrypts them; they reach external tools only per configuration and approval gates. `data-protection.md` §6 sets the release gates: integrations (portal sync, audit upload) get "Never sealed fields", the CLI and MCP get metadata only by default, and a built-in Agent sending context to a model is allowed with a receipt per call.
  - **D19.** Org admins cannot read a member's private memory; anything for the team goes through an explicit "share to team memory" step.
  - **D8.** Self-hosted portal deployments must be possible.
  - **D35, Q6.** "Telemetry: none." (An answer inside the app-distribution decision; it is the only telemetry statement I found, not a general privacy rule.)
  - **Consequence.** Any fleet or team view needs a new recorded owner decision, a contract change and counts-only data. Without one, everything stays on the device.
  - **D29 is not an alert rule.** It covers proactive widgets and suggestions. Rate limits, Do Not Disturb and `notifications.details` for alerts come from `docs/CONTRACT.md` §3.11.
- **Derived data and cross-app reads.** An app declares which of its `storage.kv` key prefixes hold what (`docs/CONTRACT.md` Retention section, ~L138-148: at most 32 entries; class is `transcripts` or `history`; the person's period and any org cap apply). A new derived store needs a prefix and a class. Cross-app reads go through declared, versioned actions (`docs/INTEGRATION.md`). I did not check whether the Agent's manifest already declares `bot-runs:` or `bot-payload:`.
- **Dependencies.** Embedding or ML libraries are costly against the licence gate (`cargo deny`) and a binary budget of roughly 25 MiB (`docs/design/data-protection.md` and platform notes; not re-checked).
- **External harness runs.** Claude Code, Codex and Pi runs through ACP are opaque beyond `tool_call` updates and the turn output (`docs/AGENT_HARNESSES.md`). Signals there are weaker; the UI should say "not checked", never "healthy".
- **Raindrop's own claims about quality.** Signals 2's trained classifier "near-frontier accuracy at 1/1,600 of the cost" is Raindrop's claim, not verified; a prompted cheap model in Mini would be weaker and cost tokens per judged run. There is no evidence in the pages read that Self Diagnostics improves outcomes; they describe a mechanism, not results.

## 5. The ideas in detail

Terms. **Ledger**: the per-bot run list above. **Signal**: a named check on one finished run (for example "false success"). **Issue**: repeated hits of the same signal on the same bot, with first-seen time and affected runs. **Run** in the Mini agent means any chat turn, in bots a trigger-started one.

### 5.1 Issue detection (with rule-based Signals as its engine)

**How Raindrop does it.** Issue Detection 2.0 monitors the event distribution without rules and surfaces Issues with severity, status, start time, affected events and users, and trend; Raindrop's Signals 2 post says Issue Detection reuses the Signals architecture and any Issue can become a Signal (https://www.raindrop.ai/blog/signals-2-frontier-classification/). Raindrop's docs do not publish the clustering algorithm or how a commit is blamed; the Issue Detection page itself was not read for this document, so its details are unconfirmed.

**Mini version, bots.**
- **Signals on each finished run.** A pure module (proposed `core/bot-signals.ts`, `Run → SignalHit[]`) stamps hits on the ledger entry. Compute it inside `ledgerEntryFromRun` (it is the only place that sees `Run.steps` and `Run.unresolved`). `appendBotRunLedger` must carry existing signals through unchanged on the re-appends at `worker.ts` L686 and L1285, never recompute. `resume.ts` L268 already goes through `ledgerEntryFromRun`, so resumed runs are covered. Skip `dryRun` runs (the ledger stores them, health does not). Runs recovered through `store.ts` `accountRun` get health counts but no ledger entry, so they get no signals; state that gap in the UI copy rather than hide it.
- **Issues derived on read** (proposed `core/bot-issues.ts`, pure). An Issue opens at 3 hits, or 2 in a row, for the same (signal, key), and resolves after 5 clean runs. These thresholds are starting values to tune against fixtures. "Affected runs" means distinct non-dry runs in the ledger window that hit that (signal, key).
- **Storage honesty.** Hits live on the ledger entry, so no new store is needed for signals, but the owner's "ignore" action does need one: a small proposed key `bot-issues-ignored:<botId>` holding (signal, key) pairs, needing a retention prefix and class declared per `docs/CONTRACT.md`. An Issue whose evidence has aged out of the 200-entry window simply disappears from the derived view; that is the cost of "no stored issues", and stage 7 below is the fix if the owner wants longer memory.
- **Signal catalogue (first version).** Each needs one positive and one negative fixture before it ships.

| Signal | Rule | Reads | Positive fixture | Negative fixture |
| --- | --- | --- | --- | --- |
| False success | Status `done` and `Run.unresolved` non-empty | `Run.status`, `Run.unresolved` | Done run where a write was denied | Done run with no denied or failed change |
| Repeated tool failure | Same tool errors 3 or more times in one run | `Run.steps[].status` and tool name | Tool errors 3 times | Tool errors twice then succeeds |
| Stalled | `Run.reason === "no_progress"` | `Run.reason` | Run stopped by the no-progress detector | Run stopped by the person (`reason` is `stopped`) |
| Empty result | Status `done`, empty answer text, reason is not `quiet_check` | `runAnswerText`, `Run.reason` | Done run with blank answer | Quiet check run ("nothing to report" is a normal finish) |
| Limit hit | Reason is `max_steps`, `cost_budget` or `output_limit` | `Run.reason` | Run stopped at the step cap | Run ending `end_turn` |
| Undelivered handoff | A handoff entry with error status, or `deadLetterId` set | `BotRunEntry.handoffs`, `deadLetterId` | Handoff whose target failed | Handoff delivered |
| Cost or duration spike | More than 3 times the bot's own median over at least 5 earlier runs | duration, tokens, cost once stamped | Run at 4 times the median | Run at 2 times, or fewer than 5 earlier runs |

- **Success criteria.** Gate the catalogue like the existing eval gates (`test/harness-eval/shared-gate.ts` has named checks, negative controls and a "NOT EXERCISED" state; `test/memory-eval/baseline.json` is a floors-and-ceilings file; both are test-only patterns, not importable from `src/`). Proposed floor: every positive fixture detected and zero negative fixtures flagged; a new signal does not ship without both.
- **What the owner sees.** Chips on Ledger rows; an issue state in the bot header and roster (needs the `botStanding` override and a state mapping from section 3); an Issues card in Bot Studio's Activity tab with Open trace, Replay and Load into Test Bench; an issue count in Fleet health. Labels read "not checked" for runs with no signals computed.
- **Builds on.** `core/bot-ledger.ts`, `core/bot-engine.ts`, `ui/bot.ts`, `ui/bots/roster.ts`, `ui/bots/Fleet.tsx`, `ui/bots/Ledger.tsx`, `ui/controllerBots.ts` (state loader pattern). New UI state goes in a new `ui/controllerIssues.ts`, not the 6.5k-line `ui/controller.ts`.
- **New work.** Signal and issue modules, ledger field, ignore key, UI chips and card, avatar mapping, fixtures. **Size: M, in two reviewable phases.**

**Mini version, agent chats.** See section 6; the module is written against `Run`, so it is reusable, but chats have no ledger or version to attach hits to.

### 5.2 Signals beyond rules (judge-based and custom)

**How Raindrop does it.** You describe a behaviour in plain language; the Triage Agent drafts policy rules and a classifier; it runs on sampled real events, you mark Match / Not Match, and "Run Again" folds the labels back in. After saving it runs on new events with a sampled 90-day backfill. Signals group as Positive, Negative, Other. Seven presets were legible (User Frustration, Task Failure, Forgetting, Refusal, Jailbreaking, NSFW, User Praise); the full list is unconfirmed. Signals 2 moves the unit to the whole agent trace. Docs: https://www.raindrop.ai/docs/platform/signals/ and the Signals 2 post above. Alerts: https://www.raindrop.ai/docs/platform/signal-alerts/.

**Mini version.** Phase 1 is the rule catalogue in 5.1 (no model). Phase 2 adds a few opt-in judge presets on a cheap model the person chooses ("claims done without a matching successful tool call", user correction, refusal wording, praise) with Match / Not Match labels fed back as few-shot examples (not training). Phase 3 adds custom plain-language signals, previewed over the last 200 ledger runs. Rates show with counts, and trends are held until a minimum number of runs.
- **Builds on.** The signal row from 5.1; `core/memory/dream-run.ts` and `core/memory/config.ts` as the template for a background model pass (timeout, never throws, output treated as untrusted); `submit_review` as an existing structured-verdict shape.
- **New work.** An opt-in `signalsModel` setting (no global cheap model exists); a judge runner over a compact digest of the run, verdicts cached by (signal, rule version, run id); label storage; UI. Mail and web text inside a run is untrusted input to any judge.
- **Size: L**, and the most expensive and noisiest part, so last. Frustration, laziness and hallucination cannot be rule-based.

### 5.3 Self-diagnostics

**How Raindrop does it.** The SDK's `createSelfDiagnosticsTool()` gives the agent a tool (`__raindrop_report` by default) whose description is generated from your signal definitions, so no system prompt change is needed. Default categories: `missing_context`, `repeatedly_broken_tool`, `capability_gap`, `complete_task_failure`; passing your own replaces them. Descriptions carry negative guidance ("Do NOT report this for normal clarifying questions", "A single tool error is NOT enough", "This is NOT a refusal or policy block"). Reports are stored as an "agent" signal tied to an event, and docs advise hiding the tool call from the user-facing UI. https://www.raindrop.ai/docs/platform/self-diagnostics/ and https://www.raindrop.ai/blog/agent-self-diagnostics/. The model tool's exact input schema is unverified.

**Mini version.**
- **The tool.** One new non-terminal virtual tool, `report_issue({category, detail ≤ 300 chars})`. Categories: Raindrop's four plus `unsure` and `blocked_by_policy` (approval and denial are common in Mini). Description generated from one category table with the negative guidance. The handler validates the category, truncates detail, caps reports at about 3 per run, rejects duplicates, returns a short ack, and copies them into a bounded `Run.reports[]`. A report does not stop the run.
- **Backstop.** A deterministic end-of-run auto-report from `Run.unresolved`, denied or error steps, `Run.reason` of `no_progress`, `max_steps` or stalled, and `Run.guard`, because a stuck model often does not call tools. Write it as a pure function called at the finish path near `core/loop.ts` ~L1511-1529.
- **Bots.** On by default. `BotRunEntry` gains `reports?`; the Ledger gets a filter; Bot Studio a badge; Test Bench an `expect.noReports` assertion. Reports also feed the signal catalogue as one more source.
- **Registration is not copy-paste of `finish_quiet_check`.** That tool is bot-only, run-terminating and rolls history back, so only its registration pattern applies. New work: a constant in `core/virtual-names.ts`; the `VIRTUAL_TOOLS` set and a spec in `core/virtual.ts` behind its own option (not `o.bot`); `MAIL_RUN_FREE_TOOLS` if mail-started runs should call it; a non-terminal handler in the loop dispatch near `core/loop.ts` ~L1834 (the bot memory tools are the closest non-terminal pattern); `SEQUENTIAL_TOOLS` (~L241-248); widening `virtualKind` (`core/types.ts` L149) and the UI cases that render it; `Run.reports` with store byte-cap checks; tests including a negative control.
- Reports are untrusted model text: truncate, never execute, never let them change permissions, cap so an injected run cannot spam the owner.
- **Size: M.**

### 5.4 Simulate and Change Reports

**How Raindrop does it.** Simulations replay recent production conversations that exercise changed code, not hand-written cases, in a "World" built from traces plus a repo scan; your code, prompts, model and loop run for real while tools and external services are simulated with generated, typechecked responses (cached tool results would tip the agent off). It needs at least 100 events recorded through its SDK. Triggers are a GitHub PR or a `@raindrop simulate` comment; a review replays up to 10 events and reports an overview, a faithfulness score, severity-flagged findings linked to events, and before/after per event. A playground edits a prompt or model and runs up to 10 cases without a PR. https://www.raindrop.ai/simulate/, https://www.raindrop.ai/docs/platform/simulations/, https://www.raindrop.ai/docs/guides/simulations-setup/. Change Reports compare before and after a prompt, model or flag change, tied to a commit (https://www.raindrop.ai/docs/platform/change-reports/). Not found: whether the simulated user is the replayed message or an LLM persona, the judge's model and rubric, pricing.

**Mini version: "Dry-run an edit" (bots first).** Before saving an edit, re-run up to 10 scenarios (saved `BotTestCase`s plus recent ledger runs whose payloads survive) against the saved bot and the unsaved draft, and show per scenario a before/after diff of status, tool steps, proposed mutations, handoffs, tokens and cost, assertion results, and a changed / unchanged / worse verdict. Each scenario runs once by default (three optionally) and is labelled noisy, because the model is real. Tools are real only if `sideEffect` is `"none"`; everything else stays simulated.
- **Builds on.** `runBotSandboxTest`, `ledgerTestInput`, `BOT_VERSION_FIELDS`, `draftBot`, `evaluateBotAssertions`.
- **New work.** (1) A draft entry point. The checkers corrected the earlier "genuinely new" claim: the engine already runs any `Conversation`, so this is plumbing, an option to skip the saved-bot re-read in `runSandbox`, plus a way for the worker action to accept an inline bot. Memory is keyed by `conv.id`, so a draft with the same id sees a sandboxed copy of the real bot's memory. (2) A pure `diffBotTestOutputs(before, after)`. (3) "Before" baseline: run the saved bot first on the same payload in the same session; no storage needed. (4) "Promote run to test case", because only 50 payloads survive. (5) Persisted results (last 10 per bot) and a version stamp on `BotRunEntry`, so results are attributable; the floors-and-ceilings shape of `test/memory-eval/baseline.json` can give a per-bot pass bar. (6) Cost in the comparison: `BotTestOutput.metrics` has tokens but no USD. (7) Optional: stored read-only tool results so a re-run can stub them, and an opt-in judge check.
- **Change Report = the same diff, attributed.** Compare old and new bot definition on the same stored payloads and show it on the version that was saved.
- **Does not transfer.** PR trigger and comments, the auto-built World, LLM-generated tool responses, mining scenarios from large traffic, the faithfulness score, and the LLM-played user. A difference after an edit can be noise or changed real data (the ledger stores only trigger payloads); fixing that needs stored tool outputs and a stubbed `invoke`, or repeated trials.
- **Size: M** (draft path and diff S, persistence and attribution M).

### 5.5 Triage

**How Raindrop does it.** An agent that investigates your agents in Slack, the web app or MCP, from a complaint, screenshot, issue or question, returning root causes with original traces and impact across users, tools and releases. It can create signals, briefs, alerts and experiments, but does not edit code; your coding agent does that over MCP. Scheduled briefs run at most hourly. https://www.raindrop.ai/triage-agent/, https://www.raindrop.ai/docs/platform/triage-agent/. Whether Triage re-runs your agent was cut off in the page text.

**Mini version: "Diagnose this run".** A button, not an always-on investigator.
1. The person opens a failed or flagged run (Ledger row, dead letter) and presses Diagnose.
2. A read-only sandboxed agent reads the `BotRunEntry`, the full `Run` (`store.getRun`), the payload if it is among the newest 50, the last 10 `BotVersion`s and `BotHealth`.
3. It returns an evidence-cited cause and at most one typed proposal: a settings patch limited to `BOT_VERSION_FIELDS` and held to `core/bot-limits.ts` bounds, a new `BotTestCase`, or a memory note.
4. The proposal appears as a diff in Bot Studio; before Apply, the stored payload is dry-run against the patched definition and shown beside the original (the 5.4 path).
5. Apply uses the normal save path, so `recordBotVersion` writes a version and Restore can undo it. Restore covers only `BOT_VERSION_FIELDS`, versions record no author or reason, and recording is best-effort, so an "applied a suggested fix" label is new work.
- Auto-draft when the circuit opens or a dead letter appears is a later phase and is never applied without a click.
- **New work.** A read-only `runTurn` profile with an evidence digest builder and a strict JSON proposal schema; the draft path and diff shared with 5.4; a persisted triage record keyed by bot, run and version; settings (a new triage model setting, a daily cap, an off switch); tests with `FakePlatform` (`test/fake.ts`) including a negative control where a bad proposal must be rejected.
- Run text is untrusted input to this agent too.
- **Size: L.** Cross-run pattern mining is weak with one user's runs, so phase 1 diagnoses a single run.

### 5.6 The smaller ones

- **Failure alerts (Signal Alerts, local).** Emit a typed event where `botHealth` changes (circuit-open, dead letter, and later a new high-severity issue) and route it to the host `notify` capability, once per transition, with ids and counts only. Today only the generic "failed" island glance exists. Add a `Notification` payload kind (for example `circuit_open`, `bot_failure`) or use the CONTRACT §3.11 proactive activities. It does not depend on signals. Respect Do Not Disturb and `notifications.details`. **S–M.** Raindrop: https://www.raindrop.ai/docs/platform/signal-alerts/.
- **Version and cost stamp.** `botVersion` (the active version's `at`, or a settings hash) and `cost` (with the unpriced flag) on `BotRunEntry`, via `ledgerEntryFromRun` (callers `worker.ts` L649 and `core/resume.ts` L268). Attribution is only as good as the 10 kept versions, so show "not enough history" rather than guess. **S.** Raindrop Cost Tracking: https://www.raindrop.ai/docs/platform/cost-tracking/.
- **Promote run to test case / Datasets / Workshop.** "Add as test case" on a Ledger run or Test Bench result writes a `BotTestCase` (max 20 per bot; travels in `.bot.json` packs). **S.** https://www.raindrop.ai/docs/platform/datasets/ and https://www.raindrop.ai/workshop/ (Workshop's docs and storage were not opened).
- **Trajectories.** A claim-vs-tool-result assertion ("says it sent the mail, no successful send step") as a Test Bench assertion and a signal; summary view optional. Needs `BotTestInput` widened to include the trace. **S–M.** https://www.raindrop.ai/blog/trajectories/ (not fetched; known from a summary).
- **Weekly note (Briefs).** A deterministic per-bot health and cost note from the ledger, shaped like `core/memory/digest.ts` and reusing `rollupBotHealth`; no model, no Slack or email. **S.** https://www.raindrop.ai/docs/platform/briefs/.
- **Query surface (Query SDK, headless-first).** Structured filters over the ledger (status, reason, tool, bot, date) first; later a read-only CLI or MCP over ledger, health and test results so the person's own coding agent can query it. Note the CLI and MCP get metadata only by default under `data-protection.md` §6. **S, then M.** https://www.raindrop.ai/blog/announcing-the-query-sdk/ and https://www.raindrop.ai/blog/building-for-agents/.
- **Failure-triggered handoffs.** Add `whenSignal` to handoff rules and a "bot doctor" blueprint. A triage bot cannot hand back to the bot that triggered it (cycle ban), and this edges toward "changing how the engine runs bots", which an earlier bot design listed as a non-goal (section 8). **S–M.**

## 6. Extending each idea to ordinary agent chats

The request named the Mini agent as well as bots; the research focused on bots. What changes for chats, from the code:

- **What exists.** Every chat turn produces a full `Run` (status, reason, steps, tokens, optional cost, `unresolved`, `guard`, attempts), deleted with its chat, plus a `RunSummary` index entry (500 newest, steps and tokens, no USD cost). There is no ledger, no version, no saved definition, and no health state for chats. The Stop hook receives the whole `Run`, so a user's own command hook can compute signals today (it probably does not fire on every failure path; not checked).
- **Signals.** The catalogue is written against `Run`, so most rules apply as is (false success, repeated tool failure, stalled, limit hit, cost spike against the chat's own median; the bot-only rules for handoffs and quiet checks drop out). Storage is the new work: a compact per-run row (run id, conversation id, model, time, signal ids, cost, duration) under its own key with its own declared retention prefix, because the index cap is 500 and runs vanish with their chat. Agent chats also carry reactions bots lack: Stop, steering, pause and takeover, plan revised, change-set rejected (`core/change-set.ts`), rewind branches, struck memory lines. Retry and edit-and-resend (`ui/controller.ts` ~L2740 and ~L2761, cutting the old turn through `ui/rewind.ts`) leave no marker, and Stop cannot be told from a takeover or window-close abort, so two small recorders are needed. **+M over bots.**
- **Issues.** There is no bot version to blame. Group by (signal, tool) and by model per workspace; attributing to a settings change is not possible today. **+S once signals exist.**
- **Self-diagnostics.** Same tool, off by default in chat, gated by its own option (the existing quiet-check block is `o.bot` only). Show an "Agent flagged: ..." chip in `ui/RunView.tsx` and hide the tool call from the step list. **+S.**
- **Dry-run an edit.** Chats have settings, not a saved definition to diff. Offer a "try this setting on my last N prompts" playground with the model, thinking and `maxSteps` overrides `BotTestInput` allows, run in dry-run and ephemeral mode and compared with the stored `Run` from `store.getRun`. Limit it to model and settings swaps and do not attempt it for runs that touched files. **+M.**
- **Diagnose.** A "Why did this go wrong?" action in `ui/RunView.tsx`, enabled on error, stopped, `unresolved`, `guard`, or a rejected change-set or plan. Targets are a memory note or a suggested setting shown as text; skill edits are not auto-applied. Review it like a change-set. **+M.**
- **Alerts.** Chats already reach the same generic island/notify glance. A chat failure alert is a policy choice (it would be noisy), so leave it off.
- **Order.** Do bots first, but write the signal module against `Run` from day one so chats follow without a rewrite.

## 7. Recommended path, and the alternatives

### 7.1 One path, in stages

Everything below is one design at increasing scope, not competing options. Each stage names what must exist before it and what the owner sees afterwards. Keep each phase to 5 files or fewer, begin any structural work on a large file with a separate dead-code cleanup commit (the owner's CLAUDE.md requires it), put new UI state in new files, and gate user-visible parts behind a default-off Labs switch (like `labsWakeLater` and `labsNightCrew`) until the owner decides.

| Stage | What | Needs first | Size | Owner sees afterwards |
| --- | --- | --- | --- | --- |
| 1 | Failure alerts: circuit-open and dead-letter events routed to notify | Nothing; can ship before or alongside stage 2 | S–M | A notification when a bot broke while Mini was closed |
| 2 | Version and cost stamp on ledger entries; "promote run to test case" | Nothing | S | Ledger rows show the version they ran and the cost; a failed run becomes a regression case in one click |
| 3 | Rule-based Signals and derived Issues (bots), with fixtures and precision gate | Stage 2 for the version-aware parts; the rest standalone | M | Chips on Ledger rows, an Issues card in Bot Studio, an issue state in the roster, "done but wrong" runs no longer count as healthy |
| 4 | `report_issue` self-report tool and end-of-run auto-report | Stage 3's catalogue to feed | M | "The bot says it was stuck" badges, and a first explicit failure signal on unattended runs |
| 5 | Dry-run an edit and Change Report: draft path, diff, persisted results | Stage 2 | M | "Compare with saved bot" panel in Test Bench; a before/after report per saved version |
| 6 | "Diagnose this run" with a typed, undoable proposal | Stage 5; better with stages 3-4 | L | A diagnosis with cited evidence and a dry-run-verified fix to apply or ignore |
| 7 | Ordinary agent chats: signal row store, recorders, chat chip, "Why did this go wrong?"; also stored issues if the owner wants history beyond 200 runs | Stages 3-4 written against `Run` | M–L | The same chips and flags in agent chats |
| 8 | Opt-in model features and extras: judge-based and custom signals, weekly note, query surface | Stage 3 row; owner answers on model spend | L | Match / Not Match signals, a weekly per-bot note, a read-only query surface |

Why this order: stage 1 closes the visible hole at the lowest cost and does not depend on signals; stage 2 is small and everything attributable needs it; stage 3 fixes the "done is success" blind spot with no model, store or contract change; stage 4 adds the highest-precision signal; stages 5 and 6 share one diff and draft path; stage 8 is last because it is the costliest and noisiest and needs owner decisions.

### 7.2 Genuinely different alternatives

**A. LLM-judge first, no rule layer.** A cheap model reads a compact digest of every finished run and returns verdicts and labels, as Raindrop's Signals do.
- For: it can catch what rules cannot (a clean-looking wrong answer, user frustration) and is how Raindrop reaches those cases; one mechanism covers bots and chats.
- Against: it spends the person's tokens on every run (no global cheap model exists, `dreamModel` falls back to the chat model); it sends run summaries to a model, which D7 and `data-protection.md` §6 allow only with a per-call receipt and existing model rules; run text from mail and web is untrusted input to the judge; results are not deterministic, so there are no fixtures and no precision gate, and it cannot raise an offline alert cheaply. Raindrop's cost answer (a trained classifier at 1/1,600 of frontier cost) is not available to Mini.
- Verdict: not recommended as the base. Recommended as stage 8, built on the same signal row and run digest, because the structural layer finds the failures Mini currently misses at zero model cost.

**B. Export run data to Raindrop (or another hosted tool) instead of building.**
- For: no build, and Raindrop already offers Signals, Issues, Simulations and Triage; it also has a local open-source debugger (Workshop) and a query SDK.
- Against: Raindrop works from content, and Mini's content is sealed by decision D7; the data-protection gate allows integrations to receive only structural fields by default, which would give Raindrop little to analyse. D8 and "Telemetry: none" (D35) point to self-hostable, no-telemetry defaults, and nothing read says Raindrop's platform can be self-hosted (only its Signal Builder has zero-data-retention hosting, per its own post). Its Simulations need at least 100 events recorded through its SDK (Mini bots run a few times a day) and its tool simulation is built for a repo and PR flow Mini bots do not have. Whether its SDK supports Mini's TypeScript loop, and its pricing, are unconfirmed.
- Verdict: not recommended as the main route. A small opt-in pilot on a non-sensitive bot, with owner approval of each release, would be the way to learn if the hosted analysis is worth more than the local one; that is my inference, not something the inputs established.

**C. Hooks only (do nothing in core).** The Stop hook already receives the whole `Run` (`core/loop.ts` L3239) and users can configure command hooks in `mini/hooks.json`.
- For: zero core change; fits power users.
- Against: it needs the person to write scripts, it covers neither circuit-open nor dead letters (no event fires), and it probably misses error paths (not checked). It does not fix the status-only verdict.
- Verdict: not recommended as the answer; useful as a stopgap and as the reason to keep signal output machine-readable.

**D. Expose data and let the person's coding agent do the triage** (Raindrop's own split: its Triage Agent does not edit code, the coding agent does over MCP).
- For: no model spend inside Mini and no proposal schema to build; fits stage 8's read-only CLI or MCP surface.
- Against: CLI and MCP get metadata only by default and content needs approval each time (`privacy.release.cli` and `privacy.release.mcp`); it needs the person to have and use such an agent; and the verified undo, dry-run and diff flow of stage 6 is lost.
- Verdict: a cheap complement to stage 6, not a replacement; it comes with the query surface in stage 8.

## 8. Bot capability gaps, ranked by value and effort

These stand on their own: each is worth fixing even if no Raindrop idea is adopted. Ranking is by value to a bot owner per unit of effort. "Checked" means a checker or I re-opened the code; "Reported" means it came from the research and I did not re-open it.

1. **Failure alerts (value high, effort S–M).** Evidence (checked): the circuit trips in `core/bot-engine.ts` ~L634 and nothing is emitted; circuit state shows only in `ui/BotStudio.tsx` and `ui/Inspector.tsx`; a paused bot is skipped silently (`worker.ts` ~L552 and ~L1075, `core/mail-watch.ts` ~L172 and ~L196); only a generic "failed" glance reaches the host. Fix: typed event where `botHealth` changes, routed to `notify`, once per transition.
2. **Version and cost on ledger entries (medium, S).** Evidence (checked): `BotRunEntry` has neither; `BotVersion` is keyed only by `at`; `Run.cost` exists but the ledger drops it. Fix: stamp both in `ledgerEntryFromRun`; show "not enough history" beyond 10 versions.
3. **Silent-failure visibility (high, M).** Evidence (checked): health is verdict-by-status; the ledger stores only a tool-step count; `Run.unresolved` and the stop reason are read nowhere for health. Fix: persist signals at settle time (5.1).
4. **Self-report tool (high, M).** Evidence (checked): no bot-callable "I failed" tool; `finish_quiet_check` ends the run and cannot be reused. Fix: a non-terminal tool with its own gate (5.3).
5. **Test Bench depth (medium-high, M).** Evidence (checked): substring-only assertions, no results history, 20 cases per pack, UI ignores unsaved edits to a saved bot, worker action needs an existing case, sandbox still runs `sideEffect: "none"` tools for real. Evidence (reported): payloads survive for only the newest 50 runs and the ledger cannot say which are gone, so replay `exact` is the only hint. Fix: draft path, persisted results, "promote run to case", a "payload dropped" marker, optional rubric assertion.
6. **Automatic recovery from transient failures (medium, S–M).** Evidence (reported): circuit reset and dead-letter retry are manual, and `half_open` is a label only. Fix: after a purely transient or rate-limit failure, schedule one probe run; never auto-retry actions whose outcome is unknown (`outcomeUnknown` in `core/unresolved.ts`).
7. **Failure-triggered handoffs (medium, S–M).** Evidence (checked): `escalation` handoffs exist per bot but rules cannot match signals. Fix: `whenSignal` and a "bot doctor" blueprint; the doctor bot cannot hand back to the bot that triggered it.
8. **Learning from corrections (high long-term, L).** Evidence (checked): no thumbs, rating or correction capture; memory kinds are only cursor, seen, summary, note with 4 KB values and a 64 KB doc. Fix: capture a correction, propose a lesson, save only on the owner's yes, and also generate a test case.
9. **Memory (medium, L).** Evidence (reported): 64 KB per-bot cap, no search or consolidation. Writable also through the open `agent.bot.state.v1` RPC, which does not check the caller (checked).
10. **Composition and sharing (lower, M).** Evidence (checked): handoffs are chain-only, fire-and-forget, at most 3 hops.

## 9. Risks and open questions for the product owner

### Risks

- **False positives** train owners to ignore the card. Mitigate with thresholds, an Ignore action and the fixture gate in 5.1.
- **Windows bound history.** 200 ledger runs and 10 versions limit trends and attribution; show "not enough history".
- **Untrusted text.** Run text, mail and web content must be treated as untrusted by any judge, triage agent or report tool.
- **Self-diagnostic spam.** An injected run could flood reports; cap per run and per bot.
- **Dirty tree and lanes.** `core/resume.ts` and `core/store.ts` have uncommitted edits (both are on the ledger and health paths). `docs/AGENTS.md` assigns `apps/agent/` to the agent-app lane and `docs/` and contract types to the integrator, with out-of-lane changes requested through `docs/CHANGE_REQUESTS.md`; that file describes a shared checkout at `/home/claude/mini` and may be out of date, so check it still applies. A new `agent.bot.issues.v1` action for the Dashboard's "Needs you" line (`apps/dashboard/src/core/needs.ts` reads `agent.runs.list.v1` today) would be a contract change and needs such a request.
- **Earlier non-goal.** The bot-experience design lists "Changing how the engine runs bots (triggers, schedules, handoffs, limits)" as a non-goal (`docs/superpowers/specs/2026-11-23-bot-experience-design.md`, Non-goals, ~L35). It belongs to that 2026-11-23 design, and its neighbour "Version history for bots" has since shipped, so it is not a standing ban. Signals, alerts and the self-report tool do not change triggers, schedules, handoffs or limits; failure-triggered handoffs (`whenSignal`) would.
- **External harness runs** give weaker signals; label them "not checked".

### Open questions (most decision-changing first)

1. Should this stay on bots first, or cover ordinary Mini agent chats in the same release? (Bots reuse the ledger; chats need a new per-run signal store with its own retention.)
2. Should bot failure alerts be on by default or Labs-only, and which channel: the existing host notification with Do Not Disturb, or the manifest-declared proactive activities?
3. May Mini spend the person's tokens, and send run summaries to a model, for judged signals and "Diagnose this run" (no global cheap model exists, so a model setting must be added)? The rule-based stages work without it.
4. Should the signal work wait until the uncommitted changes to `core/resume.ts` and `core/store.ts` are committed, and may I file the change request for a Dashboard "Needs you" action?
5. Do you want any team or fleet view across people? As written, D7, D19 and D35 conflict with it; it would need a new recorded decision, a contract and portal change, and counts-only data. Without it, everything stays on the device.
6. Do you want a small, opt-in pilot of Raindrop itself on a non-sensitive bot (alternative B), or is a local-only design the rule?

## 10. How this was produced and its limits

Two multi-agent research passes ran over the repo and Raindrop's pages. The first produced a bot issue-detection feasibility report and a bot capability-gap list; a critic reviewed it and checkers tried to refute 15 of its claims against the code. The second produced the Simulate, Signals, Triage, Self Diagnostics and other-products mapping; checkers tried to refute 6 of its claims. This document merges both: every refuted claim is stated in its corrected form, the critic's fixes are applied, and where I could settle a question by opening the file (constants, the ledger hook point, the headless notification path, the decision texts, the git state of the hot files, the non-goal and lane documents) I did. Nothing was executed: no tests, builds or app runs. All behaviour statements come from reading code.

Limits.
- **Raindrop pages were read through a text index, some of it rendered as images, so figures and names may carry transcription errors.** Unconfirmed: the Issue Detection page (algorithm, thresholds, how a commit is blamed) and the marketing page's "hundreds of signals, trajectory embeddings"; the full list of Signals presets (seven were legible); the unit a Signal runs on in the UI; alert windows and cooldowns; Simulate's judge model and rubric, simulated-user source and pricing; the Self Diagnostics model tool's input schema; Workshop and Query SDK beyond marketing and blog snippets; the Triage FAQ on whether it re-runs your agent; the Trajectories and PII redaction pages; whether Raindrop's platform can be self-hosted; Raindrop's own cost and accuracy claims.
- **Mini facts not confirmed:** whether interactive in-app bot runs write the ledger the same way as headless ones (a grep found no use in `ui/` or `core/loop.ts`); whether the Stop hook fires on every failure path; whether `hook-config.ts` loads user hooks for bot runs; the `@mini/kit` source for `BotAvatarState`; what `ui/bots/draft.ts` `draftBot` carries beyond role, instructions, mode and identity; whether any action declared `sideEffect: "none"` is costly; run record retention beyond chat deletion; whether the Agent manifest already declares `bot-runs:` and `bot-payload:` retention prefixes; whether `core/nightcrew.ts` is rate-limited (its header says it runs only when the person presses "Run the night").
- **Line numbers** marked "~" are approximate; those marked "re-read" were opened in this pass. The tree is dirty, so re-read before editing.
- Sizes and the proposed thresholds, fixtures, key name and ranking are my judgement and have not been tried.
