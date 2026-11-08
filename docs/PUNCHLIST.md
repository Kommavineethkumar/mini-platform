# Punch list (check before the per-app ideas phase)

Written 2026-11-08 by a read-only audit (grep and reading; no builds, no code edited). Question: what is declared but not implemented, built but not wired, half-done from the recent waves, or decided but not built.

How to read it:

* **Evidence** is `path:line` from the code. `(doc)` means only a document says so and I did not re-check the code; treat those as claims to verify when the lane starts.
* **Size**: S under a day, M a few days, L a week or more.
* **Kind**: **F** = foundation (finish now), **A** = per-app (defer to the app-ideas phase).
* Running work, not findings: lane R1 "page prompts never stall agent runs" (`apps/browser` core, `apps/agent`; D20); lane R2 "developer mode + Inspect Element" (`crates/mini-desktop`, `engines/`, `crates/mini-host/src/policy.rs`, `api.rs`, `engines/devmode.rs`, settings page; D21); lane R3 data protection DP1-DP10 (wires `crates/mini-seal`). Items they own are listed once in section 6 and not counted.

Method notes (what the grep found):

* Literal markers: **1** real `todo` in code (`crates/mini/src/main.rs:335`), **0** FIXME, **0** `todo!()`/`unimplemented!()`, **0** `#[ignore]`, **0** `.skip`/`.todo`/`xit` tests. Words such as "not supported yet" appear 2 times, "unsupported" is the deliberate error for engine gaps.
* `#[allow(dead_code)]`: 15, almost all platform-cfg justified (`crates/mini-desktop/src/cookies.rs:277-381`, `app.rs:30,40`); two are real unused fields (`native.rs:145,205`, only needed on Windows). Not worth a row.
* Change requests: `docs/CHANGE_REQUESTS.md` has 178 rows; about 94 are not marked `done`. Many of those are stale or FYI (see PL-47). 

---

## 1. A. Declared but not implemented

| ID | Item | Evidence | User-visible effect | Size | Owner area | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| PL-1 | The shell pushes `token` (renewal every 24 h) and `slot` messages to app frames; the SDK handles neither, and `HostClient.token` is `readonly`. A view open past token expiry loses host access (calls and WebSocket reconnects fail). | sends: `ui/shell/src/frame/AppFrame.tsx:56,92`; SDK handles only theme/context/visibility/rect/settings/command: `sdk/js/src/mini.ts:99-104`; `sdk/js/src/http.ts:10`. CR HF2a | Long-lived views (Terminal, Agent, Browser, Voice) stop working after a day until reopened | S | sdk/js | F |
| PL-2 | Policy keys labelled `app` that no app reads. `browser.httpsOnly`, `browser.downloads`, `browser.blockedDomains`, `dashboard.startPage`, `dashboard.inlineApprovals` are shown in the Portal as "Enforced by the app", but neither `apps/browser/src` nor `apps/dashboard/src` reads policy (grep for `policy`, `mini.policy`, `ctx.policy` finds none; the SDK offers `mini.policy()` at `sdk/js/src/mini.ts:296`). | labels: `crates/mini-host/src/policy.rs:26-39`, `apps/portal/src/policy.ts:20-27` | An org admin sets "block downloads" or "HTTPS only", sees "enforced", and nothing happens | M | apps/browser, apps/dashboard (+ policy.rs read) | F |
| PL-3 | Policy keys labelled `none` ("Not enforced yet"): `agent.domains`, `browser.allowExtensions`, `data.auditRetentionDays`, `data.allowExport`, `data.syncEnabled`, `data.blockSecretsInPrompts`, `models.defaultModel`, `devices.blockAfterDays`, `devices.requireEncryption`, `devices.approval`. 10 of 26 keys. | `crates/mini-host/src/policy.rs:25-45` (R2 is editing this file) | Honest label, but the form still lets admins set them. `blockSecretsInPrompts` defaults on in the form yet does nothing | L | mini-host policy, mini-caps model, mini-portal | F (split) |
| PL-4 | Portal form writes `devices.approval` (`auto`/`if_compliant`/`manual`); the portal server reads `requireApproval` (bool). The two never meet. | `apps/portal/src/policy.ts` (devices fields), `crates/mini-portal/src/service/mod.rs:265` | "An admin approves each device" does not make devices pending | S | mini-portal, apps/portal | F |
| PL-5 | `host.fs` op `watch` is in the contract and returns `unsupported_role` | `crates/mini-caps/src/fs.rs:56-61`; `docs/CONTRACT.md` § 3 table | Editor/Notes cannot see outside changes to a file | M | mini-caps | F |
| PL-6 | `sdk/types` `BridgeMessage` lacks messages the shell and SDK already speak: `contextMenu`, `slot`, `token`, `sidebar`/`occlude`, `view.params` (and `ActionDef.view`, `sessions.changed`, `apps.changed: stopped`) | `sdk/types/index.ts:255-300` (no `contextMenu`; grep finds 0); CRs F1, SA5, VI5, HF2c, DOC1 | Typed apps cannot use these; reference docs miss them | S | sdk/types | F |
| PL-7 | CLI: only `serve`, `call`, `app install`, `portal`, `mcp`, `--version`. `mini app new/dev/pack/publish` is a `todo`; no `ask`, `doctor`, `activity`, `requests`, REPL, `--licenses` | `crates/mini/src/main.rs:71-75,335` | Developers must use `node tools/*` scripts; no scriptable agent use (PAR11, Wave 8D) | L | crates/mini | F (`--licenses`, `app pack/new`), rest wave 8 |
| PL-8 | `mini app install` prints "by ?" (reads `publisher.name`, the review sends a string) and its usage text omits `project` | `crates/mini/src/main.rs:~329,~370`. CRs DOC3, DOC4 | Cosmetic CLI bugs | S | crates/mini | F |
| PL-9 | Toast `undo`/`view` payloads are understood by the shell but no host path sets them; `notify/toast` sets only `{appId,text,action}` | `docs/CONTRACT.md` § 7 `toast` row | "Undo" toasts after destructive actions cannot exist | S | mini-caps notify | F |
| PL-10 | `GET /sessions` lists terminals only; chats and runs cannot be published | `crates/mini-host/src/apps.rs:648`; CR HF3 | Sidebar "Sessions" shows only terminals | M | mini-host, mini-caps | F |
| PL-11 | Host events emitted but not in CONTRACT § 7: `mcp.changed`, `sidebar.changed`, `schedule.fired` (+ `mcp.started/stopped/error`) | `grep` in `crates/mini-host/src` | Docs drift; third parties cannot rely on them | S | docs | F |
| PL-12 | Chromium pack: `features.extensions: null`, `widevine: false`; `inspect` unsupported (R2 owns the inspect fix); `engine.minUpstream`, signer pins, `features.drm` runtime fill (ER1) not built | `apps/browser-chromium/manifest.json` engine block; `crates/mini-host/src/engines/chromium/agentops.rs:293`; CR ER1 | Chromium pack never expires/warns; no extensions | M (ER1) / L (extensions, wave 11) | engines | F (ER1), A (extensions) |
| PL-13 | Built-in engine "cannot hand over its cookies yet" when switching engines | `crates/mini-host/src/engines/mod.rs:637` | Switching engine loses sessions (the Settings warning exists) | M | engines/desktop | F |
| PL-14 | Library file dialog: drag-and-drop not supported | `ui/shell/src/pages/library/FileDialog.tsx:18` | Must type a path to install a local package | S | ui/shell pages | A |
| PL-15 | `host.fs` missing-folder error has no `detail.reason` (apps match message text); `rename` op absent (atomic saves); `host.service` has no stdio mode; `host.webview` has no `print`; no `languagePack` manifest block | CRs SA2, IDE1, IDE2, IDE3, IDE4 | Editor/Notes saves are not atomic; language servers cannot run | L | mini-caps, mini-host service, desktop, contract | F for SA2/IDE2, A for IDE1/3/4 (needed by D1) |
| PL-16 | Body limit 2 MB on `/cap/{c}/{op}` although `model/transcribe` accepts 25 MB | CR V4 (`crates/mini-host/src/api.rs`; R2 is editing api.rs, so after it lands) | Long voice clips fail with `invalid_input` | S | mini-host | F |

## 2. B. Built but not wired

| ID | Item | Evidence | User-visible effect | Size | Owner area | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| PL-17 | `crates/mini-seal` (5,300 lines, DP1/DP2/DP4 helper) has zero callers: it is only a workspace member | `Cargo.toml:6`; `grep -r mini_seal` outside the crate finds nothing; `docs/design/data-protection.md:166` | Chats, terminal text, history, memory, activity are plaintext SQLite today | L | R3 (DP1-DP10) | F, running |
| PL-18 | `Engines::set_file_picker` is never called by the desktop | defined `crates/mini-host/src/engines/mod.rs:422`; no caller in `crates/mini-desktop` | Chromium "choose file" on a page always `unsupported`; uploads in the Chromium pack fail | M | mini-desktop (rfd/native dialog) | F |
| PL-19 | Events emitted with no listener in shell, apps or SDK: `vault.status`, `models.changed`, `rules.changed`, `mcp.changed`, `install.review`, `service.exited`, `pty.exit` | emit sites in `crates/mini-host/src`; zero hits in `ui/shell/src`, `apps/*/src`, `sdk/js/src` | Settings pages do not refresh when changed from the CLI or another window; a CLI-started install review never shows in the shell | S | ui/shell state | F |
| PL-20 | `general.motion` is saved to core settings but nothing reads it back (the kit reads `localStorage`) | writer `ui/shell/src/pages/settings/General.tsx`; no other hit | New profile/second device ignores the stored choice | S | ui/shell | F |
| PL-21 | Retired app `dev.mini.voice-island` is still built, packed and in the catalog, and declares the same action ids as Voice 2.0 (`voiceisland.say.v1`, `voiceisland.stop.v1`) | `apps/voice-island/manifest.json`, `apps/voice/manifest.json`, `packages/dev.mini.voice-island.minipkg`; migration at `ui/shell/src/state/islandMigration.ts` | Installing both hits `action_id_taken` (SEC1); store lists a dead app | S | apps/voice-island, packaging | F |
| PL-22 | Voice Island runs a second `window` message listener because `bridgeMsg` ignores unknown types; `voice` is missing from the palette/menu command list; no `whenOcclusionReady()` | CRs VI1, VI2, VI3 (`ui/shell/src/frame/voice/VoiceIslandHost.tsx`, `main.tsx`, `state/occlusion.ts`) | Voice cannot be started from the palette or menu | S | ui/shell frame | F |
| PL-23 | `sdk/js` `mini.webview` cannot be used by the Browser (missing `private`, `agent`, `viewInstance`, ops `zoom/stop/find/eval/capture/list`, event shape); Browser also still uses raw `postMessage` for sidebar and occlusion; Portal still does its own `fetch` (no `mini.request`, `FormData`); `onCommand` stays silent for unknown actions (5 s wait per frame in the sidebar); no `wsUrl`/`hostFetch` for the Chromium pack | CRs AF2, AF3, B9, SB6, EN2 | Duplicate code paths; slow sidebar commands | M | sdk/js | F |
| PL-24 | Dashboard cannot read apps, sessions or requests (app tokens get 403), so "Needs you" and Workspace summary show prompts/dashes; fresh profile does not default to the Dashboard | CRs DB2, DB3, DB4 | Dashboard (D4) is a shell of itself on a new profile | M | mini-host, apps/dashboard | F (host reads), A (widgets) |
| PL-25 | `vault/list` and `vault/fill` always raise a `credential` request that waits up to 120 s; apps show no waiting state | CR SEC2 | Autofill looks frozen | S | apps/browser, apps/agent | A |
| PL-26 | `PS1`: portal answers `device_pending` as a plain 403; host drops the portal `detail`, shell shows a generic refusal | CR PS1 (`crates/mini-host/src/portal.rs:~36`) | A new device waiting for approval looks like an error | S | mini-host, mini-contract | F |
| PL-27 | Activity log records every `sideEffect: none` read from an app's own view | CR RC5 | Activity fills with refresh noise | S | mini-host dispatch | F |
| PL-28 | Sidebar/engine service lifecycle: helpers are not stopped on uninstall/disable or grant revoke (relies on events; the review shows raw `host.service`); desktop polls every 5 s to close pages of removed apps | CRs EN3, EN4, D5 | Orphan helper processes; ugly review line | M | mini-host, mini-desktop | F |
| PL-29 | Unread core settings named in docs/CRs with no code at all: `palette.quicklinks`, `palette.hotkey`, `layout.mode`, `maxConcurrentRuns` (grep: 0 hits) | grep over `ui/shell`, `crates`, `apps`, `sdk` | None yet; they are wave 8/9 work (PAR12, X8, PAR14) | - | - | see D |

## 3. C. Half-done from recent waves

Items from the brief, checked where I could. Platform items are `(doc)` because no Mac or Windows machine is available here.

| ID | Item | Evidence | User-visible effect | Size | Owner area | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| PL-30 | macOS built-in engine: trusted input, dialogs, permissions, HTTP auth, file chooser, inspect all `unsupported`; network timing only. Needs Mini's own `WKUIDelegate`/navigation delegate in front of wry's | `crates/mini-desktop/src/auto_mac.rs:1-14` ("checked by the compiler only") | On a Mac the agent cannot click with real events, answer dialogs or permission prompts; pages that ask for camera/auth hang until default | L | mini-desktop | F |
| PL-31 | Windows: file chooser `unsupported`; `setStorePolicy` may be `unsupported`; code never run on Windows (CR D8 open) | `crates/mini-desktop/src/auto_win.rs:8-12` | Same as above for uploads | M | mini-desktop | F |
| PL-32 | macOS `WKUIDelegate` media-capture grant for the shell page (V5); `Info.plist` strings are done (RL3) | CRs V5, RL3 | Voice recording blocked on a bundled Mac build until granted | M | mini-desktop | F |
| PL-33 | Chromium: file `pick` (PL-18), cross-origin iframe main request missing from `network`, remembered permissions kept in memory only | `docs/CONTRACT.md` § 3.1.1 Chromium notes; `agentops.rs` | Uploads fail; network log misses iframe loads; permission "remember" forgotten on restart | M | engines | F |
| PL-34 | Voice/Island global shortcut (CR IS1): desktop half not built; shortcut works only while Mini has focus. No `global-hotkey` usage | CR IS1; `grep global-hotkey crates/mini-desktop` finds nothing (doc) | The Voice/Island key does nothing from another app; also blocks PAR12 palette hotkey | M | mini-desktop | F |
| PL-35 | Desktop pop-out windows (W1-W3) and IPC nonce (SEC3) are built but unverified on macOS/Windows; `slot: "window"` doc rows open | CRs W1-W3, SEC3 | Pop-outs may misbehave off Linux | S (docs) / M (verify) | desktop, docs | F |
| PL-36 | About → Licences screen not built: no `about` section in Settings, no host route serving `third-party-licenses.json`, `LICENSE`, `NOTICE`; no `mini --licenses` | `ui/shell/src/pages/settings/index.tsx:20-21` (10 sections, none About); `docs/LICENSING.md:80-82` | Apache-2.0 / MPL / dependency notices are shipped in packages but visible nowhere in the app | M | ui/shell settings (new `About.tsx`), mini-host assets.rs, crates/mini | F |
| PL-37 | Chromium pack notices ("Chrome for Testing is Google software", link to `chrome://credits`) shown nowhere, including the download confirmation | `docs/LICENSING.md:50` ("nowhere") ; no match in `pages/settings/engine.tsx` or `onboarding/EngineStep.tsx` | Licence obligation not met in-app | S | ui/shell | F |
| PL-38 | Agent lane limits (doc, from the lane report; not re-verified in code): DC3 does not purge memory task records or agent files; project picker is only a label; take over = pause + open; headless `agent.ask.v1` runs cannot pause; agent routines default to UTC. Memory records have their own 30/90-day expiry (`apps/agent/src/core/memory.ts:16-18`) but not tied to chat deletion | `apps/agent/src/core/memory.ts`, CR B4/RC4 | Deleting a chat leaves what it taught; routines fire at surprising local times | M | apps/agent, apps/recipes | A (R1 owns agent core now) |
| PL-39 | Core lane limits: no end-to-end test for question requests (`ask_user`) or the MCP client round trip (doc) | `apps/agent/test/e2e/`, `crates/mini-host/tests/` (no matching test name) | Regressions in two Wave 7 features go unnoticed | M | tools/e2e, mini-host tests | F |
| PL-40 | Browser engine UX leftovers: Chromium shown as an ordinary app in the Library, catalog engine packs not listed as `installed:false`, cancel-download event, `cursor` on frames, offscreen canvas drawing in SDK | CRs EUX1, EUX2, EUX3, EUX7, EN7 | Chromium pack feels like a spike | M | ui/shell library, mini-host engines, sdk/js | F |
| PL-41 | Sidebar loose ends: `sidebarWidth` default 238 vs design 252; `sidebar.move groupId:null` and tab entry fields undocumented; `sidebar {visible}` signal for the Browser tab strip (it guesses from x) | CRs SB4, B7, B8, SB1 | Layout jitter; Browser tab strip can show twice | S | ui/shell frame, docs | F |
| PL-42 | Host hygiene rows: `host.process` / `host.pty` review labels say "this Mac" on every OS; roles default doc mismatch; `ui` action with no shell waits 30 s; `schedule/set` refuses non-app callers; org settings unreadable by third-party apps; SDK packages are `private` (cannot be used outside a checkout) | CRs DOC5-DOC10 | Wrong wording on Linux/Windows; limits third-party authors | M | mini-host, docs | F (DOC9, DOC10), A/decision (DOC6-8) |
| PL-43 | SDK typing: `WorkerCtx.invoke` typed as `InvokeResponse` but resolves to the output | CR DOC2 (`sdk/js/src/worker.ts`) | Authors cast around it | S | sdk/js | F |
| PL-44 | Agent hand-off gaps: Voice cannot speak the agent's answer (V1), Recipes mode not honoured as a downgrade (RC4) | CRs V1, RC4 | Voice says "the agent is done" with no answer | S+S | apps/agent | A (after R1) |
| PL-45 | App-side CR leftovers: B6 (permission/auth prompts in Browser UI landed with 7A; row open), B3 (b)-(d) find result, navigated `canGoBack`, download `{url,name}` | CRs B3, B6 | Needs check; may be done | S | apps/browser, desktop | A (verify) |
| PL-46 | Browser history marks agent visits with `by: "agent"` but not the DP6 `actor {kind, run}`, no per-run grouping, no "Delete run's visits", no `browser.history.agent` setting | `apps/browser/src/state.ts:106-113`, `ui/Pages.tsx:36-58`, `docs/design/data-protection.md` DP6 | Agent visits are shown, but cannot be removed per run | M | apps/browser (R1 owns), R3 plan | F, after R1 |
| PL-47 | Change-request ledger is out of date: rows `PAR1`-`PAR4`, `PAR7`, `PAR14`, `B6`, `EN1` (types now list `host.service`, `sdk/types/index.ts:28`) etc. describe work that Wave 7 landed but are still "open"; real open rows are mixed with FYI rows (`TF3`, `PO5`, `DB5`, `SB5`, `SB7`) | `docs/CHANGE_REQUESTS.md` | Nobody can tell what is truly open | S | docs (integrator) | F |

## 4. D. Decided but not built (D1-D21)

| ID | Decision | State | Evidence | Size | Owner area | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| PL-48 | D1 language packs (Java, TS/JS, Rust, Python) | Not built. Editor has 3 actions, no pack contract; needs IDE1/IDE3/IDE4 | `apps/editor/manifest.json`; CR IDE1-4 | L | contract + apps/editor | A (contract piece F) |
| PL-49 | D2 notes as `.md` files with kv index; formatting and export | Not verified (notes has 6 source files, 6 actions); needs `host.fs` `rename`/`watch` (PL-5, PL-15) | `apps/notes`; `docs/research/notes-formatting-export.md` | L | apps/notes | A |
| PL-50 | D3 team board as full tracker | Partial: 7 actions, board fields; no workflows/views/search/live sync (doc) | `apps/teamboard/manifest.json` | L | apps/teamboard, mini-portal | A |
| PL-51 | D4 dashboard start page / inline approvals, org-enforced, team layouts | Settings and policy keys exist, no reader (PL-2, PL-24); team layouts in portal absent | `apps/portal/src/policy.ts` | M | dashboard, host | F (policy path) / A |
| PL-52 | D5 shortcuts incl. Hyper key | Voice shortcut setting exists; Hyper key not checked; global shortcut missing (PL-34) | `docs/research/hyper-key.md` | M | desktop, shell | F |
| PL-53 | D6 Island + Voice merge, versioned links | Built (Island 1.0, Voice 2.0, `docs/INTEGRATION.md`, migration); leftovers PL-21, PL-22 | `apps/island`, `apps/voice` | S | - | F (cleanup) |
| PL-54 | D7 encrypted chats/terminal; retention transcripts 30 d, audit 90 d | Seal: R3. Retention: no sweeper or setting anywhere (`grep retention` in store/host: only `policy.rs:30`) | `crates/mini-store/src/lib.rs`; DP7 | M | R3 (DP7) | F, running |
| PL-55 | D8 portal self-hosted and shared hosting | `mini portal` runs one data dir; multi-org shared hosting and Postgres not shown (wave 11C, doc) | `crates/mini/src/main.rs:74` | L | mini-portal | F (later wave) |
| PL-56 | D9, D10 history sealed; retention setting, Delete Browsing Data | Seal: R3; history cap exists; no retention setting; Delete Browsing Data is wave 8A/8B (`mini-adblock`, `data.clear` absent) | `apps/browser/src/state.ts` | M | R3 + apps/browser | F |
| PL-57 | D11/D16-D19 agent memory option B (MEM1-MEM12) | Not started: no `apps/agent/test/memory-eval`, memory is `memory.md` + task records | `apps/agent/src/core/memory.ts`; `docs/research/agent-memory.md` § 11 | L | apps/agent (+ host person-scope kv, portal team memory) | F (MEM1-MEM5), after R1 |
| PL-58 | D12 macOS signing identity | Tooling and release.yml wiring present; needs owner run of `tools/make-signing-identity.sh`; `codesign -d -r-` release check (DP) | `tools/make-signing-identity.sh` | S | packaging, owner | F (owner) |
| PL-59 | D13 recovery key shown at first run (Copy, Download) | Format exists in mini-seal `recovery.rs`; no onboarding step (`grep recovery` in shell: only a vault placeholder) | `crates/mini-seal/src/recovery.rs`; `ui/shell/src/pages/onboarding/` | M | R3 + onboarding | F, after DP3 |
| PL-60 | D14, D15 licence and private hosting | Done in files; in-app display missing (PL-36, PL-37); legal checklist `docs/LICENSING.md:128-136` open | `LICENSE`, `NOTICE` | S | owner | F |
| PL-61 | D20 page prompts never stall agent runs | R1 running | - | - | R1 | running |
| PL-62 | D21 developer mode, `devices.allowDeveloperMode`, Inspect on all engines | R2 running (`policy.rs`, `devmode.rs`); Chromium inspector origin pin | `ui/shell/src/pages/settings/Developer.tsx` exists | - | R2 | running |
| PL-63 | Waves 8-12 are not started: no `crates/mini-adblock`, `mini-sync`, `mini-computer`; no Files app, no data.clear, importers, TOTP, updater, CLI ask/doctor, SSO/SCIM, computer use, extensions | `ls crates apps`; `docs/PARITY_PLAN.md` § 2 | Most of the Aside parity list (PARITY.md) | L each | all | scope decision for owner; only the foundation parts in section 5 are proposed now |

Per-app items (language packs, notes as files, tracker features, memory sheets, widgets) are deliberately not expanded: they belong to the app-ideas phase.

## 5. Foundation ranking (finish now)

Ranked by user harm times how many apps depend on it.

1. PL-17 / PL-54 / PL-59: seal, retention, recovery key (R3, running).
2. PL-1: SDK ignores token renewal (every long-lived view breaks after 24 h).
3. PL-2 + PL-4: policy keys that claim enforcement or are mismatched.
4. PL-18: Chromium file picker unwired.
5. PL-30 / PL-31 / PL-32: macOS and Windows automation gaps (needs a Mac and a Windows box to verify).
6. PL-36 / PL-37: About, Licences and Chromium notices.
7. PL-34: global shortcut (Voice, Island, palette).
8. PL-6 / PL-23 / PL-43: SDK types and gaps the apps work around.
9. PL-5, PL-15 (SA2, IDE2): `host.fs` watch, rename, no-folder reason.
10. PL-3 (the cheap keys first: `data.auditRetentionDays` with PL-54, `models.defaultModel`, `blockSecretsInPrompts`, `agent.domains`).
11. PL-39: e2e for questions and MCP round trip.
12. PL-19 / PL-20 / PL-21 / PL-22: unlistened events, motion setting, retired app, Voice palette entry.
13. PL-57: MEM1-MEM5 (after R1).
14. PL-47: ledger triage.
15. PL-7 (`mini --licenses`, `app pack`) and PL-26, PL-27, PL-28, PL-10.

## 6. In-flight lanes (not findings)

| Lane | Paths | Items it covers | Do not touch until it lands |
| --- | --- | --- | --- |
| R1 page prompts | `apps/browser` core, `apps/agent` | D20; probably CRs B6/PAR3 closure, PL-25 partly | `apps/browser/**`, `apps/agent/**` |
| R2 developer mode | `crates/mini-desktop`, `crates/mini-host/src/engines/**` (incl. `devmode.rs`), `policy.rs`, `api.rs`, settings page | D21, Chromium `inspect`, `devices.allowDeveloperMode` | those paths plus `ui/shell/src/pages/settings/index.tsx` |
| R3 data protection | `crates/mini-seal`, `mini-store`, host wiring, onboarding step | DP1-DP10, D7, D9, D10, D13 | `crates/mini-store/**`, `crates/mini-seal/**`; DP6 touches `apps/browser` (coordinate with R1) |

## 7. Proposed finishing lanes

Disjoint ownership. Lanes F1 and F2 can start now; F3 and F4 wait for R2; F5 waits for R1.

| Lane | Starts | Owns (exclusive) | Items | Acceptance |
| --- | --- | --- | --- | --- |
| F1 SDK and bridge | now | `sdk/**`, `ui/kit/**`, `ui/shell/src/frame/**`, `ui/shell/src/state/**`, `docs/CONTRACT.md`, `docs/HOST_API.md`, `docs/CHANGE_REQUESTS.md` | PL-1, PL-6, PL-9 docs, PL-11, PL-19, PL-20, PL-22, PL-23, PL-41, PL-43, PL-47 | SDK test: token message replaces token for fetch and new WebSocket; unknown action answers `not_found`; `BridgeMessage` covers every message the shell sends; ledger lists only truly open rows |
| F2 Licences, CLI, small caps | now | `crates/mini/src/main.rs`, `crates/mini-caps/**` (not `model/`), `crates/mini-host/src/assets.rs`, new `ui/shell/src/pages/settings/About.tsx`, `packaging/**`, `apps/voice-island/**` | PL-5 (watch), PL-7 (`--licenses`, `app pack/new`), PL-8, PL-9, PL-15 (rename, no-folder reason), PL-21, PL-36, PL-37 | `mini --licenses` prints notices; About page lists packages from the embedded JSON in `mini serve` and desktop; `host.fs` watch event test; voice-island no longer packed. One-line registration of About in `settings/index.tsx` is deferred until R2 lands |
| F3 Policy, portal, host reads | after R2 | `crates/mini-host/src/{policy,dispatch,portal,schedule,sidebar,service}.rs`, `api.rs`, `crates/mini-portal/**`, `apps/portal/**`, `apps/dashboard/**`, `crates/mini-caps/src/model/**` | PL-2 (Dashboard keys now, Browser keys as a new file `apps/browser/src/orgPolicy.ts` after R1), PL-3 first six keys, PL-4, PL-10, PL-16, PL-24, PL-26, PL-27, PL-28, PL-42 labels | Each key marked `host`/`app` has a reader and a test; labels still `none` for the rest; Dashboard "Needs you" lists requests; device approval policy makes devices pending |
| F4 Desktop and engines | after R2 | `crates/mini-desktop/**`, `crates/mini-host/src/engines/**`, `apps/browser-chromium/**` | PL-13, PL-18, PL-28 (desktop half), PL-30 to PL-35, PL-40 (engine side), ER1 | Chromium file pick works under Xvfb with a registered picker; macOS/Windows delegates compile in CI and are checked by the owner's manual list; global shortcut calls `__MINI_SHELL__.shortcut` |
| F5 Agent foundations | after R1 | `apps/agent/**`, `apps/recipes/**`, `apps/browser/src/{state,core}/history*` (with R3) | PL-38, PL-39, PL-44, PL-46, MEM1-MEM5 (PL-57) | Memory eval harness runs offline; deleting a chat forgets what only it taught; routines use the local time zone; e2e for questions and MCP round trip |

Order: F1 and F2 now (no overlap with R1-R3; F2 avoids `api.rs` and the settings index). Then F3 and F4 once R2 merges (they take over `policy.rs`, `api.rs`, `mini-desktop`). F5 once R1 merges, then DP6 history actor with R3. Per-app idea work starts after F1 and F3 because apps need a stable SDK and honest policy behaviour.

## 8. Counts

| Category | Rows | Foundation | Per-app / defer |
| --- | --- | --- | --- |
| A Declared, not implemented | 16 | 13 | 3 |
| B Built, not wired | 13 | 11 | 2 |
| C Half-done from recent waves | 18 | 14 | 4 |
| D Decided, not built | 16 | 9 (3 running) | 7 |

Not verified in code (flagged `(doc)`): the Agent lane limits, the Core e2e gap, macOS/Windows behaviour, Postgres and multi-org hosting, and whether Notes already writes `.md` files.
