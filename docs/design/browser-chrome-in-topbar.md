# Browser chrome in the top band (PM review)

Status: built (phases 0 to 4, § 9). Decisions in § 8 were taken on 2026-11-17. The space tables in § 2 were estimates; § 9 has what Chrome measured. What was left out on purpose is listed in § 9.

## 0. The ask and the verdict

**Ask.** Move the Browser's own bar (back / forward / reload, URL field, page actions) out of the pane so the page gets more height, including when the sidebar is collapsed. Keep the top band calm, and keep the **Mini | Voice** island centred.

**Verdict.** Yes, with limits.

| Question | Answer |
|---|---|
| Can the band hold navigation + URL without crowding? | **Yes at 1100 px and wider**, if the URL shows as a compact *domain pill* that expands on focus (⌘L), and the page actions collapse into one menu. A full always-visible URL field does not fit beside the island. |
| Can the sidebar hold it instead? | **No, not on its own.** The full sidebar (252 px) can hold a URL field, but the rail (68 px), the hidden sidebar, the sheet (< 800 px) and the single-surface "Browser" layout mode have no room. Those are exactly the cases the ask names. |
| Recommendation | **Band for navigation and the URL. Sidebar stays the home of tabs** (it already is: the Browser publishes every tab through `shell.sidebar`). Do not build both for the same controls. |
| Page gain | Chrome above the page goes 86 px → 48 px (**−38 px**). With the in-pane tab strip showing (sidebar hidden, several panes) 118 px → 48 px (**−70 px**). At a 900 px window that is +4.5 % / +8 % page height. Real, not dramatic: the win is also that the page starts directly under one bar instead of two. |

## 1. What is there today

| Fact | Where |
|---|---|
| The band is 48 px, absolute over the plane. Panes start below it. | `ui/shell/src/styles.css` (`--band-h`, `.topband`, `.main`) |
| The Browser draws its own 38 px bar (`.br-bar`) inside the pane: Back, Forward, Reload, Omnibox, engine chip, agent pill, zoom chip, reader chip, reader button, bookmark, downloads, More. | `apps/browser/src/ui/Main.tsx:360-378`, `styles.css:12` |
| It adds a 32 px tab strip when the shell is not showing tabs (`shellSidebar === false`), several panes are open, or the view is not full-page. | `Main.tsx:343`, `TabStrip.tsx` |
| The band's right side already carries: pane-count buttons + layout picker, Controls, Agent button, plus optional widgets (≤ 3), Relay, collab pill, status items (≤ 4), the focused app's `topbar.actions` (≤ 5, ≤ 3 under 1100 px, 0 under 800 px). | `TopBand.tsx`, `topbarActionsModel.ts:7` |
| Mini and Voice sit in `.tb-center`, absolutely centred on the band. At rest the island is a small pill; it grows to `min(520px, 46vw)` with an activity; Voice takeover covers the middle and makes everything under it inert, keeping only the left corner (`keep`, ≤ ⅓ of the band). | `styles.css` `.tb-center`, `voice/geometry.ts` |
| When one view is alone, the band already takes over its name and controls and the pane drops its header ("zero redundancy"). Not active below 1000 px, in runtime windows, or in single-surface layout modes. | `store.ts` `soloPane`, `TopBand.tsx` |
| The Browser already puts New tab and Reader into the strip, and downloads into a status item. | `Main.tsx:130-136` |
| Sidebar modes: full (252) / rail (68, below 1100 px or collapsed) / hidden (< 800 px, toggled, or a single-surface layout mode). macOS adds an 80 px traffic-light inset when the full sidebar is not covering them. | `store.ts:134`, `styles.css:25` |

Precedents to reuse, not invent: `soloPane` (band takes over a lone view), `shell.sidebar` (app publishes data, shell draws, commands come back), the Island host (an app surface living in the band), AK17 `topbar.actions`.

## 2. Space budget (est.)

Item widths: icon button 28, gap 6, left inset 38 (+80 on macOS with rail/hidden sidebar). Island at rest ≈ 200 px wide centred (±100); with an activity up to 520 (±260). Right cluster today: ≈ 200 px minimum (pane buttons + picker + Controls + Agent), 300–380 px with a relay/collab/status item.

Browser items: nav 3 × 28 ≈ 90, URL pill 200–350, page actions 56–120.

| Window | Sidebar | Band width | Left room for nav + pill (island at rest) | Island with activity | Right room for page actions |
|---|---|---|---|---|---|
| 1440 | full | 1188 | ≈ 456 → pill ≈ 350 | ≈ 200 pill | ≈ 290 |
| 1280 | full | 1028 | ≈ 286 → pill ≈ 200 | ≈ 126 (icon + host only) | ≈ 215 |
| 1280 | rail, macOS | 1212 | ≈ 388 → pill ≈ 300 | ≈ 138 | ≈ 300 |
| 1100 | rail, macOS | 1032 | ≈ 208 → pill ≈ 120 | collides | ≈ 215 |
| 1280 | hidden, "Browser" layout mode | 1280 | ≈ 332 → pill ≈ 240 | ≈ 190 | ≈ 400 (no pane buttons, but the 190 px "Browser mode · Show workspace" chip) |
| < 1000 | any | n/a | band title/solo already off | n/a | **fall back to the in-pane bar** |

Reading: fine at 1280+ when the island is idle; tight at 1280 with the full sidebar once the island grows; not workable under ~1100. So the design must degrade, not just fit.

## 3. Options

| | A. Band (recommended) | B. Sidebar | C. Both | D. Auto-hide chrome |
|---|---|---|---|---|
| Works with rail / hidden sidebar | Yes | **No** | Needs two UIs | Yes |
| Works in "Browser" layout mode | Yes (needs work: `soloPane` is off there) | No sidebar | Band only | Yes |
| Band crowding | Managed by pill + overflow | None | Managed | None |
| Page gain | −38 / −70 px | −38 / −70 px, only when the sidebar is full | Same | Up to −86 px, at the cost of discoverability |
| Two panes open | Chrome only for the solo or focused Browser | Ambiguous: sidebar is window-wide | Worse | Per pane, fine |
| Build cost | M–L | M | L, plus permanent duplication | M, later |
| Industry precedent | Safari compact, Edge, Chrome | Arc | none | Arc compact, fullscreen modes |

D is a good later setting ("Chrome: always / auto-hide"), not a first step: it only hides what A has to build anyway.

## 4. Proposed design

Browser solo, sidebar in any state:

```
[☰] [‹][›][↻]  [🔒 github.com/mini… ]        ( Mini | Voice )        [★][⋯]   [▢▢▢ ⌄] [⋯] [agent]
 sidebar  nav   domain pill (grows on ⌘L)       centred, unchanged   page      pane     controls
```

1. **Left of the island:** sidebar toggle, then Back / Forward / Reload-Stop, then the URL **domain pill** (lock, host, private/agent tint). Click or ⌘L expands it into a full field in a floating panel (about 560 px, over the island, Spotlight style); Esc or Enter closes it. Suggestions appear in that panel. The band never has to hold a full URL.
2. **Right of the island, before the layout buttons:** Bookmark and one **⋯ page menu**. Reader, Downloads, Zoom, Engine, Find, Share and the rest move into it. Chips appear only when they have something to say: zoom ≠ 100 %, agent is driving, engine is not the default, a download is running.
3. **Tabs:** unchanged in the sidebar (full list, rail icons). When the sidebar is hidden, the 32 px strip is replaced by a **tab-count chip** that opens a tab list (reuses the same `shell.sidebar` entries and commands). ⌘T and the palette already work.
4. **Stays in the pane:** find bar, agent control bar, permission and auth prompts, notes, load progress. They are contextual and short-lived, so they cost nothing at rest. Load progress becomes the hairline under the band.
5. **Priority order when space runs out** (drop from the right end): zoom/engine chips → page menu merges bookmark → pill shrinks to favicon + host → nav keeps Back/Reload, Forward into the pill's menu. The band always keeps at least 120 px of window-drag space.
6. **Fallbacks, no regression:** below 720 px or on a coarse pointer (§ 4b), in popped runtime windows, standalone, and on a host that does not offer the new capability, the in-pane bar renders exactly as today.
7. **Voice:** while Voice owns the band the chrome is inert (existing behaviour for everything under the island app). Optional: keep nav + pill inside the `keep` corner when it fits.

How it is built: two bridge messages and a set of commands, no new host capability. The Browser posts `toolbar.state` (URL, security, back / forward / loading, items, the "more" menu entries, tab count; validated in `state/bridgeMsg.ts`, one definition in `sdk/types/toolbar.ts`). The shell draws the band controls (`frame/BrowserBand.tsx`) and sends the app `command`s named `toolbar.*`: `toolbar.item {id, anchor}` for every press, `toolbar.suggest {text}` and `toolbar.commit {text, row, alt, meta}` for the address field, and `toolbar.hosted {on, tabs}` to say whether the app's own bar and tab strip step aside. `toolbar.omnibox` (app to shell) routes ⌘L into the band. An app can also say what Reload is on its page (`reload`: its own command id, label, tooltip and dot, as the Browser's Look again does); the band then draws that in Reload's place and sends the app's id, with Option-click still a plain `reload`. It can also say what changed on the page since the person last looked (`changes`: its own command id, the sentence, a count of 1 to 9999, and `open` while its panel is open, as the Browser's Look again chip does); the band draws a chip with the count by the address pill, the sentence as its name and tooltip, and a press sends the app's id. None of these ids may be back, forward, reload or stop, and a malformed field is dropped. Nothing is stored on the host except the person's choices (`toolbar.items.<appId>`, `toolbar.multipane`), as core settings like AK17. A suggestion row can start a search of one site (`scope: {id, name, text?, tab?}`, the Browser's "Search Wikipedia"): picking it, or Tab when it says `tab`, opens nothing; the field shows the name, sends `scope: id` with `toolbar.suggest` and `toolbar.commit` from then on, and Backspace at the start ends it. A Tab pressed before the rows for the text came back waits for them. Pop-ups the app already owned (site information, downloads, reader settings, engine options) still open in the app, hung from the button's position in the band; the shell draws only the "more" menu, the tab list, the address field and the Customize dialog. An old shell never sends `toolbar.hosted`, an old app never publishes a state, so each side falls back to today's bar.

A third message, `toolbar.page`, says who gets the keyboard when something over the page closes: `focus` the page, `button` the band button that a key had pressed, `shown` a page that just came up, only when no control has the keyboard. `leave` goes the other way: the Browser opens its page menu over a native page, so the shell takes the keyboard from the page and gives it to the Browser. The shell decides (`frame/pageBack.ts`): it waits until the page is on screen, and does nothing once the person has pressed something else or is in a field.

## 5. Risks

| Risk | Mitigation |
|---|---|
| Band overflow at 1100–1280 with a busy right side (relay, collab, status items) | Priority rules in § 4.5; Phase 0 measures real widths first; narrow tiers in § 4b |
| Window drag area shrinks (band is the drag region) | Keep ≥ 120 px drag space; double-click to zoom; the domain pill is `nodrag` only on its box |
| Omnibox dropdown over a native webview | Use the shell's overlay occlusion; test with a live page, not just the web preview |
| ⌘L and other shortcuts while the native page has focus | Route through the existing `command` event; add to `Main.shortcuts.test.ts` equivalents on the shell side |
| Multi-pane: two Browser panes, one band; page resizing on focus change | Stable-size rule in § 4a-2, behind a setting; fallback is solo-only |
| "Browser" layout mode has no `soloPane` | Treat `layoutMode === "browser"` as a solo case explicitly; it is the best showcase for the page-height goal |
| Two code paths (band and in-pane) to keep alive | One shared model for the state/commands; the in-pane bar is the fallback, not a fork |
| Touch / coarse pointer (44 px targets, 3 × 44 for nav) | Keep the in-pane bar below 720 px and for coarse pointers in the first release (§ 4b) |
| Existing tests pin both surfaces (`titlebar`, `topbarWidgets`, Browser `Main`/`ControlBar`/`TabStrip`) | Update alongside; add band-budget tests (pure model, widths in, visible items out) |

## 6. Plan

| Phase | Scope | Size |
|---|---|---|
| 0. Prove it | Prototype the band row in `pages/LayoutLab.tsx` with static chrome; measure real widths at 800 / 1000 / 1100 / 1280 / 1440 × full / rail / hidden with `frame/density.browser.mjs`; try the multi-pane rule (§ 4a-2) with two Browser panes and an Agent pane; confirm drag space and island growth. Go / no-go on the pill and on the multi-pane rule. | S |
| 1. Contract + band (solo) | `toolbar.state` message + `toolbar.*` commands; band component for nav, domain pill, page menu; `browserChromeMode()` width model; hide `.br-bar` when the host supports it and the Browser is solo or in "Browser" layout mode; fallbacks | M |
| 2. Omnibox in the shell | ⌘L expand, suggestions over `toolbar.suggest`, private/agent styling, occlusion, keyboard routing | M |
| 3. Items, overflow, tabs | Configurable items (`toolbar.items.browser`, Customize dialog, Reset), priority collapse with tests, tab-count chip replacing the strip, load hairline, contextual chips | M |
| 4. Multi-pane + narrow | Focused-Browser chrome with the stable-size rule behind a setting; 800 – 999 px tier; then the < 720 px / touch address sheet | M |
| 5. Later | Auto-hide chrome setting; keep nav + pill inside the Voice `keep` corner | S each |

## 7. Success measures

- Chrome above the page: 86 → 48 px (118 → 48 with the strip case).
- No band overflow or overlap with the island across 1100 / 1280 / 1440 × full / rail / hidden, island at rest and with an activity (automated pure-model test + one live check).
- Typing a URL takes ⌘L, type, Enter: no mouse, no extra step compared with today.
- Window stays draggable: ≥ 120 px of drag space at every tested width.
- **The address is as wide as what it shows (L1).** At rest the address control (`.bb-pill.snug`) is content-wide: lock, host, rule, title and chips, up to the room the band measured (`max-width`, also written as `--bb-pill-max`, so it still truncates in a narrow strip). A blank tab keeps a floor of 220 px (or the room the band measured, if less) so "Search or type an address" stays easy to hit; an icon-only address has no text to protect, so it gets no floor and stays the width of its icon. Everything between it and the right-hand group is bare strip: a press there posts `startDrag`, a double press posts `titleDoubleClick`, and the pointer stays an arrow. A press on the address text, a button or a chip, or while the address is open, posts neither. The row height does not change (the address press area reaches 8 px above and below through an out-of-flow `::after`). Only the top band asks for this (`<BandLeft snug />` in `TopBand.tsx`). A theme frame's field, whether it draws the whole left group or the nav and address parts separately, keeps a fixed inline width and its own frame CSS (`wall.css`, `frames.css`).
- Voice, Relay, status items and `topbar.actions` unchanged in position and behaviour.
- Shells without `toolbar.*` and apps without `toolbar.state` look identical to today.

## 8. Decisions (recorded)

| # | Decision | Consequence |
|---|---|---|
| 1 | **Domain pill** that expands on click / ⌘L. | As § 4.1. No full-URL mode. |
| 2 | **Both**: solo Browser and "Browser" layout mode, *and* the focused Browser in a multi-pane layout. | See § 4a-2: the multi-pane case needs a rule that avoids the page resizing on every focus change. Built after solo, behind a flag. |
| 3 | **Tab-count chip** with a list when the sidebar is hidden (replaces the 32 px strip). | As § 4.3. |
| 4 | **Page actions are configurable**, not a fixed set. | See § 4a-1: same show / hide / reorder / reset model as AK17, one extra setting. |
| 5 | **Under 1000 px: acceptable for now, but handle it properly.** | See § 4b: a tiered plan; the in-pane bar remains only for phone-width and coarse-pointer cases in the first release. |

## 4a. What decisions 2 and 4 change

**1. Configurable page actions (decision 4).** The right-hand group is a list of items the person can show in the band, keep in ⋯, or hide, and reorder. Defaults: Bookmark in the band; Reader, Downloads, Zoom, Engine, Find, Share in ⋯. Contextual chips (zoom ≠ 100 %, agent driving, non-default engine, running download) are an item property, "show only when active", so a person can also pin one permanently or keep it out of the band. Storage and UI reuse AK17: a core setting `toolbar.items.<appId>` (survives reinstall), and the existing "Customize…" dialog pattern (`TopbarActions.tsx` `Customize`) reached from the ⋯ menu, with "Reset to default". The Browser declares the item list as data (id, title, icon, default placement, `activeOnly`), the shell draws it, so another app with a toolbar can use the same mechanism later. The band's capacity rules (§ 4.5) cap how many pinned items actually fit; the rest fall into ⋯ with a note in the dialog ("fits N at this width"), as AK17 does with `stripCapacity`.

**2. Focused Browser in a multi-pane layout (decision 2).** Risk: if the Browser pane gives up its 38 px bar only while it has focus, the native page resizes by 38 px every time focus moves between panes. That is slow for a native webview and visually jumpy. Proposed rule:

- The band shows chrome for the **focused Browser pane**. When focus is on a non-Browser pane, the band keeps showing the **last focused Browser's** chrome, dimmed, and clicking it refocuses that pane. Browser panes therefore never regain their in-pane bar once the band has taken over, so the page size is stable.
- A second Browser pane beside the first keeps its normal in-pane bar (as built: no slim variant). The band follows whichever Browser has focus; when focus moves between two Browser panes, the one that gives the band up gets its bar back and the one that takes it drops its own.
- Phase 0 tests this with two Browser panes and an Agent pane. If it feels wrong, fall back to: band chrome only when solo, multi-pane Browsers keep today's bar. That is a one-flag change, which is why this ships behind a setting first.

## 4b. Windows under 1000 px (decision 5)

Today three things cut in at different widths: the band title hides at 1000 (`BAND_TITLE_HIDDEN_AT`, and `soloPane` turns off with it), only one pane is possible below 1100 (`maxPanesFor`), the layout buttons hide at 720, and the sidebar is a sheet below 800. The proposal separates them: Browser chrome gets **its own width model** (pure function of window width, `maxPanes`, pointer type, sidebar mode), not `soloPane`.

| Window | What the band shows | What changes |
|---|---|---|
| ≥ 1100 | Full design (§ 4) | none |
| 1000 – 1099 | Full design, pane-count buttons hidden | Below 1100 only one pane exists, so those buttons are all disabled; hiding them frees about 118 px. Applies from 1099 down, so the 1100 row of § 2 fits. |
| 800 – 999 | Sidebar toggle, Back, Reload, domain pill (host only), ⋯, tab chip, island, Controls, Agent | Forward moves into the pill's menu; Bookmark and pinned items move into ⋯; Browser chrome no longer depends on the band title being visible |
| 720 – 799 | Same, pill shrinks to favicon + host and may be truncated | Sidebar is a sheet; tab chip is the way to switch tabs |
| < 720, or coarse pointer | **In-pane bar stays** (first release) | 44 px touch targets (`--hit`) mean three nav buttons alone take 132 px; the band cannot hold them beside the island. Revisit in Phase 4 with a one-button pill that opens a full-width address sheet. |

Work this adds: a `browserChromeMode()` model with tests (width, maxPanes, pointer, layout mode in; which items show, which go to ⋯ out), and a change so the shell does not use `soloPane` to decide Browser chrome. The existing `zeroRedundancy.ui.test.ts` pins the 1000 px behaviour for the band title only, so it should not need to change.

## 9. As built (2026-11-17)

**Phases.**

| Phase | Result |
|---|---|
| 0. Prove it | `ui/shell/src/frame/browserBand.browser.mjs` renders the real shell frame in Chrome (no host needed; page in `ui/shell/lab/band/`) and checks 40 cases: 8 widths (700 to 1440) × full / rail / hidden sidebar, plus rail and hidden with the macOS traffic-light inset. Run from `ui/shell`: `node ../../apps/editor/test/run-browser.mjs src/frame/browserBand.browser.mjs` (or `node ui/shell/src/frame/browserBand.browser.mjs` from the repository root; `CHROME_PATH` picks the Chrome, `BAND_SHOTS=dir` saves a strip per case). It passes. The script starts a fresh Chrome whenever the current one is over 15 s old or has gone, and runs a case once more if Chrome died under it, because macOS can kill a headless Chrome about 30 s after launch; a failed check still fails at once. |
| 1. Contract + band | `sdk/types/toolbar.ts` (types, validation, placement, tiers, fitting, band owner), `state/toolbar.ts`, `frame/BrowserBand.tsx`, `frame/browserBand.css`, `TopBand.tsx`; Browser: `core/toolbar.ts`, `ui/Main.tsx`. |
| 2. Address field in the shell | Pill → floating field that grows out of the pill, suggestions over `toolbar.suggest`, Tab completes, ⌘↵ / ⌥↵ as before, Escape gives the page the keyboard back, ⌘L routed from the app. The Enter and commit rules are one function for both fields (`core/omnibox.ts`). The shell holds occlusion while the field is open. |
| 3. Items, overflow, tabs | Page items from the app's catalog, placed Top bar / Menu / Hidden and ordered by the person (Customize dialog, Reset), contextual chips (zoom off 100 %, reader once ready), a dot on Downloads, tab-count chip with a tab list when the sidebar is not full, priority fitting into More. The in-pane tab strip steps aside while the band carries the bar. |
| 4. Multi-pane and narrow | Band follows the focused Browser and keeps the last one while focus is elsewhere (setting `toolbar.multipane`, default on, in Customize). Tiers: full from 1000 px, compact 800 to 999 (Forward in More), tight 720 to 799 (items in More), off below 720 px or with a coarse pointer. |

**Measured in Chrome** (island at rest, one Browser pane): nothing touches the island at any case; the room left to drag the window by is never under 100 px (1100 px with the full sidebar is the tightest, about 180 px). The island at rest is about 70 px wide, much less than the 200 px assumed in § 2, so the real numbers are better than the estimates there. At 1280 px with the full sidebar the pill is 315 px (estimated 200), at 1440 px it reaches its 380 px limit. The band keeps 28 px free each side of the island.

**Changes from the proposal.**

- Pane controls: with one view alone on the stage, its Pop out and View options buttons used to sit in the band, which made three "⋯" buttons. They now live at the bottom of the band's More menu ("Open in new window", "Open beside", "View options…"). With several panes each pane keeps its own header.
- The Browser's own top-bar strip (New tab, Reader) is not drawn while the band carries its bar: both are in More.
- Items carry a steady `name` for the Customize list, since their `title` changes with state ("Remove bookmark").
- Forward is its own button only from 1000 px up; below that it is the first row of More.

**Not built, on purpose.**

- **Below 720 px and touch.** The in-pane bar stays. At that width the band has about 180 px beside the island and three 44 px targets alone take 132 px; a one-button address sheet would also move Back, Forward and Reload into a menu, which needs checking on a real device. Revisit with one.
- **Auto-hide chrome and keeping navigation visible during Voice** (phase 5, "later").
- **Pop-ups drawn by the shell.** Site information, downloads, reader settings and engine options still open inside the app's frame, under the button. If one ever needs to float over the island or the sidebar, it would have to move into the shell.

**Checks.** Shell 1716 tests, Browser 896 tests, both typecheck; new tests: `state/toolbarModel.test.ts` (contract, choices, tiers, fitting, ownership), `frame/browserBand.ui.test.ts` (band behaviour with the real frame), Browser `core/toolbar.test.ts` and `ui/Main.toolbar.test.ts`. The Chrome script above is not part of `pnpm test`, like `density.browser.mjs`.

### Native click-away smoke test

Use a known matching signed Mini build in a separate macOS login or on a
disposable Mac for the visible Personal WebKit check. A scratch `--profile`
separates Mini Host state but does not, by itself, isolate WebKit website data
for the shell or Personal browser. A Private-tab result is supplementary, not
a substitute for Personal. Do not close or replace a running Mini, or use
`run-demo.sh` for this check. If an isolated session and matching build are
unavailable, leave native verification pending. From the source checkout,
serve the fixture only on
loopback: `python3 -m http.server 8765 --bind 127.0.0.1 --directory tools/e2e/fixtures`.
Open `http://127.0.0.1:8765/native-address-focus.html` in that test instance.

1. With the test Mini window already active, identify the address field being
   tested (hosted top bar or Browser pane). Open it and type a draft; do not submit.
2. Physically click **Page input** once outside the address panel with a mouse or
   trackpad. Type `k` once on the physical keyboard, without activating a
   different app between the click and the key.
3. The address panel loses focus, the page reports **Page received one click,
   then k.**, the field contains `k`, and the URL stays on the fixture.
   The page only reports success after trusted text input, not on keydown alone.
   An extra click or key invalidates the check. Record the build, macOS
   version, the engine actually rendering the fixture page, the address field,
   and the result. Reload before testing the other bar.

An inactive-window click is a separate case. A hidden desktop window, scripted
DOM event, or external browser run is not evidence for this native journey.
Do not inject input or force focus, including through
[Mini's native input helper](../../crates/mini-desktop/src/auto_mac_ui.rs).
The helper can focus the target before delivering input, so even a trusted
input event does not prove that the physical click routed the next key.

To check the fixture itself, not Mini, run
`CHROME=/path/to/chrome node tools/e2e/native-address-focus-fixture.e2e.mjs`.
If Playwright Chromium is already installed, you can omit `CHROME`.

## 10. The address field inside the card (2026-12-13, decision D83)

- **At rest** the field is plain text on the strip: the host, a 1 px rule, then the page's title in muted ink (the title is cut first, and only shown from 220 px). There is no fill on hover: the pointer becomes a text cursor and the title goes to full ink. It gains a fill only while open; keyboard focus shows an outline.
- **Lock:** shown only as a not-secure warning. Secure pages, built-in pages and blank tabs show no lock; a blank tab keeps its search mark and a private tab its eye mark.
- **Icons:** Back, Forward, Reload or Stop, page items, More and the band's own buttons draw at 18 px in a 28 px hit area. Every icon rests in `--card-ink-muted` and goes to `--card-ink` on hover or while it is the active one. Disabled controls use the shared opacity.
- **Contract:** `toolbar.state` may carry `title` (page title, up to 200 characters) and `color` (the page's own colour: hex or `rgb()`/`hsl()`, up to 64 characters; anything else is dropped). The Browser sends `title`; `color` is filled in the next step.
- **Unchanged:** every geometry rule in § 4a and § 4b (drag room, collapse widths, island clearance) still holds.
