# Vision gap: browse.html (107 flows) + browsing screens

Scope: every flow with `page==="browse.html"` in `docs/design/mini-vision/flows-data.js`, plus the browsing/web/reading screens from `screens.html`.

**Method and confidence.** "Verified" means I opened the shipped file and saw the code at the cited line. "Inferred" means a targeted grep or string match without reading behaviour end to end. Most **Shipped** rows are grep-plus-read level, not runtime-tested. The vision's own `browse-coverage.json` marks all 107 "full". That is a vision-side claim and I did not use it as evidence.

**Limits (read first).**
- The parallel subagent swarm was refused (concurrent-subagent limit), so I did everything serially.
- I did NOT read the `browse-flows.js` renderers (elements/states/keyboard/motion) in full, or the full JS of the vision screens. For the screens I extracted only string literals, so section 5 and the screen table are thin.
- I did not diff `screens/mini-ui.css` tokens against the shipped CSS.
- Nothing was run. Status is from reading code only.

## 1. Flow table

Status: S = Shipped, P = Partial, M = Missing. Paths are under `ui/shell/src` (shell) or `apps/browser/src` (browser) unless full. Where I give no line, the file was matched by name or grep only (inferred).

### Engines (ENG)

| Id / title | Status | Shipped files | Missing / notes |
|---|---|---|---|
| ENG-01 See engines | S | `pages/settings/engine.tsx:154-231` (`EngineRow`), `engineLogic.ts:27-36` (`engineTitle`) | Row facts at `engine.tsx:165`: version, MB to download or on disk; current marked via `inUse` (`:120`). Channel shown only as "Chromium · developer preview" (`engineLogic.ts:34`) [evidence: read] |
| ENG-02 Download Chromium pack | S | `engine.tsx:231` (Download {size}), `engineLogic.ts:132,145` (phases, cancelled); host `crates/mini-host/src/engines/mod.rs:1236-1242` (resumes from `artifact.zip.part`), `:800` (`cancel_download`) | Resumable and Cancel confirmed in the host. "intended for developers" wording is "developer preview" (`engineLogic.ts:34`) [evidence: read] |
| ENG-03 Switch default engine | P | `ui/shell/src/pages/settings/engine.tsx` SwitchDialog; `engineLogic.ts:206-226` (toast) | Toast says "Moved N cookies" only when moved>0 (`engineLogic.ts:224`); no "skipped" count anywhere (grep `skipped` in settings: none). Web only, S [evidence: read] |
| ENG-04 Switch fails, nothing changes | S | `engineLive.ts`; `engines/switch.ts` | `engineLive.ts:69-74` read: failure toast says Mini stayed on Built-in, with Try again in Settings; `engines/switch.ts:27,67` sets phase error | read |
| ENG-05 Open this tab in another engine | S | `ui/EngineControl.tsx:18-21` ("Switch to {engine}" / "Download & Switch to …" per tab via `requestEngine`); `ui/PageContextMenu.tsx:34` ("Reopen in Built-in (WebKit)"); chip `frame/BrowserBand.tsx:119` | Label differs: "Switch to" not "Open in". Cookie sync on per-tab reopen not traced [evidence: read] |
| ENG-06 Ask before opening in another engine | **P** (was S) | `engine.tsx:68-72` (toggle, ASK_KEY); `apps/browser/src/ui/Main.tsx:617-620` (PageNote "{host} is set to open in X", Open in X / Open here) | Vision offers allow once, **always** or decline; shipped has only Open in X (once) and Open here. No "always, stop asking" choice. Web only, S [evidence: read] |
| ENG-07 Engine per site | **P** (was M) | `engines/model.ts:5,103-…,186-196` (`engineActions`: "Always open {host} in {engine}", "Stop opening {host} in …"); `engines/registry.ts:14,77-83` (`siteRules` kept in app kv `siteEngines`); `ui/EngineControl.tsx:32`; menus at `ui/Main.tsx:725-727` (engine badge popup) and `:829-831` (site panel "Engine" section); `core/sidebar.ts:84` (tab row menu) | The earlier claim "no per-site rule" was wrong. Rule store, menu items and the lookup order (tab choice → site rule → default) are shipped. **Missing:** a list of site rules in Settings to remove them (no `siteRules` reader in `ui/shell/src`; removal is only "Stop opening …" while on that site), and the "this call needs Chromium" banner of screen 74 (no hit). No native work [evidence: read]|
| ENG-08 Stale or refused engine | **P** (was M) | host `crates/mini-host/src/engines/er1.rs:19-21` (warn 21 days, refuse 42), `engines/mod.rs:471-474` (start refused, `reason: "stale"`), `:637-641,660-667` (list row: `reason` when refused, `stale`/`staleDays`/`warning` when warned); shell `pages/settings/engine.tsx:191` shows `reason` on a greyed row | Backend complete. **Missing in UI:** the 21-42 day `warning` the host sends on the engine row is never read (`warning` in `engine.tsx`/`engineLogic.ts` refers only to the switch dialog, `engineLogic.ts:204-213`), so the "older than 21 days" step is invisible; refusal shows as the row's grey reason. No dedicated "update or switch back" pair for this case was found beyond the generic row actions (`engine.tsx:158`). Shell only, S [evidence: read]|
| ENG-09 Engine cannot start: Try again | S | `engine.tsx:103-107` (problem card: reason, Try again, Use Built-in); `engine.tsx:69-70` (host keeps last failure reason) | "or log" link on failure not found [evidence: read] |
| ENG-10 Off-screen engine page | S | `apps/browser/src/ui/Offscreen.tsx:1-2,12` (canvas per tab, hidden textarea for keys/IME/paste, latest frame restored on return) | none [evidence: read] |
| ENG-11 Free disk, idle stop, uninstall | S | `engine.tsx` remove ~139 | `engine.tsx:139-140` remove confirm (Frees N bytes) read; idle stop is native: `crates/mini-desktop/src/engine_warmup.rs:1-4` (stopped after idle time in background) | read |
| ENG-12 Inspect Element / dev mode | S | `PageContextMenu.tsx:35-36`; `apps/browser/src/pages.ts:1588-1600` (`inspectTab`: on `developer_mode_off` asks the shell `mini.ui.askDeveloperMode()`, respects org lock, then opens) | none [evidence: read] |

### Browser (BRW)

| Id / title | Status | Shipped files | Missing / notes |
|---|---|---|---|
| BRW-01 Open site from address bar | S | `ui/shell/src/frame/BrowserBand.tsx:186-195` (combobox, listbox of suggestions); `apps/browser/src/core/suggest.ts:1,5` (one ranked list: tab, bookmark, history, url, search); `LoadBar.tsx:4` | none [evidence: read] |
| BRW-02 Ask Mini from address bar | P | `apps/browser/src/core/suggest.ts` (`looksLikeQuestion`, `askRow`: a question, ending in "?" or opening with a question word and three words or more, gets an "Ask Mini: …" row at the top of the list); `core/omnibox.ts` (`enterPick`: a plain Enter takes that row; `resolveCommit`: the row or ⌘↵ asks); `ui/Omnibox.tsx` and shell `frame/BrowserBand.tsx` (agent icon, footer "↵ ask Mini"); tests `core/askRow.test.ts`, `frame/browserBand.ui.test.ts` (round 40) | Row, plain Enter and ⌘↵ shipped. **Different:** asking opens the Agent pane with the question in its composer, as ⌘↵ always did; it does not start answering at once. **Missing:** ⌥↵ "ask in the background" (the Browser has no way to run the Agent without opening it short of invoking `agent.ask.v1` through `actions.invoke`, a new path not taken here); ⌥↵ on the row asks the same way. Web only, S [evidence: read] |
| BRW-03 Back/forward/reload/stop | **S** (was P) | `ui/Main.tsx:353,355-356` (⌘R, ⌘[, ⌘]); `ui/LoadBar.tsx:4` (trickles, completes, fades); `ui/PageNotes.tsx:18-22` (`FailedNote`: Try again / Open in Built-in), shown at `Main.tsx:613-615` | Every flow step found. The earlier gap ("Look again") belongs to screen 08, not this flow [evidence: read] |
| BRW-04 Chrome in top band | **S** (was P) | `sdk/types/toolbar.ts` `fitBand` (under 1000 px, the compact and tight tiers, every page item folds into ⋯; `chromeTier` `CHROME_FULL_AT` 1000; pill capped at `PILL_MAX` 380 and rooms measured from the island centre, so the island stays centred); `BrowserBand.tsx:21-38`; customize dialog; tests `state/toolbarModel.test.ts` (round 40) | Matches the vision and docs/design/browser-chrome-in-topbar.md § 4b. Web only [evidence: read] |
| BRW-05 Find in page | S | `ui/Main.tsx:351` (⌘F → `browser.find`), `:398-423` (open, text, count/idx, error, `closeFind`), `:540` (Esc closes) | none [evidence: read] |
| BRW-06 Zoom | P | `ui/Main.tsx:313-315,357-359` (⌘+ ⌘− ⌘0 confirmed, step 0.1); `core/types.ts:17-18` ("Per-tab zoom factor"); `BrowserBand.tsx:256-263` indicator | Not remembered per site (zoom lives on the tab). Web only, S [evidence: read] |
| BRW-07 Reader mode | **S** (was P) | `ui/Reader.tsx:4-10,28` (font, size, theme light/sepia/dark); `core/toolbar.ts` (Reader `default: "band"`, shortcut `Mod+Shift+R`; Reader settings in band); keys: `ui/Main.tsx` (⇧⌘R, ⌥⌘R kept), shell `frame/browserKeys.ts`, native App menu `state/nativeAppMenu.ts` ("Toggle Reader" ⇧⌘R, so it works while a native page has the keyboard); tests `frame/browserKeys.test.ts`, `state/nativeAppMenu.test.ts`, `core/toolbar.test.ts` (round 40) | The "Reader closed · original page" toast is not shown (closing just returns to the page). ⌥⌘R now works only where the shell or Browser frame sees the key, not from the native menu. Web only [evidence: read] |
| BRW-08 Print and export PDF | M | Behaviour search: no `print`/`PDF` item in the page menu (`ui/Main.tsx`), no print or PDF op in `crates/mini-desktop/src` (`cap.rs` ops: create … zoom, capture; `automation.rs:840` list) or `apps/browser/src/webview.ts` | All of it. **Native needed:** a host op for the system print dialog and for PDF export (WKWebView `printOperation`/`createPDF`, WebView2 `PrintToPdf`), then two page-menu items. M [evidence: read]|
| BRW-09 Share page | S | `ui/Main.tsx:431-440,690` ("Share page…" → `mini.intents.send({intent:"share.url"})`); `core/share.ts:6-12` (title always set, excerpt ≤600 chars from the reader, private tabs refused); handlers in `apps/notes/manifest.json:581`, `apps/agent/manifest.json:3040`, `apps/teamboard/manifest.json:613`; shell `frame/IntentChooser.tsx` | Matches: the chooser lists whichever apps handle `share.url` (Notes, Agent, Teamboard: save, ask, add as task). No native work [evidence: read]|
| BRW-10 Picture in picture | M | Behaviour search: no PiP/`pictureInPicture` in browser, shell or `crates/mini-desktop/src`; no ⌃⌘P command | All. **Native needed:** the host must enable and drive PiP on the page's video (WKWebView `allowsPictureInPictureMediaPlayback` / presentation mode; WebView2 has no direct API). M [evidence: read]|
| BRW-11 Private tab or window | P | `ui/Main.tsx` (⇧⌘N → private tab), `core/history.ts:1,15` (private never recorded); `pages.ts` (private tabs need an isolated engine; host `with_incognito`, crates/mini-desktop/src/native.rs `builder_for`); agent cannot see it: `agentGuard.ts` `pickTab` refuses the person's private tabs, `worker.ts` `browser.tabs.list.v1` leaves them out, `core/share.ts` hands nothing of a private page to another app; the start page says so (`ui/Pages.tsx` `PrivateShield`, "Kept from the agent"); tests `agent.test.ts`, `automation.test.ts`, `integrations.private.test.ts` | Private **tab** only, no private window: the Browser keeps one tab list for all its views, so a window of only private tabs needs a window-scoped tab set (app model work, M), not host work. No "Close private tab? Close and erase" confirm: whether one tab's data is erased on close depends on the host (one store per web view on macOS; WebView2 InPrivate shares one per profile), so the sentence was not added [evidence: read] |
| BRW-12 Site permission prompt | P | `ui/Prompts.tsx:19-36` (`PermissionBar`, Allow/Block plus a "remember" checkbox, on by default; agent-run grants never remembered `:21`); revoke at `ui/Main.tsx:813` ("Ask again for …" via `live.ts:93 forgetAnswer`) | Revoke exists (earlier note was wrong). Remaining difference: a bar with a checkbox, not the three Allow once / Always / Deny buttons of screen 10. Web only, S [evidence: read] |
| BRW-13 HTTP sign-in prompt | S | `ui/Prompts.tsx:51-86` (`AuthDialog`: user/password fields, Cancel / Sign in, vault-offered login; password kept only in the component `:3`) | none [evidence: read] |
| BRW-14 JS dialog / file chooser | S | `ui/Prompts.tsx:94-100` (`PageDialog` confirm/prompt), `:119` (`FileBar`), header `:1-2` (engine pauses the page until answered) | none [evidence: read] |
| BRW-15 Download a file | P | `ui/Downloads.tsx:31,35` (Open in Reader, Cancel); `core/downloads.ts:15-16` (`blocked` when org policy `browser.downloads = block`) | No "Open" (with the default app) and no "Show in folder". **Native:** the host has a reveal only for logs (`crates/mini-host/src/logs_api.rs:34`); a download reveal/open needs a host endpoint (mini-host, not mini-desktop). S [evidence: read] |
| BRW-16 Bookmark a page | **P** (was S) | `ui/Main.tsx:354,367-373` (⌘D toggles: adds with the page title, toast "Bookmarked" / removes) | No "name and folder" step on ⌘D; it saves silently with the title and no folder. Web only, S [evidence: read] |
| BRW-17 Bookmarks manager | P | `ui/Pages.tsx:272-310` (`BookmarksPage`: folder list, move, delete folder, Import button), `core/bookmarks.ts:8-11` | Search, folders, move, delete and import exist. No rename of a bookmark or folder in the page. Web only, S [evidence: read] |
| BRW-18 History page | P | `ui/Pages.tsx:231-263` (`HistoryPage` `:235`; search, You/Agent filter, "Agent · run" marker, remove one entry, Delete all history), `Main.tsx:520` (menu) | No ⌘Y binding (grep of `Main.tsx` keys and manifest); delete a **range** (last hour/day) missing, only one entry or all. Web only, S [evidence: read] |
| BRW-19 Extensions (v1 answer, v2 guest) | **P** (was M) | v1: the extension-shaped hole, Labs (`labsExtHole`, off): `core/extHole.ts`, `extHole.ts`, `ui/ExtHole.tsx` (a Chrome Web Store or Firefox Add-ons listing gets a dashed piece; one sentence on what it does, the built-in, Labs idea or recipe that does the job, refused kinds for coupons and wallets); `mini://extensions` page, on by default (`ui/ExtensionsPage.tsx`, `core/extHole.ts` `insteadRows`, `core/url.ts`; says Mini runs no extensions, points to the lab, lists what Mini does instead); tests `ui/ExtensionsPage.test.tsx` and the hole's own (round 40) | v2 guest with the four-cell card and dated grants: **native/host** (an engine that loads extensions, plus grant plumbing in `crates/mini-host`), L. The hole itself stays a Labs idea (not yet looked at against the live store pages). "Make the recipe" not built [evidence: read]|
| BRW-20 Content blocking per site | M | Checked again on main (round 40): X-ray now reads the other origins a page reached (`webview.ts` `origins`, Labs `labsXray`, `ui/XraySection.tsx`), but nothing filters a request: no tracker/ad blocking, counter or per-site toggle in `apps/browser/src`, `crates/mini-desktop/src` or `crates/mini-host/src` | All. **Native needed:** request filtering in the host (WKContentRuleList on macOS, `WebResourceRequested` on WebView2) with a blocked count per page, then the shield button and per-site toggle. Not built in round 40: no Rust changes allowed. L [evidence: read]|
| BRW-21 Ask about a selection | P | right-click: `ui/PageContextMenu.tsx:32` → `ui/PageActions.tsx:27` ("Ask Agent about Selection"); lasso card `ui/shell/src/state/lassoActions.ts:38-44` (Summarize, Translate, Explain, Ask the Agent) | Right-click offers only Ask; Summarize/Translate/Explain live in the lasso card. Web only, S [evidence: read] |
| BRW-22 Lasso a region | M | `lasso.ts:1-8` is text-selection only (polls the page selection every 400 ms, `LASSO_MAX` 4000). Host already captures a rectangle: `crates/mini-desktop/src/cap.rs:37-39` (`Capture { area: viewport | page | rect in CSS px }`, handled at `ops.rs:306`), exposed as `webview.capture` (`webview.ts:131`, which passes only `id`) | Drag-region mode, the Ask / Copy text / Copy image choices. Copy image and Ask need only shell/app work plus passing `area` through `webview.ts`. **Native needed only for OCR** (Vision framework / Windows.Media.Ocr) unless a model does it. M [evidence: read]|
| BRW-23 Page layout | **P** (was S) | edit sessions `apps/browser/src/siteLayoutLive.ts:74-92` (`layoutEdit.enter`); per-site store `siteLayout.ts:54-88` (per workspace, never private/agent tabs); revert `ui/PageActions.tsx:8-16` | Save per site and "Revert This Site's Layout" exist. Entry differs: edit mode starts from the shell (⇧⌘E / palette "Edit layout", `ui/shell/src/frame/commands.ts:129-130,184`), not from Page actions, which only shows the edit count once edits exist. S [evidence: read] |
| BRW-24 Open a link sent from another app | P | `ui/shell/src/state/openUrl.ts:7-13` (Browser if installed, else `window.open` → system browser); `core/identity.ts:86-89` | No "which handler" chooser. Web only, S [evidence: read] |
| BRW-25 Walkthrough: presenter | S | `apps/browser/src/ui/Walkthrough.tsx:1-5` (share only on "Share this page", invite from the waiting room, remove a guest `:739`, End `:899`); `core/walkthrough.ts` | none [evidence: read] |
| BRW-26 Walkthrough: follower | **P** (was S) | `ui/Walkthrough.tsx` (`openStep`: opens the step with the follower's own sign-in via `identityFor`, waits `STEP_LOAD_MS`, reports `follower.failed(…)` as a problem), Join with an invite code, "Exploring on your own" / Rejoin. Round 40: each shared page opens in its own tab, and a step back to a page already opened returns to its tab (`core/walkthrough.ts` `stepTab`) | **Different:** the invite does not "arrive": the follower pastes a code the presenter copied. Delivering it to the teammate needs a server-side push to that person, which the walkthrough room does not have (no new routes in round 40). S [evidence: read]|
| BRW-27 Send research packet | S | `ui/PacketDialog.tsx:1-2` (pick tabs and bookmarks, choose project, read what is sent and what was left out, nothing sent before Send), `:6-11` (draft, hold, journal); `portalShare.ts` | none [evidence: read] |
| BRW-28 Review a packet | S | `core/review.ts:5,25-46` (review is its own Portal note, reviewer reopens in own browser); `core/evidence.ts:43-44` (`unchanged` / `changed` / `unavailable`) | none [evidence: read] |
| BRW-29 Tabs sleep and wake | **S** (was P) | `apps/browser/src/tabManager.ts` (live/frozen/discarded; idle and `maxLiveTabs` budget; skips tabs with typed form input, so their form text is kept); `sleepAfterMinutes` default is 3 (`manifest.json`, `core/types.ts`, `settings.sleep.test.ts`). Round 40: a sleeping tab keeps where its page was scrolled and wakes there (`pages.ts` `sleepTab`/`noteWaking`/`restorePageScroll`), with a quiet "Woke up · back where you left it" (`core/sleepWake.ts`); the tab strip marks a sleeping tab "Asleep" (`ui/TabStrip.tsx`), as the sidebar already did | The "freed 142 MB" figure on the sleep note is not shown: the host reports no per-page memory. [evidence: read]|
| BRW-30 Search engine and home | S | `apps/browser/manifest.json:1971-1990` (`searchEngine` duckduckgo/google/…, `homePage` default `mini://newtab`); `state.ts:36,350`; new tabs use `homeUrl()` (`tabActions.ts:31`) | none [evidence: read] |
| BRW-31 Autofill from Vault | P | Round 40: while a sign-in field has focus on the page in front, "Use saved login" appears beside the address and in the band (`src/loginOffer.ts` asks the page only which kind of field has focus, `core/loginOffer.ts` `LOGIN_FIELD_SCRIPT`; `core/toolbar.ts` `vaultLogin`); pressing it lists the site's saved logins (`mini.vault.list`, asked per use by the host, `crates/mini-host/src/caps.rs:129`) and fills the pick with `mini.vault.fill` (`ui/LoginOffer.tsx`); Not now stops it on that page. The site popup's login list is unchanged | **Missing:** the save-new-login offer: reading a typed password into the Browser to hand to `vault.create` would put the secret in app memory; it needs a host-side capture so the password goes page → Vault directly. The Touch ID gate is the host's per-use vault approval, not traced further. M [evidence: read]|
| BRW-32 Passkey handoff | M | Checked again on main (round 40): no `passkey`/`webauthn`/`PublicKeyCredential` in browser, `crates/mini-desktop/src` or `crates/mini-host/src` | All. **Native needed:** the macOS browser passkey entitlement and WebAuthn delegation in WKWebView (WebView2 hands to Windows Hello itself), then the "reference and hand to the person" note. Not built in round 40: no Rust changes allowed. M [evidence: read]|
| BRW-33 Open a PDF link | P | Round 40: a PDF a page downloads opens in Reader through the existing `open.file` intent (`src/pdfLinks.ts`, rules `core/pdfLinks.ts`), or is offered with "Open in Reader", or is only kept, as the new Browser setting "PDF links" says (`pdfLinks`: reader / ask / keep, default reader); private and agent tabs only keep the download. "Open in Reader" in Downloads (`ui/Downloads.tsx`) is unchanged | **Missing:** a PDF the page engine shows inline (WebKit and WebView2 draw most PDFs in the page) never becomes a download, so it is not handed over. **Native needed** to see a PDF response before it renders (navigation-response MIME; `crates/mini-desktop/src` has no such hook). S-M [evidence: read]|
| BRW-34 Pop-up handling | S | host: `crates/mini-desktop/src/native.rs:3824` (`with_new_window_req_handler`); app: `apps/browser/src/pages.ts:2057-2066` (pop-up becomes a tab beside the opener, same private/agent identity, toast with Back) | none [evidence: read] |

### Reader / Files / Terminal / Editor / Vault / Remote apps

| Id / title | Status | Shipped files | Missing / notes |
|---|---|---|---|
| APP-READER-01 Open a PDF | S | `apps/reader/src/App.tsx:264` (`pickFile` → hidden file input), `:622,663` (drop a file), `:772,776` (empty state "Open a PDF…"); `handlers.ts:113` (`reader.open.picker.v1`); `manifest.json:495,515,526` (top-bar action, `open.file`, `open.pdf` intents) | All three entry points shipped. No native work [evidence: read]|
| APP-READER-02 Read and navigate | **P** (was S) | `Chrome.tsx:244-291` (sidebar tabs Outline / Pages / Results), `view/Thumbnails.tsx`; `Chrome.tsx:151` + `App.tsx:545` (page field, `gotoPage`); `App.tsx:312` (opens at remembered page); `core.ts:71` (library record per document) | **Different:** the position is kept only for workspace PDFs. A file picked or dropped from the computer "has no path, so no saved position" (`session.ts:119-124`), and a workspace PDF opened after a workspace change is not saved either (`session.ts:112-113`). So the vision's "resume on next open" fails for the main open path (READER-01). S [evidence: read]|
| APP-READER-03 Find in PDF | S | `keys.ts:45` (⌘F "Find in PDF"), `:50` (Esc closes the find bar); `view/usePageFind.ts`; `view/MarksLayer.tsx:6-21,58-62` (match boxes, `.mark.current`); `Chrome.tsx:277` (Results tab) | Highlights in page and a results list both present [evidence: read]|
| APP-READER-04 Appearance | S | `Chrome.tsx:164-165` (toolbar Appearance + separate HDR toggle), `:209` (Auto / Light / Dark / Sepia swatches), `:212-242` (popover: Reading mode, HDR contrast, Text size −/+, Line spacing, View) | Matches, with extras (Auto, Line spacing, View). HDR is also a separate toolbar button. CSS not compared with the vision [evidence: read]|
| APP-READER-05 Reading view | S | `Reflow.tsx:3,51-65` (`<article>` with headings `rh1..`, lists, tables in a focusable `tablewrap`), `:74,86` (`fontPx`, `lineHeight`); `keys.ts:30` (R toggles) | none [evidence: read]|
| APP-READER-06 Presentation | S | `view/Presentation.tsx:21-22` (→ ↓ PageDown Enter Space forward; ← ↑ PageUp back), `:64` (Esc on the exit button); `keys.ts:42` (⇧P); `styles.css:484` (`.present` `--present-bg: #000`) | none [evidence: read]|
| APP-READER-07 Print or save copy | S (native caveat) | `view/PrintDialog.tsx:7,27-34,78-81` (All / Current page / Pages range with validation "Enter a page or a range like 3-7"), `:62-71` (when printing is unavailable: "Save a copy" instead); `view/usePrint.ts:68-74`; `view/print.ts:52,153` (renders pages at `PRINT_DPI` 150, calls `window.print`) | App side complete. **Undetermined:** whether `window.print()` opens a dialog inside the desktop host: `crates/mini-desktop/src` has no print hook (see BRW-08), and the app falls back to "Save a copy" only when `window.print` is absent. Needs a run on macOS/Windows [evidence: read]|
| APP-READER-08 Properties | S | `Properties.tsx:12-17,32-35,60` (File name, File size, Title, Author, Subject, Keywords, Creator, Producer, Created, Modified, PDF version, Pages; page size in mm with paper name and orientation for the current page) | none [evidence: read]|
| APP-READER-09 Review with team | S | `apps/reader/src/ReviewPanel.tsx:1-3,13` (notes on the open revision, where each stands in the latest copy, "share for review" shows what leaves first; Portal via `ReviewClient`) | none [evidence: read] |
| APP-READER-10 Open review note at passage | S | `App.tsx:375-403` (opens the revision a review link names, bytes checked against the recorded hash, at the page and passage; says "The passage …" when it cannot place it exactly), `:425` | Reader side shipped. The Portal "Document reviews → Open in Reader" sender was not traced [evidence: read]|
| APP-READER-11 Ask agent about reading | S | `App.tsx:518` (`ask.agent` with "Explain this passage from “title” (page N)…"); `handlers.ts:104` (agent tools `reader.search.v1` and passage ids for citing) | none [evidence: read]|
| APP-READER-12 Shortcuts sheet | P | `Shortcuts.tsx:1,7,14-20` (sheet built from `BINDINGS`, grouped); `keys.ts:49` (? opens), `:50` (Esc) | **Missing:** "find a binding": no search field in the 39-line sheet. Shell/app only, S [evidence: read]|
| APP-READER-13 Large book | S | `ranged.ts:1-8,102-108` (byte ranges over `host.fs` read `{path, offset, length}`; old hosts that refuse >10 MB detected); `session.ts:114` (`transfer: "ranged"`) | Ranged streaming applies to workspace PDFs only; a picked file is read whole into memory (`session.ts:119-122`), still with no 10 MB limit [evidence: read]|
| APP-FILES-01 Browse and preview | **P** (was S) | `apps/files/src/App.tsx:198-203` (click a folder to enter it, a file to preview; Back), `:300` (parent button + breadcrumb), `:313` (one-level `role="listbox"` file list), `:287-294` (preview: text with Markdown outline, JSON tree, edit) | **Different:** a flat one-folder list with breadcrumbs, not the vision's expandable tree of the workspace folder. Preview shipped. App only, S-M [evidence: read]|
| APP-FILES-02 Find a file | S | `apps/files/src/App.tsx:150` (`files.find.open.v1` focuses the search), `:175` (`api.search` over the folder), `:266` (Enter opens) | none [evidence: read] |
| APP-FILES-03 Create checkpoint | **P** (was S) | `App.tsx:151` (top-bar `files.checkpoint.create.open.v1`), `:204-209` (`createCheckpoint`) | **Different:** a checkpoint saves the one selected file ("Select a file before creating a checkpoint."), not a snapshot of all tracked files, and is always labelled "Manual checkpoint": there is no name step. App + worker, S-M [evidence: read]|
| APP-FILES-04 Compare / restore | S | `App.tsx:27-34` (`rewindItems` for the kit `RewindScrubber`, ending at "Now"), `:250` (`api.diff` → diff text), `:214,252` (Restore with a confirm step, then reopens the file) | Diff and restore are per file, matching FILES-03's per-file checkpoints [evidence: read]|
| APP-FILES-05 Bookmark folders | **P** (was S) | `App.tsx:257` (toggle bookmark on a folder), `:298` (bookmarks fill the "Workspace folder" root `<select>`); `worker.ts:381-385` (kept in kv, max 30), `api.ts:19` (remove) | **Different:** bookmarks never reach the Recent files widget: `files.widget.recent.v1` lists only recently opened files (`worker.ts:369-373`). Bookmark, open and remove work inside the app. S [evidence: read]|
| APP-FILES-06 Off-limits paths | S | `apps/files/src/policy.ts:3-6` (.ssh, keychains, tokens, credentials…), `:26-34` (plain reason: "Credential and token folders are blocked."), `normalizePath` rejects escapes | Mini data is covered only by workspace confinement, not named [evidence: read] |
| APP-FILES-07 No folder yet | **M** (was P) | Behaviour search: no no-folder state in `apps/files/src` (no "folder"/"Choose" empty state; the only empty state is "select a file", `App.tsx:287`). Load failures go to `setError(explain(e))` (`App.tsx:114`), and `explain` rewrites only capability errors (`api.ts:22-25`), so the host's raw message is shown | Empty state explaining why, a Choose folder button and reload of the tree. Whether the shell can set a workspace folder from here was not traced. App only, S [evidence: read]|
| APP-TERM-01 Open a terminal | S | `apps/terminal/src/App.tsx:297` (`mini.pty.spawn`); host `crates/mini-caps/src/pty.rs:1013-1021` (default cwd = the workspace folder, else home) | none [evidence: read]|
| APP-TERM-02 Tabs and split | S | `layout.ts:1-8,37-49` (tabs hold a binary tree of panes; split right/down at ratio 0.5; remove pane), `:76-88` (`dividers`); `App.tsx:565-583` (drag a divider → `setRatio`); layout kept in kv | none [evidence: read]|
| APP-TERM-03 Profiles | S | `profiles.ts:5-14` (command, `cwd`, `env`, colour scheme or "" for the app setting); `ProfileDialog.tsx` (New profile, Edit, Delete, Colours) | none [evidence: read]|
| APP-TERM-04 Snippets | S | `SnippetPicker.tsx:1,11-12,27-29,48` (search, `{{name}}` placeholders asked first, typed, Enter pressed when the snippet's `run` flag is set; New/Edit/Delete) | "Insert or run" is a per-snippet flag, not a choice at pick time [evidence: read]|
| APP-TERM-05 Find in output | S | `apps/terminal/src/keys.ts:74` (⌘F → find); `App.tsx:395-409,837`; `FindBar.tsx:39-40` (Enter / ⇧Enter, Esc) | none [evidence: read] |
| APP-TERM-06 Command history | **P** (was S) | `HistoryPicker.tsx:22` (per-session list, secret-looking lines dropped), `:57` (Enter picks), `:76` ("↵ insert at terminal cursor … Review before pressing Enter") | **Different:** picking inserts the command; it does not rerun it (deliberate safety choice), and history covers this session only. S if rerun is wanted [evidence: read]|
| APP-TERM-07 Shell integration | S | `shellint.ts:1,10-11,25` (OSC 133 marks, OSC 7 folder, local hosts only); `App.tsx:200,375-378` (a `path:line[:col]` link sends `open.file` with `page: {line, column}`) | Editor landing at the line depends on the `open.file` handler honouring `page.line` (not traced) [evidence: read]|
| APP-TERM-08 Sessions keep running | S | `App.tsx:212` (`recover`: reattach to a session `mini.pty.list()` still has), `:248-259` (refresh against the host list; sessions closed here are killed once ended); `layout.ts:2` (tabs/splits kept in kv) | The earlier citation `sessions.ts:101,108` points at `explainIntent` (TERM-09), not session survival [evidence: read]|
| APP-TERM-09 Hand selection to Agent | **S** (was M) | `App.tsx:366-370` (`askAgent`: "Select some terminal output first" when empty), `:773` (toolbar "Ask the agent about the selection"); `sessions.ts:99-110` (`explainIntent`: `ask.agent` with the prompt "Explain this output from my terminal (title)…" prefilled, not sent, and the selection as a `terminal` attachment ≤40 000 chars) | The earlier "nothing in terminal/src" was wrong. No native work [evidence: read]|
| APP-TERM-10 Shell ended alert | S | `App.tsx:176-179` (`onExit` → `mini.activities.trigger`); `sessions.ts:47-56` (`endedAlert` `session.ended` with exit code or "signal" and run time; fallback line "{title} ended", high priority when the code is non-zero) | Fires only when the person is not looking at it and it ran at least `ALERT_MIN_RUN_MS`. The Open/Dismiss buttons come from the shell's activity surface (not re-read here) [evidence: read]|
| APP-TERM-11 Font size and family | S | `apps/terminal/manifest.json:124-125` (`fontSize` 9-32, `fontFamily`); keys `keys.ts:50,77-78` and `App.tsx:507` (zoomReset) | none [evidence: read] |
| APP-TERM-12 Drop files to paste paths | M | Behaviour search: the only `onDrop` in `apps/terminal/src` reorders tabs (`App.tsx:791`); `paste.ts` handles clipboard only; `crates/mini-desktop/src` has no drag-drop/file-drop handler (no `drag_drop`/`FileDrop`) | All. **Native needed:** a web view does not expose the real path of a dropped Finder file, so the host must forward drop paths (wry drag-drop handler) to the app; then quote and paste at the prompt. S-M [evidence: read]|
| APP-EDIT-01 Open workspace folder | S | `apps/editor/src/Tree.tsx`, `files.ts`; `App.tsx:65` (tab record), `:714` (per-workspace `dirs`/`expanded` tree state, reset on a workspace change) | Tree, click to open and tabs found; tree rendering itself not re-read line by line [evidence: read]|
| APP-EDIT-02 Quick open | S | `cm.ts:82` + `App.tsx:737` (⌘P); `QuickOpen.tsx:3,23` (`rankFiles` fuzzy, open tabs first) | none [evidence: read]|
| APP-EDIT-03 Find in files | S | `App.tsx:740` (⌘⇧F); `FindInFiles.tsx:66,76,85` ("N matching lines in M files", Match case, results grouped by file, picking a line opens it) | none [evidence: read]|
| APP-EDIT-04 Edit and save | S | `App.tsx:162-164` (dirty from the saved doc), `cm.ts:81` + `App.tsx:738` (⌘S); `:704-716` (on a context change dirty buffers are flushed as drafts and open tabs saved for that workspace, then restored on return) | "Keeps dirty tabs" holds through drafts, not by leaving the tabs on screen [evidence: read]|
| APP-EDIT-05 Recover drafts | S | `drafts.ts:1-6` (dirty buffer to localStorage by workspace and path; restored dirty with "Restored unsaved draft" when newer than disk, dropped when older); `session.ts:1-5` (open tabs per workspace in kv) | Drafts are written "a moment after the last keystroke", so the last moment before a crash can be lost [evidence: read]|
| APP-EDIT-06 Markdown preview | **P** (was S) | `App.tsx:67,752,792` (Edit / Preview segmented mode for `.md`), `:866-869` (Preview pane with `LazyMarkdown`) | **Different:** Preview replaces the source (`showEditor` only in Edit mode, `:753`) instead of rendering beside it. App only, S [evidence: read]|
| APP-EDIT-07 Diff | P | `apps/editor/src/App.tsx:106-107` (`diffBase`: `saved` or `checkpoint`); `DiffView.tsx:1-8` (rows, max 4000) | No git base (grep `git` in `apps/editor/src`: none); no next/previous hunk in `DiffView.tsx`. S-M [evidence: read] |
| APP-EDIT-08 Explain/Review/Fix | S | `ask.ts:1-9` (Explain / Review / Fix menu with hints), `:32-34` (prompts), `:40` (single-message fallback for `agent.ask.v1`); hand-off is `ask.agent` with the code as an attachment the Agent shows as a chip | none [evidence: read]|
| APP-EDIT-09 Review agent change | S | `ReviewPanel.tsx:6` ("A read-only view of a change the Agent proposed. Approve or deny happens in the Agent; this applies nothing."); `review.ts` (80 lines); `App.tsx:598` (shown once per id, refused for another workspace or project) | none [evidence: read]|
| APP-EDIT-10 Open file from app | S | `apps/editor/manifest.json:237-240` (`share.text` → "Edit as a draft"); `App.tsx:719-721` (`open.url` with a file: URL inside the workspace) | none [evidence: read] |
| APP-EDIT-11 Language packs | M | Behaviour search: no language-server client, diagnostics or completion in `apps/editor/src` ("language pack" there means lazily loaded CodeMirror syntax, `lang.ts:4`, `cm.ts:71`). Groundwork only: the contract knows a `languagePack` manifest shape (`crates/mini-contract/src/kinds.rs:60,218,223`), the update check files it as a pack (`crates/mini-host/src/updates.rs:268`), and the host service runner mentions starting a local language server (`crates/mini-host/src/service.rs:5`) | Library install and review of a pack, LSP plumbing between the service and the Editor, diagnostics/completion/build-task UI. **Host work needed** (process + LSP relay), not mini-desktop. L [evidence: read]|
| APP-VAULT-01 Add an item | P | `ui/shell/src/pages/settings/vaultLogic.ts:4-9` (`login`/`api_key`/`note`); `apps/vault/src/main.tsx:393` create form | No card type. S [evidence: read] |
| APP-VAULT-02 View and copy secret | S | `ui/shell/src/pages/settings/Vault.tsx:1,102-110` (explicit Show, hides after 30 s, copy clears clipboard after 60 s); page follows lock state `:14` | Reveal needs the vault unlocked, not a fresh unlock per reveal [evidence: read] |
| APP-VAULT-03 Live 2FA | S | `apps/vault/src/main.tsx:14,44,71-92` (`TotpCard`, code, period, `ProgressRing`, copy) | none [evidence: read] |
| APP-VAULT-04 Generate password | S | `apps/vault/src/main.tsx:6,25-41,114` (password or passphrase, length 20, a–z/A–Z/0–9/Symbols, entropy, "Use generated") | none [evidence: read] |
| APP-VAULT-05 Per-item agent rule | M | Behaviour search: no agent field on a Vault item (`apps/vault/src`, `pages/settings/vaultLogic.ts:11` item form has none). The nearest thing is a global rule in Settings → Agent and access (`pages/settings/AgentAccess.tsx:1,96`, action pattern e.g. `cap:vault.fill`, allow/ask/deny) that applies to every item | Per-item Ask/Allow/Never, its storage and enforcement in the agent login tool. Host + shell, M [evidence: read]|
| APP-VAULT-06 Vault unreachable | **P** (was S) | Vault app `apps/vault/src/main.tsx:259-262` (any non-approval error → `status: "unavailable"`), `:343` (that state reads "Running outside the vault — Open this app in Mini…"), `:365` (Refresh); shell `pages/settings/Vault.tsx:20` (`ErrorState` "Mini cannot reach the vault" with retry) | Settings matches. **Different in the Vault app:** the error is dropped and the message wrongly says the app runs outside Mini instead of naming the problem; Refresh is the retry. S [evidence: read]|
| APP-VAULT-07 Export vault | **P** (was M) | Settings → Privacy and data → backup (`pages/settings/PrivacyBackup.tsx:1-2`: file sealed with a chosen passphrase or the recovery key); host `crates/mini-host/src/backup.rs:157` includes `vault.export_all()` (`crates/mini-caps/src/vault.rs:1335-1336`, unlocked vault needed) | A passphrase-sealed file with the vault items exists, but only as part of the whole-profile backup; no Export in the Vault app or vault-only file. S [evidence: read]|
| APP-REMOTE-01 to -11 | S (all 11) | `apps/remote/src/ui/`: strip `TouchBar.tsx:1-3` (01), follow/pin `TouchBar.tsx:53-59` (02), schema sheet + confirm `ActionSheet.tsx:1-2,12` (03), `Deck.tsx:1-2` (04), Needs You approve/deny/answer `Requests.tsx:9-14` (05), DND/Presenting/Agent mode `Topbar.tsx:2,65-75` (06), QR/link/code, rotate, revoke `PairingModal.tsx:1-21` (07, 10), phone layout `Mobile.tsx:1` (08), code entry `PairEntry.tsx:1` (09), prompt from phone with per-device "show chat" `LiveOutput.tsx:5,41-47` (11) | none found; "row clears on desktop too" (05) not traced past `decide_request` [evidence: read] |

### Browsing screens (from screens.html)

I extracted only string literals from each screen's JS. Verified shipped counterparts below are from the flow work. Everything else is inference.

| Screen | Vision shows | Shipped counterpart | Status |
|---|---|---|---|
| 05 Visible hands | agent fills a portal form, step-by-step captions | `apps/browser/src/ui/ControlBar.tsx` (See-and-steer bar) | Inferred: Partial. Not compared in detail |
| 08 Look again | 30-day on-device page text, "Show what it said before", "Forget what Mini saw" | none found | Missing (see BRW-03) |
| 09 Stain | values from outside data hatched with their origin; wash / vouch; one wash cleans every copy; shown in the approval | only a boolean `tainted = !!who.web?.length` used to pick a memory scope (`apps/agent/src/core/memory/engine.ts:581-583`); no per-value origin, wash, vouch or approval display | Missing (read). No native work. L |
| 10 Browser | permission card (once / for this task / not allowed), downloads handed to agent, undo 10 s | `Prompts.tsx`, `Downloads.tsx` | Partial (BRW-12, BRW-15) |
| 11 Reader | article reader, byline, themes | `ui/Reader.tsx`, Reader app | Partial (BRW-07) |
| 42 History and downloads | pane beside page, failed download retry | `Pages.tsx`, `Downloads.tsx` | Partial |
| 59 Seasons / desk | season = workspace (own sidebar tint, apps, browser profile, memory); "desk at this hour" section on the start page with hour-based suggestions ("Asking again at 7:10 PM", "Won't suggest Weekend on Fridays") | StartPage `apps/browser/src/ui/Pages.tsx:175-254` (Bookmarks, Recently visited, starters, import); project profiles `profiles.ts`; sidebar tint is global `appearance.sidebarTint` (`ui/shell/src/state/sidebarTint.ts:7`, `store.ts:206`) | Partial (read): no desk section, no hour-based suggestion, no per-workspace tint. No native work. M |
| 62 Chrome on demand | chrome hides while reading | `BrowserBand.tsx` has no hide-on-read found | Inferred: Missing |
| 71 Recall | find a past pane layout by clues (Day / Shape / Who) from 90 days of pane history; "Forget 214 pane layouts" | only a 20-step layout undo (`ui/shell/src/state/layoutHistory.ts:1-6`, `HISTORY_LIMIT` 20; `Panes.tsx:83-85`); no stored layout history, no clue search | Missing (read). No native work. M-L |
| 72 Copy as call | Call view: controls show the `mini call notes.share --note …` line they would run; paste a line in the Terminal and Mini performs it with Visible hands after approval; "mini: unknown call. Try Call view…" | `mini call <action> <json>` CLI with host approval (`crates/mini/src/main.rs:160`, `595-636`, POST `/api/v1/actions/invoke`); one static example in Settings › Developer (`Developer.tsx:124`) | Partial (read): no Call view or per-control copy, flag syntax (`--note`) differs from the shipped JSON input, no Visible-hands rendering of CLI calls, no unknown-call hint. No native work. M |
| 74 Engine lens | per-site engine rule banner | site rule exists (ENG-07: `engines/model.ts:186-196`, `registry.ts:77-83`); no banner, no Settings list | Partial |
| 75 X-ray | "Who this page talks to": third-party companies per page, "Stored about you" (cookies, localStorage, IndexedDB sizes), cut a company, shield count in the address | only the global third-party cookie policy (`apps/browser/src/state.ts:39`, `webview.ts:152`) and per-profile clear (`profiles.ts:65`) | Missing (read). Needs native request observation and per-host blocking in crates/mini-desktop (none there, same as BRW-20) plus a site-storage size op. L |
| 76 Extensions | extension-shaped hole, answers via Mini features | Labs `labsExtHole` (`apps/browser/src/ui/ExtHole.tsx`) and the `mini://extensions` page (`ui/ExtensionsPage.tsx`) (BRW-19) | Partial (v1 only) |
| 99 Web rewritten | page rewritten into ingredients and steps, quoted line by line; "Dropped, with the reason"; edits marked ("Quantities halved… Asked by you"); Show original / Show rewrite | Reader mode only (`apps/browser/src/ui/Main.tsx:387`, `553`, `597`; `ui/Reader.tsx:7`), which extracts the article and toggles back. "Run Recipe on Page" (`PageActions.tsx:25`) opens the Recipes app, which is unrelated | Partial (read): no structured rewrite, no drop list, no edit log, no quote check. No native work. L |

"Vision shows today's product as-is" applies to screens 18-26, not to any browse flow, so that count is 0 here.

## 2. Counts by status (107 flows)

| Status | Count |
|---|---|
| Shipped | 67 |
| Partial | 31 |
| Missing | 9 |
| Vision shows today's product as-is | 0 |

Missing: BRW-08, BRW-10, BRW-20, BRW-22, BRW-32, APP-FILES-07, APP-TERM-12, APP-EDIT-11, APP-VAULT-05.
Partial: ENG-03, 06, 07, 08; BRW-02, 06, 11, 12, 15, 16, 17, 18, 19, 21, 23, 24, 26, 29, 31, 33; APP-READER-02, 12; APP-FILES-01, 03, 05; APP-TERM-06; APP-EDIT-06, 07; APP-VAULT-01, 06, 07.

By group: ENG 8S/4P, BRW 13S/16P/5M, Reader 11S/2P, Files 3S/3P/1M, Terminal 10S/1P/1M, Editor 8S/2P/1M, Vault 3S/3P/1M, Remote 11S. Every flow row now has evidence `read` (counts and changes in section 12). Round 40 (browser flows, part A): BRW-04 and BRW-07 P→S, BRW-19 M→P; BRW-02 and BRW-11 stay P with new notes.

## 3. New components and patterns ui/kit lacks (inference)

I did not inventory `ui/kit/src` component by component. The items below are what the Missing/Partial flows need and I did not find in shipped browser code.
- **Shield / per-site content-block popover** with counters: BRW-20.
- **Region-capture overlay** (drag rectangle, then OCR text card): BRW-22.
- **Permission card** with three-way choice (Allow once / for this task / Not allowed), remembered state on the button and address: BRW-12.
- **Engine-rule banner** and per-site engine chooser: ENG-07, ENG-08.
- **Look-again diff view** ("1 of 2", prev/next, "Show what it said before"): BRW-03.
- **Extension guest card** and recipe answers: BRW-19.
- **PiP, passkey sheet, print preview** are mostly native surfaces: BRW-10, BRW-32, BRW-08.
- **Binding search field** (Reader shortcuts): APP-READER-12.
- **Agent-rule field** and **card item form** (Vault): APP-VAULT-05, APP-VAULT-01.

## 4. New state/data needed and which modules extend

| Need | Extends | Native? |
|---|---|---|
| Per-site zoom | `apps/browser/src/core/types.ts:17-18` (currently per-tab) plus a site store | no |
| Per-site engine rule | `engines/registry.ts`, `engines/switch.ts`, `engineLive.ts` | maybe (engine launch) |
| Per-site content-block setting and counters | new `core/` module, site popup in `Main.tsx:796` | **yes** (network/content filter in crates/mini-desktop) |
| Page-text snapshot store (30 days, on-device, excludes private/Vault/skipped sites) | new module near `core/` history | maybe (disk store) |
| Persisted permission grants incl. agent-run | `core/prompts.ts:70-97`, `ui/Prompts.tsx` | no |
| Show in folder | `core/downloads.ts`, `Downloads.tsx` | yes (reveal in OS) |
| Print / PDF export | new browser action | **yes** |
| PiP | new browser action | **yes** |
| Passkey handoff | `Main.tsx` autofill area | **yes** (platform authenticator) |
| Region capture + OCR | `lasso.ts`, `Lasso.tsx` | **yes** (screen capture, OCR) |
| Vault card type, per-item agent rule, export | `vaultLogic.ts:4`, `apps/vault/src/core.ts` | export write needs file access |
| Terminal selection to Agent, file-drop paths | `apps/terminal/src/App.tsx`, `paste.ts` | drop may need native event |
| Editor language packs | new pack loader in `apps/editor` | download/verify infra reuse from engine packs |

## 5. Tokens, surfaces and chrome regions (thin: not fully verified)

Verified: shipped chrome is the shell `frame/BrowserBand.tsx`: nav group, address pill (lock, private/agent classes, engine tag), zoom row, right toolbar, More menu, tabs popover (300 px), Customize dialog. The page menu is `PageContextMenu.tsx`.
Vision regions seen in strings: address with permission mark, chrome-on-demand, side pane for history/downloads, agent inbox, reader view.
Not done: no CSS token comparison. The vision CSS uses vars such as `--eng`, `--guest`, `--bad` (seen in `browse-flows.js`) that I did not map to shipped tokens. Visual differences are therefore **unknown** beyond the structural ones above (permission bar vs card, reader button in menu vs top bar, text-selection lasso vs region).

## 6. Dependencies and suggested build order

| # | Slice | Size | Why |
|---|---|---|---|
| 1 | Persisted per-site state (zoom, permissions, later engine rule) | M | one store unlocks BRW-06, BRW-12, ENG-07; no native work |
| 2 | Permission card with Allow once / Always / Deny and revoke | M | needs slice 1; screen 10 |
| 3 | Small browser polish: Show in folder, bookmark rename, ⌘Y, ⇧⌘R, load-fail state, omnibox question-asks | M | many P items, each small |
| 4 | Vault: card type, per-item agent rule, export; browser save-login offer | M | independent of browser engine |
| 5 | Terminal: selection to Agent, file drop | S | self-contained |
| 6 | Stale/refused engine UI (ENG-08), per-site engine (ENG-07) | M | needs slice 1; backend state unverified |
| 7 | Look again snapshots and diff (BRW-03, screen 08) | L | new data store, privacy rules |
| 8 | Print/PDF, PiP | L | native |
| 9 | Content blocking, passkey handoff | L each | native, security review |
| 10 | Region lasso with OCR | L | native capture |
| 11 | Extensions guest | L+ | largest unknown; vision marks it new |
| 12 | Editor language packs | L | needs pack infra |

## 7. Ambiguities and contradictions for the owner

1. `browse-coverage.json` says all 107 are "full" but `isNew=true`/"not built" notes mark ENG-07, BRW-10, 19, 20, 22, 32, APP-EDIT-11. Which one is authoritative?
2. `where` paths for APP-TERM-09 and APP-EDIT-11 do not exist.
3. Permission model: bar with a remember toggle (shipped) vs card with three choices (vision).
4. Reader entry: top-bar ⇧⌘R (vision) vs menu default (`toolbar.ts:60`).
5. Selection actions: lasso card (shipped) vs right-click items (vision).
6. Zoom: per tab (shipped) vs per site (vision).
7. Private mode: tabs only vs "tab or window".
8. Chrome collapse: measured layout vs a literal 1000 px breakpoint.
9. ENG-08: does the engine backend already enforce staleness? If so only UI is missing.
10. Scope: screens 09, 59, 71, 72, 75 and 99 may belong to this report or to another area. (Now covered in section 8, but 09 and 99 probably need agent-side work, which I was told not to touch.)

## 8. Step 1: screens 09, 59, 71, 72, 75, 99 (second pass)

Evidence: vision text from each screen's JS string literals (the drawing code itself and the `browse-flows.js` renderers were not read, so layout/state detail is not covered). Shipped side searched by behaviour in `ui/`, `apps/*` (excluding `apps/agent`, which I was told not to touch) and `crates/`. A "no hits" result means a grep for the concept words found nothing, which is not proof of absence. Sizes: S under a day, M a few days, L a week or more.

| Screen | Element / concept | Status | Shipped evidence | Missing | Size |
|---|---|---|---|---|---|
| 09 Stain | A value from a web page is marked (hatched) and cannot be sent as-is | Missing | grep `vouch/stain/taint/provenance` finds an unrelated terminal line tracker (`apps/terminal/src/linetrack.ts:20`) and, in the agent, only a per-turn `tainted` boolean that picks a memory scope (`apps/agent/src/core/memory/engine.ts:581-583`) | origin tag on data, hatching style, send gate | L (touches data flow across apps) |
| 09 | "Wash with one of your contacts", "Vouch from the source…", "Show where it came from" | Missing | no hits | all three actions and the pick-in-page interaction | M each, after the origin tag exists |
| 09 | "Sending is never offered as Always", "Undo for 10 seconds" | Not determined | agent permission code is in `apps/agent`, not read | check whether once/task-only exists | n/a |
| 59 Seasons | Switch profile for new tabs | Partial | `apps/browser/src/profiles.ts:1-14` (project profiles, `newTabProfile` KV), `profileState.ts`, `ui/Identity.tsx` | these are Portal-project identities, not Work/Personal "seasons" with memory | M |
| 59 | Desk card on New tab ("Change to Weekend? You usually do at this hour", In an hour, Not on Fridays) | Missing | a new tab opens `homeUrl()` (`ui/Main.tsx:172`, `state.ts:350`); no desk page. grep for the strings: none | desk page, hour-pattern learning, snooze rules | L |
| 59 | Per-profile "Work memory" / "No agent memory" badges, 2 tabs / board / branch status | Missing | no hits | memory store link, status rows | M |
| 59 | "Change it in Settings > Workspaces" | Partial (read) | Settings › Workspaces exists (`ui/shell/src/pages/settings/Workspaces.tsx:24-40`: local workspaces, "Keep a set of apps and layout together") | no suggestion or schedule rules on it, and no tint/profile/memory per workspace | M (with the desk card) |
| 71 Half-remembered | Recall form: clue chips (Client, Day, Shape), "Think so" / guess marking, "Nothing fits those clues" | Missing | no hits. `ui/shell/src/state/crossSearch.ts` exists (not read) and is plain search | clue form, fuzzy ranking, guess weighting | M web layer if index exists; L otherwise |
| 72 Copy as call | "The call this control makes" / Copied the call | Missing | CLI exists (`crates/mini/src/main.rs`); only a static example at `ui/shell/src/pages/settings/Developer.tsx:124` | per-control call description + copy | M (every action needs a call name) |
| 72 | Paste a line into Mini and perform it with Visible hands, always asks first | Missing | no hits | parser, preview, run | L |
| 72 | `mini serve --headless`, paired-device grant "ci-laptop" 7 days | Partial (read) | `mini serve` runs the host headless on 127.0.0.1 (`crates/mini/src/main.rs:44`, `159`); pairing is `mini relay pair [--scope full\|read-only]` (`main.rs:39`) | no `--headless` flag (serve is always headless), no time-limited (7-day) grant found | S |
| 72 | Bin: trash / restore with 30-day window | Partial (read) | Notes Trash with restore and purge (`apps/notes/src/api.ts:12-15`, `App.tsx:32-33`, `572`) | no 30-day expiry found (grep `30 days`/purge timer in notes and mini-host: none) | S |
| 75 X-ray | List of third parties on the page (ads, analytics, social, CDN, first party) with per-row action | Missing | only third-party cookie policy: `state.ts:39`, `webview.ts:152`, `pages.ts:107` | request capture grouped by origin, entity list, UI | L, native for request observation |
| 99 Web rewritten | Recipe page rewritten to ingredients and steps, dropped items with reason, edits marked, "Showing the original page" | Missing | "Run Recipe on Page" (`ui/PageActions.tsx:25`, `integrations.ts:16`) opens the recipes app, which is something else | rewrite view, quote-only guarantee, drop reasons | L, needs model call plus verification that text is quoted |
| 99 | Permission card Allow once / Allow for this task | see BRW-12 | `ui/Prompts.tsx` bar | card UI | M |

## 9. Step 2: evidence labels on table rows

Every row in the three flow tables now ends with an `[evidence: ...]` tag (ENG-04 and ENG-11 were re-opened and are labelled `read`).
- `read`: all 107 flow rows (pass 2 opened ENG-04 and ENG-11; pass 3 traced the remaining 46 `read-by-line-ref` and 49 `name-only` rows). Pass-2 notes kept below for history. ENG-04/ENG-11 detail: ENG-11's idle stop is native: `crates/mini-desktop/src/engine_warmup.rs:1-4`. Remove confirm: `ui/shell/src/pages/settings/engine.tsx:139-140`. ENG-04: `ui/shell/src/pages/settings/engineLive.ts:69-74` toasts that Mini stayed on Built-in; `apps/browser/src/engines/switch.ts:27,67` set phase "error".
- `read-by-line-ref` and `name-only`: 0 rows left.

## 10. Step 3: native versus web-only (Missing flows and engine items)

I did not re-open the 13 Missing flows individually. This split is inference from what the feature needs; it is not verified against the host API.

| Item | Needs native (Rust/WebKit)? | Reason |
|---|---|---|
| ENG-07 Engine per site | Web only (now Partial, see row) | Rule store and lookup exist (`engines/registry.ts:77-83`); only the remaining Settings list is missing |
| ENG-08 Stale or refused engine | Web only (now Partial, see row) | Host already warns at 21 days and refuses at 42 (`crates/mini-host/src/engines/er1.rs:19-21`); the shell never shows `warning` |
| 75 X-ray (third parties) | Native | needs request observation in the webview; only cookie policy is exposed (`webview.ts:152`) |
| 09 Stain/wash/vouch | Web plus agent side | origin tags are data-model work; page-selection pick can use existing `elementPop.ts`/`lasso.ts`. Agent side not searched |
| 99 Web rewritten | Web plus a model call | page text is readable via existing reader code (`core/reader.ts`); quote-only check is pure code |
| 71 Recall, 59 Desk card, 72 Copy-as-call / paste-a-line | Web layer only (72 paste-a-line needs the host call table, not native work) | no new platform capability needed |
| BRW-20 content blocking, BRW-08 print/PDF, BRW-10 PiP, BRW-32 passkey handoff | Native (mini-desktop) | WebKit/WebView2-level features; `crates/mini-desktop/src` has none of them (pass 3 rows) |
| BRW-22 Lasso a region | Mostly web; native only for OCR | host already captures a rect (`crates/mini-desktop/src/cap.rs:37-39`) |
| APP-TERM-12 drop paths | Native (wry drag-drop handler) | web view hides the real path |
| BRW-15 download Open / Show in folder, APP-EDIT-11 language packs, APP-VAULT-05 | Host (mini-host), not mini-desktop | reveal exists only for logs (`crates/mini-host/src/logs_api.rs:34`) |
| BRW-31 offer on login-field focus | Native/host page event | no autofill hook in `crates/mini-desktop/src` |
Corrects pass 2, which listed content blocking as BRW-22 and print/PiP/passkey under wrong ids.

## 11. Step 4: visual mismatches (Browser band, address field, tab list, reader)

Method (verified by script): parsed every simple CSS rule in `docs/design/mini-vision/screens/mini-ui.css` whose selector starts with `.bb-`, `.tab`, `.reader`, `.rd-`, `.omni` or `.url`, and compared its declarations with `ui/shell/src/frame/browserBand.css` and `apps/browser/src/ui/styles.css`.
- 54 rules are byte-identical. 0 rules have different values.
- Vision-only: `.tab-drop-panel`, `.tab-drop-zone`, `.tab-drop-zone.hot`, `.tab-drop-spacer` (`mini-ui.css:3048-3051`). Shipped has them in `ui/shell/src/frame/tabDrop.css`, which I did not open. Not a confirmed mismatch.
- Shipped-only: 34 `.omni*` rules (`apps/browser/src/ui/styles.css:40` onward). Screen 10 uses none of them (0 `omni` hits in `10-browser.html`); it draws the address as `.bb-field` in the band. So the vision's address field is the band pill, and the older `.omni` field is leftover or used in the browser's own surface. Which one is on screen when is not determined.
- Screen 10's own `<style>` block is a copy of the shipped `styles.css` (its comment names `apps/browser/src/ui/styles.css` and `frame/BrowserBand.tsx`). Only two rules differ: `.br-card` (shipped adds `margin:0; border-radius:0; border:0; box-shadow:none`) and `.dl-bar span` (shipped `animation:none; width:100%; opacity:.5`, vision `transition:none`). These are probably the vision being older than shipped.
- Not compared: nested rules and media queries (my parser skips them), the reader (`apps/reader/src` CSS, screen 11) and the tab list's markup/sizing in the vision's drawing JS.

Conclusion (inference): the vision's CSS looks derived from the shipped CSS, so visual differences in these regions are in structure and content, not in sizes, radii or colours. This should be double-checked with a rendered comparison.

## 12. Counts after this pass (pass 3)

**Flows (107):** 65 Shipped, 32 Partial, 10 Missing. Evidence: 107 `read`, 0 `read-by-line-ref`, 0 `name-only`. Was 76/18/13 with 2 `read`.
**Status changes (19):** S→P: ENG-06, BRW-16, 23, 26, 29, 33, APP-READER-02, APP-FILES-01, 03, 05, APP-TERM-06, APP-EDIT-06, APP-VAULT-06. M→P: ENG-07, ENG-08, APP-VAULT-07. P→S: BRW-03. P→M: APP-FILES-07. M→S: APP-TERM-09.
**Screens (6 read in section 8):** 09 Missing, 71 Missing, 75 Missing, 59 Partial, 72 Partial, 99 Partial. The other 9 screen rows stay inferred.

**Largest gaps, ranked**
1. 75 X-ray + BRW-20 content blocking: native request observation/filtering in mini-desktop, shield, per-site toggle. L
2. 09 Stain / wash / vouch (per-value provenance through the agent). L
3. 99 Web rewritten (structured rewrite, drop list, quote check). L
4. APP-EDIT-11 language packs (LSP host relay). L
5. 71 Recall (stored pane history + clue search). M-L
6. BRW-19 extensions answer (v1 M; v2 guest is native, L).
7. Native trio BRW-08 print/PDF, BRW-10 PiP, BRW-32 passkeys. M each
8. BRW-22 lasso region, BRW-31 vault offer on focus + save, 72 Copy as call, 59 desk. M each
9. Small Partials (S each): BRW-16 name/folder on ⌘D, BRW-18 ⌘Y + delete range, BRW-12 three-button prompt, BRW-29 default 30→3 min, BRW-07 ⇧⌘R, ENG-03 skipped count, APP-VAULT-01 card, APP-EDIT-07 git base + hunks.

**Undetermined:** runtime behaviour (nothing was run); Touch ID gate on vault fill; whether Remote's "row clears on desktop" holds; whether the shell can pick a workspace folder (APP-FILES-07); agent-side screen 09; screens 05, 10, 11, 42, 62, 74, 76 still inferred; full CSS token diff (section 11 covers only band, address field, tab list, reader).
