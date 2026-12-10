# Repeat-Task Skill Suggestion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a person types the same kind of task three times, the Agent offers to save it as a standard profile skill, using no model tokens until the person says yes.

**Architecture:** A pure counter module in the Agent's core fingerprints each finished, person-typed run (hashed content words, Jaccard match) in `storage.kv` and raises an offer through the `settled` event. On Yes the window makes one capped model call (or uses a template) to draft a `SKILL.md`, shows a preview, and saves through a new host capability `skills.write` that only the first-party Agent's own window may call.

**Tech Stack:** Rust (`mini-host`, `mini-contract`), TypeScript/React (`@mini-app/agent`), vitest, cargo test. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-11-repeat-task-skill-suggestion-design.md`

**Code anchors:** `/tmp/skill-sugg-facts.md` holds file:line anchors and quoted signatures on `main` for every edit point below, grouped by area (host, declare, agentCore, agentUi). Read your area before editing; re-read the code itself, since `main` moves.

## Global Constraints

- No model call and no extra prompt text before the person clicks Yes. The draft call: input clipped to 3 prompts × 400 characters, at most 30 action ids, output cap 600 tokens.
- Skill file rules are the existing ones: name per `valid_name`, description ≤ 300 characters on one line, file ≤ 64 KB, ≤ 100 profile skills.
- `skills.write` is callable only by app `dev.mini.agent`, first party, as `Actor::App`, in a context with no organisation. Never from a run. Not added to the Agent's model-facing tools.
- Only text the person typed (`run.prompt` of `typed` runs) and action ids may enter the draft request. No tool inputs, tool outputs, model answers or web text.
- No new dependency in any `Cargo.toml` or `package.json`.
- Scope commands to the crate or package (`cargo test -p mini-host`, `pnpm --filter @mini-app/agent test`). Never `--workspace`.
- Implementers do not run git commands that write. The integrator commits after each task.
- At most five hand-edited files per task (generated files and new test files aside). Match the surrounding style; touch nothing unrelated.
- User-facing copy is fixed in this plan; use it verbatim.

## Review Focus

1. A model draft whose description contains `: `, quotes or a line break: the person must get a savable skill, not a host refusal. (`checkDraft` makes it plain; Task 5 test.)
2. The person edits the name in the preview to something invalid ("Before After", empty, 80 characters): the card stays open with a plain reason; nothing is written. (Task 6 test + Task 1 refusal.)
3. The runs behind an offer were deleted before Yes: the draft still works from what remains, or from the title; no crash, no empty skill. (Task 5 and 6 tests.)
4. The model wraps its JSON in prose or a code fence, or returns a 10,000-character body: parsed if possible, body cut to 1,500, otherwise the template. (Task 5 test.)
5. Prompts that are all stop words or that hash to an empty set ("can you do it for me"): never counted, and two empty fingerprints never match (`jaccard` returns 1 for two empty sets). (Task 3 test.)

---

### Task 1: Host capability `skills.write`

**Files:**
- Modify: `crates/mini-contract/src/lib.rs` (append `"skills.write"` as the last entry of `CAPABILITIES`)
- Modify: `crates/mini-host/src/skills.rs` (`valid_name`, `one_line` → `pub(crate)`; add `save`, `check_caller_context`)
- Modify: `crates/mini-host/src/caps.rs` (`BUILTIN`; `builtin_side_effect` arm `("skills.write", _) => SideEffect::Local`; outer `match cap` arm; handler `skills_write`)
- Modify: `crates/mini-host/src/apps.rs` (install-review label)
- Test: `crates/mini-host/tests/skills.rs` for file behaviour; in-crate tests beside the existing first-party tests (they install with `apps::local_package_bytes` and source `"local"`) for the caller checks

**Interfaces:**
- Produces (HTTP, used by Task 5): `POST /api/v1/cap/skills.write/check` body `{}` → `{ "ok": true }`; `POST /api/v1/cap/skills.write/save` body `{ "name", "description", "body" }` → `{ "id": "profile:<name>", "name", "description", "source": "profile", "bytes" }`.
- Errors: `forbidden` (caller is not the Agent's window; or `detail.reason = "org_context"`), `invalid_input` (name, description, body/size), `conflict` with `detail.reason = "name_taken"` or `"limit_reached"`.
- File written: `---\nname: <name>\ndescription: <description>\n---\n\n<body trimmed>\n`.

- [ ] **Step 1: Write failing tests.** One test per line, each asserting the HTTP status/code and the state of the folder:
  - `save_writes_a_listed_profile_skill`: save `before-after`; the `skills` op lists `profile:before-after` with the same description; `skill` returns the body.
  - `save_refuses_existing_name`, `save_refuses_name_differing_only_by_case` (`Triage` folder exists, save `triage`), `save_refuses_name_declared_by_another_folder` (folder `a-old` with `name: triage`): `conflict`, `name_taken`, no new folder.
  - `save_refuses_name_of_a_visible_app_skill`: `conflict`, `name_taken`.
  - `save_refuses_bad_name` (`Before After`, empty, 65 characters), `save_refuses_multiline_description`, `save_refuses_description_needing_quotes` (`"x`, `a: b`, `[x]`, `` `x` ``, `a #b`), `save_refuses_long_description` (301 characters), `save_refuses_oversize_body` (> 64 KB), `save_refuses_blank_body`: `invalid_input`, no folder.
  - `save_refuses_the_101st_skill`: `conflict`, `limit_reached`.
  - `save_refuses_symlinked_skills_folder` (unix): refused, nothing written through the link.
  - `save_creates_missing_skills_folder`.
  - `failed_save_leaves_no_folder`: after any refusal above, `<profile>/skills/<name>` does not exist.
  - `description_round_trips`: saved description equals `parse_frontmatter`'s reading, for `Show a before and after of design changes (side by side)`.
  - `save_refused_for_other_app` (an app that declares and is granted `skills.write` but is not `dev.mini.agent`), `save_refused_from_a_run` (`TokenKind::AgentRun` token of the Agent), `save_refused_in_org_context` (`org_context`), `check_ok_for_agent_window`, `check_refused_when_not_granted`: `forbidden` or the grant error.
  - `save_is_logged`: an activity entry exists for the save.
- [ ] **Step 2: Run** `cargo test -p mini-host skills` — expect the new tests to fail (unknown capability).
- [ ] **Step 3: Implement.** `skills::save(state, ctx, name, description, body) -> MiniResult<Value>` does validation, the name and count checks against `scan_root` (case-folded folder names and declared names) and `collect` (app and team skills in `ctx`), then create-folder → temp file → rename under one process-wide mutex in `skills.rs`; on any error after the folder was created, remove it; finally read back by id. The caller test is the `skillsForResume` test in `caps.rs` copied exactly, plus `call.context.org.is_none()`. The handler logs with `state.log` on success and refusal. Run blocking file work the way the `skills`/`skill` arm does.
- [ ] **Step 4: Run** `cargo test -p mini-host skills` and `cargo test -p mini-contract` — expect PASS. Run `cargo clippy -p mini-host -p mini-contract` — expect no new warnings.

### Task 2: Declarations, docs, Agent manifest

**Files:**
- Modify: `sdk/types/capabilities.ts` (append `"skills.write"` to `CAPABILITY_IDS`, matching the Rust order; `capabilityInfo` case, `sensitive: true`)
- Modify: `sdk/js/test/capabilityTable.test.ts` (add to the sensitive list)
- Modify: `apps/builder/src/core/capabilities.ts` (a `USES["skills.write"]` pattern like its neighbours)
- Modify: `docs/CONTRACT.md` (capability table row; § 3.9 paragraph on saving), `developer/capabilities.md` (entry)
- Modify: `apps/agent/manifest.json` (capability, setting, version `1.14.0` → `1.15.0`, or one minor above whatever it is)
- Generated, do not hand-edit: `sdk/types/manifest.schema.json` via `UPDATE_SCHEMA=1 cargo test -p mini-contract schema`; `developer/manifest.md`, `developer/sdk-reference.md` via `node tools/build-dev-docs.mjs sync`

**Interfaces:**
- Consumes: Task 1's capability id and op names.
- Produces: manifest setting key `suggestSkills` (boolean, default `true`), read by Task 4.

Copy:
- Install-review sentence (also the label in `apps.rs`, Task 1): `Save a skill to your skills folder after you approve it`
- Manifest capability reason: `Save a task you repeat as a skill, after you review it.`
- Setting title: `Suggest skills for repeated tasks`; description: `When you ask for the same kind of task several times, offer to save it as a skill. Nothing is sent to a model until you say yes.`
- CONTRACT table row: capability `skills.write`, ops `check, save`, note `first-party Agent app's own window only; personal contexts only; creates <profile>/skills/<name>/SKILL.md, never overwrites`.

- [ ] **Step 1:** Make the edits; run the two generators.
- [ ] **Step 2: Run** `pnpm --filter @mini/sdk test`, `pnpm --filter @mini/shell test`, `pnpm --filter @mini-app/builder test`, `cargo test -p mini-contract` — expect PASS. Run `node tools/build-dev-docs.mjs check` if it exists — expect clean.
- [ ] **Step 3:** Do not run `tools/pack-apps.mjs`; `packages/catalog.json` stays as it is.

### Task 3: Counter module

**Files:**
- Create: `apps/agent/src/core/skillHints.ts`
- Test: `apps/agent/test/skill-hints.test.ts` (or wherever core tests live; follow the nearest memory test)

**Interfaces (Produces):**

```ts
export const MATCH_THRESHOLD = 0.7, MIN_WORDS = 3, MAX_WORDS = 40, MAX_HINTS = 200, KEEP_RUNS = 10;
export const EXPIRE_MS = 30 * 86_400_000, WINDOW_MS = 14 * 86_400_000, OFFER_GAP_MS = 86_400_000;
export const OFFER_RUNS = 3, OFFER_DAYS = 2;
export type HintState = "counting" | "dismissed" | "saved";
export interface Hint { id: string; words: number[]; count: number; runs: { id: string; at: number }[];
  firstAt: number; lastAt: number; state: HintState; skill?: string }
export interface HintStore { hints: Hint[]; lastOfferAt?: number }
export interface SkillOffer { hintId: string; title: string; count: number; runIds: string[] }
export function hash32(word: string): number;                       // FNV-1a, Math.imul, unsigned
export function fingerprint(prompt: string): number[] | undefined;  // sorted unique hashes of contentSet; undefined outside 3..40
export function similarity(a: number[], b: number[]): number;       // Jaccard; 0 when either is empty
export function recordRun(store: HintStore | undefined, r: { runId: string; prompt: string; title: string; at: number },
  dayOf?: (at: number) => string): { store: HintStore; offer?: SkillOffer };
export function setHintState(store: HintStore | undefined, hintId: string, state: HintState, skill?: string): HintStore | undefined;
export function scrubRuns(store: HintStore | undefined, runIds: ReadonlySet<string>): HintStore | undefined;
export function toolActions(steps: readonly Step[]): string[];      // ordered, de-duplicated action ids of finished, unblocked kind "tool" steps, max 30
```

`recordRun` never mutates its input. `SkillOffer.count` is the number of the hint's runs inside `WINDOW_MS`; `runIds` are its latest three, newest first. `dayOf` defaults to the local calendar day.

- [ ] **Step 1: Write failing tests:**
  - `fingerprint_ignores_short_and_long`: `"yes"`, `"continue please"`, `"can you do it for me"` → `undefined`; a 41-content-word prompt → `undefined`.
  - `similarity_of_empty_sets_is_zero`.
  - Fixture, must match (≥ 0.7): `"Give me a before and after of these design changes"` with `"give me before and after of the design changes"` and with `"Give me the before and after for these design changes please"`.
  - Fixture, must not match: `"fix failing tests in the auth module"` with `"fix failing tests in the billing module"`; `"summarise yesterday's pull requests for the team"` with `"give me a before and after of these design changes"`.
  - `first_prompt_words_are_kept`: after three matching runs, `hint.words` equals the first run's fingerprint.
  - `offer_needs_three_runs_on_two_days`: three runs on one day → no offer; a fourth the next day → offer with `count` 4 and three `runIds`; two runs on two days → no offer.
  - `offer_at_most_once_a_day`: an offer sets `lastOfferAt`; a matching run 23 hours later → no offer; 25 hours later → offer.
  - `runs_outside_14_days_do_not_count`.
  - `dismissed_and_saved_never_offer`.
  - `expiry_and_cap`: a hint last seen 31 days before `at` is dropped; with 200 hints a new one evicts the least recently seen.
  - `keeps_last_ten_runs`.
  - `scrub_removes_run_ids`: a `counting` hint left with no runs is dropped; a `dismissed` one stays.
  - `toolActions_filters`: skips `kind: "agent"`, blocked, denied and failed steps; de-duplicates; caps at 30.
  - `no_prompt_text_is_stored`: `JSON.stringify(store)` contains none of the prompt's words.
- [ ] **Step 2: Run** `pnpm --filter @mini-app/agent test skill-hints` — expect FAIL (module missing).
- [ ] **Step 3: Implement** using `contentSet` from `memory/text.ts`. If the match fixture fails at 0.7, adjust `MATCH_THRESHOLD` within 0.65–0.75 so that both fixture groups pass, and say so in the report.
- [ ] **Step 4: Run** the tests and `pnpm --filter @mini-app/agent typecheck` — expect PASS.

### Task 4: Wiring in the Agent's core

**Files:**
- Modify: `apps/agent/src/core/types.ts` (`RunOptions.typed?: boolean`, `RunOptions.suggestSkills?: boolean`; `skillOffer?: SkillOffer` on the `settled` event)
- Modify: `apps/agent/src/core/session.ts` (`typed?: boolean` on `SendOptions` and `Queued`; `optionsFor` sets `typed: true` only for a queued message that carries it; steer copies and restored messages do not carry it)
- Modify: `apps/agent/src/core/loop.ts` (call in `finish`, after the remember-task block and outside the memory condition; pass the offer to where `settled` is emitted, not onto the stored `Run`)
- Modify: `apps/agent/src/core/store.ts` (`K.skillHints`; `scrubRuns` inside `removeRuns` through `updateKv`)
- Modify: `apps/agent/src/core/settings.ts` (`suggestSkills`, default `true`)
- Test: beside the existing loop/session tests

**Interfaces:**
- Consumes: Task 3's `recordRun`, `scrubRuns`, `toolActions`, `SkillOffer`; Task 2's setting key.
- Produces: `settled` event `{ type: "settled", conversationId, runId, status, skillOffer? }`; per-message `typed`; kv key `skillHints` holding a `HintStore`.

A run is recorded only when all hold: `opts.typed === true`; `opts.suggestSkills !== false`; status `done`; not `dryRun`; not `ephemeral`; not a sub-agent; guard not flagged; `opts.context?.org` unset; `toolActions(run.steps).length > 0`; `screen(run.prompt, { typedByPerson: true })` passes; `fingerprint(run.prompt)` defined. The write is `updateKv(kv, K.skillHints, cur => recordRun(cur, …).store)`, with the offer taken from the update that succeeded. A failure here is caught and never fails the run.

- [ ] **Step 1: Write failing tests** driving a run with the fake platform the neighbouring tests use:
  - `typed_run_with_a_tool_is_recorded` (kv has one hint).
  - One test per exclusion, each leaving kv untouched: not typed, `suggestSkills: false`, status not `done`, dry run, ephemeral, sub-agent, flagged, organisation context, no tool step, credential-like prompt.
  - `records_the_prompt_before_the_hook`: with a `UserPromptSubmit` hook appending context, the stored fingerprint equals `fingerprint(typed text)`.
  - `third_run_on_second_day_emits_offer_on_settled`, and the stored `Run` has no `skillOffer`.
  - `detection_makes_no_model_call`: count `complete` calls with and without the feature; equal.
  - `typed_is_per_message`: a message sent with `typed` yields `opts.typed`; a steered or restored message does not.
  - `deleting_a_chat_scrubs_its_run_ids`.
- [ ] **Step 2: Run** them — expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter @mini-app/agent test` and `pnpm --filter @mini-app/agent typecheck` — expect PASS.

### Task 5: Draft module and bridge

**Files:**
- Create: `apps/agent/src/core/skillDraft.ts`
- Modify: `apps/agent/src/core/types.ts` (optional `Platform` methods `canSaveSkills?(): Promise<boolean>` and `saveSkill?(s: SkillDraft): Promise<{ id: string; name: string }>`)
- Modify: `apps/agent/src/platform/ui.ts` (the two methods, calling capability `skills.write` ops `check` and `save` beside `listSkills`; `canSaveSkills` returns `false` on any error)
- Test: `apps/agent/test/skill-draft.test.ts`

**Interfaces (Produces):**

```ts
export interface SkillDraft { name: string; description: string; body: string }
export const DRAFT_MAX_TOKENS = 600, PROMPT_CLIP = 400, BODY_MAX = 1500, MAX_PROMPTS = 3;
export function draftRequest(prompts: string[], actions: string[], taken: string[]): { system: string; user: string };
export function parseDraft(text: string): SkillDraft | undefined;            // tolerant of code fences and surrounding prose
export function checkDraft(d: SkillDraft, taken: string[]): SkillDraft | undefined;
export function templateDraft(prompts: string[], title: string, taken: string[]): SkillDraft;
export function plainDescription(s: string): string;                        // one line, ≤ 300, no quoting needed by the host rule
export function skillName(s: string, taken: string[]): string;              // valid per the host rule; "-2", "-3"… when taken
```

`checkDraft` normalises name and description, cuts the body to `BODY_MAX`, and returns `undefined` when the body is blank or fails `screen(body, { typedByPerson: true })` or the guard's text scan. `templateDraft` always returns a valid draft: name from the three most frequent content words of the prompts (or `saved-task`), description from the title, body `Do this task:\n\n<first prompt, clipped>`.

- [ ] **Step 1: Write failing tests:**
  - `request_contains_only_prompts_actions_and_names`: every prompt is clipped to 400; at most 3 prompts and 30 actions; the strings contain nothing else passed in.
  - `parses_fenced_and_wrapped_json`; `rejects_non_json`.
  - `check_makes_description_plain`: `Shows: "before" and after\nfor changes` → single line with no `": "`, no quotes; ≤ 300.
  - `check_cuts_body_to_1500`; `check_rejects_blank_body`; `check_rejects_credential_like_body`.
  - `name_is_valid_and_unique`: `Before After!` → `before-after`; with `before-after` taken → `before-after-2`; empty → `saved-task`.
  - `template_is_always_valid`, including with an empty prompt list and a title only.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement.** **Step 4: Run** tests and typecheck — expect PASS.

### Task 6: Controller and card

**Files:**
- Modify: `apps/agent/src/ui/uiState.ts` (`skillOffer?: SkillOfferUi`)
- Modify: `apps/agent/src/ui/controller.ts` (set `typed` in `deliver` when `opts.fromDraft && !opts.literal`; map `suggestSkills` beside `rememberTasks`; handle `skillOffer` on `settled`; the four actions below; clear the card on the next send)
- Modify: `apps/agent/src/ui/Composer.tsx` (`SkillOfferCard` in the notes fragment beside `BudgetCard`, same card and button classes)
- Test: beside the existing controller tests

**Interfaces:**
- Consumes: `settled.skillOffer` (Task 4); `draftRequest`, `parseDraft`, `checkDraft`, `templateDraft`, `skillName` (Task 5); `platform.canSaveSkills`, `platform.saveSkill` (Task 5); `setHintState` (Task 3).
- Produces:

```ts
interface SkillOfferUi { convId: string; hintId: string; title: string; count: number; runIds: string[];
  phase: "offer" | "drafting" | "preview" | "saving" | "saved"; draft?: SkillDraft; error?: string }
controller.dismissSkillOffer(): Promise<void>      // Not now → hint "dismissed", card gone
controller.acceptSkillOffer(): Promise<void>       // Yes → drafting → preview
controller.saveSkillOffer(name: string): Promise<void>
controller.cancelSkillOffer(): void                // Cancel → card gone, hint stays "counting"
```

Behaviour: on `settled` with an offer for the visible chat, call `canSaveSkills()`; show the card only on `true`. `acceptSkillOffer` loads the offer's runs from the store, takes their `prompt`s (falls back to the title), and the latest run's `toolActions`; if the chat's model has `providerKind === "local_agent"`, or there is no model, it uses `templateDraft` with no call; otherwise one `platform.complete` with `maxTokens: DRAFT_MAX_TOKENS`, then `parseDraft` → `checkDraft`, falling back to `templateDraft` on any failure. `saveSkillOffer` validates the edited name with `skillName` (unchanged means valid), calls `saveSkill`, then marks the hint `saved`, refreshes the skill list, and shows the saved line; on refusal it keeps `phase: "preview"` and sets `error`.

Copy:
- Offer: title `Turn this into a skill?`; text `You've asked for something like “{title}” {count} times in the last two weeks.`; buttons `Not now`, `Yes`.
- Drafting: `Writing the skill…`
- Preview: label `Name`; disclosure `Show steps` / `Hide steps`; buttons `Cancel`, `Save`.
- Saved: `/{name} saved. Type / to use it.`
- Errors: `A skill named {name} already exists. Change the name and try again.`; `Your skills folder is full (100 skills). Remove one to save another.`; `Use lowercase letters, digits and hyphens for the name.`; otherwise the host's message.

- [ ] **Step 1: Write failing tests** with the fake platform:
  - `composer_send_is_typed_and_literal_send_is_not`.
  - `offer_shows_only_when_host_allows`: `canSaveSkills` false → no card.
  - `not_now_dismisses_and_makes_no_model_call`.
  - `yes_makes_exactly_one_capped_call`: one `complete` with `maxTokens` 600 whose text contains the prompts and no tool output.
  - `yes_on_harness_model_makes_no_call_and_uses_template`.
  - `yes_falls_back_to_template_when_the_call_fails`, `…when_runs_are_gone` (title only).
  - `save_marks_saved_and_refreshes_skills`; `save_refusal_keeps_preview_with_reason` (`name_taken`); `invalid_edited_name_is_not_sent`.
  - `cancel_leaves_hint_counting`; `next_send_clears_the_card`.
- [ ] **Step 2: Run** — expect FAIL. **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter @mini-app/agent test`, `pnpm --filter @mini-app/agent typecheck`, then from the root `pnpm lint` and `pnpm typecheck` — expect PASS.

### Task 7: Whole-branch check

- [ ] `cargo test -p mini-host`, `cargo test -p mini-contract`, `cargo clippy -p mini-host -p mini-contract`.
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm --filter @mini-app/agent test`, `pnpm --filter @mini/sdk test`, `pnpm --filter @mini/shell test`, `pnpm --filter @mini-app/builder test`.
- [ ] Independent review of the branch diff against the spec's Goals, Anti-goals and this plan's Review Focus.
