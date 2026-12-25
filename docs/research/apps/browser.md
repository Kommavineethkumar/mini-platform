# Browser: maturity research

Scope: `apps/browser` (the Browser app) and `apps/browser-chromium` (the Chromium engine pack).
Researched 2026-11-07. Read-only: no code, config or test was changed, and the test suites were not run.
Priority: **P0** blocks daily use, or is a visible control that does nothing. **P1** expected by users of the category. **P2** delight.

## 1. Current state

### 1.1 Surface
- `apps/browser/manifest.json`: id `dev.mini.browser` 1.2.0. One view `main` (full-page or pane). Roles: `desktop` only.
- Actions: `browser.navigate.v1`, `browser.read.v1`, `browser.search.v1`, `browser.click.v1`, `browser.type.v1` (UI handler; they drive agent tabs), `browser.screenshot.v1` (returns `unsupported_role` on desktop), and worker actions `browser.tabs.list.v1`, `browser.history.search.v1`, `browser.bookmarks.list.v1`, `browser.bookmark.add.v1`, `browser.snooze.wake.v1`.
- `browser.page.transcript.v1` (the Agent reads the captions of the video in a tab as plain text; UI-handled, `sideEffect: none`, same tab rules, approval, Rooms wall and organisation policy as `browser.read.v1`; no key, setting or host allow-list; `crates/mini-caps` is unchanged). Input: `tabId`, `runId`, `language` (optional code: letters, digits and dashes only, else `invalid_input`). Output when read: `{ tabId, url, title, available: true, videoId?, language, auto, languages, durationSeconds?, text, truncated, coveredSeconds, injection, untrusted, notes? }`; `text` has a `[m:ss]` stamp every 30 seconds and is cut at a block edge; `untrusted.fields` is `["title","text"]`; machine-made captions are `auto: true`. Output when not: `{ tabId, url, title, available: false, reason: "not_a_video" | "no_captions" | "loading" | "unavailable", hint, injection, untrusted }` (the call does not fail). Only YouTube pages and same-origin `<video><track>` captions are read.
- `browser.search.v1` (the Agent searches the web in one step, with the search engine the person chose in Browser settings; no key, vault entry, setting or host allow-list; `crates/mini-caps` is unchanged). Input: `query` (required, cut to 300 characters after control and direction characters become one space), `limit` (1 to 10, default 8), and the same `newTab`, `tabId`, `runId` and `kinFrom` as `browser.navigate.v1`; the same tab rules, organisation policy, approval, Rooms wall and kin stamp apply. Output when `ok`: `{ ok, query, engine, results: [{ title, url, snippet }], count, tabId, url, title, injection, untrusted }`; `engine` is the engine's plain name, `url` is the results page the tab is on, and `untrusted.fields` is `["results"]` (every title, address and snippet is page data, scanned by the injection check). Output when not `ok`: `{ ok: false, reason: "blocked" | "no_results" | "unreadable", hint, query, engine, tabId, url, injection, untrusted }`; `hint` is fixed Mini text and the tab stays on the page so `browser.read.v1` can still read it. Redirect addresses of Google, DuckDuckGo and Bing are unwrapped, the engine's own links are left out, and a search counts as text sent to a site for Labs Stain.
- Intent `open.url` (http, https). Capabilities: `host.webview`, `shell.views`, `storage.kv`, `notify`, `vault`, `shell.sidebar`, `schedule`.
- Settings: `searchEngine`, `homePage`, `sleepAfterMinutes` (30), `blockThirdPartyCookies` (true), `tabStrip`, `askBeforeEngineSwitch`, `startWidgets` (true: show up to four Dashboard widgets in one row at the foot of the new tab page, never in a private tab; off hides the row and the Browser stops asking the Dashboard; the label reads "Show Dashboard widgets on new tabs"). When the Dashboard says it has widgets but none is fresh (`stale`), one quiet line in the row's place, "Open Dashboard to bring your widgets back here", opens the Dashboard instead; never in a private or agent tab.

- The new tab page (`src/ui/Pages.tsx` `StartPage`) has one place to start and one list. From the top: the search, the only raised thing on the page (`/` puts the caret in it); **New for you** (`src/ui/StartUpdates.tsx`), drawn only while there is news; one list with a tab for each kind of page that has any, the project's, Recent, Bookmarks, Read later and Recently closed, opened on the one looked at last (`browser.startPick`); a line for each live walkthrough that can be joined now; and the Dashboard row. A private tab shows Bookmarks alone, and an agent's tab none of the project, Read later, Recently closed, news or Dashboard.
- **New for you** takes its rows from `src/startUpdates.ts`. Whatever finds news calls `putStartUpdates("<its name>", rows)` with its whole list, and with an empty one when nothing is left; a row says the page, what is new in a few words and when, and has its own way to open and to clear it. The Browser itself puts pages back from Snooze there, and the watched pages that changed (`src/updatesView.ts`, the same news and the same "seen" as the sidebar and the Dashboard: `docs/design/page-updates.md`), and the team's news is the last row. Three rows, then "Show all". News that comes while the page is open waits behind "Show 1 update" under the search, so nothing moves under the pointer.

### 1.2 What works today

| Area | Behaviour | Where |
| --- | --- | --- |
| Tabs | open, close, activate, pin, group, move, sleep, snooze, private, agent tabs with a control state | `src/core/tabs.ts` (reducer), `src/core/types.ts` |
| Sleep | idle tabs sleep after the setting; click wakes them | `tabsToSleep` in `src/core/tabs.ts`; `sleepTab` in `src/pages.ts` |
| Snooze | Tonight, Tomorrow, Next week; a per-minute schedule wakes tabs even with the view closed | `src/core/snooze.ts`, `src/worker.ts` |
| Pages at a set time | A tab group's pages open by themselves at a time, loaded just before ([page-sets.md](../../design/page-sets.md)) | `src/core/pageSets.ts`, `src/pageSets.ts`, `src/ui/PageSetDialog.tsx` |
| A few pages ready to read | At a time the person sets, a few pages of Read later are chosen, each for a reason that is said, with their words on the device by then ([reading-ready.md](../../design/reading-ready.md)) | `src/core/laterReady.ts`, `src/laterReadyRun.ts`, `src/ui/LaterReady.tsx` |
| Omnibox | suggestions from open tabs, bookmarks, history, search; Enter opens, Alt+Enter opens beside, Cmd/Ctrl+Enter asks the Agent | `src/ui/Omnibox.tsx`, `src/core/suggest.ts` |
| Ask the Agent | opens the Agent panel with the page or article as params (a view open, not an intent) | `src/ui/Main.tsx` (`ask`) |
| Find | Cmd+F with count and next/previous | `src/pages.ts` (`findIn`), `src/ui/Main.tsx` |
| Zoom | Cmd+ / Cmd- / Cmd0, per tab | `src/pages.ts` (`setZoom`), `Tab.zoom` |
| Reader | article extraction from stripped HTML, text-size controls | `src/core/reader.ts`, `src/ui/Reader.tsx` |
| Bookmarks | folders, Cmd+D toggle, bookmarks page | `src/core/bookmarks.ts`, `src/ui/Pages.tsx` |
| History | 5,000-entry cap, search, per-entry delete, delete-all with confirm; agent visits tagged | `src/core/history.ts`, `clearHistory` in `src/state.ts` |
| Downloads | list of up to 30 with status; never stored for private tabs | `src/core/downloads.ts`, `src/ui/Downloads.tsx` |
| Engines | per-tab "Reopen in ...", site rules, ask-before-switch | `src/engines/registry.ts`, `src/engines/model.ts`, `src/ui/Main.tsx` |
| Sidebar | tab entries with duplicate, copy link, sleep, take over, resume, reopen, site rule, snooze actions | `src/sidebar.ts`, `src/core/sidebar.ts` |
| Share | "Share page..." sends a `share.url` intent | `src/core/share.ts` |
| Agent control | take over, resume, Stop (refuses agent actions for 60 s); Guard refuses password and payment fields | `src/agent.ts`, `src/core/scripts.ts` |
| Vault | fills a saved login into the page from a menu, bound to the site | `src/ui/Main.tsx` (`fill`) |
| Page ownership | one view places each page; others show "open in another view" | `src/core/ownership.ts`, `src/pages.ts` |
| Private tabs | separate storage key, never recorded, never read by the worker | `KV.private` in `src/core/types.ts` |

### 1.3 Gaps confirmed in code
- ~~No reopen-closed-tab stack.~~ Closed in 1.3.0 (G4).
- No numbered tab switching (Cmd+1 to 9) and no Ctrl+Tab cycling in `shortcut()`.
- No split view of two tabs inside the Browser. The "beside" action opens another view.
- No save-password offer. CONTRACT section 3 `vault` offers `list`, `fill` and `use` only.
- No print, PDF export, fullscreen or content blocking. (Inspect Element: closed in 1.3.0, G15.)
- ~~`blockThirdPartyCookies` is read and shown, but nothing applies it.~~ Closed in 1.3.0 (G1). Before: it It appears only in `src/state.ts`, `src/ui/Main.tsx` and `src/core/types.ts`, and CONTRACT section 3.1 `create` has no such option.
- ~~Permission and HTTP-auth prompts~~ Closed in 1.3.0 (G2). Before: the Browser handled `permission` and `authRequest` events and calls `permissionDecision` (`src/webview.ts`, `src/pages.ts` around line 606). The desktop does not emit those events yet: CR B6 is open, and CONTRACT section 3.1 lists no such events.
- `browser.screenshot.v1`: `screenshotAction` in `src/agent.ts` tries native capture only. Off-screen (Chromium) pages fall through to `unsupported_role`, although CONTRACT section 3.6 defines `capture` for off-screen pages. Native capture is missing from section 3.1 (CR B3a).
- The browser declares `roles: ["desktop"]`; the Chromium pack declares desktop and server.

### 1.4 Chromium engine pack (`apps/browser-chromium`)
- `manifest.json`: id `dev.mini.engine.chromium` 0.3.1, Chrome for Testing 159.0.8154.112, artifacts for mac-arm64, mac-x64, linux64 and win64 with pinned sha256 and size. `features`: extensions null, widevine false, devtools `cdp`, codecs vp9, av1, opus.
- `src/main.tsx` is a status and download view. `src/input.ts` converts DOM mouse, wheel, key and IME events into the contract's input shapes.
- Downloads are denied in phase 1 (CONTRACT section 3.6). No extensions.

### 1.5 Tests (not run for this research)
- `apps/browser`: about 283 cases in 22 files. Largest: `src/pages.test.ts` (422 lines), `src/pages.engines.test.ts` (321), `src/core/tabs.test.ts` (202), `src/sidebar.test.ts` (186).
- `apps/browser-chromium`: 7 cases in `test/input.test.ts`.

## 2. Mature references

| Product | What makes it feel mature | Source |
| --- | --- | --- |
| Dia (The Browser Company) | AI chat that draws on open tabs and connected tools; Profiles that keep logins and AI apart for work and personal use; Splits that remember layout; named groups for related tabs; toggles for ad and tracker blocking; memory on or off; end-to-end encrypted sync | [diabrowser.com](https://www.diabrowser.com/) |
| Zen | Workspaces that separate tabs by project; Compact Mode hides the tab bar; Split View to compare two tabs; Glance to switch quickly between most-used tabs | [zen-browser.app](https://zen-browser.app/) |
| Safari (macOS Tahoe) | Tab Groups that can be named and shared; Profiles with separate history, extensions and cookies; a per-site Privacy Report; iCloud Keychain passwords and passkeys across devices | [apple.com/safari](https://www.apple.com/safari/) |
| Aside (owner's target) | Cmd/Ctrl+E opens Ask Aside; Cmd/Ctrl+Shift+T reopens; Cmd/Ctrl+Shift+backslash splits; Cmd/Ctrl+S toggles the sidebar; selection and lasso actions (Summarize, Translate, Copy code, Search image) are on by default and editable; side-panel drafts stay with their page | [browser basics](https://docs.aside.com/help/browser-basics), [side panel](https://docs.aside.com/help/side-panel) |

What to copy:
- Keyboard-first. Every reference has keys for reopen, split, zoom, sidebar and ask.
- One keystroke to ask about the page (Aside, Dia).
- Profiles and per-project separation (Dia, Zen, Safari).
- Layout survives restarts (Dia splits, Zen workspaces).
- Blocking controls that the user can see per site (Dia, Safari Privacy Report).

## 3. Original Mini and Aside equivalents

| Feature | Original Mini (source) | Aside (docs) | Mini today |
| --- | --- | --- | --- |
| Reopen closed tab | Shift+Cmd+T; `RecentlyClosedTabStore.swift` (PARITY B1) | Cmd/Ctrl+Shift+T | done (1.3.0) |
| Tab switching | Ctrl+Tab, Shift+Cmd+[ and ], Cmd+1 to 9 (README shortcuts) | not documented | missing |
| Split view | Cmd+Shift+backslash, drag to an edge; restored after relaunch (`SplitRestoration.swift`) | Cmd/Ctrl+Shift+backslash | missing inside the view; shell panes partial |
| Sleep | 30 min idle sleep | not documented | done |
| Snooze | none | not documented | done (ahead of original) |
| Passwords | Keychain; Touch ID; save offer; per-item agent rule (B16) | hidden autofill; the agent triggers login without seeing the password; Always / While unlocked / Never | fill yes; save no; per-item rule no |
| Permissions | camera, mic and location prompts remembered per site (B15) | not documented | UI only; desktop not wired (CR B6) |
| Third-party cookies | WebKit default | not documented | shown, not applied |
| Downloads | WKDownload with progress, quarantine, staging; agent downloads into the task folder (B11) | not documented | list only; no name (CR B3d) |
| Ad and tracker blocking | WKContentRuleList, per-site toggle (B20) | not documented | missing |
| Reader | Shift+Cmd+R | not documented | Opt+Cmd+R |
| Picture in Picture, print, PDF | Ctrl+Cmd+P; Cmd+P; export PDF (B9, B22) | not documented | missing |
| Import | Chrome, Brave, Edge, Arc, Vivaldi, Firefox, Safari; passwords from CSV (B13) | not documented | missing |
| Data controls | time range and site (B17) | six time ranges and six data types (privacy help) | history only |
| Selection and lasso | right-click Ask, Summarize, Translate, Explain; lasso to Ask, OCR copy (B23) | Summarize and Translate; lasso Copy code and Search image | missing |
| Find | Cmd+F | not documented | done |
| Developer tools | Inspect Element; opt-in CDP subset (B19) | CLI, MCP, browser REPL (developers page) | Inspect element done (1.3.0); Agent storage view beside it (1.9.0, section 4.2) |
| Agent screenshots | page tools (26 tools, H4) | REPL with screenshots | unsupported on desktop |

Aside's developer surface sits outside the Browser UI, so only the agent-facing parts apply here.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | ~~Third-party cookie setting does nothing~~ Closed in 1.3.0 | A visible privacy control that is not applied | P0 | S | With the setting on, a cross-site iframe fixture cannot read or set cookies in the page's engine store (desktop test); off restores them | `host.webview` `create` needs `blockThirdPartyCookies` (CR PAR3); not in CONTRACT 3.1 **Done:** `setStorePolicy` for the personal and agent stores at start, on change and after an engine change; `create` also carries `thirdPartyCookies` (`src/pages.ts`, tests in `src/features.test.ts`). |
| G2 | ~~Permission and HTTP-auth prompts never appear~~ Closed in 1.3.0 | Sites get camera, mic and location with no prompt; HTTP-auth sign-in cannot be answered | P0 | M | A fixture calling `getUserMedia` shows the prompt once; "allow for this site" is remembered and not asked again | Desktop emits `permission` and `authRequest` and accepts `permissionDecision` and `authRespond` (CR B6, PAR3) **Done:** `permission`, `authRequest`, `dialog` and `fileChooser` events with `answerPermission`, `answerAuth`, `answerDialog` and `answerFileChooser`; sign-in offers vault logins and never stores a password; remembered answers are listed and revocable per permission in site info (`src/ui/Prompts.tsx`, `src/core/prompts.ts`). |
| G3 | ~~Agent-read page text is not flagged for injection~~ Closed in 1.3.0 | Pages can steer the Agent; Full mode would act on it | P0 | M | `browser.read.v1` returns `injection: {flagged, rules}`; a fixture with "ignore previous instructions" is flagged | Scanner ported from original `Guard.swift`; the Agent consumes the flag (agent file G1) **Done:** `browser.read.v1` and `browser.snapshot.v1` return `injection: {flagged, reasons[]}` and an `untrusted` envelope; 10 rules ported from `Guard.swift` in `src/core/injection.ts` (20 tests). The Agent should read `injection.flagged` and `untrusted.notice`. |
| G4 | ~~No reopen closed tab~~ Closed in 1.3.0 | Every reference has it; the original and Aside both do | P1 | S | Shift+Cmd+T reopens the last closed non-private tab with URL and group; the last 20 are kept in kv; private tabs never stored | none **Done:** Shift+Cmd+T and More menu; ring buffer of 20 in `KV.closed` with URL, title, group and scroll (`src/core/closed.ts`, `src/tabActions.ts`). |
| G5 | No tab cycling or numbered switching | Keyboard flow for heavy tab users | P1 | S | Ctrl+Tab cycles sidebar order; Cmd+1 to 9 selects tab n; both covered in a `shortcut()` test | none |
| G6 | No split view of two pages | Comparing pages is core to Zen, Dia, Aside and the original | P1 | M | Shift+Cmd+backslash shows two tabs side by side with a divider; layout survives relaunch | Two `host.webview` views with `setBounds` and `show` (CONTRACT 3.1), or a shell-level split (core: shell-frame) |
| G7 | Agent cannot screenshot pages | Agents verify visual results; original and Aside can | P1 | S-M | `browser.screenshot.v1` returns PNG on native and off-screen pages (fixture) | Native `capture` (CR B3a); off-screen `capture` already in CONTRACT 3.6 |
| G8 | Downloads show no name or open action; Chromium pack denies downloads | Downloads break when the Chromium engine is chosen | P1 | S | Downloads row shows the file name and "Show in folder" on the system engine; on the pack a clear "not supported in this engine" message | `download` events with `{url, name}` (CR B3d); engine phase 2 |
| G9 | No save-password offer | Users retype logins the vault could hold | P1 | M | After a sign-in form submit, a card offers "Save login" for that site; the item appears in vault list | Vault needs a `save` op (CONTRACT 3 vault has list, fill, use) |
| G10 | No selection or lasso actions on pages | Core interaction in Aside and the original (B23) | P1 | M | Selecting text shows Summarize, Translate and Ask; the choice opens the Agent with the selection attached; templates support `{text}` | Selection via `eval` works now; lasso needs capture (CR B3a) |
| G11 | ~~No visible agent pause or hand-back~~ Closed in 1.3.0 | Trust: the person sees and steers the Agent (original H8) | P1 | M | While an agent tab is driven, a bar shows Pause, Take over, Hand back, Stop; Pause stops the next browser action (test in `src/agent.test.ts`) | App-only; highlight overlay already in `src/core/scripts.ts` **Done:** Control bar with Pause, Take over, Stop and Hand back/Resume; every automation action checks control and Stop before calling any op; agent cursor, labelled highlight and frame via `overlay` (`src/ui/ControlBar.tsx`, `src/agentGuard.ts`, `src/overlay.ts`). |
| G12 | Browsing-data clearing is history-only | Expected privacy controls (Aside six ranges; original B17) | P1 | M | "Clear history" offers Last hour, Today, All, with a count before confirm | History: app-only (`clearHistory` predicate). Cookies and cache need a `data.clear` op (PARITY PAR10) |
| G13 | No ad or tracker blocking | Expected by Dia and the original | P1 | L | With blocking on, a fixture's known tracker request is blocked (network log); toggle per site | Desktop content rules; not in CONTRACT 3.1 |
| G14 | No browser import | Switching users lose bookmarks (original B13) | P1 | M | A Chromium `Bookmarks` file imports into folders; the dialog shows the count | `host.fs` read outside workspace roots (install review), or a host import op |
| G15 | ~~No inspector for page views~~ Closed in 1.3.0 | Developers debug pages (original B19) | P1 | S | Inspect Element opens the engine's inspector for the tab in dev builds | `devtools` option on `host.webview` (not in CONTRACT) **Done:** Inspect element in the More menu, sidebar and Alt+Cmd+I through `inspect`; hidden when `features.automation.inspect` is false (`src/pages.ts` `inspectTab`). |
| G16 | Find has no desktop count or index | Avoids an eval fallback | P2 | S | `find` returns `{found, count, index}` from the desktop | CR B3b |
| G17 | No print or PDF | Expected by the original (B22) | P2 | M | Cmd+P opens print for the page; "Save as PDF" writes a file in Downloads | New `print` op on `host.webview` |
| G18 | No picture in picture | Original B9 | P2 | M | Ctrl+Cmd+P floats the page's video | Desktop |
| G19 | Zoom is per tab only | Users expect per-site zoom | P2 | S | Zoom persists per host and applies on the next visit | none (kv map) |
| G20 | ~~Agent cannot organise tabs~~ Closed in 1.3.0 | Original `tab_groups` tool | P2 | S | `browser.tabs.group.v1` adds tabs to a named group | none **Done:** `browser.tabs.group.v1` lists tabs by title and host and files or ungroups them (`src/worker.ts`). |
| ~~G21~~ | ~~Omnibox has no background task~~ Shipped in 1.73.0: "Let Mini do it" in the address field, or Shift+Cmd+Return (4.3) | Original "Do it in the background" (Opt+Return) | P2 | S | Opt+Return starts `agent.ask.v1` headless; a toast says when done | Agent app (exists) |
| G22 | Multi-window | Original B5 | P2 | L | Drag a tab out to a new window; both windows restore | core: mini-desktop (decision) |
| G23 | Sidebar drag to group, reorder and split | Original B2 | P2 | M | Drag a tab onto another to group it | core: shell-frame |
| G24 | Chromium pack has no extensions or DRM | Limits the advanced engine | P2 | L | Decision only | CONTRACT 3.6; engine pack |

### 4.1 Page automation (Wave 7, Browser 1.3.0)
Closed gap rows above are struck through and say what shipped. The automation actions code against CONTRACT section 3.1.1 (`snapshot`, `input`, `console`, `network`, `overlay`, `inspect`, `setStorePolicy`, `answer*`).
- Actions (all `.v1`): `snapshot`, `click` (by `ref`), `fill`, `press`, `select`, `hover`, `scroll`, `wait_for` (text, text gone, ref, navigation, network idle; up to 120 s), `console`, `network`, `tabs.group`.
- Targets are refs. On `stale_ref` the Browser re-snapshots once and retries when the same role and name still exists exactly once (or in the same order among look-alikes); otherwise it returns `conflict` with fresh refs available.
- Agent actions run only on agent tabs unless the person said yes to using their own tabs for this run (asked once per run, 90 s to answer). The person's private tabs are never offered. A per-task Incognito tab is a private agent tab (`browser.navigate.v1` with `incognito`).
- `features.automation` from `GET /api/v1/engines` hides or refuses only what an engine explicitly reports as `false`.

### 4.2 Agent storage (Browser 1.9.0)
Added after this research; the rest of this page is as it was on 2026-11-07. A small key-value store an agent keeps per web site, the way a page keeps `localStorage`, shown in Mini's own **Agent storage** view because the prebuilt Chromium build has no room for a row of ours in its DevTools.
- What it is: one store per site (scheme, host, port), shared by every agent; `scope: "page"` narrows an entry to one path. Kept in the Browser's kv (`browser.agentStorage.<site>`), never in the page, so page scripts cannot see it. `src/agentStorage.ts`.
- Actions (all `.v1`, `handler: "ui"`): `browser.agent_storage.get` and `list` (side effect `none`), `set` and `remove` (`local`). Offered to outside agents, the Agent and the CLI like every other Browser action; they work only through a tab on the site (an agent tab, or the person's own with their yes), so the Agent's Room walls treat them as calls that pick the latest tab (`LATEST_TAB_ACTIONS` in `apps/agent/src/core/customs-panes.ts`). CONTRACT section 3.1.1 has the shapes.
- Limits: key up to 128 characters, value up to 64 KB of JSON, 512 KB per site. Concurrent writers do not lose entries (compare-and-swap on the site's key, three tries, then `conflict`).
- Private tabs: reads and writes are `forbidden`, and nothing in the Browser shows or counts agent storage while a private tab is in front (menus, Site information, the Labs X-ray).
- To see it: the page menu below Inspect Element, the toolbar menu, the command bar, Site information › Show, or ⌥⌘K (Ctrl+Alt+K). The view lists each entry with its scope, size, when it was saved and a preview, shows the room used, removes one entry, and clears a site after a confirmation. The Labs X-ray's "Kept on this device" block counts it as its own line (`agentStorageLine`).
- To clear it everywhere: Settings › Privacy and data › Delete browsing data › **Also delete agent storage** (host `POST data/clear-browsing {agentStorage: true}`, accepted only with all browsing history over all time, `crates/mini-host/src/dataapi.rs`).
- Not built: the Browser has no separate "clear this one site's data" action, so the per-site clear is the Agent storage view's own button.

### 4.3 Jobs from the address field (Browser 1.73.0)
Words that read as a job get a row "Let Mini do it: …" under the web search; Shift+Cmd+Return (Ctrl+Shift+Enter) does the same for any words. Plain Return keeps its meaning.

- **The run.** A job is `agent.ask.v1` with `triggerSource: "addressbar:<job>"` and nobody looking. The Agent's own guard gives it tabs of its own, and the person's mode, rules and approvals decide what it may do: nothing is loosened. It is found again in `agent.runs.list.v1`, followed with `agent.run.get.v1` and stopped with `agent.run.cancel.v1`. At most three at once.
- **While it runs.** A card under the page (`ui/Jobs.tsx`) says the step, leads to its tab, stops it, and says when it waits for the person's answer, which is given in its chat. The top band shows it from anywhere in Mini, without the words. The Browser is the one place that says all this: for a run the Browser itself started with that source, the Agent leaves the island and "Agent finished" out (`shownByBrowser` in `apps/agent/src/worker.ts`) and has the host hold a call that needs a yes for a second, not two minutes, so the card can say that it waits.
- **The answer.** `browser.jobs` (`KV.jobs`, per workspace, the last 50) keeps the words, the answer and up to five pages. A page is listed only when the job itself opened it, so an address a page or the model made up is never a link. The answer is drawn as plain text. Its tabs close, except one the person looks at, took over, pinned or grouped; a failed job leaves them.
- **Later.** More, then Answers (`mini://answers`), or "Answers" in Mini's search while the Browser is in front.
- **Private.** A private tab offers no job and the keys say why: a job's words and answer are kept, here and in the Agent's chats. An agent's tab offers none either.
- **For the next feature.** An answer brought back from one known page can be the same record and the same card.

## 5. Quick wins (each under a day)
1. ~~Reopen closed tab (G4)~~ Done in 1.3.0.
2. Tab cycling and numbered switching (G5): add Ctrl+Tab and Cmd+1 to 9 to `shortcut()`.
3. Cmd/Ctrl+E asks about the current page, reusing `ask()`. Aside uses the same key. Keep Cmd+Enter in the omnibox.
4. Shift+Cmd+D (duplicate) and Shift+Cmd+C (copy URL): the sidebar actions `duplicate` and `copyLink` already exist; bind keys.
5. Off-screen screenshot (G7, part): in `screenshotAction`, try `capture` for off-screen pages before throwing.
6. History clear by range (G12, part): add Last hour, Today, All on top of the existing predicate.
7. Per-site zoom (G19): store zoom by host in kv and apply it when a tab opens.
8. Cmd/Ctrl+Shift+E starts an empty Agent task (Aside binding), using the panel's `ask` path.

## 6. Open questions for the owner
1. Is the desktop work in CR B6 and PAR3 (permissions, auth, third-party cookies) in the next wave? Three P0 items depend on it.
2. Split view: inside the Browser (two native views) or as a shell pane feature?
3. Save-password: store new logins without a separate unlock, or require Touch ID or a master password?
4. Ad and tracker blocking: in v1? On which engines?
5. Import: which browsers first, and is reading another browser's profile folder acceptable under install review?
6. Agent visits: keep them in personal history (tagged), or exclude them as the original does (PARITY B10 / decision 9)?
7. Page automation: keep `eval`-based click and type (synthetic events), or add trusted native input per platform (PARITY decision 1)?
8. Chromium pack: keep as a developer preview, or offer it as an everyday engine without extensions or DRM?
