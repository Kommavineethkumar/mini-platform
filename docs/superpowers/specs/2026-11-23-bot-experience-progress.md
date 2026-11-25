# Bot experience: progress log

Branch `t3/bot-experience-build`, worktree `/Users/vineeth-14679/.t3/worktrees/mini-platform/t3-c9af7dde-0748577617cd973d`.
Companions: `2026-11-23-bot-experience-design.md`, `-plan.md`, `-audit.md`, and `audit-sources/`.

Each phase lists what was done, what was verified and how, and what was skipped and why. A check is written as passing
only when it was run here and seen to pass.

## Phase 0: Baseline (done)

**Done**
- Copied the audit, design and plan, and the six source reports (`audit-sources/`), into `docs/superpowers/specs/`.
- `pnpm install --frozen-lockfile` (pnpm 10.28.0). `pnpm build` passes.
- Read `docs/AGENTS.md`, `docs/dev/CONVENTIONS.md`, `docs/dev/TESTING.md`, `docs/CHANGE_REQUESTS.md`.
- Cleaned `apps/agent/src/ui/BotStudio.tsx` before any structural change:
  - removed `BotHeader`, a wrapper nothing but one test used (the test now renders `BotPresence`);
  - `BotPresence` takes the controller always (its only caller always passed it), so the branch for "no controller" went;
  - removed the `onClose` prop of `BotStudioModal` (no caller passed it) and the `editing` prop of `BotFields` (same);
  - `PlaygroundTab.onChanged` is required (always passed); `BotStudioShell` is no longer exported (only used in the file).
  - `tsc --noUnusedLocals --noUnusedParameters` reports nothing for the file; it has no debug logs.

**Baseline, before any product change**

| Check | Command | Result |
| --- | --- | --- |
| Typecheck, kit | `pnpm --filter @mini/kit typecheck` | pass |
| Typecheck, Agent | `pnpm --filter @mini-app/agent typecheck` | pass |
| Tests, kit | `pnpm --filter @mini/kit test` | 18 files, 278 tests pass |
| Tests, Agent | `pnpm --filter @mini-app/agent test` | 115 files pass, 2 skipped; 1922 tests pass, 5 skipped |
| Lint ratchet | `pnpm lint` | ok: biome 12376 diagnostics in 75 rules; clippy 98 in 40 lints |
| Build | `pnpm build` | pass, 25 packages in the catalog |

No test fails at the baseline.

**Things to know about this machine**
- `pnpm lint` runs clippy, which needs `cargo` on `PATH` (`$HOME/.cargo/bin`) and `ui/shell/dist` to exist, because
  `mini-host` embeds it. On a fresh checkout it fails with a `mini-host` compile error until `pnpm build:ui` has run.
- `pnpm build` rewrites the tracked `packages/catalog.json` (the committed copy is behind the sources: Agent 1.8.0 there,
  1.9.0 in the manifest). I restore it after each build and do not commit it, so this branch does not carry a rebuild of
  every package. It is listed as a follow-up.

**Not run yet**: `tools/gate.sh`, the e2e scripts and the screenshots. They belong to Phase 8.

**After the cleanup**: Agent typecheck passes; the five Bot Studio test files (178 tests) pass.

## Phase 1: Identity data (done)

| Sub-phase | Commit | What |
| --- | --- | --- |
| 1a | `03c61f4a` | `BotIdentity` and `BotLook` types, the optional `botIdentity` on `Conversation` and `ConversationSummary`; limits in `BOT_LIMITS` (tagline 80, about 400, greeting 600, four starters of 120, seed 64, one grapheme for the glyph); `parseBotIdentity` (refuses, names the part) and `clampBotIdentity` (cuts, for stored data). |
| 1b | `a73563dd` | `core/bot-fields.ts`: one table of every `bot*` field and where it goes (Studio, pack, thread, task, list, clearable). The six hand-copied lists (`V2_BOT_FIELDS`, `BOT_SETTINGS`, `WORK_SETTINGS`, `THREAD_SETTINGS`, `BOT_PACK_FIELDS`, and the bot part of the list summary) are read from it. |
| 1c | `c1c578d0` | Identity saved when a bot is made and from Bot Studio, replaced whole, cleared when empty, kept over a run's older copy, and its tagline and look shown in the chat list. |
| 1d | `c4e092a4` | Packs export identity without the picture; import gives it to a new bot and replaces an existing bot's only when the pack carries one; a picture the bot already has stays. Both import paths (Bot Studio and the worker action) write through one function, `applyImportedBot`. |
| 1e | `25a59772` | Every blueprint and archetype has a tagline, first words and starters, and the bot made from one keeps them. |
| 1f | `08d81a0d` | `agent.bot.create.v1` takes an identity (never a picture); `agent.bots.list.v1` returns the tagline and finds a bot by it. `manifest.json` updated. |
| 1g | `0469305a`, `8272029c` | Pack import is all or nothing (audit P7): `core/bot-import.ts` undoes the bots already written when one cannot be, and says which bot stopped it. Bot Studio draws a fresh plan after a failed import. |

**Decisions the design left open**
- Limits as listed above. A glyph is one grapheme (`Intl.Segmenter`, with a code-point fallback), so one emoji made of several code points counts as one.
- A stored identity that is too long is cut when read, never refused, so an old or hand-edited record still opens. A new one over a limit is refused with the part named.
- The table marks each field's uses by hand rather than deriving them, because the lists genuinely differ (a thread never takes triggers; a pack never takes mail rules). What the compiler checks is that no `bot*` field of `Conversation` is missing from the table: `satisfies Record<BotField, BotFieldUse>` fails to compile if one is added without an entry.
- A pack never carries the picture, and an action can never set one: the picture is stored under the bot's own key (Phase 2d), so a `picture: true` from outside would point at nothing.

**Verified**
- Typecheck, Agent: pass.
- Tests, Agent: 121 files pass, 2 skipped; 1990 tests pass, 5 skipped (68 more than the baseline, all new).
  New files: `bot-identity`, `bot-fields`, `bot-identity-save`, `bot-identity-pack`, `bot-identity-defaults`, `bot-import-atomic`; added cases in `worker`, `bot-engine-v3`, `ui-v3-bot-studio`, `ui-v2-bot-studio`, `ui-polish`.
- Each new test was run and seen to fail before the code that makes it pass was written.
- Lint ratchet: ok (biome 12374, clippy 98). The baseline's `noNonNullAssertion` went from 7577 to 7575 and was updated, as the plan allows when a count falls.

**Not done, and why**
- `packages/catalog.json` is not updated: it is rewritten by `pnpm build` for every package and the committed copy was already behind before this work. The Agent's manifest did change (the create input and the import plan), so the catalog needs a rebuild at merge. Follow-up.
- The "compile error when a field is missing from the table" is enforced by the type, not by a test that tries to compile a broken file. I checked it by hand while adding `botIdentity` (the typecheck failed until the table had the entry).

## Phase 2: The avatar (done)

| Sub-phase | Commit | What |
| --- | --- | --- |
| 2a | `89700a55`, `de35ec41`, `fa6dc430` | Kit: `botLook(seed, hue?)` (pure, same seed gives the same orb) and `BotAvatar` (seed, hue, glyph, picture, state, size, label). Six states told apart by shape as well as colour: idle, thinking, working, needs-you, trouble, paused. Sizes from 16 px to 96 px; at 24 px and under it draws flat. Loops stop under Reduce Motion and in a hidden frame. |
| 2b | `75d50bbf` | Agent: `botActivity(view, bot)` gives one of the six states from the bot's runs, health and triggers, and `botAvatarOf(view, bot)` is the one resolver from a bot to what its avatar draws. The boolean `botWorking` is gone. |
| 2c | `b00a2b9a`, `76ff516a`, `83986d15` | The avatar at every place the Agent app names a bot: chat list, header, panel switcher, Bot Studio, the new-bot preview, command palette, @ mention menu, Mail, Work, hand-off cards, the Inspector's Bot tab. The letter tile and its CSS are removed. A new bot is saved with the face its preview showed. |
| 2d | `5b4bd974` | A bot's own picture: cut to the middle square and made small in the browser (192 px, at most 64 KiB, WebP then JPEG), kept under its own key `bot-pic:<id>` which is in `convKeys`, so it is deleted with the bot. The record only carries `look.picture: true`. |

**Decisions the design left open**
- The picture is 192 px a side (the largest avatar, 96 px, at two pixels to the point) and at most 64 KiB. If the first encoding is heavier, it steps down (JPEG, then 128 px, then 96 px) and refuses the file only when the last step is still too heavy.
- Saving order is: write the picture, then mark the record. If the record cannot be marked (the bot is in the middle of a run, or was deleted), the key is put back as it was. Clearing is the other way round: unmark, then delete.
- A view reads a picture only for a listed bot whose record says it has one, once, and again when the view comes back into sight (for a picture changed in another view). A stored value that is not a small image data URL is not drawn.
- Setting a picture while the bot is running fails with the same message as any other Bot Studio edit made during a run.
- The avatar's loops are written inside `:where()` so the Reduce Motion and hidden-frame stops win by weight; no new `!important` was added.

**Verified**
- Typecheck: Agent pass, kit pass.
- Tests, Agent: 124 files pass, 2 skipped; 2032 tests pass, 5 skipped. New files: `bot-activity` (22), `bot-face-sites` (7), `bot-picture` (18); changed cases in `bot-ui`, `ui-wave2`, `work-view`, `ui-polish`.
- Tests, kit: 19 files, 308 tests pass, of which `botAvatar.test.tsx` is 30.
- Each new test was run and seen to fail before the code that makes it pass was written.
- Lint ratchet: ok (biome 12368, clippy 98). The baseline fell by three when the letter tile went and was updated.
- Seen in a real Chrome (not only in tests): the six states at every size in light and dark (`shots/2a-avatar-sheet.png`), and that the loops stop under Reduce Motion and when the frame is hidden.

**Not done, and why**
- There is no button yet that sets or clears a picture. `setBotPicture` and `clearBotPicture` exist on the controller and are tested; the control arrives with the profile editor (Phases 4 and 6).
- The picture path was tested with a stubbed `createImageBitmap` and `OffscreenCanvas` (happy-dom has neither). Real decoding and encoding in a browser is not yet checked; it is on the Phase 8 list.
- Other apps still draw bots their old way; that is Phase 7.

## Phase 3: The bot's chat (done)

| Sub-phase | Commit | What |
| --- | --- | --- |
| 3a | `2019aaed` | Words for a bot: `botStanding(view, bot)` gives the state with its reason (the avatar's state now reads from it, so the two cannot disagree), `botStateLine` turns it into a line ("Working: Search the web", "Needs your answer", "Paused: its triggers are off", "Stopped after repeated failures"), and `runStartedBy(run, ctx)` says who started a run. |
| 3b | `93da528e` | Duplicate a bot: a second bot with the same settings and face (picture too) under a name of its own ("Scout copy", "Scout copy 2"), with an empty chat, no memory, triggers switched off under new ids. An exported pack no longer carries a trigger's last fire id. |
| 3c | `ca3e4aae`, `8dfc4fa8`, `a4c89eb4` | The header: avatar in its live state, name, tagline (or role), the state line, and one menu (Edit profile, Open Bot Studio, Duplicate, Export, Delete). The three old header buttons are gone. Delete asks about the bot by name and lists what goes with it; the chat list's Delete uses the same confirmation. Kit `Dialog` gained `alert` (logged in `docs/CHANGE_REQUESTS.md`). |
| 3d | `b95b9cce` | The thread: an empty bot chat opens with a large avatar, name, tagline, the greeting as a bubble and the starters as buttons that send; the bot's turns carry its avatar and name; the working row is the avatar in its live state with what it is doing; a failed run names the bot; the composer says "Message {name}". A plain chat is unchanged, with tests that say so. |
| 3e | `13b7d540` | The run page says who started the run (you, another app, a trigger by its name, a hand-off by the bot's name) and shows the bot it belongs to. P10: the activity list no longer shows another run's events when an answer arrives late. P9: the Mail address Copy button goes back to rest, and says so when copying failed. |
| 3f | `ecfb9fcd`, `8a61cde1`, `e93a87af` | Second addendum, item F. A read-only finding on what a bot's run can start elsewhere (`2026-11-23-bot-experience-started-work-finding.md`), then the build: a "Working on" strip under the header listing each piece (what, who, state in words, how long) that opens its run; ended pieces fold into a count; the bot reads as working, with "N tasks running", while handed-over work is going; a sub-task card says Lost, not Working, once the run that started it is gone; an opened piece leads back to the bot (or run) that began it, and its Open chat opens the chat the work belongs to. |

Also committed in this phase: the two addenda (`f7f48057` parity, `61d9cc89` OpenBot), copied beside the design.

**Decisions the design left open**
- A copy's name counts up from "{name} copy"; the name is cut to fit the title limit before the suffix is added.
- Deleting from the header and from the chat list is one component (`DeleteConfirm`); a bot is always asked about, a plain chat keeps its two checkboxes.
- The greeting and starters come from the bot's identity. With neither, the empty chat still shows the avatar, name and tagline, and nothing else is invented.
- A run's starter is read from `triggerSource` and `origin` only. A source the app does not know is shown as it is ("Started by something-new") and is never called the person's.
- A piece of started work is called running only when the records prove it: the step that began it is open and the run that started it is live (a chat of this view is running it, or its owner reported within the 30 second owner timeout). Otherwise it is "Lost", in those words. The engine never corrects a dead child's record, so the record alone is not believed.
- Work handed to other bots is read from the run list when a bot's chat opens and every five seconds while a piece is going; nothing polls while everything is at rest.
- The strip shows the newest eight ended pieces and counts the rest.

**Verified**
- Typecheck: Agent pass, kit pass. Tests: Agent 132 files pass, 2 skipped; 2136 tests pass, 5 skipped. Kit 19 files, 309 tests pass. Each new test was run and seen to fail before the code that makes it pass was written. Lint ratchet: ok (biome 12364, clippy 98); the baseline fell by four in this phase.
- New test files: `bot-chat-words`, `bot-duplicate`, `bot-header`, `bot-thread`, `bot-run-header`, `bot-started`, `bot-started-load`, `bot-working`.

**Not done, and why**
- Not looked at in a real browser yet: every check in this phase is a DOM test. Screens are checked in Phase 8.
- Item F's gaps that need an engine edit are not built and nothing fakes them (they are listed in the finding with the exact change each needs): a sub-task has no saved conversation of its own, so it opens as a run trace, not a chat; a background helper has no title or starter recorded, so it is named "Background helper"; a task assigned to another bot leaves no link back; work a bot's trigger started in the worker is seen only once its run is saved.
- "Edit profile" in the header menu opens Bot settings for now; the profile sheet is Phase 4.

## Phase 4: Creating a bot and the profile (done)

| Sub-phase | Commit | What |
| --- | --- | --- |
| 4a | `8cf71154` | The draft behind the create flow: one form state that a template, the person's typing and a drafted description all write to. What the person typed survives a template change. It gives the bot as it will look before it exists, and what creating it writes. |
| 4b | `4963bd4b` | Drafting: one model call turns a description into the form's fields, and a role or goal into instructions. The reply is read as data and held to the same limits as typed input. Every failure is one sentence, with nothing changed. |
| 4c | `3d3d15af`, `b4f13489` | The create flow: one guided way to make a bot (Start, Identity, Behaviour, First words) with the bot's real empty chat beside it as the preview. Only the name is required. A ready-made bot whose name is taken asks first (Replace it, Keep both, Cancel). The chat list, the Studio and the Fleet all open this one flow. `NewBotSheet`, `NewBotPane`, their CSS and the blueprint helpers only they used are gone; nothing references them. |
| 4d | `d8a35808`, `359336b0`, `b3219f2f` | The profile: who a bot is, what it may do, what makes it run and how it is doing, each as plain lines read from the bot's own records. A sheet the controller opens on any bot, with Chat, Edit and Open Bot Studio. The avatar and name in the header, in an empty chat's introduction and beside the bot's turns are one button that opens it. |

**Decisions the design left open**
- A second "Draft it" keeps what the person typed and fills only the rest; "Replace what I typed too" is a separate, explicit choice. Proposed instructions are shown first and change the field only on Keep.
- A picture chosen while creating is written after the bot exists. If it cannot be kept, the bot is still made with its drawn face and a message says the picture was not kept.
- "Keep both" names the new bot by counting up from the template's title ("Scout 2", "Scout 3"), cut to fit the title limit.
- The profile lists routines only for the bot whose chat is open, because that is the only bot Recipes lists them for. A profile opened on another bot shows its triggers alone rather than borrow the open chat's routines.
- A trigger and a routine that read the same are said once.
- Edit, from a profile, opens that bot's settings in that bot's own chat (the chat is opened first when it is another bot). If the bot is gone by then, nothing opens and nothing is left waiting to open later.
- Where a bot does not exist yet (the create flow's preview) its avatar and name are not a button: there is no profile to open.

**Verified**
- Typecheck: Agent pass. Tests: Agent 139 files pass, 2 skipped; 2252 tests pass, 5 skipped. Each new test was run and seen to fail before the code that makes it pass was written. Lint ratchet: ok (biome 12355, clippy 98); the baseline fell by nine in this phase.
- The kit was not touched in this phase, so its tests were not re-run and `docs/CHANGE_REQUESTS.md` has no new entry.
- New test files: `bot-draft`, `bot-drafting`, `bot-draft-call`, `bot-create`, `bot-profile`, `bot-profile-sheet`, `bot-profile-open`. Older tests that asserted the old New-bot sheet (`ui-polish`, `ui-wave2`, `ui-v2-bot-studio`, `ui-v3-bot-studio`, `bot-ui`) now go through the create flow.
- One unrelated test failed once: `admission-fencing.test.ts`, "an evicted dead letter whose eviction fence was moved out still reads as landed", took 5.3 seconds in one whole-suite run (the limit is 5). It passed alone and in the next whole-suite run. It is not in code this branch changed; it is noted here, not fixed.

**Not done, and why**
- Not looked at in a real browser: keyboard-only creation and the preview matching the chat are checked by DOM tests (arrow keys across templates, the step tabs, the same `BotWelcome` component in both places), not by hand. Phase 8.
- The profile opens from the header, the empty chat and the bot's turns. It does not open from rows that already do something else when chosen (the chat list, the Studio's bot list, the Fleet, the command palette, a "Working on" piece): a button inside a button is not valid, and each row keeps its own action. The design says "anywhere"; whether those rows should gain a separate way in is the owner's call.
- A bot's "about" paragraph is shown on the profile when it has one, but nothing in the app sets it yet. It arrives with the Profile tab in Phase 6.
- "Edit profile" (header menu) and the profile's Edit still open Bot settings. The Profile tab with a live preview is Phase 6.

## Phase 5: Bots home (done)

| Sub-phase | Commit | What |
|---|---|---|
| 5a | `b8cbcd4e` | The roster in words, with no screen: one card per bot (the state its avatar draws, a status line, the last thing it said, when it was last active) and the order the cards come in. |
| (fix) | `75410768` | Found while building 5b: the 24 classes the create flow (4c) names had no rule in any stylesheet, so the flow drew as bare, unstyled controls. They now have rules made of kit tokens, and a test holds every class a bot screen names to a rule. |
| 5b | `722c89b3` | The Bots page. A header button that is there before any bot exists. With no bot: what a bot is in one sentence, New bot, and the templates. With bots: a card each (avatar in its live state, name, line, what it is doing, the last thing it said), the ones that need the person first; a card opens that bot's chat. Templates stay under the cards. |
| 5c | `b73bd045` | Mail and Work are in the header before a bot exists, and their empty pages say what they are for and offer New bot. The chat list's empty Bots filter offers New bot beside the way back to all chats. |
| 5d | `6db0ab75` | Audit P6: in the Fleet, a bot whose triggers are all switched off reads Paused, not Healthy. A bot with no trigger is On demand and is no longer counted as running by itself. |
| 5e | `ea8995af` | Parity addendum item D: "Your bots" on the screen with no chat open. Each bot's avatar in its live state with its name, the most recently active first; choosing one opens its chat. |

**Decisions the design left open**
- A card's status line says one thing, in this order: what the bot needs from the person, what it is working on, what is wrong, then "Next run ..." when a schedule that is switched on has a next time, then "Last active ...", then "No runs yet".
- "Last active" is the later of the bot's last run and the last message in its chat. Editing a bot's settings does not count as activity.
- The last thing a bot said is its own last words only (not the person's message, not a tool's output), on one line, cut to 140 characters.
- The roster's order: needs the person, working, in trouble, the rest, bots put away last; within a group the most recently active first, and a bot nothing has happened to after those, newest made first.
- The Bots page reads every bot's stored record again when a bot is made, changed or removed. If that read fails the page says so and offers Try again; it never shows "No bots yet" for a list it could not read. If a later read fails, the cards already shown stay, under a line saying they may be out of date.
- The row on the empty chat screen shows six bots, then one more chip, "All N bots", which opens the Bots page. Bots put away are left out of the row (they are still on the Bots page). The row uses a different order from the Bots page on purpose: the addendum asks for most recently active first there.
- If the list of bots cannot be read, the empty chat screen shows no row and no error. The Bots page is where that failure is said.
- The Fleet's counts now have On demand as its own count, so every bot is in exactly one of Running by themselves, On demand and Paused.

**Verified**
- Typecheck: Agent pass. Tests: Agent 145 files pass, 2 skipped; 2316 tests pass, 5 skipped. Each new test was run and seen to fail before the code that makes it pass was written. Lint ratchet: ok (biome 12352, clippy 98); the baseline fell by three in this phase.
- The plan's "done when" for this phase (tests cover ordering, each status line, and the empty state): ordering and every status line in `bot-roster`; the empty state, the cards and opening a chat in `bot-home`.
- The kit was not touched in this phase, so its tests were not re-run and `docs/CHANGE_REQUESTS.md` has no new entry.
- New test files: `bot-roster`, `bot-styles`, `bot-home`, `bot-entry`, `bot-fleet`, `bot-hero`.

**Not done, and why**
- Not looked at in a real browser. The create flow's layout fix (`75410768`) in particular is checked only by a test that every class has a rule made of tokens; whether the form and its preview look right side by side has not been seen. Phase 8.
- The create flow was committed in Phase 4 without styles and the Phase 4 entry above did not say so, because it was not known then. No DOM test could have caught it: the test environment does not apply stylesheets.
- The Bots page does not refresh while it is open and nothing changes in the chat list: a bot's "Next run" time is worked out when the page is drawn, so a page left open past that time shows it until something else redraws the page.
- Parity addendum item E (many chats per bot) is an assessment, not a build; it is written in Phase 8 with the final report.

## Phase 6: Bot Studio (done)

Written after Phase 7 because the two ran side by side; the commits are in order in `git log`.

| Sub-phase | Commit | What |
|---|---|---|
| 6a | `111d3847` | Five tabs named for what a person is looking for: Profile, Behaviour, Automation, Test, Activity. Activity puts runs first, then health, undelivered runs and what the bot keeps between runs, with an alert above them for a bot that stopped itself. |
| 6a | `ade133ba` | A new bot's draft and an existing bot's profile share one shape, one set of limits and one way to become a record. The controller saves a bot's name and identity in one write. |
| 6a | `9a27b0cd` | The identity fields (name, tagline, about, avatar) and first words (greeting, starters) are one pair of stateless field groups. The create flow draws them and gains the About text. |
| 6a | `ac4a9257` | The Profile tab: those same fields with the bot's empty chat beside them, following every keystroke. Nothing is written until Save. |
| 6b | `cb3f0ea4` | Plain words and one "Advanced" disclosure. Fallback model, check-in model, thinking, the four limits and the apps a bot may use sit behind it on Behaviour; event, webhook, check-in and mention triggers and handoffs sit behind it on Automation. It opens by itself when something inside is set and says so when closed. |
| 6c | `4427675f` | One saving model on Profile, Behaviour and Automation: changes are held until Save, Discard puts them back, a mark on the tab says which tabs hold unsaved changes, and Save reads the bot again first so a setting changed elsewhere is kept (defects S6 and S9). |
| 6d | `682016df` | S1: a retry that fails again says so with the reason instead of "Retried". S2: a schedule waiting for approval says so instead of "Schedule created". S4: a time zone Mini does not know is refused at the field. |
| 6d | `32ce9da9` | S3: undelivered runs, saved state and held keys say "could not load" with the reason and a Retry when the read fails. |
| 6d | `f1071cb6` | S5: discarding an undelivered run and clearing what a bot keeps ask first, naming the thing. S7: a fallback or check-in model that is no longer in the list is shown, labelled and marked instead of hidden. S8: "Release hold" says which boxes are still unticked. |
| 6e | `7cb55bfb` | P1: deleting a memory key or a test case asks first. P4: a test case that fails to save keeps its name and says why. P5: a pass or fail badge goes away when the case is edited. |
| 6e | `abbdb296` | P2: a panel that cannot read its data says so with a Retry instead of "No bots yet" or "keeps nothing". P3: an unreadable pack file is reported on the panel. P8: scheduled-run and "may assign work" failures are shown. The accessibility items: labels match what is visible, placeholders are no longer the only label, a disabled button's reason is readable. |
| Parity C | `f25251a6` | The record: a bot's last ten saved versions of who it is and how it behaves, newest first, under a key of its own that is deleted with the bot and size-capped. |
| Parity C | `ccae7dfe` | History on the Profile tab: each kept version with what changed in plain words and a Restore button. |
| (tidy) | `2fd04e5f` | Test assertions rewritten so the lint ratchet counts did not rise. |
| (log) | `04210ada` | Change request for the kit `Select`'s new `invalid` flag. |

**Decisions the design left open**

- One "Advanced" component (`bots/Advanced.tsx`, a native `details`) is used by the Studio and the create flow. It starts open only when something inside differs from the default, and then keeps the person's own open or close for as long as the tab is on screen.
- The saving model is two small hooks (`bots/useDraft.ts`, `bots/listDraft.ts`) and one bar (`bots/SaveBar.tsx`). A draft is a patch laid over the bot as it is now, so a field nobody touched is always saved as the bot has it, never as an older copy.
- On Automation the trigger and handoff lists are saved as a whole, so the draft keeps what the person added, changed and removed by item id and applies only that to the freshly read list.
- "Create schedule" and Run / Pause / Resume / Test on a schedule stay immediate. They are actions on Mini's host, not settings, and each already says what happened.
- A version is kept when Save changes who a bot is or how it behaves. A save that changes nothing adds nothing. The first save also keeps the bot as it was before, so there is something to go back to.
- A version holds the name, the identity without the picture, and the behaviour settings. It does not hold the picture, schedules, triggers, handoffs, mail or work rules. Restore says so on the tab.
- Restore is itself a new version that names the one it restored, so it can be undone from the same list.
- Words: "undelivered runs" for dead letters, "stopped after repeated failures" for an open circuit, "what it keeps between runs" for working state, "Tone" for persona, "check-in" for heartbeat, "handoffs in a row" for hops, "usage limit" for token budget. `test/bot-studio-words.test.tsx` walks all five tabs and fails on an engine word.

**Verified**

- Typecheck: Agent clean.
- Tests: Agent 154 files passed, 2 skipped; 2471 tests passed, 5 skipped. Each new test was run and seen to fail for the right reason before the code that makes it pass was written.
- Lint ratchet: ok (biome 12348, clippy 98). The baseline fell from 12352 over this phase and was locked in at each step.
- Every defect in the audit's Studio and panel tables (S1 to S9, P1 to P5, P8) was reproduced by a failing test before its fix.
- New test files: `bot-studio-tabs`, `bot-studio-profile`, `bot-studio-words`, `bot-studio-saving`, `bot-studio-truth`, `bot-panels-confirm`, `bot-panels-truth`, `bot-history`, `bot-history-studio`.

**Not done, and why**

- Not looked at in a real browser. The confirm dialogs, the "Release hold" line, the History list and the tab mark are checked by DOM tests only. Phase 8.
- Leaving with unsaved changes is not guarded. Picking another bot or closing the Studio drops them without asking. The tab mark is the only warning.
- History lists ten versions with no way to see a full version before restoring it; the line says what changed, not the old value.
- A version is kept only by the Studio's Save and by Restore. A change made another way (a pack import, for example) adds nothing by itself. The next Studio save keeps the bot as it stood first, so nothing is lost, but the list does not say where that change came from.
- The History list is read once when a bot's Profile tab is drawn and then follows saves made in this window. A save made in another window shows the next time the Studio is opened on that bot.

## Phase 7: Other apps (done)

| Sub-phase | Commit | What |
|---|---|---|
| 7a | `85579f91` | `agent.bots.list.v1` gives every app what it needs to draw a bot: each bot comes back with its tagline and its look (`look: { seed, hue?, glyph?, picture? }`). The seed is always there (the bot's own, or its id), so two apps can never draw one bot two ways. `picture: true` only says a picture exists; its bytes stay in the Agent. Manifest and catalog entry updated to match. |
| 7a | `9f9d94a7` | Recipes: the bot picker shows the chosen bot's avatar and its tagline. A bot listed by an older Agent, without a look, is drawn from its id. |
| 7a | `7d5bbf31` | Teamboard: the assignee picker shows the chosen bot's avatar on a personal board. Organisation boards list portal members, not this list, so they are in 7b. |
| 7a | `ffdde9f2` | Voice: bots are read from the Agent's bot list (it was the first 100 conversations, filtered afterwards, so an older bot could go missing: audit item X1), with the conversation list as the fallback for an older Agent. The pinned bot's avatar sits beside the target picker. |
| 7b | `93d09cc6` | Portal: team bots and network bots wear the shared avatar in the Team bots section, the Network canvas and the Network side panel. One helper decides the seed (a team bot's id, a network bot's address), so one bot has one face on every Portal screen. A bot that is working shows the working state; nothing else is claimed. |
| 7c | `2e2974a8` | Builder: a bot pack carries the bot's identity (tagline, look, greeting, starters), the template and the visual editor write it, and the parser reads it back and reports what is wrong with it. The parser keeps a valid `mode` and reports a missing or unknown `schema` (audit item X3). The simulator shows the bot's avatar and tagline, and follows each handoff's rule instead of always handing off (audit item X2). |
| 7d | `4e959329`, `2fd04e5f` | Shell: a bot in the search palette is drawn with its own avatar, in the list and in its detail, in the state the list reports (paused, stopped after repeated failures, otherwise idle). The search also matches a bot's tagline. Two words on a bot row now match the Agent's: "Stopped after repeated failures" and "N undelivered". |
| (log) | `9a2dcf9d`, `3c3521eb` | Change requests for the Builder work and for the Dashboard widget item. |

**Decisions the design left open**

- The list returns a look and never a picture. A bot's own picture is stored by the Agent and no other app can read it, so every other app draws the generated face from the seed. Showing the picture elsewhere needs a way to fetch it across apps, which is a host or contract change. It is written up as an open item in `docs/CHANGE_REQUESTS.md`.
- The pickers stay native selects with the chosen bot's avatar beside them. The design asks for a kit listbox with an avatar on every row if the kit has one. It does not, and building one inside three apps would be three copies of a kit component. A kit listbox is noted as a follow-up.
- Portal team bots have no stored identity (no tagline, no look), so their face comes from their id alone. Giving them one needs new columns on the team-bots table and a `docs/PORTAL_API.md` change, which is the integrator's. Filed as an open item.
- The Builder cannot import from the Agent, so the identity limits (tagline 80, about 400, greeting 600, four starters of 120, seed 64, hue 0 to 359, a one-character glyph) are written a second time in `apps/builder/src/core/bot.ts`. Filed as an open item: a shared limits module would remove the copy.
- The Builder's simulator makes no model call, so a keyword rule is checked against the test message rather than a reply. The simulator says which rule fired and why.

**Verified** (run again on 2026-11-24, after all of Phase 7)

- Typecheck clean in every package touched: Recipes, Teamboard, Voice, Portal, Builder, the shell and the kit.
- Tests: Recipes 138 passed, Teamboard 277 passed, Voice 104 passed, Portal 421 passed, Builder 263 passed, shell 2310 passed and 8 skipped, kit 309 passed.
- Each new behaviour had a test that failed first for the right reason (the list's look and tagline, each picker's avatar, the older-Agent fallback, the Portal seed rule, the pack identity round trip, the simulator's handoff rules, the palette's avatar and state).
- Lint ratchet: ok.

**Not done, and why**

- Dashboard widgets do not show a bot's avatar (audit item X4). A widget row carries one named icon and the row type belongs to `sdk/types`. Filed as an open item with the one optional field that would do it.
- A bot's own picture outside the Agent, a kit listbox, and stored identity for Portal team bots: see the decisions above. All three are filed.
- Voice's fallback path (an Agent too old to have the bot list) still reads the first 100 conversations. It is only reached on an older Agent.
- None of the screens in this phase has been looked at in a real browser yet. That is Phase 8.

## Phase 8: Prove it (done, with three tools that could not finish on this machine)

| Sub-phase | Commit | What |
| --- | --- | --- |
| 8a | `acbcb5ef` | The bot end-to-end script passes on the real host and is in the gate list (audit item X5). It walks the four create steps, waits for a reopened chat before handing it an attachment, and follows the recovery flow as the app now words it. |
| 8b | `9fe7c1ac` | `apps/agent/test/e2e/bot-shots.mjs`: a script that walks meeting a bot, creating one, talking to it and every Bot Studio tab on the real host, and takes a picture of each of 19 screens wide and narrow, light and dark (76 pictures). It fails when a screen cannot be reached, the page throws, or something runs off the side. Three faults the pictures showed are fixed in the same commit: the top bar ran past a narrow window once Bots joined it, a narrow Bots page kept two half-width cards, and fields showed beneath the Studio's save bar. |
| 8c | `431bda5d` | The same script walks the Bots page, the create flow, a bot's menu and Bot Studio by keyboard alone, and fails if focus is lost, lands outside an open dialog or has no visible outline. With Reduce Motion on it fails if anything still loops. |

**The full gate** (`tools/gate.sh --e2e --binary <built host>`, run on 2026-11-24)

| Step | Result |
| --- | --- |
| check-case, typecheck, lint | pass |
| cargo test, whole workspace | pass |
| test | 27 packages pass, 2 fail: `apps/sysmon` and `apps/vault`. Both are manifest tests that do not expect the `menubar` placement their manifests have had since `d33bb7c4` (21 November, on `main`). This branch changes nothing under `apps/sysmon`, `apps/vault` or `sdk`. Phase 0's baseline ran only the kit and Agent suites, so they were not seen then. Not fixed here: they are other apps' tests. |
| End-to-end, 24 scripts | 22 pass in the gate, the bot script among them. The other two pass when run as below. |

- `app-release.e2e.mjs` failed in the gate with 52 of 56: Terminal could not be installed from the bundled catalog. The checksums in the committed `packages/catalog.json` do not match packages built from this branch, for all 25 apps, because the kit changes are bundled into every app. After `pnpm build:apps` and a rebuild of the host it passes: 56 of 56, with its 3 known gaps. The repacked catalog is not committed (it rewrites every entry and would collide with `main`'s). **After the merge, run `pnpm build` once so the catalog and the packages agree again.**
- `phone-review.e2e.mjs` was inconclusive in the gate: it looked for its Portal fixture under this worktree's `target`, and the fixture was built in the shared target folder. Pointed at it, 17 of 17.

**Verified**

- Agent: typecheck clean, 2471 tests passed and 5 skipped. Lint ratchet ok (biome 12348, clippy 98; the baseline fell from 12352 over the branch and never rose).
- The bot end-to-end script: three passes in a row on the real host before it joined the gate, and one more inside the gate.
- The screenshot script: four passes (wide and narrow, with and without Reduce Motion). I looked at about a dozen of the 76 pictures, at both sizes and in both themes, which is how the three faults above were found. With motion left on, the Reduce Motion check does catch the avatar's breathing on 8 screens, so it is a real check.
- Every defect fixed on this branch had a test that failed first for the right reason; the ones that did not reproduce are named in their phase's entry.

**Could not be verified, and why**

- `tools/shell-shots.mjs`, `tools/ui-audit.mjs` and `tools/frames-check.mjs` did not run to the end. Headless Chrome 158 on this machine closes itself about 30 seconds after launch, even on a blank page, and these tools keep one browser open for longer. Before the cut: shell-shots passed 39 checks and took 20 pictures in each theme, frames-check passed 45 checks, ui-audit had not started measuring. No check failed in any of them. The bot screenshot script works here only because it opens a new browser for every few screens. They need a run on a machine where Chrome stays open.
- The screens were photographed in a page that frames the Agent the way the shell does, not inside the desktop window. The shell's own palette change (a bot's avatar on a search result) has DOM tests and no picture.
- No screen reader was run. Names, roles and announcements are checked in DOM tests only.
- The liquid look was not photographed; only the default look, light and dark.

**Many chats per bot (parity addendum item E): assessment, nothing built**

Today a bot is one conversation. The conversation's id is the bot's id, and everything hangs off it: the transcript, the composer draft and unsent messages, what the bot keeps between runs, its memory, its run ledger, undelivered runs and held keys, its rate counters, its mail record, its picture and its version history (17 keys, listed in `convKeys` in `apps/agent/src/core/store.ts`). Its schedules carry that id as their chat. Its mail address, handoffs from other bots, the pins in Recipes, Teamboard and Voice, `agent.bots.list.v1` and the trigger action all name a bot by that same id.

- **Smallest honest version: "Start fresh".** Move the current transcript to a kept, read-only list under one new key per kept chat (a transcript can reach 750,000 bytes and the host stores at most 1 MiB per value, so they cannot share a key), cap the list, and empty the chat. The id does not change, so schedules, triggers, mail, handoffs, memory, history and other apps' pins keep working untouched. It is one store function, one controller action, a menu item and a "Past chats" list on the profile. No host or contract change.
- **The full version** (several live chats with one bot at once) means splitting the bot from the conversation: a new bot id, every key above re-keyed, a migration of what is stored, and a decision on what the ids other apps already hold now mean. `agent.bots.list.v1` and the trigger action would change meaning, which is a contract change.
- **Recommendation:** build "Start fresh" as a follow-up, and leave the full version until someone needs two live chats with one bot. This one is the owner's call.

**Open items for the owner or the integrator** (each is written up in `docs/CHANGE_REQUESTS.md`)

- A bot's own picture in other apps: it lives only in the Agent's storage, so Recipes, Teamboard, Voice, the Portal and the palette draw the generated face.
- Portal team bots have no stored identity; giving them one needs columns and a `docs/PORTAL_API.md` change.
- The Builder repeats the Agent's identity limits; a shared module would remove the copy.
- A bot's avatar on Dashboard widget rows needs one optional field on the widget item in `sdk/types`.
- A kit listbox, so the three bot pickers can show an avatar on every row instead of beside a native select.
- The stale `apps/sysmon` and `apps/vault` manifest tests, and the three tools above on a machine where Chrome stays open.

## Finishing pass (24 November)

The owner asked for everything still pending to be checked and done. This section closes the items the Phase 8 entry
left open, in the order they were worked. Where an entry above says "could not be verified", "assessment, nothing
built" or "open", the line here is the current state.

### 1. Up to date with `main` (done)

- `main` (7f22f38b, 13 commits past the base) merged into the branch in `3c41d611`. It brought the Liquid Glass contrast
  work, external agent sessions and the Agent harness reliability work.
- `pnpm build` after the merge, and the repacked `packages/catalog.json` committed in `62778979` (25 packages). The
  earlier reason for leaving it out, a collision with `main`, no longer applied.
- `tools/gate.sh --fast` after the merge: check-case, typecheck, lint and cargo-test passed. The test step failed on one
  test out of 29 packages: `apps/agent/test/bot-work.test.ts`, "renews its claim while the run goes on". The test is
  `main`'s own and unchanged by this branch. It let a run last 40 ms and expected more than two 5 ms renewals, and under
  the gate's parallel load only one timer fired. Fixed in `1d4238d2`: the run now lasts until three renewals have
  landed. Run three times (38 tests each), and seen to fail by timing out when renewal is switched off in
  `work-run.ts`.

### 2. The System Monitor and Vault manifest tests (done)

The tests were the stale side. The contract and both manifests have listed the `menubar` placement since `d33bb7c4`;
only the two tests that pin the placements were left behind. Fixed in `a097163e` (sysmon 62 tests, vault 19 tests).

### 3. The three browser tools that could not finish (done)

- **Cause.** Not a Playwright timeout. This Mac is company-managed, and the installed Google Chrome reads the managed
  `com.google.Chrome` policy, which force-installs security extensions (CrowdStrike Falcon, ManageEngine Browser
  Security Plus). In a headless launch with a fresh profile the extension's native connector cannot reach its agent and
  is restarted about once a second, and about thirty seconds after launch the browser receives SIGTERM from outside
  Chrome. It happens with no page open, and inside and outside the command sandbox.
- **Fix.** Chrome for Testing has its own bundle id, reads no managed policy and stays up. `tools/chrome-path.mjs`
  (with `tools/chrome-path.test.mjs`, 8 tests) picks the browser for every tool: `CHROME` when set, then on macOS a
  Chrome for Testing already on disk (the Mini engine's download, then the Puppeteer and Playwright caches), then the
  installed Chrome. Nothing is downloaded. `tools/shell-shots.mjs`, `tools/ui-audit.mjs`, `tools/frames-check.mjs`,
  `tools/e2e/lib.mjs`, `apps/agent/test/e2e/bot-shots.mjs` and the gate's end-to-end step all use it (`0af70d36`).
  `docs/dev/SETUP.md` and `docs/dev/TESTING.md` say so.
- **Two faults the longer runs exposed in `frames-check`**, both fixed at the source. Its memory measure matched
  process names of the installed Chrome only, so on Chrome for Testing it stopped with "No Chrome processes found"
  (`7b62212f`, frames-rss 12 tests). And when the browser gives the sandboxed Terminal frame a process of its own, the
  frame is outside the page's session, so the check stopped at "Terminal execution context missing"; it now opens a
  session on the frame (`13d1115a`).
- **Results, each tool in one browser session** on Chrome for Testing 157.0.8103.38, against a host built from this
  branch into a private target folder:
  - `ui-audit`: exit 0, no findings, 42 s.
  - `shell-shots`: classic light, classic dark, liquid light, liquid dark: all checks passed in each, 52 files each,
    about 89 s each.
  - `frames-check`: all checks passed.
  - `bot-shots` with Reduce Motion: 76 pictures, passed.
- The short sessions in `bot-shots.mjs` are kept. They cost nothing and let the script also run where the installed
  Chrome is the only browser.

### 4. Every picture looked at, and the Liquid look photographed (done)

- `bot-shots.mjs` takes `LOOK=liquid`: the same walk under Liquid Glass, over a stand-in wallpaper at the shell's
  content tint floor (the least tint the shell ever lets through, so the hardest case for text). File names carry
  `-liquid` (`c2611c88`).
- 152 pictures: 19 steps, wide and narrow, light and dark, Classic and Liquid Glass. All 152 were looked at, by four
  reviewers in parallel with a fifth pass for the narrow Liquid pictures one reviewer could not open, and I opened the
  pictures behind every reported fault before changing anything.
- Faults confirmed and fixed:
  - A small avatar with no mark and no picture was a pale blank disc (the reply chip, at 24 px and below). It is now
    painted in the bot's own colour (`7f640562`, kit 310 tests).
  - In Bot Studio the tab strip and the save bar let scrolled fields show through and collide with them, worst under
    Liquid Glass. They are opaque and cover the sheet's gutter.
  - Text areas in the Studio collapsed to one line and cut their placeholder; they keep their rows.
  - The Mark field cut its placeholder ("A letter or e…"); it is wide enough for it.
  - The picture picker was the browser's unstyled "Choose File"; it is dressed as a kit button.
  - At narrow width with a bot open, the header, fleet list and template gallery took half the window. The gallery
    steps aside while a bot is open (`217a32da`, Agent 2537 tests passed and 5 skipped).
- Retaken after the fixes: 152 pictures, no script failures, and the fixed spots checked enlarged. The final set is in
  `/tmp/mini-bot-shots`.
- Reported and left as it is: disabled primary buttons are pale with white text. That is the kit's disabled style
  across the platform, not the Studio's, and changing it is a kit decision outside this branch.
- Still true: the bot screens are photographed in a page that frames the Agent the way the shell does, not inside the
  desktop window. The shell itself is photographed by `shell-shots` in both looks. No screen reader was run.

### 5. "Start fresh" for a bot (done)

Commits `d78ad93a` (store), `671c7271` (menu, profile list, reader), `d04ef064`, `5d0da046` (faults the real host
showed), `b49c03f1` (pictures).

- What it does. The bot's menu has "Start fresh". It asks first and says what stays. On yes, the transcript is filed
  under the bot's own id and the chat opens empty with the greeting and starters. The id, settings, identity, triggers,
  schedules, memory, mail address, picture and saved versions are untouched (a test compares every one of them before
  and after).
- Where the filed chats are. The profile sheet has a "Past chats" list, newest first. Each one opens read-only (its
  branches too) and deletes behind the same confirmation as the rest. A filed chat is stored under a key of its own, so
  it adds nothing to the live chat's size, summary or file copies. At most 20 are kept; the 21st start is refused until
  one is deleted.
- Deleting the bot deletes every filed chat with its runs and file copies, including when the deletion stops part way
  and is finished later.
- **Decision on a run in flight and queued messages: refuse, change nothing, say why.** Start fresh is refused while a
  run is going, waiting on the person or interrupted, while another window holds the bot's turn, while a message is
  saved to send or failed and waits for a retry, while work is queued for the bot, and while the bot is being deleted.
  The menu shows the reason in words and what to do about it. Nothing is stopped or discarded on the person's behalf.
- Three faults the real host showed that the unit tests had not, each now pinned by a test that failed first:
  1. A finished run left its owner on the record, so every bot that had ever run was refused as "running". The refusal
     now reads the run's status.
  2. A window that closed while a run waited left a queue entry that blocked the bot for good. An entry older than the
     queue's own freshness window (20 s, rewritten by a live window well inside that) no longer counts.
  3. Two overlapping writes of the Tasks queue list could put a finished run's entry back. The controller now writes
     that list one at a time.
- A bot started fresh read "No runs yet" although it had run. The record and its list row now carry `freshAt`, and such
  a bot reads "Ready".
- Ran and passed: Agent typecheck, 2583 tests (5 skipped), build, lint ratchet. The screenshot walk in both looks, 184
  pictures (92 per look, 23 steps), no failures; the three new steps looked at in both looks.

### 6a. A bot's own picture in the other apps (done)

- The Agent answers a new read-only action, `agent.bot.picture.v1`: `{ botId }` in, `{ picture? }` out. The picture is a
  PNG, JPEG, WebP or GIF data URL of at most 64 KB, and is absent when the bot has none. The manifest declares it with no
  side effect. `agent.bots.list.v1` already marks which bots have a picture, so an app asks only for those.
- One shared module reads it, `sdk/types/bot.ts`, exported from `@mini/types`: `botLookOf` for a listed look,
  `botPictureSrc` to accept only a whole image data URL inside the limit, and `readBotPictures` to ask once per bot (24
  at most in one go) without ever rejecting. The Agent's own picture rule in `src/ui/images.ts` now uses the same check
  and the same limit, so there is one definition of what counts as a bot picture.
- Recipes, Team board, Voice and the shell's search palette each dropped their own copy of the look reader and now pass
  the picture to `BotAvatar`. Each draws its list from the seeds first and fills pictures in afterwards. A read that
  fails, or answers something that is not a picture, leaves the generated face; a bot that stops saying it has a picture
  loses the one that was kept. The palette asks once per bot however much is typed and forgets its pictures when it
  closes or the workspace changes.
- Decided: a failed read is not retried until the list is next loaded (in the palette, until it is next opened). No
  host or contract change was needed; the change request is marked done.
- Two faults the full gate showed that the per-package runs had not: the SDK build type-checks its tests more strictly
  than `vitest` does and refused two lines of the new test, and the lint ratchet counted ten new non-null assertions in
  the new tests. Both are fixed in the tests themselves; the ratchet baseline is unchanged.
- Ran and passed: `pnpm build` (catalog repacked, 25 packages), `pnpm typecheck`, `pnpm lint`. Full suites: SDK 1087,
  Agent 2588 (5 skipped), Recipes 143, Team board 283, Voice 108, shell 2332 (8 skipped). The host's `bot_work` tests, 5
  passed, with the Agent installed from the repacked catalog.
- Not checked: nothing was run in a live host, so the pictures have not been seen on screen in the four places. No host
  limit on the size of an action's answer was found, but that search was not exhaustive.
- A slip against the brief: the host's `bot_work` run for 6a was started without `CARGO_TARGET_DIR`, so cargo used the
  shared folder that the `.cargo/config.toml` above the worktrees points at, the main checkout's `target`. It wrote 514
  files under `target/debug/deps`. It did not rewrite `target/debug/mini` (still stamped 01:18:37 on 24 November, before
  the run). Nothing there was deleted or rebuilt afterwards. Every later cargo run in this pass sets `CARGO_TARGET_DIR`
  to the scratch folder's `target`, as items 1 to 5 did.

### 6b. A stored identity for Portal team bots (done)

- Server (`crates/mini-portal`): a team bot stores a `tagline` and an optional `look`. Two columns on `org_bots`, added
  by the named migration `bot_identity`, following the way `orgs.shared_bots` was added (the base table is unchanged and
  a hook adds the columns). Both fields are optional on create and on edit; a value outside the limits is refused with
  `400` and a plain message. A stored look that cannot be read is served as no look. `docs/PORTAL_API.md` states the
  change as additive.
- Portal app (`apps/portal`): the card draws the stored look and shows the tagline under the name; the form edits both;
  "Add to my Agent" hands them over as the new bot's identity. An older server's answer reads as no tagline and no look,
  so the app keeps drawing the face from the bot's id as before.
- Done by two sub-agents working at once on a contract written down first (field names, limits, how a field is cleared,
  refusals). I read both diffs and re-ran every check myself.
- One fault the pictures showed, fixed: at 360 px the cards stack, and each card was taller than its grid row by its own
  padding, so the second card covered the bottom 16 px of the first. The card's height now counts its padding. The fault
  was there before this piece (the height rule is older), and a taller card with a tagline made it visible. A test pins
  it. Measured after the fix: cards at 12 to 239 and 251 to 425, no sideways scroll at 360 or 1100, light and dark.
- Pictures: 12 in `/tmp/mini-bot-shots/portal-team-bot` (cards, the edit form, the new-bot form; 360 and 1100 wide;
  light and dark). They come from a throwaway page that mounts the real card and form with made-up bots; the page was
  removed afterwards. I looked at the narrow light cards and the narrow edit form in both themes, not all 12.
- Where the server differs from the Agent, both stated in the change request: length is counted in Unicode characters,
  not UTF-16 units, and "one character" for the mark is checked by rule because Rust has no grapheme segmenter here.
- Ran and passed: `cargo test -p mini-portal` (613 passed, 0 failed, scratch target folder), `pnpm build` (catalog
  repacked), `pnpm typecheck`, `pnpm lint` (ratchet unchanged: biome 12348, clippy 98). Portal app: 41 files, 443 tests.
- Not checked: the form and card inside a running Portal against a real server; the host's tests against the repacked
  catalog (left for the full gate in item 7). `cargo fmt --check` already fails on files this piece did not touch, and
  the gate does not run it, so nothing was reformatted.
- Left as it was: the limits are now written in three places (Agent, Portal server, Portal app), each naming the Agent's
  file as the source. Item 6c is the shared module for the TypeScript side.

### 6c. One set of identity limits (done)

- `sdk/types/bot.ts` now holds the identity numbers once (`BOT_IDENTITY_LIMITS`) and the rule for a look's mark
  (`firstGrapheme`, `isOneGrapheme`). The Agent, the Builder and the Portal app read them; none keeps its own numbers.
- Went one step past the brief's wording ("numbers"): the one-character rule for the mark was written three times, each a
  little differently, and the Builder's version would have thrown in a runtime without a segmenter. It is one function
  now. The Agent still exports `firstGrapheme` under its old name, so its forms and tests did not change.
- No number or message changed. The 6b entry's sentence about three copies is corrected in the change request.
- Two copies remain and are stated there: the Portal server's three Rust constants, which a new Portal test reads from
  the Rust file and compares (I changed 80 to 81 by hand, saw the test fail, and put it back), and the kit's hue wrap,
  because the kit does not depend on `@mini/types`.
- The Rust check first sat in the Portal's screen test file, where reading a file by URL fails (that file runs with a
  browser stand-in whose `URL` is not Node's). It is in its own plain test file, `botlimits.test.ts`.
- Ran and passed: `pnpm build` (catalog repacked), `pnpm typecheck`, `pnpm lint` (ratchet unchanged). Full suites: SDK
  1091, Agent 2590 (5 skipped), Builder 264, Portal app 445. `cargo test -p mini-portal --test bot_identity`, 5 passed
  (the Rust change is a comment). Not run: the rest of the Rust tests, and nothing in a live host.

### 6d. A bot's face on Dashboard widget rows (done)

- A widget row may carry `avatar: { seed, hue?, glyph? }`. The contract type, the contract document and the host's check
  were done first; then four sub-agents worked at once on the host check's tests, the kit and Dashboard, the Builder,
  and the Agent's three widgets. The shell needed no change.
- What a person sees: on the Agent's Bots, Runs and Needs-you widgets, a row that belongs to a bot shows that bot's face
  where the icon was. A row from an ordinary chat still shows the icon. A sub-task's row shows the face of the bot whose
  chat started it.
- A row marked private loses its face when the widget is redacted, as it loses its icon. That is one new case in the
  shared cases file, so the Rust and TypeScript redaction tests both hold it.
- No picture: a row carries the seed, colour and mark only, never the uploaded image.
- Three things I changed after reading the sub-agents' work: the kit drew a mark of several code points whole where the
  rule is one character as a person sees it (it now cuts to the first); the Dashboard counted a seed's length in UTF-16
  units where the host counts characters (a seed of 64 emoji was dropped; it is kept now); and the Agent's new tests used
  non-null assertions and `any` casts, which the lint ratchet refused (rewritten without them).
- The lint baseline went down by one (`noNonNullAssertion` 7557 to 7556) because a sub-agent removed an older assertion
  on a line it edited. The ratchet fails on an unrecorded improvement too, so `tools/lint-baseline.json` is updated as
  it asks.
- Ran and passed: `pnpm build` (catalog repacked), `pnpm typecheck`, `pnpm lint` (ratchet ok after the baseline update).
  Full suites: SDK 1092, Agent 2596 (5 skipped), Dashboard 278, Builder 271, kit 317, shell 2332 (8 skipped).
  `cargo test -p mini-contract` (78 and 3 passed, 1 ignored) and the host's `bot_work` (5 passed), both with the scratch
  target folder.
- Not checked: no picture was taken of a widget row with a face, so the 16px size against the 15px icon is reasoned from
  the row's 30px minimum height, not seen. Nothing was run in a live host.

### 6e. A kit listbox, and the three bot pickers on it (done)

- `ui/kit` has a new `Listbox`: a field that opens a list whose rows can carry a face and a second line, which a native
  select cannot do. It opens in the same overlay as every menu, so closing, focus return and the "one pop-up at a time"
  rule are the menu's own. Keyboard: arrows, Home, End, type a name, Enter or Space to choose, Escape to leave.
- Recipes, Team board and Voice now use it for picking a bot, so every bot row in the list shows its face (and its own
  picture when it has one), not only the chosen one beside the closed field.
- Written test-first in the kit (14 tests), then three sub-agents moved one picker each, each changing its app's tests
  first. I reviewed each diff and removed one export the Recipes change left unused.
- Pictures: 16 in `/tmp/mini-bot-shots/kit-listbox` (closed and open, 360 and 1100 wide, light and dark, plain and
  Liquid), taken from a throwaway page that is removed again. I looked at them. The field is 30px high, the same as a
  plain select beside it; at 360 wide the open list stays inside the window and long names are cut short.
  My first dark pictures showed white fields. That was the throwaway page (it put `mini` on an inner element, which
  resets the light colours under a dark root; real apps put both on one element), not the control. Re-taken.
- One thing fixed on the way: the menu row's hover rule turns everything in a row white, which would have repainted a
  face's own mark. The rule now leaves a row's leading face alone. My first attempt added a second override on the mark
  instead, and an existing kit test (no rule on the bot face may need an override) refused it, so I narrowed the hover
  rule itself.
- Ran and passed: `pnpm build` (catalog repacked), `pnpm typecheck`, `pnpm lint` (the ratchet fell by three and the
  baseline is updated: `noNonNullAssertion` 7556 to 7554, `useTemplate` 508 to 507). Full suites: kit 332, Recipes 145,
  Team board 283, Voice 108, shell 2332 (8 skipped), Agent 2596 (5 skipped), Dashboard 278, Builder 271, Portal 445.
- Not checked: the three pickers inside their own apps in a browser or a running host. Only the kit control was
  photographed; the apps use it without styles of their own.
- Changed for people using a screen reader: Voice's control was named "Voice target" and is now named by its visible
  caption, "Target". Team board's Assignee keeps the name "Assignee".

### 7. Second merge of `main`, and the final gate (done)

- `main` had moved to `9ab55ace` (the knowledge repository: a Knowledge section in the Portal app, new Portal routes
  and storage). Merged into the branch at `7801f7c4`. One conflict, in `crates/mini-portal/src/store/sqlite.rs`: both
  sides had appended a migration to the same list. Kept `main`'s `knowledge_index` in its place and put this branch's
  `bot_identity` after it. Migrations are applied by name, so a database that already ran either one runs only the
  other. No count or version number needed changing by hand (`SCHEMA_VERSION` is the list's length).
- The three files that merged by themselves were read against both sides: `apps/portal/src/portal.ts` (both sides'
  additions present, none twice), `docs/PORTAL_API.md` (same), `tools/e2e/gate-list.txt` (25 scripts, no duplicate).
- Upgrade path tested, not only a fresh database (`9057947a`): `tests/fixtures/migrate-from/main-knowledge.sql` is a
  database made by `main`'s own code at `9ab55ace` (built from an extract of that commit in the scratch folder), with an
  org, a team bot, and knowledge rows including the full-text index. `tests/migrate_from_main.rs` opens it with the
  merged code and checks: exactly one migration is applied (`bot_identity`), the schema equals a fresh store's, the bot
  and the knowledge rows are kept, full-text search still answers, and opening it again changes nothing. With the
  `bot_identity` migration taken out the test fails, and passes again with it back.
- `pnpm build` repacked the catalog (`99890eb8`).
- Final gate, on `99890eb8`, which contains `main` at `9ab55ace`:
  - `tools/gate.sh --fast`: check-case, typecheck, lint, test, cargo-test all pass; tree clean afterwards.
  - Host built from the same commit (`cargo build -p mini-host --locked`), then `tools/gate.sh --e2e --binary <that
    host>`: check-case, typecheck, lint, test, cargo-test, build, cargo-build, cargo-deny pass, and all 25 end-to-end
    scripts pass; tree clean afterwards. An earlier fast gate on `6fd7f90e` was stopped part-way when `main` moved, so
    it gives no result.
  - Every cargo step of these runs wrote to the scratch target folder (`CARGO_TARGET_DIR`), checked afterwards: no file
    in the main checkout's `target` is newer than 04:21:06.
- A second slip against the brief, found while checking that: during 6d, three `pnpm lint` runs (04:20 to 04:21 on 24
  November) were started without `CARGO_TARGET_DIR`. The lint ratchet runs clippy, and clippy wrote 804 check files
  into the main checkout's `target/debug` (`.fingerprint`, `deps`, `build`, `examples`). No binary was rebuilt:
  `target/debug/mini` is still stamped 01:18:37. Nothing there was deleted or reverted, because that folder is not
  mine to change. The lint baseline written by that `--update` was checked again later with the scratch target and
  passes unchanged.
- After the gate `main` was checked again: still `9ab55ace`, contained in the branch, and a trial merge is clean.
