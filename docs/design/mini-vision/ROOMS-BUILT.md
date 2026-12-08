# Rooms: what was built

This note goes with [ROOMS-SPEC.md](ROOMS-SPEC.md). It says which build steps of spec section 8 landed on branch `claude/project-thread-95n8c5`, what was left out, and what could not be checked here.

Rooms is **opt-in**. The default sidebar is still Thread, now labelled "Classic (Thread + Lens)". To try Rooms, pick it in the sidebar's layout menu, in Quick Style or in Settings › Appearance, or run "Show Rooms in the sidebar" from the palette.

## Built

| Spec step | What landed | Files |
|---|---|---|
| 1. Model | The room types of 3.1, the arrangement signature, a room made from the screen, the layout a room makes (bundle rules, moved views keep their ids), zoom, autosave merge that keeps hidden columns in a narrow window, the miniature's geometry, resize with detents and the 280 px minimum, list order (placed rooms first, then by last visit), rename, place, unplace, delete and restore, one room per entry, the hallway, the two-day or ten-minute suggestion rule with "Not now", Kin links (`addKin`, at most 3, unknown relations refused), parse and serialise with the caps (24 rooms, 40 members, 6 recent, 200 KB with recents trimmed first). Private and redacted entries are never stored. Addresses keep only origin and path. | `ui/shell/src/state/rooms.ts`, `rooms.test.ts` |
| 2. Store | Per-workspace storage at `mini.rooms.v1.<workspace>`, written 600 ms after the last change, followed across windows with the `storage` event. The current room per window in `sessionStorage`. A window without focus does not write layout changes. Storage failures leave rooms working in memory. A workspace switch loads that workspace's rooms and never enters one. | `state/roomsStore.ts`, `roomsStore.test.ts` |
| 3. Entering a room | Saves the room being left, applies the new one with `replaceLayout(next, [], focus)` so the old views are parked and not closed, one undo step, ignores a second switch while one is applying, never autosaves the transition or an empty screen, and reports skipped apps in a toast. | `state/roomsStore.ts` |
| 4. Miniature | Big and small miniatures, cells at their ratios with a floor so a 25% pane shows, dock band, side-panel notch, dimmed cells for a narrow window, missing-app cells, roving cells (Left, Right, Home, End, Enter, Z to zoom), grips as `role="separator"` with value text. | `frame/sidebar/Miniature.tsx`, `rooms.css` |
| 5. Rooms body | Loose state, empty first run, one-room hint, current room with inline rename, its tabs (focused pane first), other rooms as a listbox (Up, Down, Home, End, Enter, F2, Delete, Alt+Up and Alt+Down to place, a row menu), "All rooms (N)" past 8 rows, the hallway with "Make room" for a stack. Wired into `LAYOUTS`, the sidebar, its layout menu and Quick Style. | `frame/sidebar/Rooms.tsx`, `frame/Sidebar.tsx`, `state/sidebarModel.ts`, `frame/QuickStyle.tsx` |
| 6. Interactions (part) | Grip drag (one undo step per drag, snaps on release unless ⌘ or Ctrl is held) and keyboard resize with announcements; drop a row on the left or right of a cell to insert a column, in the middle to replace the pane; drop a row on another room's row to move it there; drop on the Hallway header to take it out of its room. | `Miniature.tsx`, `Rooms.tsx` |
| 8. Creation and commands (part) | Save as room, the suggestion chip, rename, delete with a ten-second Undo, and palette commands: Save as room, Next room, Previous room, Leave this room, Show Rooms in the sidebar, Back to Classic sidebar. No new key chords. | `Rooms.tsx`, `frame/roomsCommands.ts`, `frame/commands.ts` |

Existing tests changed on purpose, as the spec asks: `state/threadModel.test.ts` (the layout list gains `rooms`, and the Thread label) and `frame/sidebar/layouts.ui.test.ts` (both loops now include Rooms; the assertion is unchanged).

## Left for later

- **Step 0, tab restore in a pane.** Needs the `instance` field on `sidebar.activate` and the Browser app's side. Until then a room restores its panes, their order, ratios, dock, side panel, focus, zoom and each view's `params`, not the active tab inside a pane.
- **Hidden columns in a narrow window.** A room with more columns than the window can show opens with the columns that fit; the others are parked and stay in the room (autosave keeps them), rather than kept as hidden columns in the live layout.
- **Step 7, the scale FLIP** between a small and the big miniature. The big miniature only settles in with a short scale and fade, off under reduced motion.
- **Step 9, Tidy and the pinned-layouts offer.** "Make room" from a stack is in; Tidy proposals and the one-time "Turn your pinned layouts into rooms" chip are not.
- **Step 9b, the Kin UI.** The data part is in the model; the kin mark, "Show kin" and the publishers in Browser and Agent are not.
- **Step 10 polish:** the crashed-pane mark (no signal exists, gap G3), pop-outs, the "also open in another window" flag.
- **Step 11, the default.** New installs still get Classic. Open question Q1 is yours.

## Checked, and not checked

- Packages were installed with `pnpm install --frozen-lockfile` (Dec 8, 2026) and the checks were run on this branch:
  - `pnpm typecheck` passes in every package.
  - `pnpm --filter @mini/shell test`: 3386 pass, 1 fails. The failing test, `storeRemoteLayout.test.ts` (moving a view to another workspace), fails the same way on the commit this branch starts from, so it is not from this work.
  - `pnpm lint:style` passes.
  - Other packages: Canvas, Reader, Portal, Teamboard and Agent each have one or two failing tests, and every one of those also fails on the base commit. Editor failed once and passed on a rerun.
  - The Biome half of `pnpm lint` already fails on the base commit. This branch still adds non-null assertions and a few ARIA-role findings of the kinds the repo already has. The Rust half could not run here (no GTK libraries).
- Nothing was looked at in a running Mini: the miniature's look, the grip drag and the drop zones are unseen. To look: run Mini and pick Rooms in the sidebar menu.
