# Offer to save a repeated task as a skill

Date: 2026-12-11. Status: approved by the owner on 2026-12-11; code facts re-checked against `main` the same day.

Source of the idea: Phil Pitus's concept (x.com/pitus_/status/2131039108982038843). After a person asks for the
same thing several times, a card above the composer says "Turn this into a skill? You've asked for a before and
after 5 times this week." with **Not now** and **Yes**. Yes saves `/before-after`, which then shows in the `/` menu.

Related notes already in this repo: MEM9 in `docs/research/agent-memory.md` (skill proposals from 3 or more
similar successful episodes, saved only on accept, to `<profile>/skills`), the "3 or more times on 2 or more days"
suggestion rule in `docs/research/apps/recipes.md`, and "Save as skill" listed as missing in `docs/PARITY_PLAN.md`.

## Intent

When a person keeps asking the Agent for the same kind of task, Mini notices and offers, once and quietly, to
save it as a skill. On yes, a standard `SKILL.md` lands in the person's own skills folder and works everywhere
skills work today.

The owner's two requirements:

1. **Cheap.** Noticing the repetition must use no model tokens. Writing the skill may use one small model call,
   and only after the person says yes.
2. **Standard.** The saved skill is a real `<profile>/skills/<name>/SKILL.md` (CONTRACT § 3.9), not something
   private to the Agent app.

## Goals

- G1. No model call, and no extra prompt text, until the person clicks Yes. A person who never accepts an offer
  pays nothing.
- G2. Accepting costs at most one model call with hard caps: about 1,500 tokens in, 600 out. If that call fails,
  no suitable model is available, or the chat runs on an external harness, a skill is drafted from a template
  with no model call.
- G3. The saved skill follows the existing file rules (name, 300-character description, 64 KB, 100 per source)
  and is listed by the existing `skills` op, the `/` menu and `mini skills`.
- G4. The offer never blocks, appears at most once per finished run and at most once a day per workspace, and
  "Not now" is remembered.
- G5. Nothing reaches a saved skill that the person did not type themselves or read and approve in the preview.

## Non-goals

- Spotting paraphrases that share few words ("show the diff visually" against "before and after"). Word overlap
  only. Embeddings stay out (MEM12 keeps them optional; the binary budget is 25 MiB).
- Counting repeats across workspaces. Counting is per workspace, where runs already live.
- Offers in an organisation's workspaces. The first version is personal workspaces only (Design 1).
- Prompts of fewer than 3 content words. An unbroken run of Chinese or Japanese falls here too: the word
  splitter treats it as one token. This is not a full exclusion of scripts written without spaces: the same text
  with punctuation between phrases, and Thai, split into fragments and do get a fingerprint, so an identical
  repeat can match. Nothing tests or tunes that case.
- Runs on an external harness (Claude Code, Codex, Pi, ACP). Their tool use is not visible as tool steps.
- Editing, renaming, deleting or overwriting skills from the Agent. The new host operation only creates.
- Publishing to the portal as a team skill.
- Replacing MEM9's Dream-based proposals. This is the token-free path to the same outcome; Dream can later feed
  the same offer card.

## Anti-goals

- A skill saved without the person seeing its text first.
- Any path by which web content, tool output or the model's own answer becomes skill text.
- A write operation that every app holding `actions.invoke` silently gains, or that the model can call in a run.
- A background model pass that looks for repetition. That is the cost this design exists to avoid.
- Telling the person "you already have /before-after for this" when they retype a saved skill's task (later).

## How it works today (checked on `main`)

- Skills are read-only on the host. `crates/mini-host/src/skills.rs` lists and reads; `caps.rs` exposes the
  `skills`, `skill` and `skillsForResume` ops under `actions.invoke`. There is no create, update or delete.
- The Agent app's `host.fs` grant is read-only on `${workspace}`, so it cannot write the profile folder itself.
- Only names and one-line descriptions go into the system prompt; bodies load on demand. A saved skill
  therefore adds about one line per turn.
- A finished run passes through one place: the `finish` closure in `apps/agent/src/core/loop.ts`, where memory
  already records the task (`memory.recordTask`) with no model call.
- `run.prompt` is set from `input.text` before the `UserPromptSubmit` hook appends anything, so it holds the
  text the run was started with. `input.text` at the end of the run is the text after the hook.
- A message reaches the loop through `AgentSession.send` with per-message options (`core/session.ts`), which
  `optionsFor` merges into the run's options. The controller's run options are per session, not per message.
  Templates are expanded by the composer and the controller, which then send with `literal: true`.
- `apps/agent/src/core/memory/text.ts` has `contentSet` (lowercase, NFKC, stop words dropped, light stemming)
  and `jaccard`. `memory/safety.ts` has `screen()`; with `typedByPerson` it checks for credential-like text only.
- The Agent app holds `storage.kv` (per app and workspace). `updateKv` in `core/store.ts` is the read-modify-write
  that is safe across two windows where the host supports compare-and-swap.
- Capability calls from the Agent's own window arrive as `Actor::App` and are not sent through rules and agent
  mode; only `Actor::Agent` (a run) is. Window calls are also not written to the activity log by `caps.rs`.
- The only code that reserves an operation for the Agent's own window is the `skillsForResume` arm in `caps.rs`
  (app id `dev.mini.agent`, `apps::is_first_party`, `Actor::App` of the same app).
- An app's window cannot read its own grants. The only signal is a refused call.
- Model calls made by the Agent's window outside a run already exist (`core/bot-drafting.ts`). They use the
  plain platform call with a hand-set output cap and are not part of any run's cost.
- The capability list has one hand-written source for the UI side, `sdk/types/capabilities.ts` (ids in the
  same order as the Rust list, plus the install-review sentence and the sensitive flag). The manifest schema
  and the unions in `developer/*.md` are generated from it and from the Rust list.

## Approaches considered

**A. Local counter, one small draft call on accept. Chosen.** Zero tokens to detect; one capped call to write a
decent skill. Misses loose paraphrases.

**B. Local counter, no model at all.** The skill body is the person's prompt saved verbatim. Free, but the
result is a saved prompt, which Recipes already does. Kept as the fallback when the draft call cannot run.

**C. Dream finds procedures (MEM9 as written).** Better at paraphrases, but the Dream pass is budgeted at up to
12,000 tokens in and 3,000 out per workspace per day whether or not anything repeats. Rejected for G1.

Where the skill lives was decided by the owner: the profile skills folder, "to maintain it as a standard",
over keeping it inside the Agent app's own storage.

## Design

### 1. Noticing repetition (Agent app, no model)

A new small module, `apps/agent/src/core/skillHints.ts`, called from `finish`. The call sits outside the memory
block, so it does not depend on memory being on.

**Which runs count.** A new per-message flag, `typed`, travels with the message: the controller sets it only
when the text came from the composer draft and was not sent as `literal`; the session carries it on the queued
message and `optionsFor` turns it into `RunOptions.typed`. Everything else leaves it unset: template and file
command expansion, `/goal`, recipe replays, text handed in by other views, schedules, bots, mail and work
triggers, handoffs, sub-agents, and messages that were steered into a run or restored from the outbox. A message
typed in a bot's own chat, or handed to a bot with an `@bot` chip, is left unset as well. This is
an allow-list, so a new way of starting a run is excluded until someone opts it in. A run counts only when all
of these hold:

- `opts.typed` and `opts.suggestSkills` (new `RunOptions` field mapped from the setting) are true;
- status is `done`; not a dry run, not ephemeral, not a sub-agent, and not flagged by the guard;
- the workspace is a personal one (`opts.context?.org` is not set);
- the run has at least one finished step of kind `tool` that was not blocked, denied or failed (a skill is a
  procedure; a plain question is not worth one). Harness runs have no such steps, so they never count;
- `screen(run.prompt, { typedByPerson: true })` passes;
- `run.prompt` has between 3 and 40 content words. Short replies ("yes", "continue") and long one-off briefs
  are ignored.

**The fingerprint** is `contentSet(run.prompt)` with each word reduced to a 32-bit hash. No readable prompt text
is stored. An entry keeps the word set of the first prompt that created it; later matches do not change it. A
fingerprint matches an entry when the Jaccard score is at least 0.7; the best match wins. The threshold is a
named constant, set with a fixture test (see Verification). At 0.7 "fix failing tests in the auth module" and
the same for the billing module stay separate; at 0.6 they merged.

**Stored** under one `storage.kv` key, `skillHints`:

```
{ hints: [ { id, words: number[], count, runs: [{ id, at }] (last 10), firstAt, lastAt,
             state: "counting" | "dismissed" | "saved", skill?: string } ]  (at most 200),
  lastOfferAt?: number }
```

Entries not seen for 30 days are dropped, least recently seen first when the cap is hit. Writes go through
`updateKv`, so two windows do not lose counts where the host supports compare-and-swap. Run ids are removed
inside `AgentStore.removeRuns`, which every deletion path goes through; a `counting` entry left with no runs is
dropped. A `dismissed` or `saved` entry holds only hashes and stays until it expires, so "Not now" survives
deleting the chats.

**An offer is due** when an entry in state `counting` has 3 runs on at least 2 different local days within the
last 14 days, and `lastOfferAt` is more than 24 hours ago. The update that records the run sets `lastOfferAt`
in the same write, so only one window gets the offer. It travels to the UI as an optional `skillOffer` on the
`settled` event (never on the stored run). The day is spent when the offer is recorded, whether or not a card
then appears: if the person has left that chat, or the host does not allow saving skills, nothing is shown and
the next offer is at least 24 hours away.

### 2. The offer (Agent UI, no model)

A card in the composer's notes area, shown after the answer is out, in the chat that triggered it:

```
┌──────────────────────────────────────────────────────────────┐
│ Turn this into a skill?                    [Not now]  [Yes]  │
│ You've asked for something like "Give me before and after    │
│ of these design changes" 3 times in the last two weeks.      │
└──────────────────────────────────────────────────────────────┘
```

The quoted phrase is the run's existing `title`, so it costs nothing.

- **Not now** marks the entry `dismissed`; it is never offered again.
- The card also goes away when the person sends the next message. The entry stays `counting` and may be offered
  again after another matching run, subject to the 24-hour rule.
- Before showing the card the window asks the host whether it may save (`skills.write` op `check`, no write).
  If the answer is no (permission not granted yet, organisation workspace), no card is shown. Counting goes on.

The setting `suggestSkills` (boolean, default on, in the manifest beside `rememberTasks`) turns the whole
feature off, counting included.

### 3. Drafting (one small call, only on Yes)

**Input**, and nothing else:

- up to 3 of the matching prompts as the person typed them (the latest runs of the entry, read back from the
  store by id), each cut to 400 characters. If earlier runs are gone, the draft uses what remains; if all are
  gone, it uses the offer's title;
- the ordered, de-duplicated action ids of the latest run's tool steps (at most 30), with no inputs or outputs;
- the names of the skills already visible, to avoid a clash.

**Output**, as JSON: `name`, `description` (one line), `body` (numbered steps, at most 1,500 characters). Output
is capped at 600 tokens.

**How the call is made.** From the Agent's window, the same way `bot-drafting.ts` does it: the plain platform
call with the chat's model, an explicit 600-token output cap and the input clipped as above. It is not part of
any run, so it is not counted against a run's cost limit; the two caps are the bound.

**No call is made, and the template is used instead**, when the chat's model is an external harness
(`providerKind` `local_agent`: such a call would start a full agent turn and ignore the cap), when no model is
available, or when the call fails, times out or returns unusable JSON. The template takes the name from the
three most frequent content words, the description from the run title, and the body "Do this task:" followed by
the person's prompt.

**Checks on the result**, with no model: the name is forced to the skill name rule and given a numeric suffix
if it is taken; the description is made plain single-line text that needs no quoting; the body is cut to 1,500
characters and gets the credential screen and the guard's text scan. The memory rules are not used here,
because they are built for remembered facts and reject ordinary instruction text. A draft that fails the checks
is replaced by the template.

The model never sees the conversation, tool results, web pages or its own earlier answers for this call. That
is what makes G5 hold.

### 4. Review, then save

The card becomes a preview: the name (editable), the description, the body behind a disclosure, **Save** and
**Cancel**.

- **Save** calls the host operation. On success the card reads "`/before-after` saved. Type / to use it.", the
  entry is marked `saved`, and the skill list is refreshed so `/` shows it at once.
- **Cancel** closes the card and leaves the entry `counting`, exactly as if the person had ignored the offer.
- **If the save is refused** (name taken, limit reached), the card stays open with the reason in plain words
  and the name still editable, so the person can change it and try again.

This is one more click than the concept video, which saves on Yes. The reason: the host operation only creates,
so there is no undo to offer, and a person should see instructions before they become something the model is
later shown.

### 5. The host write path

A new capability, `skills.write`, with two ops:

```
check {}                          →  { ok: true }
save  { name, description, body } →  { id: "profile:<name>", name, description, source: "profile", bytes }
```

Who may call either:

- Only the first-party Agent app from its own window, with the same test the `skillsForResume` op uses: app id
  `dev.mini.agent`, `apps::is_first_party`, and `Actor::App` of that app. Any other app is refused even if its
  manifest declares the capability. A call from a run (`Actor::Agent`) is refused, so the model cannot write a
  skill whatever rules or agent mode say. The operation is not added to the Agent's model-facing tools.
- Only in a personal context. A call whose context has an organisation is refused, as `personscope.rs` refuses
  such writes.
- Only on the computer itself. A call that arrives over a remote session is refused (`remote_session`), so a paired
  device cannot write a skill into the profile.
- Because the caller is the window, the Save click is the consent; there is no second host prompt. The host
  cannot verify that the person read the text. The first-party restriction is what stands behind that.

What `save` does:

- The caller never passes a path. The host writes exactly `<profile>/skills/<name>/SKILL.md`, creating the
  `skills` folder if it is missing.
- Validation reuses `skills.rs`: `valid_name`; description at most 300 characters on one line; whole file at
  most 64 KB of non-blank UTF-8.
- The description must be plain text that needs no quoting in the file header (no leading or trailing quote, no
  `: `, no ` #`, no leading `[ { & * ! | > @ % - ? ,` or backtick). Otherwise it is refused. The reader does
  not unescape, so this is what makes a saved description read back unchanged. A test round-trips it through
  `parse_frontmatter`.
- Create only, checked against what the reader will actually list: the name is refused if any existing profile
  skill has it as folder name or as declared name, compared without regard to case, or if an app or team skill
  visible in the calling context has it. The person edits the name and retries.
- Refused when the profile already has 100 valid skills, counted the way the reader counts.
- The check and the write happen under one lock. The file is written to a temporary name and renamed into place;
  if anything fails the new folder is removed, so a failed save never blocks the name.
- A symlink anywhere below the profile root on the way to the file is refused.
- After writing, the host reads the skill back by id and fails the call if it does not resolve to the new file.
- Side-effect class: `Local`. The handler writes its own activity-log entry on success and on refusal, because
  window calls are not logged by the dispatcher.
- Refusals use the existing error codes: `forbidden` (caller, organisation context), `invalid_input` (name,
  description, size) and `conflict` with `detail.reason` `name_taken` or `limit_reached`.

A profile skill outranks team and app skills of the same name (CONTRACT § 3.9). The clash check covers the
calling context; a team skill in some other organisation with the same name would be shadowed there, as it
would be by a hand-made profile skill today.

A second op under `actions.invoke` was considered and rejected: the permission would not show at install
review, and every app that holds `actions.invoke` would be one check away from planting lasting instructions.

**Getting the permission to an installed Agent.** The Agent's manifest version goes up one minor (1.14.0 →
1.15.0 at the time of writing). A new permission on an update goes through the update review; until the person
accepts it the capability is not granted and `check` is refused, so no card appears. `packages/catalog.json` is
not repacked here: on `main` it already trails the manifest and the packages themselves are not committed.

**Files this touches.**

| Where | What |
| --- | --- |
| `crates/mini-contract/src/lib.rs` | the id, appended last in `CAPABILITIES` |
| `crates/mini-host/src/skills.rs` | `save`, `check`, and the shared validation made `pub(crate)` |
| `crates/mini-host/src/caps.rs` | `BUILTIN`, side-effect class, the dispatch arm, caller and context checks, log |
| `crates/mini-host/src/apps.rs` | the install-review label |
| `crates/mini-host/tests/skills.rs` (or in-crate tests) | tests |
| `sdk/types/capabilities.ts` | the id in the same place as the Rust list, its sentence, `sensitive: true` |
| `sdk/types/manifest.schema.json`, `developer/manifest.md`, `developer/sdk-reference.md` | regenerated |
| `sdk/js/test/capabilityTable.test.ts` | the sensitive list |
| `apps/builder/src/core/capabilities.ts` | the Builder's "uses" pattern |
| `docs/CONTRACT.md`, `developer/capabilities.md` | the capability table and § 3.9 |
| `apps/agent/manifest.json` | declare it, add `suggestSkills`, bump the version |
| `apps/agent/src/core/` | `skillHints.ts`, `skillDraft.ts`, `loop.ts`, `session.ts`, `types.ts`, `store.ts`, `settings.ts` |
| `apps/agent/src/ui/`, `apps/agent/src/platform/ui.ts` | controller, composer card, UI state, the bridge |

### 6. Cost

| Step | Model tokens |
| --- | --- |
| Every finished run: fingerprint, compare, count | 0 |
| Showing the offer (one host `check` call) | 0 |
| Not now | 0 |
| Yes: draft | one call, about 1,500 in and 600 out at most |
| Yes on a harness chat, or when the call fails: template | 0 |
| Each later turn with the skill saved | about one line in the system prompt |

The token figures are caps to enforce, not measurements.

## Constraints

- No new dependency on either side.
- The Agent app's body cap is 60,000 characters and the host's is 64 KB; the draft is far below both.
- Skill text stays fenced as data and grants nothing (CONTRACT § 3.9, Authority). This design does not change
  how a skill is used.
- `finish` is shared by UI and worker runs, bots, sub-agents and dry runs. The `typed` allow-list in section 1
  is what keeps automated prompts from being counted.

## Sequencing

Built on a branch cut from `main`, in phases of at most five hand-edited files each, each verified before the
next:

1. Host capability: contract, `skills.rs`, `caps.rs`, `apps.rs`, host tests.
2. Declarations and docs: shared capability table, generated schema and unions, Builder pattern, CONTRACT,
   developer docs, Agent manifest.
3. The counter module and its tests.
4. Wiring in the Agent's core: options, session, loop, store, settings.
5. Draft module, bridge, controller, card.

## Verification

- Host: `cargo test -p mini-host` saves and lists; refuses overwrite, a name that differs only by case, a name
  another skill declares, a clash with an app or team skill, a bad name, a line break or quote-needing text in
  the description, over 64 KB, a symlinked folder, the 101st skill, an app that is not the first-party Agent, a
  call from a run, and a call from an organisation's workspace; a failed write leaves no folder behind; the
  description round-trips. `cargo clippy -p mini-host`.
- Agent: `pnpm --filter @mini-app/agent typecheck` and `pnpm --filter @mini-app/agent test`, with a fixture
  test of prompt pairs that must match and must not match at the chosen threshold; eligibility cases (not
  typed, schedule, bot, sub-agent, dry run, no tool step, organisation workspace are all not counted); the
  3-runs-2-days rule; dismissal; the cap and expiry; removal of run ids on chat deletion; and a test that the
  draft request contains only person-typed prompts and action ids.
- Test that a full detect-and-dismiss cycle makes zero calls to the platform's `complete`, and that Yes on a
  harness chat makes zero.
- Shared table: `pnpm --filter @mini/sdk test`, `pnpm --filter @mini/shell test`,
  `pnpm --filter @mini-app/builder test`, `cargo test -p mini-contract`.
- Root: `pnpm lint`, `pnpm typecheck`.

## Left to the builder

- The exact Jaccard threshold, from the fixture test.
- The carrier that takes the offer from `finish` to the `settled` event.
- The rule id and log kind for the new op, following the neighbouring host code.
