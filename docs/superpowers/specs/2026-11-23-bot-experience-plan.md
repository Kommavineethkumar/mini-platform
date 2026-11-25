# Bot experience plan

Date: 2026-11-23. Builds `2026-11-23-bot-experience-design.md`. Defect numbers (S1, P3, X1 ...) refer to `2026-11-23-bot-experience-audit.md`.

## Rules for every phase

- **Small phases.** Aim for about five files per phase. When a phase below needs more, split it into lettered sub-phases (2a, 2b ...) and finish each one fully before the next. One commit per phase or sub-phase.
- **Verify before moving on.** After each phase run, and fix everything they report:
  - `pnpm --filter @mini-app/agent typecheck` and `pnpm --filter @mini-app/agent test`
  - `pnpm --filter @mini/kit typecheck` and `pnpm --filter @mini/kit test` when the kit changed
  - the typecheck and tests of any other app the phase touched
  - `pnpm lint` (and `pnpm lint --update` only if the lint count fell)
  - Cargo only ever per crate (`cargo test -p <crate>`), never `--workspace`.
- **Test first for behaviour.** New behaviour and every defect fix starts with a failing test in the existing style (happy-dom pragma, real `Controller` over a `mini` stub; copy the DOM helpers the existing bot UI tests use).
- **Verify the audit before trusting it.** Its file:line pointers were not re-checked and nothing was run. Reproduce each defect before fixing it. Record any that do not reproduce.
- **Read before editing, read after.** Re-read a file before each edit and confirm the edit landed. Read files over 500 lines in chunks. In this environment large tool outputs can arrive as dense images that are hard to read: keep reads to about 150 lines and shell output under about 80 lines so they arrive as text.
- **Renames.** When renaming or removing a symbol, search separately for direct references, type references, string literals, dynamic imports, re-exports and tests.
- **Stay off these files** (they have uncommitted work on `main` that this branch does not have): `apps/agent/src/core/compact.ts`, `goal.ts`, `loop.ts`, `prompt.ts`, `resilience.ts`, `stream.ts`, `subagents.ts`, `tools.ts`, `virtual.ts`, `apps/agent/src/ui/run/model.ts`, and the tests `compact.test.ts`, `goal.test.ts`, `harness-v2-core.test.ts`, `harness-eval/goal-plan.ts`, `harness-eval/shared-gate.ts`. In `apps/agent/src/core/types.ts` only add to the bot section; do not reformat or reorder anything.
- **House style.** Kit tokens only; no literal colours in component CSS; opacity and transform only, at 120, 150, 280 or 400 ms; loops stop under Reduce Motion and when hidden; light and dark; narrow and wide; keyboard and visible focus; sentence case; no emoji in interface copy.
- **Cross-owner edits.** Allowed on this branch for `ui/kit` and other apps' bot-facing files; append an entry to `docs/CHANGE_REQUESTS.md` for each (read the file first and match its format). Never change server schemas, migrations, `crates/mini-contract`, or `docs/CONTRACT.md`, `docs/HOST_API.md`, `docs/PORTAL_API.md`; file those as requests.
- **Git.** Commit on the worktree's branch only. Do not push, open a pull request, or touch `main`. Match the commit message style in `git log`.
- **Progress log.** Keep `docs/superpowers/specs/2026-11-23-bot-experience-progress.md` current: per phase, what was done, what was verified and how, what was skipped and why.

## Phase 0: Baseline

1. Copy the audit, design and plan (and the six `audit-*.md` source reports into an `audit-sources/` folder beside them) into `docs/superpowers/specs/`. Commit.
2. Install dependencies. Run the verification commands above and record the baseline in the progress log, including any test that already fails before a line is changed.
3. Read `docs/AGENTS.md`, `CONVENTIONS.md`, `TESTING.md`, `CONTRIBUTING.md` and `docs/CHANGE_REQUESTS.md`.
4. Clean `apps/agent/src/ui/BotStudio.tsx` (about 1416 lines) of dead props, unused exports, unused imports and debug logs. Commit this on its own before any structural change to that file.

Done when: the baseline is recorded and the cleanup commit passes verification.

## Phase 1: Identity data

- `BotIdentity` type and the optional `botIdentity` field on the bot's conversation; limits in `BOT_LIMITS`; validation and clamping beside the existing bot limits.
- One typed list of bot field names, checked against `Conversation` by the compiler; derive `convSummary`, `V2_BOT_FIELDS`, `LIST_FIELDS`, `BOT_SETTINGS`, `WORK_SETTINGS`, `THREAD_SETTINGS` and `BOT_PACK_FIELDS` from it where their meanings allow, and type-check the ones that must differ.
- Create and update paths accept identity (`controllerBots.ts`, the `agent.bot.create.v1` input in `worker.ts`, `manifest.json`, `packages/catalog.json` as needed).
- Packs: export and import carry `botIdentity`; older packs import unchanged; re-import replaces local identity only when the pack carries one. Make pack import atomic (P7).
- Blueprints and archetypes gain default tagline, greeting and starters, kept by the created bot.

Done when: tests show identity survives create, update, list summary, save and reload, export and import; an old pack and a bot with no identity both still work; a compile error results if a bot field is added to `Conversation` but not to the typed list.

## Phase 2: The avatar

- 2a. In `@mini/kit`: `botLook(seed)` (pure, tested for determinism and spread across hues) and `BotAvatar` with the six states and all sizes, built on the existing presence pieces; tokens added to `tokens.css`; Reduce Motion and hidden-frame behaviour tested. Change-request entry.
- 2b. In the Agent app: `botActivity(state, conversation)` returning the six states, with tests for each; one resolver from a bot to its avatar props.
- 2c. Replace the letter-tile avatar at every call site in the Agent app (conversation list, header, panel switcher, mention menu, command palette, inspector, handoff cards, Mail and Work views). Remove the old component and its CSS once nothing uses it.
- 2d. Picture override: resize in the browser, store under its own key registered in `convKeys`, delete with the bot.

Done when: every bot in the Agent app shows the new avatar in the right state; a bot with a glyph or picture still shows its state ring; the colour-pinning tests still pass.

## Phase 3: The bot's chat

- Header with avatar, name, tagline, state line in words, and the one menu.
- Empty chat with large avatar, greeting bubble and starter buttons.
- Avatar and name on the bot's turns; the working row; errors that name the bot; "Message <name>" placeholder.
- Run header says who started the run. Delete wording names the bot. Duplicate bot.
- P9 and P10 where they sit in these files.

Done when: tests show a bot chat is distinguishable from a plain chat at each point of a conversation, and a plain chat is unchanged.

## Phase 4: Creating a bot and the profile

- One guided create flow with live preview replacing `NewBotSheet` and `NewBotPane`; only the name required.
- The preview reuses the real empty-chat component.
- Archetype add asks before replacing a bot with the same title.
- Bot profile sheet, opened from the avatar or name anywhere.

Done when: a bot can be created from a template or blank with keyboard only; the preview matches the chat that opens after creating; the old create components are gone and nothing references them.

## Phase 5: Bots home

- The Bots page: roster with live state, status line and last-message preview, in the order the design gives; templates row; empty state with a create action.
- Conversation-list empty state gains the create action; Mail and Work entry points stop hiding.
- P6 (paused bot labelled "Healthy").

Done when: tests cover ordering, each status line, and the empty state.

## Phase 6: Bot Studio

- 6a. Tabs become Profile, Behaviour, Automation, Test, Activity; Profile edits identity with the live preview. Update the tests that pin the old labels.
- 6b. Advanced settings behind disclosures; the plain-words glossary applied.
- 6c. One saving model across tabs (S6, S9).
- 6d. Studio defects: S1, S2, S3, S4, S5, S7, S8.
- 6e. Panel defects: P1, P2, P3, P4, P5, P8, and the accessibility items.

Done when: each fixed defect has a test that failed before the fix; no capability the Studio had is missing; failures show as errors, not as empty lists.

## Phase 7: Other apps

- `agent.bots.list.v1` returns look and tagline.
- Avatars in the Recipes, Voice and Teamboard pickers.
- Portal team bots and Network use `BotAvatar` seeded from the address.
- Builder pack template and parser carry `botIdentity`; simulator shows the avatar; X2; verify X3 and fix if real.
- Voice X1. Shell palette avatar if small.
- Change requests filed: Portal team-bot identity columns; `WidgetItem` avatar; anything else found.
- Add `bot.e2e.mjs` to the e2e gate list if it passes.

Done when: the same bot shows the same avatar in every app that lists it, and each touched app passes its own typecheck and tests.

## Phase 8: Prove it

1. Full verification: every command in the rules above, then `tools/gate.sh --fast`.
2. Build the binary and run what can be run: `tools/gate.sh --e2e --binary target/debug/mini`, `node tools/shell-shots.mjs target/debug/mini` for light and dark screenshots, `node tools/ui-audit.mjs`, `node tools/frames-check.mjs`. Read each tool before running it; if one cannot run here, say exactly why in the progress log instead of claiming it passed.
3. Look at the screenshots of the bot screens in light and dark, narrow and wide. Fix what looks wrong.
4. Walk each journey by keyboard only, and with Reduce Motion on.
5. Finish the progress log: what was built, what was verified and how, what was not verified, defects that did not reproduce, change requests filed, and the follow-ups.

Done when: the final report can state, for each goal in the design, the evidence that it is met, and names plainly anything that is not.
