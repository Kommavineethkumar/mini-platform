# Live menu bar and notch island — design

Date: 2026-11-22
Branch: `menubar-island`
Status: approved direction (approach B); details below marked "my call" were chosen by the builder and are open to correction.

## Intent

Mini's menu bar popover is a small static menu: a status line, three count tiles, four shortcut rows,
Open and Quit. It cannot act on anything; the Approvals tile only opens Mini. Meanwhile the main window
already has rich, per-app, customisable glance content (Island activities, widgets, status items, fixed
top bar actions) that never reaches the menu bar, even though `docs/design/app-kinds.md` §9.1a (D27)
says it should.

The person wants the menu bar to be a first-class Mini surface: live, proactive, actionable in one click,
current while Mini runs in the background, open to Mini app developers, and also available as a
"Dynamic Island" at the MacBook notch that can be switched on or off in Settings.

## Goals

1. The popover shows live content from Mini and from apps, and updates without being reopened.
2. Pending approval requests can be allowed or denied in place.
3. Island activities appear with their action buttons, and pressing one reaches the app.
4. App developers opt widgets and status items into the menu bar with a new `menubar` placement; nothing
   else is needed for an existing widget or activity to appear there.
5. The person chooses what appears, per app, the same way "Customize actions" works for the top bar.
6. A notch island panel on macOS shows the leading activity compactly and expands on hover, with a
   Settings toggle.
7. Everything shown follows the existing glance and redaction rules (locked session, Presenting,
   Do Not Disturb).

## Non-goals

- The top bar inside the Mini window does not change.
- The menu bar is not yet a replaceable bundled app (approach C). The surface is built so a presenter
  app could take over later, as the Island app does for the top bar island; that is a separate project.
- No arbitrary app frames in the popover. "Data before frames" (`app-kinds.md:32`) holds: apps
  contribute validated data and Mini draws it.
- No popover on Linux (there is none today; the tray menu stays as it is).
- No media controls, file tray, clipboard history or other dynamicnotch.tech features that are not
  already Mini content. Apps can add such things later through activities and widgets.

## Anti-goals

- A second source of truth for approvals, activities or widgets. The popover and the notch read the
  same host state as the main window.
- Handing the popover or notch anything an app iframe could reach. The shell token stays in the top
  frame, as today.
- A menu bar that makes noise. Proactive means current and actionable, not attention-seeking: no
  animation loops, no sound, nothing that ignores Do Not Disturb.

## Constraints found in the code

- The popover is a webview in the desktop process, loaded as the shell with `?menubar=1`
  (`crates/mini-desktop/src/ipc.rs:245`). `build_aux` (`native.rs:1847`) already gives it the same
  init script as every other window (`scripts::shell_init_script_for`, `native.rs:1866`), so it
  already holds the shell token and host URL. It simply never boots: `store.ts` takes the
  `initAuxiliary()` path. No comment says this is deliberate.
- `POST /requests/{id}/decide` requires the shell token (`need_shell()`); so do `widgets/watch`,
  `widgets/detail` and `PUT /settings`. The popover qualifies.
- Island activities and status items exist only as events (`island.activity`, `status`) and are held in
  main-window memory (`state/islandActivities.ts`, `state/status.ts`). The host keeps no list and the
  events socket has no replay, so a window that connects later starts empty.
- Widget placements are a closed set, `["topbar","sidebar","dashboard"]`, validated in
  `mini-contract/src/widgets.rs`, mirrored in `sdk/types/widgets.ts` and
  `sdk/types/manifest.schema.json` (a Rust test compares the schema). Status placements are a second
  closed set (`sdk/types/surfaces.ts`, `mini-contract/src/surfaces.rs`).
- The tray icon exists only while "Keep Mini running in the background" is on (`tray.rs:4-5`).
- Desktop learns settings only through `mini_host::background::Snapshot.prefs` via the `bgrun` watcher.
- There is no notch code: nothing uses `NSScreen.safeAreaInsets` or `auxiliaryTopLeftArea`.
- Budgets from `docs/AGENTS.md`: prefer existing workspace dependencies, binary ≤ 25 MB, idle RSS
  ≤ 40 MB. Clippy is run per crate, never `--workspace`.

## Approaches

**A. Bigger native snapshot.** Native pushes widgets, activities and approvals to a popover that only
draws. Quick, but every new kind of content and every action needs hand-written native code, and
developers get nothing beyond what Mini hard-codes. Rejected.

**B. The popover becomes a real Mini surface (chosen).** It boots a slim shell with the token it
already has, reads the same host state and events as the main window, and draws existing components.
Apps opt in through a `menubar` placement. The notch is a second small panel on the same footing.
More plumbing first, then developers get the menu bar almost for free.

**C. The menu bar as a bundled, replaceable Mini app in a frame.** Most flexible, but needs all of B
plus app hosting in the popover, and an app token cannot decide approvals, so those controls would be
Mini's anyway. Deferred; B is built so it can follow.

## Design

### 1. Host: a glance registry (`mini-host`)

The structural gap is that live activities and status items have no home in the host. Fix that once
rather than relaying main-window memory over IPC (which would fail exactly when the main window is
closed, the case that matters most).

- New module `mini-host/src/glance.rs` holding, in memory, the current activities and status items,
  keyed by app. It is updated at the two places that emit today: `mini-caps/src/notify.rs`
  (`notify/activity`, `notify/status`) and `mini-host/src/proactive.rs`.
- Activities are dropped on `end`, when their app is uninstalled or disabled, and when they pass their
  own expiry. The registry is bounded per app (my call: 8 activities, 4 status items, matching the
  shell's existing status cap) so a misbehaving app cannot grow it.
- New endpoint `GET /api/v1/glance` (shell only) returning
  `{ activities: [...], status: [...], requests: { pending: n } }`. Events are unchanged; a window
  takes the snapshot once, then applies events.
- The main window also adopts the snapshot at boot, so a reloaded main window no longer loses live
  activities. This removes a real existing defect rather than adding a parallel path.

### 2. Shell: a shared glance session

- New `state/glanceSession.ts`: a small boot used by auxiliary surfaces. It reads the token and host
  URL from the init script, fetches `GET /glance` and pending requests, opens the events socket, and
  exposes signals for activities, status items, pending requests, placed menu bar widgets, and the
  lock/presenting/DND state. It deliberately does not load the app list UI, layout, panes or agents.
- The existing reducers are reused, not copied: `receiveActivity`, the status reducer, `pendingRequests`
  and `watchWidgets` are called from both the main boot and the glance session. Where they currently
  reach into main-only state they are split so the pure part is shared.
- Widget watches run only while the popover is visible and the session is unlocked, as
  `TopbarWidgets.tsx` already does for the top bar. The events socket stays open while the popover
  window exists so counts and activities are current the moment it opens.
- Reconnect uses the same backoff as the main window. If the host is unreachable the popover falls
  back to the native snapshot it already receives and says it is reconnecting.

### 3. The popover

Layout, top to bottom (360 wide; height fits content up to 560, then the middle scrolls):

```
┌──────────────────────────────────────────┐
│ ● Active                    Pause  ⌘K  ⚙ │  header: state, pause/resume, palette, settings
├──────────────────────────────────────────┤
│ NEEDS YOU                                │
│  Agent wants to run "deploy staging"     │  pending requests, newest first, max 3 then "2 more"
│  Medium risk · Agent · 2m     Deny Allow │
├──────────────────────────────────────────┤
│ NOW                                      │
│  ◐ Build #214  62%            Stop  Open │  Island activities, by priority, with their actions
│  ⏱ Focus timer 12:40          Pause      │
├──────────────────────────────────────────┤
│ Capital  ▲ 2.1%   Tasks 4 due   CI ✓     │  status items and glance widgets (menubar placement)
├──────────────────────────────────────────┤
│ [New note] [Start voice] [Run routine]   │  pinned quick actions
├──────────────────────────────────────────┤
│ Open Mini      Customize…      Quit Mini │
└──────────────────────────────────────────┘
```

- **Needs you.** Each pending request shows summary, app, risk and age, with Deny and Allow. Allow
  sends `AllowOnce`. My calls: High-risk requests, and the Credential, Install and Update kinds, show
  "Review in Mini" instead of Allow, because they need detail the popover cannot show honestly;
  Question requests show "Answer in Mini". Deny is always available. A decided request leaves the
  list when `request.decided` arrives, not optimistically, so a failed decide is visible and is
  reported in place.
- **Now.** The same `IslandCard` the top bar island uses, given the activity list and a dispatch
  function. Action buttons go back to the app exactly as they do from the top bar.
- **Glance row.** Status items and widgets whose manifest lists `menubar` and which the person has
  placed. Widgets render at the existing `glance` level via `topbarChip`; clicking one opens its app.
- **Quick actions.** Actions the person pinned from apps' declared `topbar.actions` (see 4).
- Sections with nothing in them are not drawn. With nothing at all the popover shows the header, a
  one-line "All quiet", and the footer.
- **In-place actions no longer close the popover.** Navigation actions (Open Mini, Settings, open an
  app, palette, voice) still do. This changes the native handler, which today hides first for every op.
- **Locked, Presenting, DND.** Locked: the existing redacted card, with counts only. Presenting:
  content is replaced by counts, as widgets already are (`redactWidgetOutput`). DND: content shows,
  and the tray badge is suppressed.
- **Tray badge.** The status item shows a small dot when a request is pending or an activity is marked
  urgent (my call; uses the existing snapshot path, no new native drawing beyond an alternate icon).
- Keyboard: Tab order follows the layout, Escape closes, Enter activates; request rows are announced
  through a live region, following the shell inbox precedent.

### 4. Contract: the `menubar` placement and customisation

- `menubar` is added to widget placements and to status placements, in `mini-contract`, `sdk/types`,
  the manifest JSON schema and `docs/CONTRACT.md` §3.7 and the status section. Default placements do
  not change, so no existing app appears in the menu bar until its manifest says so.
- Activities need no placement: an activity is already a consented, glance-level, time-bound thing and
  D27 lists activities in the menu bar. They appear by default and can be hidden per app.
- New core settings, saved through the existing `PUT /settings`:
  - `menubar.widgets` — placed widgets, same shape as `topbar.widgets`, max 4 (my call).
  - `menubar.actions` — pinned quick actions as `{app, action}` pairs, max 6 (my call).
  - `menubar.apps.<appId>` — per-app choices `{activities?: bool, status?: bool}`, using the same key
    hashing as `topbarSettingKey`.
- "Customize…" opens a dialog in the main window (the popover is too small to edit in) modelled on
  the "Customize actions" dialog: per app, toggle activities and status, add or remove its menu bar
  widgets, pin or unpin its actions, and reset to default. The widget gallery gains "Menu bar" as a
  target for widgets that list it; `placeWidget` learns the fourth target.
- Bundled apps that already have suitable glance content (to be confirmed per app during the build;
  at least Island's own activities and the widgets already placed in the top bar by default) add
  `menubar` to their manifests so the surface is useful on first run.
- Developer docs: `docs/APPS.md` gains a short "Menu bar" section showing the one-line manifest change
  and what the person sees.

### 5. The notch island (macOS)

- A third auxiliary window, `island`, loaded as the shell with `?island=1`, built with the same
  floating panel builder as the popover and the same glance session.
- Geometry comes from `NSScreen`: on a screen with `safeAreaInsets.top > 0` the notch rectangle is the
  gap between `auxiliaryTopLeftArea` and `auxiliaryTopRightArea`. Compact, the panel is a black pill
  extending a little either side of the notch, showing the leading activity's icon on the left and its
  compact value on the right, so it reads as part of the notch. On hover or click it grows downward
  into a card showing that activity's expanded part and actions, plus a pending-request row if there
  is one. It collapses when the pointer leaves.
- On a screen without a notch (my call) it is a small pill centred under the menu bar, shown only
  while there is something to show.
- With nothing to show it is invisible and ignores the mouse, so it never blocks the menu bar.
- Window level sits above the menu bar; it joins all Spaces and stays out of the window cycle, as the
  popover does. It is hidden in full-screen video and while Presenting.
- It follows the screen with the menu bar and repositions on display changes.
- Setting: `island.notch`, boolean, default off, in Settings → Background beside "Keep Mini running",
  labelled "Show the Island at the notch". On Windows and Linux the row says it is available on Mac.
  It travels to desktop as a new field on `background::Snapshot.prefs`, the same way `keep_running`
  does, so toggling it takes effect without a restart.
- Unlike the tray icon, the notch island does not require background running: it exists whenever
  Mini runs and the setting is on.
- Uses only public AppKit API through the objc2 crates already in the workspace.

### 6. Security and privacy

- No new token kind. The popover and notch windows already receive the shell token in the top frame
  through the init script; neither hosts app iframes, so nothing new can reach it.
- `GET /glance` is shell-only. Activities and status items in it are the same data the shell already
  receives as events.
- Deciding a request from the popover records `decided_by` as the user and adds `via: "menubar"` (the
  record already has a `via` field) so the audit trail shows where the decision was made.
- Redaction rules are applied in the shared glance session, so both surfaces get them from one place.

### 7. Testing

- `mini-contract`: placement validation accepts `menubar`; schema test regenerated.
- `mini-host`: glance registry (start, update, end, expiry, per-app cap, uninstall) and the endpoint's
  auth; `island.notch` setting validation; `via` recorded on decide.
- `mini-desktop` (`--lib`): notch geometry maths from screen rectangles as a pure function; the action
  handler's hide/keep-open decision; script escaping for any new script.
- Shell (vitest): glance session reducers, the popover model (what shows, ordering, caps, which
  requests may be allowed in place, redaction states), the customise model, and the island compact
  and expanded selectors.
- Manual on macOS: popover live update with the main window closed; allow and deny; an activity
  action; the notch on a notched display and on an external display; toggling the setting.

## Order of work

Each piece is committed and verified on its own.

1. Host glance registry and endpoint; main window adopts the snapshot.
2. Glance session and the live popover, including in-place approvals and activities.
3. `menubar` placement in the contract, SDK, schema and docs; settings; the customise dialog; bundled
   manifests.
4. Notch island: native geometry and window, the island page, the setting.

## Left to the builder

- Exact visual styling within the existing kit tokens and the Liquid Glass fallback rules.
- Which bundled apps gain `menubar` placements, decided by reading each manifest.
- Whether the tray badge is an alternate template image or an overlay, whichever the existing tray
  code makes simpler.
