# Parity plan: everything in the original Mini and in Aside

Written 2026-11-07. Owner decision (2026-11-07): build every feature of the original Mini and of the Aside browser. The "decide" items in [PARITY.md § 7](PARITY.md) are therefore resolved toward building, except where a feature is impossible or needs something the owner does not have: no Apple Developer account, no Windows signing certificate, and no provider approval for subscription sign-in. Those rows are marked **blocked** (§ 3) and no workaround is planned for them.

This file is the plan. [PARITY.md](PARITY.md) stays the audit of the original (IDs B/H/P/T/V/S/G/C/O/Y/F/R/X and PAR1-15 keep their meaning). Rows here add Aside-only features under the same prefixes (new numbers) and a few new prefixes (DC, PW, CU, EX, E, Z).

## 0. How to read this

| Term | Meaning |
| --- | --- |
| Src | M original Mini, A Aside, M+A both |
| Status | `done` / `partial` / `missing` / `n.a.` with evidence (a path that was opened or grepped on 2026-11-07). `n.a.` = Aside commercial/cloud service or not shipped by either product |
| Engines | `mac` = WKWebView, `lin` = WebKitGTK, `win` = WebView2, `cr` = Chromium pack (CDP, off-screen frames), `app` = engine-neutral app or shell code |
| Size | S ≤ 2 days, M ≤ 2 weeks, L ≤ 6 weeks, XL > 6 weeks (split into lanes or waves); one agent |
| Blocked | `BL#` codes in § 3 |

**Method.** The original side comes from `orig-mini/README.md`, `ASIDE_PARITY.md`, `specs/` and PARITY.md § 2 (which cites Sources paths). The Aside side comes from its public help pages and changelogs read on 2026-11-07: [tasks](https://docs.aside.com/help/tasks), [side panel](https://docs.aside.com/help/side-panel), [browser basics](https://docs.aside.com/help/browser-basics), [Ultrabrowse](https://docs.aside.com/help/ultrabrowse), [routines](https://docs.aside.com/help/automation), [memory](https://docs.aside.com/help/memory), [password manager](https://docs.aside.com/help/password-manager), [privacy](https://docs.aside.com/help/privacy), [agent permissions](https://docs.aside.com/help/security), [AI providers](https://docs.aside.com/help/ai), [devices and sync](https://docs.aside.com/help/devices), [developers](https://docs.aside.com/help/developers), [get started](https://docs.aside.com/help/get-started), [components changelog](https://docs.aside.com/changelog/components) (latest entry Nov 1 2026) and [browser changelog](https://docs.aside.com/changelog/native) (entries undated). Pages say nothing about vertical tabs, extensions API, profiles internals or Safe Browsing details, so those rows follow the changelog wording only. No signed-in Aside account was used.

**Verification.** PARITY.md statuses were audited the same day. For this plan I re-grepped `apps/`, `crates/`, `ui/shell`, `.github/`, `packaging/` for: webview ops and events, permission handling, snapshot/input ops, memory, skills, injection guard, policy readers, MCP client, palette extras, terminal search/OSC 133, TOTP/passkeys, clipboard cap, reopen-closed, importers, watchers, concurrency, update/signing, content blocking, start page, shortcuts. Corrections to PARITY.md found while doing so:

* **B5** is `partial`, not `missing`: the desktop opens native pop-out windows for app views (`crates/mini-desktop/src/native.rs` `open_window`, `ui/shell/src/frame/PopWindow.tsx`, CR W1-W3).
* **R1/R4** moved: `.github/workflows/release.yml` and `packaging/{macos,windows,linux}` now exist and sign when secrets are present (Wave 6 lane, in progress). Nothing is signed today because no certificate exists.
* **B16 / TOTP**: the vault stores a `totpSecret` (`crates/mini-caps/src/vault.rs`) but nothing generates or fills codes.
* **B26**: a Browser start page exists (`apps/browser/src/ui/Pages.tsx` `StartPage`).
* PARITY.md § 7 cites "PAR6" for the MCP client and "PAR13" for concurrent runs; the correct IDs are PAR7 and PAR14. § 7 now says so.

---

## 1. Feature inventory

Columns: ID, feature, Src, status with evidence, cross-platform approach, size, dependencies, blocked-by. Rows that PARITY.md marked done with only polish gaps stay `done`; the gap gets its own row (suffix b, c). PARITY.md IDs that were merged or split:

| PARITY ID | Here |
| --- | --- |
| B14 / B16 / B17 | EX1-EX8 / PW1-PW12 / DC1-DC3 |
| H4 / H23 | H4a-H4e / CU1-CU5 |
| S4 / S6 | S4a-S4f / S6a-S6d |
| F2, F4 | folded into F1 (measured headless, done) |
| F5, F6 | folded into F7 (needs H4a and a window) |
| X4 / X5 / X7 | H38 / H11 / Y3 |

### 1.1 Browser

B14 (extensions) is split into EX1-EX8 (§ 1.9); B16 (passwords) into PW1-PW12 (§ 1.6); B17 (data controls) into DC1-DC3 (§ 1.2). Aside: [browser basics](https://docs.aside.com/help/browser-basics), [browser changelog](https://docs.aside.com/changelog/native).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B1 | Tabs: lazy pages, pinned, restore, background open, idle sleep | M+A | done: `apps/browser/src/core/tabs.ts`, `pages.ts` `sleepTab` | app state; page is native (mac/lin/win) or frames (cr) | – | – | – |
| B1b | Reopen closed tab (⇧⌘T) | M+A | missing: `reopenTab` in `pages.ts` only switches engine | ring buffer in kv (url, title, group, scroll) | S | B1 | – |
| B2 | Sidebar drag and drop: group, pin, split, move window | M | partial: `apps/browser/src/sidebar.ts`, `ui/shell/src/frame/Sidebar.tsx` (layouts, nesting; no DnD) | shell HTML5 DnD; cross-window drop uses B5 | M | B4, B5 | – |
| B3 | Tab groups: name, colour, fold, rename in place | M+A | done: `core/types.ts` `Group`, `core/sidebar.ts` | app | – | – | – |
| B3b | Tidy/organize tabs with the agent (custom grouping prompt, group icons) | M+A | missing: no group action in `apps/browser/manifest.json` | action `browser.tabs.group.v1`, titles and hosts only; icon per group | S | H4a | – |
| B4 | Split view: drag to edge, resize, swap, restore | M+A | partial: `ui/shell/src/frame/Panes.tsx` (two views side by side, no in-view split) | two child pages in one view: native views (mac/lin/win), two canvases (cr) | M | – | – |
| B5 | Multiple windows: tab drag-out, merge, restore all | M | partial: `crates/mini-desktop/src/native.rs` `open_window` (pop-outs of app views); no tab move or restore | desktop op re-parents a page between windows; window set saved in kv | L | B2 | – |
| B6 | Omnibox: suggestions from tabs, bookmarks, history | M+A | done: `apps/browser/src/ui/Omnibox.tsx`, `core/suggest.ts` | app | – | – | – |
| B6b | Omnibox: chat suggestions, Ask AI mode, "do it in the background" (⌥↩), ^N/^P | M+A | missing | app + `agent.ask.v1` background run | S | H3 | – |
| B7 | Reader mode | M | done: `core/reader.ts`, `ui/Reader.tsx` | app (script on page text) | – | – | – |
| B8 | Find in page | M | done: `find` in `crates/mini-desktop/src/ops.rs` | native find (mac/lin/win), script (cr) | – | – | – |
| B9 | Picture in Picture; div pop-out | M+A | missing | mac: WKWebView video PiP (verify 13-15); win: WebView2 PiP; lin: none, use cr Document PiP; div pop-out cr only | M | – | – |
| B10 | History: 90 days, own tabs only, agent search | M | done: `core/history.ts` (5000 cap, agent visits tagged) | app | – (gap in Y5) | – | – |
| B11 | Downloads: progress, staging, resume, quarantine/MOTW, agent task folder | M+A | partial: `native.rs` `confine_download`, `core/downloads.ts` | mac quarantine xattr; win Zone.Identifier stream; lin none; resume via Range; op arg `dir` for task folder | M | H16 | – |
| B12 | Bookmarks: folders, ⌘D, in suggestions | M+A | done: `core/bookmarks.ts` | app | – | – | – |
| B13 | Import from Chrome, Edge, Brave, Arc, Vivaldi, Helium, Firefox, Safari (folder or exported ZIP) | M+A | missing | per-OS profile discovery; copy SQLite read-only; Chromium cookies decrypt only where the OS key is reachable (mac Keychain, win DPAPI; Chrome app-bound encryption blocks newer cookies), Firefox cookies plain; Safari needs Full Disk Access or Aside-style ZIP | M | PW6 | – |
| B15 | Site permissions (camera, mic, location, notifications) remembered per site | M+A | partial: UI `apps/browser/src/ui/Prompts.tsx`, `core/prompts.ts`; no desktop event (grep `crates/mini-desktop/src` finds none) | mac WKUIDelegate media capture/geolocation; lin WebKitGTK `permission-request`; win `PermissionRequested`; cr CDP `Browser.setPermission` | M | PAR3 | – |
| B15b | HTTP auth prompt | M | missing (same cause) | mac `didReceive challenge`; lin `authenticate`; win `BasicAuthenticationRequested`; cr `Fetch.authRequired` | S | PAR3 | – |
| B18 | Pop-ups in tab; Mini Popup quick chat over any app (global shortcut) | M+A | partial: `newWindow` to tab (`native.rs`); quick chat missing | small always-on-top window showing the Agent `panel` view (pop-out machinery exists) + global hotkey | M | P1h | – |
| B19 | Inspect Element / web inspector for page webviews | M | missing: devtools only for shell (`native.rs` `with_devtools`) | wry devtools: mac `isInspectable`, lin inspector, win `OpenDevToolsWindow`; cr: open target URL in a debug window | S | – | – |
| B19b | CDP subset endpoint for external tools | M | missing | cr: authenticated loopback proxy to CDP; others: subset shim over H4 ops | L | H4a-d | – |
| B20 | Content blocking (ads, trackers), per-site toggle | M+A | missing | one Rust matcher crate (adblock-rust, MPL-2.0); mac WKContentRuleList (converted); lin `WebKitUserContentFilter`; win `WebResourceRequested`; cr `Fetch.enable` | L | – | – |
| B21 | Private and agent profiles; per-run personal-tab access | M+A | done: `Tab.private/agent/control` in `core/types.ts`, CONTRACT § 3.6 stores | separate stores per engine | – | – | – |
| B21b | Per-run approval to use my personal tabs; per-task Incognito mode | M+A | missing | request kind on first access; agent webviews use `private` store | S | H6 | – |
| B22 | Zoom (done); print, export PDF, crash-twice "Try again" page | M | partial: `zoom` op; no print/PDF | mac `createPDF`/`printOperation`; lin `WebKitPrintOperation`; win `PrintToPdf`/`ShowPrintUI`; cr `Page.printToPDF`; crash event per engine | M | – | – |
| B23 | Selection menu (Ask, Summarize, Translate, Explain) and lasso (Ask, Copy text, Copy code, Search image, Copy image) | M+A | missing | shell context menu + injected selection script; lasso overlay + `capture` region; text from the vision model by default, local OCR optional (mac Vision, win Windows.Media.Ocr, lin `ocrs`) | M | H4e | – |
| B23b | Editable selection/lasso shortcut list (reorder, add) | M+A | missing | settings list in kv | S | B23 | – |
| B24 | Third-party cookies: Allow / Block all | M+A | partial: setting unused (`apps/browser/src/ui/Main.tsx` only displays it) | lin cookie manager policy; win tracking-prevention level; mac rule-list cookie block; cr flag/CDP | S | PAR3 | – |
| B25 | Rename a tab | A | missing: no title override in `core/types.ts` | app | S | – | – |
| B26 | New-tab page: Search / Ask AI, @ context, routine cards, suggested tasks, chat search, unread badges | A | partial: `StartPage` in `ui/Pages.tsx` only | app + agent/recipes actions | M | H12, H1c | – |
| B27 | Memory saver on by default (discard idle tabs; pressure aware) | A | partial: `sleepAfterMinutes` setting | app + OS memory-pressure signal (mac dispatch source, win `QueryMemoryResourceNotification`, lin PSI) | S | – | – |
| B28 | Profiles: several per account, agent-session profile routing, copy extensions once | A | partial: three stores only (personal, agent, private) | per-profile data dirs (mac `WKWebsiteDataStore(forIdentifier:)`, lin/win data dir) + profile switcher | L | – | – |
| B29 | Customizable keyboard shortcuts (browser, popup, extensions) | A | missing: keys hard-coded in `apps/browser/src/ui/Main.tsx`, `ui/shell/src/frame/Frame.tsx` | shell keymap registry + Settings page; global ones via desktop (P1h) | M | P1h | – |
| B30 | Tab switcher ordering (MRU vs strip) | A | missing | app | S | – | – |
| B31 | Translate selection or page | A | missing | model call on selection; page via agent | S | B23 | – |
| B32 | Screen capture: viewport, full page, element, free area | A | partial: `capture` op (viewport) in `crates/mini-desktop/src/ops.rs` | full page: mac `takeSnapshot` + scroll stitch, win/cr `captureBeyondViewport`, lin stitch | M | H4e | – |
| B33 | Default browser registration; open links from other apps | M+A | missing | mac `CFBundleURLTypes` + LaunchServices; win capabilities registry (user confirms in Settings); lin `.desktop` MimeType + `xdg-settings` | S | R4 | – |
| B34 | HTTPS-only upgrade, certificate error page, secure DNS, malware list | A | missing (portal `httpsOnly` key unread) | navigation filter in desktop; local blocklist, no third-party lookup | M | PAR4 | – |

### 1.2 Data controls

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DC1 | Clear browsing data: 6 ranges (15 min to all) x 6 kinds (history, site data/cookies, cache, downloads, autofill, site storage), per store | M+A | partial: delete history/downloads, forget `sitePerms` (`apps/browser/src/state.ts`, `live.ts`) | op `data.clear {store, origins?, since?, kinds}`: mac `WKWebsiteDataStore.removeData`, lin `webkit_website_data_manager_clear`, win `ClearBrowsingData`, cr `Storage.clearDataForOrigin` | M | PAR10 | – |
| DC2 | Per-site data view and "Forget this site" | M | missing | list records per engine; forget by origin | S | DC1 | – |
| DC3 | Delete a chat = delete its transcript, attachments, traces, usage tallies, drafts (keep others) | M+A | missing | purge list in agent kv; files in task folder offered separately | S | H1c | – |

### 1.3 Agent harness (chat, runs, tools)

Aside: [tasks](https://docs.aside.com/help/tasks), [permissions](https://docs.aside.com/help/security), [side panel](https://docs.aside.com/help/side-panel).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Chat: full page and side panel, Markdown streaming, conversations | M+A | done: `apps/agent/src/ui/Chat.tsx`, `Panel.tsx`, `core/store.ts` | app | – | – | – |
| H1b | Attach context: @ tabs, all tabs, tab groups, folders, files, selection, lasso, terminal; large paste becomes a file; file drop | M+A | partial: `params.page`/`attachments` from Browser and Terminal (`core/launch.ts`) | app + host.fs pick | M | H5 | – |
| H1c | Chat list: pin, rename, search, archive, delete, unread badges, project picker | M+A | partial: `agent.conversations.list.v1` only | app | S | H16 | – |
| H1d | Composer: edit/reorder/resume queued prompts, ↑ recall, Markdown preview, mention chips, quote transcript text, slash commands (`/compact /clear /new /research /think /budget`) | M+A | missing | app | M | PAR6 | – |
| H1e | Rich output: TeX math, inline charts and visuals, file/artifact previews (image, PDF, HTML, text), created-files panel (list/grid, open, reveal) | A | partial: `apps/agent/src/ui/markdown.tsx`, `parts.tsx` | app; reveal/open via opener crate per OS | M | H5 | – |
| H2 | Steer and queue (steer stops the current reply at once) | M+A | partial: `core/loop.ts` queue only | app | S | – | – |
| H3 | Concurrent runs (1-8), Tasks page: pause, take over, resume, stop, 7-day usage | M+A | partial: `agent.runs.list.v1`, `agent.run.cancel.v1`; one run at a time (`ui/Chat.tsx`) | app + host (task ids) | L | – | – |
| H4a | Page snapshot with stable refs, isolated world | M+A | missing: `browser.read.v1` returns text only | mac WKContentWorld; lin script world; win CDP `Page.createIsolatedWorld` + AX tree; cr CDP | L | PAR1 | – |
| H4b | Trusted input: click, type, fill, press, hover, scroll, select, drag; works in background tabs | M+A | partial: synthetic events via eval (`apps/browser/src/core/scripts.ts`) | mac NSEvent to the view (objc2); lin synthesized GdkEvent; win CDP `Input.dispatch*`; cr CDP (already in `apps/browser-chromium/src/input.ts`) | L | PAR1 | – |
| H4c | Frames (cross-origin), dialogs, file upload, in-task downloads | M+A | missing | win/cr CDP; mac `WKFrameInfo` + open-panel delegate; lin per-frame world + file-chooser signal | L | H4a | – |
| H4d | wait_for, console, network log, cookies, evaluate | M+A | missing | console/XHR hooks injected on all engines; full network log on win/cr only, resource-timing elsewhere | M | H4a | – |
| H4e | Screenshot and coordinate interaction (vision fallback) | M+A | partial: `browser.screenshot.v1` via `capture` op | `capture` per engine; coordinates via H4b | S | H4b | – |
| H5 | Files: list, find, search, read (PDF, Word, XLSX, RTF, HTML), write, edit, move/trash, approved folders, off-limits paths, checkpoints and Revert | M+A | partial: `editor.read/write/open.v1` only | new Files app; Rust parsers (zip+xml for docx, calamine for xlsx, lopdf); `trash` crate; off-limits list per OS | L | PAR4 | – |
| H5b | Spreadsheet read and write | M+A | missing | calamine + rust_xlsxwriter | M | H5 | – |
| H5c | Interactive command sessions in a task (wait, exit, snapshot) | M+A | partial: `terminal.start/output.v1` | host.pty | M | T5 | – |
| H6 | Approvals and modes (Ask/Guard, Full, Read only), per-tool Allow/Ask/Deny, org caps | M+A | done: `crates/mini-host/src/dispatch.rs`, `ui/shell/src/pages/requests` | host-enforced | – | – | – |
| H6b | First-action-per-site card; review-before-action mode | M+A | missing | request kind with `where: site` | S | PAR2 | – |
| H7 | Prompt-injection guard: untrusted wrapping, scan, escalate to ask, sensitive buttons, exfil checks | M | missing: only `apps/agent/src/core/launch.ts` treats launch params as untrusted | pattern scanner in Browser, mode downgrade (CR A4) in Agent | M | – | – |
| H8 | See and steer on page: cursor, highlight, frame, Pause / Take over / Stop / Hand back | M+A | partial: element highlight in `core/scripts.ts`; `control` person/agent | injected overlay (all engines) + control bar in Browser UI | M | H4b | – |
| H9 | Memory: `memory.md`, remember/forget/recall, remembered tasks 30/90/never, change history | M+A | missing today; **Wave 6 in progress (PAR5)** | app | – | – | – |
| H9b | Memory from browsing history and chats; overview and diff chips; used silently | A | missing | after PAR5; history source via `browser.history.search.v1` | M | H9 | – |
| H9c | Memory graph and extraction | M | missing | after PAR5 | M | H9 | – |
| H10 | Skills: own, team, plugin, built-in; `/name`; Save as skill; skill creator | M+A | missing today; **Wave 6 in progress (PAR6 agent side)**; host/portal distribution not covered | app; host `GET /api/v1/skills` | – | – | – |
| H10b | Built-in skill library (36 in original, Aside ports and site skills), activation rules, incognito/profile gating | M+A | missing | content + `mini-activation` matcher | M | H10 | – |
| H11 | Plugins/apps with tools | M | done: app platform (`docs/APPS.md`, `crates/mini-runtime`) | – | – | – | – |
| H12 | Routines: interval/daily/cron, heartbeat (continue a chat), run now, skip overlap, auto-pause, agent can create/pause/resume, suggestions from repeated prompts and history | M+A | partial: `apps/recipes`, `crates/mini-host/src/schedule.rs` (no heartbeat, no agent action) | host scheduler | M | H3 | – |
| H12b | Event-triggered routines and inbox wakes (file change, page change, channel message, webhook) | A | missing | `host.fs` watch exists; add event triggers to scheduler | M | H13 | – |
| H12c | Background host: tray/menu bar, start at login, sleep inhibit while a run is active, missed-run catch-up | M | missing | mac status item + LaunchAgent + IOPMAssertion; win tray + Run key + `SetThreadExecutionState`; lin StatusNotifier + XDG autostart + logind inhibit | M | – | – |
| H13 | Watchers: hidden-tab re-open on schedule, text or CSS-selector diff, notify or run task | M | missing | agent-store hidden page + diff in kv | M | H4d | – |
| H14 | Run inspector, traces, replay without model, save as test, `verify_page` replay | M | partial: `apps/agent/src/ui/RunView.tsx`, shell Activity export | traces in kv; replay runs recorded actions | M | H4a | – |
| H15 | Rewind to a turn (undo file changes, restore tab), fork | M | missing | needs H5 checkpoints | M | H5 | – |
| H16 | Projects: folder, instructions, AGENTS.md/CLAUDE.md, per-chat/per-task folder, tab group to workspace, worktree tasks | M+A | partial: context passed in `core/prompt.ts` | app + host.fs folder | M | H5 | – |
| H17 | Compaction, context meter, token budget, retries | M+A | missing today; **Wave 6 in progress (PAR8)** | – | – | – | – |
| H18 | Thinking effort picker, prompt caching, fast mode | M+A | missing today; **Wave 6 in progress (PAR15)**; picker UI after | – | – | – | – |
| H19 | Sub-agents (own model, grouped activity), todo checklist | M+A | missing | app | L | H3 | – |
| H19b | Side chat; tasks message each other (same account or project) | A | missing | agent actions + project scope | M | H19 | – |
| H20 | Hooks (Claude Code `hooks.json`) | M | missing | app runs hook command via `host.process` | M | H5 | – |
| H21 | Research mode / Ultrabrowse: 120 steps, plan, cross-check sources in separate tabs | M+A | partial: setting + prompt text (`core/prompt.ts`) | app | M | H3, H4a | – |
| H21b | Evidence ledger, quote-validated citations, saved Markdown report, isolated research store + egress guard | M | missing | separate store; loopback proxy per engine where hookable (win/cr request interception, lin/mac proxy setting) | L | H21 | – |
| H22 | Site playbooks | M | missing | kv per site | S | H4a | – |
| H24 | MCP server (stdio and HTTP) | M+A | done: `crates/mini-mcp`, `docs/EXTERNAL_AGENTS.md` | – | – | – | – |
| H25 | MCP client: stdio and HTTP servers, consent, secrets, authenticated connectors UI | M+A | missing: `crates/mini-mcp/src/client.rs` talks to Mini's own host | child processes via `host.process`; tools become actions `mcp.<server>.<tool>` | L | PAR7 | – |
| H26 | WebMCP (`navigator.modelContext`) | M | missing | injected polyfill + IPC on every engine | M | H4a | – |
| H27 | Remote channels: Slack, Telegram, Discord, pairing, "Only me", approvals and replies | M+A | missing | bot HTTPS/WebSocket APIs, same on all OS; needs H12c | L | H12c | – |
| H27c | iMessage channel | A | missing | no Apple API for incoming messages | – | – | BL4 |
| H28 | Image generation and editing; structured output | M+A | partial: screenshots render, model cap text only | `crates/mini-caps/src/model` images op | M | PAR15 | – |
| H30 | OS sandbox for `run_command`; confirm before turning it off | M+A | missing | mac `sandbox-exec`; lin bubblewrap or Landlock; win job object + restricted token (weaker); fall back to ask each time | L | H5 | – |
| H32 | Question and approval prompts inside a task; wait_for_user (sign-in, MFA, captcha) | M+A | missing | request kind `question`; tab shown with Done/Cancel | S | H3 | – |
| H33 | Live task preview, pinned summary panel, session previews, subagent status | A | partial: `RunView.tsx` | app | M | H3 | – |
| H35 | "Handle with" assistant on Gmail and Slack web messages | A | missing | site adapter injects a button, opens a side-panel session | M | H4a | – |
| H36 | Managed runtimes for the agent (Node, Python, file search) | A | missing | downloadable pack like engine packs, verified sha256 | M | H30 | – |
| H37 | Context Awareness: opt-in app-activity and screen capture memory (Mac, Windows) | A | missing | needs CU1 capture; off by default; local only | XL | CU1, H9b | – |
| H38 | Notifications (needs OK, finished), completion sound, custom sound | M+A | partial: `notify` cap | OS notification API per platform; sound file | S | – | – |

### 1.4 Command palette

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Palette in window | M+A | done: `ui/shell/src/frame/Palette.tsx` (actions, apps, views, settings, forms, ask agent) | app | – | – | – |
| P1h | Global hotkey and floating palette over any app | M | missing: no registration in `crates/mini-desktop` | mac/win global shortcut API (`global-hotkey` crate), lin X11 grab, Wayland via portal `GlobalShortcuts` where present | M | – | – |
| P2 | Launch apps, window management, system actions | M | missing | list/launch installed apps per OS; window actions mac/win only | M | P1h | – |
| P3 | Calculator and unit conversion | M | missing | app | S | – | – |
| P4 | Clipboard history (opt-in, skips concealed items, paste into front app) | M | missing: no clipboard capability | `clipboard` cap (arboard); mac pasteboard type hints, win `ExcludeClipboardContentFromMonitorProcessing` | M | P1h | – |
| P5 | Quicklinks with `{query}` | M | missing | app | S | – | – |
| P6 | Search bookmarks, extensions, open tabs, chats, history | A | partial: actions, apps, views only | calls `browser.*.search`, `agent.conversations.list` | S | EX6 | – |

### 1.5 Terminal, IDE, modes

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | Terminal view, sessions survive view close | M | done: `apps/terminal`, `crates/mini-caps/src/pty.rs` | PTY: unix; win ConPTY | – | – | – |
| T2 | Command history via shell integration (bash, zsh, fish), search, rerun | M | missing | OSC 133 hooks written by `host.pty`; win PowerShell prompt hook | M | – | – |
| T3 | Find in output; screen-reader scrollback | M | missing: xterm search addon unused | xterm addon; ARIA live region | S | – | – |
| T4 | Restore sessions after restart; file drop pastes paths | M | partial: sessions live while host runs | persist cwd and scrollback tail; drop via shell event | M | – | – |
| T5 | Agent interactive terminal commands | M+A | partial: `terminal.start/output.v1` | host.pty | M | H5c | – |
| X2 | Editor: quick open, go to line, find (done); find in files, diff review, saved-version restore | M | partial: `apps/editor` | git via `host.process` | M | H5 | – |
| X2L | LSP: diagnostics, completion, hover, definition, references, rename preview, consent per server | M | missing | spawn server via `host.service` | L | X2 | – |
| X3 | Build check and debug sessions (DAP) | M | missing | `host.service` | L | X2L | – |
| X8 | Single-surface modes: browser, harness, IDE, terminal, shell | M | missing: one shell only | core setting `layout.mode` read by shell; CLI flag | S | C3 | – |

### 1.6 Vault, passwords, TOTP, passkeys

B16 base is `partial`. Aside: [password manager](https://docs.aside.com/help/password-manager).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PW1 | Vault with logins, API keys, notes; fill on matching https site only | M+A | done: `crates/mini-caps/src/vault.rs` (XChaCha20-Poly1305), `host.webview` `fillCredentials` | app | – | – | – |
| PW1b | Save-on-submit offer; update changed password | M+A | missing | injected submit detector sends staged item host-side; app only sees site and username | M | PW1 | – |
| PW2 | Unlock with Touch ID / Windows Hello / OS credential | M+A | missing | mac LocalAuthentication; win `UserConsentVerifier`; lin polkit or fprintd, else re-enter passphrase | M | – | – |
| PW3 | Agent access policy: always / while unlocked / never, per-item override, none in Incognito | M+A | missing | policy in vault item metadata, enforced in `vault/fill` | S | PW1 | – |
| PW4 | TOTP: store seed, generate codes, fill, scan 2FA QR, agent enrolls authenticator | M+A | partial: `totpSecret` stored, no generation | RFC 6238 in vault; QR via page screenshot decode | M | PW1 | – |
| PW5 | Passkeys: references and hand-off to the engine's own flow (done everywhere), and Mini as authenticator for any site | M+A | missing | hand-off: all engines; authenticator: mac needs Apple entitlement, lin engine lacks WebAuthn, win plugin-authenticator API only | M (hand-off) | PW1 | BL1 (authenticator) |
| PW6 | Import: CSV, Chrome, Bitwarden, NordPass, Proton Pass (incl. passkeys), Apple Passwords | M+A | missing | parsers in `mini-caps`, preview before commit | M | PW1 | – |
| PW7 | Export, recovery key, reset vault, regenerate key | M+A | missing | encrypted export; recovery key wraps vault key | M | PW1 | – |
| PW8 | External password managers (NordPass, Apple Passwords, others) | A | missing | vendor CLIs or exported files only; no private APIs | M | PW3 | – |
| PW9 | Payment cards; autofill in hosted payment iframes; confirmation gate for pay/post/send | M+A | missing | frame-aware fill (H4c) | M | H4c | – |
| PW10 | Password generator, strength check | M | missing | app | S | PW1 | – |
| PW11 | Credential-use receipts and access log | M+A | partial: activity log for `vault.fill` | bounded receipts without secrets | S | PW1 | – |
| PW12 | Per-URL match controls; suggestions from all unlocked vaults; locked vault still lists matches | A | missing | match rules in item metadata | S | PW1 | – |

### 1.7 Sync, accounts, providers, enterprise

Aside: [devices and sync](https://docs.aside.com/help/devices), [AI providers](https://docs.aside.com/help/ai), [privacy](https://docs.aside.com/help/privacy).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | Providers: Anthropic, OpenAI, OpenAI-compatible, Ollama; keys in vault; routing | M+A | done: `crates/mini-caps/src/model` | – | – | – | – |
| S1b | Presets: xAI, Vercel/Cloudflare AI Gateway, OpenRouter, Google, LM Studio, DeepSeek, Kimi, GLM; live model catalog; model picker with thinking effort | A | partial: OpenAI-compatible works, no presets or catalog | presets in Settings > Models; `model/models` catalog | S | – | – |
| S2 | Subscription sign-in (ChatGPT, Claude, GitHub Copilot, Kimi Code, Grok, Qwen) | M+A | n.a.: not implemented; original ships it switched off | none; API keys stay | – | – | BL3 |
| S3 | Mini account OIDC sign-in to a portal | M | missing: `crates/mini-host/src/portal.rs` password/invite only | OIDC code flow with PKCE in system browser | M | – | – |
| S4a | Personal sync core: E2E encryption, device keys, op log, conflict rules | M+A | missing | new crate `mini-sync`; server side inside `mini portal` personal space; same code on all OS | XL | S3 | BL7 |
| S4b | Sync data: bookmarks, history, open tabs, groups, pinned, profile names/icons | A | missing | adapters in Browser | L | S4a | – |
| S4c | Cookie sync (opt-in) | A | missing | `cookies.export/import` ops exist | M | S4a | – |
| S4d | Vault sync (logins, passkey references) | M+A | missing | vault records as encrypted ops | M | S4a, PW7 | – |
| S4e | Recovery: recovery key, reset, repair, legacy-password recovery | A | missing | wrap sync key | M | S4a | – |
| S4f | Device list, sign out a device, approve CLI/device login by code | A | partial: portal devices (`crates/mini-portal`) for orgs only | personal devices in portal | M | S4a | – |
| S5 | Team portal client | M | done: `crates/mini-host/src/portal.rs` | – | – | – | – |
| S6a | Portal SSO (OIDC) | M | missing | portal login via OIDC | M | S3 | – |
| S6b | SCIM 2.0 provisioning | M | missing | portal endpoints | M | S6a | – |
| S6c | Postgres backend | M | missing | `store/` trait (SQLite today) | L | – | – |
| S6d | Audit log signed webhook, rate limits, TLS flags | M | partial: audit exists (`crates/mini-portal`), rest missing | portal | M | – | – |
| S7 | Org policy enforcement (agent, browser, data, models, devices keys) | M | partial: rules enforced in `dispatch.rs`; policy areas unread (grep finds no reader of `httpsOnly`, `allowedProviders`, `maxTokensPerRun`) | `GET /api/v1/policy`; each consumer enforces | M | PAR4 | – |
| S8 | OAuth for HTTP MCP servers | M+A | missing | OAuth in host, token in vault | M | H25 | – |
| S9 | Org model gateway with budgets (reserve, settle, idempotency) | M | missing | portal-side proxy; client points `model` at it | L | S6a | – |
| S10 | Usage and cost page, monthly credit/token usage, CSV download | A | missing | activity + model usage records | M | H3 | – |
| X1 | Team board; run a task with my agent, Review landing, lead approval for high risk | M | partial: `apps/teamboard` done; run-with-agent missing | agent action from board | M | H3 | – |
| E1 | Shared read-only conversation snapshots (revocable link, redaction, org scope) | M+A | missing | portal stores sanitized snapshot; link expires | M | S6a | – |
| E2 | Managed deployment config (MDM profile, Group Policy, managed-JSON on Linux) | M | missing | policy file read at start | M | S7 | – |

### 1.8 Computer use

Aside: [components changelog, Oct 23](https://docs.aside.com/changelog/components). Original: optional cua-driver over MCP.

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CU1 | Desktop control capability: screenshot, windows, accessibility tree, mouse, keyboard | M+A | missing | new crate `mini-computer`; mac AX + ScreenCaptureKit; win UI Automation + Windows Graphics Capture + `SendInput`; lin X11 (XTest, AT-SPI) and Wayland (xdg-desktop-portal RemoteDesktop/ScreenCast) | XL | PAR7 (stopgap) | – |
| CU2 | Permission onboarding per OS (macOS Accessibility and Screen Recording, Wayland prompt) | M+A | missing | stable self-signed identity so macOS keeps grants across updates (R1) | M | CU1 | – |
| CU3 | Live preview, per-action approval, takeover | M+A | missing | app preview from CU1 frames | L | CU1 | – |
| CU4 | App mentions and allowlist; org desktop policy | A | missing | policy key `desktop` | S | CU1, S7 | – |
| CU5 | Channel agents can use computer use and approve actions | A | missing | via H27 | M | CU3, H27 | – |

### 1.9 Extensions

Aside is Chromium-based and the original used WKWebExtension; neither documents API-level compatibility.

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EX1 | Load unpacked and `.crx` extensions in the Chromium pack | M+A | missing: pack manifest `features.extensions: null` | `--load-extension` works in Chrome for Testing/Chromium; popups as extra targets in off-screen mode | L | – | – |
| EX2 | Chrome Web Store install and signature-verified updates | M+A | missing | CRX3 verification; store endpoint | M | EX1 | BL5 |
| EX3 | Built-in engine, macOS | M | missing | WKWebExtensionController via objc2 (macOS 15.4+) | L | – | – |
| EX4 | Built-in engine, Windows | A | missing | WebView2 browser-extension APIs | L | – | – |
| EX5 | Built-in engine, Linux | M | missing: WebKitGTK has no Chrome extension API | offer Chromium pack ("Reopen in Chromium") | – | EX1 | – |
| EX6 | Toolbar buttons, popups, options, permission prompts and grants, "For agents" switch | M+A | missing | Browser UI + request kind | M | EX1 | – |
| EX7 | Extension keyboard shortcuts; palette search of extensions | A | missing | B29, P6 | S | EX6 | – |
| EX8 | Safari `.appex` extensions | M | n.a.: needs Apple Developer signing | – | – | – | BL1 |

### 1.10 CLI, MCP, REPL

Aside: [developers](https://docs.aside.com/help/developers).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | `mini open/snapshot/click/tabs/text` shortcuts; generic `mini call` | M+A | partial: `mini call` in `crates/mini/src/main.rs` | thin wrappers over actions | S | H4a | – |
| C2 | `mini ask [--json --chat --project --research --think --mode -m]`, `chats`, `activity`, `runs`, `approve`, `pause/resume/takeover/stop`, `rewind`, `fork`, `usage`, `traces`, `replay`, `tests` | M+A | missing: only generic `call` | wrappers; streaming | M | PAR11 | – |
| C3 | Modes: `mini browser/harness/ide/terminal/terminal-ui/shell` | M | missing | sets `layout.mode` (X8) | S | X8 | – |
| C4 | `mini doctor [--json]`, shell completions | M | missing | reads `runtime.json`, providers (offline) | S | PAR11 | – |
| C5 | `mini tasks`, `plugins`, `skills list/show/install`, `import`, `bookmarks`, `sync` | M+A | partial: `mini app install` only | wrappers | S | H10, B13 | – |
| C6 | UI shots | M | done: `tools/shell-shots.mjs` | – | – | – | – |
| C7 | REPL: command lines and Playwright-shaped scripts (`mini repl`) | M+A | missing | parser over H4 actions; strict locators from snapshot | M | H4a | – |
| C8 | Keep/resume CLI sessions, default account/profile, update check (`mini update`) | A | missing | sessions in kv; update via R2 | S | R2 | – |

### 1.11 Voice

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V1 | Talk to Mini; transcribe; turn goes into the chat | M | done: `apps/voice/src/controller.ts`, `model/transcribe` | WebView mic bridge | – | – | – |
| V1b | Barge-in; 90 s idle stop; "say what it's doing" | M | missing | app | S | – | – |
| V2 | Speech out; on-device neural voice | M | partial: Web Speech (`voice.speak.v1`) | Piper pack via `host.service` | M | – | – |
| V3 | Voice island | M | partial: `apps/voice-island` (CSS orb) | WebGL orb in webview | M | – | – |
| V4 | Voice stage (WebGL night scene) | M | partial | WebGL | S | V3 | – |
| V5 | Live activities in the top bar | M | done: `island` event (CONTRACT § 7) | – | – | – | – |
| V6 | Local speech-to-text option (whisper.cpp pack) | A | missing | `host.service` pack behind OpenAI-compatible endpoint | M | – | – |

### 1.12 Privacy, release, settings, onboarding, performance

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Y1 | Egress inventory (static doc + `mini doctor --egress`) | M | missing | doc + test that lists outbound hosts | S | – | – |
| Y2 | Per-request provider egress receipts | M | partial: ops flagged external (`crates/mini-caps/src/model/mod.rs`) | receipt record per call | S | – | – |
| Y3 | Sealed (encrypted) conversations and agent data | M | missing: plaintext kv in `crates/mini-store` | key in OS keystore (mac Keychain, win DPAPI, lin Secret Service, else passphrase) | M | – | – |
| Y4 | Secrets never reach the model | M+A | done: vault `use` host-internal, `fillCredentials` | – | – | – | – |
| Y5 | Retention limits (history 90 d, activity, traces), uninstall purge docs | M | partial: `DELETE /apps/{id}?purge=` | settings + sweeper | S | – | – |
| Y6 | No telemetry by default; opt-in crash/analytics toggle | A | partial: none sent today | opt-in setting, documented | S | – | – |
| R1 | Signing: stable identity on macOS, Authenticode on Windows | M+A | partial: `.github/workflows/release.yml` signs when secrets exist; none exist | macOS self-signed stable identity as fallback | M | – | BL1, BL2 |
| R2 | Self-update: Ed25519-signed manifest from portal, verify, swap at quit, update notices | M+A | missing | mac swap `.app`; win silent per-user installer; lin AppImage replace or notify for `.deb` | L | R4 | BL8 |
| R3 | Release provenance: notices, license audit, SBOM, size gate | M | partial: SBOM in `release.yml`; no notices file | cargo-about + license-checker | S | – | – |
| R4 | Installers: DMG, NSIS, deb, AppImage | M+A | partial: `packaging/`, `scripts/package-*.sh`; **Wave 6 in progress** | – | – | – | – |
| R5 | `.minipkg` publisher signatures | – | missing (SHA-256 only) | Ed25519 publisher keys | M | – | – |
| R6 | Homebrew and winget listings | M+A | missing: templates only in `docs/DISTRIBUTION.md` | own tap works; official cask expects notarization | S | R1 | BL1 |
| R7 | Engine pack updates (new Chromium versions) | A | partial: pack manifest versions | update check | S | R2 | – |
| R9 | Windows ARM64 and Linux arm64 builds | A | missing | CI runners | M | R4 | – |
| G1 | Settings page | M+A | done: `ui/shell/src/pages/settings` | – | – | – | – |
| G2 | Tool Allow/Ask/Deny rules (incl. MCP, plugin tools) | M+A | partial: `pages/settings/rules.ts` | – | S | H25 | – |
| G3 | Diagnostics bundle, crash report | M | partial: activity export only | zip of logs without secrets | S | – | – |
| G4 | Settings grouped by topic with search; Appearance page; Plan and usage | A | partial | app | S | S10 | – |
| G5 | In-app feedback (category, docs search first, service status) | A | missing | link to issue tracker; no hosted service | S | – | – |
| O1 | Welcome tour (WebGL stage, voice and shortcut setup) | M | partial: `ui/shell/src/pages/onboarding` | web | S | – | – |
| O2 | First-run guidance | M | done | – | – | – | – |
| O3 | First-run flow: optional sign-in, import, password setup, first task, suggested tasks from history | A | partial | app | M | B13, PW6 | – |
| X6 | Themes (five auras, light/dark) | M | partial: `ui/kit/src/tokens.css` | CSS | S | – | – |
| F1 | Startup ≤ 1000 ms; idle CPU ≤ 1%; idle RSS | M | done (headless): PARITY § 6.3 | – | – | – | – |
| F3 | Binary size (25 MB own gate) | M | partial: 14.0 MiB headless | track per wave | – | – | – |
| F7 | Cross-platform bench harness: window paint, per-tab RSS, snapshot 3000 rows ≤ 400 ms, 2-tool task ≤ 1500 ms | M | missing | `tools/` bench on mac/win/lin runners | M | H4a | BL6 |
| Z1 | Accessibility audit (VoiceOver, NVDA, Orca): shell, terminal, chat | M | missing | audit + fixes | M | – | BL6 |

### 1.13 Not applicable (Aside hosted service or not shipped)

| ID | Feature | Src | Status | Reason |
| --- | --- | --- | --- | --- |
| N1 | Aside account, plans, billing, paywalls, referral, plan models | A | n.a. | commercial service; Mini uses own keys or an org gateway (S9) |
| N2 | Cloud devices, cloud routines, cloud handoff | A | n.a. | Aside lists it as coming soon |
| N3 | Dia Live Groups, built-in Gmail/Slack/Notion | M | n.a. | original says add MCP servers (H25) |
| N4 | iOS and Android | – | n.a. | later, per ARCHITECTURE.md |
| N5 | Mac App Store / Microsoft Store builds | – | n.a. | not requested |

### 1.14 Roll-up

Computed from the tables above (`n.a.` rows in § 1.13 included; PAR rows are work items, not features).

| Area | Rows | done | partial | missing | n.a. | In Wave 6 lane | Blocked rows |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Browser | 38 | 8 | 12 | 18 | 0 | 0 | 0 |
| Data controls | 3 | 0 | 1 | 2 | 0 | 0 | 0 |
| Agent harness (all) | 53 | 4 | 17 | 32 | 0 | 4 | 1 |
| Command palette | 7 | 1 | 1 | 5 | 0 | 0 | 0 |
| Terminal, IDE, modes | 9 | 1 | 3 | 5 | 0 | 0 | 0 |
| Vault, passwords, TOTP, passkeys | 13 | 1 | 2 | 10 | 0 | 0 | 1 |
| Sync, accounts, providers, enterprise | 22 | 2 | 5 | 14 | 1 | 0 | 2 |
| Computer use | 5 | 0 | 0 | 5 | 0 | 0 | 0 |
| Extensions | 8 | 0 | 0 | 7 | 1 | 0 | 2 |
| CLI, MCP, REPL | 8 | 1 | 2 | 5 | 0 | 0 | 0 |
| Voice | 7 | 2 | 3 | 2 | 0 | 0 | 0 |
| Privacy, release, settings, onboarding, performance | 27 | 4 | 14 | 9 | 0 | 1 | 5 |
| Not applicable | 5 | 0 | 0 | 0 | 5 | 0 | 0 |
| **All** | **205** | **24** | **60** | **114** | **7** | **5** | **11** |

Inside the agent harness row, by theme:

| Theme | Rows | done | partial | missing |
| --- | ---: | ---: | ---: | ---: |
| Chat, runs, approvals, files, sandbox, other | 37 | 4 | 12 | 21 |
| Page automation (H4a-e, H8, H26) | 7 | 0 | 3 | 4 |
| Memory, routines, watchers (H9*, H12*, H13) | 7 | 0 | 1 | 6 |
| Research mode (H21, H21b) | 2 | 0 | 1 | 1 |

Reading: 174 of 205 rows are `missing` or `partial`. The platform layer (apps, dispatcher, portal, engines) is ahead of the original; the gaps are in page automation, vault, sync, computer use and extensions. Rows in a Wave 6 lane count as `missing`/`partial` until they land. Of the 11 rows with a blocked code (§ 3), S2, H27c and EX8 cannot be built without the owner or a third party, PW5 is half buildable (hand-off yes, authenticator no), and the rest (EX2, S4a, R1, R2, R6, F7, Z1) need an owner action for a final step only.

---

## 2. Waves

Rules for every wave: a lane lists the paths it owns; no two lanes in a wave touch the same path. Hot spots:

| Hot spot | Rule |
| --- | --- |
| `crates/mini-desktop/**` | one Desktop lane per wave; do not split by file (`ops.rs`, `cap.rs`, `native.rs` change together) |
| `crates/mini-host/src/engines/**` | goes with the Desktop lane (carve-out from mini-host) |
| `crates/mini-host/src/api.rs`, `dispatch.rs`, `lib.rs`, `crates/mini-contract`, `crates/mini-store`, `crates/mini/src/main.rs`, `crates/mini-mcp`, `crates/mini-portal` | one Core lane per wave; others use actions, capabilities or a change request |
| `docs/CONTRACT.md`, `HOST_API.md`, `PORTAL_API.md`, `sdk/types`, `sdk/js`, root `Cargo.toml`, `pnpm-workspace.yaml` | Core lane only. **Day 0 of each wave the Core lane publishes the contract text and empty crate/app skeletons the other lanes need**; lanes then work in parallel against that text and meet in an integration test at the end |
| `docs/CHANGE_REQUESTS.md` | append-only, each lane adds its own rows; the Core lane marks them done |
| `packages/` (generated `.minipkg` + `catalog.json`), `tools/e2e/` | `packages/` is regenerated by the Core lane at wave end (`node tools/pack-apps.mjs`), lanes do not commit it; a lane adds tests only as new files `tools/e2e/<lane>-*.mjs` |
| Core role in waves 9, 10 and 12 | Wave 9: 9C; Wave 10: 10A; Wave 12: 12D (they also own `crates/mini-contract`, `crates/mini-host/src/**` except `engines/`, `crates/mini`, `docs/**`, `sdk/**`, root configs) |
| `ui/shell/**` | split: `frame/**` + `ui/kit/**`, `state/**` + `api/**`, `pages/<area>/**`; each wave names who has which |
| `crates/mini-caps/**` | one lane per wave (model/ under the Agent lane in Wave 6) |
| `packaging/**`, `scripts/**`, `.github/**` | release/CI lanes (Wave 6), then named lanes only |

Environment limit that shapes acceptance: lanes run in a Linux container. macOS and Windows code compiles only in CI (`macos-14`, `windows-2022`), and window behaviour is verified there with `tools/desktop-check.sh`-style scripts or by the owner (BL6). Every acceptance list below therefore has a Linux (Xvfb) test the lane runs itself and a macOS/Windows CI or manual check.

### Wave 6 (in progress)

| Lane | Items | Owns |
| --- | --- | --- |
| 6A Agent harness | PAR5 memory (H9), PAR6 skills agent side (H10), PAR8 retries, compaction, budgets (H17), PAR15 thinking, caching (H18) | `apps/agent/**`, `crates/mini-caps/src/model/**` |
| 6B Installers and release | R4, part of R1/R3 | `packaging/**`, `scripts/**`, `.github/workflows/release.yml`, `docs/RELEASING.md`, `docs/DISTRIBUTION.md` |
| 6C CI | build and test workflows | `.github/workflows/build.yml`, `tools/**` test runners |

Not covered by Wave 6 and planned below: host and portal side of skills (7D), thinking picker UI and memory UI (Wave 10), the release signing secrets (BL1, BL2).

### Wave 7: safe page automation, policy, MCP client (about 6 weeks)

| Lane | Items | Owns | Acceptance | Effort |
| --- | --- | --- | --- | --- |
| 7A Desktop engine ops | H4a, H4b, H4c, H4d (console/dialog buffers), H4e, B15, B15b, B24, B19; Chromium provider parity | `crates/mini-desktop/**`, `crates/mini-host/src/engines/**`, `apps/browser-chromium/**` | Ops `snapshot`, `input`, `frames`, `console`, permission and auth events with `answer*` ops. Fixture pages (React controlled input, cross-origin iframe, background-tab click, search via type + Enter, `getUserMedia` prompt, third-party cookie set) pass under Xvfb on Linux and in `macos-14` and `windows-2022` CI; unit tests for each op parser | 7 wk |
| 7B Browser app | Actions `browser.snapshot/click/fill/press/select/hover/scroll/wait_for/console/network.v1`; page `injection` flag (PAR2 browser half); H8 control bar and overlay; B1b, B3b, B21b; permission prompt wiring | `apps/browser/**` | Vitest with a fake `host.webview` for every action; take-over and Stop refuse agent actions; injected "ignore previous instructions" page is flagged; E2E through `tools/e2e` on Linux | 5 wk |
| 7C Agent app | H7 / PAR2 agent half (untrusted wrapping, mode downgrade, sensitive buttons, H6b), H3 concurrent runs, H19 sub-agents and todo, H32 questions, H2 steer, H1c, H12 (recipes: heartbeat, agent-created routines), DC3 | `apps/agent/**`, `apps/recipes/**` | 3 runs in parallel in separate agent tabs; delegate returns a report; flagged page forces ask even in Full; routine created by the agent fires; `tools/e2e-demo.py` still passes | 6 wk |
| 7D Core | PAR4 policy (S7: `GET /api/v1/policy`, dispatcher, model cap limits), PAR7 MCP client (H25, G2), host and portal side of skills (PAR6), contract freeze for 7A-7C, Portal app labels | `crates/mini-host/src/**` except `engines/`, `crates/mini-contract`, `crates/mini-store`, `crates/mini-caps/**`, `crates/mini-mcp`, `crates/mini-portal`, `crates/mini/src/main.rs`, `sdk/**`, `docs/**`, root configs, `ui/shell/src/{pages,state,api}/**`, `apps/portal/**` | Each policy key in `apps/portal/src/policy.ts` has a reader and a test or is labelled "not enforced"; a stdio MCP server's tool appears as an action, asks once, and its secret never reaches the model; team skill published in a portal appears in `GET /skills` | 7 wk |

Sequencing: 7B and 7C code against the ops text frozen by 7D on day 0 and integrate in week 5. 7D owns `ui/shell/src/pages/**`; nobody edits `ui/shell/src/frame/**` this wave.

**Status 2026-11-08: Wave 7 landed** (plus, from the owner's decisions, the Island app with the Voice merge, `docs/INTEGRATION.md`, the `mini-seal` crate, licence material). Verified on Linux: Rust 544 tests, TypeScript 1,767 tests, e2e-demo 32/32, desktop-check, automation-check 69/69 (built-in WebKitGTK), Chromium automation against real Chrome, frames-check, ui-audit, shell-shots. Carried forward:
- macOS built-in engine: trusted input, dialogs, permissions, HTTP auth, file chooser and inspect report `unsupported` (WKWebView delegates owned by WRY); Windows file chooser `unsupported`. Both platforms compile-checked only.
- Chromium pack: `inspect` unsupported (needs a safe DevTools origin); file `pick` needs a host OS file dialog (`Engines::set_file_picker`), cross-origin iframe main requests missing from `network`.
- Voice/Island global shortcut: desktop half is CR IS1. Data protection: `mini-seal` is not yet wired into the host (DP plan). Agent memory: MEM1–MEM12 per D16–D19.

### Wave 8: data, import, content, vault, CLI, self-update (about 7 weeks)

| Lane | Items | Owns | Acceptance | Effort |
| --- | --- | --- | --- | --- |
| 8A Desktop and engines | DC1/DC2 ops, B22, B9, B20 (new crate `crates/mini-adblock/`), B11, B33, B34, desktop half of PW1b (submit detector) | `crates/mini-desktop/**`, `crates/mini-host/src/engines/**`, `crates/mini-adblock/**`, `packaging/**` (URL scheme and default-browser entries only) | `data.clear` removes a test cookie, cache entry and localStorage per range on each engine; PDF export of a fixture page; blocked ad host not requested (counter on fixture server); HTTPS-only upgrade test; quarantine/MOTW check on mac/win CI | 7 wk |
| 8B Browser app | B13 importers, DC1/DC2 UI, B6b, B25, B26, B27, B30, B23/B23b/B31/B32 UI, B10 retention, B3 icons | `apps/browser/**` | Importer unit tests on sample Chrome/Firefox/Safari fixtures; clear-data dialog covers 6 ranges x 6 kinds; lasso crop returns correct pixel region; start page offers Ask AI | 6 wk |
| 8C Vault | PW1b, PW2, PW3, PW4, PW6, PW7, PW9, PW10, PW11, PW12, PW5 hand-off | `crates/mini-caps/**`, `ui/shell/src/pages/settings/Vault.tsx`, `vaultLogic.ts` | RFC 6238 test vectors pass; policy "never" blocks agent fill; CSV/Bitwarden/NordPass import preview; export then import round trip; Touch ID / Hello prompt manual on mac/win | 6 wk |
| 8D Core | PAR11 CLI (C1, C2, C4, C5, C7 REPL, C8), S1b provider presets, C3/X8 setting `layout.mode`, Y1, Y2, Y3, Y5, Y6, G3, R2 (update manifest in portal, verify, OS swap helpers; uses the Wave 6 installers unchanged), R3, G5, R5 | `crates/mini-host/src/**` except `engines/`, `crates/mini-store`, `crates/mini-portal`, `crates/mini`, `crates/mini-contract`, `sdk/**`, `docs/**`, `ui/shell/src/{pages,state,api}/**` except the Vault files | `mini ask --json` streams and prints chat id; `mini doctor --json` golden test; sealed kv unreadable without key; update flow test with a signed manifest, a tampered manifest and a rollback | 7 wk |

### Wave 9: shell, windows, files, terminal, agent workflows (about 7 weeks)

| Lane | Items | Owns | Acceptance | Effort |
| --- | --- | --- | --- | --- |
| 9A Shell frame | P1 UI, P3, P5, P6, B2 DnD, B4 split view, B29 shortcut remap, X6 themes, X8 layout presets, O1, O3, G4 | `ui/kit/**`, `ui/shell/src/frame/**`, `ui/shell/src/state/**`, `ui/shell/src/pages/{onboarding,settings}/**` | `tools/shell-shots.mjs` clean; palette ranks tabs, bookmarks, history, chats; drag a tab to an edge splits; remapped key works after reload; each layout mode shows only its surfaces | 6 wk |
| 9B Desktop | P1h and B18 (hotkey, popup window), B5 tab move between windows and restore, P2 system commands, H26 desktop half (polyfill and IPC), H38 notifications, window-state restore | `crates/mini-desktop/**`, `crates/mini-host/src/engines/**` | Global key opens palette over another app (mac/win CI manual, Xvfb X11 test); a tab dragged out keeps its page and session; popup opens with ⌥Space equivalent | 6 wk |
| 9C Files, terminal, Core role | H5, H5b, H5c, H30, T2, T3, T4, T5, P4 (clipboard cap and app), X2 find in files and saved versions; contract text and host registration for the wave | `apps/terminal/**`, `apps/editor/**`, new `apps/files/**`, `crates/mini-caps/**`, Core paths (hot-spot table above) | Files app lists, searches, reads PDF/docx/xlsx fixtures and writes with checkpoints; off-limits paths refused; sandboxed command cannot write outside its folder (Linux bubblewrap test, mac/win CI); OSC 133 history search | 7 wk |
| 9D Agent workflows | H16, H15, H14, H20, H22, H13, H12b, H26 app half | `apps/agent/**`, `apps/recipes/**`, `apps/browser/**` | Rewind restores a changed file and tab; replay a recorded task without the model; watcher fires on a changed fixture page; hook exit 2 blocks a tool | 6 wk |

Dependencies: 9D rewind needs the checkpoint actions of 9C (defined on day 0 as `files.checkpoint.*`); 9B hotkey UI needs the 9A palette seed (existing `paletteSeed`).

### Wave 10: sync, channels, chat and research, voice (about 7 weeks)

| Lane | Items | Owns | Acceptance | Effort |
| --- | --- | --- | --- | --- |
| 10A Sync, Core role | S4a-S4f; contract text and host registration for the wave | new `crates/mini-sync/**`, `crates/mini-portal/**`, `crates/mini-caps/src/vault_sync.rs` (plus its `mod` line in `lib.rs`), Core paths (hot-spot table above), `ui/shell/src/pages/settings/Sync.tsx`, `apps/browser/src/sync/**` | Two hosts converge bookmarks/history/tabs through a portal; server sees ciphertext only (test); recovery key restores; revoked device cannot pull | 8 wk |
| 10B Channels and background | H27 (Slack, Telegram, Discord), H12c, B28 profiles, H38 sounds | new `apps/channels/**`, `crates/mini-desktop/**`, `crates/mini-host/src/engines/**` | Paired Telegram test bot (owner supplies token) runs a task; "Only me" ignores others; tray, autostart and sleep inhibit verified on each OS; profile switch isolates cookies | 7 wk |
| 10C Chat, memory, research | H1b, H1d, H1e, H9b, H9c, H18 picker, H19b, H21, H21b, H28, H33, H10b skill library, DC3 leftovers | `apps/agent/**`, `crates/mini-caps/src/model/**` | Research task yields a cited Markdown report whose quotes re-verify; image generation round trip; side chat keeps main context; memory diff chips | 7 wk |
| 10D Voice and a11y | V1b, V2 (Piper pack), V3, V4, V6, Z1 audit and fixes | `apps/voice/**`, `apps/voice-island/**`, `ui/shell/src/frame/**`, `ui/kit/**` | Barge-in cuts speech under 300 ms; local STT pack transcribes a fixture; screen-reader pass checklist | 5 wk |

### Wave 11: computer use, extensions, enterprise, IDE (about 8 weeks)

| Lane | Items | Owns | Acceptance | Effort |
| --- | --- | --- | --- | --- |
| 11A Computer use | CU1, CU2, CU3, CU4 | new `crates/mini-computer/**`, new `apps/computer/**` (Core adds the member line and capability registration on day 0) | Agent opens a text editor, types and takes a screenshot on each OS CI where a desktop exists; approval per action; takeover stops input within 200 ms | 8 wk |
| 11B Extensions | EX1-EX7, palette hooks (P6) | `apps/browser-chromium/**`, `apps/browser/**`, `crates/mini-desktop/**`, `crates/mini-host/src/engines/**` | A MV3 fixture extension loads in the Chromium pack, shows a popup, asks for added permissions on update; mac 15.4+ and Windows load the same fixture natively | 8 wk |
| 11C Enterprise | S3, S6a-S6d, S8, S9, S10, E1, E2, X1 run-with-agent | `crates/mini-portal/**`, `crates/mini-host/src/**` non-engine, `crates/mini-store`, `crates/mini`, `crates/mini-mcp`, `apps/portal/**`, `apps/teamboard/**`, `docs/**`, `sdk/**` | SSO login against a test OIDC issuer; SCIM user create/deactivate; Postgres passes the portal test suite; gateway rejects a request over budget; snapshot link expires and revokes | 8 wk |
| 11D IDE | X2 diff review, X2L, X3 | `apps/editor/**` | LSP diagnostics and rename preview for a Rust and a TypeScript fixture; debug session hits a breakpoint | 7 wk |

### Wave 12: long tail and hardening (about 5 weeks)

| Lane | Items | Owns | Acceptance | Effort |
| --- | --- | --- | --- | --- |
| 12A Passwords ecosystem | PW5 (authenticator parts that are not blocked), PW8 | `crates/mini-caps/**`, `ui/shell/src/pages/settings/Vault.tsx` | Connector reads a login from a vendor CLI fixture; no secret in logs | 4 wk |
| 12B Awareness and runtimes | H37, H35, H36, CU5 | new `apps/context/**`, `apps/agent/**` | Context Awareness off by default, local only, deletable; Gmail/Slack handle button opens a session | 5 wk |
| 12C Performance and platforms | F7, F1-F3 re-measure on all OS, R9, R7, R6 | `tools/**`, `.github/**`, `scripts/**`, `packaging/**` | Budgets recorded for mac/win/lin; ARM64 artifacts build; listing manifests validated | 5 wk |
| 12D Developer endpoint, Core role | B19b CDP endpoint, C5 leftovers; contract text, root configs and registration of `apps/context` | `crates/mini-host/src/engines/**`, `crates/mini-desktop/**`, Core paths (hot-spot table above) | Playwright connects to the Chromium pack through the authenticated endpoint | 4 wk |

### PAR map

| PAR | Wave | PAR | Wave |
| --- | --- | --- | --- |
| PAR1 | 7 (7A, 7B) | PAR9 | 6B (build), 8D (update), BL1/BL2 (certs) |
| PAR2 | 7 (7B, 7C) | PAR10 | 8 (8A, 8B) |
| PAR3 | 7 (7A, 7B) | PAR11 | 8D |
| PAR4 | 7D | PAR12 | 9A, 9B |
| PAR5, PAR6, PAR8, PAR15 | 6A (host/portal skills: 7D) | PAR13 | 9C |
| PAR7 | 7D | PAR14 | 7C |

---

## 3. Blocked, or needs the owner

| Code | Blocks | Why | What would unblock it |
| --- | --- | --- | --- |
| BL1 | PW5 authenticator (macOS), EX8 Safari extensions, notarized macOS builds (R1, R6 official cask), mobile later | No Apple Developer account. Apple's managed browser credential entitlement for arbitrary passkey sites must be requested by an account holder; notarization and Developer ID need the paid program | Enroll in the Apple Developer Program. Until then: ad-hoc or a stable self-signed identity (keeps macOS permission grants across updates), documented right-click open; passkey hand-off works |
| BL2 | Windows signed installers and updates (R1) | No Authenticode certificate, so SmartScreen warns. Ed25519-signed updates (R2) work without it | Buy a certificate, or an Azure Artifact Signing / SignPath account; set the existing `WINDOWS_PFX_*` or Azure secrets |
| BL3 | S2 subscription sign-in (ChatGPT, Claude, Copilot, Kimi Code, Grok, Qwen) | Each provider's own approval is required; none planned beyond keeping the gate closed | Written approval from the provider; then add the flow as a new item |
| BL4 | H27c iMessage channel | Apple offers no API for incoming messages | Apple publishes one |
| BL5 | EX2 Chrome Web Store install | Store terms for third-party browsers need the owner's decision | Owner confirms; until then Load unpacked and `.crx` files only |
| BL6 | Acceptance on macOS and Windows; F7, Z1 | Lanes run on Linux; no Windows machine is verified (CR D8) and no macOS | CI runners with a desktop session, or the owner (or a tester) runs the manual checklists in each wave |
| BL7 | S4a hosted sync | Cross-device sync needs a reachable `mini portal` (domain, TLS). Self-hosted, so not a provider block | Owner provides a host name and TLS (or a tunnel); LAN-only use works without |
| BL8 | R2 first release | The update-signing private key must be created and kept offline by the owner | Owner generates the Ed25519 key; public key is compiled in |

Also out of scope and not tracked: Aside's hosted plans, billing and cloud devices (N1, N2); iOS and Android (N4).

## 4. Order of value

If lanes must be cut, keep this order: Wave 7 (safety and a usable agent), then Wave 8 (data controls, import, vault, CLI, updates), then Wave 9 (palette, windows, files, terminal), then Wave 10 sync and channels, then 11, then 12. Waves 7 and 8 close every P0 in PARITY.md except signing certificates (BL1, BL2).
