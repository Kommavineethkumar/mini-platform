# Parity plan: everything in the original Mini and in Aside

## Agent harness update, 2026-11-17

The Agent app now supports rewind with file restoration, conversation forks, real project context and worktree tasks, and synchronous delegation with per-role permissions. Async children, background tasks, and crash resume are **in progress** in parallel work.

### Configurable hooks

`src/core/hook-config.ts` loads user settings before `.mini/hooks.json`. The JSON schema is `{ "version": 1, "events": { "PreToolUse": [{ "id": "check", "actionPattern": "files.*", "timeoutMs": 5000, "handler": { "kind": "builtin", "name": "deny" } }] } }`. Events are SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop, SubagentStop, PreCompact, and Notification. Handlers are compiled builtins or commands with `command` and optional `args`. Output can contain `decision`, `reason`, and `additionalContext`. User command hooks are trusted configuration. Project command hooks require full access and permission policy approval; cloning a project does not silently run its hooks in read or ask mode. Execution and output sizes are bounded.

### Goals, plans, and stalls

`/goal <objective>` persists an objective, success criteria, evidence, limits, and usage on the conversation. `/goal pause`, `resume`, and `clear` control it. Model updates use `goal_update` and `goal_complete`; completion requires evidence for every criterion. `plan_step_update` changes approved plan steps during execution. Stall detection tracks repeated calls and results, repeated errors, and progress to stop unproductive continuation.

### File agents and commands

`.mini/agents/*.md` and the profile `agents` setting define delegate roles. Frontmatter sets name, description, model, mode, step limits, allowed actions, and skills. Project roles override profile roles; role permissions only narrow the parent. See `apps/agent/FILE_AGENTS.md`.

`.mini/commands/*.md` and the profile `commands` setting define slash prompt templates. The profile setting uses the same JSON `{filename, content}` list as file agents. Frontmatter accepts `name`, `description`, `argument-hint`, optional `model`, and optional `mode`. The body expands `$ARGUMENTS` and `$1` through `$9`, including quoted arguments. Project commands override profile commands, appear in Composer autocomplete with descriptions, and cannot replace built-ins. Loading allows 64 commands and 32 KiB per file; unknown fields and invalid files produce warnings. A command mode can only narrow the chat mode.

### In-app schedules

`/schedule every 30m <prompt>` and `/schedule <minute hour dom month dow> <prompt>` persist recurring prompts without Recipes. Intervals support `m`, `h`, and `d`; cron supports stars, lists, ranges, and steps, using the local calendar. Restricted day-of-month and day-of-week fields use cron OR semantics. The prompt can invoke a file command or `/goal`. `/schedule list` shows the schedules and `/schedule delete <id>` removes one. Composer shows pause, resume, delete, next run time, and the last firing status.

The UI controller owns a timeout runner with at most 60 seconds between checks. It runs while Agent is open, catches up once after downtime, and records `skipped` while the chat's scheduled run is still active. Stored bot schedule triggers use the same runner without Recipes. When Recipes is available, bot schedules defer to Recipes; ordinary-chat schedules continue locally. Bot schedules can preserve an IANA timezone.

### Diff review

The diff review loop supports hunk staging, line comments, and creating a pull request from reviewed changes. Rewind, forks, projects/worktrees, delegation, hooks, and diff review are implemented in the current Agent app; older wave estimates below describe historical planning.


## Status 2026-11-08

Every row below was re-checked against the code on 2026-11-08 (grep and reading of the implementing files; lane reports and docs were used only to find where to look). Statuses and notes in the tables are updated in place; row ids are unchanged. Rules used: `done` = works on Linux (built-in engine under Xvfb) and, where the feature runs through the Chromium pack or engine-neutral code, there too; `partial` = a key sub-feature is missing, or the OS-specific part exists only for macOS or Windows as compile-checked code (nothing has run on a Mac or Windows machine, BL6). Uncommitted work in the tree was counted only where complete: the Terminal find bar (T3, still `partial`); the rest (Terminal renderer, Browser engine model, launcher) does not change a row's status. Earlier sections that still say "Wave 6 in progress" or "missing today" are superseded by the row text.

### Overall

| | done | partial | missing | n.a. | total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Start of Wave 7 (2026-11-07) | 24 | 60 | 114 | 7 | 205 |
| Now (2026-11-08) | **49** | **67** | **82** | **7** | 205 |

149 of 205 rows are still `missing` or `partial` (was 174). Waves 6 and 7, the punch list, data protection, developer mode, memory v2, policy and portal reads, and the desktop and engine gaps moved 25 rows to `done`, 7 net rows to `partial`, and took 32 rows off `missing`. Waves 8 to 12 (sync, computer use, extensions, Files, importers, content blocking, updater, CLI ask and doctor, SSO) have not started: no `mini-sync`, `mini-computer`, `mini-adblock` crate and no Files app exist.

Since then (2026-12-10): H27 moved from `missing` to `partial` (Telegram channel built, not yet run against a live bot). The dated counts in this section were not recounted.

2026-12-31: 63 rows below were corrected where they contradicted the code; each says so with its date. The other rows, and the counts above, were not rechecked. [PARITY.md](PARITY.md) § 3 has the full recheck.

### Per area

Areas follow the section tables with these placements: MCP rows H24, H25 and S8 count under CLI and MCP; model providers S1, S1b, S2 under Agent harness; page automation is H4a-e, H8, H26; research is H21, H21b; memory, routines, watchers is H9*, H12*, H13; Sync is S4a-S4f; Enterprise is S3, S5, S6a-d, S7, S9, S10, X1, E1, E2; Performance includes Z1.

| Area | Rows | done | partial | missing | n.a. | Before (d / p / m) |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Browser | 38 | 10 | 17 | 11 | 0 | 8 / 12 / 18 |
| Agent harness (chat, runs, files, models, other) | 38 | 13 | 12 | 12 | 1 | 4 / 13 / 20 |
| Page automation | 7 | 4 | 2 | 1 | 0 | 0 / 3 / 4 |
| Research | 2 | 0 | 1 | 1 | 0 | 0 / 1 / 1 |
| Memory, routines, watchers | 7 | 2 | 1 | 4 | 0 | 0 / 1 / 6 |
| Vault | 13 | 1 | 4 | 8 | 0 | 1 / 2 / 10 |
| Data controls | 3 | 1 | 1 | 1 | 0 | 0 / 1 / 2 |
| Command palette | 7 | 1 | 2 | 4 | 0 | 1 / 1 / 5 |
| Terminal, IDE | 9 | 1 | 4 | 4 | 0 | 1 / 3 / 5 |
| Voice | 7 | 3 | 3 | 1 | 0 | 2 / 3 / 2 |
| Sync | 6 | 0 | 1 | 5 | 0 | 0 / 1 / 5 |
| Enterprise, portal | 12 | 2 | 3 | 7 | 0 | 1 / 3 / 8 |
| CLI and MCP | 11 | 3 | 2 | 6 | 0 | 2 / 2 / 7 |
| Computer use | 5 | 0 | 0 | 5 | 0 | 0 / 0 / 5 |
| Extensions | 8 | 0 | 0 | 7 | 1 | 0 / 0 / 7 |
| Privacy | 6 | 3 | 2 | 1 | 0 | 1 / 3 / 2 |
| Release, update | 8 | 1 | 4 | 3 | 0 | 0 / 4 / 4 |
| Onboarding, settings | 9 | 3 | 5 | 1 | 0 | 2 / 6 / 1 |
| Performance | 4 | 1 | 3 | 0 | 0 | 1 / 1 / 2 |
| Not applicable | 5 | 0 | 0 | 0 | 5 | 0 / 0 / 0 |
| **All** | **205** | **49** | **67** | **82** | **7** | 24 / 60 / 114 |

### Per source

| Source | Rows | done | partial | missing | n.a. | Before (d / p / m) |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Original Mini only (M) | 71 | 17 | 22 | 30 | 2 | 11 / 19 / 39 |
| Aside only (A) | 41 | 0 | 17 | 22 | 2 | 0 / 13 / 26 |
| Both (M+A) | 90 | 32 | 28 | 29 | 1 | 13 / 28 / 48 |
| Neither (R5, N4, N5) | 3 | 0 | 0 | 1 | 2 | 0 / 0 / 1 |

No Aside-only row is `done` yet.

### The 15 most important gaps

1. **Files, documents and safety net (H5, H5b, H15, H30)**: no Files app, no PDF/Word/XLSX parsing, file checkpoints, rewind and forks implemented; agent commands held in on Linux and, not yet tried, macOS (H30); the agent can only use `editor.*` and `host.fs`.
2. **Personal sync (S4a-S4f)**: no `mini-sync` crate: no E2E op log, device keys, or sync of bookmarks, history, tabs, cookies, vault; needs S3 first.
3. **Computer use (CU1-CU5)**: no `mini-computer` crate or app: screenshot, accessibility tree, input, permission onboarding, live preview and takeover all missing.
4. **Extensions (EX1-EX7)**: Chromium pack has `features.extensions: null`; no loader, no toolbar or popups, no macOS or Windows native extension support (EX2 blocked on BL5, EX8 on BL1).
5. **Updater and signing (R2, R1, R4, R6, R9)**: no update manifest, verifier or swap; no certificates (BL1, BL2); no AppImage; no arm64 Windows or Linux builds; release jobs never run on a Mac or Windows box.
6. **Content blocking and browsing safety (B20, B34, B24)**: no adblock matcher crate; HTTPS-only exists only as an org policy key, no personal setting, certificate error page or malware list.
7. **Vault depth (PW1b, PW3, PW4, PW5, PW6, PW9, PW2)**: no save-on-submit offer, agent access policy, TOTP code generation or fill, passkeys, CSV or password-manager import, payment cards, Touch ID or Hello unlock.
8. **Importers and browsing-data controls (B13, DC1, DC2, B33)**: no Chrome, Firefox, Safari or Arc import, no `data.clear` op with ranges and kinds, no per-site data view, not registrable as default browser.
9. **macOS and Windows verification (H4b, H4c, B15, B15b, B19, B24)**: trusted input, dialogs, permissions, HTTP auth, file chooser and inspect for the built-in engine are compile-checked only; Windows file chooser and macOS scroll and keys are partial (BL6).
10. **Always-on agent (H27, H12b, H12c, H13)**: a Telegram channel is built but not yet run against a live bot (2026-12-10; H27 row), no Slack or Discord channels, no tray or autostart or sleep inhibit, no event-triggered routines, no page-change watchers.
11. **Research mode (H21, H21b)**: only a setting and prompt text: no planned multi-source run in separate tabs, no evidence ledger, quote-validated citations, saved report or isolated research store.
12. **CLI and modes (C2, C3, C4, C7, C8, X8)**: only `call`, `app`, `backup`, `restore`, `portal`, `mcp`: no `ask`, `doctor`, `runs`, REPL, update check, or `layout.mode` single-surface modes.
13. **Enterprise identity and gateway (S3, S6a-S6c, S9, S10, E1, E2)**: no OIDC sign-in or SSO, SCIM, Postgres, org model gateway with budgets, usage CSV, shared conversation snapshots or managed deployment config.
14. **Chat depth and skills (H1b, H1d, H1e, H10, H10b, H16, H9c, H19b)**: no @ context picker or file drop, file commands and built-in slash commands implemented, no TeX or file previews, no manual Save as skill (a repeated typed task is offered as one) or built-in skill library, real project selection and worktrees implemented, no memory graph, no side chat.
15. **Browser surface gaps (B23, B22, B9, B2, B4, B6b, B18, P1h)**: no selection menu or lasso, print or PDF, Picture in Picture, sidebar drag and drop, in-tab split view, Ask-AI omnibox, Mini Popup quick chat, or a global palette hotkey (the shortcut layer exists and only Voice uses it).

---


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
| B1 | Tabs: lazy pages, pinned, restore, background open, idle sleep | M+A | done: `apps/browser/src/core/tabs.ts`, `pages.ts` `sleepTab`; unchanged | app state; page is native (mac/lin/win) or frames (cr) | – | – | – |
| B1b | Reopen closed tab (⇧⌘T) | M+A | done: `core/closed.ts` ring buffer (20, skips private and agent tabs, keeps group and scroll), `tabActions.ts` `reopenClosedTab`, Shift+Cmd+T in `ui/Main.tsx` | ring buffer in kv (url, title, group, scroll) | S | B1 | – |
| B2 | Sidebar drag and drop: group, pin, split, move window | M | done (2026-12-31): drag to a folder, between groups, onto a pane edge and out to a window (`ui/shell/src/frame/sidebar/dnd.ts`, `Panes.tsx`); not seen on a Mac or on Windows | shell HTML5 DnD; cross-window drop uses B5 | M | B4, B5 | – |
| B3 | Tab groups: name, colour, fold, rename in place | M+A | done: `core/types.ts` `Group`, `core/sidebar.ts`; unchanged | app | – | – | – |
| B3b | Tidy/organize tabs with the agent (custom grouping prompt, group icons) | M+A | partial: action `browser.tabs.group.v1` (`apps/browser/src/worker.ts`, tests in `worker.test.ts`) groups by titles and hosts, and Chat can rename, recolour and dissolve groups with it (`edit`, `dissolve`); no UI entry, custom prompt, group icons or collapse and expand | action `browser.tabs.group.v1`, titles and hosts only; icon per group | S | H4a | – |
| B4 | Split view: drag to edge, resize, swap, restore | M+A | done (2026-12-31): up to three panes, split by dropping on an edge, swap, restored per workspace (`ui/shell/src/frame/Panes.tsx`, `state/layout.ts`) | two child pages in one view: native views (mac/lin/win), two canvases (cr) | M | – | – |
| B5 | Multiple windows: tab drag-out, merge, restore all | M | partial (2026-12-31): pop-outs come back at the next launch (`crates/mini-desktop/src/window_state.rs`, `windows-open.json`), views move out, in and between windows (`Panes.tsx` `tearOff`, `sendViews`); not yet exercised in real windows | desktop op re-parents a page between windows; window set saved in kv | L | B2 | – |
| B6 | Omnibox: suggestions from tabs, bookmarks, history | M+A | done: `apps/browser/src/ui/Omnibox.tsx`, `core/suggest.ts`; unchanged | app | – | – | – |
| B6b | Omnibox: chat suggestions, Ask AI mode, "do it in the background" (⌥↩), ^N/^P | M+A | partial (2026-12-31): "Let Mini do it" in the background (`apps/browser/src/core/suggest.ts` `jobRow`, `jobs.ts`), Ask Mini; no chat-title suggestions | app + `agent.ask.v1` background run | S | H3 | – |
| B7 | Reader mode | M | done: `core/reader.ts`, `ui/Reader.tsx`; unchanged | app (script on page text) | – | – | – |
| B8 | Find in page | M | done: `find` in `crates/mini-desktop/src/ops.rs` (WKWebView find on macOS, `window.find` elsewhere) | native find (mac/lin/win), script (cr) | – | – | – |
| B9 | Picture in Picture; div pop-out | M+A | partial (2026-12-31): a part of a page in its own window (`apps/browser/src/elementPop.ts`); picture in picture behind the Labs switch `labsPlayer` (`ui/PipItem.tsx`) | mac: WKWebView video PiP (verify 13-15); win: WebView2 PiP; lin: none, use cr Document PiP; div pop-out cr only | M | – | – |
| B10 | History: 90 days, own tabs only, agent search | M | done: `core/history.ts` (5000 cap), host mirror with run tags `core/hostHistory.ts`, retention sweep (DP7) | app | – (gap in Y5) | – | – |
| B11 | Downloads: progress, staging, resume, quarantine/MOTW, agent task folder | M+A | partial: `core/downloads.ts` (list, org `browser.downloads` block), `native.rs` download confinement; no quarantine/Zone.Identifier on downloads (grep: only the Chromium pack in `engines/chromium.rs`), no resume, no task folder | mac quarantine xattr; win Zone.Identifier stream; lin none; resume via Range; op arg `dir` for task folder | M | H16 | – |
| B12 | Bookmarks: folders, ⌘D, in suggestions | M+A | done: `core/bookmarks.ts`; unchanged | app | – | – | – |
| B13 | Import from Chrome, Edge, Brave, Arc, Vivaldi, Helium, Firefox, Safari (folder or exported ZIP) | M+A | partial (2026-12-31): bookmarks from a file (`core/bookmarkImport.ts`), open tabs from a file (`core/tabImport.ts`), passwords from CSV in Vault; no reading of another browser's profile | per-OS profile discovery; copy SQLite read-only; Chromium cookies decrypt only where the OS key is reachable (mac Keychain, win DPAPI; Chrome app-bound encryption blocks newer cookies), Firefox cookies plain; Safari needs Full Disk Access or Aside-style ZIP | M | PW6 | – |
| B15 | Site permissions (camera, mic, location, notifications) remembered per site | M+A | partial: prompts wired: `core/prompts.ts`, `ui/Prompts.tsx`; desktop `permission` event and `answerPermission` in `auto_gtk.rs`, `auto_win.rs`, `auto_mac_ui.rs`, `engines/chromium/automation.rs`; verified on Linux (Xvfb) and Chromium; macOS and Windows compile-only | mac WKUIDelegate media capture/geolocation; lin WebKitGTK `permission-request`; win `PermissionRequested`; cr CDP `Browser.setPermission` | M | PAR3 | – |
| B15b | HTTP auth prompt | M | partial: `authRequest` event and `answerAuth` (same files); Linux and Chromium tested, macOS and Windows compile-only | mac `didReceive challenge`; lin `authenticate`; win `BasicAuthenticationRequested`; cr `Fetch.authRequired` | S | PAR3 | – |
| B18 | Pop-ups in tab; Mini Popup quick chat over any app (global shortcut) | M+A | partial (2026-12-31): `newWindow` opens a tab; a floating command bar over any app on ⇧⌘K / Ctrl+Shift+K answers a question there (`crates/mini-desktop/src/app.rs`, `frame/palette/floating.ts`); no quick-chat window | small always-on-top window showing the Agent `panel` view (pop-out machinery exists) + global hotkey | M | P1h | – |
| B19 | Inspect Element / web inspector for page webviews | M | partial: Inspect Element via developer mode: `inspectTab` (`apps/browser/src/pages.ts`), inspector window (`native.rs`), `engines/devmode.rs`, org key `devices.allowDeveloperMode`; checked on Linux and Chromium (README), macOS and Windows compile-only | wry devtools: mac `isInspectable`, lin inspector, win `OpenDevToolsWindow`; cr: open target URL in a debug window | S | – | – |
| B19b | CDP subset endpoint for external tools | M | missing: no CDP endpoint (`engines/cdp.rs` is the host's own client) | cr: authenticated loopback proxy to CDP; others: subset shim over H4 ops | L | H4a-d | – |
| B20 | Content blocking (ads, trackers), per-site toggle | M+A | partial (2026-12-31): cut other sites and known trackers of a page by a press, kept per site (`apps/browser/src/xrayCuts.ts`), Labs `labsXray`; Chromium, and the built-in engine on Linux only; no filter list | one Rust matcher crate (adblock-rust, MPL-2.0); mac WKContentRuleList (converted); lin `WebKitUserContentFilter`; win `WebResourceRequested`; cr `Fetch.enable` | L | – | – |
| B21 | Private and agent profiles; per-run personal-tab access | M+A | done: `Tab.private/agent/control` in `core/types.ts`; separate stores per engine | separate stores per engine | – | – | – |
| B21b | Per-run approval to use my personal tabs; per-task Incognito mode | M+A | done: `core/access.ts` per-run grants, `ui/ControlBar.tsx` question, `agent.ts` `incognito` input opens a private agent tab | request kind on first access; agent webviews use `private` store | S | H6 | – |
| B22 | Zoom (done); print, export PDF, crash-twice "Try again" page | M | partial (2026-12-31): zoom per site, print (macOS and Linux dialog, Chromium PDF: `printPage.ts`), a page for a crash and a second crash (`core/pageFailure.ts`); no print on the built-in Windows engine | mac `createPDF`/`printOperation`; lin `WebKitPrintOperation`; win `PrintToPdf`/`ShowPrintUI`; cr `Page.printToPDF`; crash event per engine | M | – | – |
| B23 | Selection menu (Ask, Summarize, Translate, Explain) and lasso (Ask, Copy text, Copy code, Search image, Copy image) | M+A | partial: the Lasso panel (`ui/shell/src/frame/Lasso.tsx`) appears beside selected text in any app that reports it (`mini.ui.reportSelection`, Browser pages via `apps/browser/src/lasso.ts`) and runs Summarize, Translate, Explain, Copy, Search, Save to Notes and Ask the Agent; an area can be dragged (`frame/LassoCapture.tsx`) and sent as a picture where the app answers `mini.ui.onCaptureArea` (the Browser does). Unit-tested only, not yet run in a live shell; no Copy text/Copy code from a picture, no Search image, no local OCR | shell context menu + injected selection script; lasso overlay + `capture` region; text from the vision model by default, local OCR optional (mac Vision, win Windows.Media.Ocr, lin `ocrs`) | M | H4e | – |
| B23b | Editable selection/lasso shortcut list (reorder, add) | M+A | partial: Settings > Lasso (`ui/shell/src/pages/settings/Lasso.tsx`) adds, edits, reorders, disables and deletes shortcuts, with an icon, app and URL scope, and a target (prompt, copy, URL, another app's intent or action); built-ins can be restored. Unit-tested only, not yet run in a live shell | settings list in kv | S | B23 | – |
| B24 | Third-party cookies: Allow / Block all | M+A | partial: `setStorePolicy` op and `create.thirdPartyCookies` (`autoshared.rs`, `auto_*.rs`), `pages.ts` `applyStorePolicy`, setting in Browser; Linux and Chromium tested, macOS and Windows compile-only (Windows may answer `unsupported`) | lin cookie manager policy; win tracking-prevention level; mac rule-list cookie block; cr flag/CDP | S | PAR3 | – |
| B25 | Rename a tab | A | done (2026-12-31): `apps/browser/src/core/tabName.ts`, `ui/RenameTabDialog.tsx` | app | S | – | – |
| B26 | New-tab page: Search / Ask AI, @ context, routine cards, suggested tasks, chat search, unread badges | A | partial: `StartPage` in `apps/browser/src/ui/Pages.tsx` only | app + agent/recipes actions | M | H12, H1c | – |
| B27 | Memory saver on by default (discard idle tabs; pressure aware) | A | partial: `sleepAfterMinutes` setting (`core/types.ts`, `ui/Main.tsx`); no memory-pressure signal | app + OS memory-pressure signal (mac dispatch source, win `QueryMemoryResourceNotification`, lin PSI) | S | – | – |
| B28 | Profiles: several per account, agent-session profile routing, copy extensions once | A | partial: three stores only (personal, agent, private) | per-profile data dirs (mac `WKWebsiteDataStore(forIdentifier:)`, lin/win data dir) + profile switcher | L | – | – |
| B29 | Customizable keyboard shortcuts (browser, popup, extensions) | A | partial: only the Voice/Island global shortcut is remappable (recorder, `shortcuts.rs`); browser keys are fixed in `ui/Main.tsx` | shell keymap registry + Settings page; global ones via desktop (P1h) | M | P1h | – |
| B30 | Tab switcher ordering (MRU vs strip) | A | partial: Ctrl+Tab lists your last five tabs when the Browser has the keyboard (shell and native-page focus: see `docs/CHANGE_REQUESTS.md`, recent-tabs-C-SHELL and C-DESKTOP) | app | S | – | – |
| B31 | Translate selection or page | A | partial (2026-12-31): selected words done (`ui/shell/src/state/lassoActions.ts`); a whole page behind the Labs switch `labsTranslate` (`pageTranslate.ts`) | model call on selection; page via agent | S | B23 | – |
| B32 | Screen capture: viewport, full page, element, free area | A | partial: `capture` op supports viewport, `fullPage`, rectangle and `ref` (`crates/mini-desktop/src/automation.rs`, `auto_gtk.rs`, `auto_win.rs`, `engines/chromium/agentops.rs`); no Browser UI for full page, element or free area | full page: mac `takeSnapshot` + scroll stitch, win/cr `captureBeyondViewport`, lin stitch | M | H4e | – |
| B33 | Default browser registration; open links from other apps | M+A | partial (2026-12-31): `mini://` links open Mini (`Info.plist.in`, `mini.desktop`, `mini.nsi`); Mini cannot be made the default browser | mac `CFBundleURLTypes` + LaunchServices; win capabilities registry (user confirms in Settings); lin `.desktop` MimeType + `xdg-settings` | S | R4 | – |
| B34 | HTTPS-only upgrade, certificate error page, secure DNS, malware list | A | partial: org `browser.httpsOnly` and `blockedDomains` enforced in the Browser (`apps/browser/src/orgPolicy.ts`); no personal HTTPS-first setting, certificate error page or malware list | navigation filter in desktop; local blocklist, no third-party lookup | M | PAR4 | – |

### 1.2 Data controls

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DC1 | Clear browsing data: 6 ranges (15 min to all) x 6 kinds (history, site data/cookies, cache, downloads, autofill, site storage), per store | M+A | done (2026-12-31): cookies, cache and site storage by time and site through `data.clear` (`apps/browser/src/core/clearData.ts`, `ui/ClearData.tsx`), history and downloads; four ranges (hour, today, 7 days, everything), not six | op `data.clear {store, origins?, since?, kinds}`: mac `WKWebsiteDataStore.removeData`, lin `webkit_website_data_manager_clear`, win `ClearBrowsingData`, cr `Storage.clearDataForOrigin` | M | PAR10 | – |
| DC2 | Per-site data view and "Forget this site" | M | partial (2026-12-31): Forget this site (`ui/ClearData.tsx`); no view of what each site keeps | list records per engine; forget by origin | S | DC1 | – |
| DC3 | Delete a chat = delete its transcript, attachments, traces, usage tallies, drafts (keep others) | M+A | done: `deleteConversation` in `apps/agent/src/core/store.ts`, confirm dialog in `ui/Chat.tsx` (messages, attachments, traces, usage, draft, task records, notes, created files) | purge list in agent kv; files in task folder offered separately | S | H1c | – |

### 1.3 Agent harness (chat, runs, tools)

Aside: [tasks](https://docs.aside.com/help/tasks), [permissions](https://docs.aside.com/help/security), [side panel](https://docs.aside.com/help/side-panel).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Chat: full page and side panel, Markdown streaming, conversations | M+A | done: `apps/agent/src/ui/Chat.tsx`, `Panel.tsx`, `core/store.ts` | app | – | – | – |
| H1b | Attach context: @ tabs, all tabs, tab groups, folders, files, selection, lasso, terminal; large paste becomes a file; file drop | M+A | done (2026-12-31): @ for tabs, files and items, file drop (`apps/agent/src/ui/composerAdd.ts`, `fileDrop.ts`) | app + host.fs pick | M | H5 | – |
| H1c | Chat list: pin, rename, search, archive, delete, unread badges, project picker | M+A | done: pin, archive, rename, search, delete, unread (`ui/sidebar.ts`, `ui/Chat.tsx`, `core/store.ts`); real project picker and worktrees supported | app | S | H16 | – |
| H1d | Composer: edit/reorder/resume queued prompts, ↑ recall, Markdown preview, mention chips, quote transcript text, slash commands (`/compact /clear /new /research /think /budget`) | M+A | partial: follow-up queue and `/compact`, skills as `/name` (`core/skills.ts`, `ui/controller.ts`); no queue editing, up-arrow recall, `/clear /new /research /think /budget` | app | M | PAR6 | – |
| H1e | Rich output: TeX math, inline charts and visuals, file/artifact previews (image, PDF, HTML, text), created-files panel (list/grid, open, reveal) | A | partial: Markdown subset, steps, widgets (`ui/markdown.tsx`, `parts.tsx`); no TeX, charts or file previews | app; reveal/open via opener crate per OS | M | H5 | – |
| H2 | Steer and queue (steer stops the current reply at once) | M+A | done: `applySteers` in `core/loop.ts`, queue in `ui/controller.ts` | app | S | – | – |
| H3 | Concurrent runs (1-8), Tasks page: pause, take over, resume, stop, 7-day usage | M+A | done: concurrent runs 1-8 (`core/settings.ts`, `core/control.ts`), Tasks view with pause, resume, stop and 7-day usage (`ui/Tasks.tsx`); take over = pause + open | app + host (task ids) | L | – | – |
| H4a | Page snapshot with stable refs, isolated world | M+A | done: `browser.snapshot.v1` with stable refs; engine-neutral isolated-world `assets/automation/page-agent.js`; built-in Linux (`tools/automation-check.sh`) and Chromium via CDP (`engines/chromium/agentops.rs`); macOS and Windows built-in compile-only | mac WKContentWorld; lin script world; win CDP `Page.createIsolatedWorld` + AX tree; cr CDP | L | PAR1 | – |
| H4b | Trusted input: click, type, fill, press, hover, scroll, select, drag; works in background tabs | M+A | partial: click, type, fill, press, hover, scroll, select (`apps/browser/src/automation.ts`, `engines/input.ts`); trusted input on Linux (GdkEvent), Windows CDP (never run) and Chromium; macOS `NSEvent` input compile-only, scroll and keys without a hardware code fall back to the script | mac NSEvent to the view (objc2); lin synthesized GdkEvent; win CDP `Input.dispatch*`; cr CDP (already in `apps/browser-chromium/src/input.ts`) | L | PAR1 | – |
| H4c | Frames (cross-origin), dialogs, file upload, in-task downloads | M+A | partial: frames, dialogs, file chooser (`answerFileChooser`, `files.pick`) on Linux and Chromium; macOS and Windows compile-only, Windows file chooser added but never run | win/cr CDP; mac `WKFrameInfo` + open-panel delegate; lin per-frame world + file-chooser signal | L | H4a | – |
| H4d | wait_for, console, network log, cookies, evaluate | M+A | done: `browser.console.v1`, `browser.network.v1`, `browser.wait_for.v1`; full network log on Chromium and Windows, resource timing plus hooks (`assets/automation/page-hooks.js`) elsewhere; cross-origin iframe request now in Chromium `network` | console/XHR hooks injected on all engines; full network log on win/cr only, resource-timing elsewhere | M | H4a | – |
| H4e | Screenshot and coordinate interaction (vision fallback) | M+A | done: `browser.screenshot.v1` over the `capture` op (viewport, full page, rect, ref) | `capture` per engine; coordinates via H4b | S | H4b | – |
| H5 | Files: list, find, search, read (PDF, Word, XLSX, RTF, HTML), write, edit, move/trash, approved folders, off-limits paths, checkpoints and Revert | M+A | done (2026-12-31): Files app (`apps/files`), search inside files, PDF, Word and Excel text (`ui/filetext`), checkpoints and going back | new Files app; Rust parsers (zip+xml for docx, calamine for xlsx, lopdf); `trash` crate; off-limits list per OS | L | PAR4 | – |
| H5b | Spreadsheet read and write | M+A | partial (2026-12-31): Excel files are read (`ui/filetext/src/office.ts`); writing one was not checked | calamine + rust_xlsxwriter | M | H5 | – |
| H5c | Interactive command sessions in a task (wait, exit, snapshot) | M+A | done (2026-12-31): `terminal.run.v1`, `input.v1`, `task.run.v1`, `task.follow.v1` (`apps/terminal/manifest.json`) | host.pty | M | T5 | – |
| H6 | Approvals and modes (Ask/Guard, Full, Read only), per-tool Allow/Ask/Deny, org caps | M+A | done: `crates/mini-host/src/dispatch.rs`, `ui/shell/src/pages/requests`; rules page `settings/rules.ts` | host-enforced | – | – | – |
| H6b | First-action-per-site card; review-before-action mode | M+A | done: first sensitive action per site asks once (`apps/agent/src/core/guard.ts`) | request kind with `where: site` | S | PAR2 | – |
| H7 | Prompt-injection guard: untrusted wrapping, scan, escalate to ask, sensitive buttons, exfil checks | M | done: `apps/agent/src/core/guard.ts` untrusted wrapping and Ask downgrade, `apps/browser/src/core/injection.ts` scanner, `agentGuard.ts` | pattern scanner in Browser, mode downgrade (CR A4) in Agent | M | – | – |
| H8 | See and steer on page: cursor, highlight, frame, Pause / Take over / Stop / Hand back | M+A | done: overlay op (`assets/automation`, `overlay` in `ops.rs`), `apps/browser/src/overlay.ts`, `ui/ControlBar.tsx` Pause, Take over, Stop, Hand back | injected overlay (all engines) + control bar in Browser UI | M | H4b | – |
| H9 | Memory: `memory.md`, remember/forget/recall, remembered tasks 30/90/never, change history | M+A | done: memory v2: typed items, scopes, retention, undo log (`apps/agent/src/core/memory/*`, `ui/MemorySheet.tsx`, actions `agent.memory.*`); on branch `instinct-memory` also aliases, a tidy pass that applies and can be undone (D40), a one-pager in the system prompt, daily and weekly digests, and the notes as files with a commit history (D41, `agent.memory.files.v1`, sheet tabs Files and History) | app | – | – | – |
| H9b | Memory from browsing history and chats; overview and diff chips; used silently | A | partial: task outcomes become episodes and unsafe items wait as proposals (`memory/engine.ts`, `safety.ts`); on branch `instinct-memory` the one-pager is the overview and the sheet's History tab shows each change as before and after; nothing reads browsing history, no diff chips in the chat | after PAR5; history source via `browser.history.search.v1` | M | H9 | – |
| H9c | Memory graph and extraction | M | partial (branch `instinct-memory`): a note records what it is about (person, organisation, place or decision) and the file view groups notes by it under `entities/`; the tidy pass files notes this way; no graph view and no extraction from transcripts | after PAR5 | M | H9 | – |
| H10 | Skills: own, team, plugin, built-in; `/name`; Save as skill; skill creator | M+A | done (2026-12-31): own, app and team skills, `/name`, Save as a skill from a chat (`core/skillFromChat.ts`), a skill from a file (`core/skillPackage.ts`) | app; host `GET /api/v1/skills` | – | – | – |
| H10b | Built-in skill library (36 in original, Aside ports and site skills), activation rules, incognito/profile gating | M+A | partial (2026-12-31): starter skills ship with the Agent (`apps/agent/static/skills`, test `starter-skills.test.ts`); no activation rules | content + `mini-activation` matcher | M | H10 | – |
| H11 | Plugins/apps with tools | M | done: app platform (`docs/APPS.md`, `crates/mini-runtime`) | – | – | – | – |
| H12 | Routines: interval/daily/cron, heartbeat (continue a chat), run now, skip overlap, auto-pause, agent can create/pause/resume, suggestions from repeated prompts and history | M+A | done: interval, daily, cron-lite (`crates/mini-host/src/schedule.rs`), heartbeat, run now, overlap skip, auto-pause, agent actions `recipes.routine.*` (`apps/recipes/src/core.ts`); no suggestions from repeated prompts | host scheduler | M | H3 | – |
| H12b | Event-triggered routines and inbox wakes (file change, page change, channel message, webhook) | A | partial (2026-12-31): an app's event or a page change starts a recipe (`recipes.trigger.event.v1`, docs/design/recipes-app-events.md, recipes-page-change.md), Labs | `host.fs` watch exists; add event triggers to scheduler | M | H13 | – |
| H12c | Background host: tray/menu bar, start at login, sleep inhibit while a run is active, missed-run catch-up | M | partial: tray / menu-bar icon, start at login and the process staying alive with no window are done (AK20, D27: `crates/mini-desktop/src/background.rs`, `crates/mini-host/src/background.rs`; `docs/CONTRACT.md` § 9.1a); sleep inhibit while a run is active and missed-run catch-up are still missing | mac status item + LaunchAgent + IOPMAssertion; win tray + Run key + `SetThreadExecutionState`; lin StatusNotifier + XDG autostart + logind inhibit | M | – | – |
| H13 | Watchers: hidden-tab re-open on schedule, text or CSS-selector diff, notify or run task | M | done (2026-12-31): `apps/browser/src/watch`, `browser.watch.*` (docs/design/page-watch.md) | agent-store hidden page + diff in kv | M | H4d | – |
| H14 | Run inspector, traces, replay without model, save as test, `verify_page` replay | M | partial: run inspector and trace (`apps/agent/src/ui/RunView.tsx`), activity export; replay without a model (`tools/replay-agent.mjs`), kept as a test with `--keep` | traces in kv; replay runs recorded actions | M | H4a | – |
| H15 | Rewind and fork | M | done: file restoration and conversation branching (`rewind-files.ts`, `ui/rewind.ts`, `controller.ts`) | implemented | M | H5 | – |
| H16 | Projects and worktree tasks | M+A | done: real project selection, project instructions and worktrees (`project-context.ts`, `controller.ts`) | implemented | M | H5 | – |
| H17 | Compaction, context meter, token budget, retries | M+A | done: `core/compact.ts` (auto at 75%, `/compact`), context meter, token budget (`core/loop.ts`), retries (`crates/mini-caps/src/model/retry.rs`) | – | – | – | – |
| H18 | Thinking effort picker, prompt caching, fast mode | M+A | done: thinking picker (`ui/parts.tsx`), `cache_control` (`model/wire.rs`, `model/mod.rs`); no fast mode | – | – | – | – |
| H19 | Sub-agents (own model, grouped activity), todo checklist | M+A | done: `delegate` and `todo` virtual tools (`core/virtual.ts`, `core/loop.ts`), action `agent.delegate.v1` | app | L | H3 | – |
| H19b | Side chat; tasks message each other (same account or project) | A | partial (2026-12-31): side chat (`apps/agent/src/ui/SideChat.tsx`); no messages between tasks | agent actions + project scope | M | H19 | – |
| H20 | Configurable hooks | M | done: user settings and `.mini/hooks.json` (`hook-config.ts`, `hooks.ts`) | trust and permissions enforced | M | H5 | – |
| H21 | Research mode / Ultrabrowse: 120 steps, plan, cross-check sources in separate tabs | M+A | partial (2026-12-31): Research setting, at least 50 steps (`core/loop.ts`), report with numbered sources (`ui/ResearchReport.tsx`); no 120-step plan or separate-tab cross-check | app | M | H3, H4a | – |
| H21b | Evidence ledger, quote-validated citations, saved Markdown report, isolated research store + egress guard | M | partial (2026-12-31): the report and its sources go to Notes or the clipboard (`ui/ResearchReport.tsx`); no quote check in it, no separate store | separate store; loopback proxy per engine where hookable (win/cr request interception, lin/mac proxy setting) | L | H21 | – |
| H22 | Site playbooks | M | missing: no site playbooks | kv per site | S | H4a | – |
| H24 | MCP server (stdio and HTTP) | M+A | done: `crates/mini-mcp`, `docs/EXTERNAL_AGENTS.md` | – | – | – | – |
| H25 | MCP client: stdio and HTTP servers, consent, secrets, authenticated connectors UI | M+A | done: `crates/mini-host/src/mcp_client.rs` (stdio and streamable HTTP, `mcp.json`, consent, vault references), Settings > MCP servers (`ui/shell/src/pages/settings/McpServers.tsx`), tools as `mcp.<server>.<tool>` actions (`dispatch.rs`) | child processes via `host.process`; tools become actions `mcp.<server>.<tool>` | L | PAR7 | – |
| H26 | WebMCP (`navigator.modelContext`) | M | missing: no WebMCP polyfill (grep `modelContext`: none) | injected polyfill + IPC on every engine | M | H4a | – |
| H27 | Remote channels: Slack, Telegram, Discord, pairing, "Only me", approvals and replies | M+A | partial (2026-12-31): Telegram, Slack, Discord, WhatsApp and iMessage are built with unit tests (`crates/mini-host/src/channels/`, DECISIONS D52-D60); no recorded run against a live bot | bot HTTPS/WebSocket APIs, same on all OS; needs H12c | L | H12c | – |
| H27c | iMessage channel | A | partial | built on the Mac's Messages database and AppleScript (DECISIONS D60), overriding BL4. Costs: macOS only, Full Disk Access, the Automation permission, and the bot is the owner's own Apple ID. One-to-one iMessage text only; never run against real Messages | – | – | – |
| H28 | Image generation and editing; structured output | M+A | partial: image attachments render; no generation or editing (no images op in `crates/mini-caps/src/model`) | `crates/mini-caps/src/model` images op | M | PAR15 | – |
| H30 | OS sandbox for `run_command`; confirm before turning it off | M+A | partial: closed and online commands in `crates/mini-caps/src/sandbox` (docs/dev/COMMAND_SANDBOX.md); Linux tried, macOS written and not run, Windows refuses | mac `sandbox-exec`; lin bubblewrap or Landlock; win job object + restricted token (weaker); fall back to ask each time | L | H5 | – |
| H32 | Question and approval prompts inside a task; wait_for_user (sign-in, MFA, captcha) | M+A | done: `ask_user` virtual tool with wait-for (`core/virtual.ts`, `core/loop.ts`) | request kind `question`; tab shown with Done/Cancel | S | H3 | – |
| H33 | Live task preview, pinned summary panel, session previews, subagent status | A | partial: `ui/RunView.tsx` and Tasks; no pinned summary or session previews | app | M | H3 | – |
| H35 | "Handle with" assistant on Gmail and Slack web messages | A | missing: no site adapters | site adapter injects a button, opens a side-panel session | M | H4a | – |
| H36 | Managed runtimes for the agent (Node, Python, file search) | A | missing: no managed runtimes | downloadable pack like engine packs, verified sha256 | M | H30 | – |
| H37 | Context Awareness: opt-in app-activity and screen capture memory (Mac, Windows) | A | missing: no Context Awareness | needs CU1 capture; off by default; local only | XL | CU1, H9b | – |
| H38 | Notifications (needs OK, finished), completion sound, custom sound | M+A | partial: `notify` cap (`crates/mini-caps/src/notify.rs`), Island activities and native OS notifications (P3d, D27: `crates/mini-host/src/delivery.rs` decides, `crates/mini-desktop/src/notifications/` draws; off by default, glance content unless the person turns on details); no sound options | OS notification API per platform; sound file | S | – | – |

### 1.4 Command palette

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Palette in window | M+A | done: `ui/shell/src/frame/Palette.tsx` (actions, apps, views, settings, ask agent; a pasted `mini://open?app=…&view=…` link opens that view in the active workspace, `state/openLink.ts`, `frame/palette/linkRow.ts`), launcher `frame/Launcher.tsx` (uncommitted, wired to `state/launcher.ts`) | app | – | – | – |
| P1h | Global hotkey and floating palette over any app | M | done (2026-12-31): ⇧⌘K / Ctrl+Shift+K opens a floating bar (`crates/mini-desktop/src/app.rs`, test `palette.floating.ui.test.ts`); the key is fixed; not seen on a Mac or on Windows | mac/win global shortcut API (`global-hotkey` crate), lin X11 grab, Wayland via portal `GlobalShortcuts` where present | M | – | – |
| P2 | Launch apps, window management, system actions | M | partial (2026-12-31): opens the computer's apps (`crates/mini-desktop/src/sysapps.rs`) and places Mini's own window (`frame/palette/system.ts`); no other app's window, no system actions | list/launch installed apps per OS; window actions mac/win only | M | P1h | – |
| P3 | Calculator and unit conversion | M | done (2026-12-31): `ui/shell/src/state/calc.ts`, test `calc.test.ts` | app | S | – | – |
| P4 | Clipboard history (opt-in, skips concealed items, paste into front app) | M | partial (2026-12-31): macOS only, text, in memory (`crates/mini-desktop/src/clipboard.rs`, `state/clipKeep.ts`) | `clipboard` cap (arboard); mac pasteboard type hints, win `ExcludeClipboardContentFromMonitorProcessing` | M | P1h | – |
| P5 | Quicklinks with `{query}` | M | done (2026-12-31): `ui/shell/src/state/quicklinks.ts`, Settings › General | app | S | – | – |
| P6 | Search bookmarks, extensions, open tabs, chats, history | A | partial: actions, apps, views, settings only (`Palette.tsx` `buildItems`), plus the pasted-link row (`frame/palette/linkRow.ts`) | calls `browser.*.search`, `agent.conversations.list` | S | EX6 | – |

### 1.5 Terminal, IDE, modes

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | Terminal view, sessions survive view close | M | done: `apps/terminal`, `crates/mini-caps/src/pty.rs`; uncommitted renderer, keys, paste and settings work in the tree | PTY: unix; win ConPTY | – | – | – |
| T2 | Command history via shell integration (bash, zsh, fish), search, rerun | M | done (2026-12-31): `crates/mini-caps/src/shell_integration`, `apps/terminal/src/shellint.ts`, `history.ts`, `HistoryPicker.tsx`, `rerun.ts` | OSC 133 hooks written by `host.pty`; win PowerShell prompt hook | M | – | – |
| T3 | Find in output; screen-reader scrollback | M | done (2026-12-31): `apps/terminal/src/FindBar.tsx`; setting `screenReader`; not listened to with a screen reader | xterm addon; ARIA live region | S | – | – |
| T4 | Restore sessions after restart; file drop pastes paths | M | partial: a reconnect while the host runs appends only the missed output and keeps the screen (`?after=` stream positions, `pty_stream.rs` `Scrollback`, `ptylink.ts`), a slow client is caught up instead of losing output (`ws.rs`), and an ended pane opens its new session in the folder and under the name it had (`layout.ts` `keepPlaces`); sessions and scrollback do not survive a host restart, no file-drop paths | sessions that outlive the host (a keeper process) and scrollback on disk; drop via shell event | M | – | – |
| T5 | Agent interactive terminal commands | M+A | done (2026-12-31): `terminal.run.v1`, `terminal.input.v1`, `terminal.task.run.v1`, `terminal.task.follow.v1` | host.pty | M | H5c | – |
| X2 | Editor: quick open, go to line, find (done); find in files, diff review, saved-version restore | M | partial (2026-12-31): find in files (`FindInFiles.tsx`); review of changes and Put back behind Labs switches (`gitchanges`) | git via `host.process` | M | H5 | – |
| X2L | LSP: diagnostics, completion, hover, definition, references, rename preview, consent per server | M | partial (2026-12-31): complete for TypeScript, Rust, Python and Go, behind the Labs switch `labsCode` (`apps/editor/src/code`, docs/design/code-help.md) | spawn server via `host.service` | L | X2 | – |
| X3 | Build check and debug sessions (DAP) | M | partial (2026-12-31): run and see errors in the lines, behind Labs switches (`apps/editor/src/run`, `runerrors`); no DAP | `host.service` | L | X2L | – |
| X8 | Single-surface modes: browser, harness, IDE, terminal, shell | M | partial (2026-12-31): `mini --app-window <appId>` opens one app as its own window (`crates/mini-desktop/src/satellite.rs`) | core setting `layout.mode` read by shell; CLI flag | S | C3 | – |

### 1.6 Vault, passwords, TOTP, passkeys

B16 base is `partial`. Aside: [password manager](https://docs.aside.com/help/password-manager).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PW1 | Vault with logins, API keys, notes; fill on matching https site only | M+A | done: `crates/mini-caps/src/vault.rs`, `vault_cap.rs` list/fill/use, `fillCredentials`; vault key now on the keyring (`crates/mini-host/src/vaultkeys.rs`) | app | – | – | – |
| PW1b | Save-on-submit offer; update changed password | M+A | done (2026-12-31): `apps/browser/src/loginSave.ts`, `vault.login.save.v1` | injected submit detector sends staged item host-side; app only sees site and username | M | PW1 | – |
| PW2 | Unlock with Touch ID / Windows Hello / OS credential | M+A | partial (2026-12-31): Touch ID on a Mac and polkit on Linux before a fill, off by default (`crates/mini-host/src/biometric.rs`); no Windows Hello | mac LocalAuthentication; win `UserConsentVerifier`; lin polkit or fprintd, else re-enter passphrase | M | – | – |
| PW3 | Agent access policy: always / while unlocked / never, per-item override, none in Incognito | M+A | missing: no agent access policy per item (`vault_cap.rs` has none) | policy in vault item metadata, enforced in `vault/fill` | S | PW1 | – |
| PW4 | TOTP: store seed, generate codes, fill, scan 2FA QR, agent enrolls authenticator | M+A | partial (2026-12-31): codes are made and shown (`crates/mini-caps/src/totp.rs`, `apps/vault/src/Codes.tsx`), a QR code is read (`qr.ts`); filling one into a page was not checked | RFC 6238 in vault; QR via page screenshot decode | M | PW1 | – |
| PW5 | Passkeys: references and hand-off to the engine's own flow (done everywhere), and Mini as authenticator for any site | M+A | missing: no passkey item kind (`ui/shell/src/pages/settings/vaultLogic.ts` has login, api_key, note) | hand-off: all engines; authenticator: mac needs Apple entitlement, lin engine lacks WebAuthn, win plugin-authenticator API only | M (hand-off) | PW1 | BL1 (authenticator) |
| PW6 | Import: CSV, Chrome, Bitwarden, NordPass, Proton Pass (incl. passkeys), Apple Passwords | M+A | done (2026-12-31): ten CSV formats and undo (`apps/vault/src/importFormats.ts`, `importUndo.ts`) | parsers in `mini-caps`, preview before commit | M | PW1 | – |
| PW7 | Export, recovery key, reset vault, regenerate key | M+A | partial: encrypted `.minibackup` includes the vault (`crates/mini-host/src/backup.rs`), recovery key and passphrase for data protection (`ui/shell/src/pages/settings/Privacy.tsx`, `crates/mini-seal/src/recovery.rs`); no vault-only export, reset or key regeneration | encrypted export; recovery key wraps vault key | M | PW1 | – |
| PW8 | External password managers (NordPass, Apple Passwords, others) | A | missing: no connectors | vendor CLIs or exported files only; no private APIs | M | PW3 | – |
| PW9 | Payment cards; autofill in hosted payment iframes; confirmation gate for pay/post/send | M+A | missing: no payment cards | frame-aware fill (H4c) | M | H4c | – |
| PW10 | Password generator, strength check | M | done (2026-12-31): `apps/vault/src/core.ts` `generatePassword`, `healthCore.ts` | app | S | PW1 | – |
| PW11 | Credential-use receipts and access log | M+A | partial: activity log for `vault.fill`; no receipts view | bounded receipts without secrets | S | PW1 | – |
| PW12 | Per-URL match controls; suggestions from all unlocked vaults; locked vault still lists matches | A | missing: no per-URL match rules | match rules in item metadata | S | PW1 | – |

### 1.7 Sync, accounts, providers, enterprise

Aside: [devices and sync](https://docs.aside.com/help/devices), [AI providers](https://docs.aside.com/help/ai), [privacy](https://docs.aside.com/help/privacy).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | Providers: Anthropic, OpenAI, OpenAI-compatible, Ollama; keys in vault; routing | M+A | done: `crates/mini-caps/src/model` | – | – | – | – |
| S1b | Presets: xAI, Vercel/Cloudflare AI Gateway, OpenRouter, Google, LM Studio, DeepSeek, Kimi, GLM; live model catalog; model picker with thinking effort | A | partial: OpenAI-compatible, Ollama, `models` catalog op, thinking picker in Agent; no presets list (`ui/shell/src/pages/settings/modelsLogic.ts`) | presets in Settings > Models; `model/models` catalog | S | – | – |
| S2 | Subscription sign-in (ChatGPT, Claude, GitHub Copilot, Kimi Code, Grok, Qwen) | M+A | n.a.: not implemented; BL3 | none; API keys stay | – | – | BL3 |
| S3 | Mini account OIDC sign-in to a portal | M | missing: `crates/mini-host/src/portal.rs` password and invite only; no OIDC flow | OIDC code flow with PKCE in system browser | M | – | – |
| S4a | Personal sync core: E2E encryption, device keys, op log, conflict rules | M+A | missing: no `mini-sync` crate | new crate `mini-sync`; server side inside `mini portal` personal space; same code on all OS | XL | S3 | BL7 |
| S4b | Sync data: bookmarks, history, open tabs, groups, pinned, profile names/icons | A | missing: depends on S4a | adapters in Browser | L | S4a | – |
| S4c | Cookie sync (opt-in) | A | missing: `cookies.export/import` ops exist (Linux, Chromium, macOS, Windows); no sync | `cookies.export/import` ops exist | M | S4a | – |
| S4d | Vault sync (logins, passkey references) | M+A | missing: depends on S4a | vault records as encrypted ops | M | S4a, PW7 | – |
| S4e | Recovery: recovery key, reset, repair, legacy-password recovery | A | missing: depends on S4a | wrap sync key | M | S4a | – |
| S4f | Device list, sign out a device, approve CLI/device login by code | A | partial: org device list and approval (`crates/mini-portal`, `devices.approval`, migration 6, `apps/portal/src/sections/Devices.tsx`); no personal devices | personal devices in portal | M | S4a | – |
| S5 | Team portal client | M | done: `crates/mini-host/src/portal.rs`, setup codes, pending-approval state | – | – | – | – |
| S6a | Portal SSO (OIDC) | M | missing (2026-12-31): OIDC settings can be stored (`crates/mini-portal/src/service/oidc.rs`), but sign-in was removed until the answer is checked with the provider (docs/PORTAL_API.md) | portal login via OIDC | M | S3 | – |
| S6b | SCIM 2.0 provisioning | M | partial (PL-47): group-to-workspace-role mappings with preview, idempotent apply, outage guard and a per-group route (`crates/mini-portal/src/service/idp.rs`, `docs/PORTAL_API.md` Enterprise governance, `apps/portal/src/sections/IdentityGroups.tsx`, `tools/e2e/idp-onboarding.e2e.mjs`); a SCIM 2.0 `/Users` and `/Groups` bridge that calls it is not built | portal endpoints | M | S6a | – |
| S6c | Postgres backend | M | missing: SQLite only (`store/sqlite.rs`) | `store/` trait (SQLite today) | L | – | – |
| S6d | Audit log signed webhook, rate limits, TLS flags | M | partial (2026-12-31): audit log, retention and rate limits (`crates/mini-portal/src/ratelimit.rs`); no signed webhook, no TLS flags | portal | M | – | – |
| S7 | Org policy enforcement (agent, browser, data, models, devices keys) | M | done: `GET /api/v1/policy` reader `crates/mini-host/src/policy.rs` with per-key enforcement labels; enforced: agent.domains, models.* (`mini-caps/src/model/policy.rs`), data.retention.*, browser.* and dashboard.* in apps, devices.approval, allowDeveloperMode; still `none` for features that do not exist (allowExtensions, allowExport, syncEnabled, blockAfterDays, requireEncryption) | `GET /api/v1/policy`; each consumer enforces | M | PAR4 | – |
| S8 | OAuth for HTTP MCP servers | M+A | done (2026-12-31): `crates/mini-host/src/mcp_oauth.rs`, `mcp_sign_in.rs` | OAuth in host, token in vault | M | H25 | – |
| S9 | Org model gateway with budgets (reserve, settle, idempotency) | M | partial (2026-12-31): the portal passes model calls on, with an allow-list and budgets held while a call runs (`crates/mini-portal/src/gateway_proxy`); a call repeated with the same key was not checked | portal-side proxy; client points `model` at it | L | S6a | – |
| S10 | Usage and cost page, monthly credit/token usage, CSV download | A | partial: 7-day runs and tokens in `apps/agent/src/ui/Tasks.tsx`; no cost, monthly view or CSV | activity + model usage records | M | H3 | – |
| X1 | Team board; run a task with my agent, Review landing, lead approval for high risk | M | done (2026-12-31): an agent works on an assigned task after a person approves it (`apps/teamboard/src/TaskSheet.tsx`, `AssignedAgentPlanReview.tsx`) | agent action from board | M | H3 | – |
| E1 | Shared read-only conversation snapshots (revocable link, redaction, org scope) | M+A | missing: no shared snapshots | portal stores sanitized snapshot; link expires | M | S6a | – |
| E2 | Managed deployment config (MDM profile, Group Policy, managed-JSON on Linux) | M | missing: no managed config reader (policy comes from the portal only) | policy file read at start | M | S7 | – |

### 1.8 Computer use

Aside: [components changelog, Oct 23](https://docs.aside.com/changelog/components). Original: optional cua-driver over MCP.

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CU1 | Desktop control capability: screenshot, windows, accessibility tree, mouse, keyboard | M+A | partial (2026-12-31): macOS, reads one window and presses or fills a control (`host.desktop`, Labs `labs.desktop`); no screenshot, pointer or keys | new crate `mini-computer`; mac AX + ScreenCaptureKit; win UI Automation + Windows Graphics Capture + `SendInput`; lin X11 (XTest, AT-SPI) and Wayland (xdg-desktop-portal RemoteDesktop/ScreenCast) | XL | PAR7 (stopgap) | – |
| CU2 | Permission onboarding per OS (macOS Accessibility and Screen Recording, Wayland prompt) | M+A | missing: no `crates/mini-computer` or `apps/computer` | stable self-signed identity so macOS keeps grants across updates (R1) | M | CU1 | – |
| CU3 | Live preview, per-action approval, takeover | M+A | missing: no `crates/mini-computer` or `apps/computer` | app preview from CU1 frames | L | CU1 | – |
| CU4 | App mentions and allowlist; org desktop policy | A | missing: no `crates/mini-computer` or `apps/computer` | policy key `desktop` | S | CU1, S7 | – |
| CU5 | Channel agents can use computer use and approve actions | A | missing: no `crates/mini-computer` or `apps/computer` | via H27 | M | CU3, H27 | – |

### 1.9 Extensions

Aside is Chromium-based and the original used WKWebExtension; neither documents API-level compatibility.

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EX1 | Load unpacked and `.crx` extensions in the Chromium pack | M+A | missing: Chromium pack manifest `features.extensions: null` (`apps/browser-chromium/manifest.json`); no `--load-extension` | `--load-extension` works in Chrome for Testing/Chromium; popups as extra targets in off-screen mode | L | – | – |
| EX2 | Chrome Web Store install and signature-verified updates | M+A | missing: BL5 | CRX3 verification; store endpoint | M | EX1 | BL5 |
| EX3 | Built-in engine, macOS | M | missing: no `WKWebExtension` code | WKWebExtensionController via objc2 (macOS 15.4+) | L | – | – |
| EX4 | Built-in engine, Windows | A | missing: no WebView2 extension code | WebView2 browser-extension APIs | L | – | – |
| EX5 | Built-in engine, Linux | M | missing: no code; Chromium pack is the route | offer Chromium pack ("Reopen in Chromium") | – | EX1 | – |
| EX6 | Toolbar buttons, popups, options, permission prompts and grants, "For agents" switch | M+A | missing: depends on EX1 | Browser UI + request kind | M | EX1 | – |
| EX7 | Extension keyboard shortcuts; palette search of extensions | A | missing: depends on EX6, B29, P6 | B29, P6 | S | EX6 | – |
| EX8 | Safari `.appex` extensions | M | n.a.: needs Apple Developer signing; BL1 | – | – | – | BL1 |

### 1.10 CLI, MCP, REPL

Aside: [developers](https://docs.aside.com/help/developers).

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | `mini open/snapshot/click/tabs/text` shortcuts; generic `mini call` | M+A | done (2026-12-31): `mini open/tabs/snapshot/click/text` (`crates/mini/src/shortcuts.rs`) | thin wrappers over actions | S | H4a | – |
| C2 | `mini ask [--json --chat --project --research --think --mode -m]`, `chats`, `activity`, `runs`, `approve`, `pause/resume/takeover/stop`, `rewind`, `fork`, `usage`, `traces`, `replay`, `tests` | M+A | partial: `ask` (`--chat`, `--mode`, `--plan/--review`, `--model`, `--json`), `runs` (list, `get`, `stop/pause/resume`, `steer`), `usage`, `chats`, `activity` and `requests wait <id>` exist (`crates/mini/src/agentcmd.rs`, `shortcuts.rs`); `requests approve\|deny` is dropped by design (the decide route takes the shell token only) | `--project/--research/--think`, `takeover`, `rewind`, `fork`, `traces`, `replay`, `tests`; streaming | M | PAR11 | – |
| C3 | Modes: `mini browser/harness/ide/terminal/terminal-ui/shell` | M | partial (2026-12-31): `mini --app-window <appId>` only | sets `layout.mode` (X8) | S | X8 | – |
| C4 | `mini doctor [--json]`, shell completions | M | done (2026-12-31): `crates/mini/src/doctor.rs`, `completions.rs` | reads `runtime.json`, providers (offline) | S | PAR11 | – |
| C5 | `mini tasks`, `plugins`, `skills list/show/install`, `import`, `bookmarks`, `sync` | M+A | partial (2026-12-31): `mini app …`, `skills` (list, get, stub), `accounts`, `backup`, `restore`; no `tasks`, `plugins`, `import` or `sync` | wrappers | S | H10, B13 | – |
| C6 | UI shots | M | done: `tools/shell-shots.mjs`, `tools/ui-audit.mjs` | – | – | – | – |
| C7 | REPL: command lines and Playwright-shaped scripts (`mini repl`) | M+A | partial (2026-12-31): `mini repl` takes Mini's own commands (`crates/mini/src/shortcuts.rs`); no Playwright-shaped scripts | parser over H4 actions; strict locators from snapshot | M | H4a | – |
| C8 | Keep/resume CLI sessions, default account/profile, update check (`mini update`) | A | missing: no update check | sessions in kv; update via R2 | S | R2 | – |

### 1.11 Voice

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V1 | Talk to Mini; transcribe; turn goes into the chat | M | done: `apps/voice/src/controller.ts`, `model/transcribe` | WebView mic bridge | – | – | – |
| V1b | Barge-in; 90 s idle stop; "say what it's doing" | M | done (2026-12-31): barge-in, an idle stop after 90 s (`apps/voice/src/controller.ts` `bargeIn`, `IDLE_STOP_MS`) and the setting `narrate` (`core/narration.ts`) | app | S | – | – |
| V2 | Speech out; on-device neural voice | M | done (2026-12-31): a voice on this computer that the person downloads (`crates/mini-caps/src/speech.rs`), a provider's, or the system's | Piper pack via `host.service` | M | – | – |
| V3 | Voice island | M | done: `apps/island` (merged Island and Voice, 2D canvas orb with fold, `ui/orb.ts`, `ui/fold.ts`) and `apps/voice` | WebGL orb in webview | M | – | – |
| V4 | Voice stage (WebGL night scene) | M | partial: night scene drawn on 2D canvas (`apps/island/src/ui/draw.ts`, `scene.ts`), not WebGL | WebGL | S | V3 | – |
| V5 | Live activities in the top bar | M | done: `island` event (CONTRACT § 7), Island activities (`ui/shell/src/state/islandActivities.ts`) | – | – | – | – |
| V6 | Local speech-to-text option (whisper.cpp pack) | A | done (2026-12-31): Whisper and others through `crates/mini-caps/src/speech.rs`, downloaded when the person chooses one | `host.service` pack behind OpenAI-compatible endpoint | M | – | – |

### 1.12 Privacy, release, settings, onboarding, performance

| ID | Feature | Src | Status (evidence) | Cross-platform approach | Size | Deps | Blocked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Y1 | Egress inventory (static doc + `mini doctor --egress`) | M | partial (2026-12-31): `mini doctor --egress` (`crates/mini/src/doctor.rs`); no written inventory | doc + test that lists outbound hosts | S | – | – |
| Y2 | Per-request provider egress receipts | M | partial: external ops flagged (`crates/mini-caps/src/model/mod.rs`); no per-request receipt | receipt record per call | S | – | – |
| Y3 | Sealed (encrypted) conversations and agent data | M | done: `crates/mini-seal` wired into `mini-store`, `mini-host` (sealed kv, activity, requests, history, vault), OS keystore or passphrase; macOS Keychain and DPAPI compile-only | key in OS keystore (mac Keychain, win DPAPI, lin Secret Service, else passphrase) | M | – | – |
| Y4 | Secrets never reach the model | M+A | done: vault `use` host-internal, `fillCredentials`, secret screening in memory (`memory/safety.ts`) | – | – | – | – |
| Y5 | Retention limits (history 90 d, activity, traces), uninstall purge docs | M | done: retention setting and daily sweep (`crates/mini-host/src/retention.rs`), org caps, uninstall purge | settings + sweeper | S | – | – |
| Y6 | No telemetry by default; opt-in crash/analytics toggle | A | partial: no telemetry; no opt-in toggle | opt-in setting, documented | S | – | – |
| R1 | Signing: stable identity on macOS, Authenticode on Windows | M+A | partial: `.github/workflows/release.yml` signs when secrets exist, `tools/make-signing-identity.sh`; no certificates; BL1, BL2 | macOS self-signed stable identity as fallback | M | – | BL1, BL2 |
| R2 | Self-update: Ed25519-signed manifest from portal, verify, swap at quit, update notices | M+A | partial (2026-12-31): verified download, Install and restart on macOS and Linux with a way back (`crates/mini-host/src/app_update*.rs`); needs a release built with the owner's key; never pressed in a real window | mac swap `.app`; win silent per-user installer; lin AppImage replace or notify for `.deb` | L | R4 | BL8 |
| R3 | Release provenance: notices, license audit, SBOM, size gate | M | done: `THIRD_PARTY_NOTICES.md`, `tools/third-party-notices.mjs --check`, cargo-deny in `release.yml`, CycloneDX SBOM, `mini --licenses`, Settings > About; size gate is under F3 | cargo-about + license-checker | S | – | – |
| R4 | Installers: DMG, NSIS, deb, AppImage | M+A | partial (2026-12-31): DMG, NSIS, MSIX, deb, tarball and AppImage built in the release rehearsal (docs/RELEASING.md); nothing published to a store | – | – | – | – |
| R5 | `.minipkg` publisher signatures | – | partial (2026-12-31): `mini app sign` and the check in `crates/mini-trust`; a signature is not required | Ed25519 publisher keys | M | – | – |
| R6 | Homebrew and winget listings | M+A | partial: templates exist: `packaging/homebrew/mini.rb`, `scoop/mini.json`, `winget/*`; not published; BL1 for official cask | own tap works; official cask expects notarization | S | R1 | BL1 |
| R7 | Engine pack updates (new Chromium versions) | A | partial: pack manifest versions, `minUpstream`, signer pins and staleness check (`crates/mini-host/src/engines/mod.rs`); no update flow | update check | S | R2 | – |
| R9 | Windows ARM64 and Linux arm64 builds | A | missing: no Windows ARM64 or Linux arm64 job in `build.yml` or `release.yml` | CI runners | M | R4 | – |
| G1 | Settings page | M+A | done: `ui/shell/src/pages/settings` (12 sections) | – | – | – | – |
| G2 | Tool Allow/Ask/Deny rules (incl. MCP, plugin tools) | M+A | done: `settings/rules.ts` Allow/Ask/Deny by pattern; MCP tools are actions under the same dispatcher (`dispatch.rs`) | – | S | H25 | – |
| G3 | Diagnostics bundle, crash report | M | partial (2026-12-31): Copy diagnostics (`pages/settings/Diagnostics.tsx`), `mini logs`, a host crash written to the log; no bundle | zip of logs without secrets | S | – | – |
| G4 | Settings grouped by topic with search; Appearance page; Plan and usage | A | partial: grouped sections (`settings/index.tsx`), Developer and About; no search, plan or usage page | app | S | S10 | – |
| G5 | In-app feedback (category, docs search first, service status) | A | missing: no feedback entry | link to issue tracker; no hosted service | S | – | – |
| O1 | Welcome tour (WebGL stage, voice and shortcut setup) | M | partial: `ui/shell/src/pages/onboarding` (welcome, engine, apps, recovery key); no voice or shortcut setup, no WebGL stage | web | S | – | – |
| O2 | First-run guidance | M | done: first-run flow | – | – | – | – |
| O3 | First-run flow: optional sign-in, import, password setup, first task, suggested tasks from history | A | partial: engine choice, apps, recovery key; no import, first task or suggestions | app | M | B13, PW6 | – |
| X6 | Themes (five auras, light/dark) | M | done (2026-12-31): theme packs and a gallery (`ui/shell/src/pages/themes`) | CSS | S | – | – |
| F1 | Startup ≤ 1000 ms; idle CPU ≤ 1%; idle RSS | M | done: headless budgets, PARITY § 6.3 | – | – | – | – |
| F3 | Binary size (25 MB own gate) | M | partial: `target/release/mini` is 24.81 MiB (26,011,392 bytes, 2026-12-05, macOS arm64; 99.2% of the gate, see docs/research/browser-perf-2026-12-05/impl-binary-size.md), under the 25 MB gate; no size check in CI | track per wave | – | – | – |
| F7 | Cross-platform bench harness: window paint, per-tab RSS, snapshot 3000 rows ≤ 400 ms, 2-tool task ≤ 1500 ms | M | partial: `tools/terminal-bench.mjs`, `tools/island-signal-bench.mjs` (Linux only); no window paint, per-tab RSS or snapshot bench | `tools/` bench on mac/win/lin runners | M | H4a | BL6 |
| Z1 | Accessibility audit (VoiceOver, NVDA, Orca): shell, terminal, chat | M | partial: `tools/ui-audit.mjs` (target size, alignment, 4 sizes x 2 themes); no VoiceOver, NVDA or Orca pass; BL6 | audit + fixes | M | – | BL6 |

### 1.13 Not applicable (Aside hosted service or not shipped)

| ID | Feature | Src | Status | Reason |
| --- | --- | --- | --- | --- |
| N1 | Aside account, plans, billing, paywalls, referral, plan models | A | n.a. | commercial service; Mini uses own keys or an org gateway (S9) |
| N2 | Cloud devices, cloud routines, cloud handoff | A | n.a. | Aside lists it as coming soon |
| N3 | Dia Live Groups, built-in Gmail/Slack/Notion | M | n.a. | original says add MCP servers (H25) |
| N4 | iOS and Android | – | n.a. | later, per ARCHITECTURE.md |
| N5 | Mac App Store / Microsoft Store builds | – | n.a. | not requested |

### 1.14 Roll-up

**Superseded 2026-11-08:** the counts in this section are the Wave 7 start figures (24 done, 60 partial, 114 missing, 7 n.a.). Current counts are in "Status 2026-11-08" at the top; the theme split below was not recomputed.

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
| 10B Channels and background | H27 (Slack, Telegram, Discord), H12c, B28 profiles, H38 sounds | `crates/mini-host/src/channels/**` (built there, not in the `apps/channels/**` first planned: DECISIONS D52), `crates/mini-desktop/**`, `crates/mini-host/src/engines/**` | Paired Telegram test bot (owner supplies token) runs a task; "Only me" ignores others (**not yet run**, 2026-12-10: the Telegram channel is built and tested against fakes only; Slack and Discord are not built); tray, autostart and sleep inhibit verified on each OS; profile switch isolates cookies | 7 wk |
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
| BL4 | H27c iMessage channel | Apple offers no API for incoming messages. Overridden by the owner (DECISIONS D60): built by reading `chat.db` and sending through AppleScript, at the cost of macOS only, Full Disk Access, the Automation permission, and the bot being the owner's own Apple ID | Apple publishes one, and those costs go |
| BL5 | EX2 Chrome Web Store install | Store terms for third-party browsers need the owner's decision | Owner confirms; until then Load unpacked and `.crx` files only |
| BL6 | Acceptance on macOS and Windows; F7, Z1 | Lanes run on Linux; no Windows machine is verified (CR D8) and no macOS | CI runners with a desktop session, or the owner (or a tester) runs the manual checklists in each wave |
| BL7 | S4a hosted sync | Cross-device sync needs a reachable `mini portal` (domain, TLS). Self-hosted, so not a provider block | Owner provides a host name and TLS (or a tunnel); LAN-only use works without |
| BL8 | R2 first release | The update-signing private key must be created and kept offline by the owner | Owner generates the Ed25519 key; public key is compiled in |

Also out of scope and not tracked: Aside's hosted plans, billing and cloud devices (N1, N2); iOS and Android (N4).

## 4. Order of value

If lanes must be cut, keep this order: Wave 7 (safety and a usable agent), then Wave 8 (data controls, import, vault, CLI, updates), then Wave 9 (palette, windows, files, terminal), then Wave 10 sync and channels, then 11, then 12. Waves 7 and 8 close every P0 in PARITY.md except signing certificates (BL1, BL2).
