# Bot experience design

Date: 2026-11-23. Companion: `2026-11-23-bot-experience-audit.md` (what exists and what is broken) and `2026-11-23-bot-experience-plan.md` (the phases).

## Intent

A bot should feel like a character you meet and talk to, not a settings form with a chat attached. The owner's words: today it is "a simple form and a simple chat"; it should be as good as ChatGPT's custom GPTs and Grok's bots, with "the agent avatar and all that stuff", after a full audit of what is there.

The engine underneath is already deep. This work gives it a face, a voice at first contact, a guided way to make a bot, and screens that tell the truth.

## What the owner decided

- A full audit first, then a full build, done by a subagent in its own worktree.
- The avatar: "whichever is good for the UX", after being shown three options. That hands the choice to the builder; the choice made is below under Approaches.
- All phases are approved in advance; the build does not stop for sign-off between phases.

Everything else in this document is the designer's call, stated so it can be corrected.

## Goals

1. Every bot has a unique, living avatar that shows its state at a glance, the same on every surface.
2. Every bot has a profile: tagline, about, greeting, starter prompts.
3. A bot's chat is unmistakably that bot's: its face and name are on its messages, its working state and its errors.
4. Making a bot is guided, with a live preview, and needs only a name to finish.
5. There is a home for bots: a roster showing who is working, who needs you, and what each did last.
6. Bot Studio speaks plain words, hides advanced settings until wanted, and never reports success that did not happen.
7. The confirmed defects in the audit are fixed.

## Non-goals

- A conversational "describe it and I'll build it" builder. See Approaches.
- A public store, ratings, or sharing links.
- Version history for bots.
- Voice or 3D characters.
- Changing how the engine runs bots (triggers, schedules, handoffs, limits).
- Server-side identity for Portal team bots. Filed as a change request; they get the derived avatar meanwhile.

## Anti-goals

- An avatar that is decoration only: if it does not carry state, it has failed.
- Motion that distracts or ignores Reduce Motion.
- A redesign that hides a capability the Studio has today. Advanced settings move behind a disclosure; none are removed.
- Existing bots losing anything. No migration may be required for a bot to keep working and to get a face.
- Success messages for things that did not happen.

## Constraints

- **Stack:** Preact + TypeScript, vitest with happy-dom and a real `Controller` over a `mini` stub. No new runtime dependency.
- **House style** (`docs/AGENTS.md`, `CONVENTIONS.md`): kit tokens only; animate only opacity and transform, at 120, 150, 280 or 400 ms; loops stop under Reduce Motion and when the frame is hidden; light and dark; narrow and wide; keyboard reachable; visible focus; sentence case; no emoji in interface copy.
- **Tests pin colours:** no `#hex`, `rgb()` or `hsl()` in `bot-studio.css`; `agent.css` allows hex only inside `--art-*` and `--orb-*`; every `var(--x)` used must exist in the kit's `tokens.css`.
- **Size limits:** a conversation is capped at 750,000 bytes and a KV value at 1 MiB, so a picture is never stored inline in the bot.
- **Uncommitted work on `main`:** `apps/agent/src/core/` has uncommitted edits to `compact.ts`, `goal.ts`, `loop.ts`, `prompt.ts`, `resilience.ts`, `stream.ts`, `subagents.ts`, `tools.ts`, `types.ts`, `virtual.ts`, and `ui/run/model.ts`. The worktree starts from the last commit and does not have them. To keep the later merge clean, this work does not edit any of those files except `types.ts`, where it only adds fields in the bot section.
- **Ownership rules** (`docs/AGENTS.md`): paths have owners and cross-boundary changes go through `docs/CHANGE_REQUESTS.md`. See "Working across owners" below for how this branch handles that.

## Approaches

### The avatar

1. **Generated living avatar (chosen).** A small SVG orb drawn from a seed: two or three soft shapes inside a rounded mask, hue picked from the seed, with a ring and badge that carry state. No image files, works offline, unique per bot, and existing bots get one with no migration because the seed defaults to the bot's id.
2. **Picture or emoji you choose.** Personal, but static, carries no state on its own, and a picture has to be stored and travel with the bot.
3. **Full animated character with voice.** A separate project.

Chosen: 1, with 2 available as an override inside it. The override replaces the artwork only; the state ring and badge stay, so the avatar still does its job. A hand-rolled orb is preferred over a library: shader, Lottie and Rive options are heavy and not unique per bot, and the seeded-avatar libraries add little over about 150 lines of our own.

### Creating a bot

1. **Guided form with a live preview (chosen).** Short steps on one side; on the other, the bot as it will appear (avatar, name, tagline, greeting, starters), updating as you type. Reliable, works offline, testable.
2. **Conversational builder.** Describe the bot in chat and a model fills the fields. Impressive, but it depends on a model call succeeding, is hard to test, and the fields it fills still need the form in 1 to exist first.
3. **Keep the single sheet and add fields.** Cheapest, and exactly the "simple form" being replaced.

Chosen: 1. It is also the foundation 2 would need, so 2 can follow later without rework.

### Where the avatar code lives

1. **In the shared kit (chosen)** as `BotAvatar` plus a pure `botLook(seed)` function, built from the presence pieces the kit already has. Every app can then show the same bot the same way.
2. **In the Agent app only.** Respects path ownership to the letter but guarantees the bot looks different elsewhere, which is the bug being fixed.

Chosen: 1, recorded in `docs/CHANGE_REQUESTS.md`.

## The design

### 1. Identity data

One new optional object on the bot's conversation, `botIdentity`, replaced whole on save:

```ts
interface BotIdentity {
  tagline?: string;      // one line under the name
  about?: string;        // a short paragraph for the profile
  greeting?: string;     // the bot's first words in an empty chat
  starters?: string[];   // up to four suggested first messages
  look?: {
    seed?: string;       // defaults to the bot's id; "Shuffle" writes a new one
    hue?: number;        // 0-359; defaults from the seed
    glyph?: string;      // one character or emoji drawn in place of the artwork
    picture?: boolean;   // true when a picture is stored under the bot's picture key
  };
}
```

- Limits go in `BOT_LIMITS` beside the existing ones (suggested: tagline 80, about 400, greeting 600, four starters of 120 each, glyph one grapheme). The builder sets the exact numbers.
- One object, not flat `bot*` fields, because the field-name list is hand-copied in at least six places and each new name is another chance to drop data.
- **Fix the root cause while here:** make one typed list of bot field names (checked against `Conversation` by the compiler) and derive the others from it where their meanings allow. Where a list genuinely differs, keep it but type-check it.
- A bot with no `botIdentity` is complete: its look comes from its id, and tagline falls back to its role.
- **Picture:** resized in the browser to a small square, stored under its own KV key registered in `convKeys` so it is deleted with the bot. Shown in the Agent app only in this version; other apps show the generated look. The builder picks the size cap.
- **Packs** (`mini.bot-pack/v2`): `botIdentity` is added as an optional field (additive; older packs import unchanged). The picture does not travel in a pack. On re-import, the pack's identity replaces the local one only when the pack carries one.
- **Blueprints and archetypes** get a default tagline, greeting and starters, and the created bot keeps them.
- **Greeting is display-only in this version.** It is shown as the bot's opening words but is not added to what the model sees. Doing that properly means editing `prompt.ts` or `loop.ts`, which have uncommitted work on `main`. The greeting field's hint says so plainly. Listed under Follow-ups.

### 2. The avatar

`BotAvatar` in `@mini/kit`:

```ts
<BotAvatar seed hue? glyph? src? state size label? />
```

- **Look:** `botLook(seed)` is a pure function returning the hue and shape parameters. Same seed, same avatar, in every app. The per-bot hue is passed to CSS as a custom property; lightness and chroma come from theme tokens, so light and dark both work and no component stylesheet contains a literal colour. Any new tokens go in the kit's `tokens.css`.
- **States:** `idle`, `thinking`, `working`, `needs-you`, `trouble`, `paused`.

| State | Meaning | Shown by |
|---|---|---|
| idle | Nothing running | Still artwork, slow breath |
| thinking | Waiting on the model | Soft pulse of the artwork |
| working | Running a tool or step | Ring sweeps |
| needs-you | Waiting on an approval or a question | Solid ring plus a dot badge |
| trouble | Last run failed, circuit open, or dead letters waiting | Notched ring plus a badge |
| paused | Bot is switched off | Dimmed artwork plus a pause badge |

- Every state differs by shape, not only colour or motion, so it reads under Reduce Motion and for colour-blind people.
- **Sizes:** from 16 px to a hero size. At 24 px and below it is a flat disc with a state dot; the artwork detail appears above that.
- **Motion:** opacity and transform only, house durations, built on the kit's `Breath`, `Thinking`, `NeedsRing` and `Shimmer` where they fit. Loops stop under Reduce Motion and when the frame is hidden.
- **Accessibility:** beside a visible name the avatar is hidden from assistive tech. Where it stands alone it has a text label such as "Scout, working". State changes are announced once, politely, from the bot's header, not from every avatar on screen.
- **State source:** a new `botActivity(state, conversation)` selector in the Agent app returns one of the six states and replaces the boolean `botWorking` at its call sites. Thinking versus working comes from what the current run is doing (model call in flight versus a tool or step running). `trouble` comes from run status, circuit state and dead-letter count. `needs-you` comes from the waiting state `botWorking` already checks.

### 3. The bot's chat

- **Header:** avatar with live state, name, tagline, a short state line in words ("Working on …", "Needs your answer", "Paused"), and one menu: Edit profile, Open Bot Studio, Duplicate, Export, Delete.
- **Empty chat:** large avatar, name, tagline, the greeting as the bot's opening bubble, and the starters as buttons. Choosing a starter sends it. With no greeting and no starters, it still shows the avatar, name and tagline.
- **Messages:** the bot's small avatar and name sit beside each of its turns (once per run of consecutive messages). The working row shows the avatar in its current state with the activity text. Errors name the bot.
- **Composer:** the placeholder is "Message <name>".
- **Run header:** says who started the run: you, a schedule, a trigger, or another bot (fixes "Asked by you").
- **Delete:** asks about deleting the bot, by name, and says what goes with it.

### 4. Bot profile

Clicking a bot's avatar or name anywhere opens its profile: large avatar, name, tagline, about, what it can do in plain words (mode and skills), what makes it run ("Every weekday at 9:00", "When mail arrives"), how it is doing in plain words, and three actions: Chat, Edit, Open Bot Studio.

### 5. Creating a bot

One component replaces `NewBotSheet` and `NewBotPane`. Two panes: steps on the left, live preview on the right (stacked when narrow).

1. **Start:** a template (the blueprints and archetypes, each shown with its own avatar and tagline) or blank.
2. **Identity:** name, avatar (Shuffle, hue, glyph, picture), tagline.
3. **Behaviour:** role, instructions, persona, one model, mode. Fallback model, limits and scopes sit under "Advanced" with sensible defaults.
4. **First words:** greeting and starters.

- Only the name is required. "Create" is available from step 2 onward; later steps can be skipped.
- The preview is the real empty-chat component fed with the draft, so what you see is what you get.
- After creating, you land in the bot's chat, greeting and starters showing.
- If the playground can run against an unsaved draft without engine changes, the preview gets a "Try a message" field. If it cannot, skip it; the builder decides after reading `bot-test.ts`.
- Adding an archetype whose title matches an existing bot asks first: replace, keep both, or cancel.

### 6. Bots home

A "Bots" page in the Agent app.

- **Roster:** a card per bot: avatar with live state, name, tagline, a status line (working on what, needs you, next run, or last active), and a preview of its last message. Order: needs-you, working, trouble, then most recently active.
- **Templates row:** start a new bot from a blueprint.
- **Empty state:** says what a bot is in one sentence, with "New bot" and the templates right there.
- The existing "Bots" filter in the conversation list stays; its empty state gains the create action. Mail and Work entry points no longer hide until a bot exists; they explain themselves when empty.

### 7. Bot Studio

Same capabilities, plainer shape.

| Today | Becomes | Change |
|---|---|---|
| Overview | Profile | Identity and first words are edited here, with the live preview |
| Builder | Behaviour | Essentials first; fallback model, thinking, limits, triage model, scopes under "Advanced" |
| Triggers & Handoffs | Automation | Schedules first and in plain words; event, webhook, heartbeat and mention triggers, filters, raw JSON and handoffs under "Advanced" |
| Playground | Test | Unchanged in function |
| Runs & Health | Activity | Runs first. Circuit alerts, dead letters, held keys and legacy import appear only when there is something to act on, described in plain words |

- "Open Bot Studio" keeps its wording. Tab labels change; the tests that pin the old labels are updated in the same phase.
- **One saving model:** every tab edits a draft and saves explicitly, with an "Unsaved changes" marker, or every tab saves instantly. The builder picks one after reading the code and applies it to all tabs. If the draft model is kept, it must re-read the bot before saving so it cannot overwrite newer changes (defect S6).
- Engine words are replaced where a person meets them: "dead letters" becomes "runs that could not be delivered", "circuit open" becomes "paused after repeated failures", and so on. The builder writes the glossary and applies it consistently. Internal names stay as they are.

### 8. One identity everywhere

- In the Agent app, every place that shows a bot uses `BotAvatar` through one resolver: conversation list, panel switcher, mention menu, command palette, inspector, handoff cards, Mail and Work views.
- `agent.bots.list.v1` gains the bot's look and tagline in its output (additive).
- **Recipes, Voice, Teamboard:** the pickers show the avatar. If the kit has a listbox or menu that can hold one, use it in place of the native `<select>`; if not, show the selected bot's avatar beside the select and file the listbox as a follow-up.
- **Portal:** team bots and the Network view use `BotAvatar` seeded from the bot's address, replacing `orbGradient` for bots.
- **Builder:** the pack template and parser carry `botIdentity`; the simulator shows the avatar.
- **Shell palette:** bot results show the avatar, if that is a small change in the shell; otherwise file it.
- **Not built here, filed as change requests:** identity columns for Portal team bots (table migration plus `docs/PORTAL_API.md`); a per-item avatar for dashboard widgets (`WidgetItem`).

### 9. Defects fixed in this work

From the audit, by number: S1 to S9, P1 to P10, X1, X2, the generic delete wording, the archetype overwrite, the duplicated create form, the hand-copied field lists, and the accessibility items (labels that differ from visible text, placeholder-only textareas, disabled reasons only in `title`).

Each is reproduced before it is fixed, with a failing test first where practical. One that does not reproduce is recorded as "could not reproduce" with what was tried, not silently dropped.

**Recorded, not fixed here:**
- The two persona text tables (`prompt.ts` and `bot-engine.ts`): `prompt.ts` has uncommitted work on `main`.
- `agent.bots.list.v1` search matching only title and role: extend to tagline if trivial, otherwise leave.
- X3 (Builder `parseBotPack`): suspected only; verify, fix if real.
- X5 (e2e gate list): add `bot.e2e.mjs` to the gate list if it passes; `collab.e2e.mjs` is out of scope.

## Working across owners

`docs/AGENTS.md` assigns paths to owners and says changes outside your paths go through `docs/CHANGE_REQUESTS.md`. That rule exists so several agents in one shared checkout do not collide. This work is in its own worktree on its own branch and is reviewed as a whole before any merge, and the owner asked for one complete bot experience across the product.

The designer's call: on this branch the build may edit `ui/kit` and the bot-facing files of other apps, and it appends a `docs/CHANGE_REQUESTS.md` entry for each cross-boundary change so the trail exists. It does not change server schemas, migrations, `mini-contract`, or the contract docs; those are filed as requests and left.

This is the one place the design bends a written repo rule, so it is called out for the owner to overrule.

## Left to the builder

- Exact limits, token names, class names and file layout, following what is already there.
- The orb's drawing: shapes, how the seed maps to them, the hero-size treatment.
- The Studio saving model (one of the two, applied everywhere).
- The plain-words glossary.
- Whether the preview can take a test message.
- The picture's size cap and storage key name.
- Listbox versus select-plus-avatar in the other apps.

## Follow-ups (not in this work)

- The model seeing the greeting as the bot's own first message.
- A conversational builder on top of the guided one.
- "Write the instructions for me" from a one-line goal.
- Version history and restore for a bot.
- Pictures travelling in packs and showing in other apps.
- Server-side identity for Portal team bots; avatars in dashboard widgets.
- Unifying the two persona text tables.
