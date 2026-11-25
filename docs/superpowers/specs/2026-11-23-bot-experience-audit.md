# Bot experience audit

Date: 2026-11-23. Scope: everything a person sees and does with bots, in the Agent app and in the other apps that show bots, plus the data path underneath.

## How to read this

This audit was assembled from five read-only passes. Their full reports sit beside this file:

| Report | Covers |
|---|---|
| `audit-1-agent-ui.md` | Avatar, new-bot sheet, conversation list, chat hero (partial read) |
| `audit-1b-studio-tabs.md` | The five Bot Studio tabs and `controllerBots.ts` (read in full) |
| `audit-1c-panels-chat-tests.md` | Fleet, Ledger, Memory, ScopePicker, TestBench, Workflow, chat rendering, what tests pin |
| `audit-2-data-engine.md` | Bot data shape, storage, packs, Portal team bots, live state (partial read) |
| `audit-3-surfaces-kit.md` | Bots in other apps, the shared kit, verification commands, house style |
| `audit-4-reference-ux.md` | How GPTs, Grok, Character.AI, Gems and OpenClaw handle the same moments |

**Trust level.** Findings marked CONFIRMED were traced in code by the pass that reported them, but nobody ran the app, and one pass was stitched from three sub-readers without re-checking line numbers. Treat every file:line here as a pointer to verify, not a fact. Each defect must be reproduced (a failing test where practical) before it is fixed. Items marked SUSPECTED were not traced.

## Verdict

The engine is deep: triggers, schedules, handoffs, per-bot memory, a run ledger, a test bench, packs. The experience does not show it. A bot has no face, no profile and no first words, and its chat is almost indistinguishable from a plain chat. Several screens also say things that are not true (false success, failures shown as empty). The gap is experience and honesty, not plumbing.

## 1. Identity: a bot has none

- The avatar is the first letter of the name in a tile, one colour for every bot (`apps/agent/src/ui/BotStudio.tsx:28`). The only state it knows is a boolean "working".
- There is no tagline, description, greeting or starter prompts anywhere in the data model. Blueprints carry a `blurb` that the created bot does not keep (`apps/agent/src/ui/bot.ts`, around 195).
- Other apps draw bots differently or not at all: Portal Network uses `orbGradient(address)` (`apps/portal/src/sections/Network.tsx:513`), Portal team bots are text only (`TeamBots.tsx:77-108`), Teamboard, Voice and Recipes use native `<select>` lists, the shell palette uses a generic icon (`Palette.tsx:59`).
- The kit's existing `Avatar` is initials on raw hex colours keyed on a name; it is not suitable. The kit does already have the right building blocks: `AgentState`, `Breath`, `Thinking`, `NeedsRing`, `Shimmer` (`ui/kit/src/presence.tsx`), `--peer-0..7` hues and `PEER_SHAPES` (`collab.tsx`), and `reducedMotion()` with `data-motion`.

## 2. Meeting and creating a bot

- The only entry point is a small "New bot" button (`Chat.tsx:421`). The empty state "No bots yet." offers no action (`Chat.tsx:458`). Mail and Work icons stay hidden until a bot exists (`Chat.tsx:611-612`).
- The new-bot sheet is one flat form: name, role, instructions, mode, models, scopes (`BotStudio.tsx:118-199`). No steps, no avatar, no preview, no way to try before creating.
- The create form exists twice: `NewBotSheet` (`:118`) and `NewBotPane` (`:1004`) each carry their own copy of the `createBot` call.
- Recipes has a third bot-creation form (`apps/recipes/src/ui/Heartbeat.tsx`).
- Adding an archetype silently replaces an existing bot with the same title; the only notice comes afterwards (`bots/Fleet.tsx:139`). CONFIRMED.

## 3. Talking to a bot

- Only the header says which bot this is. Assistant messages, the working row, errors and RunView carry no bot name or avatar. Handoff cards, `@bot` mentions and queued-message cancel do name the bot.
- A fresh bot chat gets no hero, greeting or starters: the hero shows only when there is no conversation (`Chat.tsx:552`), and its starters are generic (`Chat.tsx:479`).
- The run header always says "Asked by you", even when a trigger, schedule or another bot started the run (RunView). CONFIRMED.
- Deleting a bot asks "Delete this chat?" (`Chat.tsx:308`).
- There is no duplicate, and no profile to share other than the mail address and a pack export.

## 4. Bot Studio

Five tabs of forms (Overview, Builder, Triggers & Handoffs, Playground, Runs & Health) that expose engine vocabulary directly: idempotency keys, dead letters, circuit, JSON filters.

Confirmed defects:

| # | Defect | Where |
|---|---|---|
| S1 | "Retried." shows even when the retry failed; the run returns to pending and nothing is thrown | `BotStudio.tsx:825`, `controllerBots.ts:521-545` |
| S2 | A schedule waiting for approval reads "Schedule created"; the failure text reads the wrong state when the bot is not open | `BotStudio.tsx:494`, `controllerBots.ts:356,379` |
| S3 | Failed reads look like empty states: dead-letter queue, working state, held keys | `controllerBots.ts:456`, `:217-224`, `BotStudio.tsx:912` |
| S4 | An invalid time zone is silently ignored | `controllerBots.ts:336` |
| S5 | No confirmation on deleting a trigger, deleting a handoff, discarding a dead letter, clearing state | `BotStudio.tsx:605, 681, 827, 236` |
| S6 | The Builder copies config once, so a later Save can overwrite newer changes | `BotStudio.tsx:387` |
| S7 | A fallback model missing from the list is hidden but still saved | `BotStudio.tsx:438` |
| S8 | "Release hold" is disabled without saying which box is missing | `BotStudio.tsx:1271` |
| S9 | Triggers and handoffs save instantly while the Builder needs Save (inconsistent model) | Studio tabs |

Suspected: a "missing bot" flash in `useStudioBot` (`:284-297`); RecoveryBanner buttons call `restoreFailedSend` / `discardFailedSend` with no catch (`:1228-1229`); the Studio stylesheet's one reduced-motion rule guards no transitions.

## 5. Supporting panels

| # | Defect | Where | Status |
|---|---|---|---|
| P1 | Memory keys and test cases delete with no confirmation | Memory, TestBench | CONFIRMED |
| P2 | Failed reads look like empty data | Fleet, Ledger, Memory | CONFIRMED |
| P3 | `pick()` has an unhandled rejection | `bots/Fleet.tsx:69-75`, called at 98 | reported |
| P4 | A failed test-case save still clears the name field | `bots/TestBench.tsx:221` | reported |
| P5 | Stale pass/fail badges stay after a case is edited | `bots/TestBench.tsx:127, 181, 271` | reported |
| P6 | A paused bot with triggers is labelled "Healthy" | `bots/Fleet.tsx:12` | reported |
| P7 | Pack import is not atomic: earlier bots stay saved when a later one fails | `bots/actions.ts:86-110` | reported |
| P8 | Scheduled-run actions and "May assign work" have no catch | WorkView | reported |
| P9 | The Copy button never resets from "Copied" | MailView | reported |
| P10 | The activity effect has no cancel guard | RunView | reported |

Accessibility: aria-labels that differ from visible labels; several textareas with only a placeholder; disabled-button reasons only in `title`.

## 6. Data path

- A bot is a `Conversation` with `bot?: boolean` and flat `bot*` fields (`apps/agent/src/core/types.ts`, roughly 449-534). No identity object, no schema version, no migration; unknown fields survive load and save.
- The list of bot field names is hand-copied in at least six places, and only two are type-checked against `Conversation`: `convSummary`, `V2_BOT_FIELDS`, `LIST_FIELDS` / `withStoredListFields` (`core/store.ts`), `BOT_SETTINGS` (`ui/controller.ts:96`), `WORK_SETTINGS` (`core/work.ts:478`), `THREAD_SETTINGS` (`core/mail.ts:348`), `BOT_PACK_FIELDS` (`core/bot-pack.ts:21`). A new field missed in any one of them is dropped from list rows, saves or packs.
- Packs (`mini.bot-pack/v2`): import silently drops unknown keys; re-import deletes every pack field before reapplying.
- Size limits: a conversation is capped at 750,000 bytes (`MAX_CONVERSATION_BYTES`); a host KV value at 1 MiB (`crates/mini-caps/src/kv.rs:6`). A picture must not be stored inline.
- Live state is derived, not pushed: `RunStatus`, plus `BotRuntimeState` (`bot-engine.ts:1627`) with circuit state and `deadLetterCount`. `botWorking` (`ui/bot.ts:112`) is a boolean; thinking versus working is not exposed. Next scheduled run is available from host schedule entries but not in `BotRuntimeState`.
- `agent.bots.list.v1` searches only title and role.
- Two persona text tables with different wording: `PERSONA_TEXT` in `prompt.ts` and `PERSONA_SNIPPETS` at `bot-engine.ts:31`.
- `loop.ts:1307` puts the author's role and instructions into the system prompt.
- Portal team bots are a separate type with their own table (`org_bots`, `crates/mini-portal/src/service/bots.rs`). Giving them identity needs a migration and a `docs/PORTAL_API.md` change, which is a shared-contract change request.

## 7. Other apps

| # | Finding | Where | Status |
|---|---|---|---|
| X1 | Voice slices to 100 conversations before filtering for bots, so older bots go missing | `apps/voice` `host.ts:56-63` | CONFIRMED in code |
| X2 | The Builder simulator ignores each handoff's `on` rule | `apps/builder/src/ui/BotSimulator.tsx:24` | CONFIRMED in code |
| X3 | Builder `parseBotPack` drops `mode` and does not check `schema` | `apps/builder/src/core/bot.ts` | SUSPECTED |
| X4 | Dashboard widgets carry one icon per item; a per-bot look needs `WidgetItem` to change (integrator's contract) | widgets | fact |
| X5 | `apps/agent/test/e2e/bot.e2e.mjs` is not in the e2e gate list; `collab.e2e.mjs` fails every run | `tools/e2e/gate-list.txt` | reported |

## 8. What tests pin

- All bot UI tests use a `happy-dom` pragma and a real `Controller` over a hand-built `mini` stub; there is no Testing Library. `audit-1c` part C lists the DOM helpers to copy.
- `ui-v3-bot-studio.test.tsx:354-363` forbids `#hex`, `rgb()` and `hsl()` in `bot-studio.css`, and every `var(--x)` must exist in the kit's `tokens.css`.
- `ui-v2-bot-studio.test.tsx:408-442` applies the same rule to `agent.css` but allows hex inside `--art-*` and `--orb-*`.
- Selectors, class names and visible strings are pinned per file, including "Open Bot Studio", the Studio tab labels and the mail-address strings.

## 9. What the reference products do that this does not

From `audit-4-reference-ux.md` (text sources only, no screenshots reviewed):

1. Avatar, name and tagline as the minimum bot; everything else optional.
2. A greeting as the bot's first words, and starter prompts on the empty chat.
3. A live preview beside the editor that saves nothing until you save.
4. A roster of your own bots with status, last activity and last-chat preview, working bots first.
5. The bot's identity resolved the same way on every surface.
6. One menu for edit, duplicate, export and delete.
7. A stateful orb whose state stays legible when a picture or emoji replaces the artwork.

## 10. Not audited

- The Composer (1015 lines) and `parts.tsx` (646 lines) were read only around bot code.
- `bot-ledger.ts`, `bot-state.ts`, `bot-test.ts`, `botwork.rs` and the Rust tests were not read.
- `bot-engine.ts` was read only at 1620-1697 and the persona table.
- `docs/CONTRACT.md`, `docs/CHANGE_REQUESTS.md` format and the three recent UI specs were not read in any depth.
- Nothing was run: no app launch, no screenshots, no tests.
