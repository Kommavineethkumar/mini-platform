# Audit 1: Agent app bot UX (read-only)

## Coverage, stated plainly
This is a PARTIAL audit. Tool output came back as dense images that were hard to read, so I did not read the files in full.
- Read as text, line by line: `BotStudio.tsx` 1-200 (BotAvatar, fields, NewBotSheet), 1004-1162 (NewBotPane, StudioPanels, BotStudioShell, BotSettingsSheet, BotStudioModal), 1374-1416 (QuietChecks, BotPresence, BotHeader). `Chat.tsx` 285-370, 440-470, 476-500, 596-660. `Panel.tsx` bot lines only.
- Sampled by grep only: `BotStudio.tsx` 200-1003 and 1163-1373 (OverviewTab, BuilderTab, Triggers, Playground, Runs, DeadLetters, HeldKeys, RecoveryBanner, Responsibilities), `controllerBots.ts` (method names only), `Composer.tsx` (bot lines), `MailView.tsx` (top ~125 lines), `agent.css` (grep), `bot.ts` blueprints (partial), and the test files (names only).
- NOT read: `bots/Fleet.tsx`, `Ledger.tsx`, `Memory.tsx`, `ScopePicker.tsx`, `TestBench.tsx`, `Workflow.tsx`, `actions.ts` body, `WorkView.tsx`, `RunView.tsx`, `uiState.ts`, `parts.tsx` internals, test bodies.
- Nothing about tabs 2-5 below the headings should be taken as audited. Every defect here is marked CONFIRMED or SUSPECTED.

## 1. Discovery and first bot
- A "New bot" button sits in the conversation-list header: `Chat.tsx:421` (`onNewBot`). It opens `NewBotSheet` through `studio === "new"` (`Chat.tsx:663`).
- The filter chips are All / Bots / Running / Unread (`Chat.tsx:371`). Zero bots with the Bots filter on shows "No bots yet." plus a "Show all chats" link (`Chat.tsx:458`). That empty state has no create button and no explanation of what a bot is.
- The Mail and Work header icons appear only once a bot exists (`hasBots`, `Chat.tsx:554,611-612`). Mail and Work are hidden until the first bot exists.
- Bot Studio's sidebar has "Fleet home", "New bot" and a "Template gallery" with the blueprints (`BotStudio.tsx:1067-1110`). The sidebar empty state is "No bots yet. Start from a template below."
- There is no welcome, tour or "what is a bot" content anywhere I looked.
- GAP: there is no first-run story. A user has to know to look for a small "New bot" button.

## 2. New-bot sheet (`NewBotSheet`, `BotStudio.tsx:118-199`)
- Sheet title is "New bot", subtitle "A teammate that keeps one job...", width 560.
- Fields:
  - Blueprint grid: a radiogroup of Tile cards, `ALL_BLUEPRINTS` from `bot.ts:195`. Ids are morning, triage, watcher, research, custom. Arrow keys move through it (`onGridKey`, roving `tabIndex`). Default is "custom".
  - Name: required, `maxLength` 80, placeholder "Scout". The name follows the blueprint's name until the person types their own. Empty name gives the error "Give your bot a name."
  - Role: default "Assistant".
  - Instructions: textarea, 5 rows, `BOT_LIMITS` counter.
  - Mode: Ask or Read. Full access is hidden here (`allowFull`) and offered only in the Builder.
  - Model and Check-in model selects.
  - Scope picker.
  - Preview: a BotAvatar, the name and the role, plus the line "Uses Agent permissions and workspace memory...".
- Create calls `c.createBot(name, role, { mode, model, triageModel, scopes, suggest: blueprint.checkIn })`. Then `onClose()`.
- The `suggest` field turns a blueprint's check-in ("Weekdays at 08:30") into a schedule *suggestion*, not a schedule. See `controllerBots` `scheduleSuggestion` and `dismissSuggestion`.
- `NewBotPane` (`:1004`) is a duplicate of this form inside the Studio. It builds the same `createBot` call and returns `onCreated(c.state.conv?.bot ? id : undefined)`.
- GAPS vs. a GPT/Grok-grade flow:
  - It is one flat form with no steps and no conversation.
  - There is no avatar choice. The avatar is only the first letter (`BotStudio.tsx:28-34`, `toLocaleUpperCase`). The tile `icon` in the blueprint is not used as the bot's avatar.
  - There is no description or tagline, no greeting and no conversation starters. The `bot.ts` blueprints have `blurb` but the bot does not keep it.
  - There is no live "try it" preview while creating.
  - After create, the sheet closes. Where the person lands next is controller-driven and not verified.
- DUPLICATION (CONFIRMED): the form lives in two places, `NewBotSheet` and `NewBotPane`. The create logic is copied, so a redesign has to change both.

## 3. What a bot looks like
- `BotAvatar` (`BotStudio.tsx:28`): first-letter tile with a `working` class. The span is `aria-hidden`. Styles are in `agent.css` ~219-223 (`.bot-avatar` 42px, `.bot-avatar-working span` with `bot-breathe` animation). A reduced-motion rule is present for the working animation (`agent.css` ~220/223).
- All avatars are the same colour (`--agent-wash`, `--agent-ink`, `--agent-line`). Bots are not told apart by colour or image.
- List row: `Chat.tsx:355` shows `BotAvatar` in place of the pin or agent icon. Bots are grouped in a "Bots" section (`Chat.tsx:463`). The row shows the title, with no role line (the role appears only in the Panel switcher).
- Panel switcher (`Panel.tsx:62-67,72-73`): avatar, title, pin icon, `botRole` subline. The menu lists up to 6 bots and 8 chats. The empty state is "No chats yet." Panel idle empty state: "`<title>` is idle" (`Panel.tsx:137`).
- Header: `BotPresence` (`BotStudio.tsx:1394`) shows avatar, title, `role · state`, and an access line (`accessLine(cfg)`). Buttons: "Task controls", "Open Bot Studio", and a gear icon "Bot settings".
  - States: Queued, Paused, Needs you, Working, or "Last reported: X".
  - `BotPresence` mounts `BotStudioModal` itself when given `c`, and `Chat.tsx:662` also mounts it. A `studioOwner` token (`:1131-1145`) keeps only one open. I judge this OK, not a defect.
- Mentions: `Composer.tsx` ~252 and ~696-703 handle `/bot` and `@bot` handoff, with a `/bot <name> [message]` syntax. Details were not read in full.
- Mail view: `MailView.tsx` has a per-bot section titled `${b.title}: mail`. It shows no avatar, as far as I read (SUSPECTED).
- GAPS: no bot profile page, no image or generated avatar, no accent colour, no description. The bot's "identity" is a role string and an instructions textarea.

## 4. Chatting with a bot
- A bot conversation is the ordinary chat thread. Header extras go through `Chat.tsx:622-624`: `BotPresence`, `RecoveryBanner`, `Responsibilities`. `QuietChecks` renders at `:655` (placement relative to the thread not traced).
- CONFIRMED: the hero "new chat" card shows only when there is no conversation (`const hero = page === "chat" && s.ready && !conv && !noModels`, `Chat.tsx:552`). So a bot chat never gets a hero, a greeting or starters. `heroStarters` (`Chat.tsx:479`) are generic (notes, browser, terminal) and unrelated to bots. The empty state of a fresh bot chat is the generic empty thread, which I did not trace (SUSPECTED).
- Messages: no bot name or avatar on its messages (SUSPECTED; `UserMessage`/`RunBody` at `Chat.tsx:~625-650` were not traced for a bot case).
- Working status: the presence line plus the avatar "breathing". Errors show through `RecoveryBanner` and `bot-health` tone (`botHealthTone`, `BotStudio.tsx:250`).
- GAP: no per-bot greeting, no starters, and the composer placeholder is not bot-specific (unverified).

## 5. Studio (Overview, Builder, Triggers & Handoffs, Playground, Runs & Health)
(sampled; not audited line by line)
- Shell: master-detail. `BotStudioShell` (`:1067`) has a sidebar with Fleet home, the bot list with a health dot (`botHealthTone`) and the template gallery. Tabs come from `STUDIO_TABS` (`:262-268`). Panels are `StudioPanels` (`:1043`).
- Entry: `BotStudioModal` (`:1134`) via `c.openBotStudio(id)`. `BotSettingsSheet` (`:1119`) is the same shell in a Sheet, titled "Bot settings", with its own `STUDIO_WIDTH`.
- Overview (`:313`): health, last run, stats, circuit breaker with a "Reset circuit breaker" action (`resetBotCircuitBreaker`), RecoveryBanner, mail address, pack export, memory inspector, work settings.
- Builder (`:385`): persona preset (`PERSONAS`, with a Custom option and `CUSTOM_PERSONA_SNIPPET` text), identity, models (primary, fallback, thinking), scope and skills, numeric budgets, and a Save bar. The save bar button is disabled while the bot is running, with a note ("Save when the run is done.").
- Triggers & Handoffs (`:703`): schedule builder (`:476`), triggers card (`:548`, JSON filter parsed by `parseFilter`), handoff rules (`:632`, hops 1-3).
- Playground (`:721`), Runs & Health (`:966`: dead letters `:786`, legacy import `:842`, held keys `:906`).
- Defect (SUSPECTED): the Builder cannot be saved while the bot is working, so editing mid-run cannot be saved. This may be deliberate.
- Defect (SUSPECTED): the tabs are dense: five tabs with JSON filters, idempotency keys and dead letters, all in the same studio as "name and instructions". There is no progressive disclosure.
- Not checked: tab keyboard handling and focus return when the modal closes.

## 6. Testing, runs, memory, fleet, packs
Not read directly (`Fleet.tsx`, `Memory.tsx`, `TestBench.tsx`, `Ledger.tsx` unread). From controller and test names only:
- `runBotPlayground` runs a sample payload and shows the result "in place"; "Test Bench" has a regression-case save.
- Memory inspector can add and delete entries (`setBotMemoryEntry`, `deleteBotMemoryEntry`, `patchBotMemoryObject`).
- Fleet shows health and resume actions.
- Packs: "Export as .bot-pack" and an import with "updated bots, scopes gained" preview (from test titles). Backend is `src/core/bot-pack.ts`.

## 7. Delete / archive / rename / duplicate / share
- Delete: a bot is a conversation, so it uses the conversation row menu `ConvRow` (`Chat.tsx:~285-370`). The dialog says "Delete this chat?", with a files checkbox and the line "Bot-created files are kept; delete them separately if needed." (`:308`). It is generic wording, not "Delete this bot".
- Recovery after an interrupted delete: `recoverBotDeletion` and the `RecoveryBanner` "deleteChecked" option (`BotStudio.tsx:~1280`).
- Archive: through the same row menu; archived bots sit under "Archived (n)" (`Chat.tsx:463`+).
- Rename: `startRename` in the row menu (`Chat.tsx:~330`). It renames the conversation title, which is the bot name, and the avatar letter follows it (SUSPECTED; did not confirm that the bot's internal name or a mail address update).
- Duplicate or clone: no bot-specific code found (grep of `duplicate|clone` in `src/ui` hit unrelated files, none in `BotStudio.tsx`).
- Share: no avatar/share profile. Sharing is only the mail address (`MailView.tsx:10`) and pack export.

## Facts a redesign must respect
- Preact + TS. State comes from `s: UiState` (`uiState.ts`), and actions go through `c: Controller` (`controller.ts`, `controllerBots.ts`). Components receive both `c` and `s` props; there is no store hook. Studio open/tab state lives in `UiState` (`studioOpen`, `studioBotId`, `studioTab`), with module-level `studioOwner`/`studioWaiting` in `BotStudio.tsx`.
- Kit: `Button, Checkbox, Icon, IconButton, Radio, Segmented, Select, Sheet, Spinner, Tabs, Tile, Toggle, useFieldId` from `@mini/kit` (imported at `BotStudio.tsx:5`; the exact module path was not confirmed). `Empty`, `Skeleton`, `StatusPill` come from `./common`/`./parts`. Sheets: `<Sheet title sub width footer>` with a Cancel/Primary footer.
- CSS: `agent.css` (global classes `bot-avatar`, `bot-presence`, `bot-preview`, `bs-*` studio classes) and `bots/bot-studio.css` (68 lines). Colour tokens: `--agent`, `--agent-wash`, `--agent-ink`, `--agent-line`, `--muted`, `--hair`, `--hover`, `--wash`, `--focus-ring`. A test asserts there are no literal colours in `bot-studio.css` and that agent.css has "styles every v2 class".
- Tests that pin the UI (titles only, bodies not read): `bot-ui.test.tsx` ("creates and chats with a bot through the rendered interface"), `ui-v2-bot-studio.test.tsx` (Studio master-detail, "BotHeader has Open Bot Studio", Builder, Triggers, Playground, Runs, dead-letter fencing, `bot-studio.css` has no literal colours), `ui-v3-bot-studio.test.tsx` (Test Bench, memory inspector, packs, fleet, workflow), `bot-mail-ui.test.tsx` (mail address, allow list). Any renamed class, label or string needs these checked first.
- Avatar has no data model: no avatar field was found in `src/core/bot*`. A real avatar needs a core/config change (and the Rust host side is out of scope for this audit).
