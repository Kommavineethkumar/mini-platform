# Widget audit

Status: 2026-11-20, stream C of `docs/design/liquid-glass-and-widget-themes.md` § 4. Read from the 24 `apps/*/manifest.json` files after the gaps were filled (the "before" column says what each app had when the audit started). Rule going forward: an app change that alters what the app shows updates its `widgets[]`, previews, data action and tests in the same change (`docs/dev/CONVENTIONS.md`).

Every data action below exists in the manifest, has `sideEffect: "none"` and `handler: "worker"`, and every widget has a `preview` (all at most 1 KB; the limit is 8 KB). A widget with no `privacy` is `private`, the safe default (CONTRACT § 3.7). Sizes are `s 1x1, m 2x1, l 2x2, xl 4x2`; `refreshSec` is at least 30 everywhere.

The earlier grep found `dashboard` to have no widgets: that was wrong. It declares one (`activity`, sidebar only).

## Table

| App | Before | Now | Widget ids | Sizes (default) | Placements | Privacy | Preview | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `agent` | 3 | 3 | `runs`, `needs-you`, `bots` | s m l (m); `bots` s m | sidebar, dashboard | private (default) | list x3 | Covered. `runs`: what each run is on and for how long, Pause and Resume in place (Stop stays in the chat: it has no way back), and a box to ask. `needs-you`: questions, actions and budgets, what runs out first on top; it decides nothing. `bots` is titled "Bots". No persisted spend or background-task count a worker can read, so no extra. |
| `browser` | 0 | **2** | `tabs`, `recent` | s m l (m) | sidebar, dashboard | private | list x2 | Filled from kv `browser.tabs`, `browser.closed` (only whether one is kept), `browser.history`, `browser.bookmarks`. Private tabs (`browser.private`) and pages saved from them are never read or shown. `tabs` opens a tab, brings a snoozed one back early and reopens the last closed one. There is no Read later widget on purpose: that list is read by nothing another app or an agent can call (`apps/browser/src/readLater.test.ts`), and a widget is. |
| `browser-chromium` | 0 | 0 | none | | | | | **Infrastructure, none by design.** A Chromium engine pack for developers (one view, no data of its own); the Browser app owns tabs and history. A widget would only repeat the Browser's. |
| `builder` | 0 | **1** | `drafts` | s m l (m) | sidebar, dashboard | private | list | Filled from `builder:projects:v2` and `project:<id>`. Each draft says what is next for it (from its turns and what was sent) and opens on itself; a box describes a new app and only starts a draft. No "last build": the Builder keeps no record of an export. Readiness is not shown (it needs the blueprint templates, too heavy for a widget run). |
| `canvas` | 0 | **1** | `boards` | s m (s) | sidebar, dashboard | private | list | Filled from the collab room's kv keys. The rows are the canvas of each scope (personal, team, project) and, since 2026-12-24, up to four of the person's own boards by name, with shape counts and last edit; each opens at the shape changed last. Shape text is never shown. |
| `capital` | 2 | 2 | `next-hour`, `weekly-leverage` | s m l (m) | sidebar, dashboard | private | list, chart | Covered. `next-hour`: the hour running now, what comes next and the hours still to close (a tick closes one, with Undo), a box to plan one, and what fits from the backlog when nothing is planned. `weekly-leverage` is titled "This week": hours closed each day. `audience: "person"` unchanged. |
| `checkin` | 1 | 1 | `latest` | s m l (m) | sidebar, dashboard | private (default) | list | Covered. Rows say what a check-in says, after a weekly check that waits for an approval (given in the app, which shows who will read it) or can be tried again here. One typed line is your own check-in; there is no box on a project's list, where everyone reads it and it cannot be taken back. Release readiness needs portal and board reads on every refresh: thin, so no extra. |
| `dashboard` | 1 | 1 | `activity` | s m (s) | sidebar | private | list | Covered. Sidebar only on purpose: on the Dashboard itself the built-in "Recent activity" card does the job. |
| `editor` | 0 | **1** | `project` | s m l (m) | sidebar, dashboard | private | list | Filled from `host.fs` (folder name, files changed today since midnight, or this week when none did, newest files). |
| `editor` (2) | | | `recent` | s m l (m) | sidebar, dashboard | private | list | Filled from kv `editor.recent.v1:<workspace>`: up to 20 paths the view writes when a file opens, newest first; paths only, never file text (CR `WG-ED1`, 2026-12-16). |
| `files` | 2 | 2 | `recent-files`, `checkpoints` | s m (s) | sidebar, dashboard | private (default) | list x2 | Covered. Rows say the folder; `checkpoints` has a button that keeps the file worked on last while it has changed since its last checkpoint (2026-12-24). |
| `focus` | 1 | 1 | `active` | s m (s) | sidebar, menubar, dashboard | private | progress | `audience: "person"` unchanged. A ring with the time left, with Pause or Resume, Add 5 min and Finish; when no block is on, today's focused minutes (from the kept records, counts only) and one press to start one of the person's own preset lengths (2026-12-24). `markdown` stays in the data for Recipes and the briefing. |
| `island` | 0 | 0 | none | | | | | **Infrastructure, none by design.** It is the presenter of glance data (the band in the top bar and the card), not a source: it draws other apps' `glance` and activities. A widget of the island would show itself. |
| `moldable` | 0 | **1** | `recent` | s m l (m) | sidebar, dashboard | private | list | Filled from kv `page:*` (the five most recently edited pages, with script and example counts). No "findings" or saved views are persisted, so none are shown. Each row opens its page, and the footer starts a new one (2026-12-24). Notebook over 100 pages: sampled. |
| `notes` | 2 | **3** | `pinned`, `recent`, `todos` | s m l | sidebar, dashboard | private (default) | list x3 | `recent` has a box that writes a note (2026-12-24). `todos` lists the open checkboxes of the 200 notes edited last (at most 600,000 characters, 120,000 in notes with an open box), today's and overdue first; a tick changes that line in its note, with Undo, and its box adds to one To-dos note. |
| `portal` | 0 | **2** | `approvals`, `organisation` | s m l (m) | sidebar, dashboard | private | list x2 | Filled with GET calls through the app's own `portal.api`. No "people online": the portal has no presence or member-total endpoint a member can read. Not signed in: an `empty` that says so. A row of `approvals` says how long it has waited or when it runs out, and opens the Portal on that request (a member's among their own requests); nothing is approved from the widget. |
| `reader` | 1 | 1 | `continue` | s m (s) | sidebar, dashboard | private | list | Covered. Pages left of the PDF to go on with; finished ones come last and can be taken off the list, with Undo (2026-12-24). |
| `recipes` | 1 | 1 | `next-routines` | s m l (m) | sidebar, dashboard | private (default) | list | Covered. What needs a look first, with why it failed; Run again, Resume, and for the next one Run and Pause (with Undo). |
| `remote` | 1 | 1 | `quick` | s m (s) | dashboard | private (default) | list | Covered. Dashboard only: it is about the Touch Bar and phone, which the sidebar already shows. |
| `testing` | new | **1** | `tests` | s m l (m) | sidebar, dashboard | private | list | Added with the app (2026-12-24). Each collection with how its last run went, the failing ones first; filled from the app's own kv `index`, `set:<id>` and `runs:<id>`. Names and pass or fail only: no address, answer or expected value is in it. An agent that calls the data action gets the empty state. |
| `schedule` | 1 | 1 | `next` | s m (s) | sidebar, menubar, dashboard | private | timeline | Covered (row added 2026-12-24, not in the total below). The figure is the time until the next one (or what is left of the one that is on), a row says the gap before it, Join is the widget's own button so the smallest card and the menu bar have it, and one typed line adds an Only me event (`schedule.event.type.v1`, which runs in the app's view: the reader needs a browser). |
| `sysmon` | 2 | 2 | `summary`, `groups` | m l; s m | sidebar, topbar (summary), dashboard | private (default) | chart, list | Covered; the only app with `needs` before this change. `summary` says in words how Mini is doing, and when at least 200 MB of caches can go, its last line opens Diagnostics on that question (2026-12-24). It never clears them itself: the action is destructive, takes no confirm from a widget, and only its answer says what a running browser kept. |
| `tables` | 0 | 0 | none | | | | | **None by design for now** (app added 2026-12-24). The files opened lately are on its start screen and in the launcher; what is in a table is never shown outside it. |
| `teamboard` | 2 | 2 | `due-soon`, `my-open` | s m l (m) | sidebar, dashboard; `my-open` also menubar | private (default) | list x2 | Covered. A row's tick box finishes the task (Undo puts it back in its column) and a line adds one. No tick box on a colleague's task, one that needs a review or waits for other work; no line on a board with required fields. `my-open` was left out of the sidebar because Board lists my tasks there; that list has no tick box and leaves a personal board out, so it may be placed there since 2026-12-24. |
| `teamboard` (2) | | | `today` | s m l (m) | dashboard | private (default) | list | The tasks picked with Plan today (Labs), in order, from kv `teamboard.today.<project or workspace>` joined with the board. Off or nothing picked: an `empty` that says how to pick, and the board is not read (2026-12-24). |
| `terminal` | 1 | 1 | `sessions` | s m (s) | sidebar, dashboard | private (default) | list | Covered. Titled "Terminals": what each session is doing, the ones that wait for the person first, and New session. Nothing else glanceable (history is opt-in and private). |
| `vault` | 0 | **1** | `status` | s m (s) | sidebar, dashboard, topbar | **secret** | metric | Filled, **glance only**: locked or unlocked and the number of items, as a `metric` with no `items` array, never a name, site or kind. Read from the vault's own `status` op, which is never asked per use, so a refresh raises no Credential request (CR `WG-VAULT1`, 2026-12-16). No button: an app can neither lock nor unlock the vault, so while it is locked the last line opens Settings › Vault (2026-12-24). |
| `voice` | 0 | **1** | `status` | s m (s) | sidebar, dashboard | public | list | Filled from Voice's own settings and kv `voice.target` (whether a bot answers, never which). |
| `voice` (2) | | | `recent` | s m (m) | sidebar, dashboard | private | list | Filled from kv `voice.recent`: the last 5 transcripts that went to a bot (200 characters each, time, which bot), kept only while the setting "Keep my last 5 transcripts" is on, deleted when it is turned off and after the transcripts retention period (CR `WG-VOICE1`, 2026-12-16). |
| `voice` (3) | | | `messages` | s m l (m) | sidebar, menubar, dashboard | private | list | Filled from kv `voice.messages`: what bots left or answered and the person has not heard, what was not sent today, and what is on its way (2026-12-24). A tick marks one heard, with Undo; the box leaves a typed message for the main Agent, which the Voice session hands over as it does a spoken one. Only the person may use those two actions. |
| `voice-island` | 0 | 0 | none | | | | | **Retired, none by design.** Replaced by Voice and Island (`RETIRED` in `tools/pack-apps.mjs`); it is not packed or listed. |
| `habits` | new | 1 | `today` | s m l (s) | sidebar, dashboard, menubar | private | list | Filled from the habits due today, open ones first, with a tick for each. |
| `chores` | new | 1 | `due` | s m l (m) | sidebar, dashboard, menubar | private | list | Filled from the chores that are due or due soon, with Done on each row. |
| `spending` | new | 1 | `month` | s m (m) | sidebar, dashboard | private | metric | Filled from this month's entries: the total, what is left of a limit and the top categories. |
| `flashcards` | new | 1 | `due` | s m (s) | sidebar, dashboard, menubar | private | list | Filled from the decks with cards ready to review. |
| `bills` | new | 1 | `upcoming` | s m l (m) | sidebar, dashboard, menubar | private | list | Filled from the next payments, and what to decide or pay first. |
| `cookbook` | new | 1 | `tonight` | s m (s) | sidebar, dashboard | private | list | Filled from tonight's dinner and how much is left to buy. |
| `keepintouch` | new | 1 | `coming` | s m l (m) | sidebar, dashboard, menubar | private | list | Filled from the next dates and one or two people to say hello to. |
| `belongings` | new | 1 | `coming` | s m l (m) | sidebar, dashboard | private | list | Filled from returns and warranties ending soon, and what is lent out. |
| `trips` | new | 1 | `next` | s m (m) | sidebar, dashboard, menubar | private | list | Filled from the next trip: days to go, what is next and what is packed. No booking codes. |
| `sharedcosts` | new | 1 | `balances` | s m (s) | sidebar, dashboard | private | list | Filled from your own balance in each group, in words. |

Total: 24 apps, 20 widgets before, **30** after the audit (10 added in 8 apps: browser 2, builder 1, canvas 1, editor 1, moldable 1, portal 2, vault 1, voice 1), and **32** with the Editor and Voice `recent` widgets of 2026-12-16, and **34** with Voice's `messages` and Notes' `todos` of 2026-12-24. The Tests app (2026-12-24) adds one more, `testing/tests`. Apps with no widget by design: `browser-chromium`, `island`, `voice-island`.

## What the new widgets read, and what they cannot

| Widget | `needs` | Real source | Redaction |
| --- | --- | --- | --- |
| `browser/tabs` | `storage.kv` | `browser.tabs` (never `browser.private`), `browser.closed` (is it empty) | rows `private: true`; the count and glance survive |
| `browser/recent` | `storage.kv` | `browser.history`, `browser.bookmarks` | rows `private: true` |
| `builder/drafts` | `storage.kv` | `builder:projects:v2`, up to 5 `project:<id>` | names `private: true` |
| `canvas/boards` | `storage.kv` | `collab/v1/p/canvas/e/*`, `collab/v1/t/<scope>/canvas/e/*`, `collab/v1/p/canvas.copy.*/e/*` (at most 120 entries a board) and `mini.canvas.boards.v1:<workspace>` (the names of own boards) | names `private: true`; else counts and times only |
| `editor/project` | `host.fs` | `stat` and `list` of the workspace root (at most 60 folders, 3000 entries, depth 6; skips dot folders and build output) | paths `private: true` |
| `moldable/recent` | `storage.kv` | `page:*` (at most 100) | titles `private: true` |
| `portal/approvals` | `portal.api` | `GET orgs/{org}/agent-requests?status=pending`, `GET orgs/{org}` | rows `private: true` |
| `portal/organisation` | `portal.api` | `GET orgs/{org}`, `.../workspaces`, `.../overview` (owner and admin only) | member counts may show |
| `vault/status` | `vault` | `vault/status`: only `locked` and the item count | `secret`: glance only; no list |
| `editor/recent` | `storage.kv` | `editor.recent.v1:<workspace>` | paths `private: true` |
| `voice/recent` | `storage.kv`, `actions.invoke` | `voice.recent`, and bot names from `agent.bots.list.v1` | rows `private: true`; the glance is a count |
| `testing/tests` | `storage.kv` | `index`, `set:<id>`, `runs:<id>` (the last 20 runs as small facts) | rows `private: true`; the glance is a count of failing collections |
| `voice/messages` | `storage.kv` | `voice.messages` | rows `private: true`; the glance is a count |
| `voice/status` | `storage.kv` | `ctx.settings` and `voice.target` | public |
| `habits/today` | `storage.kv` | kv `habit:*` and `ticks:<habit id>:<year>` | nothing marked, so all of it is redacted; the glance is a count |
| `chores/due` | `storage.kv` | kv `chore:*` (at most 300) | nothing marked, so all of it is redacted; the glance is a count |
| `spending/month` | `storage.kv` | kv `book` and `month:<this month>` | nothing marked, so all of it is redacted; the glance is a number of entries, never an amount |
| `flashcards/due` | `storage.kv` | kv `deck:*` (counts only, no cards) | nothing marked, so all of it is redacted; the glance is a count |
| `bills/upcoming` | `storage.kv` | kv `bill:*` (at most 300) | nothing marked, so all of it is redacted; the glance is a count, never an amount |
| `cookbook/tonight` | `storage.kv` | kv: this week's plan and the shopping list | nothing marked, so all of it is redacted |
| `keepintouch/coming` | `storage.kv` | kv: people's names, dates and rhythm; never phone, email or address | every row `private: true`; the glance has no names |
| `belongings/coming` | `storage.kv` | kv: the list of things, never a photo | nothing marked, so all of it is redacted |
| `trips/next` | `storage.kv` | kv: the list of trips and the next one | nothing marked, so all of it is redacted; the glance is a number of days |
| `sharedcosts/balances` | `storage.kv` | kv: one summary per group | nothing marked, so all of it is redacted; the glance is a count, never an amount |

Every `needs` is a subset of the app's own capabilities; no capability was added to any app. The Editor and Voice `recent` widgets (2026-12-16) also use capabilities those apps already declared.

## Not done

* `builder`: last build and readiness (the app keeps no build record; readiness is too heavy for a widget run).
* Shape variety: nearly every preview is a `list`. `metric`, `progress`, `timeline` and `chart` draw very well in the glass preset; a later pass can give `builder/drafts` a progress ring, and so on. It does not change the data actions' contract.
