# Defaults until Vinny decides

Rooms (`ROOMS-SPEC.md` §9) leaves 11 questions open, and the approval card and Trust ledger (`TRUST-SPEC.md` §10) leave 13. They are Vinny's to decide. The work is being built now on branch `claude/project-thread-95n8c5` (TypeScript side) and should not stop while they wait, so the builders take a default for each.

**These are defaults, not decisions.** Each one is the spec's own recommendation where it gives one, and otherwise the choice that is easiest to reverse or that promises the person least. Every entry says what changes if Vinny picks the other way, so changing a default is a known edit, not a rewrite. When he decides, replace "Default" with "Decided", date it, and update the spec.

Status keys: **Default** (taken until he decides), **Decided** (his call, dated). Today all 24 are Default.

See also: [build.html](build.html) for what ships today and the build queue, and [PRODUCT.md](PRODUCT.md) "Decisions that are Vinny's" for the product-level calls.

## Rooms (ROOMS-SPEC.md §9)

| # | Question | Default until Vinny decides | Why this default | If he picks the other way |
|---|---|---|---|---|
| R1 | Ship Rooms opt-in first, or as the default for new installs now? | **Default.** New installs get Rooms on day one; existing users get a one-time "Try Rooms" offer; Classic stays for one release. | The spec's recommendation (PRODUCT.md #19). | Opt-in first: Rooms lives behind Appearance only, the offer chip is dropped, and new installs start on Classic. One flag in the layout default. |
| R2 | Carry the Day lens's "Earlier today" into Rooms as a Today strip? | **Default.** No Today strip in v1; the room list's recency stands in for it. | The spec's recommendation: skip and watch for requests. | Add a strip of today's visits above the room rows; it reads the same visit history Day uses. New UI, no model change. |
| R3 | Suggest rooms only, or auto-create after N visits? | **Default.** Suggest only, from a recurring split (spec 3.3); never create silently. | Creating nothing without the person's say is the reversible side; auto-create clutters the list. | Auto-create: the detector's `shouldSuggest` becomes a creator with `origin:"split"`, plus an Undo toast. |
| R4 | One room per tab, or many-to-many? | **Default.** A tab belongs to at most one room (edge case E2). | Keeps the list unambiguous with the row design as drawn. | Many-to-many needs a new row design and changes the model's one-room-per-entry rule and its tests (build step 1). |
| R5 | Entering a room with no dock: park the current dock, or leave it? | **Default.** A room describes the whole arrangement, so entering one without a dock parks the current dock. | The spec's recommendation. | Leave the dock alone unless the room names one: one branch in the enter-room path (spec 4.5). |
| R6 | Sync rooms across devices in v1.1? | **Default.** Device-local in v1, with Kin. Host-side persistence is not promised for v1.1 until he says so. | Local is what v1 builds; sync is new storage and new privacy surface. | Persist rooms host-side with the workspace layout in v1.1; the serialised form (`serializeRooms`) is already the payload. |
| R7 | Can an organisation ship rooms that cannot be deleted or renamed? | **Default.** No. A team room is a normal room the member owns, shown with `origin:"team"` and a small badge; a fixed team layout is applied once per revision (spec 5.9). | Matches today's team layouts, which do not lock panes; no org lock exists to build on. | Add a locked flag on team rooms: hides Delete and Rename, and needs an org policy source that does not exist yet. |
| R8 | Global chords Mod+Alt+Up/Down for previous/next room, or palette-only? | **Default.** Palette-only in v1. The chords stay candidates until they pass the chord-collision test and an OS check (macOS and some Linux window managers reserve them). | The spec says ship palette-only if either check says no, and neither has been run. | Add the two `SHORTCUTS` entries once the collision test passes (build step 8). |
| R9 | Cap of 24 rooms and 8 rows before "All rooms"? | **Default.** 24 rooms per workspace, 8 rows, then "All rooms (N)". | The numbers the spec and its tests use. | Change the two constants and the cap tests in `rooms.test.ts`. |
| R10 | Call them Rooms, Spaces or Scenes? | **Default.** Rooms. | Used throughout the concept and mocks; "Spaces" collides with other products. | A rename across strings, palette commands and docs; the model's type names can stay. |
| R11 | Which Kin publishers ship in v1? | **Default.** Ship `opened` (Browser opener) and `found` (Agent run id) first; `cites` waits for Notes. | The spec's recommendation (3.8). | Adding Notes citations in v1 needs Notes to publish `from`, which is new work there. |

## Approval card and Trust ledger (TRUST-SPEC.md §10)

| # | Question | Default until Vinny decides | Why this default | If he picks the other way |
|---|---|---|---|---|
| T1 | Should a high-risk lasting yes exist at all? | **Default.** Only made in the ledger, never from the card; at most 30 days, 7 by default. | The spec's position. | "Never": high risk is always once; remove the ledger's high-risk option and its expiry choices. |
| T2 | Capped pay lines ("Up to £50 to Northwind Print for 7 days") in v1? | **Default.** In, but only as ledger-made lines through "Add a line", with the cap checked by the host. Never offered from a pay card. | Pay cards stay once-only either way (the matrix has Pay as O D everywhere). | Out of v1: drop the pay option from "Add a line" and the host's amount check. |
| T3 | Unknown Undo: collapse to "Can't be undone", or show "Can't tell"? | **Default.** Collapse to "Can't be undone". | Keeps language.html's three states and errs to the cautious reading. | Add a fourth Undo state "Can't tell", with its own copy and icon. |
| T4 | Expiry defaults, and is "never" allowed anywhere? | **Default.** 90 / 30 / 7 days by risk, an 8 hour cap on "for this task". "Never" only for low risk, only in Settings, behind a typed confirm. | The spec's numbers. | Change the constants; to forbid "never" entirely, remove the Settings path. |
| T5 | Legacy rules: nag only, or auto-expire after 60 days? | **Default.** Nag only; nothing the person set expires without them. | Taking away a yes someone gave is harder to explain than a reminder. | Add a 60-day grace expiry with a notice before it runs. |
| T6 | ACP agents: accept `allow_always` with a plain warning, or map Lasting to `allow_once`? | **Default.** Accept, with a plain warning that Mini cannot see where the agent keeps it. | The spec's position. | Map Lasting to `allow_once` for ACP agents: safer, chattier; the card hides Lasting for them. |
| T7 | May an org admin's decision create a local rule through `decide_from`? | **Default.** No. Treated as unintended: admin decisions decide the one request and create no local rule; add a test. | The spec asks to confirm and forbid it. | If intended: keep today's path but label the rule's source as the org, so the ledger can say who made it. |
| T8 | Should admins ever see a member's ledger? | **Default.** No. Admins see policy and Activity. | The spec's position. | Add an admin view of members' ledgers, which needs a consent and notice design first. |
| T9 | Phone: Allow once only, or also "for this task" from the lock screen? | **Default.** Allow once only (biometric) and Don't allow. No lasting yes from a phone. | Spec rule 7: no lasting yes from a surface that cannot show four cells. | Add "for this task" on the phone, which breaks rule 7 as written; update the rule. |
| T10 | Offer a persistent deny (a Block line) on the card? | **Default.** No new "Never for this" on the card in v1. Blocks the person already makes ("Always say no in this chat") and org blocks are listed under the ledger's separate Blocks filter. | Keeps the card to its four cells; the Agent's existing Block stays. | Add a "Never for this" offer beside Don't allow that writes a Block line. |
| T11 | Where does the ledger live? | **Default.** Settings only. | The spec's position. | Also add a sidebar entry and a mac menu item that open the same page. |
| T12 | The Because line: quote the person's own message, or a Mini-written summary? | **Default.** Quote the person's own message. | The spec's position; a quote cannot misstate what they asked. | Generate a summary of the run's goal, with its own wording rules. |
| T13 | Credential cards: keep O T· D (once, task, site-bound), or tighten to O D? | **Default.** Keep O T· D, site-bound. | The spec's matrix; the agent never sees the value. | Tighten to O D: drop the task offer for credentials. |

## How to change one

1. Edit the row here: "Decided" plus the date and his words.
2. Change the spec (`ROOMS-SPEC.md` or `TRUST-SPEC.md`) to match, and tell the builders on the branch.
3. If it moves a queue item, re-run `python3 gen-build-data.py`.
