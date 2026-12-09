# Labs: what was built

After Rooms and the approval card + Trust ledger merged (PR 7), the next four ideas in the hub's final ranking (CRITIQUE.md §8.3) were built on branch `claude/project-thread-ho08o6`. Each is the first PR-sized step from the build queue in [BUILD.md](BUILD.md), and each sits behind its own switch in **Settings › Labs**. Every switch is off by default, and with it off Mini behaves exactly as before.

Why these four: they are ranks 1 to 4 of the final top ten (Stain, Visible hands, Kin, Change it by pointing). A second round, stacked on the same branch, built ranks 5 to 8 and 10 (see Round two below). Rank 9, Pre-mended, is next in line.

| Lab | Switch | Where it shows |
|---|---|---|
| Stain | Agent app setting `labsStain` | The Agent's run steps (not yet the approval card, see below) |
| Visible hands | Browser app setting `labsHands` | Browser, while the Agent drives a page |
| Kin | Core setting `labs.kin` | Sidebar, Rooms layout |
| Change it by pointing | Core setting `labs.point` | Palette: "Change it by pointing" |
| Passing paper | Core setting `labs.paper` | A pane's View options: "Pass this pane…" and "What crossed" |
| Customs | Core setting `labs.customs` | The Agent's memory, inside a room |
| What it can touch | Core setting `labs.touch` | Installing or updating an app; an app's Library page |
| The bar knows the pane | Core setting `labs.bar` | ⌘K inside the window |
| Earned leash | none yet | Not shown: a model and card for the Trust owner to wire in |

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

## Checked, and not checked

- `pnpm install --frozen-lockfile` and `pnpm typecheck` pass in every package.
- Tests: Browser 1415 pass; SDK 1315 pass; Shell 3433 pass and 1 fails (`storeRemoteLayout.test.ts`, the same failure ROOMS-BUILT.md records on the base commit); Agent 2902 pass and 1 fails, a composer paste test in `ui-wave2.test.tsx` that passes and fails across reruns with or without this change.
- Round two: `pnpm typecheck` and `lint:style` pass. On latest main (with PR 8 and the Trust host PR 9 merged): Agent 2921 pass and 1 fails, `bot-face-sites.test.tsx`, which fails on main too; SDK 1317 pass; Shell 3554 pass with the same `storeRemoteLayout.test.ts` failure. Under heavy parallel load a few slow UI tests (`importOrder.ui`, `palette.actions.ui`, the Agent paste test) can time out; each passes alone.
- Nothing was looked at in a running Mini.
