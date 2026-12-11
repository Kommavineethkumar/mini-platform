# Gap: shell.html + sidebar.html vs shipped Mini (third pass: all 67 rows read; ROOMS-SPEC in section 11)

**Read this first.** The six parallel research agents hit the concurrent-subagent limit and produced nothing. This file is built from what I read myself in this session. Evidence levels:

- **V** = I opened the shipped file and confirmed the behaviour named.
- **F** = a shipped file exists and matched keyword greps. I did **not** read its logic, so depth is unconfirmed. This is the same weakness as the earlier name-grep pass, only one step better.
- **M** = no shipped counterpart found after searching.

Not done: reading ROOMS-SPEC.md, the screens listed in screens.html (01, 02, 44, 45, 52, 54-58, 62, 84, 85), or the 34 SHL flows line by line. Nothing is classified "Shipped (matches)" for a flow that has only F evidence. Those are marked **Present?**.

Flow content lives in `docs/design/mini-vision/flows-data.js`, in the `window.MINI_FLOWS` array. Each flow has `id`, `area`, `steps`, `where` and `isNew`. The renderers are in `shell-flows.js` and `sidebar-flows.js`. 34 SHL flows and 33 TAB flows were extracted (67, which matches the brief).

## 1. Flow table

`File` paths are relative to `ui/shell/src/` unless stated. No line refs are given where I did not read the code.

### Shell (SHL)

| Id / title | Status | Shipped file(s) | Evidence / missing |
|---|---|---|---|
| SHL-01 Window chrome per platform | **Partial (V)** | frame/WindowCaption.tsx:4-20, crates/mini-desktop/src/titlebar.rs:13-60, styles.css:499-503 | Read. macOS: transparent title bar, traffic lights placed by `macos::place_traffic_lights` (titlebar.rs). Linux: native WM bar. Windows: `Frameless`, and the shell draws Minimize / Maximize / Close (WindowCaption.tsx) that post `window` ops; Close now goes through the shell's close ask (SHL-32). **Missing: Snap Layouts on hover of Maximize.** Needs the Rust host to answer the Windows maximise hit-test (`WM_NCHITTEST`/`HTMAXBUTTON`); not built here because this lane makes no Rust changes. Visual: caption width 46 px vs vision 44 px; hover `currentColor 10%` vs vision `var(--hair)`. |
| SHL-02 Top band anatomy | **Partial (V)** | frame/TopBand.tsx, frame/AppUpdateBand.tsx, TopbarActions.tsx, TopbarWidgets.tsx, BrowserBand.tsx | Read. Band has sidebar toggle, title/workspace, Browser chrome (`BandLeft`/`BandRight`), island centre, app action strip with More and Customize, widgets, inbox, layout buttons and picker. **Built:** a band-level Mini update icon (`AppUpdateBand`) shows while the host's check says a newer Mini exists and opens Settings › About (tested in AppUpdateBand.ui.test.ts). **Different:** (1) collapse order: vision drops widgets at ≤860, island at ≤700, workspace+actions at ≤560 into a More menu; shipped hides the title at ≤1000 and widgets at ≤720, widget text at ≤900, the island never hides, and only the Browser controls fit by measurement. (2) Focus ring offset 2 px vs vision 1 px; vision "pressed" = accent-wash fill, shipped = `scale(.97)`. S. |
| SHL-03 Open app in pane | Shipped (V) | frame/sidebar/dnd.ts:235-250, frame/Panes.tsx:112-120 (`PaneHeader`) | V. `openView` with a pane slot; replaces a pane when the layout is full, otherwise goes beside. Pane header (`PaneHeader`, Panes.tsx:235) shows title and actions. |
| SHL-04 Split by dragging | Shipped (V) | frame/Panes.tsx, dnd.ts:235 (`cols.length < l.mode`), dropZones.ui.test.ts | Drop zones are `TabDropZone` (Panes.tsx:289) and the PANE_GAP hairline track (Panes.tsx:305). Hover highlight of the seam not confirmed. |
| SHL-05 Resize with detents | Shipped (V) | frame/Panes.tsx (`columnDetents`, `onDoubleClick`), panesDetent.ui.test.ts | Detents 25/33/50/67/75 (Panes.tsx:5), dblclick resets widths (Panes.tsx:610, state/layout.ts:251), glide transition with reduced-motion off-switch (styles.css:135-137). Nothing missing found. |
| SHL-06 Dock a pane | Shipped (V) | frame/Panes.tsx (`DEFAULT_DOCK`, `clampDock`, `setDockHeight`, `MIN_DOCK`) | Dock under columns: dblclick resets height (Panes.tsx:617), MIN_DOCK, command `pane.dock` (paneCommands.ts:53), arrow-down docks (paneCommands.ts:41). |
| SHL-07 Sidebar panel (agent) | **Shipped (V)** | state/agentPanel.ts, state/store.ts `toggleAgentPanel`/`agentPanelOpen`, frame/Sidebar.tsx (`sidePanelRoom`), frame/TopBand.tsx | Read. The Agent manifest has a `panel` view with slot `sidebar-panel`; the sidebar renders it, drop and "Move to side panel" move it there. **Built:** the band's Agent button now opens the Agent as the single sidebar panel when the sidebar shows in full and the panel is free (else as a pane, as before), reads "Close agent panel" while it is in either place and closes it on a second press (`agentPanelStep`; tests agentPanel.test.ts, agentPanel.ui.test.ts). Not built: the mock's "current task" summary at the panel's top (the Agent app's own view). |
| SHL-08 Move view / swap panes | Shipped (V) | frame/paneCommands.ts | `pane.toNewPane`, `pane.swapNext` (paneCommands.ts:45-47); layout glide via styles.css:135. |
| SHL-09 Pop pane out | Shipped (V) | frame/PopWindow.tsx, state/popWindows.ts | PopWindow.tsx:4-6: slim title bar, sidebar closed until asked (`runtimeSidebarOpen`), single-view window hides pane header. |
| SHL-10 Detach/attach/merge windows | Shipped (V, merge glow unconfirmed) | frame/RuntimeSwitcher.tsx (115 lines), frame/commands.ts (`detachPane`, "Windows & runtimes…") | RuntimeSwitcher.tsx:2-4: Up/Down, Enter focus, A attach, Esc, merge all, open Lab. The glowing-edge merge banner in the flow was not located. |
| SHL-11 Window magnet | Shipped (V) | frame/MagnetOverlay.tsx (121 lines) | V. Merge, Show preview, Switch side and Dismiss in the banner; glowing bar on the facing edge, brighter the closer the windows are (`.magnet-edge`, MagnetOverlay.tsx:3). |
| SHL-12 Layout & Runtime Lab | Shipped (V) | pages/LayoutLab.tsx, state/pages.ts | V. Six steps (`LAB_STEPS`, LayoutLab.tsx:18); each watches real shell state and ticks itself, by hand or with its button (LayoutLab.tsx:2, 123). |
| SHL-13 Pick an arrangement | Shipped (V, preset set unconfirmed) | frame/LayoutPicker.tsx (266), `ARRANGEMENT_PRESETS`, state/layoutMode.ts | `ARRANGEMENT_PRESETS` (commands.ts:171) drive palette commands and LayoutPicker. Whether the six presets equal the flow's list was not compared. |
| SHL-14 Save current layout | Shipped (V) | frame/layoutEdit/SaveDialog.tsx, state/savedLayouts.ts | state/savedLayouts.ts:131 kinds structure / bundle / recipe; `saveCurrentLayout` and `SavedGlyph` in LayoutPicker.tsx. |
| SHL-15 Apply/rename/delete saved layout | **Partial (V)** | LayoutPicker.tsx (`RenameField`), sidebar/PinnedLayouts.tsx, savedLayouts.ts | Read. Rename in the band's picker and (now) in a pinned layout's sidebar menu (Rename… turns the row into the same name field; the rail has none); Delete with Undo for 10 s from both; Apply with Undo; skipped apps named in the toast. **Missing:** the mock's "Install … first?" step (applying a layout that needs a missing app offers to install it): the layout applies without that app and names it. |
| SHL-16 Pin layout in sidebar | Shipped (V) | frame/sidebar/PinnedLayouts.tsx (72) | PinnedLayouts.tsx:1-8: list with glyph, name, hint, menu; rail icons; strip applies attach the stage first (`openOnStage`). |
| SHL-17 Share a layout | Shipped (V) | frame/ShareLayoutDialog.tsx, state/sharedLayouts.ts (`parseArrangement`, `arrangementOf`) | V: the dialog finds people and sends one DM, with a file fallback when too large. Parts are picked with `partsOf`/`pickParts` (ShareLayoutDialog.tsx:7, 31); "Pick at least one part" guard (sharedLayouts.ts:420). |
| SHL-18 Team layout | **Shipped (V, Portal server side not traced)** | frame/ShareLayoutDialog.tsx:1-3,38,66,93-102, state/sharedLayouts.ts:104-119,181-230,462-482 | Read. Dialog "Make "X" a team layout": target workspace or project the person manages (`manageable`), Suggested ("members can keep their own") or Fixed ("everyone sees it") (ShareLayoutDialog.tsx:101-102), parts; `publishTeam` refuses non-managers (sharedLayouts.ts:463) and PUTs `shellLayout` + `shellLayoutMode` (and the Dashboard part) to the Portal app config (:464-479). Members: a fixed layout is applied once per team value and cannot be unfollowed (:181,191,230). The Portal's own enforcement is a server claim (ShareLayoutDialog.tsx:3) not checked in this repo. |
| SHL-19 Receive shared layout | **Shipped (V)** | state/sharedLayouts.ts, LayoutPicker.tsx | Read. Received layouts: Preview, Save a copy, Apply, Accept proposal; params stripped; suggested/fixed. Applying one says "Applied <sender>’s “Name”." with Undo for 10 s (`showApplied`/`undoApplied`, layoutNamesUndo.test.ts). |
| SHL-20 Layout editor | **Shipped (V)** | frame/commands.ts:184, frame/layoutEdit/ShellEditor.tsx:1-5, Toolbar.tsx:117-128, Inspector.tsx:31,129,190-198, SaveDialog.tsx | Read. Palette "Edit layout" (`Mod+Shift+E`, commands.ts:184) → scope pick (Entire Mini / Pane / Area) → regions marked, click selects with px badges and drag handles (ShellEditor.tsx:1-5); Ghost / Skeleton looks (Toolbar.tsx:117-118); inspector with W/H, padding, margin, gap, radius, hide (Delete), move (Inspector.tsx:31,129,150); Cancel / Save… with scope (Toolbar.tsx:127-128, SaveDialog). Every vision step present. Vision label "Done" is "Save…" in shipped. |
| SHL-21 Layout edit scope | Shipped (V, headers only) | frame/layoutEdit/ScopeOverlay.tsx, SaveDialog.tsx | ScopeOverlay.tsx: scope kinds all / pane / area with dimmed cutout; SaveDialog applies to chosen workspaces. |
| SHL-22 Undo / restore default layout | Partial (V) | state/layoutHistory.ts (`HISTORY_LIMIT`, `LayoutHistory`), frame/commands.ts:186-187, frame/paneCommands.ts:61-71 | V. Palette commands "Restore default layout" and "Undo layout change" exist. Different: no confirm step; restore acts at once and a toast is the way back (paneCommands.ts:61). |
| SHL-23 Single-surface modes | Shipped (V) | state/layoutMode.ts (`LAYOUT_MODES`, `setLayoutMode`), frame/SkinExit.tsx | SkinExit.tsx:1-3: top-edge drag strip plus an exit pill that drops in on hover or focus. |
| SHL-24 Launcher strip | Shipped (V; return path: "Show full workspace", commands.ts:156; strip width sent to the window, stageMode.ts:58) | state/stageMode.ts, `stageStrip` in commands.ts, state/stageModeModel.ts:18 | V for the "Sidebar only" command ("Opening an app attaches the stage"). Width confirmed: `STRIP_WIDTH = 300` (stageModeModel.ts:18). |
| SHL-25 Start in the strip | **Shipped (V)** | state/stageModeModel.ts, state/stageMode.ts, pages/settings/General.tsx | Read. `resolveStage` returns `launcher-strip` when `paneCount === 0 && startInStrip`; the core setting `shell.startInStrip` is read at start; Settings › General › Window has "Start in the launcher strip" (from the next start; the host sends no change event for core settings). |
| SHL-26 Fill window / full skin | Shipped (V) | frame/commands.ts (`toggleSkin`, "Fill window (Full skin)"), frame/SkinExit.tsx:7 | V. Enter command plus "Exit full window" both as a command (commands.ts:158) and an on-screen button (SkinExit.tsx). |
| SHL-27 Focus mode | Shipped (V, fade unconfirmed) | frame/focusMode.ts (39), focusReturn.ts, resumeFocusCommands.ts | focusMode.ts: toggle, peek `Mod+Alt+\\`, Esc returns focus, screen-reader announcement. Chrome fade not found. |
| SHL-28 Restored session strip | Shipped (V) | frame/ResumeStrip.tsx | V. "Restored 3 panes…" strip; never hides on a timer, goes on dismiss (button/Escape) or first action in a pane (ResumeStrip.tsx:2-3, 23); focuses the active pane via `focusFrontView` (ResumeStrip.tsx:11, 27). |
| SHL-29 Lock Mini | Shipped (V) | frame/LockScreen.tsx, state/lock.ts, passphrase or recovery key (`recovery`) | LockScreen.tsx:2,58: own element on body, everything else made inert, passphrase or recovery key. |
| SHL-30 Narrow window | Partial (V) | `sidebarSheet` in frame/Sidebar.tsx | Panes cap by window width: 3 at 1280, 2 at 1100, else 1 (state/layout.ts:264); `sidebarSheet` signal exists. The vision's 800 px sidebar-to-sheet threshold was not found. |
| SHL-31 Overlays over native pages | **Shipped (V)** | state/occlusion.ts:1-21 (354 lines), crates/mini-desktop/src/ipc.rs:404,549-551,875,908 | Read. Overlays call `occlude(reason)`; the desktop either lifts the shell above the pages (macOS, masked to overlay rects) or swaps pages for snapshots, then hides the views and restores them after `RELEASE_DELAY_MS` (occlusion.ts:7-21). Host handles `occlude`, `occlusionPainted`, `overlayRects` (ipc.rs:549-551). Callers: Overlays, Palette, Panes, MagnetOverlay, BrowserBand, QuickStyle, AppFrame, Frame. Page scroll and drafts survive because the native view is hidden, not reloaded. Matches the vision's four-stage sequence; the vision's "occlusion off" toggle is a teaching device only. |
| SHL-32 Close window | **Partial (V)** | crates/mini-desktop/src/background.rs, state/closeAsk.ts, frame/closeWindow.ts, frame/closeMain.ts | Read. `close_decision` hides the main window when background Mini is usable or pop-outs remain, else quits. **Built (shell side):** closing the main window from Mini's own controls (Windows caption ×, ⇧⌘W, View › Close window, the sidebar menu, the window switcher) first reads the background setting and, when closing would quit Mini with work running, asks "Close Mini?" listing that work with "Close anyway" (tests closeAsk.test.ts, closeWindow.ui.test.ts). **Missing:** the same ask on the OS's own close (macOS red button, Alt+F4, title-bar ×), which the Rust host decides; not built because this lane makes no Rust changes. The tray staying glance-only (counts, fixed words) is an intentional privacy choice. |
| SHL-33 Split view from the Browser | Partial (V) | frame/Frame.tsx (`Ctrl/Cmd+Alt+\\` splits), paneCommands.ts swap, Omnibox "open beside" | The flow's chord is Cmd+Shift+\\, which shipped Mini uses for **Focus mode**: a key conflict, kept as is (moving Focus mode's chord is a product call). Split from the Browser works by Ctrl/Cmd+Alt+\\, the row menu and the Omnibox's "open beside". Restore-after-relaunch of the two-tab split not confirmed. |
| SHL-34 New window / drag tab out | **Partial (V)** | state/tabDrop.ts, state/store.ts, frame/Panes.tsx, state/nativeAppMenu.ts | Read. Dragging a Browser tab out tears it into a new window; with three panes the drop zone reads "New Window"; View › "Move to New Window"; merge back via MagnetOverlay / RuntimeSwitcher. **Missing:** ⌘N "new window": the Browser keeps one global active tab across windows, so a second Browser window would mirror the first; needs per-window Browser state. Sidebar rows other than Browser tabs cannot be torn out by dragging (`tabDropRequest` accepts only `dev.mini.browser`). S-M. |

### Sidebar (TAB)

| Id / title | Status | Shipped file(s) | Evidence / missing |
|---|---|---|---|
| TAB-01 New tab | **Shipped (V)** | frame/Frame.tsx:128, apps/browser/src/ui/Main.tsx:192,291,347, apps/browser/manifest.json:1904-1911, frame/sidebar/Thread.tsx:133-153 | Read. ⌘T maps to `browser.newTab` (Frame.tsx:128, Main.tsx:347), which opens a tab and focuses the address 50 ms later (Main.tsx:291). The sidebar "+" is the Browser's declared top-bar action `tab` "New tab" (manifest.json:1907-1910) drawn in the Thread app header (Thread.tsx:135-147). (The old note's `openNewTab`/`focusAddress` names do not exist in Sidebar.tsx.) Difference: the "+" shows only in the Thread layout's app header while the Browser is focused, not beside a room name. |
| TAB-02 Switch tabs | Partial (V) | frame/sidebar/Thread.tsx (ArrowUp/Down), frame/sidebar/rows.tsx (`PANE_LABEL`, `paneMark`) | Arrow keys and `PANE_LABEL` exist. No Cmd/Ctrl+1-9 handler found (grep Digit / Mod+N: none). |
| TAB-03 Close/reopen closed tab | **Shipped (V)** | apps/browser/src/closeUndo.ts, tabActions.ts (`undoCloseTab`), sidebar.ts, core/closed.ts, ui/shell/src/frame/sidebar/closeUndo.ts | Read. × on hover and Close in the row menu; closed ring of 20, private/agent/blank never recorded; ⇧⌘T restores address, title, group, pin, profile and scroll. **Built:** closing a tab (⌘W, the strip's ×, middle-click, a sidebar row's × or Close, Inbox Done) says "Closed “Title”." with Undo for 10 s, which reopens that very tab from the closed ring in its place and group; a private tab gets no Undo; an Undo that can no longer be done says so as an error (tests Main.closeUndo.test.ts, sidebar.test.ts, closeUndo.ui.test.ts). |
| TAB-04 Pin as favourite | **Partial (V)** | apps/browser/src/core/sidebar.ts:75, state/sidebarModel.ts:228, frame/sidebar/Arc.tsx:88-100, frame/Sidebar.tsx:362-367, sidebar.css:97-98, state/launcher.ts:135 | Read. Row menu "Pin tab / Unpin tab" (core/sidebar.ts:75); pinned tabs become tiles in the favourites grid with apps (Sidebar.tsx:362-367, `PinButton` Arc.tsx:93); click activates; apps pin via launcher.ts:135. **Missing:** drag a row onto favourites to pin (dnd.ts has no favourites target); the vision's "two rows max" cap (no limit in sidebarModel.ts:228; grid is 4 columns, sidebar.css:97). Visual: tile radius 10 px, min-height 40 px (sidebar.css:98). S. |
| TAB-05 Make a stack | **Partial (V)** | apps/browser/src/core/sidebar.ts:78-81,286-292, core/tabs.ts:80,159, frame/sidebar/Stacks.tsx:1-2,41-43 | Read. A stack is a Browser tab group. The row menu offers "Add to new group" / "Move to …" / "Remove from group" (core/sidebar.ts:78-81); "new" creates `Group N` around one tab (:289). It then shows as a pile in the Stacks lens and a bead on the Day spine. **Missing:** multi-select of tabs, a "New stack" step with name and colour or emoji (the name is always `Group N`), and rename in place: a `renameGroup` reducer action exists (tabs.ts:80,159) but nothing in apps/browser or ui/shell dispatches it. M. |
| TAB-06 Drag to stack/reorder/pane | **Shipped (V)** | frame/sidebar/dnd.ts:1-5,33-56,134-150,313-333, Stacks.tsx:41-43, Arc.tsx:21, rows.tsx:84 | Read. Rows drag before/after a row (`planMove`, hairline on dragover :108-117) or onto a folder / stack header (`dropOnFolder`, wired in Stacks.tsx:41-43 and Arc.tsx:21); the move goes to the app as `sidebar.move`, which republishes the count. Dragging past the sidebar edge turns into a pane drop (`rowOver`/`rowDrop` → `placeExternal`, dnd.ts:313-328). Alt+↑/↓ does the same from the keyboard with announcements. |
| TAB-07 Tidy loose tabs | **Partial** | Stacks.tsx:27-30 `tidyLoose` | V. Tidy sends a prompt to the Agent panel (`openView … prompt: tidyPrompt, send: true`). The vision has a review-groupings step, accept-all/edit, tabs flying into stacks and an Undo. None of those exist. Tidy is a hand-off, not a proposal UI. |
| TAB-08 Snooze | **Shipped (V)** | state/sidebarModel.ts (`snoozeChoices`), state/snoozePick.ts, frame/sidebar/SnoozePicker.tsx, Thread.tsx `SnoozeMenu` | Read. Tonight, Tomorrow, Weekend, Next week, and "Pick a time…" with date and time fields, checks for a past or far time, through the same `sidebar.snooze {until}` (snoozePick.test.ts, snoozePick.ui.test.ts). |
| TAB-09 Wake from Later | **Shipped (V)** | apps/browser/src/sidebar.ts:23,149-152, worker.ts:105-121, core/sidebar.ts:76,306,329, frame/sidebar/Inbox.tsx:23-37 | Read. A headless schedule `snooze.wake` runs `browser.snooze.wake.v1` every minute (sidebar.ts:152); the worker returns due tabs and toasts "X is back" / "N snoozed tabs are back" (worker.ts:118), then removes the schedule when none are left (:121). Wake early: row menu "Bring back now" (core/sidebar.ts:76) on Later rows (Day lens, Tab Zero's Snoozed list). Difference: the wake signal is an in-app toast, not an OS notification. |
| TAB-10 Day lens with Now marker | Shipped (V; red Now line `.sb-now`, Day.tsx:46) | frame/sidebar/Day.tsx (66), Thread.tsx:263-282 | V. Day layout: today on a time spine, Now line, earlier hours folded into one row, expandable. |
| TAB-11 Time ribbon: scrub back | **Partial** | Thread.tsx:161-170 `Ribbon`, :263-282 (`ribbonOpen`), state/threadModel.ts:114-172 (`RibbonHour`, `ribbonOf`) | V. A 24-hour ribbon coloured by stack opens from the Now marker. No scrubbing, no "list shows what was open at that hour" and no restore tab/hour (no hour-restore code found). Today's ribbon is a read-only histogram of tabs touched per hour. |
| TAB-12 Switch lens Day/Stacks/Tabs | Shipped (V; rows slide with stable keys via `useFlip(order, …, ".sb-item[data-flip-key]")`, Thread.tsx:206) | Thread.tsx `LensControl` (radiogroup, Home/End keys), state/sidebarModel.ts `lensIsAuto`, `lensFor`, `setLens`, `readLenses` | V. Per-app lens memory with an "auto" dot. Slide animation with stable keys is unchecked. |
| TAB-13 Stacks lens | Shipped (V; active pile on top, sidebarModel.ts:377; "N loose tabs" + Tidy last, Stacks.tsx:2, 27-28. Manual group order not checked) | Stacks.tsx `PileThumbs`, `pileSubtitle`; sidebarModel.ts `buildLensStacks` | V |
| TAB-14 Tabs lens | **Shipped (V)** | sidebarModel.ts `buildLensTabs`, state/tabFilter.ts | Read. Flat recency list with a "Filter tabs" field: title or site, case- and accent-folded, a live "N of M tabs match" line, Escape and arrow keys (tabFilter.test.ts). |
| TAB-15 Sidebar follows open app | **Shipped (V)** | frame/sidebar/Thread.tsx:1-6,133-153,252, rows.tsx:71,81 | Read. `ThreadHeader` shows the focused app's icon, name and up to three of its declared quick actions (`slice(0, 3)`, Thread.tsx:135); rows of apps not open or on screen get `data-back` (lower contrast, never hidden, rows.tsx:71,81; Thread.tsx:252). Thread layout only; the other five layouts do not adapt. |
| TAB-16 Pane map | Shipped (V; proportional cells by weight, Thread.tsx:119-126) | Thread.tsx `PaneMapView`, `CellButton`; threadModel.ts `PaneMap` | V. Click a cell to focus; a sidebar row dropped on a cell opens there (Thread.tsx:91-110). |
| TAB-17 Pane marks on rows | Shipped (V) | rows.tsx `PANE_LABEL` ("In left/middle/right pane / In dock") | rows.tsx:25: mini split picture with the holding pane filled, drawn only with two or more panes open. |
| TAB-18 Rooms | **Missing** | none | M. `room` only matches unrelated variables (`dnd.ts` `const room`). No sidebar-as-mini-screen, no per-stack live split diagram, and nothing that rebuilds the screen from a stack. |
| TAB-19 Lanes | **Missing** | none | M. |
| TAB-20 Journal | **Missing** | none | M. 0 hits for "journal" in ui/shell and ui/kit. |
| TAB-21 Tape | **Missing** | none | M. 0 hits for "tape" (only the `stageStrip` name, which is unrelated). |
| TAB-22 Agent presence in sidebar | **Partial** | rows.tsx:49,60 | V. An agent row gets a zap badge (`state.agent`) and an agent-coloured spinner. The vision has a live-line and 2 px progress hairline, stack pulse and a "Needs you" ring that floats the row to top. No such sidebar code found. A "Needs you" string exists elsewhere (Panes.tsx, Island.tsx). |
| TAB-23 Choose sidebar layout | Shipped (V; "Sidebar layout" menu from the sidebar button, Sidebar.tsx:120-127, 338; also QuickStyle.tsx:286) | sidebarModel.ts:15-32 `LAYOUTS` (thread, browser, day, stacks, zero, sites), `setSidebarLayout` | V for all six layouts in the list. |
| TAB-24 Tab Zero | Shipped (V) | frame/sidebar/Inbox.tsx (38) | Inbox.tsx: Open and Snoozed lists, Done and Snooze buttons (lines 35-36), empty text. |
| TAB-25 Sites | Partial (V) | frame/sidebar/Sites.tsx (22) | Sites.tsx (22 lines) groups by site and shows an empty text; no collapse/fold control found. |
| TAB-26 Sidebar widgets | Shipped (V; host-fetched glance data, no app frame, state line for stale/paused/failing, Widgets.tsx:2) | frame/sidebar/Widgets.tsx (159), state/widgets.ts (300) | V. Menu with move, resize and remove; `placeWidget`, `resizeInSidebar`, `removeFromSidebar`. The doc comment mentions stale, paused and failing states. |
| TAB-27 Resize, collapse, rail | Partial (V) | state/sidebarDetents.ts (rail/compact/default/comfortable, `SIDEBAR_HIDE_BELOW`, `SIDEBAR_RAIL`, `SIDEBAR_STEP`), frame/sidebar/Grip.tsx | V. Detents, announce, and Shift+← to the rail (Grip.tsx:120-137). Missing: hover-to-reveal when hidden (no hover/reveal/peek in Grip.tsx or sidebarDetents.ts). S |
| TAB-28 Search/ask pill | **Shipped (V)** | frame/Sidebar.tsx:357-359, frame/Palette.tsx:216,394,751,805 | Read. The pill "Search, open or ask ⌘K" opens the palette (Sidebar.tsx:357); matches list first, then "Ask the agent: "…"" (Palette.tsx:394), ⌘↵ asks instead (:805). Difference: the shipped pill is a button, so typing starts in the palette field rather than in the pill; `paletteSeed` (Palette.tsx:216) exists for other callers. |
| TAB-29 App context menu and update icon | Shipped (V; click updates: `startUpdate`, UpdateButton.tsx:20) | frame/AppSurfaceMenu.tsx, `UpdateButton`, `wireUpdates`, state/updates | V for the right-click menu with Library page and surfaces picker; the update icon is `UpdateButton`. |
| TAB-30 Apps put items in sidebar | Partial (V) | frame/sidebar/Spark.tsx (29; `sparkPoints`), rows.tsx `KIND_ICON` (tab/task/session/chat/run/item) | V for the shell side. Publishers today: Terminal (apps/terminal/src/App.tsx:736-744), Team board (apps/teamboard/src/sidebar.ts:46), Agent (apps/agent/src/ui/sidebar.ts:58). Missing: Notes and Recipes publish nothing (`sidebar.set` absent). S each |
| TAB-31 Keyboard reorder | **Partial (V)** | frame/sidebar/dnd.ts:56,161-175,305 | Read. `keyMove`: Alt+↑/↓ on a row moves it past its neighbour in the same list and announces "Moved X above Y" or "X is already first/last" (dnd.ts:162-174). **Different:** each press commits to the app at once (`send`), so there is no lifted state and no Esc-cancel back to the start position; Esc only cancels a pointer drag onto panes (dnd.ts:305). S. |
| TAB-32 Tab handed between Browser views | **Shipped (V)** | apps/browser/src/handoffClaim.ts:1-15 (436 lines), ui/Main.tsx:623, ui/PageNotes.tsx:3 | Read. One fenced owner record per tab, changed only by KV compare-exchange (handoffClaim.ts:1-15); the view that does not hold the page shows a card "This tab is open in another Browser view" with "Show it here" → `takePageCommitted` (Main.tsx:623). Label differs: vision "Take it", shipped "Show it here". |
| TAB-33 Earlier today and history | **Partial (V)** | state/sidebarModel.ts:203-204,239-242, frame/sidebar/Day.tsx:1-5, Arc.tsx:35,68 | Read. Older rows fold into one "Earlier today" / "Earlier" row that expands (`folded`/`toggleFold`, sidebarModel.ts:239-242; `EarlierRow` Arc.tsx:35). **Missing:** (1) closed tabs from history in that fold: the Browser publishes only live tabs to the sidebar (core/sidebar.ts has no history source; `history.ts` is used by the omnibox and History page only); (2) "search narrows": no filter field in the sidebar; search is the palette. M. |

## 2. Counts (after the second pass)

Evidence labels: V = code opened and compared with the flow's steps; F = file exists, logic unread; M = nothing found. "Present (V)" in older rows means Shipped.

| Status | SHL | TAB | Total |
|---|---|---|---|
| Shipped (V) | 23 (SHL-03-06, 08-14, 16-18, 20, 21, 23, 24, 26-29, 31) | 15 (TAB-01, 06, 09, 10, 12, 13, 15-17, 23, 24, 26, 28, 29, 32) | 38 |
| Partial (V) | 11 (SHL-01, 02, 07, 15, 19, 22, 25, 30, 32-34) | 14 (TAB-02-05, 07, 08, 11, 14, 22, 25, 27, 30, 31, 33) | 25 |
| Missing (M, behaviour search) | 0 | 4 (TAB-18 to 21) | 4 |

By evidence: 63 rows read (V), 4 Missing confirmed by behaviour-level search (M), 0 F-only, 0 unread. Totals: SHL 34, TAB 33, 67.

Status changes in the third pass: the 16 unread rows resolved to 8 Shipped (SHL-20, 31; TAB-01, 06, 09, 15, 28, 32) and 8 Partial (SHL-01, 02, 25, 32, 34; TAB-03, 04, 33); SHL-18 moved from Partial? to Shipped; five rows previously labelled "Present" (= Shipped) dropped to Partial on reading the unchecked step: SHL-22 (no confirm), TAB-08 (no custom "Pick" time), TAB-14 (no filter-by-typing), TAB-27 (no hover reveal), TAB-30 (Notes and Recipes do not publish). 22 rows changed label in all, 5 of them away from Shipped.

## 3. New components and patterns ui/kit lacks

ui/kit/src contains tokens, tactile, flip/motion, toasts, popover/popup, presence, widgets, statePanel and stepper. Nothing sidebar-specific. All sidebar and layout UI is in ui/shell/src/frame. Confirmed missing:

- **Room diagram.** A mini-screen glyph that draws a split live. Needed by TAB-18, and likely TAB-19 and TAB-16 (the pane map is the closest thing, `PaneMapView` in Thread.tsx).
- **Scrubber / time axis.** Drag to scrub on the ribbon. Needed by TAB-11 and TAB-21.
- **Entry card with Keep / Not this / Reopen / Redo / Into a note.** Needed by TAB-20.
- **Proposal review sheet** (groupings, accept-all or edit, then fly-in with Undo). Needed by TAB-07. Reuses `ui/kit/src/flip.ts` for the fly-in.
- **Needs-you ring and progress hairline** for rows. Needed by TAB-22.
- **Lane splitter.** Sidebar sections tied to panes. Needed by TAB-19.

## 4. New state and data

- **Rooms:** a `rooms` store (name, colour, layout tree, member ids), extending `state/sidebarModel.ts` (stacks become rooms) and `state/layout.ts` (apply a room's layout, as `state/savedLayouts.ts` already does for saved layouts). Rooms are close to saved layouts plus a stack, so check `savedLayouts.ts` first.
- **Lanes:** a per-pane trail derived from existing view history. Extends `state/threadModel.ts` (`onScreenApps`, `PaneMap`).
- **Journal:** a local-only log with a retention rule tied to the undo ladder and private-window gaps. It would extend `state/layoutHistory.ts` or become a new module. Browser `core/history.ts` (`recordVisit`) already records visits.
- **Tape:** frame snapshots of layout, address, scroll and selection, never page content. Extends `layoutHistory.ts` and `stageMode`/`ResumeStrip` (the restored-session data is the nearest thing).
- **Ribbon restore:** `RibbonHour` (threadModel.ts:114) carries counts only, not the tab ids per hour. It would need ids.
- **Tidy proposals:** structured Agent output (a pile name and tab ids) instead of the current `tidyPrompt` string.
- **Agent presence:** per-row agent progress and a needs-attention flag in `SbEntry` (sidebarModel.ts). `state.agent` exists today but has no progress or attention field.

## 5. Tokens, surfaces, chrome

- **Token comparison by value** (vision: hub.css / sidebar.html; shipped: ui/kit/src/tokens.css). Of the ~18 names with no shipped definition:
  - **Naming only (same value or same role):** `--ground-ink` #146c37 = shipped `--ok-ink` #146c37 exactly; `--surface` #fff = `--raised` #fff; `--hair-2` .18 vs `--hair2` .16 (tiny difference, spelling differs); `--win-bar` #ececef is close to `--desk` #e9e9ea; `--bg` #f6f6f7 sits between `--side` #f2f2f3 and `--ground` #fafafb; `--surface-2` #f0f0f2 is near `--wash` #f4f4f6 / `--raised2` #fbfbfc.
  - **Visual differences:** `--ink-2` #3a3b44 (light) vs shipped `--ink2` #24262d, a lighter secondary ink; `--wild` #b4480a / wash .12 vs `--agent-ink` #a84d09 / `--agent-wash` .10 (same role, slightly different orange); `--accent-wash` (accent at .10) has no shipped counterpart, shipped derives accent from `--sys-accent`; `--s-blue/teal/amber/orange/gray` (muted stack hues such as #5b84d4, #26a8b5, #d9a53a, #d68a3e, #8a8d99) differ from shipped pile colours, which are saturated (sidebarModel.ts:333-334: #5e6ad2, #1a73e8, #ff9500, #30b0c7, #0a84ff, #8e8e93). Stacks would look quieter in the vision.
  - **Mock decoration, not product:** `--stage-a` / `--stage-b` (wallpaper gradient behind the mock window), `--win-bg` #fbfbfc (mock window body).
  - Dark values were not compared one by one. Radii, shadows beyond `--win-shadow`, and motion timings are still unchecked.
- Additional shipped fact: pane caps follow width (3 at 1280, 2 at 1100, else 1; state/layout.ts:264), not the 800 px sheet threshold of SHL-30.

## 6. Dependencies and build order (rough, from the evidence above)

1. **S, Agent presence in rows (TAB-22).** Needs only the existing `state.agent` plus a progress field. Visible immediately.
2. **S/M, Ribbon scrub and restore (TAB-11).** The ribbon exists. Add tab ids to `RibbonHour` and a hover or drag readout. Restore reuses the closed-tab path in `closed.ts`.
3. **M, Tidy proposal flow (TAB-07).** Needs a structured Agent contract and a review sheet. The Agent app is already the hand-off target.
4. **M, Rooms (TAB-18).** Builds on saved layouts and stacks. Do this before Lanes. Rooms and Lanes are alternatives for the same sidebar concept, and the vision marks both `NEW`.
5. **M/L, Journal (TAB-20) then Tape (TAB-21).** Tape shares the snapshot format with Journal's redo, so build Journal first. Retention and private-window handling are the risky parts.
6. **L, Lanes (TAB-19).** Needs the sidebar to be pane-aware. Do it last, and only if Rooms does not cover it.

## 7. Ambiguities and next steps

- TAB-18 to TAB-21 carry `isNew: true` and are labelled "Concept" in the vision. These look like alternative directions, not committed features. The owner should say which are wanted before they are sized.
- The vision's `where` field points to files that do not exist for 9 references. Examples: `ui/shell/src/sidebar-redesign` (TAB-12, 15, 16, 17, 22) and `apps/agent manifest` (SHL-07).
- To turn the "Present?" rows into real classifications, each needs a code read against the steps in its flow. That is about 36 flows. The first priority is SHL-07, SHL-18, SHL-33, TAB-05 and TAB-31.
- ROOMS-SPEC.md and the 11 listed screens still need to be read and compared.

## 8. ROOMS-SPEC.md and the screens (read in the second pass)

**Rooms (ROOMS-SPEC.md; now read in full, see section 11 for the requirement-by-requirement table).** Shipped: none of it. Searches of ui/shell/src found no `rooms.ts`, no `Miniature`, no `kinOf`, no `Hallway`; `ls state frame/sidebar` shows no rooms module. Status: **Missing** (matches TAB-18/19/20). The spec's own plan is 12 steps (0-11, plus 9b) starting with `state/rooms.ts` and `roomsStore.ts`, then `Miniature.tsx`, `Rooms.tsx`, `ui/kit/src/flip.ts` (`flipRect`) and `--dur-room`.

Features in the spec beyond the flows: Kin (provenance: `KinLink`, "Show kin" lift, relation labels, "Make a stack from these", sections 3.8); enterRoom with ordered restore and debounced autosave (4.5); Hallway (loose tabs) and Tidy suggestions (4.6, 3.5); flat list via pull or Cmd-click (4.7); cell resize by edge with detents .25/.5/.75 (4.3); drop a row onto a cell half (4.4); `sidebar.activate` pane-specific app contract (gap G1); cross-window storage sync; migration chip from pinned layouts.

**Screens** (read by extracting UI strings from each file, not pixel by pixel):

| Screen | What it shows | Status |
|---|---|---|
| 01 Home | Notes in-shell, Agent run, Thread sidebar | Vision shows today's product as-is (Thread sidebar, Notes). |
| 02 Rooms and Kin | Rooms list, "Cites it / Opened it / Found it", Undo | Missing (section above). |
| 44 Layout picker | LayoutPicker with presets, saved layouts; says its CSS is shipped layoutPicker.css | Shipped (same as SHL-13/15); CSS claim not diffed. |
| 45 Share a layout | Share dialog with size, team layout | Shipped in shape (ShareLayoutDialog.tsx, SHL-17/18); size readout not checked. |
| 52 Widget gallery | Gallery with sizes, places, "In your sidebar", Add to Dashboard | Partial: pages/widgets/Gallery.tsx (137 lines) and sidebar Widgets exist; sizes and place choice exist in code, side-by-side not compared. |
| 54 Rewind desk | Arrangement-only rewind of last hour, Opt+Cmd+Z | Missing (grep "rewind": nothing; shipped has only one-step layout undo, state/layoutHistory.ts). |
| 55 Zoom desk | Zoom out to see pop-outs, merge by drag | Missing (only a browser zoom match in BrowserBand/nativeAppMenu, unrelated). |
| 56 Living seams | Seam ledger of what crossed between panes, quote selection | Missing (no "seam" or quote-selection code found). |
| 57 Gravity | Tab weight, float back, pin a place | Missing (no tab gravity). |
| 58 Journal tape | Tape of the desk as film, Draft/Keep | Missing (matches TAB-20/21). |
| 62 Chrome on demand | Band steps aside while typing or reading | Partial: toolbar.ts:60 says the breadcrumb for a lone pane "steps aside"; a full auto-hide band with grip/swipe/Alt reveal was not found. |
| 84 Lanes | Panes as lanes, zipped timeline | Missing (matches TAB-19). |
| 85 Ambient rim | Screen-edge glow for agent needs and approval | Missing (grep shows only CSS words containing "rim"). |

These were read at string level: behaviour per screen is not verified beyond that. Shipped 54-58, 84, 85 searches were name greps; treat "Missing" there as "no hit", not as proof.

## 9. Largest gaps, in order

1. **L** Rooms plus Kin (TAB-18, screen 02, section 11: 0 of 26 requirements shipped; needs the pane-targeted `sidebar.activate` contract first).
2. **L** Lanes, Journal and Tape (TAB-19 to 21) with Rewind desk (54) and Zoom desk (55).
3. **M** Ambient rim and approvals surface (85).
4. **M** Seams and Gravity (56, 57).
5. **M** Agent as side panel by default (SHL-07), layout rename/undo/installs (SHL-15), Cmd+1-9 tab switching (TAB-02).
6. **S each** Small Partials from the third pass: custom snooze time (TAB-08), list filter by typing (TAB-14), hover reveal of a hidden sidebar (TAB-27), Notes/Recipes sidebar publishing (TAB-30), confirm on restore default layout (SHL-22).

## 10. Still unconfirmed

All flow rows are now read. Still undetermined: screens 52 and 62 behaviour beyond strings; screens 54-58, 84, 85 rest on name greps ("no hit", not proof); dark-theme token values; every row's motion timing (needs a running browser); manual group order in TAB-13; ROOMS-SPEC open questions (section 9 of the spec) are decisions for the owner, not code checks.

## 11. ROOMS-SPEC.md requirement by requirement (all 462 lines read in the third pass)

Search used for every row: `ls ui/shell/src/state ui/shell/src/frame/sidebar` (no `rooms*`, `Miniature*`, `Hallway*`), and grep across ui/shell/src and ui/kit for `"rooms"`, `cellsOf`, `roomsStore`, `kinOf`, `KinLink`, `flipRect`, `Bring back`, `Show all tabs`, `Back to Classic`, `Save as room`, `Tidy hallway`: **0 hits**. "Reusable" means a shipped building block the spec names exists; the Rooms behaviour itself does not.

| § | Requirement | Shipped coverage | Status |
|---|---|---|---|
| 2 | New `SidebarLayout` `"rooms"`; Thread relabelled "Classic (Thread + Lens)", Back to Classic | `SidebarLayout` is `"thread" \| "browser" \| "day" \| "stacks" \| "zero" \| "sites"` (state/sidebarModel.ts:15); layout menu exists (frame/Sidebar.tsx:120-127) | Missing (S once Rooms body exists) |
| 2 | Reuse `paneMap`, `appContext`, `pilesOf` | threadModel.ts:60, 297; sidebarModel.ts:360 | Reusable, shipped |
| 3.1 | `Room`, `RoomsState`, `EntryRef`, `PaneTabs`, `RoomsWindow` types; `state/rooms.ts`, `state/roomsStore.ts` | none | Missing |
| 3.1 | Pure fns `arrangementSig`, `roomFromArrangement`, `roomLayout`, `syncRoom`, `cellsOf`, `resizeRoom`/`snapWeight`, `dropOnCell`, member ops | building blocks only: `captureLayout` (savedLayouts.ts:183), `bundleLayout` (:219), `matchesSaved` (:272), `resizePair` (layout.ts:231) | Missing (reusable parts shipped) |
| 3.2 | Room layout is a `SavedLayout` kind `"bundle"` | `SavedLayout` with kind and `pinned` (savedLayouts.ts:139, 183-188); `MAX_SAVED_LAYOUTS = 40` (:162) | Reusable, shipped |
| 3.3 | Create by split, "Save as room", Tidy suggestion, stack, layout, team; arrangement sightings and `shouldSuggest` | `suggestName` exists for layouts (savedLayouts.ts:364, LayoutPicker.tsx:119); no sightings/suggestion | Missing |
| 3.4 | Rename (F2/double-click), reorder (drag, Alt+Up/Down), delete with Undo toast | layouts have rename/delete (PinnedLayouts.tsx:17-21); nothing for rooms | Missing |
| 3.5 | Tab membership: one room per entry; hallway of loose tabs; private entries never stored | none (piles from groups only) | Missing |
| 3.6 | Persistence: `localStorage "mini.rooms.v1"` per workspace, window-local `current` in sessionStorage, cross-window `storage` sync | pattern exists elsewhere (`addEventListener("storage")`, state/appearance.ts:250) | Missing |
| 3.7 | Migration: pinned layouts offered as rooms (one-time chip) | none | Missing |
| 3.8 | Kin: `KinLink` on `SbEntry` (`opened`/`cites`/`found`/`made`/`forked`), "Show kin", "Make a stack from these" | `SbEntry` has no kin field; no publisher writes one | Missing (needs contract change in packages/types + Browser/Notes/Agent publishers) |
| 4.1 | Miniature (small 104x48, big = sidebar width, cells with app tint/glyph, dock band, side-panel notch, hidden-column marks) | Thread `PaneMapView` draws a proportional live map (Thread.tsx:120-126) but not per room, no tint/notch | Partial building block |
| 4.2 | Focus cell (click/Enter, arrows between cells) | `CellButton` click-to-focus in PaneMapView (Thread.tsx:123) | Partial building block |
| 4.3 | Resize by dragging a cell edge, detents .25/⅓/.5/⅔/.75, keyboard ←/→, announce | `resizePair` + pane detents exist for real panes (layout.ts:231; SHL-05); not in a miniature | Missing in sidebar |
| 4.4 | Drop a row onto a cell half (insert vs replace) | `sbDrag` (frame/sidebar/dnd.ts:22) and drop-on-cell open (Thread.tsx:91-110, TAB-16); no halves | Partial building block |
| 4.5 | Switching: `enterRoom` ordered restore, autosave debounce 600 ms, zoom, narrow-window projection, tab restore per pane | `applySavedLayout` restores layout (PinnedLayouts.tsx:31); no autosave, no tab restore. Tab restore blocked by spec gap G1: `sidebar.activate {id}` has no pane target (frame/sidebar/commands.ts:1-4) | Missing |
| 4.6 | Hallway (loose tabs, max 12, Tidy) | Stacks "N loose tabs" + Tidy (Stacks.tsx:2, 27) is the nearest | Partial building block |
| 4.7 | Flat list by pull or Cmd-click; "Show all tabs" command | Tabs lens (`buildLensTabs`, TAB-14) exists in Classic; no pull gesture or command | Missing |
| 4.8 | Keyboard map (Up/Down, Enter, Space peek, F2, Delete, Alt+arrows, Mod+Alt+Up/Down) | none for rooms | Missing |
| 4.9 | Screen-reader names (listbox/option, group "Current room", separators with valuetext) | none | Missing |
| 4.10 | Reduced motion and forced colours | shell convention exists (`continuity.ui.test.ts`) | Missing for rooms (convention reusable) |
| 4.11 | Pop-outs kept with the room, "Bring back" | pop-out windows ship (PopWindow.tsx, SHL-09); 0 hits for "Bring back" | Missing |
| 5 | States: first run, one room, many, empty, crashed "!", offline, pop-out present, org-locked, narrow, private | none; crashed-frame flag also absent (spec G3; state/frames.ts only parks stopped apps, :125) | Missing |
| 6 | Motion: grow/shrink FLIP (`flipRect`, `--dur-room` 280 ms) | `useFlip` for list reorders exists (Thread.tsx:206); no `flipRect`, no `--dur-room` | Missing |
| 7 | Edge cases E1-E20 (same app twice, 25th room cap, delete current room, team layout, frame LRU…) | none | Missing |
| 8 | 12-step build plan (0-11 + 9b) | step 0 (pane-targeted `sidebar.activate`) not done | Missing |

Summary: 0 of 26 requirements are covered by Rooms code. 7 have shipped building blocks the spec plans to reuse (§2 read models, §3.2 bundle layouts, §4.1/4.2/4.4 PaneMapView and drag, §4.6 Tidy, §4.10 conventions). Size: **L** (spec says M for the sidebar view; with Kin, autosave and the G1 contract change it is more than a week).
