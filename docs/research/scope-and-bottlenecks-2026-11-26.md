# Mini: feature scope and architectural bottlenecks

Date: 2026-11-26. Covers the whole of Mini, not one design draft.

## How this was produced

- Two passes of read-only code review: 9 agents, then 21 deeper ones, each on one area.
- **Nothing was built, run, tested or changed.** Every timing, capacity figure and exploit path below comes from reading code and docs.
- "Verified" means an agent read it at the cited file and line. "Inferred" means a conclusion drawn from what was read. Claims are verified unless marked inferred.
- Paths are relative to the repo root unless they start with a crate or app name.
- Measured numbers (binary size, RAM, latency) are quoted from `docs/performance/PERFORMANCE-2026-11-17.md` and `docs/research/BROWSER_ENGINES.md`, not re-measured.

## 1. What Mini is

A local-first desktop platform shipped as one Rust binary, `mini`, with a declared scope of "all features of original Mini and Aside" (2026-11-07).

| Part | What it does | Size |
|---|---|---|
| `mini-host` | HTTP and WebSocket API on `127.0.0.1`, packages, approvals, scheduler, relay, engines | 77k lines |
| `mini-portal` | Accounts and organisation server on SQLite | 61k lines |
| `mini-desktop` | Native window and webviews (wry/tao) | 28k lines |
| `mini-caps` | Capability providers: files, terminal, vault, model, fetch, speech | 17k lines |
| `mini-store`, `mini-seal` | Local SQLite store and sealed (encrypted) values | about 10k lines |
| `mini-runtime` | QuickJS runtime for app workers | 1.2k lines |
| `mini-contract`, `mini-mcp` | Shared types; MCP server for external agents | |
| `ui/shell`, `ui/kit`, `sdk/` | Shell UI, component kit, app SDK | shell about 77k lines |
| `apps/` | 26 bundled apps, each a `.minipkg` | 5.4 MB packed |

## 2. Feature scope and real state

### 2.1 By area

| Area | State |
|---|---|
| Shell and workspaces | Shipped: workspaces, sidebar layouts, approvals, activity, settings, command palette with calculator and quicklinks, global hotkey |
| Bundled apps (26) | Agent, Browser, Chromium engine, Builder, Canvas, Capital, Check-in, Creative, Dashboard, Editor, Files, Focus, Island, Moldable, Notes, Portal, Reader, Recipes, Remote, Schedule, Sysmon, Teamboard, Terminal, Theme Dusk, Vault, Voice. Voice Island is retired (PL-21) |
| Agent | Chat that drives other apps' actions; rewind, forks, delegation, sub-agents, hooks, compaction, budgets, memory, skills, MCP client. Parity doc scores it 32%, but that score is stale |
| Browser | Tabs on the system webview, private and agent profiles, page tools, prompt-injection guard, site permissions, DevTools in developer mode. Optional Chromium engine as a screencast |
| Vault and data protection | Sealed storage, retention, recovery key at first run, history sealing and clearing |
| Portal and organisations | Accounts, orgs, workspaces, projects, roles, package registry with approval, federation between orgs, OIDC sign-in, team skills. No password reset (PL-64) |
| Remote access | Relay through a Cloudflare tunnel, pairing links, remembered devices, remote environments. Browser sign-in is a draft spec |
| External agents | `mini mcp` ships; MCP client ships |
| CLI | `mini serve`, `portal`, `mcp`, `call`, `logs`, `app install`, `ask`, `doctor`. `app dev/test/sign/publish` are not built |
| Third-party apps | `.minipkg` install, update with 24-hour rollback, dev link. SDK is not publishable |
| Distribution | Unsigned beta downloads for macOS, Linux, Windows. No self-update, no code signing |

### 2.2 The tracking docs are out of date

`PUNCHLIST.md` was written on 2026-11-08 and about 1,500 commits have landed since. All 76 rows (PL-1 to PL-64, PAR1 to PAR12) were checked against current code:

| Verdict | Rows |
|---|---|
| Done | 47 |
| Partial | 22 |
| Blocked on a manual run or the owner | 6 |
| Open | 1 (PL-64, Portal password reset) |

- **Listed open, actually done:** PL-1, 5, 6, 8, 9, 11, 14, 19, 20, 22, 36, 38, 41, 43, 44, 45, 50, 51, 61, 62; PAR1, 2, 3, 4, 6, 7, 11, 12.
- **Listed done, gaps remain:** PL-33 (Chromium "remember" choices are lost on restart), PL-46 (no grouping by run or per-run delete).
- **Listed done, never run:** PL-30, 31, 32 need a Mac or Windows machine.
- **Blocked on the owner:** PL-35, PL-58 (signing identity), PL-60 (licence checklist), part of PAR9 (certificates).
- **Stale rows:** PL-63 says waves 8–12 have not started, but Files, TOTP, SSO routes, `mini ask` and `mini doctor` exist. PARITY rows B19 (DevTools) and H7 (prompt-injection guard) are also out of date.

Still genuinely unbuilt: Mini self-update, package publisher signatures, Postgres for the Portal, per-org quotas, ad blocking, sync, computer use, browser extensions, importers, language packs with language servers, Notes as `.md` files, team memory, per-site data clearing.

### 2.3 Platforms

- **Linux:** the only platform with a runtime desktop check (Xvfb), a real WebKitGTK cookie test and an installer test.
- **macOS and Windows:** CI compiles them and runs unit tests. The manual checks in `crates/mini-desktop/README.md` are written but have not been run. Windows has no test machine available.
- **Wayland:** the global-shortcut portal path is compiled, not run.

## 3. Bottlenecks, ranked

Ranking is by how much each limits the product. "Local" means a contained fix; "structural" means a design change.

### 3.1 One owner, one process, one device (structural)

- `Actor::User` carries no identity (`mini-contract/src/lib.rs`), and no table has an owner or account column. About 180 permission checks assume a single person.
- Every remote session resolves to the same owner. Several people on one host would need per-user identity, policy and data separation.
- Approvals, sessions, pending UI prompts and install reviews live in process memory (`state.rs:73-149`).
- The store schema has no tombstones, row versions, device ids or change feed, so multi-device sync has no foundation yet. Activity and history (append-only, UUIDv7 ids) could merge as they are.
- **Works today:** one host process per person, each with its own profile. That already isolates the database, vault, keys and engines.

### 3.2 App workers cannot stream or keep state (structural)

- Each worker call gets a fresh QuickJS context; nothing survives between calls except compiled bytecode (`mini-runtime/src/lib.rs:1-9`, `:1025`).
- Streams are collected into one array before the worker sees them, capped at 100,000 chunks (`lib.rs:551-560`).
- Actions cap at 600,000 ms. Threads run calls cooperatively, so one call that spins the CPU blocks every other call on its thread until the deadline. The queue is unbounded with no "busy" error.
- The heap limit is 64 MB, global, not settable per app. `CONTRACT.md:549` says 16 MB, which is the widget budget.
- **Consequence for the Agent:** a headless run (bot, schedule, webhook) is aborted 5 s before the cap and ends `stopped` (`apps/agent/src/core/loop.ts:457`). Resume data is saved, but only the window finds and resumes interrupted runs (`controller.ts:3818-3847`). Headless runs also have no budget prompt, attachments, pins, plan mode or mail.
- The Agent loop is one closure of about 2,300 lines (`loop.ts:814-3128`), and no test runs it against both the window and worker adapters.
- **Contained fix:** a streaming bridge is about 100 lines (inferred). Long-lived stateful workers would be a different design.

### 3.3 The platform is not open to outside developers yet (mixed)

- **SDK cannot be published:** `@mini/sdk`, `@mini/types` and `@mini/kit` are `private`, export raw `.ts`, and use `workspace:*` dependencies. The app template depends on the repo layout.
- **No package signing on the host:** the host trusts a package because of where it came from. Ed25519 catalogue signing exists in the Portal (`mini-portal/src/catalog_bundle/mod.rs`), but the host never calls it.
- **Rust and TypeScript types are synced by hand:** nothing derives a schema. Current drift:
  - TS `CapabilityId` lacks `storage.person` and `speech`.
  - TS `ErrorCode` lacks `rate_limited`.
  - Nine event types are in neither contract doc.
  - Seven capabilities have no typed SDK wrapper.
- **Uncommitted drift right now:** the working tree adds `"speech"` to `CAPABILITIES` (`mini-contract/src/lib.rs:532`), but `manifest.schema.json` was not regenerated. The test at `schema.rs:218` should fail (not run).
- **Bundled apps get privileges by id:** 28 grouped sites branch on app identity. A second Agent app could not get `models.changed`, remote prompts, relay `agentRuns` or portal work dispatch. The shell has at least 40 hard-coded `dev.mini.*` references, 14 for the Browser.
- **Doc and code disagree:** `CONTRACT.md:156` says `portal.api` is first-party only; the host grants it like any capability (`api.rs:435`, `caps.rs:192`).
- **Sound:** no way was found for a third-party package to spoof a `dev.mini.*` id. First-party status rests on bytes matching the built-in catalogue (`apps.rs:611`, `:680-690`).
- **No version negotiation:** `minHost`/`maxHost` are checked at install and update, not when an installed app loads after Mini upgrades.

### 3.4 Browser engine ceiling (structural, partly outside the project)

- **Chromium is a screenshot stream:** headless Chrome driven over CDP, JPEG frames as base64 in JSON, drawn on a canvas. Measured in the research doc: 388–397 MB and 12 processes per tab, 59–74% of a core on animated pages, 58–113 ms input-to-frame at p95.
- **Licensing:** the only Chromium in code is Chrome for Testing 157. The project's own research doc (§8.1) says using it for daily browsing is against its stated purpose, even when the user's machine downloads it. The planned replacement, a CEF pack signed by Mini, does not exist.
- **System webviews:** no extensions or Widevine on WebKitGTK, and no CDP on WebKit. Extensions are possible on macOS 15.4+ through `WKWebExtension` but unbuilt.
- **Project profiles:** built on macOS 14+ only; stubbed on Linux and Windows.
- **`mini serve` fallback:** with no desktop host, the Browser uses a sandboxed iframe, with no private stores, zoom, find, capture or agent page reading.
- **Cheapest improvement (inferred):** acknowledge frames on arrival rather than after paint, then send frames as binary.

### 3.5 Distribution (blocked on certificates)

- No self-update exists (`RELEASING.md:152`); `updates.rs` handles app updates only.
- macOS builds are self-signed and not notarised; Windows builds are unsigned. Gatekeeper and SmartScreen may block first launch.
- macOS privacy permissions only carry across updates if the signing identity stays the same.
- All 26 apps are compiled into the binary, so any repacked app forces a recompile and relink (`build.rs:18-27`).
- About 35–40% of package bytes are duplicated Preact and kit code (inferred). A shared runtime chunk is possible with two changes to the app CSP and CORS headers, the same way fonts already work.

### 3.6 Native layer (structural)

- `native.rs` is 4,534 lines on one main thread, with inline `#[cfg]` branches and no platform trait.
- **Timed-out commands still run:** the command is sent before the timeout starts and is never cancelled (`app.rs:264`). A `Navigate` can happen after the caller was told it timed out.
- **Windows file picker** is implemented (`auto_win.rs:255`, `picker.rs:187`) but synchronous on the main loop.
- **wry coupling:** macOS delegates are swapped for forwarding proxies (`auto_mac_ui.rs:389-401`), and `wry` is pinned to exactly 0.57.1. An upgrade could silently break permission and file prompts.

### 3.7 Host concurrency (mostly local, narrower than first reported)

- The host store is one writer behind a `std` mutex plus 4 readers (`mini-store/src/lib.rs:398`, `:309`). Store calls run directly on tokio worker threads.
- **Narrowed on the second pass:** most per-request reads are served from in-memory caches, and long writers already run on blocking threads. Real exposure is four places:
  - activity logging on every agent capability call (`caps.rs:215-231`)
  - `storage.kv` writes
  - the scheduler tick
  - `clear_history`
- Model streams each hold a blocking-pool thread for the life of the stream (inferred from the blocking HTTP client feeding a channel).
- Reader checkout waits with no timeout. Text search over sealed history pages with OFFSET and can decrypt up to about 100k rows.
- `sealed.rs` and `protect.rs` have no tests in their own crate.

### 3.8 Event bus drops events under load (local)

- One broadcast channel carries about 50 event kinds with no sequence numbers. Heavy streams (model tokens, PTY output, frames) are already separate.
- Five receivers ignore lag without recovering. Worst first:
  - `service.rs:213`: after a missed uninstall or `grant.revoked`, helper processes keep running with revoked permission.
  - `bgwork.rs:570`: event-triggered background work never fires.
  - `delivery.rs:1121`: approval notifications are not shown or never close.
  - `proactive.rs`: island activities stick.
- Clients recover by refetching everything; one-shot commands (`view.open`, `action.ui_invoke`) are lost.
- **Fix:** make those lag handlers reconcile, as `botwork.rs:465` does. A sequence-numbered replay ring at `HostState::emit` (`state.rs:164`) is one change in one place, modelled on `mini-portal/src/events.rs:382`.

### 3.9 Portal scale-out (structural)

- SQLite only, one writer thread and 8–32 readers on dedicated threads, so the async runtime is never blocked. Past 64 queued writes, requests fail with 429 (`store/mod.rs:740`, `:760`).
- **Postgres:** the SQL is close to portable, but a second backend means about 400 trait methods and 63 migrations, roughly 7k lines.
- **Two instances cannot run:** events, rate limits and the federation outbox claim are in process memory; blobs are local files.
- **Likely bug:** after a restart, event sequence numbers restart at 1 and the server never compares epochs (`events.rs:67`, `:249`). The desktop client guards against it; the server does not.
- **Enterprise gaps:** no SAML sign-in flow, no MFA, no per-org quotas, no pagination on member lists, no password reset.
- **Capacity on one node (inferred):** fine at 50 people; the single writer runs out first around 500; at 5,000 the 1,024-event buffer causes refetch storms.

### 3.10 Restart and crash behaviour (local)

- A crash leaves Chromium engine processes running: they are in their own process group and there is no startup sweep (`chromium.rs:548`).
- On window close, shutdown gets 5 s (`mini-desktop/src/app.rs:1240`), which can cut terminal teardown short.
- Approval rows survive a crash as "pending" with nobody waiting on them (inferred).
- Remote sessions, pairing codes, pending install reviews and kept agent conversations are lost on restart.

### 3.11 Engineering throughput (local)

- A local-only `.cargo/config.toml` sets `incremental = false`. A one-line `mini-host` change recompiles about 105k lines. No faster linker or sccache.
- UI is embedded with `include_dir`, so shell or kit edits recompile `mini-host`. `--dev` alone does not serve the shell from disk; that needs `MINI_DEV_UI=1`.
- The gate runs steps serially, builds JS after `cargo test` (so tests can embed old UI), and CI repeats it with a fat-LTO release build on every PR.
- A pulled `catalog.json` with stale local `.minipkg` files only warns at build, then the host refuses those installs.
- 1,898 commits in 19 days by one author; 7 files over 3,000 lines.

## 4. Security findings

Read from code; no exploit was attempted.

| # | Finding | Evidence | Fix |
|---|---|---|---|
| 1 | An app granted file access to the home folder can read Mini's profile, including `runtime.json`, which holds the shell token. With it the app can create approval rules and decide requests | `mini-caps/src/roots.rs:4,103`; `lib.rs:759-778`; `api.rs:1519,1658` | Refuse the profile folder in `Roots`; stop writing the shell token to `runtime.json` |
| 2 | A Full remote session is an unrestricted shell token: it can unlock data protection, view the recovery key, reveal vault secrets, install apps, attach to a terminal and export decrypted data | `relay/sessions.rs:163-167`; `dataapi.rs:81,114,425`; `api.rs:2435,2467`; `ws.rs:211` | Add a local-only check on `caller.relay_session` in `auth.rs` |
| 3 | A read-only relay session gets the unfiltered event stream (requests, vault status, every app's file and page events). The read-only check covers HTTP routes only | `relay/sessions.rs:164`; `ws.rs:18`; `auth.rs:309` | Filter events by session access level |
| 4 | No throttling on pairing, device secrets, or unlock by passphrase or recovery key | none in `relay/`, `protect.rs`, `dataapi.rs`, `auth.rs` | Add attempt limits |
| 5 | In `--dev` mode any local process gets the shell token without a credential. `--dev` is a runtime flag in the shipped binary | `api.rs:1164`; `auth.rs:362-377` | Compile dev routes into debug builds only, or require the CLI token |
| 6 | An app with both vault fill and webview eval can read back a filled password | `vault_cap.rs:134-184`; `engines/mod.rs:1855-1884` | Refuse `eval` after a fill until navigation |
| 7 | Whether an action needs approval comes from the app's own manifest; a mis-declared action runs everything its grants allow | `dispatch.rs:1223`, `:373`; `caps.rs:161` | Set a minimum side-effect level from held grants |
| 8 | `host.pty`, `host.process` and `host.service` let a third-party app run any code as the user; the install review is the only gate | `pty.rs:831-839`; `service.rs:466-470` | Limit to first-party, or ask per use |
| 9 | CORS accepts `Origin: null`; Host is not checked on authenticated routes; WebSocket upgrades do not check Origin; `/apps/{id}/icon` needs no login | `lib.rs:453`; `api.rs:903-915` | Check Host everywhere; check WebSocket Origin |
| 10 | Values without the `mini-seal:` prefix are accepted as plaintext in sealed columns forever (inferred) | `mini-store/src/protect.rs` `open` | Refuse plaintext once migration is done |
| 11 | The remote environment page can add or remove this computer's environments | `environments/manager.rs:385-395,420` | Make window-token callers read-only |

**Unresolved:** when an app iframe loads a new document, the shell re-sends `init` with that app's token (`ui/shell/src/frame/AppFrame.tsx:242`). Whether the app CSP blocks navigating away was not checked. Whether WebKit and WebView2 keep app iframes out of the shell's realm is also untested.

**Checked and sound:** tokens are 256-bit and stored as hashes; the profile folder is 0700; package install rejects unsafe paths and symlinks; `net.fetch` refuses private addresses and re-checks redirects; relay tokens do not survive a restart; the relay registry records are encrypted and cannot be read or forged with the API key.

**Browser sign-in draft:** it adds throttling for password sign-in only. Password sign-in creates a Full session, so a password alone would carry finding 2. The draft also assumes Origin is always checked (it is skipped when missing) and that HttpOnly protects the token (the token is given to page scripts anyway).

## 5. Work that exists only on this machine

From read-only git commands; nothing was staged, committed or pushed.

| Item | Size |
|---|---|
| `fix/workspace-data-integrity` | 175 commits not on `main` (443 files, about 24k lines), never pushed, plus 12 uncommitted files |
| Uncommitted on `main` | about 190 entries, including roughly 40 untracked files (Lasso pop-out, local speech, Portal member restore) |
| Unpushed on `main` | 28 commits, all from 2026-11-26 |
| `release-hardening` | 117 commits not on `main`, 309 ahead of its last push |
| `t3/optimize-fresh-mini-build` worktree | branch already merged, but 87 uncommitted files |
| `theme-frames` | 12 unpushed commits plus two stashes |

The uncommitted groups overlap in a few files (`ui/shell/state/store.ts`, `IntentChooser.tsx`, `frame/commands.ts`, `mini-caps`, `Cargo.lock`), so committing them separately needs hunk-level staging.

## 6. Corrections to earlier statements in this session

- `MINI_PASSPHRASE_FILE` exists in code (`protect.rs:600-622`), at startup and for passphrase-only setups. An earlier message said it was only in the draft spec.
- The Windows file chooser is implemented, not unsupported; it has never been run.
- Page DevTools and prompt-injection guards exist.
- The "roughly 460 blocking store calls" concern is real in convention but narrower in effect (see 3.7).
- There are about 13 production event receivers, not 22.
- The worker heap limit is 64 MB; 16 MB is the widget budget.
- A stale relay cookie cannot authenticate after a restart.

## 7. Not checked

- No builds or tests were run, so no failure or timing here is confirmed by execution.
- macOS and Windows runtime behaviour.
- Whether the deployed relay registry rules match the repo copy.
- The shell review did not finish per-directory line counts, internationalisation (no i18n library was found; strings are hard-coded English) or duplicated-state audit.
- About 27 design and spec docs with no status line.
- PL-24 (Dashboard 403 fallback), PL-2 (download enforcement), PL-42 (30 s no-shell wait), PL-50 (custom workflows).
- Per-tab web-content process cost and the JS duplication estimate are inferences.
