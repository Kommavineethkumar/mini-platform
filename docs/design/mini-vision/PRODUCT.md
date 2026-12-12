# Mini: product and design doc

This is the written side of the Mini design hub (`index.html`). The hub is where you click; this file is where the decisions are. Costs are S (days), M (weeks) or L (a quarter), as first guesses.

## Vision

Mini is a desktop browser and workspace where apps, an AI agent and an organisation Portal share one screen. It could become the first workspace that shows its work: you can see what the agent is touching, every question is asked from the thing that raised it, every change says how to take it back, and the screen itself is the map you navigate by. The design bet is that trust, not features, is what makes an agent usable all day, and that trust is built from small visible things (a mark on a button, a sentence of reason, one line that lights up) rather than from settings pages.

## Who Mini is for

- **Power users who live in the browser and run an agent beside it.** They juggle five apps, many tabs and a model, and lose track of what they approved and where they were. Rooms, the approval card and the bar are for them.
- **Team members in an organisation.** They join through a door, get required and suggested apps, and need to understand what an app can touch before they say yes. What it can touch and The door are for them.
- **Admins and approvers.** They write policy, review requests and watch a whole organisation. Policy you can read and the people views are for them.
- **Everyone on a bad day.** Kind failures and one undo everywhere exist for the moment something breaks.

macOS comes first. Windows and Linux are supported by rule (see `language.html`), not by separate designs.

## Principles

Seven rules that the nine area pages arrived at independently. They are drawn with live demos in `language.html`.

1. **The screen is the map.** Wherever Mini shows structure, it draws a small copy of the thing itself (Rooms, Lanes, Zoom out to the desk, What it can touch, the river, the floor plan).
2. **Everything says why.** Anything Mini decided for you carries one plain sentence of reason and a way to say not this (Intent tiling, The next thing, Dashboard that writes itself, Engine as a lens, the notebook, Policy you can read).
3. **Asks come from where they are.** A question appears at the thing that raised it and belongs to that pane (Ask from where it asked, Vault without a vault, Co-pilot terminal, the bar, Guests at the door, Kind failures).
4. **One undo, everywhere.** Every change says how to take it back before you commit, and the one step that cannot be undone is marked first (Replay, Living seams, Rewind the desk, Trust ledger, the data receipt).
5. **Light means attention.** Brightness is the one signal for where to look: lit is yours, dim can wait, a colour says who is asking (Focus dims the world, Ambient rim, Tide, Quiet focus, Visible hands).
6. **Plain sentences before numbers.** Say it in a sentence first; the numbers are one tap away and never collapse into a single score (Capital in plain sentences, Kind failures, Policy you can read, Fifteen seconds).
7. **Show it first, then ask.** Before anything is committed, show the result where it will land; the choice is a preview, not a promise (the bar, Say it see it, Intent tiling, Moldable by talking, Materials, From sentence to app).

Shared parts that carry them: the four-cell approval card (What, Where, Cost, Undo), the because line, the pane mark, the mark left after a permission, the kind-failure card and the island shape.

## Area by area

### Shell (`shell.html`, 34 flows)
- **Problem:** panes, seams, pop-outs and focus are fiddly to arrange and silent about what they did.
- **Concepts:** Intent tiling (say it, the panes arrange and explain themselves); Living seams (the line between panes is a live channel with a ledger); Rewind the desk (scrub the last hour of layouts); Chrome on demand (no visible chrome); Zoom out to the desk (panes and layouts as objects); Quiet focus (dim everything but this pane); Glance-safe lock (widgets step down when others are near).
- **Build first:** Intent tiling, cost M. It sits on the layout model and presets that exist, and its because record is reused for everything the agent changes later.

### Sidebar (`sidebar.html`, 33 flows; deep mock in `sidebar-mocks.html`)
- **Problem:** tabs, stacks and pins are lists, so people lose where they were. The built Thread + Lens sidebar is good; the brief asked for something more unique.
- **Concepts:** Rooms (a stack is a saved pane arrangement; the sidebar is a miniature of the screen); Lanes (one lane per pane); Journal (the agent keeps a diary of your day); Tape (scrub time as film); Gravity (ignored tabs sink to Later); Pins as places (a pin keeps scroll and selection); Kin (press a tab and its relatives light up).
- **Build first:** Rooms, cost M, with Pins as places (S) in the same release.

### Start (`start.html`, 46 flows)
- **Problem:** first run, the new tab, profiles and joining an organisation are generic and ask a lot before they give anything.
- **Concepts:** Fifteen seconds (onboarding as one sentence); Moving day (import as labelled boxes, passwords in a locked one); Seasons (profiles as modes of life); The next thing (a new tab is two or three composed actions); The desk at this hour (the start page as a living scene); The door (see who invited you and what they can touch before you step in).
- **Build first:** The next thing, cost M. It is the most-seen screen, needs only local data, and works with no model. Fifteen seconds and The door (both S) follow.

### Agent (`agent.html`, 79 flows)
- **Problem:** people forget what they approved and cannot see the agent working.
- **Concepts:** Visible hands (named cursor and trail, grab to steer); Leash (autonomy per app, tightening near send, pay and delete); Trust ledger (every yes, strike to revoke); Replay (scrub a run, flag irreversible steps); Recipes by doing (record once, get cards); Guests at the door (external agents knock per pane); Memory as a notebook (editable lines with sources).
- **Build first:** the four-cell approval card with the Trust ledger, cost S. Every other agent idea reuses the card.

### Command (`command.html`, 47 flows)
- **Problem:** asking Mini and being asked by Mini is scattered across the palette, toasts, voice and the tray.
- **Concepts:** The bar knows the pane (⌘K anchored to the focused pane, with previews); Tide (notifications as one rising line); One island (one shape for voice, runs, timers, downloads and approvals); Say it, see it (voice becomes editable chips); Ambient rim (the rim glows from what waits); One glance, four audiences (one glance model for notch, menu bar and lock).
- **Build first:** The bar knows the pane, cost M, Notes and Terminal verbs first. The preview contract it defines is what Tide, the chips and the island need for undo.

### Browse (`browse.html`, 107 flows)
- **Problem:** the browser talks to every site, engine and permission and hides who is asking; the work apps around it feel separate.
- **Concepts:** Engine as a lens (a ring says which engine and why); Ask from where it asked (the prompt grows out of the asking element and leaves a mark); Downloads land (a download is a card you drop); Typeset Reader (book spread with an agent margin); Co-pilot terminal (ghost lines, Tab to accept, risky part glows); Vault without a vault (logins at the field, look-alikes get nothing); X-ray (hold a key to see trackers and scripts).
- **Build first:** Ask from where it asked, cost S. It needs the engine to report which element asked, the same hook Vault and X-ray need later.

### Apps (`apps.html`, 91 flows)
- **Problem:** eleven apps feel like eleven programs.
- **Concepts:** One surface (note, board card and canvas sticky are one object); Moldable by talking (describe a change, accept the diff per part); The day as a river; Focus dims the world; Dashboard that writes itself (every widget says Because); System Monitor as a pond; Capital in plain sentences.
- **Build first:** Focus dims the world, cost S. A shell scrim plus the notification hold that exists; it proves the pane contract (lit, dimmed, held).

### Portal (`portal.html`, 99 flows)
- **Problem:** permissions are lists nobody reads, and running an organisation means tables.
- **Concepts:** What it can touch (consent as a lit map of your Mini); A street, not a store (approved apps are the high street); From sentence to app (Builder from one sentence, one publish sheet); Policy you can read (sentences that compile to rules); The org at a glance (floor plan of teams, apps and requests); Apps that grow (tiles grow with use and wilt when unused).
- **Build first:** What it can touch, cost M. One component over capability data that exists lands in install, update, Builder and Portal approvals together.

### Settings (`settings.html`, 104 flows)
- **Problem:** 143 settings is too many to browse and too few to ignore, and errors say things like ENOSPC.
- **Concepts:** Change it by pointing (hover any part and press ⌘, the Settings shortcut); Materials, not themes (with Theme from a photo, checked for contrast); Classic, Dusk and Glass; Accessibility that previews on the real UI; Pre-mended (with Kind failures as its copy rules); The data receipt (what Mini kept today, forget per line); Hand-off, superseded by Cairn (`mobile.html#cairn`).
- **Build first:** Kind failures, cost S. One ErrorState layout reaches all 21 error states and every other area's failures.

## Build order

### Wave one: the five picks

| # | Pick | Cost | Why it is here | Depends on |
| - | ---- | ---- | -------------- | ---------- |
| 1 | Rooms, with Kin (`sidebar.html#rooms`, spec in `ROOMS-SPEC.md` and `rooms-spec.html`) | M | Turns Mini's one real difference, split panes, into the sidebar itself, and is what people see all day. Rooms alone is familiar (Arc Spaces plus split view), so Kin, pulling a thread to light up where something came from, is the surprise that ships right after it. Pins as places (S) ships with it. | The layout model and saved presets that exist; the decision on Thread + Lens (below) |
| 2 | One approval card + Trust ledger, with Earned leash (`agent.html#ledger`, spec in `TRUST-SPEC.md` and `trust-spec.html`) | M | Fixes the biggest trust gap (forgotten "always allow" decisions, and harness yeses Mini cannot see). One card replaces every ask. Earned leash, a longer leash the agent proposes from its own record and you accept, always with an end date, is the surprising half. | The existing ask card, the shell dialog, the external-agent request and the rules store |
| 3 | The bar knows the pane, with Pointer tail (`command.html#bar`, `#pointer-tail`) | M, then L for Pointer tail | Fixes the most common complaint (hunting for a command) and defines the preview contract that Tide and Say it see it reuse. Pointer tail puts the agent's status at your pointer, with Stop and Steer on a hold; the island becomes the fallback. | The palette, the action catalog and focus tracking that exist |
| 4 | Pre-mended (`settings.html#premended`) | M | The error arrives with the fix already staged, diff and undo shown. Kind failures stays as its copy rules. One ErrorState layout reaches 21 states at once. | A copy review for three sentences per failure; the model, optionally, for the agent's offer |
| 5 | What it can touch, with Dry-run the past (`portal.html#touch`, `#dryrun`) | M | One component over today's capability data, shown in install, update, Builder and Portal approvals. Dry-run the past replays a draft policy against 30 days of real events before it ships. | Capability data that exists; the What and Where vocabulary from pick 2 |

The card half of pick 2 is S and can ship beside pick 1; Earned leash follows the ledger. Pick 5 should follow pick 2 so the vocabulary is shared.

### Wave two

Ask from where it asked (S), Look again (M), Shutter (M), Intent tiling (M), Mise en place (M), The door (S), Pins as places (S), Replay (M), Visible hands (M), Tide (M), Half-remembered (M), Engine as a lens (M), Capital in plain sentences (S), Accessibility that previews (S), Cairn (M).

### Wave three, once the patterns have proved themselves

The large and wild ones: Living seams and its Wild form Patch cables (the single "nobody has this" demo, `shell.html#demo-nobody`), Moldable by talking, X-ray, Cue sheet, Ink commands, A street not a store, One surface, Copy as call, Rehearsed update, Materials and Theme from a photo. `language.html` lists five ideas I would not build at all.

## Parked, now finished (Dec 4)

Vinny asked to finish every parked idea. Each one is now a full concept with a working mock, and each answers the reason it was parked in the design itself (the list with reasons is in `language.html#cut`):

- **Shell:** Chrome on demand (the band thins to a seam per pane; caption buttons and the Snap target never hide).
- **Sidebar:** Journal (Mini drafts, you keep), Tape with the time ribbon as its folded form (structure, not pixels).
- **Start:** Fifteen seconds (each answer rearranges the real window), Moving day with "unpack on visit" passwords.
- **Browse:** Extensions (the v1 answer and the v2 guest).
- **Apps:** System Monitor as a pond (the sentence leads when anything is wrong; drag to the drain).
- **Portal:** The org at a glance (a floor plan over the same table; drop a draft rule on a team to dry-run it).
- **Settings:** Glass where it is real, Hand-off as Cairn's home, the Hyper key and a Shortcuts page.
- **Mobile:** the phone shell (a room is the unit) and the phone as a remote hand.
- **Agent:** chat channels (Slack, Telegram, Discord).

Superseded concepts (Quiet focus, Focus dims the world, The next thing, Policy you can read, Kind failures, Pick up where you were, the island) stay superseded: better ideas replaced them, so they were not parked.

## Decisions that are Vinny's

These are the 18 open questions at the end of `FLOWS.md`, each with a recommendation, plus two more (19 and 20).

1. **Count: 640 flows against a brief of 150 to 260.** Recommend: keep 640 as the inventory and add a priority column. Priority one is the 31 flows marked new plus the flows behind the five picks; then the first flow of every area.
2. **Sidebar page name.** Recommend: confirm `sidebar.html`. Nothing to build.
3. **Import from other browsers (ONB-19, ONB-20).** Recommend: v1 imports bookmarks and history from Chrome, Safari and Firefox and keeps the Netscape-HTML file as the fallback. Passwords and cookies are now designed as Moving day's "unpack on visit": passwords stay sealed and each unpacks the first time you visit its site; cookies move only for sites you pick. Build it after the vault story is settled.
4. **Per-site engine (ENG-07).** Recommend: build it. It is a small rule store plus the lens ring, and it shares per-site memory with Ask from where it asked, so do it right after.
5. **Extensions (BRW-19).** Recommend: no extension engine in v1, but ship the designed v1 answer (`browse.html#extensions`): a store link gets one sentence on what it does and the built-in or recipe that does the job. The v2 shape, an extension as a guest under the four-cell card with an end date, is designed for when the Chromium pack can host them.
6. **Flows only in the original Mini or the parity plan** (picture in picture, content blocking, lasso, passkey handoff, default-browser prompt, first-run hints, research mode, watchers, remote channels, computer use). Recommend: keep the mocks; build content blocking first because X-ray needs it; put research mode, watchers and computer use behind the Leash so autonomy stays visible. Remote channels are now designed (`agent.html#channels`): a chat can start, watch and refuse a run, and send, pay and delete always open Mini or the Companion to approve; build them after the trust card.
7. **Which sidebar concepts to take forward (Rooms, Lanes, Journal, Tape, the time ribbon).** Recommend: Rooms, Pins as places and Gravity; keep Lanes as a view of Rooms; Journal and Tape are now finished designs that answer why they were parked (Journal keeps only entries you keep; Tape records structure, not pixels, and the time ribbon is its folded form); build them after Rewind the desk, which they share.
8. **Mini updating itself (UPD-04, UPD-05).** Recommend: keep the designs, but a signed self-update is distribution work that must land before any organisation rollout. Polish manual update first.
9. **Mobile and tablet (SYN-14 to SYN-18).** Recommend: only the Remote companion for the next year. The phone shell is now designed (`mobile.html#phone-shell`), with a room as the unit; build it after the Companion and after Rooms exists.
10. **Hyper key and a Shortcuts page (SET-04).** Recommend: ship a general Shortcuts page as a by-product of the bar (the action catalog already lists the verbs). The Hyper key is now designed (`settings.html#hyper`) with per-OS notes, live conflicts and hold-Hyper to light every chord; ship the Shortcuts page first and the Hyper key once the OS permissions are tested.
11. **Liquid Glass.** Recommend: offer it as designed (`settings.html#looks`): Glass tells each machine what it really gets (true glass, Mica or a labelled tinted solid) and fogs when text would fail contrast. Ship it behind the contrast meter.
12. **Hub assignments that differ from where code lives.** Recommend: keep them, since they follow the brief, and add cross-links. Note that Quick Style is shell chrome owned elsewhere.
13. **The managed onboarding step (ACC-04).** Recommend: confirm it shows required apps, suggested apps, organisation policy and The door's can manage, can see, never see statement. The Portal owner signs off the copy.
14. **Sign-in.** Recommend: no stand-alone sign-in screen. Keep it in Settings, Accounts and the onboarding account step, and let The door carry the organisation side. A personal Mini account stays out of v1.
15. **Guests and partners (ACC-24, PTL-22).** Recommend: treat guest as a role that uses The door and Guests at the door patterns. No dedicated guest experience in v1; partner review stays a gated pilot.
16. **Dusk theme pack.** Recommend: approve Dusk as a layout-changing pack, with a `layout` block in the pack schema (sidebar mode, band shape) and a permanent Back to Classic.
17. **Windows and Linux.** Recommend: adopt the platform table in `language.html` as the spec. Test Windows 11 and GNOME first; KDE is best effort.
18. **Agent harness variants (Pi, Codex; AGT-57, AGT-59).** Recommend: show them as variants of the four-cell card, not as separate screens. Pi runs without tools so it shows no approvals; Codex asks only beyond its sandbox. The harness owner confirms.
19. **Keep the built Thread + Lens sidebar or move to Rooms.** Recommend: move to Rooms as a new sidebar layout beside Thread + Lens (as `ROOMS-SPEC.md` details), keep Thread + Lens as the Classic sidebar for one release, and keep a Back to Classic. This respects the Dec 3 choice of Thread + Lens, answers the request for something more unique, and avoids a hard cut for people who already use it.
20. **The two build specs carry their own open questions.** `ROOMS-SPEC.md` has 11 (Rooms as the default for new installs, one room per tab, suggested never auto-created, the dock rule, the keyboard chord, limits, the name, how Kin links are written) and `TRUST-SPEC.md` has 13 (whether high-risk lasting yeses exist, capped pay lines, expiry defaults of 90/30/7 days and an 8-hour task cap, what to do with legacy rules, how to treat a harness's own "always", whether an org admin can see a member's ledger). Each has a recommendation.

### Defaults while these wait, and where the build stands

Rooms and the approval card + Trust ledger are being built now on branch `claude/project-thread-95n8c5` (TypeScript side). So the work does not stop on decision 20, the builders take a default for each of the 24 spec questions: the spec's own recommendation where it gives one, otherwise the choice easiest to reverse. They are defaults Vinny can change, not his decisions. [`DECISIONS.md`](DECISIONS.md) lists all 24, with the default in force and what changes if he picks the other way.

What ships today, flow by flow, and what to build next is in [`build.html`](build.html) (the same data as a document: [`BUILD.md`](BUILD.md), generated by `gen-build-data.py` from `../mini-vision-gap/`).

## What changed after the critique

`CRITIQUE.md` scored all 75 concepts for surprise, usefulness and feasibility. Verdict: polished but familiar. Mean surprise was 2.6 of 5, only 9 concepts scored 4, none scored 5, and the five build-first picks averaged 2.6 too. The core finding: the hub treated "visible" as "new". A drawing is a restyle unless the drawing is also a control that does something no other product's UI can. That became a principle in `language.html` ("A picture must also be a control").

What changed:

- **Eight weakest replaced:** Quiet focus and Focus dims the world became Shutter (`apps.html#shutter`); Pick up where you were and Hand-off became Cairn (`mobile.html#cairn`: Mini drafts a two-line note when you leave; it reaches your other device only once you keep it); Rooms on a tablet gave the tablet headline to Ink commands (`mobile.html#ink-commands`); One island became the fallback for Pointer tail (`command.html#pointer-tail`); The next thing became Mise en place (`start.html#mise`); the Trust ledger gained Earned leash (`agent.html#probation`); Kind failures became the copy rules under Pre-mended (`settings.html#premended`); Policy you can read became Dry-run the past (`portal.html#dryrun`). The old concepts stay as short Superseded notes.
- **Gaps filled:** the address bar (Look again, `browse.html#look-again`), search and recall (Half-remembered, `command.html#recall`), the collaborative apps (Cue sheet, `apps.html#cue-sheet`), developer and headless Mini (Copy as call, `frontier.html#copy-as-call`) and updates (Rehearsed update, `frontier.html#rehearsed-update`).
- **One showcase:** Living seams plus Patch cables as "The demo nobody has" (`shell.html#demo-nobody`).
- **Contradictions fixed:** the agent is orange and a guest is violet everywhere; one undo gesture with its horizon always written ("Undo for 10 min"); one four-cell card with the same buttons (Allow once, Allow for this task, Always for this…, Don't allow; send, pay and delete never get Always) on every page; an item that needs your OK can never be swiped to Later; "Room" only means a saved pane arrangement (frontier's shared space is now the Commons, Portal's is a zone); Dusk no longer uses amber; Glass is shown as parked; cut concepts are marked Parked.

### What the specs found in the real code

- A harness's "Allow for this task" becomes the agent's own "always allow" (`acp_turn.rs`), so Mini cannot bound a task yes for ACP agents, and those yeses are invisible to Mini. This is the worst trust gap and step 10 of the trust spec should not wait.
- "Always allow" rules are created with `where: "*"` and no default expiry, and expired rules vanish with no log.
- Task yeses cover any input, even for send, share and delete.
- There are two risk vocabularies (host low/medium/high, and six classes in the Agent app) with no mapping.
- Files has no Trash, so "In Trash for 30 days" in the mocks has nothing under it yet.
- For Rooms: `sidebar.activate` cannot target a pane, so restoring each pane's tabs needs a small change first (step 0); layout switches must park frames rather than close them.

## Risks

- **Nothing has been seen in a real browser.** Layout, contrast, keyboard order and drag interactions are unverified (see below).
- **Costs are first guesses.** S, M and L were set by page designers from what exists in the repo, not by engineers.
- **Rooms against muscle memory.** Existing Thread + Lens users lose a familiar list; mitigated by the Classic option for one release.
- **The engine anchor.** Ask from where it asked, Vault at the field and X-ray need the engine to say which element asked. WebKit and Chromium may not report it the same way; pop-ups with no element fall back to the address.
- **Light as a signal can turn into noise.** Rim, Tide, the island and pane marks all use brightness. They must share one glance model and one ranking rule or they will compete.
- **The agent's offers need a model.** Without one the offer is hidden, not greyed, and the failure card still has to stand alone.
- **Copy is the product in Kind failures.** Three honest sentences times 21 states need a copy review gate.
- **Diagrams need words.** Maps, ponds and floor plans must always carry the plain sentence for screen readers and for people who just want it said.
- **Stored history raises privacy cost.** Tape, Journal and X-ray keep or reveal data; each needs a retention rule and a redaction rule before it is built.
- **Platform parity.** Windows needs the maximize button for Snap Layouts, Linux has no reliable blur, and a Mac without a notch has no notch.
- **Mock drift.** The pages use four slightly different easing curves and their own sample data; the hub's tokens and parts are a reference, not shipped code.

## How it was made and what is not verified

The hub is a static folder of standalone HTML pages. Nine designers each took one area and wrote a page of concepts with interactive stages under the rules in `CONTRIBUTING-HUB.md`: no external resources, relative links only, light and dark through hub tokens, no horizontal scroll at 400px, reduced motion honoured. The flow inventory in `FLOWS.md` (640 flows from the repo, docs and parity plan) was turned into `flows-data.js`, and each page built clickable renderers for its flows; coverage per flow is recorded in `coverage-data.js`. The home page, `language.html` and this file were written last, from the pages.

**Not verified.** No browser was available while this was made. Every page passes JavaScript syntax checks and a stub-DOM run, which proves scripts load and handlers do not throw. It does not prove that anything looks right. Specifically unchecked: layout at 400px, 720px and desktop; dark-mode contrast; focus order and keyboard use; reduced motion; drag interactions; the `#flow=` deep links across pages; speed of the long flow lists; and the `sidebar-mocks.html` page that `sidebar.html` and the home page link to. The 19 flows that were first only partly designed now have live screens (drags, pan and zoom, timers, steppers); they were exercised only through the stub DOM with scripted pointer and key events, so their feel is unchecked too.

## Beyond the nine areas

- **A day with Mini** (`story.html`): fifteen scenes from 07:40 to 23:10 showing the concepts as one product: the desk at this hour, Seasons, the next thing, Rooms, ⌘K that knows the pane, visible hands, the four-cell card, the trust ledger, a permission asked from where it asked, a download that lands, focus and the tide, Mise en place, Pointer tail, a pre-mended failure, What it can touch, a Cairn note picked up on the phone and the day's data receipt.
- **The frontier** (`frontier.html`): ten wild ideas for Mini in three years, each with the technical bet it needs: Passing paper (multiplayer Rooms), Mini over everything (the agent and trust ledger over native apps), The web rewritten for you, Fork the moment, The night crew (named agents with roles and budgets), Quiet hour (watch and voice only), Standing in the Commons (spatial), Patch cables (typed ports between panes), Copy as call (every control as its headless call) and Rehearsed update (a new build replays your last actions on a copy before it swaps in).
- **The sidebar, playable** (`sidebar-prototype.html`): Rooms with Kin in a whole Mini window, built from `ROOMS-SPEC.md`: rooms that rebuild the screen with one undo, rows dropped on half a cell, seams you drag, the focused app coming forward, Kin on K, a needs-you card that cannot be swiped away, narrow windows that dim columns rather than drop them, and Classic one toggle away.
- **Show a skeptic in five minutes** (home page): Look again, then Stain, then Visible hands, picked by the critique's final ranking (`CRITIQUE.md` section 8), then the sidebar prototype.
- **Moonshots** (`moonshots.html`): four ideas that try for a 5 on surprise, each a control built on what only Mini has together. Stain (every value on an approval card shows where it came from; a recipient a web page slipped in stays hatched until you wash it with a real contact), Bait (decoys only you know about; any send that carries one freezes the run), Customs (a wall between two Rooms that stops what the agent remembers, not only what it may touch) and Leave it out (drag a source off an answer and it is re-derived without it). The bet is Stain: it improves every approval anyone sees and builds on the untrusted envelope and the hashed allow-once that exist.
- **Mini on phone and tablet** (`mobile.html`): recommends the Companion in full (lock-screen approvals with the four-cell card, pick up where you were, the run as a Live Activity, voice capture that lands in the right Room) plus Rooms on a tablet, and parks a phone-sized shell until the mobile host boots. This answers open question 9 with a recommendation; the decision is Vinny's.

## Flow checklist

640 flows, 640 fully designed, 0 partly designed, 0 left generic. Generated from `flows-data.js` and `coverage-data.js`, so it matches the data exactly. Every flow is marked done in the sense that it has a clickable mock; none is built.

### Shell (`shell.html`): 34 flows, 34 fully designed, 0 partly

#### Window, panes, dock, layouts and focus

- [x] SHL-01 Window chrome per platform (fully designed)
- [x] SHL-02 Top band anatomy (fully designed)
- [x] SHL-03 Open an app in a pane (fully designed)
- [x] SHL-04 Split by dragging (fully designed)
- [x] SHL-05 Resize panes with detents (fully designed)
- [x] SHL-06 Dock a pane (fully designed)
- [x] SHL-07 Sidebar panel (agent panel) (fully designed)
- [x] SHL-08 Move view to new pane, swap panes (fully designed)
- [x] SHL-09 Pop a pane out to its own window (fully designed)
- [x] SHL-10 Detach, attach and merge windows (fully designed)
- [x] SHL-11 Window magnet (fully designed)
- [x] SHL-12 Layout & Runtime Lab (fully designed)
- [x] SHL-13 Pick an arrangement (fully designed)
- [x] SHL-14 Save the current layout (fully designed)
- [x] SHL-15 Apply, rename, delete a saved layout (fully designed)
- [x] SHL-16 Pin a layout in the sidebar (fully designed)
- [x] SHL-17 Share a layout with a person (fully designed)
- [x] SHL-18 Make this the team layout (fully designed)
- [x] SHL-19 Receive a shared layout (fully designed)
- [x] SHL-20 Edit the layout (layout editor) (fully designed)
- [x] SHL-21 Layout edit scope (fully designed)
- [x] SHL-22 Undo and restore default layout (fully designed)
- [x] SHL-23 Single-surface modes (fully designed)
- [x] SHL-24 Launcher strip (sidebar only) (fully designed)
- [x] SHL-25 Start in the strip (fully designed)
- [x] SHL-26 Full window for one pane (fully designed)
- [x] SHL-27 Focus mode (fully designed)
- [x] SHL-28 Restored session strip (fully designed)
- [x] SHL-29 Lock Mini and unlock (fully designed)
- [x] SHL-30 Narrow window (fully designed)
- [x] SHL-31 Overlays over native pages (fully designed)
- [x] SHL-32 Close window (fully designed)
- [x] SHL-33 Split view from the Browser (fully designed)
- [x] SHL-34 New window and drag a tab out (fully designed)

### Sidebar (`sidebar.html`): 33 flows, 33 fully designed, 0 partly

#### Tabs, stacks, pins, history, the time ribbon, snooze and Tidy

- [x] TAB-01 Open a new tab (fully designed)
- [x] TAB-02 Switch tabs (fully designed)
- [x] TAB-03 Close and reopen a closed tab (fully designed)
- [x] TAB-04 Pin a tab or app as a favourite (fully designed)
- [x] TAB-05 Make a stack (fully designed)
- [x] TAB-06 Drag to stack, reorder, move to pane (fully designed)
- [x] TAB-07 Tidy loose tabs (fully designed)
- [x] TAB-08 Snooze a tab (fully designed)
- [x] TAB-09 Wake from Later (fully designed)
- [x] TAB-10 Day lens: Thread with Now marker (fully designed)
- [x] TAB-11 Time ribbon: scrub back in time (fully designed)
- [x] TAB-12 Switch lens: Day, Stacks, Tabs (fully designed)
- [x] TAB-13 Stacks lens (fully designed)
- [x] TAB-14 Tabs lens (fully designed)
- [x] TAB-15 Sidebar follows the open app (fully designed)
- [x] TAB-16 Pane map in the sidebar (fully designed)
- [x] TAB-17 Pane marks on rows (fully designed)
- [x] TAB-18 Concept: Rooms (a stack is a saved arrangement) (fully designed)
- [x] TAB-19 Concept: Lanes (fully designed)
- [x] TAB-20 Concept: Journal (fully designed)
- [x] TAB-21 Concept: Tape (fully designed)
- [x] TAB-22 Agent presence in the sidebar (fully designed)
- [x] TAB-23 Choose a sidebar layout (fully designed)
- [x] TAB-24 Tab Zero (inbox-style) layout (fully designed)
- [x] TAB-25 Sites layout (fully designed)
- [x] TAB-26 Sidebar widgets (fully designed)
- [x] TAB-27 Resize, collapse and rail (fully designed)
- [x] TAB-28 Search or ask pill (fully designed)
- [x] TAB-29 App entry context menu and update icon (fully designed)
- [x] TAB-30 Apps put items in the sidebar (fully designed)
- [x] TAB-31 Keyboard reorder in the sidebar (fully designed)
- [x] TAB-32 Tab handed between Browser views (fully designed)
- [x] TAB-33 Earlier today and history in the sidebar (fully designed)

### Start (`start.html`): 46 flows, 46 fully designed, 0 partly

#### First launch and onboarding

- [x] ONB-01 First run: pick where to start (fully designed)
- [x] ONB-02 Welcome: choose a path (fully designed)
- [x] ONB-03 Quick start (express, under 15 s) (fully designed)
- [x] ONB-04 Customize setup (streamlined flow) (fully designed)
- [x] ONB-05 Name the personal workspace (fully designed)
- [x] ONB-06 Team step: not now, join, or start a portal (fully designed)
- [x] ONB-07 Choose a browser engine at first run (fully designed)
- [x] ONB-08 Choose starter apps (fully designed)
- [x] ONB-09 Connect a model at first run (fully designed)
- [x] ONB-10 Done: first Mini (fully designed)
- [x] ONB-11 Locked sidebar shows setup draft (fully designed)
- [x] ONB-12 Quit and resume setup (fully designed)
- [x] ONB-13 Save the recovery key (non-blocking) (fully designed)
- [x] ONB-14 Dashboard Setup checklist (fully designed)
- [x] ONB-15 Revisit the welcome tour (fully designed)
- [x] ONB-16 Start a team portal in one click (fully designed)
- [x] ONB-17 Portal on a remote server (fully designed)
- [x] ONB-18 Import bookmarks from a file (fully designed)
- [x] ONB-19 Import from another browser profile (fully designed)
- [x] ONB-20 Import passwords (fully designed)
- [x] ONB-21 Make Mini the default browser (fully designed)
- [x] ONB-22 First-run hints (fully designed)

#### Sign-in, accounts, profiles, workspaces and joining an organisation

- [x] ACC-01 Connect a portal (fully designed)
- [x] ACC-02 Register on a new portal with the setup code (fully designed)
- [x] ACC-03 Accept an invite (fully designed)
- [x] ACC-04 Join an organisation during onboarding (fully designed)
- [x] ACC-05 Single sign-on (OIDC) (fully designed)
- [x] ACC-06 Org template installs on join (fully designed)
- [x] ACC-07 Switch workspace or project (fully designed)
- [x] ACC-08 Create, rename and remove a local workspace (fully designed)
- [x] ACC-09 Workspace map (fully designed)
- [x] ACC-10 Next and previous workspace (fully designed)
- [x] ACC-11 Publish a workspace as a team kit (fully designed)
- [x] ACC-12 New workspace from a team kit (fully designed)
- [x] ACC-13 Review a kit update (fully designed)
- [x] ACC-14 Save workspace as a recipe and launch one (fully designed)
- [x] ACC-15 Browser identity chip (fully designed)
- [x] ACC-16 Add a browser profile for a Portal project (fully designed)
- [x] ACC-17 Deep link names a project with no profile here (fully designed)
- [x] ACC-18 Clear one project profile (fully designed)
- [x] ACC-19 Sign out or disconnect a portal (fully designed)
- [x] ACC-20 Just you on this Mac (fully designed)
- [x] ACC-21 New device waits for admin approval (fully designed)
- [x] ACC-22 Choose the start page (fully designed)
- [x] ACC-23 New tab / start page (fully designed)
- [x] ACC-24 Guest or limited member context (fully designed)

### Agent (`agent.html`): 79 flows, 79 fully designed, 0 partly

#### The agent

- [x] AGT-01 Start a new chat (fully designed)
- [x] AGT-02 Ask and watch a run (fully designed)
- [x] AGT-03 Composer pickers (fully designed)
- [x] AGT-04 Steer or queue during a run (fully designed)
- [x] AGT-05 Plan mode (fully designed)
- [x] AGT-06 Review mode report (fully designed)
- [x] AGT-07 Task graph (fully designed)
- [x] AGT-08 Run inspector (fully designed)
- [x] AGT-09 Pause, cancel, take over a run (fully designed)
- [x] AGT-10 Side panel (fully designed)
- [x] AGT-11 Tasks page (fully designed)
- [x] AGT-12 Choose autonomy mode (fully designed)
- [x] AGT-13 Approval card in the thread (fully designed)
- [x] AGT-14 Agent asks a question (fully designed)
- [x] AGT-15 Always allow or deny: rules (fully designed)
- [x] AGT-16 Org policy caps the agent (fully designed)
- [x] AGT-17 Inspector beside the thread (fully designed)
- [x] AGT-18 What this run received (fully designed)
- [x] AGT-19 Review a diff (fully designed)
- [x] AGT-20 Change set: approve, reject, revert (fully designed)
- [x] AGT-21 Changes pane (git) (fully designed)
- [x] AGT-22 Checkpoint and rewind (fully designed)
- [x] AGT-23 Fork or branch a chat (fully designed)
- [x] AGT-24 Chat timeline (fully designed)
- [x] AGT-25 Worktree thread (fully designed)
- [x] AGT-26 Memory sheet (fully designed)
- [x] AGT-27 Suggested memories (fully designed)
- [x] AGT-28 Memory files, history and tidy (fully designed)
- [x] AGT-29 Share to team memory (fully designed)
- [x] AGT-30 Skills (fully designed)
- [x] AGT-31 Delete a chat (fully designed)
- [x] AGT-32 Export a run or trace (fully designed)
- [x] AGT-33 Long output viewer (fully designed)
- [x] AGT-34 Stall, goal and budget prompts (fully designed)
- [x] AGT-35 Hooks and agent files (fully designed)
- [x] AGT-36 Parallel helpers (fully designed)
- [x] AGT-37 Playbooks (fully designed)
- [x] AGT-38 Capture a playbook from a run (fully designed)
- [x] AGT-39 Ask the agent about this (fully designed)
- [x] AGT-40 Bots home (fully designed)
- [x] AGT-41 Create a bot (fully designed)
- [x] AGT-42 Bot Studio (fully designed)
- [x] AGT-43 Bot version history (fully designed)
- [x] AGT-44 Bot triggers and schedules (fully designed)
- [x] AGT-45 Test bench (fully designed)
- [x] AGT-46 Run ledger and replay (fully designed)
- [x] AGT-47 Bot working memory (fully designed)
- [x] AGT-48 Fleet and bot packs (fully designed)
- [x] AGT-49 Bot mail (fully designed)
- [x] AGT-50 Bot takes work from boards (fully designed)
- [x] AGT-51 Delete a bot (fully designed)
- [x] AGT-52 Bot picture and past chats (fully designed)
- [x] AGT-53 Connect an external agent (MCP) (fully designed)
- [x] AGT-54 Approve an external agent's action (fully designed)
- [x] AGT-55 Review and revoke connected agents (fully designed)
- [x] AGT-56 Filter Activity by agent (fully designed)
- [x] AGT-57 Choose the agent harness (fully designed)
- [x] AGT-58 Register an ACP agent (fully designed)
- [x] AGT-59 External harness asks permission (fully designed)
- [x] AGT-60 Connect a model provider (fully designed)
- [x] AGT-61 Add an MCP server (client) (fully designed)
- [x] AGT-62 Run a recipe (fully designed)
- [x] AGT-63 Make a routine (fully designed)
- [x] AGT-64 Pause, resume, run now, delete a routine (fully designed)
- [x] AGT-65 Routine failed (fully designed)
- [x] AGT-66 Author a recipe (fully designed)
- [x] AGT-67 Event-triggered recipe (fully designed)
- [x] AGT-68 See and steer the agent on a page (fully designed)
- [x] AGT-69 Page prompts during an agent run (fully designed)
- [x] AGT-70 Agent visits in history (fully designed)
- [x] AGT-71 Prompt-injection guard (fully designed)
- [x] AGT-72 Activity log (fully designed)
- [x] AGT-73 Agent builds a widget (fully designed)
- [x] AGT-74 Research mode (fully designed)
- [x] AGT-75 Watchers (fully designed)
- [x] AGT-76 Agent over Slack, Telegram, Discord (fully designed)
- [x] AGT-77 Computer use (fully designed)
- [x] AGT-78 Team bots and shared compute (fully designed)
- [x] AGT-79 Joint run across teams (fully designed)

### Command (`command.html`): 47 flows, 47 fully designed, 0 partly

#### Search and the command palette

- [x] SRC-01 Open the palette (fully designed)
- [x] SRC-02 Narrow by scope (fully designed)
- [x] SRC-03 Omni-search the workspace (fully designed)
- [x] SRC-04 Stale or failed search source (fully designed)
- [x] SRC-05 Open an app or view (fully designed)
- [x] SRC-06 Run an action with a form (fully designed)
- [x] SRC-07 Ask the agent from the palette (fully designed)
- [x] SRC-08 Calculator and conversions (fully designed)
- [x] SRC-09 Quicklinks (fully designed)
- [x] SRC-10 Clipboard history (fully designed)
- [x] SRC-11 Snippets, emoji and symbols (fully designed)
- [x] SRC-12 Window tiling and display moves (fully designed)
- [x] SRC-13 System commands (fully designed)
- [x] SRC-14 Launch an installed OS app (fully designed)
- [x] SRC-15 Frecency and pinned results (fully designed)
- [x] SRC-16 Seed the palette from a selection (fully designed)
- [x] SRC-17 Keyboard-only palette (fully designed)
- [x] SRC-18 Palette no results (fully designed)
- [x] SRC-19 Search settings (fully designed)
- [x] SRC-20 Search this workspace (fully designed)
- [x] SRC-21 Palette inside the Agent (fully designed)

#### Notifications, toasts, inbox and requests

- [x] NTF-01 Toast (fully designed)
- [x] NTF-02 Top-bar inbox (fully designed)
- [x] NTF-03 Open Requests (fully designed)
- [x] NTF-04 Decide a request (fully designed)
- [x] NTF-05 Approve inline on the Dashboard (fully designed)
- [x] NTF-06 Request expires (fully designed)
- [x] NTF-07 OS notification (fully designed)
- [x] NTF-09 Proactive top-bar activity (fully designed)
- [x] NTF-10 Island activity card (fully designed)
- [x] NTF-12 Top-bar widget chips (fully designed)
- [x] NTF-13 Remote answers needs-you (fully designed)

#### Voice, Island, menu bar and notch

- [x] VOI-01 Talk with hold-to-talk (fully designed)
- [x] VOI-02 Tap to keep listening (fully designed)
- [x] VOI-03 Voice stage (fully designed)
- [x] VOI-04 Spoken replies and barge-in (fully designed)
- [x] VOI-05 Microphone permission or device missing (fully designed)
- [x] VOI-06 Voice app main view (fully designed)
- [x] VOI-07 Record and share a debrief (fully designed)
- [x] VOI-09 Island home (fully designed)
- [x] VOI-10 Start voice from the palette (fully designed)
- [x] VOI-11 Replace Voice Island (fully designed)
- [x] VOI-12 Menu-bar popover (fully designed)
- [x] VOI-13 Customize the menu bar (fully designed)
- [x] VOI-14 Notch island (fully designed)
- [x] VOI-15 Redacted while locked or presenting (fully designed)
- [x] VOI-16 Lock-screen widgets (fully designed)

### Browse (`browse.html`): 107 flows, 107 fully designed, 0 partly

#### Browser engines

- [x] ENG-01 See engines on this computer (fully designed)
- [x] ENG-02 Download the Chromium pack (fully designed)
- [x] ENG-03 Switch the default engine (fully designed)
- [x] ENG-04 Switch fails and nothing changes (fully designed)
- [x] ENG-05 Open this tab in another engine (fully designed)
- [x] ENG-06 Ask before opening in another engine (fully designed)
- [x] ENG-07 Engine per site (fully designed)
- [x] ENG-08 Stale or refused engine (fully designed)
- [x] ENG-09 Engine cannot start: Try again (fully designed)
- [x] ENG-10 Off-screen engine page (fully designed)
- [x] ENG-11 Free disk, idle stop, uninstall (fully designed)
- [x] ENG-12 Inspect Element and developer mode (fully designed)

#### Browsing

- [x] BRW-01 Open a site from the address bar (fully designed)
- [x] BRW-02 Ask Mini from the address bar (fully designed)
- [x] BRW-03 Back, forward, reload, stop (fully designed)
- [x] BRW-04 Browser chrome in the top band (fully designed)
- [x] BRW-05 Find in page (fully designed)
- [x] BRW-06 Zoom (fully designed)
- [x] BRW-07 Reader mode (fully designed)
- [x] BRW-08 Print and export PDF (fully designed)
- [x] BRW-09 Share page to another app (fully designed)
- [x] BRW-10 Picture in picture (fully designed)
- [x] BRW-11 Private tab or window (fully designed)
- [x] BRW-12 Site permission prompt (fully designed)
- [x] BRW-13 HTTP sign-in prompt (fully designed)
- [x] BRW-14 JavaScript dialog and file chooser (fully designed)
- [x] BRW-15 Download a file (fully designed)
- [x] BRW-16 Bookmark a page (fully designed)
- [x] BRW-17 Bookmarks manager (fully designed)
- [x] BRW-18 History page (fully designed)
- [x] BRW-19 Install a browser extension (fully designed)
- [x] BRW-20 Content blocking per site (fully designed)
- [x] BRW-21 Ask about a selection (fully designed)
- [x] BRW-22 Lasso a region (fully designed)
- [x] BRW-23 Change a site's layout (Page layout) (fully designed)
- [x] BRW-24 Open a link sent from another app (fully designed)
- [x] BRW-25 Live walkthrough: presenter (fully designed)
- [x] BRW-26 Live walkthrough: follower (fully designed)
- [x] BRW-27 Send a research packet (fully designed)
- [x] BRW-28 Review a teammate's research packet (fully designed)
- [x] BRW-29 Tabs sleep and wake (fully designed)
- [x] BRW-30 Choose search engine and home page (fully designed)
- [x] BRW-31 Autofill a login from the Vault (fully designed)
- [x] BRW-32 Passkey handoff (fully designed)
- [x] BRW-33 Open a PDF link (fully designed)
- [x] BRW-34 Pop-up window.open handling (fully designed)

#### App: Reader

- [x] APP-READER-01 Open a PDF (fully designed)
- [x] APP-READER-02 Read and navigate (fully designed)
- [x] APP-READER-03 Find in PDF (fully designed)
- [x] APP-READER-04 Appearance: Light, Dark, Sepia, HDR (fully designed)
- [x] APP-READER-05 Reading view (reflow) (fully designed)
- [x] APP-READER-06 Presentation mode (fully designed)
- [x] APP-READER-07 Print or save a copy (fully designed)
- [x] APP-READER-08 Properties (fully designed)
- [x] APP-READER-09 Review a document with the team (fully designed)
- [x] APP-READER-10 Open a review note at the passage (fully designed)
- [x] APP-READER-11 Ask the agent about what I read (fully designed)
- [x] APP-READER-12 Keyboard shortcuts sheet (fully designed)
- [x] APP-READER-13 Large book (ranged reads) (fully designed)

#### App: Files

- [x] APP-FILES-01 Browse and preview (fully designed)
- [x] APP-FILES-02 Find a file (fully designed)
- [x] APP-FILES-03 Create a checkpoint (fully designed)
- [x] APP-FILES-04 Compare and restore a checkpoint (fully designed)
- [x] APP-FILES-05 Bookmark folders (fully designed)
- [x] APP-FILES-06 Off-limits paths (fully designed)
- [x] APP-FILES-07 No folder yet (fully designed)

#### App: Terminal

- [x] APP-TERM-01 Open a terminal (fully designed)
- [x] APP-TERM-02 Tabs and split panes (fully designed)
- [x] APP-TERM-03 Profiles (fully designed)
- [x] APP-TERM-04 Snippets (fully designed)
- [x] APP-TERM-05 Find in output (fully designed)
- [x] APP-TERM-06 Command history (fully designed)
- [x] APP-TERM-07 Shell integration (fully designed)
- [x] APP-TERM-08 Sessions keep running (fully designed)
- [x] APP-TERM-09 Hand a selection to the Agent (fully designed)
- [x] APP-TERM-10 Shell ended alert (fully designed)
- [x] APP-TERM-11 Font size and family (fully designed)
- [x] APP-TERM-12 Drop files to paste paths (fully designed)

#### App: Editor

- [x] APP-EDIT-01 Open a workspace folder (fully designed)
- [x] APP-EDIT-02 Quick open (fully designed)
- [x] APP-EDIT-03 Find in files (fully designed)
- [x] APP-EDIT-04 Edit and save (fully designed)
- [x] APP-EDIT-05 Recover unsaved drafts (fully designed)
- [x] APP-EDIT-06 Markdown preview (fully designed)
- [x] APP-EDIT-07 Diff (fully designed)
- [x] APP-EDIT-08 Explain, Review or Fix a selection (fully designed)
- [x] APP-EDIT-09 Review a change the agent proposed (fully designed)
- [x] APP-EDIT-10 Open file from another app (fully designed)
- [x] APP-EDIT-11 Language packs (fully designed)

#### App: Vault

- [x] APP-VAULT-01 Add an item (fully designed)
- [x] APP-VAULT-02 View and copy a secret (fully designed)
- [x] APP-VAULT-03 Live 2FA codes (fully designed)
- [x] APP-VAULT-04 Generate a password (fully designed)
- [x] APP-VAULT-05 Per-item agent rule (fully designed)
- [x] APP-VAULT-06 Vault unreachable (fully designed)
- [x] APP-VAULT-07 Export vault (fully designed)

#### App: Remote

- [x] APP-REMOTE-01 Touch Bar strip (fully designed)
- [x] APP-REMOTE-02 Follow the active app (fully designed)
- [x] APP-REMOTE-03 Run a quick action (fully designed)
- [x] APP-REMOTE-04 Control Deck (fully designed)
- [x] APP-REMOTE-05 Answer Needs You (fully designed)
- [x] APP-REMOTE-06 Top bar from Remote (fully designed)
- [x] APP-REMOTE-07 Pair a phone (fully designed)
- [x] APP-REMOTE-08 Phone remote (fully designed)
- [x] APP-REMOTE-09 Unpaired or revoked phone (fully designed)
- [x] APP-REMOTE-10 Revoke a phone or stop sharing (fully designed)
- [x] APP-REMOTE-11 Follow live output and send a prompt (fully designed)

### Apps (`apps.html`): 91 flows, 91 fully designed, 0 partly

#### App: Notes

- [x] APP-NOTES-01 Create a note (fully designed)
- [x] APP-NOTES-02 Edit with checklists, #tags and [[links]] (fully designed)
- [x] APP-NOTES-03 Search notes (fully designed)
- [x] APP-NOTES-04 Pin a note (fully designed)
- [x] APP-NOTES-05 Delete, trash and restore (fully designed)
- [x] APP-NOTES-06 Revisions (fully designed)
- [x] APP-NOTES-07 Two versions disagree (conflict) (fully designed)
- [x] APP-NOTES-08 Project brief (fully designed)
- [x] APP-NOTES-09 Team notes live (fully designed)
- [x] APP-NOTES-10 Agent reads and writes notes (fully designed)
- [x] APP-NOTES-11 Export a note (fully designed)
- [x] APP-NOTES-12 Sort notes (fully designed)

#### App: Team board

- [x] APP-TEAM-01 Open the board (fully designed)
- [x] APP-TEAM-02 Create a task (fully designed)
- [x] APP-TEAM-03 Move a card (fully designed)
- [x] APP-TEAM-04 Open the task sheet (fully designed)
- [x] APP-TEAM-05 Comment and mention (fully designed)
- [x] APP-TEAM-06 Table view (fully designed)
- [x] APP-TEAM-07 Timeline view (fully designed)
- [x] APP-TEAM-08 Search and triage (fully designed)
- [x] APP-TEAM-09 My tasks (fully designed)
- [x] APP-TEAM-10 Portfolio (fully designed)
- [x] APP-TEAM-11 Run a card with the Agent (fully designed)
- [x] APP-TEAM-12 Blocked task (fully designed)
- [x] APP-TEAM-13 Board settings (admin) (fully designed)
- [x] APP-TEAM-14 Choose a board template (fully designed)
- [x] APP-TEAM-15 Share the board as a snapshot (fully designed)
- [x] APP-TEAM-16 Personal board in a local workspace (fully designed)
- [x] APP-TEAM-17 Keyboard shortcuts (fully designed)

#### App: Schedule

- [x] APP-SCHED-01 See the week (fully designed)
- [x] APP-SCHED-02 Add an event (fully designed)
- [x] APP-SCHED-03 Edit or delete a repeating event (fully designed)
- [x] APP-SCHED-04 Join a live event in Mini (fully designed)
- [x] APP-SCHED-05 Other apps' dates as overlays (fully designed)
- [x] APP-SCHED-06 Next widget (fully designed)
- [x] APP-SCHED-07 Only me events (fully designed)

#### App: Check-ins

- [x] APP-CHECK-01 Draft a check-in (fully designed)
- [x] APP-CHECK-02 Post a check-in (fully designed)
- [x] APP-CHECK-03 Set up a recurring project check (fully designed)
- [x] APP-CHECK-04 Inspect a check run (fully designed)
- [x] APP-CHECK-05 Pause, run now, remove a check (fully designed)
- [x] APP-CHECK-06 Release readiness review (fully designed)

#### App: Focus

- [x] APP-FOCUS-01 Start a focus block (fully designed)
- [x] APP-FOCUS-02 Pause, resume, cancel (fully designed)
- [x] APP-FOCUS-03 Block ends (fully designed)
- [x] APP-FOCUS-04 Save and use presets (fully designed)
- [x] APP-FOCUS-05 Link a block to a planned hour (fully designed)
- [x] APP-FOCUS-06 Digest history (fully designed)

#### App: Dashboard

- [x] APP-DASH-01 Open the Dashboard (fully designed)
- [x] APP-DASH-02 Ask the agent from the Dashboard (fully designed)
- [x] APP-DASH-03 Edit mode: add a widget (fully designed)
- [x] APP-DASH-04 Widget gallery from Dashboard (fully designed)
- [x] APP-DASH-05 Build your own widget (fully designed)
- [x] APP-DASH-06 Pin an action as a tile (fully designed)
- [x] APP-DASH-07 Today briefing (fully designed)
- [x] APP-DASH-08 Suggested widgets (fully designed)
- [x] APP-DASH-09 Switch layout preset (fully designed)
- [x] APP-DASH-10 Team dashboard (fully designed)
- [x] APP-DASH-11 Needs you (live) (fully designed)
- [x] APP-DASH-12 Redacted widgets (fully designed)
- [x] APP-DASH-13 Widget refresh and failure (fully designed)

#### App: Capital

- [x] APP-CAP-01 Plan the next hour (fully designed)
- [x] APP-CAP-02 Close an hour (fully designed)
- [x] APP-CAP-03 Backlog (fully designed)
- [x] APP-CAP-04 Agent queue (fully designed)
- [x] APP-CAP-05 Weekly patterns (fully designed)
- [x] APP-CAP-06 Promote to Team board (fully designed)
- [x] APP-CAP-07 Back up and restore (fully designed)

#### App: Canvas

- [x] APP-CANVAS-01 Draw on the board (fully designed)
- [x] APP-CANVAS-02 Chat on the canvas (fully designed)
- [x] APP-CANVAS-03 Comment on a frame (fully designed)
- [x] APP-CANVAS-04 Run a workshop (fully designed)
- [x] APP-CANVAS-05 Local canvas (fully designed)
- [x] APP-CANVAS-06 Read-only member (fully designed)

#### App: Creative

- [x] APP-CREATE-01 Start a session (fully designed)
- [x] APP-CREATE-02 Sort and vote on cards (fully designed)
- [x] APP-CREATE-03 Host a live session (fully designed)
- [x] APP-CREATE-04 Join from Schedule (fully designed)

#### App: Moldable

- [x] APP-MOLD-01 First run coach (fully designed)
- [x] APP-MOLD-02 Play with a script (fully designed)
- [x] APP-MOLD-03 Custom view of a live object (fully designed)
- [x] APP-MOLD-04 Notebook pages (fully designed)
- [x] APP-MOLD-05 Spotter search (fully designed)
- [x] APP-MOLD-06 Run examples as checks (fully designed)
- [x] APP-MOLD-07 Debugger (fully designed)
- [x] APP-MOLD-08 Browse files (fully designed)

#### App: System Monitor

- [x] APP-SYSMON-01 See live usage (fully designed)
- [x] APP-SYSMON-02 Copy diagnostics for support (fully designed)
- [x] APP-SYSMON-03 Clear cache (fully designed)
- [x] APP-SYSMON-04 Compact status in sidebar (fully designed)
- [x] APP-SYSMON-05 Per-app and per-widget cost (fully designed)

### Portal (`portal.html`): 99 flows, 99 fully designed, 0 partly

#### Notifications, toasts, inbox and requests

- [x] NTF-11 Mentions and collaboration inbox (fully designed)

#### Library, launcher, install, updates, consent and add-ons

- [x] LIB-01 Browse the Library (fully designed)
- [x] LIB-02 App detail (fully designed)
- [x] LIB-03 Install an app (fully designed)
- [x] LIB-04 Permission and capability consent (fully designed)
- [x] LIB-05 Install from a file (fully designed)
- [x] LIB-06 Install started elsewhere (CLI) (fully designed)
- [x] LIB-07 Updates tab (fully designed)
- [x] LIB-08 One-click update (fully designed)
- [x] LIB-09 Update that adds permissions (fully designed)
- [x] LIB-10 Probation and rollback (fully designed)
- [x] LIB-11 Installed app settings (fully designed)
- [x] LIB-12 Uninstall an app (fully designed)
- [x] LIB-13 Enable or disable an app (fully designed)
- [x] LIB-14 Add-ons (plugins) (fully designed)
- [x] LIB-15 Add-on performance warning (fully designed)
- [x] LIB-16 Theme pack from the Library (fully designed)
- [x] LIB-17 App launcher (fully designed)
- [x] LIB-18 Arrange the launcher (fully designed)
- [x] LIB-19 Intent chooser ("Send to…") (fully designed)
- [x] LIB-20 Widget Gallery (fully designed)
- [x] LIB-21 Suggested widgets shelf (fully designed)
- [x] LIB-22 Widget cost and paused widget (fully designed)
- [x] LIB-23 App blocked by an admin or yanked (fully designed)
- [x] LIB-24 Catalog sources (fully designed)
- [x] LIB-25 Download an app from the CDN (fully designed)
- [x] LIB-26 App icon kinds and surfaces (fully designed)
- [x] LIB-27 Offline Library (fully designed)

#### Building and publishing apps

- [x] BLD-01 Start from a blueprint (fully designed)
- [x] BLD-02 Tick what it may use (fully designed)
- [x] BLD-03 Describe it and review the draft (fully designed)
- [x] BLD-04 Edit code beside a live preview (fully designed)
- [x] BLD-05 Design the widget tile (fully designed)
- [x] BLD-06 Visual studio (fully designed)
- [x] BLD-07 Problems and readiness (fully designed)
- [x] BLD-08 Simulate a bot (fully designed)
- [x] BLD-09 Ship: export a folder or download (fully designed)
- [x] BLD-10 Install locally to try (fully designed)
- [x] BLD-11 Link a dev app (hot reload) (fully designed)
- [x] BLD-12 Scaffold and pack from the terminal (fully designed)
- [x] BLD-13 Publish (fully designed)
- [x] BLD-14 Follow a submission (fully designed)
- [x] BLD-15 Approve or reject a submission (fully designed)
- [x] BLD-16 Self-approve rule (fully designed)
- [x] BLD-17 Team workshop (fully designed)
- [x] BLD-18 Staged rollout to pilot workspaces (fully designed)
- [x] BLD-19 Author a theme pack (fully designed)
- [x] BLD-20 Builder visual launch dialog (fully designed)
- [x] BLD-21 Import a signed private catalog (fully designed)

#### Organisation Portal: members and admins

- [x] PTL-01 Portal home (fully designed)
- [x] PTL-02 Messages: channels and DMs (fully designed)
- [x] PTL-03 Mail and messages outside the org (fully designed)
- [x] PTL-04 Projects hub (fully designed)
- [x] PTL-05 Project sheet (fully designed)
- [x] PTL-06 Project home (fully designed)
- [x] PTL-07 Roadmap (fully designed)
- [x] PTL-08 Search this project (fully designed)
- [x] PTL-09 Shared snapshots and team skills (fully designed)
- [x] PTL-10 Organisation knowledge (fully designed)
- [x] PTL-11 Release readiness records (fully designed)
- [x] PTL-12 People: list, chart, network (fully designed)
- [x] PTL-13 Person sheet (fully designed)
- [x] PTL-14 Network canvas (fully designed)
- [x] PTL-15 Workspaces (member) (fully designed)
- [x] PTL-16 Team bots (fully designed)
- [x] PTL-17 Shared compute (fully designed)
- [x] PTL-18 My requests (fully designed)
- [x] PTL-19 Control room (fully designed)
- [x] PTL-20 Blocked job escalation (fully designed)
- [x] PTL-21 Document reviews (fully designed)
- [x] PTL-22 Partner review (pilot) (fully designed)
- [x] PTL-23 Removed from a project (fully designed)
- [x] PTL-24 Admin overview (fully designed)
- [x] PTL-25 Invite members (fully designed)
- [x] PTL-26 Change a role or remove a member (fully designed)
- [x] PTL-27 Offboard a member (fully designed)
- [x] PTL-28 Groups and roles (fully designed)
- [x] PTL-29 Create workspace or project (fully designed)
- [x] PTL-30 Project access change (fully designed)
- [x] PTL-31 Move a project to another portal (fully designed)
- [x] PTL-32 Policies (fully designed)
- [x] PTL-33 App settings (org) (fully designed)
- [x] PTL-34 Team board config (fully designed)
- [x] PTL-35 AI Gateway and budgets (fully designed)
- [x] PTL-36 Catalog admin (fully designed)
- [x] PTL-37 Approvals queue (fully designed)
- [x] PTL-38 Device approval (fully designed)
- [x] PTL-39 Audit log (fully designed)
- [x] PTL-40 Organisation settings: SSO and SIEM (fully designed)
- [x] PTL-41 Federation settings (fully designed)
- [x] PTL-42 Access reviews (fully designed)
- [x] PTL-43 Joint runs across teams (fully designed)
- [x] PTL-44 Portal operator server page (fully designed)
- [x] PTL-45 Portal island view (fully designed)
- [x] PTL-46 Portal on a narrow pane (fully designed)
- [x] PTL-47 Workspace kit admin (fully designed)
- [x] PTL-48 Live updates in the Portal (fully designed)
- [x] PTL-49 Edit the org template (fully designed)
- [x] PTL-50 Org knowledge repository setup (fully designed)

### Settings (`settings.html`): 104 flows, 104 fully designed, 0 partly

#### Notifications, toasts, inbox and requests

- [x] NTF-08 Do Not Disturb and per-app mute (fully designed)

#### Voice, Island, menu bar and notch

- [x] VOI-08 Record a new talk shortcut (fully designed)
- [x] VOI-17 Keep Mini running in the background (fully designed)
- [x] VOI-18 Start Mini at login (fully designed)

#### Settings: general, appearance, quick style, privacy and system

- [x] SET-01 Open Settings and search (fully designed)
- [x] SET-02 General: start page, layout mode, my layout (fully designed)
- [x] SET-03 Quicklinks (fully designed)
- [x] SET-04 Hyper key and shortcuts (fully designed)
- [x] SET-05 Keyboard shortcuts sheet (fully designed)
- [x] SET-06 Appearance: theme and accent (fully designed)
- [x] SET-07 Density and text size (fully designed)
- [x] SET-08 Sidebar appearance (fully designed)
- [x] SET-09 Top bar and island appearance (fully designed)
- [x] SET-10 Look: Classic or Liquid Glass (fully designed)
- [x] SET-11 Theme packs (fully designed)
- [x] SET-12 Per-app looks (fully designed)
- [x] SET-13 Quick Style panel (fully designed)
- [x] SET-14 Quick Style: this app (fully designed)
- [x] SET-15 Quick Style: Auto rules (fully designed)
- [x] SET-16 Named Looks (fully designed)
- [x] SET-17 Quick Style on a narrow window (fully designed)
- [x] SET-18 Notifications settings (fully designed)
- [x] SET-19 Voice settings (fully designed)
- [x] SET-20 Privacy and data: protection status (fully designed)
- [x] SET-21 Passphrase and recovery key (fully designed)
- [x] SET-22 Retention (fully designed)
- [x] SET-23 Delete browsing data (fully designed)
- [x] SET-24 Export my data (fully designed)
- [x] SET-25 Backup and restore (fully designed)
- [x] SET-26 Auto-lock (fully designed)
- [x] SET-27 Presenting mode and widget audience (fully designed)
- [x] SET-28 Running services and tasks (fully designed)
- [x] SET-29 Diagnostics (fully designed)
- [x] SET-30 Verbose logs and log folder (fully designed)
- [x] SET-31 About and licences (fully designed)
- [x] SET-32 Developer mode (fully designed)
- [x] SET-33 Developer tools (fully designed)
- [x] SET-34 App settings of an app (fully designed)
- [x] SET-35 Settings under org policy (fully designed)
- [x] SET-37 Settings on a phone-width window (fully designed)
- [x] SET-38 Motion, transparency and contrast settings (fully designed)
- [x] SET-39 Run Mini headless and open in a browser (fully designed)
- [x] SET-40 Call an action from a terminal (fully designed)
- [x] SET-41 Read the log (fully designed)
- [x] SET-42 Try the demo org (fully designed)

#### Sync, continuity, Relay and remote environments

- [x] SYN-01 Mini Relay: choose a connection (fully designed)
- [x] SYN-02 Relay pairing with QR (fully designed)
- [x] SYN-03 Persistent link (fully designed)
- [x] SYN-04 Remembered devices (fully designed)
- [x] SYN-05 Relay sessions and diagnostics (fully designed)
- [x] SYN-06 Relay unavailable (fully designed)
- [x] SYN-07 Relay indicator (fully designed)
- [x] SYN-08 Add a remote environment (fully designed)
- [x] SYN-09 Switch environment and bind a window (fully designed)
- [x] SYN-10 Remote environment offline or errors (fully designed)
- [x] SYN-11 Follow host apps from a relay session (fully designed)
- [x] SYN-12 Personal sync across devices (fully designed)
- [x] SYN-13 Continue a task on another device (fully designed)
- [x] SYN-14 Pair a phone as a full host (mobile) (fully designed)
- [x] SYN-15 Phone routes a capability to a paired desktop (fully designed)
- [x] SYN-16 Org workspace runner (fully designed)
- [x] SYN-17 Hide, don't break on unsupported platform (fully designed)
- [x] SYN-18 Mobile touch shell (fully designed)

#### Updates of Mini itself and install

- [x] UPD-01 Download and verify an install (fully designed)
- [x] UPD-02 Command-line install and uninstall (fully designed)
- [x] UPD-03 Update Mini (manual today) (fully designed)
- [x] UPD-04 In-app update of the binary (fully designed)
- [x] UPD-05 Update available with org policy (fully designed)
- [x] UPD-06 Relaunch and restore after update (fully designed)
- [x] UPD-07 Data location and uninstall (fully designed)

#### Errors, offline, empty, crash, permission denied and policy-blocked states

- [x] STA-01 Empty app or list (fully designed)
- [x] STA-02 Page failed to open (fully designed)
- [x] STA-03 Page crashed twice (fully designed)
- [x] STA-04 Mini is offline (fully designed)
- [x] STA-05 Portal unreachable (fully designed)
- [x] STA-06 Older portal lacks a feature (fully designed)
- [x] STA-07 Permission denied for an action (fully designed)
- [x] STA-08 Blocked by org policy (fully designed)
- [x] STA-09 Capability not granted (fully designed)
- [x] STA-10 Host unreachable (fully designed)
- [x] STA-11 App crashed or failed to load (fully designed)
- [x] STA-12 Crash recovery on relaunch (fully designed)
- [x] STA-13 Page cannot be opened for this member (walkthrough) (fully designed)
- [x] STA-14 Load failed with retry (fully designed)
- [x] STA-15 Request denied by user (fully designed)
- [x] STA-16 Model not connected (fully designed)
- [x] STA-17 Storage full or write failed (fully designed)
- [x] STA-18 Rate limited (fully designed)
- [x] STA-19 Draft recovered (fully designed)
- [x] STA-20 Wrong platform or engine unavailable (fully designed)
- [x] STA-21 Sealed content while locked (fully designed)

#### Accessibility

- [x] A11Y-01 Keyboard-only through the shell (fully designed)
- [x] A11Y-02 Screen reader announcements (fully designed)
- [x] A11Y-03 Text size (fully designed)
- [x] A11Y-04 Reduced motion (fully designed)
- [x] A11Y-05 Reduced transparency and increased contrast (fully designed)
- [x] A11Y-06 Forced colors (fully designed)
- [x] A11Y-07 Sidebar and layout by keyboard (fully designed)
- [x] A11Y-08 Combobox patterns (fully designed)
- [x] A11Y-09 Diff and reading without colour (fully designed)
- [x] A11Y-10 Reader for screen readers (fully designed)
- [x] A11Y-11 Hit targets and touch (fully designed)
- [x] A11Y-12 Terminal scrollback for VoiceOver (fully designed)
- [x] A11Y-13 Voice as an input alternative (fully designed)
