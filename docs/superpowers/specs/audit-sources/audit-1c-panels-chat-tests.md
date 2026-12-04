# Audit 1c: bot panels, chat rendering, tests

## Part A: panels
# Part A audit: Bot Studio panels (apps/agent/src/ui/bots)

All eight files were read in full (Fleet 205 lines, Ledger 84, Memory 92, ScopePicker 70, TestBench 285, Workflow 138, actions 328, bot-studio.css 68). CONFIRMED means traced in the code; SUSPECTED means it depends on code outside these files that I did not read (parent keying, core/bot-state, core/bot-test).

## 1. Panels

### Fleet (Fleet.tsx): FleetHome, PackExport, PackImport
- Shows: a stat strip (Bots / Running by themselves / Paused / Circuits open / Dead letters), a row per bot with a status badge, the ready-made bot list, and the Bot packs card.
- Controls:
  - Refresh button.
  - Each bot row is a button that selects the bot.
  - "Add" per archetype.
  - Import: textarea, "Preview import", "Choose a .bot.json file" (hidden file input), "Apply import (n)".
  - Export: "Include test cases" and "Include working memory as starter state" checkboxes, "Export all bots", "Copy pack", "Download x.bot.json", and a read-only textarea.
- Loading: a spinner with "Loading the fleet…" (164). Empty: "No bots yet…" (179).
- Errors: `bs-error` with role=alert and `bs-ok` with role=status, under each action (46, 101, 118, 194).
- Confusing for a non-expert:
  - "Circuit open", "Recovering", "Dead letters", "Running by themselves" and "On demand" are never explained.
  - A paused bot with triggers shows the "Healthy" badge (12: only `paused && triggerCount===0` is special-cased), and its subtitle still says "N triggers on".
  - "Add" on an archetype whose title matches an existing bot silently overwrites that bot (see D1).

### Run ledger (Ledger.tsx): RunLedger
- Shows: Avg duration, p95 duration, Avg tokens and Escalations (only once there are runs). Below that, one row per run with status, source, "Dry run", "Escalated" and "Dead letter" badges, timing, steps, tokens, model, error or summary text (cut at 240 characters), a payload preview and handoffs.
- Controls per run: "Replay as dry run", "Replay live" (disabled while a run is active), "Load into Test Bench", "Open trace". Plus a Refresh button.
- Loading: spinner (56). Empty: "{title} has no ledger entries yet…" (80). A load failure is rendered as the empty ledger (D4).
- Confusing: "p95", "Escalations", "Dead letter", "Dry run" and "Handoffs" are not explained. The "N most recent" label (47) reads oddly with a small N. Only the dry-run button shows "Replaying…" while busy (72 vs 73).

### Memory (Memory.tsx): MemoryInspector
- Shows: the key/value rows of the bot's working memory with a kind badge and an updated time, a read-only "Already-seen lists" hint, and an "Add or replace a key" form.
- Controls: Edit and Delete icon buttons per key, an inline textarea with "Save value" and "Cancel edit", Key input, Kind select, Value textarea, "Add key".
- Loading: "Loading…" (55). Empty: "{title} keeps nothing yet…" (78). Errors: bs-error. A "busy" message is shown if a run is active. Controls are disabled while a run is active, with the reason only in `title`.
- Confusing:
  - Value text is parsed as JSON, so "123" becomes a number and "true" a boolean (D9). The placeholder mentions JSON, but nothing says typed text is converted.
  - Kinds (Cursor, Seen list, Summary, Note) are never explained.
  - "Add or replace" does not say that an existing key is overwritten.

### ScopePicker (ScopePicker.tsx)
- Shows: a search box, a "N ticked" counter, and a family row per app with a checkbox. Each family has an expander to tick single actions.
- Controls: search input, family checkboxes, expander buttons, per-action checkboxes. At the cap (BOT_LIMITS.scopes) the other boxes are disabled, with no message saying why (D10).
- Empty search: "Nothing matches “q”." No loading or error state, because `actions` may be undefined and then no rows render, with no message.
- Confusing: the hint at 67 says "None ticked: any app the Agent may use". An empty selection means unrestricted, which is the opposite of what a newcomer expects from "none". "Mini still asks before anything external or destructive" is the only safety net.

### TestBench (TestBench.tsx): TestBench, BenchOutput
- Inputs: "Fire as" select (a trigger or ad-hoc), event topic, payload JSON, prompt override. Buttons: "Run sandbox test", "Stop test".
- Saving a regression case: name, "contains", "must not contain", max steps, "Must not write or send anything", "Save test case".
- Case list: "Run case" and a delete icon per case, plus "Run all cases" (only shown when there are 2 or more).
- Output: verdict, metrics, expectations pass/fail, rendered prompt, answer, simulated writes, memory diff, handoff preview, step trace.
- States: "Testing…" with a spinner, a muted idle message, errors as bs-error with role=alert. The result card is aria-live=polite (279).
- Confusing: "Fire as", "Ad-hoc", "regression", "Expectations", "Escalated from the check-in model" and "triage". The sandbox still spends real tokens and probably runs read actions against real data, and neither is stated ("Nothing it writes or sends leaves the sandbox" only).

### Workflow pieces (Workflow.tsx)
- TimeZoneSelect, NextRuns (next 3 run times as a list), TriggerSnippet (Show/Hide and Copy the `agent.bot.trigger.v1` call), HandoffConditions (a `<details>` with status, contains, not-contains, JSON, template).
- Empty/error: NextRuns says the words do not read as a time. Copy failure opens the snippet. The `{{output}}` placeholders and "path=value" syntax are explained only in a placeholder and a hint.

### actions.ts
- Data layer, no UI. Behaviour that affects the panels is covered in D1, D3, D8, D9 and D12.

## 2. Defects

### Important
- **D1 CONFIRMED, overwrite without confirmation.**
  - Fleet.tsx:134-147 and actions.ts:96-100, 121-129. "Add" runs importBotPack, which matches by title. For an existing bot it overwrites every BOT_PACK_FIELDS value and deletes any field the pack leaves undefined (`delete target[k]`), including the user's edited prompt, triggers and tests.
  - The only notice is the post-hoc line "already existed, so it took the archetype's settings" (139). No confirm, no undo.
  - PackImport's "updates" rows are previewed, so they are acceptable. The archetype Add skips the preview.
- **D2 CONFIRMED, destructive actions with no confirmation.**
  - Memory.tsx:64 deletes a memory key immediately and irreversibly.
  - TestBench.tsx:273 deletes a saved test case immediately.
  - Memory.tsx:87 ("Add or replace") silently overwrites an existing key.
  - TestBench.tsx:219-221 silently replaces a case with the same name. The note says "Saved…" for both.
  - Ledger.tsx:73 "Replay live" really acts. actions.ts:308 returns "Waiting for your OK in Requests" when the host asks for approval, but in an auto-approve mode nothing asks. The button has no confirm of its own. SUSPECTED for the approval part.
- **D3 CONFIRMED, unhandled rejection.**
  - Fleet.tsx:69-75: `pick()` awaits `f.text()` with no try/catch, and the caller is `void pick(f)` (98). An unreadable file gives an unhandled rejection and no message.
  - Fleet.tsx:71: the oversize-file branch does not clear `note` or `text`.
- **D4 CONFIRMED, read failure shown as empty data.**
  - Fleet.tsx:131 sets `[]` on error, so the UI says "No bots yet" and zero stats.
  - Ledger.tsx:22 sets an empty ledger, so "has no ledger entries yet".
  - Memory.tsx:24 sets an empty doc, so "keeps nothing yet", and the Add form then invites a write against a store that failed to read.
  - There is no error text or retry in any of the three.
- **D5 CONFIRMED, silent data loss on save.** TestBench.tsx:221: `store()` catches its own errors and resolves, so `.then(() => setName(""))` clears the name field even when the save failed.
- **D6 CONFIRMED, stale pass/fail badges.** TestBench.tsx:127, 181, 271: `results` is keyed by case id and never cleared. After a case is replaced (same id) or edited, the old "Passed" badge stays next to the new definition.
- **D7 SUSPECTED, state not reset when the bot changes.**
  - Ledger.tsx:15-24 keeps the previous `ledger`, `note` and `busy` when `conv.id` changes.
  - Memory.tsx:14-26 keeps `editing`, `draft`, `key`, `value` and `note`. A draft edit for key k can be saved onto another bot's key k.
  - TestBench.tsx:113-127 keeps `triggerId`, `out`, `results` and the form.
  - These are only safe if the parent remounts with `key={conv.id}`, which I did not check.

### Moderate
- **D8 CONFIRMED, silently dropped input.**
  - actions.ts:141: with "Include working memory as starter state" ticked, any bot whose memory exceeds 4096 bytes is left out with no warning (the export looks successful).
  - Memory values can hold secrets and no warning is shown.
  - TestBench.tsx:215: an invalid "max steps" (0, 1.5, text) is dropped silently.
  - Workflow.tsx:72: `parseList` truncates to 8 entries, so a 9th "must contain" word is silently lost.
  - actions.ts:114: a failed starter-memory seed is swallowed, and the UI message never mentions memory.
  - An empty-expectation test case can be saved (TestBench.tsx:212-218) and then trivially "passes".
- **D9 CONFIRMED, parseMemoryValue surprises.**
  - actions.ts:251-259: typed "123", "true" or `"abc"` (with quotes) become number, boolean and unquoted string.
  - Typed "null" gives "Enter a value, or delete the key" (266).
  - The edit path (Memory.tsx:70) calls `setBotMemory` without a kind. `kind ? {kind} : {}` at actions.ts:268 may drop the entry's kind. SUSPECTED, because it depends on setBotMemoryEntry.
- **D10 CONFIRMED, ScopePicker.**
  - Line 47: the family box shows `checked={scopes.includes(f.id)}` but ignores `"*"`, while the actions below treat `all` (line 41) as ticked. Inconsistent.
  - Line 42 and 49: during a search the group is forced open, so the expander toggles state and `aria-expanded` that change nothing visible.
  - Line 22 and 30: disabled boxes at the cap have no explanation.
  - Ticking a family leaves single-action scopes in `scopes` (redundant entries that eat the cap).
- **D11 SUSPECTED, TestBench flow.**
  - Lines 184-192: `fire()` flips `busy` false between cases in "Run all", so Run, Save and Delete re-enable between cases and a click mid-batch aborts the running case.
  - Line 162-167: Stop aborts the signal and the abort error is probably shown as bs-error text.
  - Line 209 and 234: the payload error is shown twice with role=alert.
- **D12 SUSPECTED, NextRuns.** Workflow.tsx:35: `previewScheduleRuns` is called in render with no try/catch. A bad saved time zone that the Intl guard in `zoneStamp` tolerates could still throw here and unmount the panel.
- **D13 CONFIRMED, wrong "Healthy".** Fleet.tsx:12: a paused bot with triggers is labelled "Healthy".
- **D14 CONFIRMED, partial import.** actions.ts:86-110: multi-bot import is not atomic. On a failure midway, the earlier bots are already saved and the UI (Fleet.tsx:85-87) shows only the error. The plan stays on screen, and "Apply" can be clicked again.

### A11y
- **A1 CONFIRMED, label-in-name mismatch (WCAG 2.5.3).** aria-label overrides the visible label text:
  - TestBench.tsx:230 ("Event topic (optional)" vs "Test event topic"), 246-249 ("Answer must contain" vs "Expect answer contains", and so on).
  - Workflow.tsx:130-132 (visible "Only when the output contains" vs "Handoff output contains").
  - Memory.tsx:83 is fine.
  - Voice-control users cannot say the visible text.
- **A2 CONFIRMED, placeholder-only visible labelling.** The payload and prompt textareas (TestBench.tsx:233, 235), Memory value (Memory.tsx:86), the import textarea (Fleet.tsx:94) and the template textarea (Workflow.tsx:134) have an aria-label only and no visible label.
- **A3 CONFIRMED, reasons only in `title`.** Disabled buttons give their reason via `title` (Memory.tsx:63-64, 87; Ledger.tsx:73). Disabled buttons are not focusable, so keyboard users never see it.
- **A4 CONFIRMED, announcements.**
  - TestBench.tsx:279: a whole result card as aria-live=polite re-announces large content on every run.
  - Workflow.tsx:63: `role=status` is inserted together with its text, which is unreliable for screen readers, and the text never clears or changes on a second copy.
  - Fleet.tsx:164: the loading status renders together with the Spinner.
- **A5 CONFIRMED.** Fleet.tsx:98 has a hidden file input with `tabIndex={-1}`, which is fine because the trigger button is real. Memory.tsx:63 changes the edit target without a warning about an unsaved draft. After Delete or Save the focus is lost (the row is removed), and there is no focus management after an action.
- **A6 SUSPECTED.** The `<dl>` blocks (Fleet.tsx:161, Ledger.tsx:49, TestBench.tsx:32) use `<div>` wrappers (valid). The `aria-label` on a bare `dl` has no role semantics in some screen readers.
- Motion: no transitions or animations are defined in these files. The only reduced-motion rule (css:64) therefore guards nothing. The Spinner is from @mini/kit (not checked).

## 3. bot-studio.css conventions

- **Tokens:** the header says "Colours come from the kit's tokens only". True: var(--wash, --hair, --hover, --muted, --ink, --ink2, --agent, --agent-wash, --agent-ink, --ok-*, --warn-*, --danger-ink, --fs-micro, --fs-meta, --fs-sm). No hex or rgb colours.
- **Naming:** `.bsx-*` (the "x" for 2.0) alongside the older `.bs-*` kit/app classes, which are used here but defined elsewhere (bs-card, bs-row, bs-badge, bs-error, bs-ok, bs-payload, bs-group, bs-fields, bs-scope(s), bs-state-json, bs-dlq-err, bs-stat, bs-dot, lbl, hint, muted, bd-text, visually-hidden). Two prefixes make it hard to see which file owns a class.
- **Light/dark:** nothing mode-specific. It depends entirely on the tokens flipping. `.bsx-home[aria-pressed]` uses `--agent-wash`/`--agent-ink`, and `forced-colors` is handled for the bordered cards only (63).
- **Reduced motion:** one rule (64) on `.bsx-fleet-row, .bsx-more`, but no transition is declared on them, so the rule is dead code. Harmless, but it implies motion that does not exist.
- **Literal values:** the colour literal `CanvasText` (63, correct for forced-colors). Px literals throughout (radius 8px/6px, gaps 4-12px, minmax 110/230px, max-height 220/200/120/48px, breakpoint 720px). `font-size: 11.5px` (46) bypasses the --fs-* scale. A monospace font stack is hard-coded (46). `line-height: 1.5` (26). `font-weight: 600`. No spacing/radius tokens.
- **Dead or odd rules:** `ol.bsx-list { counter-reset: none }` (10) is a no-op. Classes with no rule: `.bsx-fleet-list`, `.bsx-ledger`, `.bsx-bench-out`, `.bsx-plan-row` details (grouped), `.bsx-trace` (only `summary`).
- **Focus:** `.bsx-fleet-row`, `.bsx-more` and `.bsx-home` have a `:focus-visible` outline (agent colour). Links and summary elements rely on defaults.
- **Responsive:** a single breakpoint (720px) that only collapses the archetype grid. The rest relies on auto-fit and `min-width: 0`.

## Part B: chat rendering and CSS
# Part B: bot UI audit (apps/agent/src/ui) — read-only

## Files / ranges actually read
- RunView.tsx 1-358 (whole). MailView.tsx 1-138 (whole). WorkView.tsx 1-292 (whole).
- Composer.tsx: 404-535 (Queue, cancel text), 826-836 (failedSend), plus grep hits (246-256 mention sources, 433, 696-704, 743, 933 placeholder tail). Rest of the 1015 lines NOT read.
- parts.tsx: 255-300 (SubagentCard), 540-590 (RunBody tail: Working/Thinking/waiting), plus greps (33, 41, 404-506, 574, 644). Rest of 646 lines NOT read.
- Outside the asked list, read only to answer the header question: BotStudio.tsx 28-31 (BotAvatar), 1390-1410 (BotPresence); controller.ts 3622-3700 (removeQueued/cancelBotQueued), 3174-3182 (attachBotMention), 3755-3763 (requestStop); core/types.ts 328-336. Chat.tsx / Panel.tsx / AskCard.tsx only by grep (not read).
- agent.css: grep for bot-/bs-/keyframes/reduced-motion/literal colours; lines 63-64, 219-232, 382-384, 630-636 read; line 236/512 transition props. Whole file NOT read (979 lines).

## "What tells me I'm talking to this bot?" per point
- Header: YES, strong. BotPresence (BotStudio.tsx:1397-1408), shown by Chat.tsx:622 (grep only): avatar (initial letter, `.bot-avatar`, aria-hidden), bold bot name, role ("Assistant" fallback) + live state (Queued/Paused/Needs you/Working/last result), access line, Task controls, Open Bot Studio, settings. Panel.tsx:62/73 and Chat.tsx:355 use the same avatar in lists/switcher (grep).
- Assistant message bubbles: NO. Assistant text is `<div class="msg-agent"><Markdown/>` (parts.tsx:574; Panel.tsx:156) with no author name, no avatar, no role. Identity exists only in the header above the thread. In a long scroll, or in the Run inspector, nothing on a message says which bot wrote it.
- Working state: NO bot identity. Generic Spinner + "Working…"/"Thinking…" (parts.tsx:587), "Waiting for you" (parts.tsx:589), shimmer "Thinking…" (parts.tsx:506). Only the header avatar breathes (`.bot-avatar-working span`, agent.css:220) and its text says "Working"; the header can be scrolled out of context / is absent in Panel compact (Panel.tsx:73 shows avatar in the switcher only).
- Errors: NO. ErrorNote / "Reached the step limit" etc. (parts.tsx ~560-580) are generic, unattributed. Composer failedSend block is deliberately hidden for bots (Composer.tsx:832) and replaced by the journal's recovery flow (RecoveryBanner, Chat.tsx:623, not read).
- Approvals/asks: AskCard not read. AskCard.tsx:115 (grep) only switches rule scope "bot" vs "chat" ("Always deny" scope), no bot name found by grep.
- Handoffs between bots: YES, partly. SubagentCard (parts.tsx:262-285): aria-label "Handed to: <subBotTitle>", agent icon, role Pill, bold bot title, status, live duration, steps, "Open trace". Composer `@bot` / `/bot <bot> [message]` (Composer.tsx:246-256, 696-704, 743) puts a bot chip with the bot's title and role ("Bot" fallback) in the menu; attachBotMention keeps only ONE bot attachment (controller.ts:3181 filters earlier ones silently) and refuses unknown bot with an error. The receiving side: RunView subtitle shows raw `triggered by handoff:<botId>` (RunView.tsx:243), an id not a title.
- Cancel: queued bot message cancel is the one explicitly bot-aware control: "Cancel queued message: <text>" (Composer.tsx:511) goes via journal (controller.ts:3656) with honest states Cancelling…/Cancelled, never sent/Already handed to its run, may be delivering/Not sent from here; still saved as unsent (Composer.tsx:408-413). Stop/Pause (RunView.tsx ~238-241) is the same as in any chat; no bot name on the button and no confirmation.
- Does a bot's chat differ from a normal chat? Differences found: header (BotPresence + RecoveryBanner), queue chips cannot be edited/steered/reordered/removed locally — `canChange = !s.conv?.bot` (Composer.tsx:433, 435, 439) so only a Cancel x appears; failedSend UI suppressed (Composer.tsx:832); permission-rule scope "bot" (AskCard.tsx:115, Inspector.tsx:276); Chat.tsx:308-309 "Bot-created files" delete preview text; Inspector.tsx:382 role line. Body of the thread, bubbles, composer placeholder (Composer.tsx:933: "Ask the agent to do something" / mode placeholders) are identical to a plain chat. RunView has NO bot identity at all: generic `Tile icon="agent"` (RunView.tsx:~230), title = run title; there is no bot name, only an "Open chat" button.

## Defects
CONFIRMED (traced in code)
1. RunView.tsx:243 — subtitle always says "Asked by you" (or "Asked through agent.ask") even when `run.triggerSource` is set; then appends raw `triggered by trigger:<id>` / `handoff:<botId>` / `webhook`. Contradictory and an opaque id instead of the bot's/trigger's name. Handoff and scheduled bot runs are mis-described as "by you".
2. WorkView.tsx:226 — `ScheduledRunsList.act`: `try { await … } finally {…}` with no catch; called as `void act(...)` (lines ~237-238). A failing startScheduledRun/dismissScheduledRun gives an unhandled promise rejection and no message to the user; the row just re-enables.
3. WorkView.tsx:151 — "May assign work" checkbox: `void c.setBotMayAssign(...)` with no try/catch, no busy, no note (sibling "Can take work" at :142 has all three). Failure = unhandled rejection and a silently snapped-back checkbox; double clicks are not guarded.
4. MailView.tsx:38 — Copy: `copyText(addr).then(setCopied)` sets true and nothing resets it; the button says "Copied"/check for the lifetime of the view, and a copy failure (false) just shows "Copy" with no error.
5. RunView.tsx:211-216 — activity effect has no `alive`/cancel guard and does not clear `activity` on runId change: a slow response for run A can overwrite run B's receipt list, and A's events show under B until the response arrives. (The poll effect at :168 does have `alive`.)
6. parts.tsx:281 — "Cancel child" button has no aria-label naming the child (its sibling "Open trace" at :282 does); with several children screen-reader users get N identical "Cancel child" buttons. Same pattern at parts.tsx:644 (job cancel; text not fully read).
7. WorkView.tsx:35-37 — every rule row's selects have identical aria-labels "Starts" / "Results to anyone but me"; the row `<th scope="row">` is not associated with them. A screen reader cannot tell which source a select changes. These control security-relevant behaviour (who can start the bot).

SUSPECTED
8. MailView.tsx:88 / WorkView.tsx:~236 — `loadMail()/loadWork().catch(() => undefined)` on mount swallows failure; `s.mail` stays undefined so the Skeleton shows forever with no error/retry (WorkView has `work.error` at :240 but only if the controller sets it; MailView has no error surface). Needs controller*.ts check (not read).
9. RunView.tsx ~238-241 and parts.tsx:281 — Stop / "Cancel child" run immediately with no confirmation; `void c.requestStop(...)` for a run not owned by this view does `await kv.set` (controller.ts:3761) with no catch → possible unhandled rejection. Stopping a bot's run may abort its actions.
10. MailView.tsx:~76 "Ignore" (declineMail) and WorkView "Turn down" / "Dismiss" (WorkView.tsx:~203, 238) are irreversible with no confirm and no undo; "Start" has no preview of what the sender asked beyond the subject.
11. Composer.tsx:433-439 — in a bot chat the queue edit/steer/reorder controls are all hidden, and the only control is "Cancel queued message"; if `typeof c.removeQueued !== "function"` (Composer.tsx:511) a queued bot message has no control at all. No visible explanation of why a bot's queue differs from a normal chat's.
12. BotStudio.tsx:28 BotAvatar: identity is a single colour + first letter; two bots with the same initial (or an emoji-less non-Latin name) are indistinguishable at 18px in lists (agent.css:223, 344) and the avatar is aria-hidden (name must come from adjacent text; in the Panel switcher at Panel.tsx:73 verify an aria-label carries the bot name — it has "Switch c…", text cut off, not read).

## CSS / conventions
- Tokens: bot-/bs- rules use tokens (--agent-wash/-ink/-line, --hair, --wash, --muted, --raised, --fs-meta, --dur-fast, --ease). No literal colours in any `.bot-*` / `.bs-*` rule (grep for #hex/rgba found none; literals exist only in .dark .steps (34-35) and hero rules (735-865), not bot). Light/dark follow the tokens; no bot-specific `.dark` overrides found.
- Working-avatar animation: `bot-breathe` 1.8s infinite on the letter (agent.css:220-221, scale .82 / opacity .6). Reduced motion is handled twice: `@media (prefers-reduced-motion: reduce)` (:222) and `:root[data-motion="reduced"]` (:383). OK. But the breathing is the only animated signal and both reduced paths leave a static avatar with no non-motion "working" cue on the avatar itself (the header text "Working" is the fallback).
- `.bs-bot` transition covered by reduced-motion lists (agent.css:631-633). `.bs-bp` (agent.css:236, background/box-shadow transition via --dur-fast) is NOT in the reduced-motion list — nit (colour fade only; fine if --dur-fast is zeroed globally; not verified).
- Forced-colors block exists (agent.css:635+), lists .bs-card etc.; bot-avatar not checked there.
- Nit: WorkView.tsx:212 has two stacked JSDoc blocks ("The Work page…" is orphaned above ScheduledRunsList's own doc).
- Nit: WorkView.tsx:47 "Each change saves" optimistic `setDraft(next)` before success; on confirm_required the draft shows the risky value while pending (disabled selects) — acceptable but the table shows the unconfirmed state.

## Part C: tests
# Part C: Bot UI test audit (apps/agent/test/*)

All four files were read in full (bot-ui 1-82, ui-v2 1-495, ui-v3 1-363, bot-mail-ui 1-230). Paths below are relative to `apps/agent/test/`. The source files are `src/ui/Chat`, `BotStudio`, `MailView`, `bot`, `common`, `controller`, `bots/actions` and `platform/mail`.

## Shared mounting style (identical in all four)
- Runner: `vitest run` (package.json:10, vitest 3.2.7). There is no vitest config file in `apps/agent`, so the environment is set per file by a first-line pragma `// @vitest-environment happy-dom` (line 1 of every file). Tests run with cwd `apps/agent`, because they use the relative path `readFileSync("src/ui/...")`.
- Rendering uses preact `render` and `act` from `preact/test-utils` (bot-ui:2-3; v2:5-6; v3:5-6; mail:5-6).
- No Testing Library. All querying is raw `root.querySelector(All)`, `.textContent`, `.getAttribute`, `.dataset` and `.click()`.
- Fake controller: there is no fake controller. A real `Controller` from `../src/ui/controller` is built over a hand-rolled `mini` host stub:
  - `new Controller(mini as never, init)` followed by `await c.load()`, then `await act(async () => c.createBot(...))`.
  - `init` is the constant `{ settings:{}, token:"fake", hostUrl:"http://invalid", app:{id:"dev.mini.agent"...}, view:{id:"main",slot:"pane"}, context:{workspace:"test"}, theme:"light" } as never` (v2:44, v3:50, mail:79, bot-ui:28).
  - The `mini` stub (v2:22-40, v3:26-46, mail:53-75, bot-ui:12-27) has:
    - `kv` backed by a `Map`, using `structuredClone`.
    - `cap()` implementing `storage.kv` `compareExchange` with `{swapped}`; other caps return `{actions: []}`.
    - `capStream` as an async generator yielding scripted `ModelChunk`s.
    - `model.models`, `actions.list`, `activity.list`, `ui:{setTitle,island,toast,openView}`.
    - `invoke` recording `{action,input}` into an `invoked` array.
  - mail adds `collab.scope()` (TEAM / PERSONAL fixtures, mail:17-18) and `messages` via `fakeMessages()` (mail:20-45).
- Script helpers come from `./fake` (`action`, `done`, `text`, `tool`; fake.ts:9,20,23,24). Chunks are built as `[tool("t1","notes__create__v1",{...}), done("tool_use")]`.
- Lifecycle (v2:46-54, v3:52-60, mail:81-88): `beforeEach` creates `root = div` and appends it to `document.body`. `afterEach` runs `render(null, root)`, `root.remove()`, `controllers.splice(0).forEach(c=>c.dispose())`, and (v2/v3) `vi.restoreAllMocks()`.
- Shared `setup()` creates two bots: `createBot("Relay","Escalations")`, then `createBot("Scout","Researcher","Be brief",{mode:"ask"})` (v2:57-66, v3:63-72). Scout is the open chat. mail's `setup` creates only Scout (mail:90-97).
- Host wrapper: `function Host({c}){ const s = useCtl(c); return <BotStudioModal c={c} s={s}/> }` (v2:68-71, v3:74-77, mail `Studio` 99-102, `Mail` 103-106 using `<MailView c s>`). The Studio is opened via `c.openBotStudio(id, tab?)` and then `render(<Host>)`; the state fields `c.state.studioOpen|studioBotId|studioTab` are asserted.
- Tiny DOM helpers, duplicated per file (copy these for new tests):
  - `btn(label, within)` finds a button by trimmed text or `aria-label` (v3:80; v2:75 matches text only).
  - `click` is `act(b.click(); await timeout)`.
  - `byLabel` is `[aria-label="X"]`.
  - `type` sets `el.value` and dispatches `input` with bubbles.
  - `field(label)` finds `label.lbl` with `htmlFor` and textContent equal to the label, then `document.getElementById` (v2:79-82; v3:88-91).
  - `choose` sets `.value` and dispatches `change`.
  - `tick(text)` clicks a checkbox found by `closest("label").textContent.includes`.
  - `panel(t)` is `.bs-panel[data-tab="t"]`.
  - `settle(ms)` waits via setTimeout inside act.
  - `stored(data,id)` is `data.get("conv:"+id)`; `mem` is `bot-mem:<id>`.
- Waits are real `setTimeout`s of 10-250ms inside `act`, not fake timers. Layout/CSS is not exercised (happy-dom). The only CSS checks are the `readFileSync` text tests.

## bot-ui.test.tsx (82 lines, one test, Chat-level)
Mounts `<Chat c={c}/>` (line 32), not the Studio. The mini stub is `kv` + `compareExchange` only (12-27).

Pins:
- Button visible text `"New bot"` (33, 56). It opens `.mini-sheet` with `role="dialog"` (35-36).
- Blueprint picker: `[role="radiogroup"] [role="radio"]` count is 5 (37). The list contains no form: `.ag-list .bot-create, .ag-list form` is null (38).
- Aria labels:
  - `[aria-label="Bot name"]` input (39)
  - `button[aria-label="Bot settings"]` (47)
  - `button[aria-label="Tasks"]` (53)
  - `button[aria-label="Send"]` (69)
  - `#ag-input` textarea id (63)
- Classes:
  - `.bot-preview` contains the typed name "Orion" (41)
  - `.bot-preview .bot-avatar` text is the initial "O" (42)
  - `.bot-presence` contains "No runs yet" (43) and "Last reported: Done" (78)
  - `.bot-recovery` absent on a healthy bot (48)
  - `details` absent (49)
- Button texts: "Cancel" (44, closes the sheet: `.mini-sheet` null, 45), "Task controls" (50), "Add responsibility" (55, 79; opens a view with `app: "dev.mini.recipes"`, `params.bot: true` (80)).
- Visible strings: "Last 7 days" (52), "Could not safely save" (74; the send-outbox compareExchange is injected to throw, and the composer text and attachment are kept, 72-73), "Hello from fake model" (77).
- Structural: a `textarea` exists on the Tasks view (54).
- Launch seam: `c.applyLaunch(parseLaunch({attachments:[{kind:"terminal"...}]}))` (57).

## ui-v2-bot-studio.test.tsx (495 lines): master-detail Studio, Builder, Triggers, Playground, health/DLQ, CSS
Mounts `BotStudioModal` through `Host`, plus `BotHeader` and `Chat` (128-144), and imports `botHealthTone` and `ALL_BLUEPRINTS`.

Shell and selectors (89-126):
- Sheet: `.mini-sheet[aria-label="Bot Studio"]` with `role="dialog"` (74, 93).
- Layout: `.bs-studio .bs-sidebar`. Bot rows are `.bs-bot` containing `<b>` with the bot name (sorted `["Relay","Scout"]`), and `.bs-bot[aria-current="true"]`. Health dots are `.bs-bot .bs-dot.ok` x2, and `.bs-dot.danger` (332).
- Templates: `.bs-tpl[data-tpl=<ALL_BLUEPRINTS id>]`, with exact text `["Morning Briefing","Board Triage","Repo & Build Watcher","Research Digest","Code Reviewer","PR & Test Watchdog","Docs Maintainer","Custom Bot"]` (99). `data-tpl="reviewer"` is clicked (119).
- Tabs: `.bs-tabs [role="tablist"] [role="tab"]` with exact text `["Overview","Builder","Triggers & Handoffs","Playground","Runs & Health"]` (100). The first has `aria-selected="true"`. Panels are `.bs-panel[data-tab=overview|builder|triggers|playground|runs]` toggled by the `hidden` property (102-108).
- Overview health: `.bs-health-strip` text contains "Total runs" (103), "Success rate25%" and "Consecutive failures3" (329-330; labels and values are concatenated with no separator in textContent).
- Close: button "Close" within the sheet sets `studioOpen` false (110-112).
- Create from template: aria-label "Bot name" and "Bot role" inputs hold "Code Reviewer" and "Code reviewer"; button "Create bot" (120-122); the persisted conv shape is asserted (124).
- BotHeader (128-144): `button[aria-label="Bot settings"]`; button "Open Bot Studio" produces `studioOpen`, `studioBotId` and `studioTab: "overview"`. Via Chat, "Bot settings" opens `.mini-sheet[aria-label="Bot settings"]` containing `.bs-studio`, with the builder panel visible and `[aria-label="Edit bot role"]`.
- `botHealthTone(s, conv).tone` returns ok/warn/danger (146-153).

Builder (157-193):
- `.bs-count` text "10 / 500".
- Persona: `[role="tablist"][aria-label="Persona preset"]` buttons `["Concise","Thorough","Friendly","Skeptical","Custom"]`; button "Insert persona snippet"; `[aria-label="Edit bot instructions"]` contains "Tone: skeptical.".
- Fields found via `label.lbl`: "Fallback model (optional)", "Thinking", "Max steps", "Token budget per run", "Max runs per hour", "Circuit threshold".
- Skills checkbox label containing "/review". Radios labelled "Full access" and "Ask before acting". `.bs-badge.warn` contains "without asking".
- Button "Save bot settings" followed by text "Saved.". While running it is disabled and the panel says "Scout is working" (191-192).

Triggers (197-274):
- `[role="tablist"][aria-label="How often"]` buttons `["Every N","Daily","Weekdays","Custom days"]`; day buttons "Tue"/"Thu".
- `.bs-preview-card` strings: "Weekdays at 09:00", "Mon, Wed and Fri at 09:00", "Weekdays at 08:30 — “Triage the board”", "Every 30 minutes".
- Aria labels: "Time of day", "Schedule prompt", "Every", "Trigger label", "Event topic", "Payload filter", "Stop condition". Fields: "Trigger kind", "If a firing was missed", "If over the run limit".
- Buttons: "Create schedule" (disabled when Every=0), "Add trigger", "Disable trigger: Deploys", "Delete trigger: Deploys".
- Texts: "Schedule created: Weekdays at 08:30.", errors in `[role="alert"]` containing "event topic" and "not key=value".
- Selectors: `section[aria-label="Responsibilities"]`, `.bs-trigger-card` x2.
- Handoffs: `byLabel` "Handoff keyword", "Handoff instruction", select "When" and select "Loop guard" (options ["1","2","3"]), buttons "Add handoff" and "Delete handoff to Relay", and `.bs-handoff-row` with "On keyword “needs-review” → hand off to Relay".
- Spies: `vi.spyOn(c, "createCustomSchedule" | "saveBotHandoffs")`.

Playground (278-318):
- `.bs-playground`. A checkbox in a label with the text "Dry run (read-only, no writes)" is checked by default. Buttons "Run test" (disabled until a prompt), "Stop", "Running…".
- Fields: "Test prompt" and "Sample event or webhook payload (optional JSON)". An alert contains "not valid JSON".
- `.bs-play-out` contains "On it." and "Dry run". With dry run unticked, `.bs-badge.warn` contains "Live test".
- Spies: `runBotPlayground(id, prompt, {payloadJson, dryRun})` and `stopBotPlayground`. State: `playgroundRunId` and `playgroundRunning`.

Health, runs and dead letters (322-405, 444-495):
- `.bs-circuit[role="alert"]` contains "3 failures in a row."; button "Reset circuit breaker"; text "Scout runs by itself again.".
- `.bs-dlq-row` with the title in `.bd-t`. Texts: "Model alpha timed out", "2 attempts", "Nothing waiting.", "retry outcome unknown". Buttons "Discard", "Retry now", "Retry later".
- Runs table `.bs-runs` has `th` texts `["Status","Trigger","Started","Duration","Steps","Tokens","Trace"]` and a body row containing "deadletter:dlq_alpha". Filter `[role="tablist"][aria-label="Filter runs"]` with button "Failed", then "No runs match this filter.".
- Legacy import: `[aria-label="Import older dead letters"]` contains "Failed runs kept by an older version: 1", has a checkbox and a button, then shows "Imported 1.".
- The KV keys `bot-dlq:v2` and `bot-dlq` are pinned. The tests on the fenced retries reach into the controller's internals via `(c as any).bots.h.runBotTurn` (471).

CSS assertions in v2 (408-442), reading `src/ui/agent.css`:
- 410-414 "has no literal hex colours":
  - Line 412: `expect(css.replace(/--(?:art|orb)-[a-z0-9-]+:\s*#[0-9a-fA-F]{3,8};/g, "").match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();` The only allowed literals are the `--art-*` and `--orb-*` custom properties.
  - 413: `toMatch(/\.todo li\.done \.box \{[^}]*color: var\(--on-accent\)/)`.
- 415-434 "styles every v2 class":
  - Line 425: each class k in the lists at 417-423 must match `new RegExp("\\." + k + "(?![\\w-])[^{}]*\\{")`.
  - The list includes the `ag-*` classes, `md-*`, `diff-*`, `plan-card`, `review-card`, `term-view`, etc.
  - The Bot Studio classes in the list (423) are `bs-studio bs-sidebar bs-main bs-tabs bs-grid bs-card bs-health-strip bs-dlq-row bs-trigger-card bs-playground bs-handoff-row bs-preview-card`. These must each be defined in `agent.css` and not only in `bots/bot-studio.css`.
  - Exact at-rule strings are pinned (426-433): `@media (hover: none), (pointer: coarse) { .ag-list .del { opacity: 1; } }`, `@container bs-studio (max-width: 720px)`, `@media (prefers-reduced-motion: reduce) {\s*.ag-turn-actions`, `:root[data-motion="reduced"] .ag-turn-actions`, `@media (forced-colors: active) {\s*.bs-sidebar`, `.bs-bot:focus-visible`.
- 435-441 "only custom properties the kit defines": every `var(--x)` used in agent.css must be in `../../ui/kit/src/tokens.css` or declared in agent.css itself (line 439-440 `own()`).

## ui-v3-bot-studio.test.tsx (363 lines): "Bot Studio 2.0" Fleet Home, packs, Test Bench, memory, workflow
The `stub` takes a `script` of ModelChunks and `invoke`, and records `caps`. Actions are `[action("notes.create.v1","local"), action("notes.list.v1")]` (19). Helper `open(c,id,tab)` is `openBotStudio` + `show` + `settle` (101-105).

Fleet Home (108-141), tested with `open(c, undefined)`:
- `.bsx-fleet`; stats `[data-stat="Bots"] dd` ("2") and `[data-stat="Circuits open"] dd` ("1").
- `[data-bot=<id>]` buttons (click sets `studioBotId`), `data-circuit="open"` with the text "Circuit open".
- `[data-archetype]` count equals `BOT_ARCHETYPES.length`. The button label is `Add ${a.title}`. After adding, 5 `.bs-tabs [role="tab"]` are shown.

Packs (144-179):
- Button "Export pack" within `panel("overview")`; `[aria-label="Exported pack"]` is a textarea holding JSON with schema `mini.bot-pack/v2`; button "Download scout.bot.json".
- `[aria-label="Pack to import"]`; button "Preview import"; `.bsx-pack-import [role=alert]`.
- `.bsx-plan-row` with `dataset.slug` and `dataset.action` (update/create), containing "files.*" and "notes.*". Button "Apply import (2)". `.bsx-pack-import .bs-ok` contains "1 new, 1 updated".

Test Bench (181-246):
- `.bsx-bench`; select "Fire as" (`label.lbl`); `[aria-label="Test payload"]`; button "Run sandbox test".
- `.bsx-verdict[data-matched]` containing "filtered" / "PR opened". Aria labels "Rendered prompt" (contains "trigger_event"), "Simulated writes", "Answer".
- `.bsx-diff[data-key="cursor"]` (regex `/cursor.*1.*2/`); `.bsx-handoff[data-fire="true"]` containing "Relay"; `.bs-error` absent.
- Test cases: aria labels "Test case name" and "Expect answer contains". Checkbox "Must not write or send anything". Buttons "Save test case", "Run test case: Opened PR", "Delete test case: Opened PR".
- `.bsx-case`; `[aria-label="Assertions"][data-passed]` with `li.ok` and `li.bad`; `.bsx-case .bs-badge.danger` has text exactly "Failed".
- It also asserts nothing real changed: no `actions.invoke` cap call, and the memory and history are unchanged.

Memory inspector (249-269):
- `.bsx-memory`; aria labels "Memory key", "Memory value", "Value of seenPrs"; buttons "Add key", "Edit memory key: seenPrs", "Save value", "Delete memory key: seenPrs"; `[data-key="seenPrs"]`. "Add key" is disabled while the bot runs.

Workflow (272-351):
- `.bs-schedule [aria-label="Next 3 runs"] li time` x3; `.bsx-trigger [aria-label="Next 3 runs"] li` x3; select "Time zone" ("Asia/Kolkata"); button "Create schedule".
- Copy buttons: "Copy agent.bot.trigger.v1 call: Deploys", "Show trigger call: Deploys"; `.bsx-snippet pre`. The clipboard is mocked via `Object.defineProperty(navigator,"clipboard")`.
- Handoffs: aria labels "Handoff output contains", "Handoff result JSON matches", "Handoff prompt template"; button "Add handoff"; `.bs-handoff-row` text contains "output contains “needs-review” and “failing”", "verdict=REQUEST_CHANGES", "custom prompt template"; error "is not path=value".
- Scope picker: `[aria-label="Search apps and actions"]`; group `[aria-label="Notes actions"]` with a checkbox for "notes.create.v1"; "Nothing matches “zzz”"; button "Save bot settings".
- Ledger: `.bsx-ledger-row[data-run="run_1"]`, `[aria-label="Ledger health"]`, `[aria-label="Run ledger"] .bs-ok` ("Dry-run replay ended: done"). Buttons "Replay as dry run" and "Load into Test Bench" (sets `studioTab` to "playground", payload and "Fire as" restored).

### CSS assertion (the "no literal colours" test), v3:354-363, reads `src/ui/bots/bot-studio.css` and `../../ui/kit/src/tokens.css`
```
describe("bot-studio.css", () => {                                   // 354
  const css = readFileSync("src/ui/bots/bot-studio.css", "utf8");   // 355
  const kit = readFileSync("../../ui/kit/src/tokens.css", "utf8");  // 356
  it("has no literal colours and uses only the kit's custom properties", () => {  // 357
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();           // 358
    expect(css).not.toMatch(/\brgba?\(|\bhsla?\(/);                 // 359
    const defined = new Set(kit.match(/--[a-z0-9-]+(?=\s*:)/g));    // 360
    expect([...new Set(css.match(/var\((--[a-z0-9-]+)/g)!.map((v) => v.slice(4)))].filter((v) => !defined.has(v))).toEqual([]);  // 361
```
Consequences for a redesign:
- `bot-studio.css` has zero `#hex`, `rgb()/rgba()`, `hsl()/hsla()`. Named colours and `color-mix()` pass the regexes, as does anything not matching them.
- Every `var(--x)` in it must be declared in the kit's tokens.css. Unlike agent.css, there is no own-declaration escape hatch (line 360-361: `defined` comes from the kit only).
- `css.match(/var\(.../g)!` has a non-null assertion, so the file must contain at least one `var(--...)` or the test throws.
- The `defined` regex `--x(?=\s*:)` only counts declarations in tokens.css, not other kit files.
- `bot-studio.css` is 68 lines.

## bot-mail-ui.test.tsx (230 lines): Studio mail address card and MailView
Mounts `Studio` (BotStudioModal) and `Mail` (`MailView`). It has no `vi.restoreAllMocks`.
- `[aria-label="Mail address"]` card:
  - Contains `<code>` with text exactly `bot:u1/<id>` and a button whose text includes "Copy" (116-118).
  - `<textarea>` with `label[for=box.id]` text "Also accept mail from" (130); button with text exactly "Save" (129).
  - Error text `"alice" is not an address` (133); saved value `botMailAllow` is `["user:alice","bot:u2/helper"]`.
  - Personal workspace: no `code`, text contains "only in a team workspace" (148-149).
- MailView (178-208):
  - `.ag-mail-list li` rows contain the sender "bot:u1/b_helper", "Build", "Replied" (180-183).
  - Third-party mail shows "Waiting for you" and the page shows "1 waiting for you" (198-199). Button with text exactly "Start" inside the row; after that "Waiting for you" is gone (207). The answer asks the owner first (the `op === "ask"` cap prompt contains the reply).
- Non-UI pins in the same file: events (`portal.message.created` handler via `mini.on`), `c.checkMail()`, `c.store.getConversation/listConversations`, `mailOf`, a thread title `"Scout · mail from bot:u1/b_helper"`, and `createMailPort` status/inbox/recheck (219-229).

## How to write a new test in the same style
1. Start with the pragma `// @vitest-environment happy-dom`, and import `render`, `act`, vitest, `Controller`, `useCtl` and `./fake` helpers.
2. Copy `stub()`, `init`, the `beforeEach`/`afterEach` root lifecycle, `setup()`, `Host`, and the DOM helpers (`btn`/`click`/`byLabel`/`type`/`field`/`choose`/`tick`/`panel`/`settle`) from `ui-v3-bot-studio.test.tsx:18-105`.
3. Drive via the controller (`c.openBotStudio(id, tab)`, `c.set({...})`), render the wrapper, `await settle()`, then query by `aria-label`, `role`, `data-*`, `.bs-*/.bsx-*` classes and visible text. Assert persistence through `data.get("conv:<id>")`.
4. New CSS must be written in the existing tests' terms: any new `bot-studio.css` has no literal colours and only kit `--vars`. `agent.css` needs `#hex` only inside `--art-*`/`--orb-*` and must keep the listed v2 classes, at-rule strings and `.bs-bot:focus-visible`.

## Redesign breakage summary
- Renaming any `.bs-*`, `.bsx-*`, `.bot-*`, `.ag-mail-list`, `data-tab/tpl/bot/stat/archetype/run/key/slug/action/matched/fire/circuit/passed` hook breaks these tests.
- Tab labels, template titles, runs-table headers, persona and schedule button texts, and the fixed aria-labels (listed above) are asserted verbatim.
- Class selectors that must stay in `agent.css` for the v2 test at line 423 are `bs-studio bs-sidebar bs-main bs-tabs bs-grid bs-card bs-health-strip bs-dlq-row bs-trigger-card bs-playground bs-handoff-row bs-preview-card`.
