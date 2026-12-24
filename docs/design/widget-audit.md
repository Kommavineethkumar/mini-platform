# Widget audit

Status: 2026-11-20, stream C of `docs/design/liquid-glass-and-widget-themes.md` § 4. Read from the 24 `apps/*/manifest.json` files after the gaps were filled (the "before" column says what each app had when the audit started). Rule going forward: an app change that alters what the app shows updates its `widgets[]`, previews, data action and tests in the same change (`docs/dev/CONVENTIONS.md`).

Every data action below exists in the manifest, has `sideEffect: "none"` and `handler: "worker"`, and every widget has a `preview` (all at most 1 KB; the limit is 8 KB). A widget with no `privacy` is `private`, the safe default (CONTRACT § 3.7). Sizes are `s 1x1, m 2x1, l 2x2, xl 4x2`; `refreshSec` is at least 30 everywhere.

The earlier grep found `dashboard` to have no widgets: that was wrong. It declares one (`activity`, sidebar only).

## Table

| App | Before | Now | Widget ids | Sizes (default) | Placements | Privacy | Preview | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `agent` | 3 | 3 | `runs`, `needs-you`, `bots` | s m l (m); `bots` s m | sidebar, dashboard | private (default) | list x3 | Covered. No persisted spend or background-task count a worker can read, so no extra. |
| `browser` | 0 | **2** | `tabs`, `recent` | s m l (m) | sidebar, dashboard | private | list x2 | Filled from kv `browser.tabs`, `browser.history`, `browser.bookmarks`. Private tabs (`browser.private`) are never read. |
| `browser-chromium` | 0 | 0 | none | | | | | **Infrastructure, none by design.** A Chromium engine pack for developers (one view, no data of its own); the Browser app owns tabs and history. A widget would only repeat the Browser's. |
| `builder` | 0 | **1** | `drafts` | s m l (m) | sidebar, dashboard | private | list | Filled from `builder:projects:v2` and `project:<id>`. No "last build": the Builder keeps no record of an export. Readiness is not shown (it needs the blueprint templates, too heavy for a widget run). |
| `canvas` | 0 | **1** | `boards` | s m (s) | sidebar, dashboard | private | list | Filled from the collab room's kv keys. Canvas has one canvas per scope (personal, team, project), not a board list, so the rows are those scopes with shape counts and last edit; shape text is never shown. |
| `capital` | 2 | 2 | `next-hour`, `weekly-leverage` | s m l (m) | sidebar, dashboard | private | list x2 | Covered. `audience: "person"` unchanged. |
| `checkin` | 1 | 1 | `latest` | s m l (m) | sidebar, dashboard | private (default) | list | Covered. Release readiness needs portal and board reads on every refresh: thin, so no extra. |
| `dashboard` | 1 | 1 | `activity` | s m (s) | sidebar | private | list | Covered. Sidebar only on purpose: on the Dashboard itself the built-in "Recent activity" card does the job. |
| `editor` | 0 | **1** | `project` | s m l (m) | sidebar, dashboard | private | list | Filled from `host.fs` (folder name, files changed today, newest files). |
| `editor` (2) | | | `recent` | s m l (m) | sidebar, dashboard | private | list | Filled from kv `editor.recent.v1:<workspace>`: up to 20 paths the view writes when a file opens, newest first; paths only, never file text (CR `WG-ED1`, 2026-12-16). |
| `files` | 2 | 2 | `recent-files`, `checkpoints` | s m (s) | sidebar, dashboard | private (default) | list x2 | Covered. |
| `focus` | 1 | 1 | `active` | s m (s) | sidebar, menubar, dashboard | private | markdown | Covered; `audience: "person"` unchanged. Follow-up: its preview and output are `markdown`, the one shape the glass layout draws plainly; a `progress` ring (time left) would suit it better. Not changed here (it alters the app's output). |
| `island` | 0 | 0 | none | | | | | **Infrastructure, none by design.** It is the presenter of glance data (the band in the top bar and the card), not a source: it draws other apps' `glance` and activities. A widget of the island would show itself. |
| `moldable` | 0 | **1** | `recent` | s m l (m) | sidebar, dashboard | private | list | Filled from kv `page:*` (the five most recently edited pages, with script and example counts). No "findings" or saved views are persisted, so none are shown. Notebook over 100 pages: sampled. |
| `notes` | 2 | 2 | `pinned`, `recent` | s m l | sidebar, dashboard | private (default) | list x2 | Covered. |
| `portal` | 0 | **2** | `approvals`, `organisation` | s m l (m) | sidebar, dashboard | private | list x2 | Filled with GET calls through the app's own `portal.api`. No "people online": the portal has no presence or member-total endpoint a member can read. Not signed in: an `empty` that says so. |
| `reader` | 1 | 1 | `continue` | s m (s) | sidebar, dashboard | private | list | Covered. |
| `recipes` | 1 | 1 | `next-routines` | s m l (m) | sidebar, dashboard | private (default) | list | Covered. |
| `remote` | 1 | 1 | `quick` | s m (s) | dashboard | private (default) | list | Covered. Dashboard only: it is about the Touch Bar and phone, which the sidebar already shows. |
| `sysmon` | 2 | 2 | `summary`, `groups` | m l; s m | sidebar, topbar (summary), dashboard | private (default) | chart, list | Covered; the only app with `needs` before this change. |
| `teamboard` | 2 | 2 | `due-soon`, `my-open` | s m l (m) | sidebar, dashboard; `my-open` menubar, dashboard | private (default) | list x2 | Covered. |
| `terminal` | 1 | 1 | `sessions` | s m (s) | sidebar, dashboard | private (default) | list | Covered. Nothing else glanceable (history is opt-in and private). |
| `vault` | 0 | **1** | `status` | s m (s) | sidebar, dashboard, topbar | **secret** | metric | Filled, **glance only**: locked or unlocked and the number of items, as a `metric` with no `items` array, never a name, site or kind. Read from the vault's own `status` op, which is never asked per use, so a refresh raises no Credential request (CR `WG-VAULT1`, 2026-12-16). |
| `voice` | 0 | **1** | `status` | s m (s) | sidebar, dashboard | public | list | Filled from Voice's own settings and kv `voice.target` (whether a bot answers, never which). |
| `voice` (2) | | | `recent` | s m (m) | sidebar, dashboard | private | list | Filled from kv `voice.recent`: the last 5 transcripts that went to a bot (200 characters each, time, which bot), kept only while the setting "Keep my last 5 transcripts" is on, deleted when it is turned off and after the transcripts retention period (CR `WG-VOICE1`, 2026-12-16). |
| `voice-island` | 0 | 0 | none | | | | | **Retired, none by design.** Replaced by Voice and Island (`RETIRED` in `tools/pack-apps.mjs`); it is not packed or listed. |
| `habits` | new | 1 | `today` | s m l (s) | sidebar, dashboard, menubar | private | list | Filled from the habits due today, open ones first, with a tick for each. |
| `chores` | new | 1 | `due` | s m l (m) | sidebar, dashboard, menubar | private | list | Filled from the chores that are due or due soon, with Done on each row. |
| `spending` | new | 1 | `month` | s m (m) | sidebar, dashboard | private | metric | Filled from this month's entries: the total, what is left of a limit and the top categories. |
| `flashcards` | new | 1 | `due` | s m (s) | sidebar, dashboard, menubar | private | list | Filled from the decks with cards ready to review. |
| `people` | new | 1 | `soon` | s m (s) | sidebar, dashboard | private | list | Filled from the birthdays, dates and "talk again" days of the next two weeks. |
| `bills` | new | 1 | `upcoming` | s m l (m) | sidebar, dashboard, menubar | private | list | Filled from the next payments, and what to decide or pay first. |
| `cookbook` | new | 1 | `tonight` | s m (s) | sidebar, dashboard | private | list | Filled from tonight's dinner and how much is left to buy. |
| `keepintouch` | new | 1 | `coming` | s m l (m) | sidebar, dashboard, menubar | private | list | Filled from the next dates and one or two people to say hello to. |
| `belongings` | new | 1 | `coming` | s m l (m) | sidebar, dashboard | private | list | Filled from returns and warranties ending soon, and what is lent out. |
| `trips` | new | 1 | `next` | s m (m) | sidebar, dashboard, menubar | private | list | Filled from the next trip: days to go, what is next and what is packed. No booking codes. |
| `sharedcosts` | new | 1 | `balances` | s m (s) | sidebar, dashboard | private | list | Filled from your own balance in each group, in words. |

Total: 24 apps, 20 widgets before, **30** after the audit (10 added in 8 apps: browser 2, builder 1, canvas 1, editor 1, moldable 1, portal 2, vault 1, voice 1), and **32** with the Editor and Voice `recent` widgets of 2026-12-16. Apps with no widget by design: `browser-chromium`, `island`, `voice-island`.

## What the new widgets read, and what they cannot

| Widget | `needs` | Real source | Redaction |
| --- | --- | --- | --- |
| `browser/tabs` | `storage.kv` | `browser.tabs` (never `browser.private`) | rows `private: true`; the count and glance survive |
| `browser/recent` | `storage.kv` | `browser.history`, `browser.bookmarks` | rows `private: true` |
| `builder/drafts` | `storage.kv` | `builder:projects:v2`, up to 5 `project:<id>` | names `private: true` |
| `canvas/boards` | `storage.kv` | `collab/v1/p/canvas/e/*`, `collab/v1/t/<scope>/canvas/e/*` (at most 120 entries a board) | counts and times only |
| `editor/project` | `host.fs` | `stat` and `list` of the workspace root (at most 60 folders, 3000 entries, depth 6; skips dot folders and build output) | paths `private: true` |
| `moldable/recent` | `storage.kv` | `page:*` (at most 100) | titles `private: true` |
| `portal/approvals` | `portal.api` | `GET orgs/{org}/agent-requests?status=pending`, `GET orgs/{org}` | rows `private: true` |
| `portal/organisation` | `portal.api` | `GET orgs/{org}`, `.../workspaces`, `.../overview` (owner and admin only) | member counts may show |
| `vault/status` | `vault` | `vault/status`: only `locked` and the item count | `secret`: glance only; no list |
| `editor/recent` | `storage.kv` | `editor.recent.v1:<workspace>` | paths `private: true` |
| `voice/recent` | `storage.kv`, `actions.invoke` | `voice.recent`, and bot names from `agent.bots.list.v1` | rows `private: true`; the glance is a count |
| `voice/status` | `storage.kv` | `ctx.settings` and `voice.target` | public |
| `habits/today` | `storage.kv` | kv `habit:*` and `ticks:<habit id>:<year>` | nothing marked, so all of it is redacted; the glance is a count |
| `chores/due` | `storage.kv` | kv `chore:*` (at most 300) | nothing marked, so all of it is redacted; the glance is a count |
| `spending/month` | `storage.kv` | kv `book` and `month:<this month>` | nothing marked, so all of it is redacted; the glance is a number of entries, never an amount |
| `flashcards/due` | `storage.kv` | kv `deck:*` (counts only, no cards) | nothing marked, so all of it is redacted; the glance is a count |
| `people/soon` | `storage.person` | `day/*` (the days of contacts that have some, at most 5,000) | rows `private: true`; the glance is a count, never a name; read only by Mini, People and the Dashboard |
| `bills/upcoming` | `storage.kv` | kv `bill:*` (at most 300) | nothing marked, so all of it is redacted; the glance is a count, never an amount |
| `cookbook/tonight` | `storage.kv` | kv: this week's plan and the shopping list | nothing marked, so all of it is redacted |
| `keepintouch/coming` | `storage.kv` | kv: people's names, dates and rhythm; never phone, email or address | every row `private: true`; the glance has no names |
| `belongings/coming` | `storage.kv` | kv: the list of things, never a photo | nothing marked, so all of it is redacted |
| `trips/next` | `storage.kv` | kv: the list of trips and the next one | nothing marked, so all of it is redacted; the glance is a number of days |
| `sharedcosts/balances` | `storage.kv` | kv: one summary per group | nothing marked, so all of it is redacted; the glance is a count, never an amount |

Every `needs` is a subset of the app's own capabilities; no capability was added to any app. The Editor and Voice `recent` widgets (2026-12-16) also use capabilities those apps already declared.

## Not done

* `builder`: last build and readiness (the app keeps no build record; readiness is too heavy for a widget run).
* `focus`: a ring instead of markdown.
* Shape variety: nearly every preview is a `list`. `metric`, `progress`, `timeline` and `chart` draw very well in the glass preset; a later pass can give `browser/tabs` a metric headline, `builder/drafts` a progress ring, and so on. It does not change the data actions' contract.
