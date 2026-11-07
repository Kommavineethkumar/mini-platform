# Recipes: maturity research

Date: 2026-11-07. Scope: `apps/recipes` (manifest, `src/`, `test/`). In this codebase a **recipe** is a saved, reusable task: a title and inputs, a list of steps that call other apps' actions, and an optional prompt for Mini's agent. A **routine** is a recipe run on a schedule through the host `schedule` capability. Research and documentation only; no code was changed.

Key: P0 blocks daily use or is a correctness hole. P1 is expected by people who use this category. P2 is delight. Size: S up to 2 days, M up to 2 weeks, L over 2 weeks.

## 1. Current state

### 1.1 What it is

- Manifest `apps/recipes/manifest.json`: category `agent`, roles desktop and server. Views `main` (full-page, pane; default full-page) and `sidebar` (sidebar-panel, pane).
- Actions: `recipes.list.v1` (none), `recipes.run.v1` (local), `recipes.routine.fire.v1` (local, the scheduled entry point), `recipes.routines.list.v1` (none), `recipes.save.v1` (local), `recipes.delete.v1` (destructive; hides built-ins), `recipes.activity.v1` (none; yesterday's digest), `recipes.widget.next.v1` (none; Dashboard widget `next-routines`, refresh 60 s).
- Capabilities: `storage.kv`, `actions.invoke` (run a step's action under the person's rules), `activity.read`, `notify`, `shell.views`, `schedule`. `schedule` is now in `CAPABILITIES` (`crates/mini-contract/src/lib.rs` line 329), so CHANGE_REQUESTS RC2 is closed.
- Settings: `notify` with `toast`, `island` or `none` (default toast). No intents, no palette entries, no hotkeys.

### 1.2 Code map

| Area | Files | What it does today |
| --- | --- | --- |
| Model and rules | `src/core.ts` (604 lines) | `Recipe`, `RecipeInput` (types text, url, choice, path), `RecipeStep`, `ScheduleForm`; `validateRecipe`, `allowed` (action patterns such as `notes.*`), `resolveInputs`, `render` with `{{var}}` and date variables in the routine's timezone |
| Mode gate | `src/core.ts` `mayRun` (line 388) | `read` allows `none` only; `ask` allows `none` and `local`; `full` allows all |
| Execution | `src/worker.ts` (285 lines), `execute` (lines 98 to 170) | Runs steps in order, stops at the first error, appends step results to the prompt, then hands off to the agent (`handoffFor`) or runs `agent.ask.v1` headless |
| Routines | `src/worker.ts` lines 247 to 270, `src/ui/api.ts` `saveRoutine` (line 47) | Routine stored in kv with its inputs and `allow` list. Saved to the host schedule with `schedule.set`; kinds: minutes, hours, daily, weekdays, days, cron |
| History | `src/core.ts` `MAX_HISTORY` (20) | Last 20 runs per recipe or routine, with step outputs trimmed |
| Recipes view | `src/ui/App.tsx` (203 lines), `src/ui/Detail.tsx` (108 lines) | Category filter, search ("Search recipes"), "mine" filter, card keyboard activation (Enter, Space), run form, steps and prompt preview |
| Editor | `src/ui/Editor.tsx` (141 lines) | Title, description, icon radio group, inputs, steps (action picker from installed actions, label, remove) |
| Routine sheet | `src/ui/RoutineSheet.tsx` (145 lines) | Day toggles, time, next-run preview, notify, delete |
| Sidebar | `src/ui/Sidebar.tsx` (50 lines) | Next routines |

### 1.3 Built-in recipes (`BUILTIN`, lines 132 to 233)

| Recipe | Mode | Steps | Suggested schedule |
| --- | --- | --- | --- |
| Summarise this page into a note | ask | None; the prompt reads the page with `browser.read.v1` and saves with `notes.create.v1` | none |
| Daily standup note | ask | `recipes.activity.v1` (yesterday) | weekdays 09:00 |
| Explain the last terminal error | read | Prompt over `terminal.output.v1` | none |
| Review a file | read | Prompt over `editor.read.v1` | none |
| Read later digest | ask | Prompt over bookmarks | Fridays 17:00 |
| Team board standup | ask | `recipes.activity.v1`; prompt reads `teamboard.tasks.list.v1` and saves a note | weekdays 09:30 |

### 1.4 Behaviour that matters

- **Skipped steps keep the run "ok".** `mayRun` returns false for an external step in `ask` mode, so the step is recorded as `skipped` and the run continues. `execute` counts only `error` and `denied` as failures, so the run status stays `ok`. `summarizeRun` prints "N/M steps done" and does not name the skipped step (`core.ts` lines 593 to 604). `core.test.ts` line 105 confirms the gate is deliberate.
- Built-in recipes that call external actions do so through the prompt, where the agent's own rules and approvals apply, so they are not affected. Recipe-defined steps are.
- The mode reaches the agent only as text in the prompt (CHANGE_REQUESTS RC4, open).
- Routines run only while Mini is open: the schedule contract says the host wakes "while Mini runs" (CONTRACT 3.3).
- The agent cannot create or edit a routine. No action exists for it; only the UI (`RoutineSheet`) calls `schedule.set`.
- Each view refresh logs its read actions to Activity (CHANGE_REQUESTS RC5). Recipes already stopped polling and refreshes on `schedule.fired`, focus and visibility.

### 1.4a What already works well

- Apps a recipe uses appear as tiles, and missing ones are offered for install (`core.ts` `Recipe.apps` comment; `parts.tsx` `AppTiles`).
- The routine sheet previews the next runs in the chosen timezone (`nextRuns` in `RoutineSheet.tsx`), so a schedule is checked before it is saved.
- `validateRecipe` rejects malformed recipes on save, so the editor cannot store a recipe the worker cannot run.
- Built-in recipes span browser, terminal, editor, notes and team board, so the empty state is useful.
- A run's result shows step-by-step status, and a routine's last 10 runs stay on its row (`App.tsx` history list).

### 1.5 Tests

About 25 test cases: `test/core.test.ts` (15, including the mode gate and schedule maths), `test/worker.test.ts` (7, including skipped steps and routine fire), `test/widgets.test.ts` (3). There is no UI test for the editor or the routine sheet.

## 2. Mature references

| Product | What makes it feel mature | Source |
| --- | --- | --- |
| Apple Shortcuts (macOS Tahoe) | Automations fire on time (weekdays, sunrise, sunset, time ranges), app launch or quit, device connection, Focus change, file or folder changes, network change, and incoming mail or messages. "Ask Before Running" can be turned off for unattended runs, and "Notify When Run" gives a notice each time. Quick Keys let a shortcut run from Spotlight by name, and a keyboard shortcut can be assigned. The article describes no in-app run history; logs live in Console. | [Shortcuts automation guide for macOS Tahoe](https://macos-tahoe.com/blog/macos-tahoe-shortcuts-automation-guide-2025/) (third-party summary of Apple's features) |
| Raycast (June 2026 release) | Quicklinks with a "Prefer Existing Tabs" option that now covers Chromium and WebKit browsers. Snippets with a {cursor} placeholder that lands more accurately. AppleScript script commands created in the app are now indexed. Hotkey conflicts are flagged in root search and in Shortcuts settings. Commands are unregistered when their extension is disabled. | [Raycast macOS 0.64 changelog](https://www.raycast.com/changelog/macos/0-64) |
| n8n executions | Executions filter by workflow, status (failed, running, success, waiting) and start time. A failed run can be retried with the latest workflow or the original one. A retry resumes from saved state, so completed nodes keep their results. The docs warn that retries can duplicate actions, and a successful run is copied to the editor rather than retried. | [n8n all executions](https://docs.n8n.io/workflows/executions/all-executions) |
| Aside routines | Two kinds: cron (a new standalone task on a schedule) and heartbeat (wakes an existing chat). Overlapping runs are skipped. A routine pauses when its target chat is unavailable. Suggestions come from recurring work, and a draft is reviewed before Activate or Dismiss. Free plans have up to 3 active routines. | [Aside automation help](https://docs.aside.com/help/automation) |

What makes each feel mature, beyond the feature list:

- **Shortcuts.** Triggers are the product. Running unattended is an explicit choice with its own switch, and the notice is optional. Launch paths (Spotlight, keyboard, menu) make a shortcut feel like a command, not a document.
- **Raycast.** Launch speed and conflict handling. Quicklinks and snippets are small, fast and fire from the root search, so a recipe is one keystroke away.
- **n8n.** Failure handling is visible. Filters by status, and retry from the failed node with saved state, turn a broken run into a recoverable one. The warning about duplicate actions shows a mature trust model.
- **Aside.** Review before activation for suggested routines, and explicit limits by plan, so unattended work never surprises the person.

## 3. Original Mini and Aside equivalents

| Capability | Original Mini (README "Harness: skills, memory, routines, MCP"; PARITY H12) | Aside | Mini today |
| --- | --- | --- | --- |
| Scheduled prompts | Every N minutes, or daily on chosen days. Runs appear in activity as "Routine: name". Background runner in `BackgroundRoutines.swift` and `RoutineWakeRuntime.swift`. | Cron and heartbeat routines (see above) | Minutes, hours, daily, weekdays, days or cron; runs only while Mini is open |
| Heartbeat (continue one chat) | Yes; a heartbeat whose chat was deleted pauses | Yes | Not implemented |
| Suggestions | A prompt asked 3 or more times on 2 or more days is offered as a daily routine (README) | Suggests from recurring work; review before activate | Not implemented |
| Agent creates routines | Agent `routines` tool; plugins can suggest them | Routines created from chat appear in settings (changelog 2026-10-16) | UI only |
| Launch from palette or keys | Command palette and plugin actions (README) | Palette searches bookmarks and extensions (changelog 2026-08-14); ASIDE_PARITY adds tabs, chats and history | No palette entry, no hotkey |
| Plugin-provided routines | Plugins can bring routines in `mini` manifest (README, plugins section) | Not documented | Other apps can declare widgets, not routines |

Mini must match: unattended runs, heartbeat, and agent-authored routines. The original also let a plugin bring routines, which has no equivalent here.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | A step skipped by the mode gate leaves the run status "ok" and does not name the skip | A scheduled routine can report success without doing its external step. This is a correctness hole | P0 | S | A run with a skipped step has status `partial` and a summary such as "Skipped search: external steps need Full mode". A worker test covers it | None |
| R2 | Routines run only while Mini is open | Users coming from the original expect a daily 09:00 routine to run with Mini in the background | P1 | L | With Mini hidden (login item or background runner), a daily routine runs within 60 s of its time and logs a `schedule.run` row | Host background mode or login item; CONTRACT 3.3 currently says runs happen while Mini runs |
| R3 | The agent cannot create or edit routines; no heartbeat mode | Original routines tool; Aside creates routines from chat | P1 | M | The agent can call `recipes.routine.create.v1` (local) and the routine appears in the routine sheet. A heartbeat option continues the same chat | Agent app (continue an existing conversation); worker can already call `schedule` |
| R4 | Recipe mode and id are not passed to the agent hand-off | The agent's composer cannot enforce read or ask as a limit (RC4, open) | P1 | S | Hand-off params carry `mode`; the agent composer applies it as a downgrade only | Agent app (RC4) |
| R5 | No launch surface: not in the palette, no per-recipe hotkey, no intent to run a recipe | Raycast and Shortcuts make recipes one action away | P1 | M | Each recipe appears in the palette by title; a recipe with inputs opens its form; a hotkey can be set in the editor | Shell palette and hotkey registration (not in CONTRACT); an intent such as `run.recipe` is not defined (CONTRACT 3.8) |
| R6 | No context inputs (current tab URL, selection, clipboard) | "Summarise this page" delegates the page read to the agent; users expect the input to fill itself | P1 | M | An input can default to "current page"; with it empty, the recipe runs against the focused browser tab | `browser.read.v1` (exists); selection and clipboard need shell reads (CHANGE_REQUESTS SA6 for clipboard) |
| R7 | Editor cannot reorder steps, duplicate a recipe, or export or import | Basic authoring gaps for anyone who builds more than one recipe | P1 | S | Steps move up and down with the keyboard; Duplicate creates "<title> (copy)" with a new id; export and import round-trip through `validateRecipe` | None |
| R8 | No retry from a failed step; history is last 20 runs with no status filter | n8n-style recovery; a long daily run should not start again | P2 | M | A failed run offers "Retry from step N", reusing earlier outputs and logging a new run that links to the old one | None |
| R9 | Notification is app-wide (toast, island or none) | Per-routine control: notify on failure only, or never | P2 | S | Each routine has `always`, `on failure`, or `never`, and the setting is honoured by `recipes.routine.fire.v1` | None |
| R10 | No way to share recipes with the team | Portal roles say members can publish recipes (`perms.ts` ROLE_BLURB), but the app has no export or publish path | P2 | L | A recipe can be published to the org catalog and installed by a teammate with its inputs and mode intact | Portal publish for app tokens (CHANGE_REQUESTS PA1, open); catalog policy |
| R11 | Views log their reads to Activity | Activity fills with reads that were never a person's action (RC5) | P2 | S | Opening Recipes adds no Activity rows for `none` reads | Host-core (RC5) |

## 5. Quick wins (each under a day)

1. Fix R1 first: mark runs with a skipped step as `partial`, and name the action and the mode in the summary. This is also the P0 fix.
2. Add a "Dry run" that renders the prompt and lists which steps the mode would allow or block, without running anything (uses `mayRun`).
3. Add Duplicate to a recipe's menu (R7).
4. Add move-up and move-down buttons to each step, with labels such as "Move step 2 up" (R7).
5. Export a recipe as JSON and import one, both through `validateRecipe` (R7).
6. Make the run form a real form, so Enter runs the recipe (`Detail.tsx`).
7. Store a notify option on each routine, defaulting to the app setting (R9, partial).
8. Add a hint in the mode picker that `ask` blocks external steps and that the agent prompt still asks for approval (copy only).

## 6. Open questions for the owner

1. Ask mode and external steps: keep skipping them (today), route them through approvals (CONTRACT 4 request kinds), or refuse at save time? R1 is fixed either way; this decides what the person sees.
2. Unattended routines (R2): is a login item or background runner in v1, or do routines stay "while Mini is open" for now?
3. Who authors routines: the person only, or the agent too? If the agent, what mode should its routines default to?
4. What is a recipe for: a list of steps (Shortcuts style), a prompt (Raycast AI style), or both? The editor supports both; the built-ins lean on prompts.
5. Heartbeat or new chat: which should a routine default to (R3)?
6. Should recipes be shareable through the org catalog in v1 (R10), which needs the publish change in PA1?
7. Palette and hotkeys (R5): is a global command surface in scope for this release, or should recipes launch from the Recipes view only?
