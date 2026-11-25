# Audit 1b: Bot Studio tabs (apps/agent/src/ui)

Read in full (as plain text): BotStudio.tsx 200-1004 and 1162-1374; controllerBots.ts 1-595 (all); uiState.ts by grep only (bot/studio lines, not a full read). Spot reads outside scope: controller.ts 1195-1215, 1335-1341, 1062-1087; bots/Fleet.tsx:15-25; bots/actions.ts:132-135; bot-studio.css reduced-motion grep.
NOT read: BotStudio.tsx 1-199, 1004-1162, 1374-1416 (already audited); `IdentityFields`, `ModelFields`, `ScopeFields`, `ModeField`, `NextRuns`, `TimeZoneSelect`, `HandoffConditions`, `RunLedger`, `TestBench`, `MemoryInspector`, `BotMailAddress`, `BotWorkSettings`, `WorkRulesEditor`, `TriggerSnippet`, `RunBody` (defined elsewhere; only their call sites are described).

## Studio tabs (STUDIO_TABS, :259-265): Overview · Builder · Triggers & Handoffs · Playground · Runs & Health
Bot data comes from `useStudioBot` (:284-297): the open chat if it is that bot, else `store.getConversation`, reloaded when the list's `updatedAt` changes or `reload()` runs. `NumField` (:299) = labelled number input, `aria-invalid` + hint when out of bounds, never blocks save itself.

### Overview (OverviewTab :313-383) — a read-mostly dashboard of cards
- Identity card: avatar, title, role (or "Assistant"), `accessLine(cfg)`, badges: health (`botHealthTone` :250 → "Paused after repeated failures" / "Last run failed" / "Waiting" / "Running" / "Healthy"), persona, trigger count. No edit controls.
- Health & metrics: Total runs, Success rate, Total tokens, "Consecutive failures" (warn/danger tinted). "Last run <time> · last error: <160 chars>" or "No runs yet."
- Circuit alert (:361-367, only when `circuitOpen`): "<bot> stopped running by itself", reason, time, "Schedules and triggers are skipped until you reset it; you can still message it." Button **Reset circuit breaker** → `c.resetBotCircuitBreaker`; disabled while the bot runs (title explains). Result in a `role=status` note.
- Quiet-checks line, `RecoveryBanner` (only when this bot's chat is the open one), `BotMailAddress`, `BotWorkSettings`, `WorkRulesEditor` (not read), **Working state** card, `MemoryInspector`, **Export as .bot.json** (`PackExport`).
- Working state (BotState :200-243): loads `c.getBotState`; shows key/value list plus raw JSON (shown by default), **Hide/Show raw JSON** (pressed), **Clear state** (disabled while running, title explains; no confirmation; errors mapped to "busy right now"). Loading → "Loading…", empty/failed → "No saved check-in state yet."
- Confusing for a non-expert: "circuit breaker", "Working state (`<bot_state>`)", "check-in", "Consecutive failures", raw JSON on by default, "Total tokens" with no cost.

### Builder (BuilderTab :385-470) — one big form, one Save
Local `cfg` copy (without triggers/handoffs). Cards: Identity & persona (`IdentityFields` + Persona preset segmented: Concise/Thorough/Friendly/Skeptical/Custom, hint shows the preset's prompt text, **Insert persona snippet** appends it to instructions, cut at `BOT_LIMITS.instructions`); Models & reasoning (`ModelFields`, **Fallback model (optional)**, **Thinking**: Same as the composer/Off/On/Hard); Skills & scopes (`ScopeFields`, skill checkboxes; none ticked = every skill; uninstalled picked skills still listed "Not installed right now"); Safety guardrails & budgets (`ModeField allowFull`, Max steps, Token budget per run, Max runs per hour, Circuit threshold).
- Save: **Save bot settings** → `c.updateBot(id, cfg)`; success "Saved. The next run uses these settings." + `onSaved()`; failure `saveError(e, title)` in `role=alert`. Disabled while the bot runs (note + title say why). Status clears on any edit. No dirty indicator, no discard/reset, no client-side blocking of out-of-range numbers (server/bounds decide).
- Note at bottom: "Bots share Agent permissions and workspace memory. Responsibilities run only while Mini is open."
- Jargon: Circuit threshold, Token budget, Max steps, Thinking "Hard", Scopes, Fallback model.

### Triggers & Handoffs (TriggersTab :703-719)
1. **Schedule builder** (:476-530): How often (Every N / Daily / Weekdays / Custom days), N + unit or time, day toggles (aria-pressed), prompt (≤2000), `TimeZoneSelect`, live preview ("<when> — “prompt”", or "Pick at least one day." / "Enter a valid time or interval."), `NextRuns`, **Create schedule** → `c.createCustomSchedule`. Good plain-language preview.
2. **Responsibilities** (:1319-1371): only when this bot's chat is open; otherwise "Open <bot>'s chat to run, pause or resume its schedules" + Open chat. Lists up to 3 Recipes routines with Run now / Pause / Resume, "N more in Recipes", Manage; empty state offers suggested schedule: **Turn on schedule**, **Customize…**, **Not now**; "Install Recipes…" when Recipes absent. Notices/errors from `state.routines`.
3. **Triggers** (:548-628): list of non-schedule + schedule triggers (kind badge, topic, filter, stop condition, missed/over-limit policy, fired N×) with Toggle enable and trash; add form: Trigger kind (App event / Webhook / Heartbeat / @mention), Label, Event topic (event required; webhook optional), Payload filter (`key=value, key=value`), If a firing was missed (Skip / Run the newest once / Run each (up to 10)), If over the run limit (Wait / Skip), prompt, stop condition. Max `BOT_LIMITS.triggers`. Every change calls `c.saveBotTriggers(id, wholeList)` immediately.
4. **Handoffs** (:632-701): "Bot-to-bot handoff chains": rules "On finish / On escalation / On keyword / When the bot decides → hand off to X", Loop guard (1-3 hops), instruction, `HandoffConditions`; add/delete saves at once via `c.saveBotHandoffs`. If no other bot: "Make a second bot to hand work to."
- Jargon: payload filter, webhook, heartbeat, missed policy, loop guard, "limitPolicy", stop condition, handoff chain.

### Playground (PlaygroundTab :721-780)
Test prompt textarea, optional JSON payload (validated: must be a JSON object, `aria-invalid`), **Dry run** checkbox (default on; off shows a "Live test" warning badge), **Run test** (disabled while any playground run goes, empty prompt, bad payload), **Stop**, spinner, output card (`aria-live=polite`, `RunBody`) with empty text "Run a test to watch every step…". Then `TestBench`. Errors from `c.state.error`.

### Runs & Health (RunsTab :966-1001)
Filter (All/Succeeded/Failed/Dry runs), table (Status, Trigger source, Started, Duration, Steps, Tokens, Inspect → `openRun`), loading spinner, empty ("has not run yet" / "No runs match this filter"), `RunLedger`, then:
- **Dead-letter queue** (:786-835): this bot's pending/retrying failed automated runs: prompt (140 chars), error, source · attempts · failed time; buttons Retry now / Discard (normal); It did the work / Retry later (outcome unknown); Check retry (retrying); legacy rows read-only. Empty text explains. Notes in `role=status`.
- **Legacy import** (:842-875): shown if `legacyDeadLetters > 0`; must tick "Every older version of the agent has stopped" before **Import older dead letters**; result counts via parent note.
- **Held trigger keys** (:906-964): lists pending idempotency keys with Recover; unknown outcomes need a checkbox "I checked what this firing already did" then **It ran** / **Let it run again**. Empty text explains.
- Recovery banner (:1163-1294, shown on Overview): messages-possibly-sent, bot busy/hold (checkboxes for approval requests and hand repairs, **Release hold**, **Check again**), interrupted deletion (**Keep this bot**), reconcile log `<details>`.
- Most jargon-heavy area: idempotency key, dead letter, hold, reconcile, sealed lock, circuit. A first-time maker should never meet these.

## Defects
CONFIRMED (traced)
1. **Retry reports success when the retry failed.** `retryDeadLetter` settles a failed run back to `pending` and only throws if the turn threw (controllerBots.ts:521-545); the UI then says "Retried." (BotStudio.tsx:825). Same row reappears with no explanation.
2. **A schedule waiting for approval is reported as "Schedule created".** `createCustomSchedule` returns true on `pending` (controllerBots.ts:356,379); ScheduleBuilder shows `Schedule created: …` (BotStudio.tsx:494). Also, when the bot's chat is not open the error fallback reads `c.state.routines?.error` (:494), which `say()` only sets for the open chat (controllerBots.ts:346-348), so the failure text becomes the generic "could not be created".
3. **Read failures look like empty states.** `loadDeadLetters` turns a read error into `[]` (controllerBots.ts:456) so the queue says "Nothing waiting" (BotStudio.tsx:829); `getBotState` swallows read/parse errors (controllerBots.ts:217-224) → "No saved check-in state yet" (:239); `listHeldKeys` failure → `[]` (BotStudio.tsx:912) → "No keyed firing is waiting" (:960). Real failed runs could be hidden.
4. **Invalid time zone silently dropped.** `createCustomSchedule` ignores a bad `timeZone` and uses the device zone (controllerBots.ts:336) with no message.
5. **Destructive actions without confirmation:** trigger delete (BotStudio.tsx:605), handoff delete (:681), Discard dead letter (:827), Clear state (:236). Trigger/handoff saves are immediate and irreversible; the add form is saved on click while the Builder needs a Save button — two saving models on adjacent tabs.
6. **Rename is not in the Builder save path.** `updateBot`/`configureBot` write role, instructions, extras only (controllerBots.ts:102-118); title changes go through `c.rename` (controller.ts:1335). Whether the Identity card's name field uses it is in unread lines (IdentityFields).
7. **Fallback model silently dropped from view.** If the stored fallback is not in the options list the Select shows "" (BotStudio.tsx:438) while `cfg.fallbackModel` still holds it and is saved back.
8. **Builder state goes stale.** `cfg` is initialised once from `conv` (:387); later changes from elsewhere (reset, Settings sheet, another window, trigger edits) are never merged, and the next Save writes the old copy of role/instructions/limits back. Only triggers/handoffs are excluded (comment :386).
9. **Release hold is disabled with no reason** (:1271): `ready` needs `checked` + every request + hand repair, but nothing says which box is missing.

SUSPECTED
- `useStudioBot` (:284-297): `missing` is `loaded === null`, and `loaded` is not reset when `id` changes, so switching from a missing bot to another can flash "missing" until the new load lands.
- Reset circuit success note (:327) is shown before the store refresh; the red alert may remain briefly (controller does update conv/health: controllerBots.ts:441-445, so likely short).
- RecoveryBanner buttons call `void c.restoreFailedSend(...)` / `void c.discardFailedSend()` directly (:1228,1229) without the `act` try/catch → possible unhandled rejection if they throw (not traced into controller). `composerText()` reads `#ag-input` from the DOM (:1205): fragile coupling.
- Dead-letter row action buttons only say "Working…" on Retry now (:825); other actions give no in-progress text.
- Trigger/handoff lists are saved from the render-time `list` (:604,605,681): safe only because `busy` disables controls; two windows editing can overwrite each other.
- `saveBotTriggers` is two-step (patch conv, then sync schedules, controllerBots.ts:121-137): a schedule trigger whose hint cannot be parsed is skipped silently (:129).
- `aria-live="polite"` on the whole playground output (:772) may re-announce the streamed trace.
- Schedule day buttons have no `key` (:515); number "Every" input takes empty → `Number("")` = 0 and relies on `scheduleFromDraft` to reject.
- Accessibility positives: inputs mostly labelled (`aria-label`/`for`), `role=alert/status` used, toggles/icon buttons have labels. Reduced motion: bot-studio.css has a `prefers-reduced-motion` rule for fleet rows only (:64); I did not check the Spinner/avatar animations. Focus management for the Studio modal is in unread lines (1004-1162).

## Essential vs advanced (for progressive disclosure)
Essential for a first bot: name, role/"what it does", instructions (personality), persona preset, model (one choice), skills/access (plain "what may it do": mode), Save, a Test button (Playground with a prompt, dry run on), simple schedule ("every weekday at 9"). Reason: these define who the bot is and let the maker see it respond.
Advanced (hide): fallback model, Thinking, Max steps, Token budget, Max runs/hour, Circuit threshold, triage/check-in model, scopes detail, event/webhook/heartbeat/@mention triggers, payload filter, missed/limit policies, stop conditions, handoffs and loop guard, payload JSON, working state raw JSON, memory inspector, mail address, work rules, export pack, TestBench/RunLedger.
Operator/recovery only (show only when needed, in plain words): circuit alert, recovery banner, dead letters, held keys, legacy import, reconcile log.

## Controller API (controller.ts delegates to BotActions, controllerBots.ts)
- `createBot(name, role="Assistant", instructions="", extras={mode,model,triageModel,scopes,persona,…,suggest?:{when,prompt}})` → Promise<void>; throws on empty/>80-char name, role/instructions over `BOT_LIMITS`, no atomic KV, claim failure; saves, refreshes list, **opens the new chat**, announces (:84-100). No duplicate-name check, returns no id (read `state.conv.id`).
- `updateBot(id, cfg: BotConfig)` → Promise<void> (role, instructions, mode, model, triageModel, scopes + v2 keys present in cfg; absent v2 keys untouched; `undefined`/empty clears) (:114-118). `configureBot(id, role, instructions, extras?)` same, lower level. Throws on over-length; storage errors propagate. Does not rename.
- Rename: `rename(id, title)` (controller.ts:1335): trims/collapses, ≤120 chars; empty title resets to auto-title.
- Delete: `deletePreview(id)` → `{learned, removable, kept}`; `remove(id, choices?: DeleteChoices)` → `DeleteOutcome` (controller.ts:1199,1211; I read only the doc comment). Interrupted: `botDeletion(id)`, `recoverBotDeletion(id, observed)` → boolean.
- Triggers: `saveBotTriggers(convId, BotTrigger[])` → void; replaces the whole list, syncs `trg_` schedules, registers with host (a host refusal becomes `state.error`, not a throw). Handoffs: `saveBotHandoffs(convId, BotHandoffRule[])` → void.
- Schedules: `createCustomSchedule(convId, args, whenLabel, prompt, timeZone?)` → boolean (false/`state.routines.error` on failure; true also for "pending approval"; falls back to an in-app trigger when Recipes missing). `scheduleSuggestion(conv?)`, `dismissSuggestion(id?)`, `turnOnSchedule(convId?)` → boolean, `loadRoutines`, `runRoutine(id)`, `setRoutineEnabled(id,on)` (never throw; report through `state.routines`).
- Test/run: `runBotPlayground(convId, prompt, {payloadJson?, dryRun?})` → run id or undefined; **never throws**, writes errors to `state.error`; `stopBotPlayground()`; `loadRun(id)`.
- Health/recovery: `resetBotCircuitBreaker(convId)` (throws while running or if bot gone), `refreshBotStatus(id?)`, `recoverBot(id, observed, {holderStopped?, resolvedRequests?, reconciled?})` → boolean, `botLock(id)`, `getBotState(id)` / `clearBotState(id)` (throws while running).
- Dead letters: `loadDeadLetters(convId?)`, `retryDeadLetter(id)` (throws on gone/legacy/not pending/bot busy; does NOT throw when the retry run fails), `discardDeadLetter(id)`, `reconcileDeadLetter(id, decision?)` → "released"|"unknown"|"decided" (throws if held/not found/not retrying), `importLegacyDeadLetters(oldWritersStopped)` → `{imported, skipped, remaining}`, `listHeldKeys(convId)`, `recoverHeldKey(convId, key, decision?)` → `IdempotencyRecovery`.
- Export/import: `exportBots(c, ids, {includeTests, includeState})` → `BotPackV2` (bots/actions.ts:132; throws "Pick at least one bot to export."); `PackExport` UI in bots/Fleet.tsx. Import function not located (not searched beyond one grep).
- Open Studio: `openBotStudio(botId?, tab?)` (controller.ts:3359). Save run as recipe: `saveRecipe(run)` → `{where: "recipes"|"pending"|"local", title, recipeId?}`.

## State (uiState.ts, grep only)
`studioOpen`, `studioBotId`, `studioTab: BotStudioTab`, `botStatus`, `botSuggestion`, `suggestionDismissed`, `routines`, `deadLetters`, `legacyDeadLetters`, `playgroundRunning`, `playgroundRunId`, `mail?: MailViewState`, `work?: WorkViewState`, `queueCancel`. Not read in detail.
