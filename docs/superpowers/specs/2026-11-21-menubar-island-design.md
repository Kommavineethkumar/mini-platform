# Live menu bar and notch island — design

Date: 2026-11-21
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
  main-window memory (`state/islandActivities.ts`, `state/status.ts`). This is deliberate: the host
  keeps no list and the events socket has no replay, so the main shell is the single owner.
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

**B. The popover becomes a real Mini surface (chosen).** It is told what to show by the main shell,
which already owns every piece of live state, and it draws existing components. Its actions go back to
the main shell to be performed. Apps opt in through a `menubar` placement. The notch is a second small
panel on the same footing. More plumbing first, then developers get the menu bar almost for free.

**C. The menu bar as a bundled, replaceable Mini app in a frame.** Most flexible, but needs all of B
plus app hosting in the popover, and an app token cannot decide approvals, so those controls would be
Mini's anyway. Deferred; B is built so it can follow.

## Design

### 1. One owner, relayed: the glance model

The code already decides who owns live state. `mini-caps/src/notify.rs` says the host "keeps no state;
the shell owns the registry", and `state/islandActivities.ts` says the main shell is "the single owner
of what is live" so that no restart can leave two copies that disagree. The fold itself lives in
`@mini/sdk/activities` with shared contract cases. An earlier draft of this design added a second
registry in the host; that would have broken this rule, so it was dropped.

The main shell webview exists for the whole life of the process: with background running, closing the
main window hides it (`app.rs:914`), and a login launch builds it hidden (`app.rs:375-393`). So the
main shell stays the one owner, and the popover and the notch become presenters that are told what to
show, exactly as the Island app is, over the relay the command palette already uses
(`ShellIpc::PaletteDispatch` → `palette_dispatch_script`).

- New `state/glanceModel.ts` in the shell: a pure function from existing state to one serialisable
  `GlanceModel { v, audience, requests, activities, status, widgets, actions, counts }`. It reuses
  `buildPresented` and `forAudience` for activities, `redactWidgetOutput` for widgets, and the existing
  request and status signals. Redaction for locked, Presenting and Do Not Disturb is applied here, once,
  before anything leaves the main window.
- The main shell publishes the model to native whenever it changes (coalesced, and only when the
  serialised model differs): `postDesktop({ type: "glance", model })`.
- Native caches the latest model and pushes it into the popover and notch windows when they become
  ready and on every change (`glance_script`). Native reads only `counts` from it, to decide the tray
  badge and whether the notch has anything to show.

### 2. Actions come back the same way

- The popover and notch send `glance.act { kind, ... }` to native, which forwards it to the main shell
  (`glance_dispatch_script`). The main shell performs it with the functions it already has:
  `api.decide` for a request, `routeAct` for an activity action, the existing action invoker for a
  pinned action, and the existing open-app and open-request navigation.
- A widget row may carry `library: true` (added later, round one hundred and thirty-six): the widget stopped because the
  person took back an area it needs, and the row offers Open in Library, sent as `{ kind: "open", target: { library: appId } }`.
  The main shell opens the app's page in the Library, and only when the model it last published has such a row for that app.
  The field is optional; a presenter that does not know it ignores it.
- The result goes back as a short `glance.result { id, ok, message? }` so a failed decide is shown in
  place. Success needs no special handling: the model changes and is pushed.
- Menu bar widgets are watched by the main shell under a new holder, `"menubar"`, only while the
  popover is open and the session is unlocked, as `TopbarWidgets.tsx` does for the top bar. Native
  tells the main shell when the popover opens and closes.
- The popover and notch never call the host API. They keep the init script they have today but use
  none of it beyond the window id, which keeps the surface that touches the shell token unchanged.
- If the main shell has not published yet (first moments after launch), the popover shows the native
  snapshot it already receives: state, counts, and the fixed rows.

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
  floating panel builder as the popover and fed the same glance model.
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

- No new token kind, no new host endpoint, and no new window that uses the shell token.
- The glance model is redacted in the main shell before it is published, so native and the two
  presenter windows only ever hold what may be shown.
- `glance.act` is checked in the main shell against the current model: an action is performed only if
  the request, activity action or pinned action it names is present and allowed in place. A stale or
  forged message does nothing.
- Deciding a request from the popover records `decided_by` as the user and `via: "menubar"` (the
  record already has a `via` field), so the audit trail shows where the decision was made.

### 7. Testing

- `mini-contract`: placement validation accepts `menubar`; schema test regenerated.
- `mini-host`: `island.notch` setting validation and its place in the background snapshot; `via`
  recorded on decide.
- `mini-desktop` (`--lib`): notch geometry maths from screen rectangles as a pure function; the action
  handler's hide/keep-open decision; script escaping for any new script.
- Shell (vitest): the glance model (what shows, ordering, caps, which requests may be allowed in
  place, each redaction state), the `glance.act` guard, the customise model, and the island compact
  and expanded selectors.
- Manual on macOS: popover live update with the main window closed; allow and deny; an activity
  action; the notch on a notched display and on an external display; toggling the setting.

## Order of work

Each piece is committed and verified on its own.

1. The glance model, its relay through native in both directions, and the action guard.
2. The live popover drawn from the model, including in-place approvals and activities.
3. `menubar` placement in the contract, SDK, schema and docs; settings; the customise dialog; bundled
   manifests.
4. Notch island: native geometry and window, the island page, the setting.

## Left to the builder

- Exact visual styling within the existing kit tokens and the Liquid Glass fallback rules.
- Which bundled apps gain `menubar` placements, decided by reading each manifest.
- Whether the tray badge is an alternate template image or an overlay, whichever the existing tray
  code makes simpler.
