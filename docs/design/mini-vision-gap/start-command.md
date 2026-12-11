# Mini vision gap: Start (ONB, ACC) and Command (SRC, NTF, VOI)

Vision sources: `docs/design/mini-vision/start.html` and `start-flows.js` (ONB, ACC); `command.html` and `command-flows.js` (SRC, NTF, VOI); `screens.html` and `screens/*.html`; flow titles from `FLOWS.md`.
Shipped code compared: `ui/shell/src`, `ui/kit/src`, `apps/*` and the related `crates/*`. The tree was read on 2026-12-08, with another agent's uncommitted edits in `apps/agent`.

Statuses:
- **Shipped**: the behaviour exists and matches the vision.
- **Partial**: the feature exists, but something is missing or looks different. The row says what.
- **Missing**: no behaviour was found. Each was confirmed with searches for behaviour, not just names.

Evidence labels:
- **read**: the code was read.
- **read (shallow)**: only the key lines or anchors were read.
- **name-only**: matched on file or symbol names alone. A name-only row is never called Shipped.

`command-flows.js` draws 11 NTF flows (01–07, 09, 10, 12, 13) and 15 VOI flows (01–07, 09–16). FLOWS.md also lists NTF-08, NTF-11, VOI-08, VOI-17 and VOI-18, but the vision does not draw them, so they are out of scope here.

## 1. Counts

| Set | Shipped | Likely shipped (name-only) | Partial | Missing | read | read (shallow) | name-only |
|---|---|---|---|---|---|---|---|
| ONB (22) | 14 | 0 | 4 | 4 | 22 | 0 | 0 |
| ACC (24) | 14 | 0 | 9 | 1 | 23 | 1 | 0 |
| SRC (21) | 10 | 0 | 11 | 0 | 17 | 4 | 0 |
| NTF (11) | 2 | 0 | 9 | 0 | 11 | 0 | 0 |
| VOI (15) | 7 | 0 | 8 | 0 | 13 | 2 | 0 |
| **Flows (93)** | **47** | 0 | **41** | **5** | 86 | 7 | 0 |
| Screens (11) | 4 | 1 | 5 | 1 | 4 | 6 | 1 |

### Changes from the earlier pass

The earlier pass is in the scratchpad files `sc-out-*.json`.

- **ACC-23** changed from Partial (inferred) to **Shipped** (read). `apps/browser/src/ui/Pages.tsx` has:
  - `StartSearch` (lines 61–84), with a scope picker and "Search or enter address"
  - starter tiles (line 159)
  - a "Recently visited" section (line 202)
- **ONB-07** stays Shipped; its evidence changed from inferred to read. `EngineStep.tsx`:
  - line 1: Built-in (recommended), WebKit, and Chromium "for developers"
  - lines 22–24: download size, and "Downloads in the background"
- **ONB-15** stays Partial; its evidence changed from inferred to read. `General.tsx:54` says "Open", not "Replay", and navigates to the onboarding page.
- **ACC-24** stays Partial; its evidence changed from inferred to read (shallow):
  - `ui/shell/src/pages/common/scopes.ts:127` skips guest orgs.
  - `apps/portal/src/projects.ts:134` labels the role "Guest".
  - The names-only directory was not found.
- **ACC-05** stays Missing, now with a qualification:
  - The server side exists: `crates/mini-portal/src/service/oidc.rs:12,30,37` (callback URL, `get_sso` and `put_sso`).
  - The admin config also exists: `apps/portal/src/governance.ts:1-30`.
  - There is no "Sign in with organisation" on the desktop: no SSO or OIDC appears in `ui/shell/src` or `crates/mini-host`.
- **ONB-19 to ONB-21** stay Missing, now confirmed by searches for behaviour (ONB-22 was built since and is Shipped; see its row):
  - ONB-19: no reader for Chrome, Brave or Safari profiles, and no `places.sqlite`. Bookmark-file import is ONB-18.
  - ONB-20: no password or CSV import.
  - ONB-21: no `LSSetDefaultHandler` or default-browser registration. `crates/mini-desktop/src/win.rs:141` only opens links in the default browser.
  - ONB-22: no hint, coachmark or "seen" state.
- **SRC-10** stays Partial; its evidence changed to read, and native detail was added:
  - `crates/mini-desktop/src/clipboard.rs` is 106 lines, keeps 50 entries of up to 64 KiB, and has no concealed-type filtering.
  - It is watched only while the palette or the app is active (`native.rs:2989-2995`). This is not a system-wide opt-in.
- **SRC-05, SRC-16, SRC-20 and SRC-21** stay Partial; their evidence changed from inferred to read (shallow):
  - SRC-05: no "attach to strip" in `Palette.tsx`.
  - SRC-21: skills appear only through the composer's `/` and `@` (`apps/agent/src/ui/CommandPalette.tsx:54-55`), not as palette rows.
- **Shipped spot-checks.** At least 8 Shipped rows per set were re-checked against their anchors in this session:
  - ONB: 01, 03, 05, 08, 09, 11, 13, 16
  - ACC: 01, 07, 09, 12, 13, 15, 19, 21
  - SRC: 01, 02, 03, 04, 07, 08, 09, 12, 14, 19

  All anchors are still present.

## 2. Flow table

### ONB: first run (22)

| id | title | one line | status | evidence | shipped file:line | missing or different |
|---|---|---|---|---|---|---|
| ONB-01 | Pick where to start | First run offers Browser, Editor, Agent | Shipped | read | ui/shell/src/frame/FirstRunChoice.tsx:1-60 | — |
| ONB-02 | Welcome: choose a path | Just me / team / portal | Partial | read | ui/shell/src/pages/onboarding/index.tsx:255-330 | Radio list with arrow keys instead of the three-card bento; no lead card, no expand-in-place |
| ONB-03 | Quick start | Express setup in seconds | Shipped | read | onboarding/logic.ts:1-60; index.tsx:60-170 | — |
| ONB-04 | Customize setup | Streamlined custom flow | Shipped | read | logic.ts:10-45; index.tsx:190-250 | — |
| ONB-05 | Name personal workspace | Name step | Shipped | read | index.tsx:330-360; state/setupDraft.ts:1-40 | — |
| ONB-06 | Team step | Not now / join / start portal | Shipped | read | logic.ts:10-40; index.tsx:300-330 | — |
| ONB-07 | Choose browser engine | Built-in, WebKit, Chromium | Shipped | read | pages/onboarding/EngineStep.tsx:1-35 | — |
| ONB-08 | Starter apps | Choose starter pack | Shipped | read | index.tsx:985-1050; logic.ts:120-180 | — |
| ONB-09 | Connect a model | Detect and connect a provider | Shipped | read | index.tsx:540-680; logic.ts:180-300 | — |
| ONB-10 | Done | First Mini ready | Shipped | read | index.tsx:985-1089 | — |
| ONB-11 | Locked sidebar shows draft | Setup draft in the sidebar | Shipped | read | frame/Sidebar.tsx:194-240 | — |
| ONB-12 | Quit and resume | Resume setup later | Shipped | read | logic.ts:35-70; index.tsx:30-60 | — |
| ONB-13 | Save recovery key | Non-blocking: Copy, Download, Print | Shipped | read | pages/onboarding/Recovery.tsx:1-174 | — |
| ONB-14 | Dashboard setup checklist | Remaining setup steps | Partial | read | apps/dashboard/src/core/setup.ts:1-99; ui/Setup.tsx:1-70 | Steps are ask, widgets, customize and requests, instead of recovery key, model, engine, invite team and try agent; no deep links into Settings |
| ONB-15 | Revisit welcome tour | Replay from Settings | Partial | read | pages/settings/General.tsx:54 | Button says "Open" and reruns full onboarding, not a "Replay" tour |
| ONB-16 | Start team portal | One-click local portal | Shipped | read | index.tsx:880-960; logic.ts:200-230 | — |
| ONB-17 | Remote portal | Portal on a server | Shipped | read | index.tsx:880-960 | — |
| ONB-18 | Import bookmarks file | HTML bookmarks import | Partial | read | apps/browser/src/ui/Pages.tsx:115-143; core/bookmarkImport.ts | No folder preview before import (only a summary afterwards); offered in the Browser's Pages, not at first run |
| ONB-19 | Import browser profile | Pick a browser; bookmarks, history and chosen cookies | Missing | read | — | No profile readers, history or cookie import, read-only preview, or first-run offer. Needs the Rust host (profile readers, file access, cookie stores); not buildable in the shell alone (round 40). |
| ONB-20 | Import passwords | Export → sealed vault box | Missing | read | — | Nothing in apps/vault or crates. Needs the Rust host (password stores, Keychain or DPAPI) and the vault; not buildable in the shell alone (round 40). |
| ONB-21 | Default browser | "Make Mini your default browser?" | Missing | read | — | No OS registration (see win.rs:141). Needs the Rust host (OS default-browser registration); not buildable in the shell alone (round 40). |
| ONB-22 | First-run hints | One-line gesture hints | Shipped | read | state/firstHintsModel.ts, state/firstHints.ts, frame/FirstHint.tsx | Read (round 40; built in an earlier round, see SHELL-IDEAS-BUILT.md "Flow ONB-22"). One-line hints for the sidebar, split and search gestures with the key read from Shortcuts, placed off pane bodies, gone on the key, the close button or 8 s, each shown once on this device, Settings › General › Don't show tips. Different: shown once, not up to three times. |

### ACC: accounts and workspaces (24)

| id | title | one line | status | evidence | shipped file:line | missing or different |
|---|---|---|---|---|---|---|
| ACC-01 | Connect a portal | Sign in or join | Shipped | read | pages/settings/Accounts.tsx:29; accountsLogic.ts:1-120 | — |
| ACC-02 | Register with setup code | First operator | Shipped | read | Accounts.tsx:120-224; accountsLogic.ts:40-90 | — |
| ACC-03 | Accept an invite | Invite link → join | Partial | read | accountsLogic.ts:1-60 | No preview of the org, role and inviter before accepting; no result for the template apps install |
| ACC-04 | Join org in onboarding | Join during first run | Partial | read | onboarding/index.tsx:662-870 | The Managed step lists only Required apps; no list of suggested apps; the order and copy of the org step differ |
| ACC-05 | SSO (OIDC) | Sign in with organisation | Missing | read | server: crates/mini-portal/src/service/oidc.rs:12-37; admin: apps/portal/src/governance.ts:1-30 | No desktop button, browser hand-off or code exchange |
| ACC-06 | Org template on join | Kit installs on join | Partial | read | Accounts.tsx:50-110; index.tsx:815-870 | No accept or skip UI for suggested apps; no "sidebar updated" summary |
| ACC-07 | Switch workspace/project | Sidebar switcher | Shipped | read | frame/Sidebar.tsx:60-140; sidebar/WorkspaceMosaic.tsx | — |
| ACC-08 | Local workspace CRUD | Create, rename, remove | Partial | read | pages/settings/Workspaces.tsx:1-89 | Delete offers no choice between keeping and deleting the workspace data |
| ACC-09 | Workspace map | All workspaces as frames | Shipped | read | pages/map/index.tsx:1-119 | — |
| ACC-10 | Next/previous workspace | Step through workspaces | Shipped | read | state/workspaceStep.ts; state/workspaceStepModel.ts (`switchedWords`); frame/Frame.tsx (Ctrl+Shift+[ / ]); state/shortcutsModel.ts (DEFAULT_KEYS); frame/workspaceSwitch.ui.test.ts | Palette, switcher menu, sidebar swipe and Ctrl+Shift+[ / ] all step and end in a toast "Atlas · Next workspace. Press Ctrl+Shift+[ to go back." that names the key back as the person bound it (left out when unbound) and replaces itself on quick steps. The keys are Ctrl+Shift+[ / ] rather than the mock's ⌃⌥← / →, which arrange panes. |
| ACC-11 | Publish team kit | Workspace → kit | Partial | read | frame/KitDialogs.tsx:20-110 | No explicit version field (the server assigns it on republish) |
| ACC-12 | New workspace from kit | Browse, preview, apply | Shipped | read | KitDialogs.tsx:112-235 | — |
| ACC-13 | Review kit update | Adopt or skip | Shipped | read | KitDialogs.tsx:236-347 | — |
| ACC-14 | Save recipe and launch | Layout recipe | Partial | read | commands.ts:58-62; RecipeLaunchDialog.tsx:1-76 | Save does not ask for a name (it auto-names; rename later) |
| ACC-15 | Identity chip | Which profile a tab uses | Shipped | read | apps/browser/src/ui/Identity.tsx:1-153 | — |
| ACC-16 | Add profile for project | New project profile | Shipped | read | Identity.tsx:80-120 | — |
| ACC-17 | Deep link, no profile | Choose profile prompt | Shipped | read | Identity.tsx:120-153 | — |
| ACC-18 | Clear project profile | Wipe one profile | Shipped | read | Identity.tsx:130-153 | — |
| ACC-19 | Sign out / disconnect | Remove account | Shipped | read | Accounts.tsx:37-60 | — |
| ACC-20 | Just you on this Mac | No-account state | Shipped | read | Accounts.tsx:33-36 | — |
| ACC-21 | Device approval wait | Pending approval | Shipped | read | accountsLogic.ts:90-110 | — |
| ACC-22 | Choose start page | Where Mini opens | Shipped | read | pages/settings/General.tsx; state/startPage.ts (`NEW_TAB_START`, `lockedStartLine`) | Start page offers Where I left off, Library, Dashboard, New tab (with the Browser) and each app; saving says "Saved. Mini opens there next time."; the organisation-set case reads "Set by your organisation", "Fieldwork Studio · Dashboard" and "Your admin chose this. You can still open a new tab any time." |
| ACC-23 | New tab start page | Search field, favourites, recents | Shipped | read | apps/browser/src/ui/Pages.tsx:61-84,159,175-202 | — |
| ACC-24 | Guest member | Limited guest view | Partial | read (shallow) | pages/common/scopes.ts:127; apps/portal/src/projects.ts:134 | Names-only directory and the app limits were not found |

### SRC: search and palette (21)

| id | title | one line | status | evidence | shipped file:line | missing or different |
|---|---|---|---|---|---|---|
| SRC-01 | Open the palette | ⌘K inline or standalone, with recents | Shipped | read | frame/Palette.tsx:216-262,740-812; state/rank.ts:70 | — |
| SRC-02 | Narrow by scope | Scope chips | Shipped | read | Palette.tsx:39-60 | — |
| SRC-03 | Omni-search | Search across apps | Shipped | read | state/crossSearch.ts:38 | — |
| SRC-04 | Stale/failed source | Notice for failed sources | Shipped | read | crossSearch.ts:234 | — |
| SRC-05 | Open app or view | Open, or attach to the strip | Partial | read (shallow) | commands.ts:200-260; Palette.tsx:504-520 | No "attach stage to the strip" choice |
| SRC-06 | Action with a form | Fields, side pill, approval | Partial | read | state/schema.ts; Palette.tsx:140-200,420-480 | No confirm step for risky actions |
| SRC-07 | Ask the agent | Ask row | Shipped | read | Palette.tsx:137-160,392-396 | — |
| SRC-08 | Calculator | Math and conversions | Shipped | read | state/calc.ts:115 | — |
| SRC-09 | Quicklinks | Templated links | Shipped | read | state/quicklinks.ts:12 | — |
| SRC-10 | Clipboard history | Recent copies | Partial | read | Palette.tsx:345-362; crates/mini-desktop/src/clipboard.rs:1-25; native.rs:2989-3012 | Enter copies but does not paste; no opt-in toggle; no concealed or password filtering; watched only while Mini is active |
| SRC-11 | Snippets, emoji | Insert text | Partial | read | frame/palette/content.ts:1-48 | Copies instead of inserting; no `{name}`; only 12 symbols |
| SRC-12 | Window tiling | Tile presets | Shipped | read | frame/palette/system.ts:1-60 | — |
| SRC-13 | System commands | Lock, theme, quit | Partial | read | system.ts:22-72 | Quit has no "work is running" confirm |
| SRC-14 | Launch OS app | System apps | Shipped | read | state/desktopBridge.ts:207 | — |
| SRC-15 | Frecency and pins | Ranked results, pinning | Partial | read | state/usage.ts; rank.ts:48-160 | No palette pin, Pin/Unpin menu or "Used N times" |
| SRC-16 | Seed from selection | Selected text → palette | Partial | read (shallow) | state/store.ts:141-150 | No capture from other apps; no chip; no Ask/Save/Add rows |
| SRC-17 | Keyboard-only | Full keyboard | Partial | read | Palette.tsx:596-620 | No ⌘1–9; Esc closes instead of first clearing the query |
| SRC-18 | No results | Empty state | Partial | read | Palette.tsx:796-800 | No "Search the web"; wording differs |
| SRC-19 | Search settings | Settings search | Shipped | read | pages/settings/search.ts:9 | — |
| SRC-20 | Search this workspace | Scoped search | Partial | read (shallow) | crossSearch.ts:180-225 | Grouped by kind, not by app; no "scoped to" label |
| SRC-21 | Agent palette | ⌘K in Agent | Partial | read (shallow) | apps/agent/src/ui/CommandPalette.tsx:1-236 | Skills are not palette rows |

### NTF: notifications and requests (11)

| id | title | one line | status | evidence | shipped file:line | missing or different |
|---|---|---|---|---|---|---|
| NTF-01 | Toast | Message and action, auto-dismiss, pause on hover | Partial | read | state/store.ts:381-386; ui/kit/src/toasts.tsx; tokens.css:495-512 | Fixed timer (7.0 s with an action, 4.5 s without) that does not pause on hover or focus; no countdown bar; no 10-minute undo window; bottom-right instead of bottom-centre |
| NTF-02 | Top-bar inbox | Bell, panel, open, mark read | Partial | read | frame/Inbox.tsx:27-150; state/inbox.ts:89 | No "Mark all read"; no avatar per row; Portal items only (no Calendar or other sources) |
| NTF-03 | Open Requests | List → chain → filters | Partial | read | pages/requests/index.tsx:51-103,110+ | No filter chips (app, agent, status); rows show a kind icon instead of the requester's avatar and risk |
| NTF-04 | Decide a request | Sheet with risk and countdown | Partial | read | pages/requests/logic.ts:48-68; index.tsx:124,138 | "Always allow" is offered even for a push to a shared remote; countdown is a text pill, not a draining bar; "Deny" instead of "Don't allow" |
| NTF-05 | Approve inline in Dashboard | Needs-you row | Partial | read | apps/dashboard/src/ui/builtins.tsx:132-175 | Approve and Deny only open Requests; the row does not clear in place. Probable bug: Requests reads only `params.id`/`params.sub` (index.tsx:23), so `params.request` is ignored |
| NTF-06 | Request expires | Expire, notify the agent | Partial | read | crates/mini-host/src/housekeeping.rs:37; dispatch.rs:1376; requests/index.tsx:198 | No "Request expired" toast with "Tell the agent" |
| NTF-07 | OS notification | System notification when Mini is in the background | Shipped | read | crates/mini-desktop/src/notifications/mod.rs; crates/mini-host/src/delivery.rs:20-45,745-765 | — |
| NTF-09 | Proactive top-bar activity | Terminal or recipe failure alert | Partial | read | crates/mini-host/src/proactive.rs; mini-contract/src/topbar_activities.rs:28; apps/recipes/manifest.json | Recipes' `routine-failed` has no actions, so there is no "Open run log" |
| NTF-10 | Island card | Pill → card, inline decide | Partial | read | ui/shell/src/frame/Island.tsx:125-182; apps/island/src/ui/Dock.tsx | Pending requests show "Not now"/"Review" instead of inline "Don't allow"/"Allow once" |
| NTF-12 | Top-bar widget chips | Chips, one tab stop | Shipped | read | frame/TopbarWidgets.tsx | — |
| NTF-13 | Remote approvals | Phone approves | Partial | read | apps/remote/src/ui/Requests.tsx:9-93; TouchBar.tsx | No "Confirm approve" step; Touch Bar is a web emulation; the desktop shows no "Answered from your phone" toast |

### VOI: voice, island, menu bar, lock (15)

| id | title | one line | status | evidence | shipped file:line | missing or different |
|---|---|---|---|---|---|---|
| VOI-01 | Hold to talk | Hold the shortcut, speak, release | Partial | read | ui/shell/src/frame/voice/start.ts:1-54; apps/voice/src/controller.ts:53,143-166,261 | No voice-tinted window rim; live words only with Web Speech |
| VOI-02 | Tap to keep listening | Session stays open | Partial | read | controller.ts:68,320 | No visible "Closing in N s"; stops after 90 s of silence with a notice |
| VOI-03 | Voice stage | Expanded stage | Shipped | read | apps/island/src/ui/Voice.tsx:69-96; scene.ts; orb.ts | — |
| VOI-04 | Spoken replies, barge-in | Speaking stops when you talk | Partial | read | controller.ts:244,298-308,538-571 | No barge-in on speech (TTS stops only when a new recording starts); narration is one line, not per step |
| VOI-05 | Mic permission | Denied → System Settings | Partial | read | apps/voice/src/core/errors.ts; ui/Main.tsx:258 | Text and Retry only; no "Open System Settings" button or deep link |
| VOI-06 | Voice app main | Status, provider, shortcut, history | Partial | read | apps/voice/src/ui/Main.tsx:61-117,189-280,306-386 | History rows have only "Open Agent" (no Replay or Stop per session); provider and shortcut are on the Settings tab, not on a status card |
| VOI-07 | Record a debrief | Record or paste → draft → preview → share | Shipped | read | apps/voice/src/ui/Debrief.tsx:1-129; core/debrief.ts; session/debrief.ts | — |
| VOI-09 | Island app | Entries shown, Voice button | Shipped | read | apps/island/src/ui/Home.tsx:11-42 | — |
| VOI-10 | Voice from palette | "Start voice" row | Shipped | read | frame/commands.ts:81,154 | (No voice rim afterwards; see the visual list) |
| VOI-11 | Replace Voice Island | Migrate to Voice and Island | Partial | read | frame/voice/migration.ts:28-50; state/islandMigration.ts | Toast with a Switch button instead of the "Switch to Voice and Island?" sheet; no "Moving your settings" progress step |
| VOI-12 | Menu bar popover | Needs you, Now, widgets, actions | Shipped | read (shallow) | pages/menubar/MenuBarPopover.tsx:41-176; GlanceSections.tsx:43-130 | Pause covers the whole popover (line 75), so per-run pause cannot be confirmed |
| VOI-13 | Customize menu bar | Choose widgets and actions | Partial | read | frame/MenubarCustomize.tsx:13-45; state/menubarPrefs.ts | A dialog instead of Settings › Menu bar in the main window; Settings has no Menu bar section |
| VOI-14 | Notch island | Compact island; expands on hover; decide in place | Shipped | read (shallow) | pages/island/NotchIsland.tsx:4,81-82,108-140 | Where the Settings toggle lives was not confirmed (state/backgroundLogic.ts mentions it) |
| VOI-15 | Redacted while locked/presenting | Four audiences | Shipped | read | state/glanceModel.ts:19,79,105-129 | — |
| VOI-16 | Lock-screen widgets | Counts and bars when locked | Partial | read | frame/LockWidgets.tsx:1-28; state/lockWidgets.ts:41-44 | No "Locked: unlock Mini to open anything here" toast (widgets are inert); the default auto-lock (5 min in the vision) was not confirmed |

## 3. Screens

`screens.html` confirms the list of candidates. Screens 32 (inbox and island), 85 (ambient rim) and 86 (four audiences) are related, and are covered through NTF-02, NTF-10 and VOI-15.

| # | screen | status | evidence | shipped file:line | missing or different |
|---|---|---|---|---|---|
| 01 | Everyday window (home) | Likely shipped (name-only) | name-only | frame/Frame.tsx, Sidebar.tsx, TopBand.tsx, BrowserBand.tsx, Panes.tsx | Not compared visually |
| 07 | ⌘K anchored to the focused pane with previews | Partial | read (shallow) | ui/shell/src/styles.css:178; Palette.tsx | Palette is centred in the window, not anchored to the pane; no previews of a verb's result on the pane's content |
| 08 | Address bar "Look again" | Missing | read (shallow) | — | No retained page text (30 days) and no "changed since you looked" |
| 27 | First run | Shipped | read | FirstRunChoice.tsx | The "Bring your tabs" tile on the new tab depends on ONB-19 |
| 28 | Lock screen | Shipped | read (shallow) | frame/LockScreen.tsx (passphrase and recovery key) | — |
| 29 | Launcher | Shipped | read (shallow) | frame/Launcher.tsx:1-5; frame/launcher/* | — |
| 36 | Voice: say it, see it | Partial | read (shallow) | apps/voice | Vision: nothing runs until Run, and auto-run is off. No Run gate found; voice goes straight to the Agent |
| 51 | Onboarding pages | Partial | read | pages/onboarding/* | As in ONB-02 and ONB-14 |
| 53 | Menu bar and customize | Partial | read | MenuBarPopover.tsx; MenubarCustomize.tsx | As in VOI-13 |
| 61 | One glance from the lock | Shipped | read | glanceModel.ts:105; LockWidgets.tsx | — |
| 83 | Hyper key and Shortcuts | Partial | read (shallow) | crates/mini-desktop/src/shortcuts.rs:1-112; sdk/js/src/shortcut.ts; frame/Overlays.tsx:116 | Hyper chords exist only for system shortcuts such as voice; the Mod+/ sheet is read-only; no "any command can have a key" recorder; no hold-Caps-Lock map |

## 4. Missing from ui/kit

The kit exports these, among others: Toast, ToastStack, Pill, Segmented, Avatar, PresenceStack, NeedsRing, Breath, ProgressLine, Sheet, Dialog, Popover, Stepper, RedactedBody and GlanceBody.

These flows need the following, which the kit does not export:

- **WindowRim / tide.** The breathing inset rim with agent, hot, voice and app tints (command.html:20-21). Needed by NTF-04/05/06, VOI-01/10 and screen 85.
- **CountdownBar.** A draining bar that pauses on hover and focus. Needed by toasts (NTF-01), the request sheet (NTF-04/06) and the voice close countdown (VOI-02).
- **Timed toast.** The kit `Toast` has no timer API; the timer lives in shell `store.ts:381`.
- **FilterChips.** Multi-select chips for app, agent and status (NTF-03). `Segmented` is single-select.
- **RequestChain / RiskPill.** The who → agent → resource chain and the risk level. These are currently local to `pages/requests`.
- **DecisionButtons.** Don't allow / Allow once / Always, with rules for when Always is offered. Shared by Requests, Island, Notch, Menubar and Remote.
- **HintBubble / coachmark.** Needed by ONB-22.
- **PreviewPane.** A verb's result shown against the pane (screen 07).
- **Orb.** Exists only in `apps/island/src/ui/orb.ts`; not shared.

## 5. State and data each gap needs, and whether it needs native work

| Gap | State or data | Extends | Native (Rust/host)? |
|---|---|---|---|
| Toast pause, bar and undo (NTF-01) | Per-toast remaining time, paused flag, undo deadline | ui/shell/src/state/store.ts `toast()`; ui/kit/src/toasts.tsx | No |
| Requests filters, avatars, risk (NTF-03) | Filter state; requester kind (bot or person) on each request | pages/requests/logic.ts | Maybe: risk and requester fields from mini-host requests |
| No "Always" for shared push; labels (NTF-04) | Per-action policy flag `alwaysAllowed` | requests/logic.ts `decisionsFor` | Yes, if the policy comes from the host |
| Inline decide in Dashboard (NTF-05) | Decide call and optimistic removal | apps/dashboard/src/ui/builtins.tsx; fix params in requests/index.tsx:23 | No |
| Expiry toast with "Tell the agent" (NTF-06) | Listen for `request.decided`, reason expired | state/store.ts and the activity feed | Small: host route to notify the agent |
| Proactive "Open run log" (NTF-09) | Action in the manifest trigger | apps/recipes/manifest.json | No (contract already supports actions) |
| Inline Allow once in Island and Dock (NTF-10) | Decision action on request entries | frame/Island.tsx; apps/island/src/ui/Dock.tsx | No |
| Remote confirm and "Answered from phone" (NTF-13) | `decidedBy` device in the decision event | apps/remote; state/store.ts | Small (field already shown in detail) |
| Inbox Mark all, avatars, sources (NTF-02) | Bulk read; avatar URLs; multi-source feed | state/inbox.ts, inboxLogic.ts | Portal API for bulk read |
| Window rim (NTF, VOI) | Rim tint derived from pending requests, agent runs and voice phase | new state/rim.ts reading pendingRequests and voice | No (CSS in the webview); optional native frame tint |
| Voice close countdown, barge-in, per-step narration (VOI-02/04) | Countdown signal; VAD onset → stopSpeechOutput; narration queue | apps/voice/src/controller.ts; core/narration.ts | No (NoiseGate is already in JS) |
| Open System Settings (VOI-05) | Deep-link action | apps/voice/src/core/errors.ts; desktopBridge | Yes: host opens `x-apple.systempreferences` or the ms-settings URI |
| Voice history replay (VOI-06) | Stored audio or transcript per session | apps/voice session history | No |
| Menu bar settings page (VOI-13) | Same menubarPrefs | pages/settings, state/menubarPrefs.ts | No |
| Lock "unlock to open" toast (VOI-16) | Click handler on lock widgets | frame/LockWidgets.tsx | No |
| Palette ⌘1–9, Esc-clear, web search, pin (SRC-15/17/18) | Pinned ids in usage store | state/usage.ts, rank.ts, Palette.tsx | No |
| Insert into front app (SRC-10/11/16) | Paste and selection capture | desktopBridge | Yes: accessibility API and paste injection |
| Clipboard opt-in and concealed filter (SRC-10) | Setting; skip `org.nspasteboard.ConcealedType` | crates/mini-desktop/src/clipboard.rs, native.rs | Yes |
| Browser profile and password import (ONB-19/20) | Readers for each browser profile; sealed vault box | apps/browser/src/core/bookmarkImport.ts; apps/vault | Yes: file access, Keychain or DPAPI, SQLite |
| Default browser (ONB-21) | Prompt state | onboarding; crates/mini-desktop | Yes: LSSetDefaultHandlerForURLScheme and Windows/Linux equivalents |
| First-run hints (ONB-22) | Seen-hint set in kv | state/store.ts | No |
| SSO client (ACC-05) | Pending OIDC state and the org slug | pages/settings/accountsLogic.ts | Yes: host opens the browser and receives the callback (loopback or deep link) |
| Look again (screen 08) | Per-page text snapshots, 30 days | apps/browser | Yes: host storage and engine text extraction |
| Shortcut for any command and Hyper map (screen 83) | Bindings for each command | frame/commands.ts; sdk/js/src/shortcut.ts | Yes: crates/mini-desktop/src/shortcuts.rs registration |
| Palette anchored to the pane, with previews (screen 07) | Focused pane rect; preview results | Palette.tsx; Panes.tsx | No |
| Voice Run gate (screen 36) | Pending command card; auto-run setting | apps/voice/src/core/session.ts | No |

## 6. Visual mismatches

| Where | Vision | Shipped |
|---|---|---|
| Toast position and material | command.html:90: bottom-centre, ink (inverted) background, radius 12 | ui/kit/src/tokens.css:495: bottom-right, `width: min(420px, …)`; tokens.css:505-506: thin material, `--r-xl` |
| Toast timer bar | command.html `tbar` | None (tokens.css:505-512) |
| Palette size and position | command.html:53: `width: min(560px, 94%)`, `top: 50px` | ui/shell/src/styles.css:178: `width: min(740px, …)`, `top: 14dvh` |
| Island pill | command.html:113: height 28, dark `--isl` background, `--isl-ink` text | ui/shell/src/styles.css:62: `min-height: 30px`, `var(--raised)` background |
| Inbox panel width | command.html:105: `min(330px, 92%)` | frame/Inbox.tsx:40,52: 380 px |
| Window rim | command.html:20-21: breathing inset rim | No rim anywhere in the shell |
| Request countdown | Draining bar | pages/requests/index.tsx:138: text pill |
| Request list rows | Requester avatar and risk | requests/index.tsx:88-103: kind icon and kind pill |
| Island card buttons | Don't allow / Allow once | frame/Island.tsx: "Not now" / "Review" |
| Customize menu bar | Settings page in the main window | frame/MenubarCustomize.tsx:19: dialog, 480 px |
| Welcome bento | Cards | onboarding/index.tsx:255-330: radio list |

## 7. Build order

Sizes: S is under a day, M is a few days, L is a week or more.

1. **S.** Fix the Requests `params.request` preselect (index.tsx:23). Then make NTF-05 decide inline.
2. **S.** Shared DecisionButtons, with "Don't allow" labels and no Always for shared remotes. Use it in Requests, Island, Dock and Remote (NTF-04, NTF-10, NTF-13).
3. **S.** Toast timer: pause on hover and focus, countdown bar, undo window (NTF-01). Put it in the kit.
4. **S.** Requests filter chips, avatars and risk in rows (NTF-03).
5. **M.** Expiry toast with "Tell the agent" (NTF-06), plus the "Answered from your phone" toast (NTF-13).
6. **M.** WindowRim component and rim state for agent, hot and voice (NTF and VOI rows, screen 85).
7. **S.** Recipes "Open run log" action (NTF-09); lock "unlock to open" toast (VOI-16); menu bar Settings section (VOI-13); migration sheet (VOI-11).
8. **M.** Voice: closing countdown, barge-in from VAD, per-step narration, history replay (VOI-02, 04, 06).
9. **S.** Open System Settings deep link (VOI-05; native).
10. **M.** Inbox "Mark all read", avatars and non-Portal sources (NTF-02).
11. **S.** Palette keyboard and empty state: ⌘1–9, Esc clears first, "Search the web", pin (SRC-15, 17, 18).
12. **M.** Voice Run gate and preview cards (screen 36).
13. **M.** First-run hints (ONB-22); Replay tour (ONB-15).
14. **M.** SSO desktop client (ACC-05; native callback).
15. **M.** Default-browser prompt and registration (ONB-21; native).
16. **M.** Clipboard opt-in and concealed filter; insert into the front app (SRC-10, 11, 16; native).
17. **M.** Shortcut for any command and Hyper map (screen 83; native).
18. **L.** Palette anchored to the pane, with previews (screen 07).
19. **L.** Browser profile import, then password import into the vault (ONB-19, ONB-20; native).
20. **L.** "Look again" page memory (screen 08; native storage).

## 8. What could not be determined

- **Behaviour at runtime.** Nothing was run. Animation, timing and the final rendered look were judged from CSS and code only.
- **Screen 01** was not compared visually (name-only).
- **Screens 28 and 29** were not compared beyond their copy.
- **VOI-12:** whether the vision means a pause per run or the whole-popover Pause that ships.
- **VOI-14:** where the Notch island toggle lives in Settings.
- **VOI-16:** the default auto-lock idle time.
- **SRC-10:** whether the host filters concealed clipboard types anywhere outside `clipboard.rs`. None was found.
- **ACC-24:** the names-only directory for guests. Portal server behaviour was not traced.
- **ONB-14, ACC-03/04/06/08/10/11/14/22:** these differences come from the earlier pass and were not re-read beyond their anchors.
- **NTF-07:** platform delivery on Windows and Linux was read but not exercised.
- **Out of scope:** NTF-08, NTF-11, VOI-08, VOI-17 and VOI-18 appear in FLOWS.md but are not drawn in `command-flows.js`.
