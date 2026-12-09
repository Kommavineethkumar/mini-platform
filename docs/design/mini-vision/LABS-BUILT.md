# Labs: what was built

After Rooms and the approval card + Trust ledger merged (PR 7), the next four ideas in the hub's final ranking (CRITIQUE.md §8.3) were built on branch `claude/project-thread-ho08o6`. Each is the first PR-sized step from the build queue in [BUILD.md](BUILD.md), and each sits behind its own switch in **Settings › Labs**. From round three, Vinny let labs that work fully be on by default: seven are (marked below), because they work end to end with nothing waiting on the host and never let the Agent do more without asking. The rest are off, and with a switch off Mini behaves exactly as before.

Why these four: they are ranks 1 to 4 of the final top ten (Stain, Visible hands, Kin, Change it by pointing). A second round built ranks 5 to 8 and 10, and a third built Pre-mended (rank 9) and the next five queue rows that need no Rust work (see Round two and Round three below). X-ray, queue row 9, needed request observation in the engines; its first step is under X-ray (first step) below.

| Lab | Switch | Where it shows | Default |
|---|---|---|---|
| Stain | Agent app setting `labsStain` | The Agent's run steps and the approval card | Off: wash and vouching not built; a routine that quotes a page would stop on every run |
| Visible hands | Browser app setting `labsHands` | Browser, while the Agent drives a page (native and off-screen pages) | Off: the engine layer is checked in a real Linux window (`examples/hands_window.rs`); not yet seen with the Agent driving, or on macOS |
| Kin | Core setting `labs.kin` | Sidebar, Rooms layout | **On** |
| Change it by pointing | Core setting `labs.point` | Palette: "Change it by pointing" | **On** |
| Passing paper | Core setting `labs.paper` | A pane's View options: "Pass this pane…" and "What crossed"; a lent pane's band | Off: passes to people are a preview; passes between rooms are real but not yet seen in a running Mini |
| Customs | Core setting `labs.customs` | The Agent's memory, inside a room | Off: wall built; needs a check in a running Mini |
| What it can touch | Core setting `labs.touch` | Installing or updating an app; an app's Library page | **On** |
| The bar knows the pane | Core setting `labs.bar` | ⌘K inside the window | **On** |
| Earned leash | none yet | Not shown: a model and card for the Trust owner to wire in | Not wired in |
| Pre-mended | Core setting `labs.premended` | Error messages across Mini | **On** |
| Look again | Browser app setting `labsLookAgain` | Browser: a chip by the address bar and the diff; History: "Forget what Mini saw" | Off: keeps page text on the device; sign-in detection is a guess |
| Half-remembered | Core setting `labs.recall` | Palette: "Layouts I had"; Privacy: "Forget layout history" | Off: keeps a record of what you had open |
| Living seams | Core setting `labs.seams` | The divider between two panes; Settings › Labs: "Seams this session" | Off: app crossings not yet seen in a running Mini |
| Gravity | Core setting `labs.gravity` | Sidebar Tabs lens: "Sort tabs" | **On** |
| Ask from where it asked | Browser app setting `labsAskWhere` | Browser permission prompts | Off: needs a check in a running Mini |
| Replay | Agent app setting `labsReplay` | Agent chat: a message's "Rewind to here" | Off: changes files; needs a check in a running Mini |
| Tide | Core setting `labs.tide` | Notices (toasts) | **On** |
| Missed notices | Core setting `labs.tideline` | A thin line at the bottom of the window | Off: not yet seen in a running Mini |
| Copy as call | Core setting `labs.copycall` | ⌘K while holding Option | Off: Alt alone may open the native menu on Windows and Linux |
| Glide | Core setting `labs.glide` | Control-Tab (Ctrl+Tab off a Mac); palette: "Glide between apps" | Off: the motion is not yet looked at in a running Mini |
| Pair | Core setting `labs.pair` | Sidebar: drag an icon onto another icon, a tab onto a tab or onto the Agent, or the same from the icon's or tab's menu; tap the tab in front; palette: "Restore Pair split" | Off: not yet looked at in a running Mini |
| Talk and point | Core setting `labs.talkpoint` | Voice, while it listens | Off: needs a check in a running Mini |
| Reel | Core setting `labs.reel` | ⌘K: the rolling first word (⌥↑ ⌥↓, click or wheel) | Off: the motion has not been seen in a running Mini |

| Gathered highlights | Browser app setting `labsGathered` | Browser, in Reader | Off: needs a check in a running Mini |
| Stream | Agent app setting `labsStream` | Agent › Stream | Off: companions run models unasked; not yet seen in a running Mini |
| First look | Builder app setting `labsFirstLook` | The first time a new app version is opened; Builder › Ship and Workshop | Off: needs a check in a running Mini |
| Typeset Reader | Browser app setting `labsTypeset` | Browser, in Reader | Off: figures, container queries and hyphenation need a check in a running Mini |
| X-ray | Browser app setting `labsXray` | Browser, in Site information | Off: first step only (counts, no blocking); not yet seen in a running Mini |

The switches and the page: `ui/shell/src/state/labs.ts`, `ui/shell/src/pages/settings/Labs.tsx`, with Settings search keywords that land on each row.

## Stain (rank 1)

- `apps/agent/src/core/stain.ts` records text from web results with the site it came from: value-like tokens (email addresses from 6 characters, other tokens from 12) and whole strings of 12 characters or more, after removing invisible characters, NFKC and collapsing whitespace. It is capped at 20,000 tokens and 400,000 characters, oldest first out.
- The guard shares one stain table per task, sub-agents included. Just before a call runs, a call that sends out of Mini (navigation, messages, posts, browser fills and clicks, MCP tools, web requests with an http(s) URL) and carries stained text gets `step.stain`: "Has text from example.com that would be sent to mail.google.com."
- The flag never blocks a call or changes its input; it makes the host ask (below).
- Not flagged on purpose: following a link that appeared whole on the page, sending text back to the site it came from, searches, and local writes such as Notes.
- **Asks, and shows it on the card.** The Agent passes the stain on the `actions.invoke` of a flagged step (every route: the SDK's invoke, the capability, the HTTP route for a project; also on the invoke that follows an approval), as `{ from, to? }` in exactly the shape the host's `Stain::parse` takes (`stainForHost` in `core/stain.ts`: origins that are site hosts, lower-cased, without a port; `to` is the destination site or one recipient's domain, else left out). The host always asks for it and builds a card with the flag `stained` and only Allow once and Don't allow (Trust PR 14). The shell draws the host's line ("Has text from mail.google.com that would be sent to northwind.example. Only a one-time yes is possible.") in the warn tone with the design's hatch mark, and never more choices than the host's card. With no origin the host would take, the call goes in Ask mode instead. With the switch off, no call carries a stain (tested).
- Default taken: `stained` acts like `injection` (only Once and Deny), but its line is calm (warn, not danger). Still off by default: nothing has been run in a live Mini, wash and vouch (the feature's point) are not built, and on by default a routine that quotes a page in a mail would stop for a person on every run with no lasting yes possible. Not built: wash, vouch, hatching, values through Notes, clipboard and drafts, short values like amounts, and stains across a resumed run.

## Visible hands (rank 2)

- Two surfaces, one behaviour. Pages the Browser paints itself (off-screen engines, the Chromium pack) get `apps/browser/src/ui/HandsLayer.tsx`: a focusable button on the cursor ("The agent's cursor. Press to pause the agent."), click, Enter or Space pauses through the control bar's own Pause, and "Paused. Resume or take over" sits by the cursor for 4 seconds.
- Native pages (the built-in engine on each platform) sit above the Browser's own document, so the engine draws it in the page's isolated world (CONTRACT §3.1.1 `overlay` `trail`, `grab`, `hint` and the `overlayGrab` event; `assets/automation/page-agent.js`). The Browser (`overlay.ts`) sends the trail with each step, takes the press target down while the agent acts and puts it back between actions, routes `overlayGrab` to the same grab as the off-screen layer, and has the engine draw the hint for 4 seconds.
- The press target sits on the cursor's body, never on its tip where the agent clicks; the engine also steps it aside for 1.5 s whenever the agent measures or acts, and hit tests look beneath it. It is mouse and touch only on native pages: a tab stop inside someone else's page would change the page, and the control bar's Pause is the keyboard path.
- A press travels from the isolated world under a per-launch secret name (page hooks on the built-in engines, the page agent's binding on the Chromium pack), and the host drops it unless the overlay asked for presses. A forged press could at most pause the agent.
- The overlay's host element now covers the viewport (pointer events still off) instead of being a 0×0 box with paint containment, which would clip the layer to nothing.
- A trail of the last three targets fades behind the cursor, only while the agent drives, never under reduced motion. Pure rules in `apps/browser/src/core/hands.ts`. With the switch off nothing is recorded, nothing is drawn, and the arguments sent to the engine are identical (tested).
- Defaults taken: the hint is text only, pointing at the control bar's buttons; no global shortcut.
- Real-window check (Dec 9, Linux, WebKitGTK under Xvfb, `cargo run -p mini-desktop --example hands_window`): the frame, cursor, trail and hint draw on a native page; a real pointer press on the cursor reaches the app as `overlayGrab` once; the page sees no click from it. The check first caught the press's release and click falling through to the page (here onto a Checkout button) because the target hid on press-down; the target now stays under the pointer until the release. X-ray's `origins` and outlines were checked in the same window.


## Kin (rank 3)

- Contract: `from?: KinLink[]` on sidebar entries (`sdk/types/sidebar.ts`, `checkEntryKin`), with shared cases in `sdk/js/contract/sidebar-kin.cases.json` that the Rust host can run too. Missing `from` is valid. Unknown relations, self links and repeats are dropped; more than 3 are cut; private rows keep none. Documented in `docs/CONTRACT.md` §3.4.
- The Browser publishes `opened` from a tab's live opener, never for or towards a private tab (DECISIONS.md R11).
- Rooms, with the lab on: a small branch mark on rows with kin ("Opened from Ring buffers, 2 related"), and "Show kin" in the row menu or K on a focused row pulls the thread (`kinGraph(...).thread`): the chain the tab was opened from, walked back to where it started (at most 8 steps), then what was opened from it and from those (at most 24 in all; siblings are not on it; a private row ends the walk). It is listed under the row from the start of the chain down, a step further along labelled by its neighbour ("opened Durable queues") with the row itself in its place and a small indent per step; every row on the thread is lit with "opened it", "further back" or "further on" and the rest dim. Focus moves into the list, arrows move, Enter opens, Escape, K or Done puts everything back and returns focus to the row. With the lab off: no mark, no menu item, nothing stored in rooms.
- The host keeps `from` (Trust PR 14: `check_entry_kin` in `crates/mini-host/src/sidebar.rs`, its test runs every shared case). Checked end to end: the Browser's published `from` passes the check unchanged (test), the host stores it with the entry in `core:sidebar` and returns it from `GET /api/v1/sidebar`, so it survives a reload; the Browser keeps `parentId` in its saved tabs and publishes it again. One mismatch fixed on the TypeScript side: the host trims U+0085 (next line) from link ids and does not trim a byte order mark from the entry's own id; `checkEntryKin` now does the same, with 14 more shared cases (36 in all, all passing in both).
- Defaults taken: `appId` on a link is optional (absent means the same app); the Browser publishes only while the opener is open and a room keeps its stored copy afterwards ("closed"); reverse labels are "opened from it", "found by it", "cited by it"; "Show kin" appears only on rows that have kin. Not built: a stack from kin (`found` and `cites`: see the found and cites step below).
- Next step (pull a thread): every open Browser relative in a pulled thread has "Open beside" (`frame/sidebar/kinBeside.ts`). The person's press puts it and the row in two Browser panes, the one further back on the thread on the left; two tabs of one Browser view move the left one to a new view, other panes stay open as hidden columns, focus stays with the row, and a toast offers Undo for ten seconds (only while the panes are still the two it made, so it never steps back a later change; Undo layout change works too). Not offered for a private or closed relative, another app's row, with the lab off or in a window too narrow for two panes. While a thread is shown, a pane whose front tab is a relative gets a ring on its cell in the big miniature (`panesShowing`), and the announcement says how many are on screen. The palette has "Show kin for this tab" (the tab in front of the focused pane, opening the sidebar as a sheet when it is hidden) and "Hide kin", in the Rooms layout with the lab on. Not built: gathering a thread into a new Room (the spec keeps one room per entry and has kin move no tab between rooms).
- Next step (found and cites): the Agent publishes what a chat's newest run found (`apps/agent/src/ui/sidebar.ts` `foundEntries`, `withFound`): the files it made or changed, then the pages it cited (`run.sources`, http(s) only, origin and path, no query or fragment), at most 3 per chat and 40 in all, as `item` rows under the chat ("Found in Ring buffers") with `found` from the chat's own row. Pressing one opens the chat; it has no menu. Nothing from a run walled in a Room (Customs tags the run with its Room) or from one whose context or any tool step says private or Incognito. Notes gives each pinned note `cites` to the pinned notes its `[[links]]` resolve to (`citesOf` in `apps/notes/src/core.ts`, the order written, at most 3, never itself or a note in Trash), republished whenever a pinned note changes. Both pass `checkEntryKin` unchanged (tested); 4 more shared cases (40 in all) pass in both the TypeScript check and the host's `kin_matches_the_shared_cases`. Rooms draws them with the labels it had ("found by it", "found it", "cites it", "cited by it"), and the mark now names the finder or the cited note ("Found by Ring buffers chat", "Cites Queue notes"). Chats and notes are rows in a room that has their app's pane; in the hallway they stay in their app's pile. Defaults taken: found rows come only from runs the Agent view holds (this session's, and interrupted ones it reloads), so they are gone after a reload until the run is loaded again (a room keeps its stored copy of the link); a found row links from the chat, not from the Browser tab the run worked in. Not built: a note citing a Browser tab (Notes knows only the address; the capture would have to carry the tab's id through the `create.note` intent), cites to notes that are not pinned (they have no row), and the `made` relation (the host drops it). The shell leaves found rows out of the sidebar while Kin is off (`kinOnlyRow` in `ui/shell/src/state/sidebar.ts`: an id starting `found:` whose links are all `found`), so the Agent's chats look as before with the switch off.

## Change it by pointing (rank 4)

- `ui/shell/src/frame/layoutEdit/partRegistry.ts`: 16 shell parts (top bar and its parts, docked band, sidebar and its parts, pane header, pane body), each naming 2 to 5 Settings rows. Tests check that every pair is a real Settings row that Settings search lands on.
- The palette command "Change it by pointing" (only with the lab on) starts pointing mode: hovering outlines the innermost part with its name, Tab and the arrows move in reading order, Enter or a click opens a popover of that part's settings with "Open in Settings", which opens the section and lights the row. The first Esc closes the popover, the second leaves. It holds native-page occlusion like the Lasso layer.
- Settings in place (next step): the popover is now a small panel by the part (a non-modal dialog named after the part, as in "Sidebar settings"). A row that is a plain choice is a live control, the same one Settings uses and through the same setter (`frame/layoutEdit/pointControls.ts`: theme, text size, accent, density, reduce transparency, increase contrast, sidebar layout, sidebar, hover reveal, sidebar color), so the change applies at once and is saved and synced as from Settings. Undo (a button, and ⌘Z or Ctrl+Z while the panel is open) takes the panel's changes back one row at a time; arrowing along one control is one step. Rows that are more than a choice (Look, the island, My layout, alerts, per-app looks) still open Settings on their row. Tab stays inside the panel, Esc or a press outside goes back to pointing and keeps what changed, changes and undos are announced.
- The gesture (next step, `frame/layoutEdit/pointGesture.ts`): ⌘, (Ctrl+, off a Mac) over a part opens only that part's panel, in place, from the shell or forwarded from an app frame as `shell.key`. It counts as pointing only while the pointer moved over the window in the last 4 seconds and its last act was not a click; otherwise (resting where you type, left the window, lab off, a runtime window) ⌘, opens Settings as before. ⌘, again while the panel is open opens Settings on the part's first row; one Esc or a press outside closes a gesture's panel and gives focus back. On touch, the spec's two-finger long press (550 ms, 10 px slop) opens the part between the fingers, and the lifting fingers press nothing. Over an app the part is the pane: the shell sees only the pointer entering the frame.
- Not built: parts inside app frames (the frame bridge's region messages run only inside a layout edit session, there is no hover or hit-test message, the manifest has no field tying an app region to its settings, and the shell cannot open an app's settings on one row); touch long-press over a pane's body (touches inside frames never reach the shell). Unchecked in a running Mini: whether the native Edit menu takes ⌘Z before the panel (the Undo button works either way), whether the native Settings menu takes ⌘, before the page, and a two-finger hold on a real touchscreen.

## Round two

### Earned leash (rank 5)

- `ui/shell/src/state/leash.ts`: a clean-use streak per (kind, place) from an append-only history. A denial, a strike, a rewind that wasn't forgiven or an error the person reported resets it; a use from a run the guard flagged doesn't count. `maxLeash(kind, risk)` reads the existing Trust matrix: send, delete and share top out at level 2, pay, install, connect and update stay at 1, high risk is always 1. `leashProposal` follows TRUST-SPEC §6.12: a streak of 2 gives nothing, 3 gives level 2, 8 at level 2 gives level 3, one step at a time, never above the matrix or an org ceiling. Harness, org and app lines never get a proposal.
- Expiry reuses `expiryFor` (30 days, capped by the line's risk). "Not now" cuts a widened line to 7 days at most.
- `frame/LeashProposal.tsx`: the card in the approval card's look, with only "Not now" and "Widen for 30 days", never an Always.
- **Not wired in and no Labs switch.** The spec puts this in `trustModel.ts` and the ledger, which the Trust branch is changing now, so it lives in its own files for the Trust owner to move or re-export.
- Defaults taken: forced high risk to level 1 though the spec's formula would give a saved-login fill level 2; a forgiven rewind counts as clean; a renewal after expiry starts again at level 2.

### Passing paper (rank 6)

- `ui/shell/src/state/passingPaper.ts`: lend (until ended or an end time, edit only with "Can edit"), give (theirs, can't be revoked, a copy only if asked) and copy (a frozen snapshot that revoking never touches), plus the "What crossed" log. Capped at 200 records and 500 log lines, saved on this device only.
- With the lab on, a pane's View options gains "Pass this pane…" (Lend / Give / Copy, a person from the same people search as Share layout, or a typed name) and "What crossed", where an active lend has "End lend".
- **To a person, a preview: nothing is sent.** Both screens say so. Not built: the network relay, the dashed "Lent to" strip on the pane, the other person's side, "Ask for it back", a shortcut.
- On this device (round two, `state/paperRooms.ts`, `state/paperRoomsStore.ts`): the dialog also lists the other Rooms, and that pass is real. Lend adds the pane to the room's arrangement (an empty column, a new column, or an empty dock) as a live view: it follows the owner room's saved view of that pane, takes no input unless "Can edit" (the frame and body are inert, `state/paneLocks.ts`), and wears a band "Lent from Research · view only" with "Give it back". End lend, Give it back or the end time take it out at once and leave the room as it was, in this window and in any other window showing that room (the record follows the `storage` event). Give moves it, with Undo on its notice; Copy adds a new pane with the view as it is now. A lent pane can't be passed on from the room it was lent to.
- Not built (round two): a lent pane carries the owner's view params, not the app's document, so a Copy of a note still opens the same note (an app-level duplicate needs the SDK); a view-only lend can't be scrolled (inert); the owner's dashed "Lent to" strip; passing to a window that is in no room.

### Customs (rank 7)

- Agent notes, recorded tasks and tidy-pass notes carry `room` and `roomName` when written in a room. A run in room A reads only untagged notes and room A's, through every path (prompt, recall, files tool, history, forget, edits by id), and can't change room B's. Old notes read as shared; a run with no room behaves as before. Digests and tidy passes never mix rooms.
- The shell passes the room in a new `room` bridge message (`frame/customsRoom.ts`, `mini.room` in the SDK, `RoomContext` in `@mini/types`, `docs/CONTRACT.md` §5). Only the Agent is told, and nothing is sent while the lab is off. No Rust change was needed: the shell posts this message itself.
- The Memory sheet shows a room chip on tagged notes.
- The wall (`apps/agent/src/core/memory/customs.ts`, `MemoryEngine.across` and `bringAcross`): a run in room A whose question, recall, notes grep or read by id reaches a note kept only in room B (B's best match beats A's own by a margin, or A has none) gets "Something matching this is kept in another room (Client Birch). Ask the person to bring it here." and never the content. The step carries the stop (`step.customs`: room, name, note id; the id never reaches the model); a stop found from the question itself is a "Kept at the border" step before the first turn. One chip per note per run.
- The chip: "Customs · Kept in Client Birch. The agent did not see it." with "Bring it into this room". The press (controller `bringAcross`) copies that one note into the run's room, tagged A, author the person, with `brought` on the copy, an add in the change log (Undo takes it back) and a "Brought from Client Birch" commit. No action reaches it and the engine refuses any author but the person. The Memory sheet marks the copy "Brought from Client Birch".
- Not built: an editable customs note that crosses instead of the whole note, a fresh run in the far room, walls on panes; a renamed room shows its old name on older notes. (Tool results and notes typed in the sheet: see "walls on tool results" below.)

### What it can touch (rank 8)

- `pages/common/CapabilityMap.tsx` and `touchMap.ts`: tiles in five areas for every capability Mini knows, lit for what the app asks, dim for the rest, amber when sensitive, outlined with "New" for access an update adds. One Tab stop, arrows move, and each tile reads as a sentence for screen readers.
- With the lab on it replaces the permission list in the install, update and incoming reviews; pressing a lit tile declines that permission, as the list's checkbox did. On an app's Library page the map sits above the Granted table and pressing a lit tile revokes it through the existing `revokeGrant`.
- Undo (round five): a revoke from the map of a grant made from a request strikes it in the Trust ledger, and Undo (toast and inline, 10 s) restores that same line; grants from the install review have no re-grant path, so the tile says there is no undo. Lit tiles show "Last used by an agent" from the activity log.
- Updates (LIB-09): the map tells access an update adds ("New", filled) from access it widens ("Wider", outlined; the host's `added[].change`), and marks what the installed version asked for and this one no longer does ("No longer asks", out of reach, from the shell's app list). A line above the map says it: "1.0.0 adds Vault. Network reaches further than before. 0.9.2 already asked for Terminal. It no longer asks for Git." An update that asks for more is titled "Terminal Buddy 1.0.0 needs more" with Keep current, Update without new access and Accept and update; Keep current grants nothing and says "Still on 0.9.2. Nothing was installed. 1.0.0 stays in Updates until you accept it." The update icon turns amber with "Needs review" in its tip when the offer adds access.
- Installs (LIB-03, LIB-05): the review's button names who it is for ("Install for Just me"), says "Installing..." while it runs, and ends on a ready screen ("Terminal Buddy is ready", installed for whom, "It can reach Files and Network. Nothing else.", Open once the app is in the shell's list, Done). A package from a file (host source `file`) says "From a file · publisher not verified", warns that Mini can't check who made it, and asks to "Install anyway".
- Not built: undo for install grants, the "In plain words" side list, "Allow once", the compact two-column form, step-by-step install progress (the host answers in one call), the Library ⋯ menu and a "Choose file…" picker with the size (needs a native file dialog), Builder's own preview of its app's map (the tile table lives in the shell and apps cannot see the lab switch), the 24-hour probation note (LIB-10).

### The bar knows the pane (rank 10)

- With the lab on, ⌘K in the window opens over the focused pane, centred, under its header, for panes 420px wide or more (bar at most 640px), with a small tab pointing at the pane and an outline on it. The app's own commands lead under "In Notes" with nothing typed (up to 8), and get a small boost while typing, not a pin. Narrow panes, no pane and the global-hotkey palette keep today's centred palette.
- Previews (round four): with the bar anchored to a pane, selecting one of the shell's own layout commands (move, swap, dock, pop out, detach, fill, restore, every Arrange preset) draws a ghost outline of the result over the panes, from their real boxes, in the palette's own layer. Nothing changes until Return. Apps' own actions get no preview: the action catalog has no way to declare one yet.
- Not built: app previews (needs a field in the action catalog and the SDK), dimming only the other panes, Tab to the next pane, an in-window ⇧⌘K.

## Round three

### Pre-mended (rank 9)

- The kit already had `FailureCard` (three parts plus a staged fix, a diff and Undo), used by the Agent's chat. `ErrorCard` (`ui/kit/src/parts/errorCard.tsx`) is a slim version of it: What happened, an optional What is safe, One thing to do, one action and Details. FailureCard's "What is safe" became optional so no card claims safety it can't vouch for.
- `ErrorState` in `ui/shell/src/pages/common/ui.tsx` draws it with the lab on. Six callers whose failure is a read say what is safe ("Your installed apps were not changed."); the rest show no safe line.
- The staged fix: `ui/shell/src/pages/common/fixPlanners.ts` holds the planners, and ErrorState takes the fix from `useStagedFix` (ErrorCard gained `staged`, `undo` and an `ok` tone). "Fix it" applies, the card then says what changed and keeps Undo even though the error is gone. Three real failures get one: a route to a model no provider offers (the host keeps routes when a provider is removed) goes back to the provider default, not inside an organisation; an MCP server that is on but cannot start because its command is not installed or a vault item is gone is turned off (settings and consent kept); an app's saved choice that is no longer an option, which blocks Save, goes back to its default in the form only. A rule, a policy or a sign-in code gets no plan.
- Not built: Try it on a copy, ticks to cut a fix down, an undo horizon, planners for the STA states (offline, storage full, model key, proxy).

### Look again (queue row 7)

- `apps/browser/src/core/lookAgain.ts` and `src/lookAgain.ts`: 2.5 seconds after an http(s) page loads, the Browser reads its reader text and keeps it with the version before it, on this device, for 30 days. Not for private or Agent tabs, pages under 30 words, or pages that look signed in (a cheap guess). Caps: 2,000 pages, 16 million characters, 100,000 per version. `changedSince` counts paragraphs added and removed, for the next step.
- "Forget what Mini saw" on the History page; clearing history also forgets the snapshots. Turning the switch off forgets everything.
- The diff (round four): the baseline moves only when you open the diff, so a reload never hides a change. A chip by the address bar ("Changed since Tue: 2 paragraphs added, 1 removed") opens a panel with added paragraphs marked and removed ones struck; Escape returns focus to the chip. Dropped as noise: whitespace, paragraphs that only moved, paragraphs under 4 words, and pairs that differ only in numbers, dates or times. A page that changed on each of the last 3 visits gets no chip.
- Round five: figures are judged by what is around them. Amounts with a currency, percentages, a figure near a price or fare word, and the one figure in a short paragraph are real changes, shown inline as "€22 → €24"; dates, relative times, counters and page-chrome numbers stay noise. A never-store list (mail, sign-in, bank, payment and health hosts, and account paths like /login and /checkout) plus "Never keep this site" in the panel, listed on the History page.
- Round seven, marks in the page (`core/lookAgainMarks.ts`, `src/lookAgainMarks.ts`): "Show in page" in the diff, or the pin beside the chip, marks the added and changed passages on the page itself through the Browser's page-script path (`evalIn`, as find-in-page counting uses), with the CSS Custom Highlight API where the engine has it (the page's DOM is not touched) and boxes that ignore the pointer otherwise. Removed text is never sent to the page. Previous change, "2 of 4", Next change and Clear marks sit in the panel, or beside the chip when it is closed; [ and ] step, Escape clears (a second Escape closes the panel); each step is said to screen readers ("Change 2 of 4, added: …") and the current change is marked in the list. Marking counts as seeing the changes. Marks go with a load, an address change, the switch going off, "Never keep this site" and forgetting. Passages are found with whitespace and case set aside; a long one by its first and last 40 characters; ones no longer on the page are counted.
- Not built: "Look again" in place of Reload, marks inside frames and shadow roots, engine signals for signed-in pages, encryption per profile.

### Half-remembered (queue row 8)

- `ui/shell/src/state/layoutRecall.ts` and `layoutRecallStore.ts`: a layout that stands for 10 seconds in the main window is recorded (apps, views, split, workspace, room; no page text or titles; private views keep only their app), merged with the same layout seen within 30 minutes, kept 90 days, at most 400.
- The palette shows up to 5 "Layouts I had" rows matching app names, time words (yesterday, last week, weekdays, morning…) and room or workspace names; picking one restores it through the same path as Undo layout change, with an Undo toast. "Forget layout history" sits in Settings › Privacy.
- Round five: "Layouts I had…" opens a clue form (apps, roughly when, room) that narrows the list live with a fit bar; "Not it" hides a result for this search and ranks it lower next time.
- Round nine: typed words are read the way people say them (`state/recallMatch.ts`): a misspelled app ("termnal"), a kind of thing for an app ("the one with the PDF"), a file or site kept in a view, loose time words ("tuesday afternoon", "a few days ago"). A layout that fits most clues still shows, lower, and each result says why it is there and which clue it missed; words that match nothing are left out instead of emptying the list. Partial restore: Right arrow or "Pick panes" on a result opens a small map of that layout, and "Restore these" brings back only the picked panes through the same undoable path.
- Round eleven, how sure: every picked chip starts as a maybe and shows in a "How sure" row; pressing it there (or S on the picked chip) marks it sure. A sure clue filters (a sure time needs the layout inside the window, not a day off; sure apps must all have been open); a maybe clue never leaves a layout out, it only changes the order. Each result says which: "Sure: Browser. Maybe, fits: yesterday. Maybe, missed: no Notes." (`rankRecall`, `clueLine` in `state/layoutRecall.ts`). The clue form and the "Layouts I had" rows now open from the floating palette too: it reads the switch, the record and "Not it" afresh each time it is shown (`refreshRecallForFloating`), and a pick is handed to the main window as `recall:<id>`, restored there through the same undoable path. A "Not it" said there ranks lower in the main window too.
- Not built: the sketch canvas; "Not it" loosening the weakest clue; how-sure words typed in the search ("definitely", "I think").

### Living seams (queue row 10)

- `ui/shell/src/state/seams.ts` and `seamsSession.ts`: a session-only log of crossings between panes (kind and content type only, never the content), last 200, paired either way round for the drawn seam. Shown as "Seams this session" under the lab in Settings › Labs.
- What it sees today: intents one app sends another through the shell, when delivered. Pastes and drags between app frames never reach the shell (native clipboard), and Browser tab drops are recorded only once `Panes.tsx` calls `tabDropSeam`.
- The drawn seam (round four): Browser tab moves between panes and Lasso sends are now recorded too. The divider between two neighbouring panes with a seam shows a quiet line and a count button; hovering or focusing it shows the ledger ("Browser → Notes: 2 links, 1 file, last at 10:42", kinds only). It never takes the resize drag.
- Not built: crossings inside app frames (pastes, drags) until apps report them; on native pages the mark is drawn under the page (occlusion needs the ledger added).

### Gravity (queue row 12)

- Pure rules in `ui/shell/src/state/sidebarModel.ts`, recorder in `gravity.ts`: a visit counts after 2 seconds of focus, dwell adds up to 3 more per visit, weight halves every 2 days, at most 200 tabs, never pinned, private or redacted rows.
- The Tabs lens gets "Sort tabs: Recent / By weight" (Recent stays the default) and one to three dots with the weight said in words for screen readers.
- Round five, in By weight only: a tab under weight 0.5 not visited for 3 days sinks into the existing Later tray (never closed, still found by the filter); opening it floats it back. A third visit within 10 minutes lifts a tab with a short "back" cue. Pinned rows keep their slot.
- Not built: Pins as places (needs the favourites grid and the Browser).

### Ask from where it asked (queue row 13)

- With the lab on, a site's permission request is a card under the address bar, naming the site with its registrable domain in bold, with Allow once, Allow for this task and Don't allow (Escape). "For this task" lasts while the tab stays on that site and, on a tab the Agent drives, while that run drives it; it is kept in the Browser's memory only, because the engines have no scoped grant. A lasting block only from site information.
- Round five: when an embedded frame from another site asks (Chromium, WebView2), the card says so ("Asked by an embedded frame from ads.example, not by news.example itself"); the allow buttons wait 600 ms so a click meant for the page can't approve; a request for several permissions names them all and a task yes covers exactly that set.
- Second step, from where it asked: when the card appears the Browser asks the page itself, through its page-script path (`evalIn`), what raised the request (`core/askAnchor.ts`, card in `ui/Prompts.tsx`). Another origin asking: the one visible frame on the page that loads from it (none if two do). The page asking itself: the control that has focus or sits under the pointer, only within 1.5 s of the request and while the page has a recent gesture (`navigator.userActivation` where the engine has it). The card then points down at it and says "Asked right after you used “Join with camera”, outlined on the page." (the agent, on a run's tab); the thing is outlined in the page (closed shadow root, ignores the pointer, follows it, goes with the card or after 65 s). Anything else falls back to the address. It is a pointer only: what is asked and by whom still comes from the engine's event, and the answers are unchanged.
- The engine anchor: where the engine draws the page in place, the Browser arms each page on load while the lab is on (`askArm.ts`), and the engine's page layer remembers the control the person last pressed, from trusted presses read in the page's isolated world, so the page can neither see the listening nor fake a press (CONTRACT §3.1.1 `anchor`, `assets/automation/page-agent.js`, both hosts). The card asks the engine first: the control actually pressed within 1.5 s of the request, named by its accessible name, or the asking origin's one frame, outlined in the engine's own closed layer. The page-script guess above is only the fallback, for an engine without the op or a page that was not armed. Checked in a real Linux window with a real press (`examples/hands_window.rs`).
- The mark in the address: a task's yes leaves one small icon per permission in the address field (`ui/AskMarks.tsx`); it opens site information, where Stop ends it.
- Always allow: site information's "For this task" turns a yes on the page's own origin into a lasting allow for the profile (the person's own tabs only, never private or agent tabs), listed under "Permissions you answered" with Ask again. Lasting answers are kept per permission, and a request for several (camera and microphone) is allowed only when every one was allowed, refused when any was blocked, asked otherwise (`pages.ts` `autoAnswer`, also for the classic bar).
- Not built: pausing the page behind the card (the asking call is already held by the engine), a mark on the page's own button, a pulse on a background pane's tab.

### Pair (not from the hub's ranking)

From a design post: drag from the tab in front onto another one to open a split, tap to go back to one pane. Off by default.

- `ui/shell/src/state/pair.ts` keeps the pair (two item ids) while the layout is that split or one of them alone with the other as a hidden column, and forgets it on any other change. Nothing is closed: other views become hidden columns, and every change goes through `replaceLayout`, so Undo layout change steps back.
- Icon onto icon (`frame/sidebar/dnd.ts` `beginPaneDrag`): while the drag is still inside the sidebar, another app's icon under the pointer lights up and "Split with …" is announced; releasing opens the dragged app on the left and the other on the right, moving views that are already open rather than opening them again. Escape and pointercancel cancel.
- Tap: with a Pair split on screen, the focused member's icon gives it the whole window; in one pane the other member's icon brings that one to the front. "Restore Pair split" in the palette, or the same drag, puts both back.
- Tab onto tab: the middle third of another Browser tab's row splits the two tabs into two Browser panes; the dragged tab moves to a new Browser view with the Panes tab drop's params (`tabAdoptParams` in `state/tabDrop.ts`) unless the two are already in different views. The edges of the row still reorder.
- Tab onto the Agent's icon: the Agent opens beside the Browser pane showing that tab, handed `{ page: { url, title }, source: "pair" }` (a context chip; no prompt, nothing sent, no mode).
- Not checked: native drags between a Browser page's own tab strip and the sidebar, and whether the Browser selects the tab it adopts, need a running Mini.
- Second step: the tap and the keyboard.
  - Tap the tab in front, as in the design post: in a Pair split, a click on the sidebar row of the tab the focused pane shows gives that pane the whole window (`tapPairTab` in `state/pair.ts`, wired in `frame/sidebar/rows.tsx`). In one pane, a click on a tab of the pane out of sight brings that pane back to the front and shows the tab there; before, it was activated in whichever Browser view was in front. Any other row click is today's activate. This is what makes two-tab pairs tappable, since both members share the Browser's icon.
  - Pair was drag only. With the lab on, an app icon's menu (right-click or the context-menu key) lists "Side by side with" the pairable apps open now, those on screen first, at most six; on a pair member it offers "Fill the window" or "Restore Pair split". A Browser tab's row menu offers "Split with" the tab the focused Browser pane shows, and "Ask the Agent beside it", the keyboard form of the drop on the Agent's icon.
  - A private tab is never handed to the Agent: the drop on the Agent's icon refuses it and its menu leaves the item out (Kin never links to or from one either).
  - A tab handed to the Agent opens the Agent's compact `panel` view when no Agent view is open yet (an open one is still moved, not duplicated). It is the chat made for beside a page, and the view Talk and point's marked words go to (below).

## Round four

### Replay (queue row 17)

- `apps/agent/src/core/replay.ts`, `ui/replay.ts`, `ui/Replay.tsx`: with the switch on, a user message's actions get "Rewind to here". It first shows what it will take back: that message and the later ones, the files their runs changed (from the kept checkpoints), runs whose copies are gone, and a "Can't be taken back" list (finished sends, publishes, credential and outside steps). Confirming sets the later turns aside as a branch named "Rewound" and reverts the files through the existing checked restore; a file changed since is left alone and named.
- "Undo rewind" stays until the next message is sent and puts the turns and files back. Disabled while a run is going.
- Not built: the scrubber over runs. The undo record lives in memory, so a reload loses Undo (the set-aside branch stays).

### Tide (queue row 18)

- The kit's toast stack can now time its own toasts (`ui/kit/src/toasts.tsx`): `pauseOnHover` waits while the pointer is over a toast or focus is in it, `countdown` draws a thin bar of the time left (still under reduced motion), and `undoWindowMs` keeps a toast with an action up at least 8 seconds. The shell's toast host passes them with the lab on; approval requests are never timed. On by default.
- Not built: triage. Round six added pausing while the window is hidden and the rising line (its own switch, Missed notices).

### Copy as call (queue row 20)

- `ui/shell/src/frame/palette/call.ts`: holding Option in ⌘K shows each action row's `mini call` line in the real CLI syntax (`mini call <action> '<json>'`), with placeholders from the input schema and never values you typed, and a Copy button; Option+C copies the selected row's line. The line is the row's description for screen readers.
- Second step: the call view on controls outside the palette (`ui/shell/src/frame/callView.tsx`, `callView.css`). With Option held, a top-bar action button under the pointer or focus shows a small chip under it with its `mini call` line and Copy; the "More actions" menu writes the line under each item. The line is what the control sends (the `input` its app declared), with placeholders only for required fields it leaves out (`controlCallLine` in `palette/call.ts`). Option+C copies the focused control's line and Option with a click copies instead of running. More, Customize, a Builder preview and a button whose action the app no longer declares show nothing.
- Not built: Settings rows (Mini has no settings command line) and sidebar entry menus: a row's own verbs go to the app's frame as `sidebar.action` and are not catalog actions, so they have no `mini call` line. Widget buttons and the native app menu are not covered yet.

### Second steps

The bar knows the pane (previews), Pre-mended (the staged fix), Look again (the diff), Customs (the wall) and Living seams (the drawn seam) each got their next step; see their sections above.

### Talk and point (from a reference, not in the hub's queue)

- Spec: `docs/superpowers/specs/2026-12-09-talk-and-point-design.md`. While Voice listens, a click drops a numbered pin and a loop drawn with the mouse marks an area in red ink, with a picture of it from the frame under it through Lasso's capture path (the Browser answers; never a private tab). Esc takes the last mark back. A region with no picture keeps a quiet note on the mark, never a toast.
- The shell keeps the marks (`ui/shell/src/state/talkPoint.ts`, `talkPointLive.ts`, the layer `frame/TalkPointOverlay.tsx`) and follows Voice's published `voice.session` through the link broker's new `onState`. It tells Voice the marks with `command voice.marks` on every change; Voice sends the words to the Agent's panel with the marks' numbers placed in the sentence (when the browser's recognition gives timing), a "Marks:" list and the pictures attached. The shape and the message builder are shared in `@mini/types/talkPoint`. With no marks Voice hands off exactly as before.
- Off by default: it takes clicks in Mini's window while Voice listens, and the occlusion hold and capture have not been seen in a running Mini.
- Second step: pins that show what they point at, and words to the Agent beside you.
  - A pin was only a name ("pin on Browser, example.com"), so "what does this mean [1]" left the Agent guessing. Now a pin over a frame that shares pictures asks for the area around it (320 by 200 px, moved to stay inside the frame; `pinView` in `state/talkPoint.ts`) and the Marks line says where the pin sits in it: `[1] pin on Browser, example.com, 0.9 s into the sentence, picture attached as "Mark 1" with the pin 50% across and 40% down`. A pin with a picture gets a second ring; one without stays a plain pin and nothing is said (no note, no tag). Never from a private tab.
  - Areas come first: when the four pictures are full, an area's picture takes the places of the newest pins' pictures (`makeRoom`), and those pins stay with a note. A pin never takes another mark's place.
  - When an Agent `panel` view is on screen as a column, marked words go to it instead of opening the side panel: the Agent of a Pair split first, else the focused one, else the only one (`agentTarget`, the `talkTarget` signal). The shell names it in `voice.marks` (`to: {instance, view: "panel"}`, checked by `checkTalkTarget`); Voice opens the same `panel` view with that `instance`, so the shell hands the open Agent the words (`view.params`, which it already takes) and, if that pane has closed meanwhile, the open falls back to the side panel exactly as before. The hint says so: "Goes to the Agent pane". Words with no marks still go as they always did.
  - Together with Pair: drop a tab on the Agent's icon, then talk and point at the page. The words, the marks and their pictures land in the chat that already has the page attached, beside it, instead of a second Agent in the side panel.
- Not built: pop-out windows and the top band, pictures from apps other than the Browser, a marked sentence to a named bot.

### Shades (from a reference, not in the hub's queue)

From a design post ("50 shades of composer"): one message box that changes shape with what is going on, instead of status, requests and tools living elsewhere. Agent app setting `labsShades`, off by default. Pure part `apps/agent/src/ui/shades.ts`, view `apps/agent/src/ui/Shades.tsx`.

- First round (PR 24): a live line over the box with what the run is doing and for how long, a request waiting for you docked there (Review opens the shell's review, as from the card), what came of it for a moment after, dictation where the device has speech recognition, Research and Ensemble as removable chips, and the workspace and branch under the box.
- Second round: the box covers the whole run, not only its middle.
  - How it ended. A run that failed, was stopped or was cut off stays on the line in words ("The run failed: …") with Send again (the same `retryRun` as the thread's retry) and a dismiss, until a new run starts. A run you watched finish says "Done in 1m 05s · 6 steps · you allowed 2" for a moment; one that hit its step or token limit says which. A chat opened after its run finished says nothing.
  - A short question answered on the line. When the agent asks something with up to four choices, the choices sit on the line and a press answers through the shell (`question.answer`), exactly as the card in the thread does; a typed answer, several questions or a hand-off still go to the card (More / Answer).
  - With Crew on too, a split across sub-agents shows on the line as a dot per sub-agent in its crew colour (beating while it works) and the count in words ("Crew: 2 working, 1 waiting, 1 returned"), with Show to bring the crew card into view. When Porthole is on its card already says this, so the line leaves it to Porthole.
- Nothing here answers a request: requests are still reviewed in the shell. Tests: `apps/agent/test/shades.test.tsx`, `apps/agent/test/shades-round2.test.tsx`.
- Not built: typing a question's answer in the box itself, and the line's look in a running Mini.

### Crew (from a reference, not in the hub's queue)

From a design post ("One agent plans. Four agents build"): a lead agent's plan fans out to sub-agents that run side by side, each on a card that follows it live, and the results merge back into one summary that says how much faster running them at once was. Mini already had the engine (`delegate_parallel`, up to 4 children); Crew changes how it reads and lets the person narrow it. Agent app setting `labsCrew`, off by default.

- `apps/agent/src/core/crew.ts` is the pure model: each child's phase (waiting for a slot, working, trying again, returned, failed, stopped), what the lead is doing (N working, writing summary, done), the summary (the lead's next words after the fan-out step), and tokens, cost, wall time against one-after-another time with the speed-up.
- `apps/agent/src/ui/CrewCard.tsx` replaces the fan-out grid while the lab is on: the lead's plan with one colour per sub-agent, rails down to a card per sub-agent (model, time, short title, latest step, result, tokens and cost, details and its trace), rails back into the summary, the four figures, "N× faster than one after another" and Copy summary. Stop stops the lead run.
- "At once 1 2 3 4" on the card saves the app setting `crewConcurrency`. With the lab on, the loop runs at most that many children of one call at once, counting the ones that take turns (`Slots` in `core/subagents.ts`); it only narrows today's limit of 4, never widens it, and with the lab off nothing changes. A change takes effect on the next split.
- With Shades on too, the crew also shows in the message box's live line: a dot per sub-agent in its colour and the count in words, with Show to bring this card into view (see Shades).
- Not built: a "Run again" button (re-sending a turn takes the earlier answer out of the chat), and the card's look in a running Mini.

### Theme wipe (from a reference, not in the hub's queue)

- A design post revealed a redesign with a vertical line and a round ‹› handle sweeping across the window from right to left: right of the line is the new look, left of it the old one. `labs.wipe` does that for light and dark (`ui/shell/src/state/themeWipe.ts`, the shell's theme in `themeWipeShell.ts`, the palette in `frame/wipeCommands.ts`).
- A click on Theme in Settings › Appearance or the Look panel (⌘⇧L), or the palette's "Wipe to dark theme" / "Wipe to light theme", plays one sweep (750 ms) when the colours change.
- The easter egg: hold both Shift keys for half a second and the line starts (1.1 s). Hold until it reaches the left edge to keep the other theme; let go earlier and it runs back at twice the speed and nothing is saved. One sweep per hold; typing a key while both Shifts are down, leaving the window or recording a shortcut stops it.
- How: a view transition. The old window is a still picture, the new one is live and clipped to the right of the line (`::view-transition-new(root)`), and the handle has its own `view-transition-name` so it rides on top. The theme is set in the window only while the line moves and saved with `setTheme` when it ends on the new side. Reduced motion, or an engine without view transitions, switches at once.
- Off by default: not seen in a running Mini. Keys reach the shell only while it has focus (sidebar, top band, a shell page), not while an app pane has it. Native pages the desktop layer draws over a pane are not in the picture, so they change at once.
- Round two, every theme: choosing a theme pack sweeps it in too, whether it ships with Mini, came from the portal or is your own (the Theme pack row in Settings › Appearance, adding a theme file, and the Themes gallery's Use and light/dark buttons). The pack is put on in the window while the line moves (`themePackPref`, nothing saved) and chosen for good with `choosePack`, layout and all, when it lands.
- A pack says how it arrives: an optional `wipe` block in its `theme.json` (`ui/mock/THEME-FORMAT.md`), with `from` (right, left, top, bottom, or point: a circle that opens from where you clicked, or the middle), `line` (one of `ink`, `muted`, `faint`, `accent` or the pack's own `x-` token), and `handle` (square, round or none). Words and token names only, checked by type like the rest of the file, kept on export. The incoming pack decides; a light/dark flip arrives the way the pack in use does. Pencil rules its line in from the left with no knob, Poster drops in from the top in its first poster colour, Shapes opens a circle with a round knob.
- The easter egg became ⌘-Tab for the way Mini looks: holding both Shift keys sweeps in the theme you used before this one, with its name and a swatch of its accent on its ground beside the knob. Hold on after it lands and, after a short pause, the one before that follows, back through the last six themes you used (kept on this device as `mini.themeWipe.recent`); let go mid-sweep and you stay on the last one that landed. With no other theme used yet it is still the light/dark flip.
- Why not cycle through every pack: Mini ships nine and a portal can add many more, so holding through all of them is slow and mostly passes ones you don't use. The ones you used last are the ones you are comparing, and the first step is nearly always the one you want.
- Not built: dragging the handle to compare.

### Reel (from a reference, not in the hub's queue)

- From a motion post: a search line whose one word rolls like a slot reel to pick where to look, turns into a "Searching…" pill, then lands its finds as cards that each name who they came from.
- `ui/shell/src/frame/palette/reel.ts` (pure) and `reel.css`: in ⌘K's All scope, a word before the field shows where the search looks (Everywhere, then Tabs, Notes, Files, Chats, Tasks, Recipes, each only when an installed app answers for it), with its neighbours blurred above and below. ⌥↑ / ⌥↓ in the field, a click (Shift+click back) or the scroll wheel roll it, and the new word rolls in from the side it came from.
- On a stop, only that place's apps are asked (`searchWorkspace(…, kinds)` skips the other sources), a pill says "Searching Notes…" with a spinner and then "3 found in Notes" or "Nothing in Notes", and the finds land one after another as cards, each under its app's icon and name. Apps, actions and views step aside; "Ask the agent" stays. Everywhere is the palette as before, with the pill only while it searches.
- Themes stop (the step past the reference): roll the word to Themes and every theme is a card with its colours as a swatch and where it comes from (Mini's own, Ships with Mini, Installed, Yours). Moving the selection tries that theme on the whole window a moment later, through a cross-fade where the browser has view transitions; the pill says "Trying Night · ↵ keep · esc put back". Return keeps it (the same path as the Themes gallery's Use, layout included); Escape, closing the bar or rolling away puts the theme in use back. Only colours are tried on: the window keeps the frame it is drawn in now, since the frame is drawn by the shell and changes only when a theme is kept. Mini's own look can be tried on only from Mini's own frame; elsewhere its card says to press Return. The floating palette leaves Themes out, as it is a window of its own.
- With Theme wipe on as well, Return plays the wipe between the two themes by the same path as the Themes gallery: the window goes back to the theme in use, the line sweeps across in the kept pack's own reveal with its name riding the handle, and the kept theme comes in behind it whole, frame and layout included, then is saved when the line lands. It joins the recent themes that holding both Shift keys walks back through. Reduced motion, no view transitions, or a sweep already on screen make it a plain switch. Both labs stay off by default.
- Reduced motion (Mini's setting or the system's) drops the roll, the pill's entrance and the cards' landing, and slows the spinner.
- Not built: rolling the word by voice, a stop per app beyond the built-in sources, stacking the cards as a fanned deck, trying a theme's whole frame on before it is kept.

### Glide (not from the hub's ranking)

From a design post: a window manager whose windows stand on one canvas, with an app switcher that glides the camera between them on a spring. Off by default.

- Hold Control and tap Tab (Ctrl+Tab off a Mac; never with ⌘ or Alt, so the system switchers and the Theme wipe's two Shift keys are untouched): the view in front shrinks back to 78% onto a canvas where every open view in a column (shown, or kept running behind) stands, stacked most recent first, over the window blurred behind. Tab glides to the next (Shift back, arrows and the wheel too), Space pulls back to the whole canvas, N glides to the next view that needs you, letting go of Control lands, Escape goes back. The palette's "Glide between apps" opens it without a held key (Return lands).
- Mini's own part: each card and rail tile carries the app's live line from the island (Needs you, Working with its progress, Listening), so a glide past the Agent shows what it is doing.
- The camera is three springs (`ui/kit/src/spring.ts`, shared: `springAnimator`, `SPRINGS.glide`); a quick tap arcs back out while it travels and in once it is most of the way there. The cards are see-through while a view fills the panes and solid once pulled back (`--glide-p`), so the live view is what you see at both ends. Reduced motion jumps.
- Cards, not the apps: no iframe is moved or resized (the frame layer keeps every frame where it is). Landing on a view kept behind swaps it into the focused column through `replaceLayout` (Undo layout change steps back); nothing closes.
- Themes: every colour, radius and shadow is a token, so a theme pack restyles it; a pack's own token `x-glide` colours the backdrop.
- Not built: the chord inside an app frame (keys there do not reach the shell; the palette works from anywhere), and live pictures of the apps on their cards.
- Files: `ui/shell/src/state/glide.ts` (pure), `state/glideStore.ts`, `frame/Glide.tsx`, `frame/glide.css`, `frame/glideCommands.ts`; tests `state/glide.test.ts`, `frame/glide.ui.test.ts`, `ui/kit/src/spring.test.ts`.

## Round six

### Pre-mended (rank 9), third step

- A task routed to a provider with no key is now planned on the Models page (`pages/common/fixPlanners.ts`, `models.key`): the card says which task has no key, stages a move to a provider that is set up, and Fix it saves the route with Undo next to it. No key is ever shown.
- A host Mini cannot reach gets a card that really tries again: by itself after 2, 4, 8 and 16 seconds and then every 30, at once on Try again, and when the browser comes back online. It waits while the window is hidden and tries once it is shown. A full disk gets the one thing to do and no tries of its own.
- Fourth step (STA-11, 14, 18): a portal that asks Mini to slow down (429) is worded with its wait (`errors.ts` `portalSlowDown`) and gets a warning card that counts the wait down, tries the read once it is over (never sooner by itself, not on coming back online) and offers "Try again now". An app frame that cannot start shows the three-part card ("Your other apps keep running. Notes never connected to Mini, so it changed nothing.") with Try again; it does not reload itself (`ErrorState` `autoRetry={false}`). Every page's failed read now says what is safe, and Running, Notifications, Background and Relay's paired devices show the card instead of "Loading..." for ever or switches drawn as Off. Tests: `pages/tests/errorState.sta.ui.test.ts`, `frame/AppFrame.premended.ui.test.ts`.
- Still not built: "This app stopped" for a crash after start (the shell cannot see errors inside an app's frame), Report with log, the Portal app's own 429 and cached-data states (apps cannot read core Labs), queued portal changes, Restart host and Open logs (need the desktop), the composer's "No model connected" (the Agent app).

### Living seams (queue row 10), crossings

- The seam's badge and ledger are counted as overlays, so a native page under a pane lifts out of the way while you read them (`state/seamsOcclusion.ts`, `state/occlusion.ts`), and a seam that cannot lift says so.
- Apps can now tell Mini what crossed: `mini.seam.crossed({ kind, via })` (SDK `sdk/js/src/seam.ts`, types `sdk/types/seam.ts`, CONTRACT.md). The shell records it on the right seam (`state/seamsCrossed.ts`). Off by default: no app calls it yet.
- The callers (round eight). Notes, the Editor and the Browser call `mini.seam.watch()` (`apps/*/src/seams.ts`): every paste or drop the app takes is reported by kind (`kindOfTransfer`: text, link, image, file), never the content. The Browser reports nothing while its tab in front is private.
- Telling another pane from outside Mini: every SDK frame now says `seam.lifted` by itself when it copies (a copy or cut with something selected, or a Clipboard API write) or starts a drag, nothing about what. The shell records a paste only when another pane made the latest copy and Mini has kept the focus since (leaving Mini, a click in a native page, a copy in the shell or in a hidden frame forget it), and a drop only from the pane whose drag is under way. This replaces the 5-second focus guess, so a paste from another program is no longer counted. A clipboard marker would not work: app frames have opaque origins and WebKit hides custom clipboard and drag types across origins.
- Not seen: pastes and drags inside native pages; drags out of the shell's own sidebar; clipboard writes by frames without the SDK. Still off: the drawn seam with real app crossings has not been looked at in a running Mini, and whether WebKit fires the shell's `blur` when a native page takes the keyboard is untested there (the desktop's `windowBlur()` covers the case it reports).
- More callers, and drags between panes (round eleven). The Agent calls `mini.seam.watch()` for its message boxes only (`apps/agent/src/seams.ts`): text or a link pasted or dropped into a chat, and a picture the box takes, by kind; nothing from Bot Studio, settings or search fields, and not a file the box refuses. The Canvas calls it too (`apps/canvas/src/seams.ts`): what lands in the board chat, a comment or a shape's words; the board itself takes no paste or drop yet. And every SDK frame now reports by itself each drop its app takes (`watchDrops` in `sdk/js/src/seam.ts`, installed with `seam.lifted`), so a drag from one pane into any SDK app is a crossing, kind only, even where the app never calls `watch`. An app's own watch decides for its frame while it is on (the Browser's private skip holds for drops too); `watch(undefined, { skip: () => true })` reports nothing. Pastes still need the app's watch. The log stays session-only and kinds only. Still off: not looked at in a running Mini.

### Customs (rank 7), the crossing

- When the wall stops a memory, "Ask in <room> instead" opens a short note (`apps/agent/src/ui/CustomsNote.tsx`): the question as it would be asked there, cleaned and kept short, for you to edit and copy. It copies the note only; Mini has no bridge call that lets an app switch Room, so nothing is moved for you.
- The real crossing: the note's press, "Ask in <room>", sends the bridge request `room.ask` (`mini.ui.askInRoom`, `docs/CONTRACT.md` § 5). The shell never switches by itself: it shows its own card (`ui/shell/src/frame/RoomAskCard.tsx`, `state/roomAsk.ts`) with the Room's name, the question exactly as it will arrive, "Go to <room> and ask" and "Cancel". Only that press enters the Room and opens the Agent there with the question as an unsent draft in a new chat (`source: "customs"`, which the Agent never sends). Only the Agent, with the lab on, from a view on screen, for another Room of this workspace, gets the card; every other request is refused. Copy stays beside the ask, and becomes the only press when the shell refuses or fails, the lab is off, or the SDK is older.
- Not built yet: the drafted question does not remember which run sent it, and the Agent pane it opens is saved with the Room's arrangement like any other pane (its hand-off params with it, so a cold reopen of that Room shows the draft again until it is sent or cleared).

### Customs (rank 7), walls on tool results

- A tool result a run gets in a Room (a page it fetched, a file it read, any action's output) is kept in the chat's history tagged with that Room (`apps/agent/src/core/customs-results.ts`, tagged where the loop appends a turn's results). A later run of the same chat in another Room reads a customs note in its place ("this tool result was read in another room (Client Birch) and stays there"), the call that asked for it has its input emptied (it may name the page or file), and its spilled output can't be paged with `read_output`. Tags never reach the provider. A run with no Room (the lab off) sees everything as before.
- The run records one "Kept at the border" stop per other Room (`kind: "results"`, the chat and a count, never a result). The chip says "2 tool results read in Client Birch stay there. The agent did not see them." with "Bring them into this room" and the existing "Ask in Client Birch instead". The press (controller only) lets that Room's results in this chat into the run's Room as well; they stay readable in their own Room. It is refused while a run of the chat is going, so the run's save can't undo it. No action, tool or run reaches it.
- A compaction summary belongs to every Room, so it is written from a copy that holds back every tagged result, whatever its Room.
- A note typed in the Memory sheet while the window is in a Room is kept in that Room, and the field says so ("One short line, kept in Client Atlas.").
- Not built: the assistant's own replies in a Room's turns are not walled (only tool results are); panes the shell shows are not tagged; a result brought across can't be sent back.

### Replay (queue row 17), the scrubber

- `ReplayScrubber.tsx` with `replayTurns` and `replayAt` in `core/replay.ts`: a strip over the chat's turns; moving along it shows what rewinding to that point would take back before you choose "Rewind to here". It changes nothing by itself.

### Tide (queue row 18), the rising line

- The kit's toasts can pause while the window is hidden (`pauseWhenHidden`) and report why each one went (`onDismiss(id, reason)`). With Tide on, notices pause while the window is hidden.
- With the separate switch Missed notices (`labs.tideline`, off), a notice that runs out while you are away collects in a thin line at the bottom of the window (`frame/TideLine.tsx`); it rises as more collect, and you can open it to read them or clear it. Approval requests and notices already shown on the page never collect. Off by default: Undo is not offered in the line yet, and a native page can cover it.

### The bar knows the pane (rank 10), app previews

- An app's action can carry a `preview` (`sdk/types/actionPreview.ts`, contract cases in `sdk/js/contract/action-preview.cases.json`, CONTRACT.md "Action previews"); ⌘K shows it under the row (`frame/palette/appPreview.ts`). Notes declares previews on create, search and update. The Rust host keeps `preview` (`mini_contract::action_preview`, the same cases), so `GET /api/v1/actions` and app rows carry it and a running Mini shows it; an invalid preview is dropped when the manifest is read, never failing the install.
- Not built: Copy as call on Settings rows (Mini has no settings command line to show).

### The bar knows the pane, the remaining search flows

With the lab on, in the window's own bar (never the floating palette), `frame/palette/barRows.ts` and `frame/palette/pins.ts`:

- SRC-17: ⌘1 to ⌘9 (Ctrl elsewhere) run the row with that number, kept from the window's ⌘1 to ⌘3; while the key is held the first nine rows show their number. Escape backs out of a confirm step, then clears the field, then closes.
- SRC-18: when nothing in Mini matches, one line says so, the ask comes first and "Search the web for …" (the Browser's default engine) second; Return runs the first.
- SRC-06: an action that sends data out or deletes shows a confirm step in place of Run, naming what it does; focus moves to its Run button, so only a second press runs it. Moving to another row, typing or editing a field puts it away.
- SRC-15: "Pin to the top" in a row's detail keeps a command, page, app, view or action first under "Pinned" (on this device, up to 9); while typing a pinned row leads only when every word matches well. The same button unpins, beside "Used N times on this device".
- SRC-16: text selected in the focused pane (the SDK's selection report) or on a page of Mini's own rides along as a chip, with "Ask the agent about the selected text", "Save the selected text as a note" and "Add the selected text as a board task"; × or Backspace takes it off. Selections in other OS apps need the desktop layer.
- SRC-05: opening an app or view from the bar while only the launcher strip shows brings the workspace back, also when that view was already open.

### Gathered highlights (from a reference, not in the hub's queue)

From a mymind post on highlights that gather next to your notes (PR 18). Browser app setting `labsGathered`, off by default.

- The first step: select text in Reader and pick a colour. The passage is marked and gathers in a rail beside the article, to jump back to (it glows), copy, share, remove, or send to Notes as one note that cites the page. Pressing a mark recolours or removes it. Kept in the Browser's `storage.kv` (`browser.highlights`) by address without its fragment, found again when the article changed, never from a private tab. The pure rules are `apps/browser/src/core/highlights.ts`, the store `src/highlights.ts`, the view `src/ui/Highlights.tsx`.
- A thought beside a highlight: "Add a thought" writes a few lines under the passage in the rail (Enter saves, Escape keeps it as it was). It goes under its quote when copied, shared to Notes or handed to the Agent, and marking the passage again moves the thought to the new mark instead of losing it.
- Across your reading: the rail's "All reading" lists every page's highlights, the page marked most recently first, with a search over passages, thoughts, titles and sites (so `#queue` finds the thoughts tagged with it). What it finds can be copied or sent to Notes as one note, each page under its title and address.
- From your other reading: under this page's highlights, up to three passages kept on other pages that this article touches. They must share three uncommon words, or two when the article keeps coming back to one; rarer words across everything kept count for more, and at most two come from one page. Each says which words it shares. Worked out on this device; nothing is sent anywhere to find them.
- Jump back across pages: pressing a passage kept on another page opens that page in the tab that already shows it, or a new tab beside this one; once it loads, Reader opens there and scrolls to the passage. Moving to another tab first calls it off; a passage the article no longer has says so.
- Ask the agent: "Ask the agent about your highlights" opens the Agent beside the article with the highlights and thoughts attached, the article as the page, and a question waiting in the composer, not sent. From "All reading" it hands over what the search found, each passage with its source, up to about 36,000 characters, and says how many did not fit. It is the same hand-off as Reader's "Ask the agent about this article", so the Agent gets no new action or permission, and a private tab hands nothing over.
- Notes and Stream: a note of highlights ends with `#highlights`. Notes reads tags and Stream shows each tag as a list, so everything sent from the rail also gathers in Stream's "highlights" list, and #tags written in thoughts become lists there too, with no new link between the apps.
- Every Browser view shows the same marks: a change made in another pane or window is read again when the store changes.
- Defaults taken: echoes match words, not meaning (no model is asked); the `#highlights` tag is added to every note sent from the rail; highlights are kept per address, not per project profile, so "All reading" lists pages from every profile.
- Recolour from the keyboard: with a passage focused in the rail (this page or All reading, another page's too), 1 to 4 pick yellow, blue, pink or green and C or Shift+C step to the next or previous colour (`colorForKey`); the mark in the article changes with it and a polite status says "Pink highlight" (or "Already pink"). The passage carries `aria-keyshortcuts` and a hint read after its label. Ctrl, Alt and Meta combinations are left to other shortcuts.
- Where a page came from (Kin): when a page is first marked in a tab that was opened from another tab, that opener's address and title are kept with the page's highlights (`PageHighlights.from`, checked on read, counted in the store's size). Same rule as the sidebar's `opened` link: never for or from a private tab, web pages only, never the page itself; the first one known stays, and it outlives the opener. The rail and each page in All reading show "Opened from Ring buffers"; pressing the title opens that page in the tab that shows it, or a new tab beside, without Reader. Kept on this device only; not added to Notes, copies or the Agent hand-off.
- Not built: marks on live pages (an engine draws those), Stain marks on passages the Agent read, a Rooms or Voice view of highlights, Kin relations other than `opened` (found by the Agent, cited by Notes).
- Checked: Browser `pnpm typecheck` passes and its tests pass (1561, 4 skipped), with new cases in `core/highlights.test.ts`, `ui/Highlights.test.tsx` and `ui/Main.gathered.test.ts`; `lint:style` passes. Not looked at in a running Mini.

### Stream (from a reference, not in the hub's queue)

From Distill v3, a personal stream with AI companions. Agent app setting `labsStream`, off by default; design in `docs/design/stream.md`.

- Part 1 (PR 19): every note in the workspace as one timeline by day, a box that posts to Notes, link cards (nothing fetched), and #tags as lists that filter. Part 2 (PR 22): companions, Read mode bots limited to `notes.list.v1` and `notes.search.v1`, reply under an entry only when they have something to say; the Agent wakes them itself after a post and on its own 5 minute schedule, and keeps their final answers.
- The stream remembers, both ways. Echoes: a companion points back at earlier notes by id (or quotes them word for word), and Stream links to the real entry in its own words; the earlier entry says it came up again; either jumps to the other. Nothing is drawn for a note the stream does not have. Come back to it: a clock beside each entry sends it forward; it is back by the box when its time comes (Mark done, Later again, Go to entry). A companion may suggest the time with a `Follow up:` line, shown as one button the person may press.
- No new action, permission or capability: companions stay read-only, replies and times live in the Agent's own storage, and nothing is sent or notified.
- Not built: speaking an entry with Voice, Gathered highlights landing in the stream, a stream per Room, replying to a companion, and an entry coming back while Stream is closed.

### First look (from the owner, not in the hub's queue)

- An author who builds an app with Builder and publishes it to their organisation through the Workshop can attach a short coachmark: up to three notes, each a title of at most 60 characters and one line of at most 200, an optional badge such as "New", and optionally the view a note belongs to. Members see it once, the first time they open each version, as a blue card with an arrow under the pane's header: badge, bold title, text, "1 of 3" and Next, then "Got it".
- The manifest field is `intro` (`crates/mini-contract` `IntroBlock`, checked at install with the same limits; in the JSON Schema, the TS types and the shell's slim manifest). Plain text only: the shell draws text nodes and never a link or markup.
- Shell: `ui/shell/src/state/firstLook.ts` (which notes show for the open view, what was seen, kept on the device under `mini.firstLook.seen` per app and version as the indexes of the notes seen, so a view-only note still shows later), `frame/FirstLook.tsx` (the card, mounted once in the main window; holds occlusion while up, takes focus, Escape or Got it close it and give focus back). Never over a sidebar panel, a pop-out window, a drag or the command bar.
- Builder: `src/core/intro.ts` (the draft's `intro`, written to the manifest only once a note is complete; checks in plain words), `src/ui/FirstLook.tsx` (the editor and a live preview, in Ship and in the Workshop's author view with the switch on), and the Workshop review shows the note with a new, changed, unchanged or removed marker.
- Off by default: it has not been seen in a running Mini. Its switch is an app setting of Builder, so on a Mini without Builder installed it stays off.
- Not built: the SDK's own `checkManifest` does not check `intro` (the host and Builder do); a note per member role; showing it again on request.

### Tag a bot on the board (from a reference, not in the hub's queue)

From a post about agents that subscribe to a shared board and answer when they are tagged in a comment. Canvas setting `labsTagBots`, off by default.

- First step (PR 25): Comments gets "Bots on this board", where the person adds some of their own bots, each with an optional purpose so one bot can sit on a board twice. Typing `@` in a frame comment or reply offers them; when the comment is stored, Canvas fires that bot's mention trigger (`agent.bot.trigger.v1`) with the thread as untrusted data and posts its answer as a reply in the thread. Only a comment the person wrote, after the switch came on, for a bot they added, ever fires; each comment and bot fires once (`apps/canvas/src/boardBots.ts`, `useBoardBots.ts`, `BoardBotsBar.tsx`).
- The bot sees the board (round five): the payload carries what is in the thread's frame (every shape inside it, nested frames too, measured from the frame's corner, in reading order, at most 40, text cut to 200 characters) and, for a comment pinned to a shape with Review round, which shape it is about (`frameBoard`). Before, the bot read only the words, so "is this button clear?" reached it without the button.
- It always fits: the Agent refuses a trigger payload over 16 KB, and a long thread in a script with multi-byte characters used to be refused. `mentionPayload` now gives up older notes first, then loose shapes, then the rest of the thread but the last note, and last cuts the comment; the pinned shape stays.
- Several bots in one thread: each tagged bot keeps its own status line (reading, waiting for your OK, answered, or why not); before, the later one overwrote the earlier. A rate-limited bot says when it can answer again, and a failed run says when the Agent kept it to try again. A reply from one of your own bots is marked "Your bot", a teammate's "Bot".
- Nothing new is allowed: the bot runs in its own mode with its own approvals, and the frame's contents go to the same Agent the thread already went to.
- Not built: tagging from Inspect's own comment box (a typed `@Name` there fires, but there is no list), bots a teammate can see on the board, a bot's suggested change drawn on the board.

### Comments to the Agent (from a reference, not in the hub's queue)

From a design post about commenting on a canvas to instruct an agent. Canvas setting `labsAnnotate`, off by default.

- First step (PR 27): "Comment for the Agent" in the toolbar, then a click on a shape (or C on one selected shape) opens a composer. Enter sends it now to the Agent's panel in the sidebar, ⌘Enter queues it as a numbered pin (the "N annotations" pill and tray send the checked ones as one message), ⇧⌘Enter adds it to the Agent's chat as a chip. No hand-off carries a mode (`annotate.ts`, `AnnotateLayer.tsx`).
- A picture of the board goes with it (round five): every hand-off attaches a picture of the board around the shapes, drawn with Canvas's own renderer (`boardPicture.ts`), each shape outlined and, when several go together, marked with the number its comment has in the message, like Talk and point's marked areas. Only shapes are drawn: no cursors, selections or names. It uses the Agent's existing picture hand-off (`{kind: "image"}`), checked as base64 PNG under its 4 MB limit; when no picture can be drawn the hand-off is exactly as before. A shape's details also say which frame it sits in.
- The answer comes back to the shape (round five): after a send, a small pin stays on each shape and follows the run the Agent started for it: waiting to start, working, waiting for your OK (amber), answered, or stopped with the Agent's reason. Pressing it opens a card beside the shape with what you said, the Agent's answer, Open the Agent and Clear (`agentReplies.ts`).
- How the run is found: the hand-off returns no run id, so Canvas reads the Agent's recent runs (`agent.runs.list.v1`, the read Voice uses) for a person's run, with no trigger and no parent, started just after the send, whose title is the one the Agent gives a chat that starts with these words; then it reads that run (`agent.run.get.v1`) every 4 seconds for up to 15 minutes. Both are reads through the `actions.invoke` capability Canvas already declares; its reason now says so. When no run turns up, the pin says the answer is in the Agent.
- Sends and answers stay on this device, per board and person (20, for a week), never in the board's shared rooms. Add to chat sends nothing, so it leaves no pin.
- Not built: a comment on several shapes or an area at once, an answer that edits the board, the answer card's look in a running Mini.

### Agent IDs (from a reference, not in the hub's queue)

- The reference: Workload Authorization Grants (WAG), an open OAuth profile Anthropic co-authored (IETF draft-carleton-workload-authz-grant). An agent platform signs each agent a short-lived grant; the agent presents it at a system's token endpoint with the JWT bearer grant (RFC 7523) and gets a token for that agent alone. No shared API key or client secret.
- Mini is the agent platform. `crates/mini-host/src/wag.rs` keeps an Ed25519 issuer key in `<profile>/wag/issuer.key` (0600), signs `EdDSA` grants (`typ: oauth-wag+jwt`, 45 seconds, unique `jti`, `sub` = `wimse://<issuer host>/agent/<agent>`), records each one (who, server, scope, workspace, when; never the grant) and exchanges it at the server's token address.
- An MCP server entry takes `"wag": { "tokenUrl", "audience", "scope"?, "workspaces"? }` (https only; not with OAuth or an Authorization header). Each agent gets its own connection with its own token and session; Mini itself (listing tools, the person's own calls) signs in as `agent/mini`.
- The Mini twist: the workspace fence. Claude Tag lets admins pick which Slack channels may reach a system; here a server can be limited to the workspaces whose agents may get an ID, and every grant names the workspace it was made in. The fence only narrows: an agent outside it gets no ID; the person is not fenced.
- Settings › MCP servers › Agent IDs: the issuer address, the discovery document and public keys to publish there (a Mac's loopback address can't serve them), badges for the IDs alive now that empty and fade as they run out, and recent IDs by agent.
- Off by default (`labs.agentids`): it needs an issuer address the person publishes and a server whose sign-in service trusts it, and it has not been tried against a real WAG server.
- Not built: key rotation, ES256 keys (some sign-in services may accept only ES256), publishing the documents through the org portal, Agent IDs on approval cards and in the Trust ledger.

## Round seven

Change it by pointing (settings in place), Look again (marks in the page) and Customs (the real crossing) are in their own sections above.

### Stain (rank 1), wash and Vouch

- `apps/agent/src/core/stain-wash.ts`: which stained values can be washed, by exact match only: the person's own address, a contact, a recipient of an earlier send the person approved that ran and carried no stain, or a value in the person's own message (never a mail thread's, a task chat's or a worker's prompt). A per-run record of presses: a wash covers later calls in the run, a vouch ("I wrote this" / "I checked this") covers one step; Undo marks the value again.
- The Agent's request card lists each stained value with its origin (`ui/StainValues.tsx`) and Wash, Vouch… or Undo; Vouch waits 800 ms before it can be pressed. Washing never changes the call or the stain the host is told about: the host still asks, with only Allow once and Don't allow.
- Off by default. Not built: the shell's card showing a wash (the host refuses unknown stain fields until crates carry it), feeding the person's own addresses and contacts, swapping in a contact, keeping washes across a reload, a ledger entry.
- Fed (next step, `apps/agent/src/ui/stainKnown.ts`): in a team workspace the person's own address and the workspace's members, read from their own portal with the `portal.api` the Agent already has (`GET /me`, `GET /workspaces/<id>/members`), in memory only, read the first time a stained card needs them and again after 10 minutes; a member's address washes as "in your workspace Acme as Priya Shah". Recipients of approved clean sends are kept in the Agent's own local storage per workspace (at most 200), so they still wash after a reload ("you allowed a send to it before on this device"); the memory sheet lists them with Forget and Forget all. Still not fed: contacts (Mini has no contact book the Agent can read) and own addresses in a personal workspace (an app cannot read the signed-in accounts without a host change). Presses themselves still last only for the session.

### Gravity (queue row 12), Pins as places

- A pinned tab keeps the page it was pinned on as its place (`apps/browser/src/core/place.ts`, `Tab.home`). Following a link away shows "Away from …" on the entry, with "Back to …" and "Pin this page instead" in its menu; in the favourites grid a small pin in the tile's corner takes it back in one press (`ui/shell/src/state/places.ts`, `frame/sidebar/Arc.tsx`). Pinned tabs never sink.
- The shell's corner pin rides on Gravity's switch (on); the Browser's line and menu entries show for every pinned tab, since they only add a way back and act only on a press.
- The spot (next step, `core/place.ts` `Spot`, `placeSpot.ts`): pinning from the sidebar, "Pin this page instead" and "Remember this spot" keep where the person is on the page (scroll offset, the selected passage with a few words before it, and the block at the top of the view) on the place, in the tab list on this device only. "Back to …" brings the page back there once it loads, and "Back to where you were" does it on the page as it is: the passage is found again by its text and selected, else the top block is put back, else the offset. A page that lost it is "moved" ("Your spot here moved", with "Forget the moved spot"). Nothing of the spot is in the published entry.
- Places (`frame/sidebar/Places.tsx`, rides on Gravity's switch): a folded section in the Browser layout listing every pinned place with "Spot kept", "Away" or "Spot moved"; a press opens the place where the person was, and the remove button unpins the tab (it stays open).
- Not built: places in Notes, Editor or PDF (Notes publishes pinned notes as items but answers no `sidebar.activate` or `sidebar.action` and keeps no heading anchor; Editor publishes no sidebar entries), two places on one page, a spot kept from the Browser's own tab menus.

### Tide (queue row 18), Missed notices finished

- A notice's action (such as Undo) is kept for its own window and offered in the tray ("Undo for 6 s more"); used once, it is gone, and when the window passes the row says so. The window counts only while Mini's window is visible and focused, as the toast's own timer does.
- The count slides along the bottom edge to a spot no native page covers; while the tray is open over a native page it holds occlusion (`tide` is liftable), and the 2 px line itself never holds.
- Triage: a repeated notice is one row with "N times"; Keep pins a row through "Clear the rest"; Done replaces Remove; Right arrow is Done and Left arrow Keep on a row.
- Still off by default: not seen in a running Mini. Not built: opening a notice in the pane that owns it, sorting by urgency.

## Doorway (Canvas and Creative)

- The reference: a motion post of a team card whose avatars unfold into a list while new people slide in and the counts roll.
- Mini makes it about real presence changes: people already here unfold, newcomers step in a beat apart as one wave with a ring in their colour, someone who leaves stays a moment as a ghost, a dropped connection that comes back is a return (not a leave and a join), a Canvas pointer flies out of its chip onto the board and back into it on leaving and glides between updates, and what changed while a frame was hidden is told once and replayed. Details in `docs/design/doorway.md`.
- One implementation in the kit (`doorway.tsx`, `doorwayModel.ts`, `doorway.css`) on the shared springs (new `SPRINGS.pop` and `SPRINGS.follow`); `LivePeople` takes `doorway`. A theme pack's own token `x-arrival` colours the arrival ring.
- Off by default: Canvas `labsDoorway` and Creative `labsDoorway`, two rows in Settings › Labs. No new permissions.
- Not seen in a running Mini, and never with several real people on one board.

## Round eight

Passing paper (a real pass between Rooms on this device), Copy as call (top-bar actions), Living seams (the callers in Notes, the Editor and the Browser) and Stain (trusted addresses fed in) are in their own sections above.

### Replay (queue row 17), the world at a step

- In the scrubber, "The world at this step" (`apps/agent/src/core/replay-world.ts`, `ui/ReplayWorld.tsx`): the steps up to the previewed point, each a button naming the files it changed or marked "done outside Mini", and each file the chat changed as it was then, with a small diff to now and the file as it was. Read only from the kept checkpoints; Rewind is still the scrubber's own button.
- Not built: a fresh read of the disk for "now" (it means how the chat's runs left each file), an entry point from a step in the run view.

### Tide (queue row 18), where a notice came from, and urgency

- A missed notice remembers which app and pane raised it (`NoticeSource` in `state/store.ts`, from the bridge's frame-message tap), shows "From Notes" and an Open button that only focuses that pane, or says why it can't (closed, in another workspace, not open here).
- An app notice whose action is not an Undo keeps only its label ("Reply is done in the app, not from here."); the tray never runs an app action other than its own Undo.
- Urgency: errors first, then actions still to do, then information; kept rows stay first; the count's colour follows the most urgent notice and its label says how many need you. Still off by default.

## Round ten

Six more steps, built in parallel. Pointing, Gravity's places and Pre-mended ride their existing on switches; Look again, Replay and Passing paper stay off.

### Look again (queue row 7), in place of Reload

- With the lab on, the toolbar's Reload becomes Look again when the page has a kept earlier reading (a small dot on the icon). The press, or ⌘R, reloads, waits for the page to be read again, then opens the diff and marks the changes, or says "Nothing changed since 10:00.", that the page changes on every visit, or that Mini couldn't read it again (`lookAgainReload.ts`). Option-click only reloads; a private or Agent tab, or nothing kept, is plain Reload.
- The kept text now includes open shadow roots and same-origin frames (`core/lookAgainCompose.ts`), and the marks reach them too, styled inside each shadow root. An old reading starts again once so text that was always inside a component is not shown as added.
- In the top band too: the toolbar contract has an optional `reload` (`sdk/types/toolbar.ts` `ToolbarReload`: the app's own command id, a label, a tooltip, a dot). The Browser sets it where its own control would read Look again (`core/toolbar.ts`), and the shell's band draws Reload as Look again with the dot (`frame/BrowserBand.tsx`); a press sends `toolbar.item {id: "lookAgain"}`, which runs the same `reloadOrLookAgain` as the bar's button, and Option-click sends plain `reload`. The id can never be back, forward, reload or stop. An old shell ignores the field and an old app never sends it, so both keep plain Reload. While the band carries the bar, what a Look again found ("Nothing changed since 10:00.") is a toast, since the chip stepped aside with the bar; changes open the diff panel as before.
- Not built: closed shadow roots and frames from other sites; the change chip itself in the band (in hosted mode the chip is not drawn until a Look again opens the panel).

### Replay (queue row 17), from a step, and Undo after a reload

- A tool step in the run view opens to "See the world here" (the scrubber at that turn, the step picked in the world view) and "Rewind to here" (the scrubber at that turn with focus on its own Rewind button; nothing changes until it is pressed). The newest turn offers only the world view; a running run says "Wait for the run to finish first." (`ui/ReplayStepEntry.tsx`).
- The undo record is kept with the chat (`Conversation.replayUndo`) until the next message, so Undo still works after a reload; when it is no longer possible the toast says why. A file with no kept copy left is named as skipped.
- Not built: a fresh read of the disk for "now", a step entry in the run inspector's trace.

### Passing paper (rank 6), Lent to and Ask for it back

- The owner's pane shows a dashed strip while it is lent ("Lent to Client Birch · view only · until 17:00") with Ask for it back and End lend; a lend to a person is marked "a preview" with End lend only.
- Ask for it back reaches the holder's band, where "Give it back" or "Keep it for now" is their press; nothing moves without it, and End lend still ends a lend at once. A give handed back returns to the room it came from. A copy, a pass to a person and a give from no room cannot be asked back.
- A lend can go to another open window that is in no Room; it opens beside that window's panes, view only unless "Can edit", and leaves when the lend ends.
- Not built: asks and window lends to a person (need a network), give or copy to a window; a lend to a browser tab is lost when that tab reloads.

### Pre-mended (rank 9), try it on a copy

- A staged fix with two or more route changes (a stale route, a task sent to a provider with no key) has a tick per change and "Try it on a copy": the ticked changes are made on an in-memory copy of the routing as the host has it, the check that found the failure runs again, and each change shows Passed or Failed. Fix it waits until the copy passes with the ticks as they are, applies only the ticked changes, and Undo reverts only those.
- Every fix says how long Undo stays ("Once it runs, Undo stays on this card for 10 minutes."), and after that the card says so in place of the button; a fix with no undo says "This one cannot be undone."
- Not built: ticks for single-change fixes, Undo kept past leaving the page, planners for the other STA states.

## X-ray (queue row 9), first step

- Both engines count, per top-level document, the other origins the page's own requests reached: a count, how many failed and the kinds (script, image, fetch and so on). Origins and counts only, held in memory, reset on each new document, capped at 200 origins with the rest folded into "other". New engine op `origins {id}` (CONTRACT §3.1.1); the built-in engine counts from its network log, Chromium packs from the requests the host already reads.
- With the lab on, the Browser's Site information shows "Other sites this page reached": sites grouped by registrable domain, the page's own site left out, the five busiest first with Show all, and a line when the engine may have missed some requests.
- "Show on the page" in that list outlines, on the page itself, each visible frame, image or video that loads from another site, labelled with its host (engine `overlay` `xray`, drawn in the page agent's closed layer); pressed again, or closing Site information, takes them away. An agent run that clears its own overlay clears these too.
- Hold to see: with the lab on, holding Option (Alt) alone on any page shows the same outlines until the key is let go (engine `overlay` `xrayHold`, armed by the Browser on each load, `xrayHold.ts`). A quick tap or a shortcut shows nothing, and the page sees no difference. Checked in a real Linux window with a real key hold (`examples/hands_window.rs`).
- Inside frames: the outlines also reach into the page's open shadow roots and its same-origin frames (three deep), so a picture or an ad slot that a same-origin frame loads from elsewhere is outlined too, clipped to that frame's box, and the outlines follow that frame's own scrolling. A cross-origin frame is outlined as one box, as before; what it loads stays out of reach. Checked in a real Linux window (`examples/hands_window.rs`: a picture inside a same-origin frame is outlined, and one that runs past the frame's edge is cut off there), and the check fails without the change.
- Not built: blocking (BRW-20), per-frame breakdown, anything kept after the page closes.

## Round eleven

Six more steps, built in parallel. The bar and What it can touch ride their on switches; the rest stay off.

### The bar knows the pane (rank 10), the lens

- With the bar over a pane, only the other panes dim; the rest of the window stays clear, and a click outside still closes it. Tab with nothing typed moves the bar to the next pane in reading order (Shift+Tab back, wrapping, skipping panes too narrow), that pane takes focus, and the footer shows "⇥ next pane" (`frame/palette/barPanes.ts`).
- ⇧⌘K opens the bar for the whole window ("in this window", no app leading); over a pane bar it widens it, and pressed again it closes. ⇧⌘K is its own shell key combo (`sdk/types/shellKeys.ts`, `Mod+Shift+K`).
- The desktop app still registers ⇧⌘K globally for the floating palette, but while one of Mini's own windows has the keyboard it hands the key to that window's shell (`windowBar`, `crates/mini-desktop/src/app.rs` `palette_key_route`); from another app it opens the floating palette as before.
- Not built: apps forward the new combo only once rebuilt with the new SDK.

### What it can touch (rank 8), in plain words

- Beside the map, "In plain words" gives one sentence per lit tile ("Terminal Buddy could open terminal sessions on this Mac."; "can" on an installed app's Library page), from the capability catalogue with the manifest's limits and its reason, and notes in words (Sensitive, New in this update, Reaches further in this update, Asks you each time, Automatic). A review ends with what was switched off ("Switched off: Git. It won't get this.").
- A focused or pointed tile lights its line and the other way round; the list is plain text, so the map is still one Tab stop. From 680px the list sits beside the map; narrower it goes under it; under 460px (or `compact`) the tiles become two columns of one-line tiles.
- Not built: "Allow once" (it changes what a grant means), Builder's own map preview.

### Copy as call (queue row 20), widget buttons

- In sidebar widgets (cards and the Details sheet), holding Option over an action button shows its `mini call` line from the action catalog with placeholders, never the values the widget put in the button; Option+C or Option-click copies, and nothing runs (`frame/callView.tsx` `CallScope`, `frame/WidgetView.tsx`; the kit's widget buttons carry `data-wact`).
- Not built: the native app menu (the shell builds it from the catalog in `state/nativeAppMenu.ts`, but the desktop side needs an Option alternate per item; since PR 66 it takes `action:` item ids), Dashboard widgets drawn inside an app's frame.

## Round twelve

Six more steps, built in parallel. Kin's found and cites links ride Kin's on switch; the rest stay behind their own off switches.

- Kin, found and cites: see the found and cites step under Kin above. The Agent's found rows wait for the Kin switch.
- Look again in the top band: see Look again above (the toolbar's optional `reload`).
- Stain, washes kept across a reload: a wash or a vouch is kept on this device with its run, chat and workspace for a day (`apps/agent/src/ui/stainKept.ts`, at most 200, checked again when read back so an edited entry can't cover another value or last longer). After a reload it covers the same value in the same run only, as before. The memory sheet lists the workspace's kept presses with Take back (`StainKept.tsx`). Nothing changes a call, the stain the host is told about or the host's card. Not built: the ledger line for a wash; the host has no stain line kind yet (`crates/`, Trust ledger).
- Replay from the run inspector: a tool step's row in the trace opens to "See the world here" and "Rewind to here", as in the run view (`RunView.tsx`, `ReplayStepEntry.tsx`), and the Agent opens at that step of the chat when launched with replay params (`applyReplayParams`). The world view gains "Read the file now", one fresh read from disk on the press, saying whether the disk still matches how the chat left the file (`readOnDisk`, reads only).
- Gathered highlights: Kin's "Opened from" on gathered pages and recolouring from the keyboard; see Gathered highlights above.
- Passing paper, give or copy to a window: a give or a copy can go to a window in no Room, on this device. It carries the view as it was, and a give leaves the window it came from only once the other window opens it. A browser tab names itself so a lend finds its way back after a reload (`rebindWindow`), and a give or copy that hasn't opened yet can be called off (`paperRoomsStore.ts`, `passingPaper.ts`, `PassingPaper.tsx`).
- Checked: typecheck, lint and each package's tests (see the PR); not looked at in a running Mini.

## Checked, and not checked

- `pnpm install --frozen-lockfile` and `pnpm typecheck` pass in every package.
- Tests: Browser 1415 pass; SDK 1315 pass; Shell 3433 pass and 1 fails (`storeRemoteLayout.test.ts`, the same failure ROOMS-BUILT.md records on the base commit); Agent 2902 pass and 1 fails, a composer paste test in `ui-wave2.test.tsx` that passes and fails across reruns with or without this change.
- Round two: `pnpm typecheck` and `lint:style` pass. On latest main (with PR 8 and the Trust host PR 9 merged): Agent 2921 pass and 1 fails, `bot-face-sites.test.tsx`, which fails on main too; SDK 1317 pass; Shell 3554 pass with the same `storeRemoteLayout.test.ts` failure. Under heavy parallel load a few slow UI tests (`importOrder.ui`, `palette.actions.ui`, the Agent paste test) can time out; each passes alone.
- Round three, on latest main: `pnpm typecheck` and `lint:style` pass. Shell 3623 pass with the same `storeRemoteLayout.test.ts` failure; Kit 795, Browser 1474 and SDK 1317 pass; Agent 2921 pass with the same `bot-face-sites.test.tsx` failure.
- Round four: `pnpm typecheck` and `lint:style` pass. Shell 3682 pass with the same `storeRemoteLayout.test.ts` failure; Kit 806, Browser 1493 and SDK 1317 pass; Agent 2946 pass with the same `bot-face-sites.test.tsx` failure.
- Round four (Talk and point): `pnpm typecheck`, `lint:style` and `check:case` pass; Shell tests pass except the same `storeRemoteLayout.test.ts` failure, Voice tests all pass.
- Crew: agent `pnpm typecheck`, `lint:style` and `check:case` pass; the new tests (`crew.test.ts`, `crew-card.test.tsx`) and the Shell Labs tests pass.
- Round five: `pnpm typecheck` and `lint:style` pass. Shell 3990 pass with the same `storeRemoteLayout.test.ts` failure; Kit 806, Browser 1572 and SDK 1332 pass; Agent 3007 pass with the same `bot-face-sites.test.tsx` failure; the Rust `kin_tests` pass on the shared cases.
- Reel: `pnpm typecheck`, `lint:style` and the Biome counts match main; Shell tests pass except the same `storeRemoteLayout.test.ts` failure.

- Round six: `pnpm typecheck` and `lint:style` pass. Shell 4196 pass with the same `storeRemoteLayout.test.ts` failure; Kit 810, Browser 1583 and SDK 1374 pass; Agent 3107 pass with the same `bot-face-sites.test.tsx` failure.
- Round seven: `pnpm typecheck` and `lint:style` pass. Shell 4490 pass with the same `storeRemoteLayout.test.ts` failure; Kit 818, Browser 1657 and SDK 1377 pass; Agent pass apart from `bot-face-sites.test.tsx` and the composer paste test in `ui-wave2.test.tsx`, which both fail on main too.
- Round eight: `pnpm typecheck` and `lint:style` pass. Shell 4701 pass with the same `storeRemoteLayout.test.ts` failure; Kit 824, Browser 1700, SDK 1401, Notes 227 and Editor 170 pass; Agent 3224 pass with the same `bot-face-sites.test.tsx` failure.
- Round nine: `pnpm typecheck` and `lint:style` pass. Shell 4896 pass with the same `storeRemoteLayout.test.ts` failure and the two slow import tests (`importOrder.ui`, `palettePrefetch.ui`), which time out on the base commit too; Kit 841, Browser 1773 and SDK 1403 pass; Agent 3228 pass with the same `bot-face-sites.test.tsx` failure.
- Round ten: `pnpm typecheck` and `lint:style` pass. Shell pass apart from `storeRemoteLayout.test.ts` and three slow UI tests (`importOrder.ui`, `palettePrefetch.ui`, `packPreview`) that time out on the base commit too; Kit 843, Browser 1841 and SDK 1403 pass; Agent 3246 pass with the same `bot-face-sites.test.tsx` failure.
- Round eleven: `pnpm typecheck` and `lint:style` pass. Shell 5169 pass with the same `storeRemoteLayout.test.ts` failure and the three slow UI tests that time out on main too; Kit 843, Browser 1842, SDK 1409, Canvas 288, Notes 229 and Editor 174 pass; Agent 3280 pass with the same `bot-face-sites.test.tsx` failure.
- Nothing was looked at in a running Mini.
- Theme wipe: `pnpm typecheck` passes; Shell tests pass except the same `storeRemoteLayout.test.ts` failure. The sweep itself was not seen in a running Mini or a real browser.
- Theme wipe, round two (every theme, packs' own reveal, recent themes on the Shift hold): `pnpm typecheck` and `lint:style` pass; the new tests (`themeWipe.test.ts`, `themeWipe.ui.test.ts`) and the theme pack tests pass. Not seen in a running Mini or a real browser, so the direction, circle and label layouts are checked only as numbers and markup.
- Round five (Tag a bot on the board, Comments to the Agent): Canvas `typecheck` passes and its tests pass (256, 8 host-binary tests skipped as before); Shell `typecheck` and the Labs and Settings search tests pass; `lint:style` passes. The Agent round trips (the bot trigger, the run search and the run reads) and the picture were tested with fakes, not in a running Mini.
