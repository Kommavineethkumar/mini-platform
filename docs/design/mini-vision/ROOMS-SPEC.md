# Rooms: build spec

Status: design complete, ready to build. Owner: design/PM. Companion hub page: [rooms-spec.html](rooms-spec.html).
Concept: [sidebar.html#rooms](sidebar.html#rooms) (rationale) and [sidebar-mocks.html#rooms](sidebar-mocks.html#rooms) (the clickable mock).
Source decision: PRODUCT.md #19 (ship Rooms inside the existing sidebar as a view; keep Thread + Lens as Classic for one release with "Back to Classic"). Cost M, shipped with Pins as places (S).

This spec is design and planning only. Nothing under `ui/`, `crates/` or `apps/` was changed to write it. File and line references are to the tree at the time of writing; verify before relying on a line number.

---

## 1. Summary

A **room** is a saved arrangement of panes (Browser beside Editor, a terminal in the dock) together with what was open in each pane and which tabs belong to it. The sidebar draws every room as a tiny copy of the screen. The room you are in is drawn large and is live: click a cell to focus that pane, drag the seam between cells to resize it, drop a tab row onto a cell to put the tab there. Every other room is a small miniature; one click puts the whole arrangement back.

**The problem.** Today a click in the sidebar opens one tab. People who work in two or three panes (code beside docs, chat beside a doc) rebuild that arrangement by hand after every interruption. Thread (the shipped sidebar) shows the pane map of the arrangement on screen now, but nothing remembers an arrangement. Stacks remember tabs but not where they sat. Pinned layouts (`PinnedLayouts.tsx`, `mini.savedLayouts.v1`) remember where but not which tab, are device-wide and are not shown as pictures.

**What Rooms keeps.** The entire tab model: apps still publish `SbEntry` rows through `shell.sidebar`, piles still derive from groups, snooze, privacy redaction and row actions work unchanged. The pane model: one view per pane, max 3 columns, 1 dock, 1 sidebar panel. Saved layouts keep existing and keep working.

**What Rooms replaces.** In the sidebar body, the "lens" (Day / Stacks / Tabs) as the primary way to find work. Rooms is the primary way; the flat list (Tabs lens) is one pull away. Day and Stacks lenses stay in Classic.

**What it adds.** Kin, a link between entries that says where a tab, note or run came from (3.8); a new persisted object (`Room`), a new sidebar layout id (`"rooms"`), one scaling FLIP in the kit, and a handful of palette commands.

## 2. Recommended relationship to Thread + Lens

Recommendation: **Rooms is a new `SidebarLayout` (`"rooms"`) next to `"thread"`, not a rewrite of Thread.** Thread stays as "Classic" for one release.

- `SidebarLayout` gains `"rooms"`; `LAYOUTS` gets a Rooms entry; the Thread entry's label becomes "Classic (Thread + Lens)" but keeps id `"thread"` so stored choices and `isLayout` keep working. `DEFAULT_LAYOUT` is not flipped in the first PR; see section 9 Q1.
- Rooms **reuses** Thread's read models rather than copying them: `paneMap` / `PaneMap` (`state/threadModel.ts`) for the geometry of the live arrangement, `appContext` for the focused app's quick actions, `pilesOf` for stacks, and `ThreadList` with the Tabs lens as the flat list. Rooms adds only what Thread lacks: persistence, switching, per-room tabs.
- Rooms **does not touch** Thread's DOM or CSS (`.th-map`, `.th-cell`, `aria-current="true"` rule). The miniature is a new component (`Miniature.tsx`) that draws from a new pure function, `cellsOf(room)`. Once Rooms has shipped for a release, `PaneMapView` can be rebuilt on `Miniature`; that is optional and out of scope here.
- The sidebar chrome (search pill, rail, sidebar panel, `LayoutMenu`) is shared. Rooms swaps only the body. This is what `continuity.ui.test.ts` protects (one 48 px band, seam tokens, selection pills, reduced-motion and forced-colors rules).
- "Back to Classic" is the existing Appearance > Sidebar layout control plus a menu row in `LayoutMenu` and a palette command. No migration of Classic's state is needed because Rooms never writes to it (`lensByApp`, `chosenPile` stay as they were).

Why not extend Thread: Thread's job is "what is on screen now"; its model is derived and stateless. Rooms is stateful and writes on every layout change. Mixing them would put a writer into a model that tests treat as pure.

## 3. Data model

All new code lives in two new files: `ui/shell/src/state/rooms.ts` (pure, no signals, no storage) and `ui/shell/src/state/roomsStore.ts` (signals, persistence, controller). Types below are the contract; field names are final unless review changes them.

### 3.1 Types

```ts
import type { Mode, ViewItem, ShellLayout } from "./layout";
import type { SavedLayout } from "./savedLayouts";

/** Where a view sits: the three columns, the dock, the sidebar panel. */
export type PaneKey = "c0" | "c1" | "c2" | "dock" | "side";

/** A tab (SbEntry) remembered by identity. Never stored for a private or redacted entry. */
export interface EntryRef {
  appId: string;
  id: string;            // SbEntry.id, the app's own id
  title?: string;        // display cache, trimmed to 120 chars, so a room draws before its app has published
  url?: string;          // origin + path only: query and fragment are dropped before storing
}

/** What one pane held. `place` is the app-owned snapshot Pins as places needs (url, doc id, scroll) and is opaque to the shell. */
export interface PaneTabs {
  active: EntryRef | null;
  recent: EntryRef[];    // most recent first, max 6, excludes `active`
  place?: unknown;       // plain JSON, max 4096 chars (same cap as savedLayouts cleanParams)
}

export type RoomOrigin = "split" | "save" | "tidy" | "stack" | "layout" | "team";

export interface Room {
  id: string;                         // "rm_" + 8 base36 chars
  name: string;                       // cleanName(): collapsed whitespace, max MAX_NAME (60)
  color?: string;                     // token name or hex; default colorOf(id) from sidebarModel
  layout: SavedLayout;                // kind "bundle" always; created with captureLayout(), applied with bundleLayout()
  tabs: Partial<Record<PaneKey, PaneTabs>>;
  stack?: string;                     // pile id (g:<appId>:<groupId>): that group's tabs are implicit members
  members: EntryRef[];                // explicit non-pile members (notes, files, runs), max 40
  popped?: SavedPane[];               // panes torn out into their own window; "Bring back" re-docks them
  focus: PaneKey;                     // the pane that had focus when the room was last left
  zoom: PaneKey | null;               // a single pane shown alone (view state, see 4.5)
  origin: RoomOrigin;
  pinned: boolean;                    // user placed it: shown above the recency-sorted rooms, in `order`
  order?: number;                     // only meaningful when pinned
  visitedAt: number;                  // epoch ms of the last enter
  visits: number[];                   // epoch ms, last 30, powers the "visits today" strip
  createdAt: number;
  updatedAt: number;
}

export interface RoomsState {
  v: 1;
  rooms: Room[];                      // max MAX_ROOMS (24)
  seen: Record<string, ArrangementSeen>;  // arrangement signature -> sightings, max 30, oldest evicted
  dismissed: string[];                // signatures the user dismissed ("Not now"), max 30
}
export interface ArrangementSeen { n: number; firstAt: number; lastAt: number; ms: number /* total ms on screen */ }

/** The window's own view of rooms: not shared between windows. */
export interface RoomsWindow { current: string | null; focusPane?: PaneKey }
```

Pure functions exported from `state/rooms.ts` (each gets unit tests, section 8 step 1):

| Function | Purpose |
|---|---|
| `arrangementSig(l)` | Stable signature of an arrangement: `mode` + sorted `appId:viewId` of panes + dock. No titles, params or URLs. |
| `roomFromArrangement(l, env, o)` | Build a Room from the live layout: `captureLayout(l, maxCols, {kind:"bundle"})`, copy `ViewItem.params` into `place`, active entries from `paneMap`, private panes without refs. |
| `roomLayout(room, l, env)` | The ShellLayout to show: `bundleLayout` projected for `env.maxCols` and `room.zoom` (section 4.5). Returns `{layout, focus, skipped}`. Never returns `closed`. |
| `syncRoom(room, live, now)` | Autosave merge: take the live arrangement, tabs, focus and params back into the room while keeping panes it could not show (skipped, hidden by narrow width, zoom). |
| `cellsOf(room)` | Geometry for drawing: `{key, x, w, app, state, focus}` per cell, fractions of the miniature, plus dock and side-panel marks. |
| `resizeRoom(room, grip, dx, env)` / `snapWeight` | Weight change between two neighbours using `resizePair` and the detents `[.25, 1/3, .5, 2/3, .75]`, respecting `MIN_PANE` (280 px) as a fraction of the stage. |
| `dropOnCell(room, key, half, ref, env)` | Put an entry into a pane: `insert` (new column on that side), `swap:i` (replace), no-ops at limits with a reason string. |
| `addMember` / `moveMember` / `removeMember` | Room membership. A given entry belongs to at most one room. |
| `renameRoom`, `reorderRoom`, `deleteRoom`, `restoreRoom` | List edits. `deleteRoom` returns the removed Room for the Undo toast. |
| `noteArrangement(state, l, now)` / `shouldSuggest(state, l, now)` | The "you keep using this" detector (section 3.3). |
| `tidyProposals(entries, rooms)` | Heuristic v1 grouping of hallway entries into proposed rooms (section 3.5). |
| `parseRooms(raw)` / `serializeRooms(state)` | Validate on load, drop a bad room without losing the rest; cap sizes. |

### 3.2 Fit with existing types

- `layout: SavedLayout` is the existing type, kind `"bundle"`. A room's panes are `SavedPane { col, appId, viewId, size?, params? }`, its dock `SavedDock`, its panel `SavedSidePanel`. That gives, for free: `bundleLayout` application, `matchesSaved` for "is this room what is on screen", `suggestName` for naming, `parseSavedLayout` as the validator for the embedded layout, and the normalisation of weights.
- A room's `SavedLayout.pinned` is unused (always `false`); `Room.pinned` means "user placed this in the list". A room's layout is **not** put in `mini.savedLayouts.v1`, so Pinned layouts keep their meaning and their list does not fill with rooms.
- `PaneKey` maps to `ViewItem`: `c0..c2` = `slot:"pane"` with `col` (or dense order), `dock` = `slot:"dock"`, `side` = `slot:"sidebar-panel"`.
- `tabs[pane].active` follows the same link `paneMap` already uses: `SbEntry.ownerInstance` -> the pane's view id; a row with no owner and an app in exactly one pane belongs to that pane.
- Stack membership uses `pilesOf` piles (`g:<appId>:<groupId>`); `members` holds only what piles cannot (notes, files, runs, loose tabs the user moved in).

### 3.3 How rooms are created

1. **Auto-suggested from a split you return to.** `noteArrangement` runs when the arrangement settles (the same 600 ms debounce the workspace layout save uses) and has two or more panes (or one pane plus a dock). It increments `seen[sig]`. `shouldSuggest` is true when the signature has been seen on **two separate days** or has accumulated **10 minutes** on screen, it matches no existing room (`matchesSaved`), it is not in `dismissed`, and no suggestion was shown in the last 24 h. The suggestion is an inline chip at the top of the room list: "You keep opening Browser beside Editor. Save as a room?" with Save and Not now. It never creates a room silently. Not now adds the signature to `dismissed`.
2. **Explicit "Save as room".** Palette command, a button in the hallway header, the `LayoutMenu` and the "+" row at the bottom of the room list. Creates a room from the current arrangement, name from `suggestName`, then puts the name in inline-edit so Enter keeps it.
3. **Tidy suggestions.** The hallway's "Tidy" button (sections 3.5 and 4.6) proposes rooms for loose tabs. Accepting makes a room with `origin:"tidy"`.
4. **From a stack.** Each pile row in the hallway has "Make room". Creates a room with `stack` set and `layout` = the current arrangement if it contains that pile's app, else a single pane of the pile's app. `origin:"stack"`.
5. **From a pinned layout or a team layout.** One-time chip on first Rooms use: "Turn your N pinned layouts into rooms". Each pinned bundle becomes a room (`origin:"layout"`); structure and recipe layouts are not converted (they have no views). A team layout (`sharedLayouts.ts`) applied while Rooms is on offers "Keep as a room" (`origin:"team"`).

### 3.4 Rename, reorder, delete

- **Rename:** F2 or double-click the name, or the row menu. Inline text field, Enter saves, Escape cancels, empty keeps the old name, 60 characters. Announce "Renamed to X".
- **Reorder:** the list is recency-sorted (`visitedAt` descending) until the user places a room. Placing (drag the row, or Alt+Up / Alt+Down, the same chord the rest of the sidebar uses) sets `pinned:true` and `order`; pinned rooms sit above the rest in `order`. "Unpin" in the row menu returns it to recency. The current room is always drawn first as the big miniature, wherever it sits in the order.
- **Delete:** row menu "Delete room" or Delete on a focused row. No confirm dialog. The room disappears, its tabs move to the hallway (they were never owned by the room), a toast "Deleted Docs and review. Undo for 10 seconds" stays up and `restoreRoom` puts it back with its id and position. Deleting the current room leaves the arrangement on screen as it is; the shell now shows "Loose" (section 4.6).

### 3.5 What happens to tabs

- **Tabs are never owned by a room.** They stay app-owned `SbEntry` rows. A room only references them (`EntryRef`) and the list shows the refs that resolve against live entries.
- A room's list shows, in order: the focused pane's tabs, then other panes' tabs, then stack members, then explicit members, each group sorted by `timeOf`. Refs with no live entry (tab closed) are dropped silently at display time and pruned at next autosave, except `active` which shows as a dimmed "Reopen" row for the room's lifetime of that session.
- An entry is in **at most one room**. Dragging a tab row onto another room's miniature moves it (`moveMember`); onto the Hallway header it removes it. A tab already in a pane of the room you are viewing counts as a member of that room automatically (via `tabs`).
- **Hallway** = entries in no room and no stack (Thread already computes these as `loose` from `pilesOf`). See 4.6.
- **Close behaviour is unchanged.** `sidebar.close` closes the tab for good, as today. Leaving a room never closes tabs.
- **Private entries.** `entries` is already redacted for privacy. A private entry is never written into a Room: its pane is saved as app + view with no `place`, no refs. On enter the pane opens the app's default view.
- **Pin-as-place (Pins as places).** `place` is the opaque snapshot that makes a room restore "where you were". The shell stores whatever the app puts in `ViewItem.params` (already cleaned and capped for saved layouts). Apps that want scroll or in-page position restore write it into params; apps that do not simply restore to their default. No new host API is required for this part (see gap G1 for the tab part).

Tidy heuristic v1 (no network, runs in `tidyProposals`): group hallway entries by `appId + domain` (web) or `appId + group` (non-web); a group of 3 or more becomes a proposed room named from `prettySite` or the app name, laid out as one pane (or two panes when the group contains both a browser domain and an editor/notes entry from the last hour). The Agent can rank and name better later; v1 must be useful without it.

### 3.6 Persistence

| What | Where | Notes |
|---|---|---|
| Rooms list | `localStorage["mini.rooms.v1." + workspaceId]` as `RoomsState` JSON | Per workspace, same scoping helper that scopes the workspace layout (relay-scoped keys, runtime windows use localStorage). Debounced 600 ms like the workspace layout save. Hard cap 200 KB serialised; trim `recent` first, then `visits`, then `seen`. |
| Current room | In memory per window (`RoomsWindow.current`), mirrored to `sessionStorage["mini.rooms.cur"]` for reload | Not shared. Two windows can sit in different rooms. |
| Sidebar layout choice | existing `sidebar.layout` setting, now allowing `"rooms"` | `isLayout` already validates; no Rust-side validation of `sidebar.layout` was found. |
| Cross-window sync | `storage` event, same pattern as `savedLayouts.ts` | A window that is not the writer re-reads on the event. |
| Live-in-window flag | `localStorage["mini.rooms.live.v1"]` `{roomId: {win, ts}}`, TTL 30 s, heartbeat 10 s | Only to show "Also open in another window". Not authoritative. |

Single writer rule: the window whose `current` is the room, and that has focus (`document.hasFocus()`), writes autosaves to that room. A window that is current in a room but unfocused does not write layout changes (it can still write tab refs on blur). Last write wins by `updatedAt`; a lower `updatedAt` write is dropped.

Not in v1: host-side persistence and cross-device sync of rooms (the workspace layout goes through `toLayout`/`fromLayout` to the host; rooms would be a sibling field). Recommended for v1.1 (open question Q6).

Validation: `parseRooms` rejects the whole store only if the JSON is unparseable or `v` is unknown; otherwise it parses room by room and drops the ones that fail (each room's `layout` goes through `parseSavedLayout`). Unknown fields are dropped. Counts and string lengths are clamped.

### 3.7 Migration

There is nothing to migrate destructively. Rooms is additive:

- First time `sidebarLayout` becomes `"rooms"` for a workspace, `RoomsState` is created empty and the empty state (5.1) shows. No Thread, stack or saved-layout data is read-modified.
- Stacks: shown in the hallway as groups; "Make room" promotes one. No auto-conversion (it would flood the list).
- Pinned layouts: one-time offer chip (3.3 item 5), never automatic.
- Going back to Classic leaves `mini.rooms.v1.*` in place so coming back finds the rooms.
- Version bump rule: `v` is checked on read; a future `v:2` reader migrates `v:1` in `parseRooms`.

### 3.8 Kin: where a tab, a note or a run came from

Kin is provenance between things the person opened or made: the page a tab was opened from, the notes that cite it, the Agent run that found it, the note a run wrote. It is what lets a room answer "how did I get here" and lets "Kin: pull a thread" ([sidebar.html#kin](sidebar.html#kin)) lift a tab's relatives out of the list. It is a link between entries, not a new object people manage, and it crosses rooms and apps.

**Data it needs.** One optional field on `EntryRef`, and the same shape on `SbEntry` so apps can publish it:

```ts
/** How a thing is related to the thing it came from. */
export type KinRel = "opened" | "cites" | "found" | "made" | "forked";
/** One inbound link: this entry came from `from`. Ids only, never titles or urls of the other side. */
export interface KinLink {
  rel: KinRel;
  from: { appId: string; id: string };  // the opener, citing note, or run: its SbEntry.id (a run's id for Agent)
  at: number;                           // when the link was made
}
// EntryRef gains:   from?: KinLink[];   // max 3, newest first; opener first when present
// SbEntry gains:    from?: KinLink[];   // published by the app that knows (Browser: opener tab; Notes: cited tab; Agent: run that found or made it)
```

- **Who writes it.** The app that knows, through `shell.sidebar` when it publishes the entry (Browser knows the opener, Notes knows what a note cites, Agent knows which run found a page or made a note). The shell writes `opened` itself for an entry opened from another entry's row, link or "Open beside". Nothing is inferred from content or from timing. As built (LABS-BUILT.md, Kin), `found` and `made` name the chat's own row, not the run (a run has no row of its own once it ends), and a note a run created is published `made` by Notes, which learns the chat from the Agent's guard through the host-marked caller, never from the model. `forked` is published by the app that made a copy for Passing paper's Copy (`view.duplicate`), on the copy's row, naming the row of the item it was copied from in the same app, and only while both are rows; the Canvas, whose copies have no row, publishes none. The mark reads "Copied from …".
- **Where it lives.** In memory as `kinOf(key)` derived from the published `SbEntry.from` of live entries, plus the copy on each `EntryRef` the rooms store already keeps (3.1), so the link survives the entry closing. No new store and no new key: `parseRooms` clamps and drops unknown `rel`. A link to an entry that is gone stays, drawn as "closed", for as long as the `EntryRef` it sits on lives.
- **Privacy.** A private or redacted entry stores no `from` and is never the target of one (same rule as 3.5): the other side shows "a private tab". Opener links never store a url or a title of the other entry. Kin is device-local with Rooms (open question Q6 covers sync).
- **Pure functions** (in `rooms.ts`, beside the others): `kinOf(entries, rooms, key)` returns the relatives of one entry, each with `rel`, direction (came from, led to) and the room it sits in; `kinStack(entries, rooms, key)` returns the keys that "Make a stack from these" would group (the entry, its opener chain up to 3, its direct children up to 12). Both are plain functions of data the rooms store already has.

**Where it shows in the Rooms sidebar.**

- A tab row that has kin carries a small kin mark after the title (a short thread glyph, with the count in its name). Rows without kin show nothing, so the list stays quiet.
- Row menu and key: "Show kin" (K on a focused row, also in the palette as "Show kin for this tab"). The row's relatives lift, every other row dims, and each relative carries a one-word label under its title: "opened it", "cites it", "found it", "made it", "forked from it". Escape or pressing the row again puts everything back. Nothing is changed by looking.
- Relatives in other rooms stay in their room's section and get that room's dot; kin that is on screen in another pane gets a ring on its cell in the big miniature. Kin in another room does not switch the room.
- "Make a stack from these" is the only action: it creates a stack the way 3.5 describes (groups, not rooms). One undo. It never moves a tab out of its room (E2 still holds: one room per entry).
- The room row's meta never summarises kin, and Tidy (3.5) may use kin as one grouping signal but still proposes, never creates.

**Keyboard and names.** Show kin has a menu item and a key; relatives are reachable by Arrow keys in the lifted list; each carries `aria-label="<title>, <relation>"` and the lifted state is announced ("Showing 4 related: 1 opened it, 2 cite it, 1 found it").

**Open and not decided.** Whether Notes can publish `cites` today is not confirmed (it needs the note's link list in `SbEntry`); until then the link types that exist are `opened` and `found`. Build step 9b is gated on Browser and Agent publishing `from`.

## 4. Interaction spec

### 4.1 The miniature: sizes and cell drawing

Numbers are taken from the mock (sidebar-redesign/mocks.html `.mini`, `.mcell`) and should be tokens in `rooms.css`.

| Part | Spec |
|---|---|
| Big miniature (current room) | Width = sidebar inner width minus 24 px (12 px each side). Height = clamp(84, width x 0.47, 124) px (110 px at the mock's width). Padding 3 px, radius 11 px. |
| Small miniature (other rooms) | 104 x 48 px, padding 2 px, radius 8 px. Fixed, does not scale with the sidebar. Sits at the start of its row, name and meta to its right. |
| Tint | Room colour at 10% over the fill, hairline of the colour at 26%. Colour is `Room.color` or `colorOf(id)`. |
| Cell | One per column, `flex: <weight> 1 0`, 1.5 px gap, radius 7 px (big) and 5 px (small), panel fill, 0.5 px hairline. Minimum drawn width 20 px so a 25% pane in the small miniature is still visible: weights are floored at 0.18 when drawing; the real layout is not changed. |
| Cell contents, big | Header row: app glyph 12 px and the title of the pane's active tab (9.5 px / 12 px, 600, ellipsis); under it a hero block tinted with the app colour at 26% and two placeholder lines (4 px high). Nothing real is rendered: no screenshots, no content, so nothing private leaks into the sidebar. |
| Cell contents, small | App glyph 10 px only. No title, no lines. |
| Focus cell | 1.5 px ring in the app accent plus a soft glow; `aria-pressed="true"`. Only in the big miniature. |
| Dock | A band along the bottom of the miniature, 22% of its height. Spans the full width when `dock.span = "all"`, else only the first column's width. Drawn with the dock app's glyph. |
| Sidebar panel | A small rounded notch on the miniature's left edge, 3 px wide, 40% of its height, in the panel app's tint. |
| Hidden columns | Columns hidden because the window is narrow or the room is zoomed are drawn dimmed (opacity 0.5) and dashed, still in their canonical position. |
| Unavailable app | Grey glyph, dashed outline, no tint (5.4). |
| Pop-out | Dashed outline and a "window" corner mark (5.8 and 4.9). |
| Needs you | A 6 px dot after the room name when an entry in the room has an attention state (the same signal Thread uses). |

All miniatures are `aria-hidden` except the big one, which is a `role="group"` named "Current room: NAME" containing its interactive cells.

### 4.2 Focus cell

- Click or Enter/Space on a cell focuses that pane (`focusedId` is set to the pane's view id, exactly what `CellButton` does in Thread). It never changes the layout.
- Left and Right arrows move between cells (roving tabindex; only one cell is in the tab order). Home and End go to the first and last.
- The room list below the miniature re-sorts to put the focused pane's tabs first (animated as a plain list reorder, not a FLIP of the miniature).
- Focus is stored in `Room.focus` on every change (debounced with the rest of the autosave).

### 4.3 Resize by dragging a cell edge

- Between every two neighbouring cells of the **big** miniature sits a `role="separator"` grip (`aria-orientation="vertical"`, `aria-label="Resize panes 1 and 2"`, `tabindex="0"`), 12 px hit area, 3 px visible bar at 32% inset that fades in on hover, focus or drag.
- Drag: pointer capture on the grip; horizontal movement in miniature pixels is scaled to stage fraction; `resizePair(l, i, delta)` computes the new pair of weights; the real panes follow live through `applyWidths` on `requestAnimationFrame` (not per pointer event). The history entry is recorded once on release (`recordLayout`), so one drag is one undo step (limit 20, `layoutHistory.ts`).
- Detents: weights snap to `[.25, 1/3, .5, 2/3, .75]` of the pair when within 6 miniature px. Hold ⌘ (Ctrl on Windows and Linux) to bypass. A detent shows a 1 px tick at the grip.
- Minimum: no pane below `MIN_PANE` (280 px) of real width. The grip stops; the neighbour cell gets a short "min" tick, no error text.
- Keyboard: Left/Right on the grip steps to the previous/next detent; Shift+Left/Right moves 2% of the pair; Home/End jump to the minimum and maximum. After each step announce "Panes 1 and 2: 50 percent, 50 percent" via `announce()`.
- Dock: the band's top edge is a horizontal grip with the same behaviour using `DEFAULT_DOCK` (220) and `MIN_DOCK`.
- Disabled while zoomed or in a narrow window (only one pane is real); the grips are not rendered.

### 4.4 Drop a row onto a cell half

- Source: any tab row (the `sbDrag` signal) from the room list, the hallway or the flat list.
- Targets are the cells of the **big** miniature. A cell has three zones: left 30%, centre 40%, right 30%.
  - Left or right zone: **insert** a new column on that side, when there is room (`columns < maxPanesFor(width)` and `< 3`). Draws a 5 px accent bar on that edge and tints the cell 14%. Placement goes through `placeExternal(d, "insert")`.
  - Centre zone, or an edge zone when the columns are full: **replace** that pane (`swap:i`). Draws a 2 px inset ring. The replaced view is parked, not closed, and stays in the room's `recent`.
  - Over the dock band: `dock`. Over the notch: `side`.
- A drop that cannot happen (app cannot take that slot, org limit) shows the ring in the muted colour and the drop is refused with an `announce()` string, no modal.
- Keyboard equivalent for drag (required): a row's menu has "Open in pane..." with a submenu of the cells, plus "Open beside" and "Replace pane N". These call the same `placeExternal` keys.
- Drop on a **small** miniature (another room) moves the tab's membership to that room, no layout change; toast "Moved to NAME". Drop on the Hallway header removes it from its room.
- Hover on a small miniature while dragging for 600 ms enlarges it for 1 s so the target is readable (no navigation happens).

### 4.5 Switching rooms

What `enterRoom(roomId)` does, in order:

1. **Save the room you are leaving.** `syncRoom` writes the live layout (sizes, columns, dock), active tab per pane, `place` (params), focus and zoom into that room, synchronously, regardless of the 600 ms debounce. If you are in no room (Loose), nothing is saved (the arrangement is not lost, see 4.6).
2. **Record one layout-undo step** (`recordLayout`) so Mod+Z returns to the arrangement you just left.
3. **Compute the target** with `roomLayout(room, live, env)`: `bundleLayout` projected for the window (see below). Views already open with the same app and view are **moved, not reopened** (bundleLayout's rule), so a Notes pane that is in both rooms keeps its iframe and its scroll.
4. **Apply with `replaceLayout(next, [], focusId)`**, passing `[]` as `closed`. This is a hard requirement: `bundleLayout` returns the old room's views in `closed`; if they were passed on, `hooks.framesClosed` would destroy them. Left out, they leave the layout without being reported closed and are **parked** (frame LRU: 6 live, 24 max, 300 ms discard grace) and can be reused with `hooks.reuseFrame`. Switching back therefore is instant for recently used rooms.
5. **Restore tabs.** For each pane, if `tabs[pane].active` resolves to a live entry owned by an app that publishes tabs, ask that app to activate it in that pane (`sidebar.activate`, see gap G1). If it does not resolve, fall back to `recent[0]`, else to the app's default view. `place` rides in the pane's `params` through `bundleLayout`.
6. **Focus** `room.focus` (falls back to the first pane).
7. **Update the room list:** `visitedAt = now`, push to `visits`, set `current`, announce "Entered NAME, N panes" (polite).

What is restored: columns, their order and weights, dock (app, size, span), sidebar panel, the active tab and `place` of each pane, the focused pane, the zoom state. What is not: window size and position, sidebar width, anything inside an app that the app does not persist itself (the shell cannot know scroll position of an iframe; see gap G2).

**What happens to the current arrangement.** Rooms are **live**, not snapshots: every layout change made while you are in a room is saved into that room (autosave). Leaving never asks. The one case with no room is the Loose state: you opened panes by hand without a room. Entering a room from Loose does not discard that arrangement: it is recorded as one undo step, its views are parked, and a one-line "Loose arrangement parked. Save as room?" chip appears for the session if it matched the suggestion rule.

**Narrow windows and zoom.** `maxPanesFor(width)` is 3 at 1280 px and above, 2 at 1100 and above, else 1. A room saved with 3 columns opened in a 1-pane window projects as follows: `Room.layout` keeps all three panes in canonical order; the shell layout gets `mode: 1`, the focused pane first in column 0, the other panes retained as hidden columns (the same mechanism `restoreDefaultLayout` already uses), so no frame is closed. The big miniature draws all three cells, the focused one solid, the others dimmed and dashed; clicking a dimmed cell swaps which one is shown (a focus change, not a layout edit). **Zoom** is exactly this projection chosen on purpose: a "Zoom" toggle (double-click a cell, or Z on the focused cell, or the cell menu) sets `room.zoom = pane`, shows that pane alone, and a second toggle restores the canonical arrangement. In both cases `syncRoom` must not write the projected arrangement back as the room's layout: it merges only the visible columns' weights and tabs and keeps the hidden panes where they were. Resize grips and drop-to-insert are hidden (4.3, 4.4); drop-to-replace on the shown pane still works.

**One-pane and three-pane rooms.**
- One pane (plus maybe a dock): the big miniature is a single cell, no grips. Rooms with one pane are legitimate ("Mail"); they are mostly a tab bucket. They are not suggested by the "you keep using this" detector (it needs 2+ panes) but can be saved explicitly.
- Three panes: three cells, two grips. At 1100 to 1279 px the window shows 2 columns; the third is hidden and drawn dimmed as above.

**Dock and sidebar-panel slots.** Both are part of `Room.layout`. Entering a room with a dock replaces the dock view (the old one is parked). A room without a dock **parks** the current dock: a room describes the whole arrangement. `bundleLayout` already builds a layout with no dock when the room has none (the old dock lands in `closed`, which Rooms ignores, so it is parked, not destroyed). The sidebar panel behaves as `bundleLayout` already does: it stays unless the room has one. See Q5 for the alternative (rooms leave the dock alone unless they name one).

### 4.6 The hallway (loose tabs)

- A section under the room list: "Hallway" with a count, collapsed by default when there are more than 12 loose entries. It lists entries in no room and no stack, using `pilesOf(...).loose`, newest first.
- Rows are normal tab rows (open, close, snooze, menu all work as in Thread) and are draggable into any room.
- Header actions: **Tidy** (propose rooms from loose tabs, 3.5), **Save as room** (from the arrangement now on screen).
- Tidy shows proposals as ghost room rows (dashed, no miniature motion) each with Accept, Rename and Dismiss. Nothing is created until Accept. Needs no connection in v1 (heuristic). When the Agent version exists it is offline-disabled with "Needs a connection".
- "Loose" state: when no room is current, the big miniature slot shows the live arrangement with a dashed outline and the label "Loose" and a "Save as room" button. It is the same drawing as the big miniature (cells from `paneMap`).

### 4.7 The flat list (pull or Cmd-click)

- A pull-down gesture at the top of the room list (drag down 60 px, or the trackpad scroll overscroll) or the "All tabs" row toggles a flat list: every entry across rooms and hallway, one row each, by recency (this is Thread's Tabs lens: `ThreadList` with `lens:"tabs"`), each row carrying a small room dot in the room's colour. Pull again or Escape returns.
- Cmd-click (Ctrl-click on Windows/Linux) on a room row **peeks** that room: the flat list filters to that room's tabs without entering it. It never changes the layout. Cmd-click on the current room's big miniature does nothing.
- The pull is a convenience; the permanent entry is the "All tabs" row and the palette command "Show all tabs". Both are in the tab order.

### 4.8 Keyboard map

In-sidebar keys apply when focus is inside the Rooms body. Global chords are **only** the ones in the right column and must pass the chord-collision test over `SHORTCUTS` in `Overlays.tsx` (the test fails a duplicate chord, and the new commands also appear in the palette).

| Context | Keys | Action |
|---|---|---|
| Room list | Up / Down | Move between rooms (roving tabindex, list is `role="listbox"`, rows `role="option"`). |
| Room row | Enter | Enter the room. |
| Room row | Space | Peek (same as Cmd-click). |
| Room row | F2 | Rename. |
| Room row | Delete / Backspace | Delete room (Undo toast, no confirm). |
| Room row | Alt+Up / Alt+Down | Reorder (places it). |
| Room row | Shift+F10 or the menu key | Row menu. |
| Big miniature cells | Left / Right, Home / End | Move between cells. |
| Cell | Enter or Space | Focus that pane. |
| Cell | Z | Zoom / unzoom that pane. |
| Cell | Shift+F10 | Cell menu: Focus, Zoom, Move left, Move right, Replace with..., Close pane, Pop out. |
| Cell | Alt+Left / Alt+Right | Move the pane one column (reorders columns). |
| Grip | Left / Right, Shift+Left / Right, Home / End | Resize (4.3). |
| Hallway | Enter on a row | Open it. |
| Hallway row | Alt+Down on a row then Enter on a room | "Move to room" via the row menu. |
| Global (palette, no chord) | "Go to room...", "Next room", "Previous room", "Save as room", "Tidy hallway", "Show all tabs", "Back to Classic" | All palette-only in v1. |
| Global (proposed chords, to confirm) | Mod+Alt+Up / Mod+Alt+Down = previous / next room | Candidates only; ship palette-only if the collision test or a platform conflict (macOS Mission Control, Linux window managers) says no. Existing: Mod+1/2/3 pane count, Mod+\ sidebar, Ctrl+Shift+[ / ] workspace, Alt+Up/Down row reorder. |

### 4.9 Screen-reader names

- List: `role="listbox"`, `aria-label="Rooms"`.
- Row: `role="option"`, `aria-selected` for the current room, name: "NAME, 2 panes: Browser, Editor. Last here 10 minutes ago." plus ", needs you" when flagged, plus ", also open in another window" when so.
- Big miniature: `role="group"`, `aria-label="Current room: NAME"`. Cell: `role="button"`, `aria-pressed`, name "Browser pane: Ring buffer vs durable queue" (the app and the active tab title, "Private tab" if redacted). Dimmed cell: add ", hidden, window too narrow". Missing app: "Linear pane, app not installed".
- Grip: name "Resize panes 1 and 2"; `aria-valuenow`, `aria-valuemin`, `aria-valuemax` in whole percent of the pair; the value text "50 percent, 50 percent".
- Polite announcements (the existing `announce()` / `politeText`): entering a room, saving, renaming, deleting with "Undo available", resize steps, moved tab, tidy accepted, a pane skipped.
- The `aria-current="true"` rule the layout tests enforce (only the focused view's row is current) holds in Rooms: the current room uses `aria-selected`, never `aria-current`; only the one tab row for the focused view carries `aria-current="true"`.
- Toasts with Undo are reachable by keyboard (the toast region is a `role="status"` with a focusable Undo button, dismissed by Escape).

### 4.10 Reduced motion

Honour the shell convention: rules live under `@media (prefers-reduced-motion: reduce)` and are scoped `:root:not([data-motion="full"])` so the user setting overrules the system preference (`continuity.ui.test.ts` enforces this for every such rule). Under reduced motion: no FLIP (rooms swap instantly), no scale, no stagger, grips fade is 0 ms, the Undo toast appears without slide. Focus rings, announcements and all state changes stay.

### 4.11 Pop-outs

A pane torn out to its own window (the `tear` placement key) leaves the layout. The room keeps it in `popped` (app, view, params) and draws that cell dashed with a window mark at the cell's former position. While the pop-out window is open the room is considered to include it; entering the room from elsewhere does **not** re-dock it. The cell menu has "Bring back" (re-docks into its column or the next free one). If the pop-out window closes, the cell returns to normal drawing and the next enter opens that pane in the room as usual (popped is cleared on close). A room window itself (pop-out of the whole room) is out of scope.

## 5. States

Each state also exists as a small sidebar mock in the hub page.

| # | State | What the user sees | Rules |
|---|---|---|---|
| 5.1 | **Empty first run** | The live arrangement as a dashed big miniature labelled "Loose" and a single sentence: "Rooms remember how you arrange your panes." One button: "Save this as a room". If the offer chip applies, "Turn your 3 pinned layouts into rooms". Hallway lists whatever is open. | No rooms created for the user. The detector is armed. |
| 5.2 | **One room** | Big miniature of it, its tabs below, the hallway. No list of "other rooms" and no heading for it. A muted line under the miniature: "Split the screen and save another to switch between them." appears once, dismissible. | A single room and the Loose state are visually different (solid vs dashed). |
| 5.3 | **Many rooms** | Big miniature of the current room, then up to 8 room rows (pinned first, then by recency), then "All rooms (N)" which opens a searchable list in the palette. Cap 24 rooms; at 24 the "Save" paths say "Delete a room to save another" with the oldest-visited named. | Rows are fixed height 56 px (48 px miniature plus padding). The list scrolls inside the sidebar. |
| 5.4 | **App uninstalled or disabled** | The cell draws grey with the app glyph and a dashed outline; the row meta says "Linear removed". | Entering skips that pane (`bundleLayout` returns it in `skipped`); a polite toast: "Linear isn't installed. Opened the rest." The pane stays in `Room.layout` so reinstalling the app restores it. `syncRoom` carries skipped panes over unless the user explicitly closed that cell or replaced that column. A room whose **every** pane is unavailable shows "Unavailable" and cannot be entered (`bundleLayout` returns the layout unchanged when nothing can open). |
| 5.5 | **Closed or crashed pane** | A pane the user closed while in the room leaves the room at the next autosave (rooms are live). A pane whose frame crashed draws with a "!" corner mark and `aria-label` ", stopped". Cell menu: "Reload". | Closing a pane in a room is an edit of that room; it is undoable with Mod+Z (layout undo) and the room is rewritten. Crashed state source: see gap G3. |
| 5.6 | **Room open in two windows** | Row meta "Also open in another window" (from the live flag, 3.6). Entering it from the second window is allowed and does not steal the first. | Only the focused window writes layout autosaves; last write wins by `updatedAt`. No lock, no prompt. |
| 5.7 | **Offline** | Rooms work: they are local data. Miniatures are drawn from stored data and need no fetch. Panes show the app's own offline state. | Tidy (Agent) disabled with "Needs a connection". Heuristic Tidy still works. Nothing in Rooms blocks on the network. |
| 5.8 | **Pop-out present** | Dashed cell with window mark, "Bring back" in the cell menu. | See 4.11. |
| 5.9 | **Org-locked layout** | If the organisation fixes the arrangement through a team layout, Rooms shows it as a room with `origin:"team"` and a small badge. | A `fixed` team layout is applied once per revision and does not lock panes (`sharedLayouts.ts`); the member can rearrange and the room autosaves. No org lock on the sidebar layout choice was found; if one exists or is added, Rooms is hidden from `LAYOUTS` and the Classic layout remains. Whether a team room can be non-deletable is Q7. |
| 5.10 | **Narrow window** | One cell drawn solid, the rest dimmed and dashed (4.5). | Grips and insert-drop hidden. |
| 5.11 | **Private tabs** | The cell shows "Private tab" and no title; the room list shows no private entries. | Never persisted (3.5). |

## 6. Motion

Source of truth is `language.html` (150 / 200 / 350 / 600 ms, one curve). The kit tokens are `--dur-layout: 280ms` and `--ease: cubic-bezier(.2,.8,.2,1)`. The mock used 360 ms for the room swap. Decision: add `--dur-room: 350ms` to `ui/kit/src/tokens.css` and use the kit `--ease`.

**The grow/shrink FLIP.** When you enter a room, its small miniature in the list becomes the big miniature at the top, and the old big miniature becomes a small row. Implementation: `flipRect(el, from, to, {dur, ease})` in `ui/kit/src/flip.ts`. The existing `useFlip` is translate-only; the room swap needs scale as well, so this is a **new** function, not a change to `useFlip`:

1. Measure first rects of every `[data-key]` element (`room:<id>` for miniatures, `cell:<room>:<pane>` for cells) before the state change.
2. Apply the state change (render).
3. Measure last rects. For each key present in both, animate `transform` from `translate(dx, dy) scale(sx, sy)` to `none` with `transform-origin: 0 0`, duration `--dur-room`, easing `--ease`. Cells inside a miniature keep their own FLIP so a 2-cell small miniature grows into a 2-cell big one without the cells distorting: animate the container with scale, and counter-scale children only if they are text (text is not drawn in the small miniature, so there is nothing to counter-scale).
4. Elements that appear (the room list after a flip) fade and rise 4 px over 240 ms with a 60 ms delay (`--dur` of language.html's medium step).
5. The room tabs list below cross-fades 200 ms; the big miniature's focus ring appears after the flip ends.
6. Pane contents do **not** animate: the real panes switch through the existing layout transition (`--dur-layout`, 280 ms), which is the only thing moving in the stage. The sidebar FLIP and the pane transition start in the same frame and finish within 70 ms of each other; that is intentional and keeps them reading as one gesture.

Other motion: resize is live (no easing), drop highlights fade 150 ms, toast slides 200 ms, the Tidy ghost rows fade in 200 ms staggered 45 ms. Under reduced motion all of it is instant (4.10). Guard against stacked flips (rapid room clicks): cancel the running animations before measuring (`el.getAnimations().forEach(a => a.finish())`) and ignore a click that arrives while `enterRoom` is applying (single in-flight switch).

Performance: no more than 8 miniatures animate at once; rooms beyond the 8th row are not measured.

## 7. Edge cases and decisions

| # | Case | Recommendation |
|---|---|---|
| E1 | The same app+view is in two rooms (Notes in both) | Share the live view on switch (bundleLayout moves it). Params of the open view win over the room's saved params (existing bundle rule). |
| E2 | A tab is a member of two rooms | Not allowed. One room per entry; moving is explicit. The tab stays visible in the flat list with the room dot. |
| E3 | Room with a pane the window cannot show | Project as in 4.5; never delete the extra panes. |
| E4 | Autosave while a drag or resize is in progress | Suppressed until release. |
| E5 | Autosave when the layout changes because of a room switch itself | `enterRoom` sets an `applying` flag; `syncRoom` skips until `replaceLayout` settles, otherwise the new room would be overwritten by the transition frame. |
| E6 | User closes the last pane | Room keeps its saved layout; the live shell has no panes, so autosave would write an empty layout. Rule: never autosave a layout with zero panes and no dock; the room keeps its last non-empty layout. |
| E7 | Room name collisions | Allowed. Disambiguate in the palette by appending the app list. |
| E8 | 25th room | Refused with a message naming the oldest-visited room to delete. No silent eviction. |
| E9 | Deleting a room that is current in another window | That window keeps its arrangement and becomes Loose on next event. |
| E10 | A saved layout and a room describe the same arrangement | Both exist. `matchesSaved` is computed for rooms only for the "is current" highlight and the detector; pinned layouts keep their own highlighting. |
| E11 | Workspace switch (Ctrl+Shift+[ / ]) | Rooms are per workspace; the switch loads that workspace's rooms and enters its last current room only if the live layout matches it, else Loose. Never auto-enter on a workspace switch (it would fight the workspace's own restored layout). |
| E12 | Layout restored at launch | The workspace layout restore wins. `current` is set only when the restored layout `matchesSaved` a room. |
| E13 | Pins (pinned tabs, favourites) | Pinned tabs stay a global strip above the rooms, as in Thread. Rooms do not own pins. |
| E14 | A room's stack (pile) is emptied | The room stays; its stack link shows as an empty state "No tabs in this group". |
| E15 | The user edits a room while Tidy proposals are open | Proposals recompute from the current hallway; accepted ones that are now stale are dropped. |
| E16 | The detector fires while a modal or the palette is open | Suppressed until idle for 5 s. |
| E17 | Team layout reapplied (new revision) while in a room | Offer "Keep as a room" (3.3) and apply the layout as before; the current room is saved first (step 1 of 4.5). |
| E18 | A room with a sidebar-panel view and the user switches to Classic | Panel remains as the layout has it; no change. |
| E19 | Sidebar collapsed (Mod+\\) | Rooms are not reachable except by palette and the rail; the rail shows the current room's name and the next/previous palette commands work. Collapse never changes the room. |
| E20 | Frame LRU pressure (more than 6 rooms recently used) | Older rooms' frames are discarded after the grace; entering them reloads the panes. The room row shows "Reloads on open" only when the app declares it cannot restore silently (not in v1; rows show nothing). |

## 8. Implementation plan

Small, PR-sized, in order. Each lists the files, what its tests assert, and the existing tests that constrain it. Run the shell's vitest suite (`ui/shell`) for each; no step edits Rust.

**Step 0 (parallel, separate track): app contract for pane-specific activate (gap G1).** `apps/browser/src/core/sidebar.ts` and the shell `sidebar.activate` command (`frame/sidebar/commands.ts`): add an optional `instance` (the pane view id) so an activate request can target a pane. Tests: command passes `instance`; the browser app activates the tab in that instance; old callers without `instance` unchanged. If this slips, steps 3 onward ship restoring layout + `params` only, and tab restore lands later.

**Step 1: model, pure.** `ui/shell/src/state/rooms.ts`, `rooms.test.ts`. Types of 3.1, `arrangementSig`, `roomFromArrangement`, `roomLayout`, `syncRoom`, `cellsOf`, `resizeRoom`, `dropOnCell`, list ops, `parseRooms`/`serializeRooms`, `noteArrangement`/`shouldSuggest`, `tidyProposals`. Tests assert: signature ignores titles and param values; `roomFromArrangement` then `roomLayout` on the same layout is a no-op (`matchesSaved` true); narrow projection keeps hidden panes and `syncRoom` does not drop them; zoom round trip; skipped panes survive a sync; private entries never appear in `tabs`/`members`; resize clamps at `MIN_PANE` and snaps to detents; drop zones map to insert/swap and refuse at limits; one-room-per-entry; parse drops a bad room and keeps the rest; caps (24 rooms, 40 members, 6 recent, 200 KB trim); the detector's two-day and 10-minute rules and `dismissed`. Constraints: reuses `savedLayouts.ts` exports (`captureLayout`, `bundleLayout`, `matchesSaved`, `suggestName`, `parseSavedLayout`, `cleanName`) and must not change them; `savedLayouts` tests stay green.

**Step 2: store and persistence.** `state/roomsStore.ts`, `roomsStore.test.ts`. Signals `rooms`, `currentRoom`, the debounced writer, `storage`-event sync, the live-window flag, `sessionStorage` current. Tests assert: writes are debounced 600 ms and coalesced; a second store instance re-reads on a `storage` event; a lower `updatedAt` write is dropped; unfocused window does not write layout; storage throwing (private mode) leaves rooms working in memory; workspace-scoped keys; delete + restore round trip. Constraint: follow the localStorage/`store.get` patterns used for `mini.savedLayouts.v1` and `sidebar.ts` (`store.get(local, ...)`).

**Step 3: enterRoom controller.** In `roomsStore.ts` (`enterRoom`, `saveAsRoom`, `leave`), wired to `replaceLayout` and `recordLayout` in `state/store.ts`. Tests (store-level, with `hooks` mocked like `frames.test.ts`): enterRoom passes `[]` as closed and `hooks.framesClosed` is never called with the old room's views; the old room is saved before applying; one layout-undo step is recorded and `undoLayout` returns the previous arrangement; a view present in both rooms keeps its id; skipped apps produce the toast text; a second enter during the first is ignored; no autosave of the transition frame (E5); zero-pane layout is never saved (E6). Constraints: `frames.ts` / `frameLru.ts` behaviour (parking, LRU 6/24, 300 ms) must not change; `layoutHistory` limit 20.

**Step 4: miniature component.** `ui/shell/src/frame/sidebar/Miniature.tsx`, `rooms.css`, `Miniature.ui.test.ts`. Draws `cellsOf` big and small; roving cells; grips as separators (no behaviour yet beyond keyboard focus). Tests assert: roles and names of 4.9; only the big one is interactive and the small is `aria-hidden`; 1, 2, 3 cells and dock and notch geometry; dimmed state; missing-app state; reduced-motion CSS present in the `:root:not([data-motion="full"])` form (read as text like `continuity.ui.test.ts` does). Constraints: no change to `.th-map` / `.th-cell` or `thread.css`.

**Step 5: the Rooms body.** `frame/sidebar/Rooms.tsx`; `state/sidebarModel.ts` (`SidebarLayout` adds `"rooms"`, `LAYOUTS` entry, Thread's label becomes "Classic (Thread + Lens)"); `frame/Sidebar.tsx` (branch on `lay`, `LayoutMenu` icon map entry); `pages/settings/Appearance.tsx` (Segmented comes from `LAYOUTS`) and `frame/QuickStyle.tsx` (`SIDEBAR_LAYOUTS` is a separate list: add Rooms). Shows big miniature (or Loose), room rows, the current room's tabs, hallway, empty/one/many states. Tests assert: with no rooms the empty state and the Loose miniature show; with N rooms the row order is pinned then recency; the "All rooms (N)" row at more than 8; the hallway lists `loose`; `aria-selected` on the current room; search stays above the body and the palette opens from the sheet. Existing tests that **must be updated deliberately in this PR**: `threadModel.test.ts` "offers Thread first and keeps the old layouts" (line 35 area; the expected id list gains `"rooms"`); `layouts.ui.test.ts` "only marks the focused view's row current across all five layouts" must include Rooms and pass unchanged in its assertion; `thread.ui.test.ts` stays untouched and green. `continuity.ui.test.ts` must pass without edits.

**Step 6: interactions.** Resize grips (pointer and keyboard), focus cell, drop on cell halves, drop row onto a small miniature, row menu "Open in pane...", cell menu. Files: `Miniature.tsx`, `Rooms.tsx`, `frame/sidebar/dnd.ts` (new drop kinds route to `placeExternal`; do not change existing keys `slot|insert|swap:i`, `dock`, `stage`, `tear`). Tests assert: drag of a grip calls `resizePair`/`applyWidths` per frame and `recordLayout` once; detent snap and Alt bypass; min stop; keyboard resize announces; drop zones produce `insert` vs `swap:i`; refused drop announces; moving a tab between rooms. Constraints: `dnd.ui.test.ts`.

**Step 7: motion.** `ui/kit/src/flip.ts` (`flipRect`), `ui/kit/src/tokens.css` (`--dur-room`), `Rooms.tsx` use. Tests assert (unit, with a stubbed `animate`): translate and scale values from rects; in-flight cancellation; no animation when `reducedMotion()`; no more than 8 keys animated. `useFlip` tests stay green (not modified).

**Step 8: creation flows and commands.** Save as room, suggestion chip, inline rename, reorder (drag and Alt+Up/Down), delete with Undo toast, palette commands, `SHORTCUTS` entries if chords are adopted. Files: `Rooms.tsx`, `roomsStore.ts`, `frame/sidebar/commands.ts`, `Overlays.tsx`. Tests assert: suggestion appears once the detector fires and never when dismissed; Save names via `suggestName` and puts the name in edit; rename Enter/Escape; delete then Undo restores position; commands exist in the palette. The chord-collision test must pass with any new chord.

**Step 9: stacks, Tidy v1, migration chips.** Make room from a stack; heuristic Tidy and ghost rows; one-time pinned-layouts offer. Tests assert: pile membership is implicit (a tab added to the group appears in the room); Tidy proposes only groups of 3 or more and creates nothing before Accept; the pinned-layouts chip converts bundles only and is shown once; Classic state untouched.

**Step 9b: Kin.** `state/rooms.ts` (`KinLink`, `kinOf`, `kinStack`, parse and clamp), `Rooms.tsx` (kin mark, "Show kin" lift, relation labels, ring on the miniature cell, "Make a stack from these"), `frame/sidebar/commands.ts` (palette command), and the publisher side: `apps/browser/src/core/sidebar.ts` (opener as `from`), the Agent app's sidebar entries (run id as `from`), Notes if it can publish citations. Tests assert: `from` is clamped to 3 and unknown `rel` is dropped on parse; private entries store and receive no `from`; `kinOf` returns the opener, citing notes and run, with the room of each; `kinStack` caps at 3 up and 12 down; Show kin dims nothing permanently and Escape restores; "Make a stack" creates a stack, creates no room and moves no tab; the lift is announced; a link whose other side closed shows "closed". Depends on step 9 (stacks) and on the publishers; ship the shell half first (it shows `opened` from "Open beside" with no app change).

**Step 10: states polish and accessibility.** Missing-app, crash mark (when G3 is resolved), pop-out, two-window flag, narrow/zoom projection in the UI, announcements. Tests assert: each state's markup and ARIA names (section 4.9 and 5); zoom round trip; narrow window renders dimmed cells and hides grips; `announce` strings.

**Step 11: ship.** Flip `DEFAULT_LAYOUT` for new installs per Q1, add the "Try Rooms" offer for existing users and "Back to Classic" in `LayoutMenu`. Update PRODUCT.md status and FLOWS.md rows (add TAB rows for Rooms flows) in the same PR. Tests: new install default is `"rooms"`, existing stored choice is respected, Back to Classic round trip.

Definition of done for the feature: Steps 1 to 10 merged (9b joins them when Browser and Agent publish `from`); vitest green; the hub page and this spec match the shipped types (update both if a field changed).

## 9. Open questions for Vinny

1. **Default.** Ship Rooms as opt-in first (Appearance) and flip the default for new installs one release later, or default for new installs immediately? Recommendation: new installs get Rooms on day one, existing users get a one-time "Try Rooms" offer; Classic stays for a release (PRODUCT.md #19).
2. **Day lens.** Rooms drops the Day and Stacks lenses from the primary view. Is the "Earlier today" memory worth carrying into Rooms (a "Today" strip of visits) or is the room list's recency enough? Recommendation: skip in v1, watch for requests.
3. **Auto-create vs suggest.** Rooms are only suggested from a recurring split (3.3), never created silently. Confirm that is the right line; the alternative (auto-create after N visits) is faster but clutters.
4. **One room per tab.** A tab belongs to at most one room (E2). Confirm; the alternative (many-to-many) makes the list ambiguous and needs a different row design.
5. **Dock when the room has none.** Recommendation: a room describes the whole arrangement, so entering a room without a dock parks the current dock. Alternative: leave the dock untouched unless the room names one.
6. **Sync.** Rooms are device-local in v1. Should v1.1 persist them host-side with the workspace layout (and so sync across devices)?
7. **Org control.** Can an organisation ship rooms that cannot be deleted or renamed, or is a team room always a normal room the member owns?
8. **Chords.** Is Mod+Alt+Up/Down acceptable for previous/next room, or stay palette-only? (macOS and some Linux window managers reserve it.)
9. **Room limit.** 24 rooms per workspace and 8 rows before "All rooms". Right numbers for the first release?
10. **Naming.** "Room" vs "Space" vs "Scene". "Rooms" is used throughout the concept and mocks; "Spaces" collides with other products and with Arc help in the mock data. Confirm Rooms.
11. **Kin publishers.** Can Browser (opener) and Agent (run id) publish `from` in v1, and does Notes publish citations? Recommendation: ship `opened` and `found` first; `cites` waits for Notes (3.8).

## 10. What could not be verified, and gaps in existing contracts

Verified by reading code: layout model and limits, `savedLayouts.ts` APIs, `replaceLayout` and frame parking, `LAYOUTS` consumers, shortcut conventions, reduced-motion convention, flip utilities, hub-page rules. Not verified, and why:

- **G1: activating a tab in a specific pane.** `sidebar.activate/close/snooze/move/action` have no way to target a pane instance. Tab restore (4.5 step 5) depends on step 0. Without it Rooms restores layout and `params` only.
- **G2: scroll position and in-app place.** The shell cannot see inside an app's frame. `place` rides on `ViewItem.params`; whether the first-party apps already write scroll or position into params is not confirmed. Pins as places (S, same release) is the work that defines this. Two hub concepts depend on this capture and are limited without it: Mise en place ([start.html#mise](start.html#mise)), which reopens an arrangement "where you left it", and Cairn ([mobile.html#cairn](mobile.html#cairn)), whose stone says where you were and what you were about to do. Until apps write position into `params` or `place`, both can restore the arrangement, the active tab and the url path only, and must not claim to restore scroll, selection or a half-typed line.
- **G3: crashed-pane state.** No shell-visible crashed/stopped flag on a frame was found. The "!" state in 5.5 needs a signal from `state/frames.ts` or the host; if it does not exist the state is cut from v1.
- **G4: `Entry.place`.** The mock's per-tab "place" has no counterpart on `SbEntry`; this spec keeps place per pane, not per tab.
- **Hidden columns staying parked rather than live.** The narrow/zoom projection relies on hidden columns being kept in the layout without a mounted frame. `restoreDefaultLayout` does this; the behaviour for items in hidden columns under `replaceLayout` was read, not run.
- **Frame LRU effect on instant switching.** The claim "switching back is instant for recently used rooms" follows from the LRU constants (6 live, 24 max, 300 ms grace); it has not been measured.
- **FLIP in a real browser.** The scale FLIP, its timing against the pane transition, and drag/resize feel were not run: no browser exists in this environment. The hub page was exercised only in a stub DOM.
- **Workspace scoping helper.** The exact helper that scopes per-workspace localStorage keys was identified by pattern (relay-scoped keys), not by a single exported function; step 2 must reuse whichever one the workspace layout save uses.
- **Chord conflicts.** The candidate Mod+Alt+Up/Down was not run through the collision test or checked against OS-level shortcuts.
- **Line numbers** quoted from tests (for example `threadModel.test.ts` line 35) may shift.
