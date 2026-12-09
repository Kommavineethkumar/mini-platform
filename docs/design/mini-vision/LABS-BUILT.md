# Labs: what was built

After Rooms and the approval card + Trust ledger merged (PR 7), the next four ideas in the hub's final ranking (CRITIQUE.md §8.3) were built on branch `claude/project-thread-ho08o6`. Each is the first PR-sized step from the build queue in [BUILD.md](BUILD.md), and each sits behind its own switch in **Settings › Labs**. From round three, Vinny let labs that work fully be on by default: five are (marked below), because they work end to end with nothing waiting on the host and never let the Agent do more without asking. The rest are off, and with a switch off Mini behaves exactly as before.

Why these four: they are ranks 1 to 4 of the final top ten (Stain, Visible hands, Kin, Change it by pointing). A second round built ranks 5 to 8 and 10, and a third built Pre-mended (rank 9) and the next five queue rows that need no Rust work (see Round two and Round three below). X-ray, queue row 9, needs request observation in crates/mini-desktop, so it waits.

| Lab | Switch | Where it shows | Default |
|---|---|---|---|
| Stain | Agent app setting `labsStain` | The Agent's run steps (not yet the approval card, see below) | Off: needs the host to carry the flag |
| Visible hands | Browser app setting `labsHands` | Browser, while the Agent drives a page | Off: native pages need engine work |
| Kin | Core setting `labs.kin` | Sidebar, Rooms layout | Off: the host still drops `from` |
| Change it by pointing | Core setting `labs.point` | Palette: "Change it by pointing" | **On** |
| Passing paper | Core setting `labs.paper` | A pane's View options: "Pass this pane…" and "What crossed" | Off: a preview, nothing is sent |
| Customs | Core setting `labs.customs` | The Agent's memory, inside a room | Off: no wall yet |
| What it can touch | Core setting `labs.touch` | Installing or updating an app; an app's Library page | **On** |
| The bar knows the pane | Core setting `labs.bar` | ⌘K inside the window | **On** |
| Earned leash | none yet | Not shown: a model and card for the Trust owner to wire in | Not wired in |
| Pre-mended | Core setting `labs.premended` | Error messages across Mini | **On** |
| Look again | Browser app setting `labsLookAgain` | Browser History: "Forget what Mini saw" | Off: stores page text, shows nothing yet |
| Half-remembered | Core setting `labs.recall` | Palette: "Layouts I had"; Privacy: "Forget layout history" | Off: keeps a record of what you had open |
| Living seams | Core setting `labs.seams` | Settings › Labs: "Seams this session" | Off: nothing to see yet |
| Gravity | Core setting `labs.gravity` | Sidebar Tabs lens: "Sort tabs" | **On** |
| Ask from where it asked | Browser app setting `labsAskWhere` | Browser permission prompts | Off: needs a check in a running Mini |
| Pair | Core setting `labs.pair` | Sidebar: drag an icon onto another icon, a tab onto a tab or onto the Agent; palette: "Restore Pair split" | Off: not yet looked at in a running Mini |
| Talk and point | Core setting `labs.talkpoint` | Voice, while it listens | Off: needs a check in a running Mini |

The switches and the page: `ui/shell/src/state/labs.ts`, `ui/shell/src/pages/settings/Labs.tsx`, with Settings search keywords that land on each row.

## Stain (rank 1)

- `apps/agent/src/core/stain.ts` records text from web results with the site it came from: value-like tokens (email addresses from 6 characters, other tokens from 12) and whole strings of 12 characters or more, after removing invisible characters, NFKC and collapsing whitespace. It is capped at 20,000 tokens and 400,000 characters, oldest first out.
- The guard shares one stain table per task, sub-agents included. Just before a call runs, a call that sends out of Mini (navigation, messages, posts, browser fills and clicks, MCP tools, web requests with an http(s) URL) and carries stained text gets `step.stain`: "Has text from example.com that would be sent to mail.google.com."
- The flag never blocks or changes a call.
- Not flagged on purpose: following a link that appeared whole on the page, sending text back to the site it came from, searches, and local writes such as Notes.
- **Not shown on the approval card yet.** The host builds the request from `invoke(action, input, …)`, which has no place for flags, and the card only draws flags it knows. To show it: the host accepts an optional stain on `actions.invoke` and adds `stained` to `card.flags`; the shell trust model and card learn `stained`. That is the Rust host and the card, which another branch owns now.
- Default taken: when the card does show it, treat `stained` like `injection` (only Once and Deny). Not built: wash, vouch, hatching, values through Notes, clipboard and drafts, short values like amounts, and stains across a resumed run.

## Visible hands (rank 2)

- The agent cursor on native pages is drawn by the engine inside the web page and ignores the pointer (CONTRACT §3.1.1), so the Browser cannot catch a press there or draw over it.
- So it is built where the Browser paints the page itself: off-screen engine pages (the Chromium pack). `apps/browser/src/ui/HandsLayer.tsx` puts a focusable button on the cursor ("The agent's cursor. Press to pause the agent."): click, Enter or Space pauses through the control bar's own Pause, and a status line "Paused. Resume or take over" sits by the cursor for 4 seconds. A trail of the last three targets fades behind it, never under reduced motion.
- Pure rules in `apps/browser/src/core/hands.ts`. With the switch off nothing is recorded, nothing is drawn, and the arguments sent to the engine are identical (tested).
- For native pages, the engine needs optional overlay arguments `trail` and `grab`, and an `overlayGrab` event the Browser routes to `grabCursor(tab)`. That is `crates/` work.
- Defaults taken: the hint is text only, pointing at the control bar's buttons; the trail shows only while the agent drives; no global shortcut.

## Kin (rank 3)

- Contract: `from?: KinLink[]` on sidebar entries (`sdk/types/sidebar.ts`, `checkEntryKin`), with shared cases in `sdk/js/contract/sidebar-kin.cases.json` that the Rust host can run too. Missing `from` is valid. Unknown relations, self links and repeats are dropped; more than 3 are cut; private rows keep none. Documented in `docs/CONTRACT.md` §3.4.
- The Browser publishes `opened` from a tab's live opener, never for or towards a private tab (DECISIONS.md R11).
- Rooms, with the lab on: a small branch mark on rows with kin ("Opened from Ring buffers, 2 related"), and "Show kin" in the row menu or K on a focused row lists the thread inline. Arrows move, Enter opens, Escape or K puts it back. With the lab off: no mark, no menu item, nothing stored.
- **The Rust host still drops `from`** when it checks sidebar entries (`crates/mini-host/src/sidebar.rs`), so in a running Mini the links never reach the shell. The host needs a `from` case that follows `checkEntryKin` and runs the shared cases. Until then Kin works only in tests.
- Defaults taken: `appId` on a link is optional (absent means the same app); the Browser publishes only while the opener is open and a room keeps its stored copy afterwards ("closed"); reverse labels are "opened from it", "found by it", "cited by it"; "Show kin" appears only on rows that have kin. Not built: `found` from the Agent, `cites` from Notes, a stack from kin, the ring on the miniature.

## Change it by pointing (rank 4)

- `ui/shell/src/frame/layoutEdit/partRegistry.ts`: 16 shell parts (top bar and its parts, docked band, sidebar and its parts, pane header, pane body), each naming 2 to 5 Settings rows. Tests check that every pair is a real Settings row that Settings search lands on.
- The palette command "Change it by pointing" (only with the lab on) starts pointing mode: hovering outlines the innermost part with its name, Tab and the arrows move in reading order, Enter or a click opens a popover of that part's settings with "Open in Settings", which opens the section and lights the row. The first Esc closes the popover, the second leaves. It holds native-page occlusion like the Lasso layer.
- Not built: the ⌘, gesture, inline toggles in the popover, parts inside app frames, touch long-press.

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
- **A preview: nothing is sent.** Both screens say so. Not built: the network relay, the dashed "Lent to" strip on the pane (needs Panes.tsx), the other person's side, "Ask for it back", a shortcut.

### Customs (rank 7)

- Agent notes, recorded tasks and tidy-pass notes carry `room` and `roomName` when written in a room. A run in room A reads only untagged notes and room A's, through every path (prompt, recall, files tool, history, forget, edits by id), and can't change room B's. Old notes read as shared; a run with no room behaves as before. Digests and tidy passes never mix rooms.
- The shell passes the room in a new `room` bridge message (`frame/customsRoom.ts`, `mini.room` in the SDK, `RoomContext` in `@mini/types`, `docs/CONTRACT.md` §5). Only the Agent is told, and nothing is sent while the lab is off. No Rust change was needed: the shell posts this message itself.
- The Memory sheet shows a room chip on tagged notes.
- Not built: the wall itself (a stop at the border and a customs note); notes typed in the sheet stay shared; a renamed room shows its old name on older notes.

### What it can touch (rank 8)

- `pages/common/CapabilityMap.tsx` and `touchMap.ts`: tiles in five areas for every capability Mini knows, lit for what the app asks, dim for the rest, amber when sensitive, outlined with "New" for access an update adds. One Tab stop, arrows move, and each tile reads as a sentence for screen readers.
- With the lab on it replaces the permission list in the install, update and incoming reviews; pressing a lit tile declines that permission, as the list's checkbox did. On an app's Library page the map sits above the Granted table and pressing a lit tile revokes it through the existing `revokeGrant`.
- Not built: undo after a revoke (no re-grant API), the "In plain words" side list, "Allow once", the compact two-column form.

### The bar knows the pane (rank 10)

- With the lab on, ⌘K in the window opens over the focused pane, centred, under its header, for panes 420px wide or more (bar at most 640px), with a small tab pointing at the pane and an outline on it. The app's own commands lead under "In Notes" with nothing typed (up to 8), and get a small boost while typing, not a pin. Narrow panes, no pane and the global-hotkey palette keep today's centred palette.
- Not built: previews of a verb's result (the next step), dimming only the other panes, Tab to the next pane, an in-window ⇧⌘K.

## Round three

### Pre-mended (rank 9)

- The kit already had `FailureCard` (three parts plus a staged fix, a diff and Undo), used by the Agent's chat. `ErrorCard` (`ui/kit/src/parts/errorCard.tsx`) is a slim version of it: What happened, an optional What is safe, One thing to do, one action and Details. FailureCard's "What is safe" became optional so no card claims safety it can't vouch for.
- `ErrorState` in `ui/shell/src/pages/common/ui.tsx` draws it with the lab on. Six callers whose failure is a read say what is safe ("Your installed apps were not changed."); the rest show no safe line.
- Not built: the staged fix with its diff, Try it on a copy and Undo (FailureCard can draw them; the planners are missing).

### Look again (queue row 7)

- `apps/browser/src/core/lookAgain.ts` and `src/lookAgain.ts`: 2.5 seconds after an http(s) page loads, the Browser reads its reader text and keeps it with the version before it, on this device, for 30 days. Not for private or Agent tabs, pages under 30 words, or pages that look signed in (a cheap guess). Caps: 2,000 pages, 16 million characters, 100,000 per version. `changedSince` counts paragraphs added and removed, for the next step.
- "Forget what Mini saw" on the History page; clearing history also forgets the snapshots. Turning the switch off forgets everything.
- Not built: the diff in the address bar, a never-store list, a noise filter.

### Half-remembered (queue row 8)

- `ui/shell/src/state/layoutRecall.ts` and `layoutRecallStore.ts`: a layout that stands for 10 seconds in the main window is recorded (apps, views, split, workspace, room; no page text or titles; private views keep only their app), merged with the same layout seen within 30 minutes, kept 90 days, at most 400.
- The palette shows up to 5 "Layouts I had" rows matching app names, time words (yesterday, last week, weekdays, morning…) and room or workspace names; picking one restores it through the same path as Undo layout change, with an Undo toast. "Forget layout history" sits in Settings › Privacy.
- Not built: the sketch-style clue form, "Not it", the floating palette.

### Living seams (queue row 10)

- `ui/shell/src/state/seams.ts` and `seamsSession.ts`: a session-only log of crossings between panes (kind and content type only, never the content), last 200, paired either way round for the drawn seam. Shown as "Seams this session" under the lab in Settings › Labs.
- What it sees today: intents one app sends another through the shell, when delivered. Pastes and drags between app frames never reach the shell (native clipboard), and Browser tab drops are recorded only once `Panes.tsx` calls `tabDropSeam`.
- Not built: the drawn seam itself.

### Gravity (queue row 12)

- Pure rules in `ui/shell/src/state/sidebarModel.ts`, recorder in `gravity.ts`: a visit counts after 2 seconds of focus, dwell adds up to 3 more per visit, weight halves every 2 days, at most 200 tabs, never pinned, private or redacted rows.
- The Tabs lens gets "Sort tabs: Recent / By weight" (Recent stays the default) and one to three dots with the weight said in words for screen readers.
- Not built: floating back, sinking into Later, Pins as places.

### Ask from where it asked (queue row 13)

- With the lab on, a site's permission request is a card under the address bar, naming the site with its registrable domain in bold, with Allow once, Allow for this task and Don't allow (Escape). "For this task" lasts while the tab stays on that site and, on a tab the Agent drives, while that run drives it; it is kept in the Browser's memory only, because the engines have no scoped grant. A lasting block only from site information.
- Not built: marking the element that asked, pausing the page behind the card.

### Pair (not from the hub's ranking)

From a design post: drag from the tab in front onto another one to open a split, tap to go back to one pane. Off by default.

- `ui/shell/src/state/pair.ts` keeps the pair (two item ids) while the layout is that split or one of them alone with the other as a hidden column, and forgets it on any other change. Nothing is closed: other views become hidden columns, and every change goes through `replaceLayout`, so Undo layout change steps back.
- Icon onto icon (`frame/sidebar/dnd.ts` `beginPaneDrag`): while the drag is still inside the sidebar, another app's icon under the pointer lights up and "Split with …" is announced; releasing opens the dragged app on the left and the other on the right, moving views that are already open rather than opening them again. Escape and pointercancel cancel.
- Tap: with a Pair split on screen, the focused member's icon gives it the whole window; in one pane the other member's icon brings that one to the front. "Restore Pair split" in the palette, or the same drag, puts both back.
- Tab onto tab: the middle third of another Browser tab's row splits the two tabs into two Browser panes; the dragged tab moves to a new Browser view with the Panes tab drop's params (`tabAdoptParams` in `state/tabDrop.ts`) unless the two are already in different views. The edges of the row still reorder.
- Tab onto the Agent's icon: the Agent opens beside the Browser pane showing that tab, handed `{ page: { url, title }, source: "pair" }` (a context chip; no prompt, nothing sent, no mode).
- Not checked: native drags between a Browser page's own tab strip and the sidebar, and whether the Browser selects the tab it adopts, need a running Mini.

## Round four

### Talk and point (from a reference, not in the hub's queue)

- Spec: `docs/superpowers/specs/2026-12-09-talk-and-point-design.md`. While Voice listens, a click drops a numbered pin and a loop drawn with the mouse marks an area in red ink, with a picture of it from the frame under it through Lasso's capture path (the Browser answers; never a private tab). Esc takes the last mark back. A region with no picture keeps a quiet note on the mark, never a toast.
- The shell keeps the marks (`ui/shell/src/state/talkPoint.ts`, `talkPointLive.ts`, the layer `frame/TalkPointOverlay.tsx`) and follows Voice's published `voice.session` through the link broker's new `onState`. It tells Voice the marks with `command voice.marks` on every change; Voice sends the words to the Agent's panel with the marks' numbers placed in the sentence (when the browser's recognition gives timing), a "Marks:" list and the pictures attached. The shape and the message builder are shared in `@mini/types/talkPoint`. With no marks Voice hands off exactly as before.
- Off by default: it takes clicks in Mini's window while Voice listens, and the occlusion hold and capture have not been seen in a running Mini.
- Not built: pop-out windows and the top band, pictures from apps other than the Browser, a marked sentence to a named bot.

## Checked, and not checked

- `pnpm install --frozen-lockfile` and `pnpm typecheck` pass in every package.
- Tests: Browser 1415 pass; SDK 1315 pass; Shell 3433 pass and 1 fails (`storeRemoteLayout.test.ts`, the same failure ROOMS-BUILT.md records on the base commit); Agent 2902 pass and 1 fails, a composer paste test in `ui-wave2.test.tsx` that passes and fails across reruns with or without this change.
- Round two: `pnpm typecheck` and `lint:style` pass. On latest main (with PR 8 and the Trust host PR 9 merged): Agent 2921 pass and 1 fails, `bot-face-sites.test.tsx`, which fails on main too; SDK 1317 pass; Shell 3554 pass with the same `storeRemoteLayout.test.ts` failure. Under heavy parallel load a few slow UI tests (`importOrder.ui`, `palette.actions.ui`, the Agent paste test) can time out; each passes alone.
- Round three, on latest main: `pnpm typecheck` and `lint:style` pass. Shell 3623 pass with the same `storeRemoteLayout.test.ts` failure; Kit 795, Browser 1474 and SDK 1317 pass; Agent 2921 pass with the same `bot-face-sites.test.tsx` failure.
- Round four (Talk and point): `pnpm typecheck`, `lint:style` and `check:case` pass; Shell tests pass except the same `storeRemoteLayout.test.ts` failure, Voice tests all pass.
- Nothing was looked at in a running Mini.
