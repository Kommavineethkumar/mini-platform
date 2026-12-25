# Express onboarding, zero empty states and tactile craft (design)

Written 2026-11-11. Covers what ships in `ui/shell/src/pages/onboarding/**` with this change, and the contracts that other lanes (Dashboard, apps, `@mini/kit`) build on. The craft patterns in § 4 are distilled from public writing by Jakub Krehel (`jakub.kr/skills`), Detent UI (`detentui.com`), Emil Kowalski (`aiforui.dev/skills`) and Cue Design (`cuedesign.space`), as I know them. I did not re-read those pages for this document, so treat any attribution as paraphrase and check a page before you quote it.

## 1. Express first run (under 15 seconds) and progressive disclosure

### 1.1 Goal

A new person has done something real, in the app or two it needs, **a few seconds and two presses after the first screen**: Quick start, then what they came to do. The starter pack (13 of the apps that come with Mini) and a model, if the computer has one, arrive meanwhile. Everything else (engine, permissions, recovery key, routing) moves to where it is needed, not before the first use.

### 1.2 Paths

| Path | Steps (`logic.ts` `FLOWS` / `EXPRESS`) | Clicks to Mini |
| --- | --- | --- |
| **For me, Quick start** | `welcome` → `done` | 1 (+1 to pick a goal, or "Just look around") |
| For me, Choose each step | `welcome` → `workspace` → `team` → `engine` → `apps` → `model` → `done` | 7 |
| Join my organisation | `welcome` → `account` → `managed` → `engine` → `apps` → `model` → `done` | 7 |
| Set up a team portal | `welcome` → `portal` → `account` → `managed` → `engine` → `apps` → `model` → `done` | 8 |

> **Current look (D153, 2026-12-24).** Every step has its choices on the left and a drawing of Mini's window on the right (`Preview.tsx`, `stage.css`); below 820 px the drawing is a band above the words. Welcome lists the three ways to use Mini as plain rows. The chosen row opens to show its buttons: for `For me`, **Quick start** (the one primary button, and what Enter runs) and, quiet beside it, **Choose each step**, which opens the guided steps below. The bento description that follows is the earlier design.

Welcome is a three-card bento radio group (`For me` is the large lead card). When `For me` is selected the card expands in place with a workspace name field, pre-filled `Personal`, and two actions:

1. **Quick start →** (primary, also on Enter):
   1. rename the active local workspace, or create one (`workspacePlan`), capped at 4 s;
   2. go to `done` at once; the rest happens while the person picks what to do first;
   3. if no provider is configured, look at what is already usable (`GET /models/detected`): a ready detected tool, or an API key in the environment that has models and no `reason`, counts as a model and Quick start connects nothing for it. Only when none is usable does it `GET /models/providers/discover` (4 s cap), pick with `pickAutoConnect` (a reachable local runtime with models first, then a runtime with no models) and `POST /models/providers/auto-connect`. A key in the environment is never copied: Mini reads it from the variable each time a model is called (`apiKeyEnv`), and nothing is stored in the vault. Failures are silent;
   4. `done` installs `defaultSelection(localEntries(catalog))`, three at a time, with `trustFirstParty: true`.
2. **Choose each step** (secondary) walks the guided flow.

#### The finish: "What do you want to do first?"

`done` asks for a goal instead of reporting on the installation. The goals are one shared list, `sdk/types/startGoals.ts` (`START_GOALS`): a thing a person wants to get done ("Plan my week"), a line on what they will have in front of them, and the one or two views that open for it, with `params.startWith` naming the app's own start option. An app that does not know the id opens as usual. Six are in sight; the rest wait behind "More things to do", under At work and At home. The small everyday apps all take `startWith: "first"`. After "Skip for now" the goals come back at every start until an app of the person's own has been open, then never by themselves.

- Six goals are in sight and the rest behind "More things to do" (`FirstGoals.tsx`). The first has the focus, arrows move, Enter picks; the picture beside the list shows the app or two the goal in hand opens. **Just look around** opens the Dashboard.
- Nobody waits for the installation. A goal can be picked while the starter apps go in: `installQueue.ts` puts that goal's apps first (also ones outside the starter pack, such as Schedule and Reader), the row says "Getting Schedule ready…", and Mini opens it as soon as its own apps are in. The rest go on installing behind it; if one of them fails after the person has left, a toast says which.
- A goal's app that cannot be added is said in one sentence, and the goal can be pressed again.
- What can wait is small words under the list: Save recovery key, Set up remote access, Move in from another browser, and "What was set up" (the apps and the model). They hold their space from the start, so the goals never move under the pointer.
- With a sentence kept from "Fifteen seconds" (labs), or with no goal that can start, `done` is the earlier summary with Open Dashboard.

The same goals are in two more places. The **command bar** finds them by words ("plan week", "read pdf", "sketch"): at most two rows, under "Get something done", never in the empty bar and always below an app or a command named by the same words (`frame/goalCommands.ts`; the matching rule is `searchGoals`). After **Skip for now**, they stand in for the blank first page until something is open (`FirstRunChoice.tsx`). Both add a missing app from the apps that come with Mini first, and say so (`state/startGoals.ts`).

**What it can lead to.** After the first real thing in an app (a trip with days, a project set up, a third bill, three to-dos in a note, three planned dinners, a first habit) Mini may offer the one step that follows in another place: the trip's days or the dinners in Schedule, an hour for the project, the bills on the Dashboard, the to-dos on the Board, the habit in the sidebar. The app says what was finished once the person has paused (`@mini/sdk/firstDone`); `ui/shell/src/frame/nextSteps.ts` looks whether it would be new to them and does it, with an Undo; the tips decide whether it shows (`state/momentsModel.ts`: once ever, one a day, never in the way). A button that adds an app says so.

The Dashboard's first card moves on too: after the first goal, wherever it was started, it shows the one goal that goes well with it (`nextGoal`, `apps/dashboard/src/core/firstCard.ts`), with the rest behind "More to do"; after the second it is one line.

The recovery key is **no longer a wall**. It is "Save recovery key", with the other things that can wait, on `done` (shown while `needsRecovery(status)`), opening the same `RecoveryBody` in a dialog. Settings, Privacy and data keeps the full flow.

### 1.3 Resume safety

`Progress` stays `v: 1` and gains optional `express` and `name`. `parseProgress`:

- drops `express` on any path other than `me`, and a step that Quick start does not have resumes at `welcome`;
- resumes a retired step from an older build (`recovery`, or `workspace` on the team paths) at the first step after Welcome, not at the start;
- installs happen only on `done`, so quitting earlier leaves the profile untouched and first run shows again.

### 1.4 Install contract

`api.install(source, { kind: "user", trustFirstParty: true })` puts `trustFirstParty` at the top level of the body, next to `scope`. The host decides: for a local first-party package it may install without a review. If it still answers `status: "review"`, the row shows "Needs your review" and `CombinedReview` opens once for all of them. Row states are `Waiting → Installing → Ready` (or `Needs your review`, `Skipped`, `Failed`), with an `aria-live="polite"` count.

### 1.5 Dashboard Setup Checklist contract (for the Dashboard lane)

Whatever first run skips becomes a dismissible **Setup checklist** widget on the Dashboard. It is derived from host state, never from a separate "onboarding done" flag, so it is always correct.

| Item | Done when | Action |
| --- | --- | --- |
| Save your recovery key | `dpStatus().recovery.acknowledged === true` | open the recovery dialog (Settings, Privacy and data) |
| Connect a model | `providers().length > 0` | open Settings, Models; show `discoverProviders()` rows inline with 1-click Connect |
| Choose a browser engine | the person made the engine choice once (proposed setting `browser.engineChosen`) or is not on Built-in | Settings, Browser engine |
| Invite your team | a portal account exists | the team portal launcher (§ 1.6) |
| Try the agent | one finished agent run in Activity | open Agent with a sample prompt |

Rules: at most 5 items, finished items stay visible with a check for one session and then collapse, "Dismiss" hides the widget for good (proposed setting `dashboard.setupChecklist = "dismissed"`), and it never shows a count badge on the app icon.

### 1.6 1-click team portal

`PortalHelp` starts `mini portal` in the background through `POST /portal/local/start { listen, seedDemo }` (defaults `127.0.0.1:7420`, `seedDemo: true`), shows live status and the setup code, then goes to the account step in **Create account** mode with the setup code shown and copyable. Operators who host on a server get the command in a "Hosting on a remote server?" disclosure (`portalCommand`), plus "My portal is running elsewhere".

## 2. Zero-empty-state rules across Mini

An empty state is a failure of setup, not a design opportunity. Each app must open with something useful, built from local data or a seed, and every empty area has exactly one primary next action.

| App | Never shows | Shows instead on first open |
| --- | --- | --- |
| Dashboard | a blank canvas | "What do you want to do first?": four goals that open the right apps, with the setup steps under them, plus one widget from each installed app that declares a default widget (System Monitor, Team Board, Recipes) |
| Agent | a bare prompt box | 3 starter prompts that use installed apps ("Summarise my open tabs", "Make a note from this page", "Plan my week on the board"); with no model, the ways to one (this computer, a key, the free local app) over a box that already takes the message and sends it once a model is connected |
| Notes | "No notes" | a "Welcome to Notes" note with markdown, a checklist and a link to the agent |
| Files | an empty tree | the workspace folder (or Home) with recent files; when there is no folder, one "Set up a folder" action, whose sheet says where the folder goes and makes it with one press (`ui/shell/src/frame/FolderSetup.tsx`) |
| Recipes | an empty list | 3 built-in recipes (Morning brief, Clean up downloads, Page to note) marked "Sample" |
| Team Board | an empty board | with `seedDemo`: the sample board; personal: a "My week" board with To do / Doing / Done and two example cards |
| Vault | "No items" | an explanation of what is stored, "Import from browser" and "Add API key", and any keys the person added themselves |
| Builder | an empty editor | the box to describe an app and pictures of what you can make; with no model, ready-made apps to open in one press |
| Browser | a blank new tab | the Start page: workspace tabs, recent sites, and the top-bar search with a focused caret |

Rules every app follows:

1. **Seed, don't instruct.** Sample content is real, editable and marked "Sample". Deleting it is one action.
2. **One primary action** per empty area, at 36 px or more, on the reading path.
3. **Works without a model.** Browser, Notes, Files, Editor, Terminal, Recipes, Vault and Team Board must be fully usable with no provider. Anything model-only says what it needs and links to the 1-click Connect.
4. **No dead ends after errors.** Loading failures show `ErrorState` with Retry, never an empty list.
5. **Copy** is plain, present tense, and says what will happen ("Connects Ollama on this computer"), not what the feature is.

## 3. Tactile UI craft rules (what onboarding implements)

`ui/shell/src/pages/onboarding/onboarding.css` is the reference implementation. These rules should move into `@mini/kit` (`tokens.css`, `components.tsx`) in a kit lane.

### 3.1 Concentric radii

Nested corners look right only when **outer radius = inner radius + padding**.

| Container | Outer r | Padding | Inner r | Inner element |
| --- | --- | --- | --- | --- |
| Onboarding card (window) | 14 (`--r-2xl`) | 0 (sections) | — | — |
| Mode card, Found panel, Portal card | 16 | 8 | 8 | 32 px tile, radio hit area, Connect button |
| Detected model row | 8 | 6 | — | the 32 px tile sits beside the text, not inside a nested container |
| Code / setup-code well | 16 | 8 | 8 | Copy chip |
| Pill (recovery key) | 999 | — | — | icon only |
| Dialog | 14 | 20 | 8 (controls) | buttons, fields |

When the computed inner radius drops under 4 px, use 4 px or remove the inner container. Tokens: `--onb-r-outer`, `--onb-pad`, `--onb-r-inner: calc(outer - pad)`.

### 3.2 Optical typography

- `text-wrap: pretty` on every description and subtitle (`.onb-desc`); `text-wrap: balance` on headings.
- `font-variant-numeric: tabular-nums` on step counts, install counts ("7 of 12 apps"), progress, setup codes and model counts, so numbers do not jitter as they change.
- Small caps-style eyebrows (11 px, 600, `+0.04em`, uppercase) to name a section without a heading level.

### 3.3 Motion

| Token (proposed for kit) | Value | Use |
| --- | --- | --- |
| `--t-press` | 90 ms | press-in |
| `--t-release` | 150 ms | release, hover |
| `--t-swap` / `--e-swap` | 160 ms, `cubic-bezier(0.2, 0, 0, 1)` | icon swaps |
| `--t-move` | 280 ms | step change, layout |
| `--e-spring-soft` | `linear()` spring, 0 overshoot, ~300 ms | sheets, the expanding Quick start panel |
| `--e-spring-snappy` | `linear()` spring, ≤2 % overshoot, ~220 ms | toggles, pills (only with motion allowed) |

- **Zero-bounce icon swaps.** When an icon changes meaning (Copy → Check, Installing → Ready, key → check), the new icon enters with `scale(0.25 → 1)` + `filter: blur(4px → 0)` + opacity over 160 ms on `cubic-bezier(0.2, 0, 0, 1)`. Implemented as `SwapIcon` (a keyed span with `.onb-swap`).
- **Press physics.** Interactive cards and buttons scale to `0.985` on `:active` in 90 ms and ease back in 150 ms. Never scale under 0.97, and never on disabled controls.
- **Reduced motion.** Under `prefers-reduced-motion: reduce`, swaps, the panel entrance and the press scale are removed; colour and opacity changes stay.
- Animate `transform`, `opacity` and `filter` only. Never animate layout properties on a row that other rows reflow around.

### 3.4 Hit targets and accessibility (Z1)

- Every interactive control is **at least 36 px** high in onboarding (`--onb-hit`); dense rows at 32 px keep 36 px of row height around them.
- The Welcome cards are a `radiogroup` with roving `tabindex` and arrow-key navigation. App picks are `role="checkbox"` with `aria-checked`.
- Live regions (`aria-live="polite"`): install progress, model discovery status, portal start status, Copy confirmation.
- Inline controls (the name field, actions) sit next to the radio button inside the card, not inside it: a radio has no interactive children.
- Enter runs the step's primary action (`[data-onb-primary]`, then the footer's primary button) unless focus is in a control or a dialog is open.
- The new UI test (`onboarding.express.ui.test.ts`) runs a small ARIA audit on every screen it renders: every button has a name, and every radio or checkbox has `aria-checked`. The repo has no `tools/ui-a11y-audit.mjs` yet; when one lands, onboarding must report 0 issues.

## 4. `@mini/kit` component patterns to build next

Each is a kit component with the concentric, motion and a11y rules above. Names are proposals.

### 4.1 `PromptBox` + `ModelEffortSelector`

- A 16 px outer well with 8 px padding: textarea on top, a toolbar row of 8 px-radius controls below (attach, model, effort, send).
- `ModelEffortSelector` is a segmented control (Quick / Balanced / Deep) next to a model menu. The thumb slides with `--e-spring-snappy`; the label under it swaps with `SwapIcon` timing. It shows the effective model ("Claude Sonnet · Balanced") and is disabled with a 1-click Connect when no provider exists.
- Send turns into Stop with an icon swap; Cmd/Ctrl+Enter sends; Escape stops.
- `aria-live` announces "Thinking…" and completion once, not every token.

### 4.2 `VoiceNote` waveform pill

- A pill (radius 999, 36 px high) with a record dot, a live waveform of 24 to 32 bars drawn from RMS levels (`transform: scaleY`, never height), the elapsed time in tabular numbers, and Stop.
- After recording it becomes a playback pill: play/pause swap, scrubbable waveform with played bars at full ink and the rest at 35 %, and a transcript disclosure.
- Reduced motion: bars update at 4 Hz without easing.

### 4.3 `MetricExplainer`

- A stat (number + unit, tabular) with a dotted underline. Hover or focus opens a 12 px-radius popover: what it measures in one sentence, the formula, the last value it came from, and a "See in Activity" link.
- For System Monitor, the Dashboard and Team Board counts. The popover goes through the kit `Popover` (it already holds occlusion).

### 4.4 `RewindScrubber`

- A horizontal track of recent snapshots (agent steps, Notes versions, Board changes) with tick marks and a draggable thumb; arrow keys step by one snapshot, Page keys by ten.
- While dragging, the view shows a preview at that point with a "Viewing 3 min ago · Restore" bar. Restore is explicit, never on release.
- The thumb uses `--e-spring-soft`; ticks get tabular time labels on hover.

### 4.5 Smaller pieces lifted from onboarding

| Pattern | Today | Kit target |
| --- | --- | --- |
| Bento radio cards with inline expansion | `.onb-bento`, `.onb-mode-card` | `ChoiceCard` + `ChoiceGroup` (roving tabindex) |
| Copy chip with icon swap | `CopyChip` | `CopyButton` (replace the shell's `common/ui` one) |
| Tactile checkbox row | `.onb-check` | `CheckRow` |
| Detected-item row with 1-click action | `.onb-detect` | `ActionRow` |
| Status pill that becomes a check | `.onb-pill` | `TaskPill` |
| Disclosure with rotating chevron | `.onb-more` | `Disclosure` |

## 5. Host API used

| Call | Route | Fallback |
| --- | --- | --- |
| `api.discoverProviders()` | `GET /api/v1/models/providers/discover` | any error (404 on an older host, no network) → `{ runtimes: [] }`; rows are normalised by `normalizeDiscovery` |
| `api.autoConnectProvider({ kind })` | `POST /api/v1/models/providers/auto-connect` | registers a reachable local runtime only; a request with `envVar` is refused with `InvalidInput` and writes nothing. Errors show inline in the Model step; Quick start ignores them |
| `api.detected()` | `GET /api/v1/models/detected` | its `envProviders` are keys found in the environment, shown in "Found on this computer" as ready (models, no `reason`) with the line "Read from $NAME each time. Nothing is stored."; rows covered by the person's own provider are hidden |
| `api.localPortal()` | `GET /api/v1/portal/local` | error → no status shown |
| `api.localPortalStart(b)` / `api.localPortalStop()` | `POST /api/v1/portal/local/start`, `/stop` | `running: false` with `lastError` is shown |
| `api.install(src, { kind, trustFirstParty })` | `POST /api/v1/apps/install` with top-level `trustFirstParty` | `status: "review"` → `CombinedReview` |

## 6. Open points

- `files`, `vault` and `builder` are in `DEFAULT_APPS` but are not bundled in `apps/` today. They are preselected only when the local catalog offers them, so nothing breaks; they appear when those packages land.
- `/api/v1/portal/local` shares a prefix with `/api/v1/portal/{account}/…`. An account id of `local` would collide; the host should reserve it.
- The Setup checklist (§ 1.5) and the zero-empty-state seeds (§ 2) belong to the Dashboard and app lanes; this change does not implement them.
