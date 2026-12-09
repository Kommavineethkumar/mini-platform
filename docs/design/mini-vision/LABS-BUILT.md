# Labs: what was built

After Rooms and the approval card + Trust ledger merged (PR 7), the next four ideas in the hub's final ranking (CRITIQUE.md §8.3) were built on branch `claude/project-thread-ho08o6`. Each is the first PR-sized step from the build queue in [BUILD.md](BUILD.md), and each sits behind its own switch in **Settings › Labs**. Every switch is off by default, and with it off Mini behaves exactly as before.

Why these four: they are ranks 1 to 4 of the final top ten (Stain, Visible hands, Kin, Change it by pointing). Rank 5, Earned leash, lives in the Trust ledger code (`trustModel.ts`), which another branch is changing for the Rust host half of Trust, so it waits for that work.

| Lab | Switch | Where it shows |
|---|---|---|
| Stain | Agent app setting `labsStain` | The Agent's run steps (not yet the approval card, see below) |
| Visible hands | Browser app setting `labsHands` | Browser, while the Agent drives a page |
| Kin | Core setting `labs.kin` | Sidebar, Rooms layout |
| Change it by pointing | Core setting `labs.point` | Palette: "Change it by pointing" |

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

## Checked, and not checked

- `pnpm install --frozen-lockfile` and `pnpm typecheck` pass in every package.
- Tests: Browser 1415 pass; SDK 1315 pass; Shell 3433 pass and 1 fails (`storeRemoteLayout.test.ts`, the same failure ROOMS-BUILT.md records on the base commit); Agent 2902 pass and 1 fails, a composer paste test in `ui-wave2.test.tsx` that passes and fails across reruns with or without this change.
- Nothing was looked at in a running Mini.
