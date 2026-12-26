# Dashboard: maturity research

Date: 2026-11-07. Scope: `apps/dashboard` (manifest, `src/`, `test/`) and the host calls it makes. Research and documentation only; no code was changed.

Key: P0 blocks daily use or is a correctness hole. P1 is expected by people who use this category. P2 is delight. Size: S up to 2 days, M up to 2 weeks, L over 2 weeks.

## 1. Current state

### 1.1 What it is

- A start page with one document per workspace, stored in `storage.kv` under `dashboard.v1` (`apps/dashboard/src/core/doc.ts`). Limits: 60 widgets and 60 custom widgets (`MAX_ITEMS`, `MAX_CUSTOMS`).
- Manifest `apps/dashboard/manifest.json`: view `main` (slots full-page, pane, window; default full-page). Actions `dashboard.widget.add.v1` (local, queues a spec) and `dashboard.widgets.list.v1` (none). Capabilities `storage.kv`, `actions.invoke`, `activity.read`, `shell.views`. It declares no widgets of its own.
- Worker `apps/dashboard/src/worker.ts` (33 lines) only queues and lists widgets. The UI does all rendering.
- Read for the Browser's new tab page (1.4.0; `stale` added in 1.5.0): `dashboard.widgets.read.v1` (side effect `none`, input `{ limit? }`, 1 to 4, default 4) returns `{ widgets: [{ id, title, data, privacy?, style?, at }], stale? }`: the first widgets the Dashboard last drew, as drawable `WidgetData`, in the Dashboard's own order. A worker cannot resolve another app's widget data: the host's widget runtime (`POST /api/v1/widgets/read`) answers over HTTP only, a worker's `actions.invoke` runs an action but cannot tell which action and input a widget uses, and the manifest rules offer no capability for it (checked 2026-12-14). So the open Dashboard keeps one small note (`dashboard.start.v1`, at most 50 KB, `src/startPublisher.ts`) of what it draws, and the worker hands that back. Nothing older than three hours is returned (`START_MAX_AGE_MS`; the note is only written while the Dashboard is open, so older numbers would look live and not be), and the built-in Recent activity is the exception: when it is on the Dashboard's layout the worker builds it from `activity.read` on every read (never the note's copy; left out if the area was taken back), and returns the cards in the layout's order, leaving out widgets removed since. `stale: true` (additive and optional, so the action stays `.v1`) is set only when the person has used the Dashboard and had widgets to show but nothing fresh can be handed over; an empty answer without it means the Dashboard was never opened or has nothing that could show. `at` is when the Dashboard read the data; the Browser holds the same limit and does not draw an older card. `style` is the widget's own look when it is not the default, so a card looks the same as on the Dashboard. The Browser calls only this action and draws the cards with the kit's `WidgetCard`; it never resolves widget data (`apps/browser/src/startWidgets.ts`, `src/ui/StartWidgets.tsx`). App widgets, custom widgets and the built-in Recent activity are in the note, kept in the Dashboard's own order (a default Dashboard gives a row with Recent activity, its rows shaped by `activityWidget`, privacy `private`). The other built-ins (greeting, Needs you, links, clock, today, summary) and pinned actions are views the Dashboard draws itself, not `WidgetData`, so they are not in the note. The Browser asks once when a new tab page opens and reuses the answer for 60 s (each ask is an Activity row), draws the row last on the page, at most one row of four, and the setting "Show Dashboard widgets on new tabs" (`startWidgets`, default on) hides it at once. On `stale` the page shows one quiet line in the row's place, "Open Dashboard to bring your widgets back here", which opens the Dashboard; nothing in a private or agent tab, with the setting off, or for a person who never opened the Dashboard.

### 1.2 Widgets

| Widget | Where | What it does today |
| --- | --- | --- |
| Greeting and composer | `src/core/builtins.ts`, `src/ui/builtins.tsx` | Hello with optional name; a box and suggestion chips that send text to the Agent via `host.ts` `askAgent` |
| Needs you | `builtins.tsx`, `host.ts` `requests()` | Pending requests from `GET /api/v1/requests?status=pending&limit=20`, with risk dots; opens Requests. Decisions stay in the shell |
| Recent activity | `builtins.tsx`, `host.ts` `activity()` | `mini.activity.list` rows |
| Quick links | `builtins.tsx` | Editable links (settings `links`); defaults to Agent, Library, Requests, Activity, Map, Settings |
| Team links (1.11.0) | `src/core/teamLinks.ts`, `src/teamLinksState.ts`, `src/ui/TeamLinks.tsx`, `src/ui/TeamLinksEditor.tsx` | One list of links per team, in the collab room `team-links`. Offered only in a team workspace; elsewhere the tile says so. Members add, rename, reorder and remove, viewers open. A link, its later title and its place are entries of their own, so changes made at once do not overwrite each other. The room is open only while such a widget is mounted and the Dashboard is on screen; the last list seen is kept in `storage.kv`. Not in a shared or team layout: the Portal's list of built-in widgets (`DASHBOARD_BUILTINS`, `crates/mini-portal/src/appconfig.rs`) does not name it yet |
| Clock and date | `builtins.ts` | Time and date |
| Workspace summary | `builtins.ts`, `host.ts` `summary()` | Enabled apps (from `GET /api/v1/apps`), sessions show a dash when denied |

- Apps' widgets come from `GET /api/v1/widgets?context=current`, falling back to apps' manifests (`host.ts` `widgets()`). Teamboard declares `due-soon` and `my-open`. Recipes declares `next-routines`.
- Custom widgets: any `sideEffect: none` action, one of seven templates, and a JSON-path map (`src/core/mapping.ts`, 263 lines). The builder (`src/ui/Builder.tsx`) has an action list, raw output, a path picker, and a live preview. "Ask the agent to build this widget" sends a spec prompt (`src/core/prompt.ts`).
- Agent path: `dashboard.widget.add.v1` writes to `dashboard.inbox.v1` (`src/core/inbox.ts`). The worker's note says the widget appears the next time the Dashboard opens.

### 1.3 Layout, editing, refresh

- Grid: 4, 2 or 1 columns by width (`src/core/grid.ts`, `columnsFor`). Sizes s 1x1, m 2x1, l 2x2, xl 4x2 (CONTRACT 3.7). Cards are placed with `transform` (`src/ui/gridctl.ts`).
- Toolbar: Refresh, Edit. In edit mode: Add widget, Build widget, Export or import (JSON `mini.dashboard/v1`), Reset, Done. Esc leaves edit mode (`src/ui/App.tsx`).
- Edit-mode keys on a focused card: arrows move, Shift+arrows resize, Delete removes (`src/ui/Grid.tsx` aria label; `gridctl.ts` key handler). Pointer drag and a corner resize handle also work.
- Refresh (`src/core/scheduler.ts`): one timer for all widgets, minimum interval 30 s, 3 concurrent loads, backoff up to 15 min on failure, paused while the view is hidden, refreshed on focus.
- Defaults (`BUILTIN_DEFAULTS`): greeting xl, needs-you l, activity l, links m. App widgets join by themselves only until the person edits (`Doc.edited`).

### 1.4 Known limits and tests

- `host.ts` `requests()` latches `requestsDenied` for the whole session after one forbidden reply. The UI then says "Dashboard can't list your waiting requests yet" (`builtins.tsx` line 76).
- The host now serves pending request summaries to apps holding `activity.read` (`crates/mini-host/src/api.rs` lines 912 to 922, CHANGE_REQUESTS DB1). The 403 in DB3 therefore applies only when that grant is missing. The stale wording and the latch remain. Verify end to end.
- DB2 (open): app tokens cannot read apps or sessions, so Workspace summary shows dashes.
- Export and import replace the whole dashboard. There is no undo: `grep -i undo apps/dashboard/src` returns nothing.
- Tests: about 116 test cases across 11 files in `apps/dashboard/test/` (store, scheduler, mapping, grid, doc, chart, data, markdown, schemaForm, client, render).

### 1.5 Code map

| Area | Files | Notes |
| --- | --- | --- |
| Document model and migration | `src/core/doc.ts`, `src/core/types.ts`, `src/core/builtins.ts` | `sanitizeDoc`, `reconcilePristine` (store), export format |
| Store and sync | `src/store.ts` (275 lines) | `load`, `sync` re-registers widgets when their input changes, `pullInbox`, `setHidden` |
| Data loading | `src/core/data.ts`, `src/core/mapping.ts`, `src/core/chart.ts`, `src/core/markdown.ts` | Maps action output to templates; markdown without HTML |
| Scheduling | `src/core/scheduler.ts` (140 lines) | One timer, retry backoff, hidden-view pause |
| Host bridge | `src/bridge.ts`, `src/client.ts`, `src/host.ts` (92 lines) | App token read from `init`; typed host calls |
| Grid and rendering | `src/ui/Grid.tsx`, `src/ui/gridctl.ts` (182 lines), `src/ui/render.tsx` (235 lines) | Transform layout, keyboard edit, seven templates, SVG chart |
| Builder and gallery | `src/ui/Builder.tsx` (236 lines), `src/ui/Gallery.tsx`, `src/ui/Dialogs.tsx` | Path picker, live preview, export and import, reset, settings |
| Agent prompt | `src/core/prompt.ts`, `src/core/inbox.ts` | Spec format handed to the agent; queue file |

## 2. Mature references

| Product | What makes it feel mature | Source |
| --- | --- | --- |
| Grafana 12.4 | Dynamic dashboards with tabs and auto grid layout (public preview). Visualization suggestions are the default way to pick a panel. A controls menu cuts toolbar clutter. Templates for new dashboards (preview). Time-range pan and zoom. | [Grafana 12.4 what's new](https://grafana.com/docs/grafana/latest/whatsnew/whats-new-in-v12/whats-new-in-v12-4.md) |
| Apple macOS Tahoe widgets | Three sizes chosen by Control-click. Add from a searchable gallery. Each widget has its own Edit. Some widgets are interactive (check off reminders, toggle scenes). A guide recommends about 5 to 10 desktop widgets. Style options: light, dark, clear, tinted. | [macOS Tahoe widgets guide](https://macos-tahoe.com/blog/macos-tahoe-widgets-customization-complete-guide-2025/) (third-party summary of Apple's features) |
| Notion Home (2026) | One start page for recent documents, activity updates and calendar events, described as the central place to start a session. The source does not say whether sections can be hidden. | [Notion Home post](https://matthiasfrank.de/en/notion-updates/improved-notion-home-with-better-layout-calendar/) (third-party) |
| Apple Live Activities (HIG) | Glanceable content only. Keep interactivity to one element. End the activity when its task ends. Keep sensitive content off glanceable surfaces. Alert only for essential updates. Relevant to Needs you and Activity tiles. | [Apple HIG, Live Activities](https://developer.apple.com/design/human-interface-guidelines/live-activities.md) |

Reading: Grafana sets the bar for editing a grid and for several pages. Apple sets the bar for size discipline and limited interactivity. Notion's start page is the closest model for the default layout.

What makes each one feel mature, beyond the feature list:

- **Grafana (sourced).** The 12.4 notes stress fewer toolbar controls (a single dashboard controls menu) and a suggestion-first panel picker, which are the polish targets for Mini's edit bar. Variables and time-range navigation are dashboard-wide controls, so one view can be re-scoped without editing it.
- **Apple widgets (sourced).** Size is picked from a small fixed set (Control-click), each widget is edited from itself, and Apple's guidance is to keep the desktop to roughly 5 to 10 widgets. Interactive widgets are limited to simple actions.
- **Notion Home (sourced, thin).** It leads with recent documents, activity and calendar, so the page is useful before anything is configured. The source does not describe speed or editing.
- **Live Activities (sourced).** Speed of reading matters more than density: concise content, a single interactive element at most, and an automatic end. These rules fit the Needs you and Activity tiles, which should show a count and the top items, not whole lists.
- Not sourced, general practice to check in the product: updates arrive without a reload, empty states offer the next step, and each widget shows its own loading, stale and error state. Mini's Dashboard already does the last two (`src/ui/Grid.tsx`).

## 3. Original Mini and Aside equivalents

| Capability | Original Mini (`/home/claude/orig-mini`) | Aside (docs.aside.com) | Mini today |
| --- | --- | --- | --- |
| Start page or dashboard | None. The README and Sources have no dashboard. The browser's New Tab is the only start surface (`App.swift`). | New-tab sidebar lists past chats (changelog, 2026-09-29). Sync chip on the new tab (2026-10-21 and 10-22). No widget system in the 2026 changelog. | One Dashboard view per workspace |
| Needs-you surface | Agent approvals inside Agent and the island (README "Harness" and "Team board" sections) | Not documented | Summaries via `activity.read`; no decide action |
| Activity surface | "Agent chats and activity" internal pages (README; `InternalPages.swift`) | Not documented | Recent activity widget |
| Routine history | Runs show in activity as "Routine: name" (README) | Routine runs that are waiting appear in history (changelog, 2026-10-29) | Not on the Dashboard; Recipes supplies `next-routines` |
| Agent-built widgets | Not in the original | Not documented | `dashboard.widget.add.v1` plus the builder |

What Mini must match: a fast start surface with the composer, pending requests, and recent activity. Aside's public material has no widget system, so this is a place where Mini can lead.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | Needs you keeps "can't list" text and a session-wide latch after one forbidden reply, even after `activity.read` is granted | The headline widget on the default layout looks broken when the grant exists | P1 | S | With `activity.read` granted and one pending request, the widget lists it within 30 s with no reload. With the grant revoked it states the reason and retries on each refresh | None. Host side is done (api.rs 912 to 922); confirm the install flow grants `activity.read` |
| D2 | Widgets refresh by polling only, with a 30 s floor. Requests and activity do not update live | Stale status on a start page. Grafana and Apple widgets update live | P1 | M | A new pending request appears in Needs you within 5 s while the Dashboard is visible | Host event for app-visible requests. CONTRACT 7 sends request events to an app only for its own actor |
| D3 | Agent-added widgets wait until the view is next opened | The agent reports success while nothing changes on screen | P2 | S | When the view is open but hidden, the queued spec is applied within 5 s. When it is closed, the agent reply says so | `keepAlive: true` on the `main` view (CONTRACT 5) so the frame keeps consuming the inbox |
| D4 | One dashboard per workspace, no tabs or second page | Grafana tabs; users with many widgets | P2 | M | Create, rename, switch and delete up to 8 dashboards per workspace. Each keeps its own layout and inbox | None (storage key scheme only) |
| D5 | Workspace summary shows dashes for sessions, and the app count depends on `GET /apps` | A second-tier widget looks unfinished | P2 | S | Installed-app and open-session counts are shown when the host allows them | DB2 (open) |
| D6 | Removing a widget or Reset cannot be undone | Users expect undo for removals in dashboards | P2 | S | Remove shows a toast with Undo for 8 s that restores the same instance (id, size, settings) | None |
| D7 | Charts have an aria summary and a hover tooltip but no table alternative | Screen-reader users and anyone who needs exact values | P2 | S | Each chart has a "View data" toggle that shows the same points as a keyboard-reachable table | None |
| D8 | No palette entry or shortcut to open the Dashboard | Power users expect keyboard routes (Linear, Raycast) | P2 | S | "Open Dashboard" appears in the command palette from any app | Shell palette registration, not specified in CONTRACT |
| D9 | Each view-initiated read is written to Activity, so refreshing widgets fills the log | Log noise hides what the person did | P2 | S | A full refresh of 10 read-only widgets adds no Activity rows | CHANGE_REQUESTS RC5 (host-core) |

## 5. Quick wins (each under a day)

1. Re-probe requests on each refresh and drop the session latch. Replace the "can't list" text with the actual reason from the host (D1).
2. Add an Undo toast for widget removal, restoring the same instance (D6).
3. Add a "View data" table toggle to chart widgets (D7).
4. Skip refresh for widgets scrolled out of view, using an IntersectionObserver, to cut host calls on long dashboards. The scheduler currently pauses only when the whole view is hidden.
5. Add "Copy JSON" to a custom widget's menu, reusing the export format, so people can share a widget (no import UI needed beyond the existing one).
6. Show the queued-widget count in the toolbar when the inbox is not empty, so agent-added widgets are visible (D3, partial).
7. If the shell exposes app palette commands, register "Open Dashboard" (D8).
8. Show `updatedAt` as a relative time in each widget footer if it is not already shown, so stale data is visible.

## 6. Open questions for the owner

1. Start page or pane app? Should the Dashboard replace the browser's New Tab as the default start surface, or stay an opt-in view? This decides how far D2 and D3 must go.
2. Inline decisions: may Needs you approve or deny requests? Today deciding stays with the person in the shell (api.rs line 914). Confirm or change; this decides whether D1 is a read-only fix.
3. Live updates: is a 30 s floor acceptable for v1, or must requests and activity push to the Dashboard? Push needs a host event change.
4. Multiple dashboards: needed for v1 (D4), or is one per workspace enough?
5. Default layout for new users: keep the four defaults, or start empty with suggestions?
6. Agent-built widgets: should they apply while the Dashboard is closed (needs `keepAlive`), or only when it is opened?
7. Reset and new apps: keep the current rule (defaults stop joining after the first edit), or ask the person before new app widgets appear?
