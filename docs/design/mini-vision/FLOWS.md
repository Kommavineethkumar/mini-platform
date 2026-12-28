# Mini product flows: complete inventory for design

This file lists every product flow in Mini that a design team needs to mock, taken from the repo as it stands on 2026-12-03 (README, ARCHITECTURE, CONTRACT, HOST_API, PORTAL_API, APPS, EXTERNAL_AGENTS, AGENT_HARNESSES, PARITY and PARITY_PLAN, DECISIONS, `docs/design/*`, `docs/research/apps/*`, every `apps/*/manifest.json` and source folder, `ui/shell/src/pages` and `ui/shell/src/frame`, and the portal routes). It exists so the owner can see that nothing was skipped ("Handle the mock for all usecases. Don't skip any product flow."). There are **640 flows** in 35 areas. Each has one ID and is assigned to exactly one hub page, so a flow is mocked once, on the page that owns it. Many flows are variants of one screen (a state, a failure, a narrow-window form), so a hub page can mock them as states of one concept rather than as separate screens.

## Legend

- **ID**: area prefix and a number, for example `ONB-03`, `TAB-11`, `AGT-45`, `APP-NOTES-07`, `PTL-39`. Every flow has exactly one ID, and IDs are not reused or renumbered.
- **Steps**: start → end, short, in the order a person would do them. Words in quotes are labels or states the repo already uses.
- **Where it lives today**: a file or doc path means the flow is implemented or specified there (paths are relative to the repo root). Extra words say how real it is:
  - `new`: nothing in the repo implements it. It comes from the owner's brief, a design doc or a parity gap, so the design is open.
  - `new (docs …)`: specified in a design or research doc but not built.
  - `partial`: some of it exists.
- **Hub page**: the one mock page that owns the flow (table below). `sidebar` is written without an extension because the brief gave it that way.

| Hub page | What it owns |
| --- | --- |
| `shell.html` | window chrome, top band, split panes, dock, pop-outs, stage and strip modes, layouts, focus mode, lock screen |
| `sidebar.html` | the separate sidebar mock page: tabs, stacks, pins, history and time ribbon, snooze, Tidy |
| `start.html` | new tab and start, onboarding, sign-in, accounts, profiles, workspaces, joining an organisation, import |
| `agent.html` | the agent, approvals and requests, autonomy, rules, review and undo, memory, external agents over MCP, recipes |
| `command.html` | search and the command palette, notifications, toasts and inbox, voice and Voice Island, menu-bar and notch island, lock-screen widgets |
| `browse.html` | browsing, engines, downloads, permission prompts, extensions, Reader, Files, Terminal, Editor, Vault, Remote |
| `apps.html` | Notes, Team board, Schedule, Check-ins, Focus, Dashboard, Capital, Canvas, Creative, Moldable, System Monitor |
| `portal.html` | org Portal for members and admins, Library, store and launcher, install, update and consent, Builder and publishing, add-ons, widget gallery |
| `settings.html` | settings, themes and appearance, Quick Style, accessibility, sync and continuity, updates of Mini, errors, offline, empty, crash and policy-blocked states, privacy and data |

macOS is the lead platform (traffic lights, vibrancy). Where a flow differs on Windows or Linux (OS title bar, caption buttons, tray instead of menu bar, no notch), the flow row says so or the hub page should show the variant.

## Contents

| Area | Prefix | Flows |
| --- | --- | ---: |
| First launch and onboarding | `ONB` | 22 |
| Sign-in, accounts, profiles, workspaces and joining an organisation | `ACC` | 24 |
| Browser engines | `ENG` | 12 |
| Browsing | `BRW` | 34 |
| Tabs, stacks, pins, history, the time ribbon, snooze and Tidy | `TAB` | 33 |
| Window, panes, dock, layouts and focus | `SHL` | 34 |
| Search and the command palette | `SRC` | 21 |
| Notifications, toasts, inbox and requests | `NTF` | 13 |
| Voice, Island, menu bar and notch | `VOI` | 18 |
| The agent | `AGT` | 79 |
| App: Notes | `APP-NOTES` | 12 |
| App: Team board | `APP-TEAM` | 17 |
| App: Schedule | `APP-SCHED` | 7 |
| App: Check-ins | `APP-CHECK` | 6 |
| App: Focus | `APP-FOCUS` | 6 |
| App: Dashboard | `APP-DASH` | 13 |
| App: Capital | `APP-CAP` | 7 |
| App: Canvas | `APP-CANVAS` | 6 |
| App: Creative | `APP-CREATE` | 4 |
| App: Moldable | `APP-MOLD` | 8 |
| App: System Monitor | `APP-SYSMON` | 5 |
| App: Reader | `APP-READER` | 13 |
| App: Files | `APP-FILES` | 7 |
| App: Terminal | `APP-TERM` | 12 |
| App: Editor | `APP-EDIT` | 11 |
| App: Vault | `APP-VAULT` | 7 |
| App: Remote | `APP-REMOTE` | 11 |
| Library, launcher, install, updates, consent and add-ons | `LIB` | 27 |
| Building and publishing apps | `BLD` | 21 |
| Organisation Portal: members and admins | `PTL` | 50 |
| Settings: general, appearance, quick style, privacy and system | `SET` | 41 |
| Sync, continuity, Relay and remote environments | `SYN` | 18 |
| Updates of Mini itself and install | `UPD` | 7 |
| Errors, offline, empty, crash, permission denied and policy-blocked states | `STA` | 21 |
| Accessibility | `A11Y` | 13 |

## First launch and onboarding

The true first run, the three onboarding paths, what first run installs, and what it leaves for later.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| ONB-01 | First run: pick where to start | Launch Mini on a fresh profile → first-run choice offers Browser, Editor or Agent → first button focused → pick one → app opens through the normal open path → Dashboard Setup checklist waits in the sidebar | ui/shell/src/frame/FirstRunChoice.tsx, ui/shell/src/frame/firstRunPane.ui.test.ts | `start.html` |
| ONB-02 | Welcome: choose a path | Welcome shows a three-card bento (For me, Join my organisation, Set up a team portal) → For me is the large lead card → pick a card → card expands in place → continue | ui/shell/src/pages/onboarding/index.tsx, ui/shell/src/pages/onboarding/logic.ts | `start.html` |
| ONB-03 | Quick start (express, under 15 s) | Welcome with For me selected → workspace name pre-filled "Personal" → press Quick start (or Enter) → workspace renamed, model auto-connected if one exists → done installs the starter pack → Open Dashboard | docs/design/onboarding-and-tactile-craft.md § 1.2, ui/shell/src/pages/onboarding/logic.ts (EXPRESS) | `start.html` |
| ONB-04 | Customize setup (streamlined flow) | Welcome → Customize setup… → workspace → team → engine → apps → model → done (6 clicks) | ui/shell/src/pages/onboarding/logic.ts, ui/shell/src/pages/onboarding/index.tsx | `start.html` |
| ONB-05 | Name the personal workspace | Workspace step → type a name (default Personal) → name shows live in the locked sidebar → continue | ui/shell/src/pages/onboarding/index.tsx, ui/shell/src/state/setupDraft.ts | `start.html` |
| ONB-06 | Team step: not now, join, or start a portal | Team step → choose Not now, Join an organisation or Start a portal → flow branches to account, managed or portal steps | ui/shell/src/pages/onboarding/logic.ts (OPENING, FLOWS) | `start.html` |
| ONB-07 | Choose a browser engine at first run | Engine step → options Built-in, WebKit, Chromium (note "intended for developers") → pick → choice stored once → Chromium download starts in the background | ui/shell/src/pages/onboarding/EngineStep.tsx, DECISIONS D22 | `start.html` |
| ONB-08 | Choose starter apps | Apps step → defaults ticked → toggle apps → Done installs in batches of 3 → rows move Waiting, Installing, Ready (or Needs your review, Skipped, Failed) → one combined review if needed | ui/shell/src/pages/onboarding/index.tsx, docs/design/onboarding-and-tactile-craft.md § 1.4 | `start.html` |
| ONB-09 | Connect a model at first run | Model step → Mini lists detected local runtimes and API keys in the environment → one-click Connect, add a key, or Skip → Agent can answer | ui/shell/src/pages/onboarding/index.tsx, ui/shell/src/pages/settings/Models.tsx | `start.html` |
| ONB-10 | Done: first Mini | Done step → install progress with live count → recovery-key pill and Dashboard checklist mentioned → "What do you want to do first?": pick a goal (at once, also while apps install) or Just look around → first view appears | ui/shell/src/pages/onboarding/index.tsx | `start.html` |
| ONB-11 | Locked sidebar shows setup draft | During setup the sidebar is locked → pending apps listed with a download mark and the typed workspace name → rows turn real as installs finish → sidebar unlocks | ui/shell/src/state/setupDraft.ts, ui/shell/src/frame/Sidebar.tsx | `start.html` |
| ONB-12 | Quit and resume setup | Quit mid-setup → relaunch → first run shows again at the saved step → nothing installed until done → finish | ui/shell/src/pages/onboarding/logic.ts (parseProgress, PROGRESS_KEY) | `start.html` |
| ONB-13 | Save the recovery key (non-blocking) | Pill "Save recovery key · recommended" on done → dialog shows key → Copy or Download → acknowledge → pill disappears | ui/shell/src/pages/onboarding/Recovery.tsx, ui/shell/src/pages/onboarding/recoveryModel.ts, DECISIONS D13 | `start.html` |
| ONB-14 | Dashboard Setup checklist | Dashboard shows up to 5 items (recovery key, model, engine, invite team, try the agent) → click an item to its settings → item ticks from host state → finished items collapse → Dismiss hides it | apps/dashboard/src/ui/Setup.tsx, apps/dashboard/src/core/setup.ts | `start.html` |
| ONB-15 | Revisit the welcome tour | Settings › General › Welcome tour → Replay → tour runs again without reinstalling | ui/shell/src/pages/settings/General.tsx | `start.html` |
| ONB-16 | Start a team portal in one click | Portal step → Start a portal on this Mac (local) → live status and setup code → account step in Create account mode → org created | ui/shell/src/pages/onboarding/index.tsx (PortalHelp), design/onboarding §1.6 | `start.html` |
| ONB-17 | Portal on a remote server | Portal step → "Hosting on a remote server?" disclosure → copy the mini portal command (or "My portal is running elsewhere") → enter its address → continue | ui/shell/src/pages/onboarding/index.tsx, docs/PORTAL_API.md § First run: the operator setup code | `start.html` |
| ONB-18 | Import bookmarks from a file | Start page or bookmarks manager → Import → choose exported Netscape HTML (Safari, Chrome, Arc, Edge, Firefox) → preview folders → import → bookmarks appear | apps/browser/src/core/bookmarkImport.ts, apps/browser/src/ui/Pages.tsx | `start.html` |
| ONB-19 | Import from another browser profile | Offer on first run or Settings → pick Chrome, Brave, Edge, Arc, Vivaldi, Firefox or Safari → bookmarks and history unpack at once; cookies only for sites you pick → read-only preview → import; passwords stay sealed → summary of what moved and what stays boxed | new (PARITY B13 is missing; only HTML bookmark import exists) | `start.html` |
| ONB-20 | Import passwords | Vault → Import → choose a browser or password-manager export → passwords go into a sealed box (OS authentication once) → each unpacks the first time you visit its site; stale ones stay boxed → shred the export file | new (PARITY_PLAN PW6) | `start.html` |
| ONB-21 | Make Mini the default browser | After first browse → prompt "Make Mini your default browser?" → open system settings or accept → links from other apps open in Mini | new (original Mini O2) | `start.html` |
| ONB-22 | First-run hints | First time sidebar, split or palette is used → one-line hint with gesture → dismissed on use or by button | new (original Mini O2: sidebar gesture hints) | `start.html` |

## Sign-in, accounts, profiles, workspaces and joining an organisation

Everything about who you are in Mini and which context you are in.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| ACC-01 | Connect a portal | Settings › Accounts › Connect a portal → enter portal address → email and password → signed in → org shown with workspaces and projects | ui/shell/src/pages/settings/Accounts.tsx, ui/shell/src/pages/settings/accountsLogic.ts | `start.html` |
| ACC-02 | Register on a new portal with the setup code | Portal first run prints a one-time setup code → open Accounts → Create account → enter code, email, password → first user becomes the portal operator | docs/PORTAL_API.md § Hosting (setup code), crates/mini-portal/src/setup_code.rs | `start.html` |
| ACC-03 | Accept an invite | Open invite link → preview org, role and inviter → accept → set password or sign in → joined → template apps install | docs/PORTAL_API.md (/invites/{token}/preview, /invites/accept) | `start.html` |
| ACC-04 | Join an organisation during onboarding | Team step → Join → account step (portal address, sign in) → managed step shows what the org requires and suggests → engine → apps → model → done | ui/shell/src/pages/onboarding/logic.ts (org flow) | `start.html` |
| ACC-05 | Single sign-on (OIDC) | Accounts → Sign in with organisation → browser opens identity provider → returns with code → exchange → signed in | docs/PORTAL_API.md § Org access & SSO (/auth/oidc/{org}/start) | `start.html` |
| ACC-06 | Org template installs on join | After joining → required apps install (Agent, Team board) → suggested apps offered (Notes, Terminal, Editor, Browser) → accept or skip → sidebar updates | docs/ARCHITECTURE.md § Portal (Templates) | `start.html` |
| ACC-07 | Switch workspace or project | Sidebar header switcher (mosaic badge) → list Personal and Org › Workspace › Project → pick → views, apps, sidebar and memory swap to that context | ui/shell/src/frame/sidebar/WorkspaceMosaic.tsx, ui/shell/src/state/contextSwitch.ts | `start.html` |
| ACC-08 | Create, rename and remove a local workspace | Settings › Workspaces → New workspace → name and folder → appears in switcher → rename or remove (data kept or deleted choice) | ui/shell/src/pages/settings/Workspaces.tsx, ui/shell/src/pages/settings/workspacesLogic.ts | `start.html` |
| ACC-09 | Workspace map | Open Map page → every workspace drawn as a frame with its open views → click a frame → switch context | ui/shell/src/pages/map/index.tsx | `start.html` |
| ACC-10 | Next and previous workspace | Palette or shortcut → Next workspace / Previous workspace → context switches → toast names the workspace | ui/shell/src/frame/commands.ts | `start.html` |
| ACC-11 | Publish a workspace as a team kit | Palette → Publish this workspace as a team kit… → name, version, what it carries (what it never carries is stated) → publish | ui/shell/src/frame/KitDialogs.tsx, docs/PORTAL_API.md § Workspace kits | `start.html` |
| ACC-12 | New workspace from a team kit | Palette → New workspace from a team kit… → browse kits → preview apps and layout → Create → workspace built | ui/shell/src/frame/KitDialogs.tsx, ui/shell/src/state/kitActions.ts | `start.html` |
| ACC-13 | Review a kit update | Workspace made from a kit → newer version → Review the kit update… → diff of apps and layout → Adopt or Skip | ui/shell/src/frame/KitDialogs.tsx | `start.html` |
| ACC-14 | Save workspace as a recipe and launch one | Palette → Save this workspace as a recipe → name → later Launch recipe → fill name/address/command → read what will happen → Launch | ui/shell/src/frame/RecipeLaunchDialog.tsx, ui/shell/src/frame/commands.ts | `start.html` |
| ACC-15 | Browser identity chip | Address bar chip shows identity (Personal, project profile, Agent, Private) → open panel → see where site state lives → pick the profile new tabs use | apps/browser/src/ui/Identity.tsx, docs/design/browser-project-identities.md | `start.html` |
| ACC-16 | Add a browser profile for a Portal project | Identity panel → Add a profile for a project → choose project → profile created → new tabs for that project use it | apps/browser/src/profiles.ts | `start.html` |
| ACC-17 | Deep link names a project with no profile here | Open link into a project → dialog asks to create the profile → create → link opens in the project identity (or open as Personal) | apps/browser/src/ui/Identity.tsx | `start.html` |
| ACC-18 | Clear one project profile | Identity panel → Clear this profile → confirm what goes (cookies, storage, permissions, history) → only that profile cleared | apps/browser/src/profiles.ts | `start.html` |
| ACC-19 | Sign out or disconnect a portal | Accounts → Signed in row → Sign out / Disconnect → confirm → org contexts disappear, personal stays | ui/shell/src/pages/settings/Accounts.tsx | `start.html` |
| ACC-20 | Just you on this Mac | Fresh profile with no portal → Settings › Accounts shows "Just you, on this Mac" → read what stays local → Connect a portal when ready | ui/shell/src/pages/settings/Accounts.tsx | `start.html` |
| ACC-21 | New device waits for admin approval | Sign in on a new computer in an org with device approval → "Waiting for approval" state → admin approves in Portal → Mini continues | docs/PORTAL_API.md § Device approval (/me/devices) | `start.html` |
| ACC-22 | Choose the start page | Settings › General › Start page → Dashboard, New tab or last app → saved → org-locked variant shows "Set by your organisation" | ui/shell/src/pages/settings/General.tsx, ui/shell/src/state/startPage.ts, DECISIONS D4 | `start.html` |
| ACC-23 | New tab / start page | Open a new tab → centred search field, favourites and recents → type or pick → page loads | apps/browser/src/ui/Pages.tsx (start page), manifest setting homePage | `start.html` |
| ACC-24 | Guest or limited member context | Guest joins by invite → sees only the workspaces and projects granted → names-only directory → apps limited | docs/PORTAL_API.md § Roles | `start.html` |

## Browser engines

WebKit and Chromium are apps; the host owns the helper process and cookie migration.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| ENG-01 | See engines on this computer | Settings › Browser engine → list Built-in, WebKit pack, Chromium pack with version, size, channel, state → current marked | ui/shell/src/pages/settings/engine.tsx, ui/shell/src/pages/settings/engineLogic.ts | `browse.html` |
| ENG-02 | Download the Chromium pack | Engine row → Download (about 200 MB, "intended for developers") → progress downloading, verifying, unpacking, ready → resumable → Cancel frees partial file | docs/CONTRACT.md § 3.6, apps/browser-chromium/manifest.json | `browse.html` |
| ENG-03 | Switch the default engine | Pick engine → Switch (migrate cookies on) → engine started first → cookies moved and skipped shown → setting saved → toast; open tabs keep their engine | POST /api/v1/engines/switch, ui/shell/src/pages/settings/engineLive.ts | `browse.html` |
| ENG-04 | Switch fails and nothing changes | Pick an engine that cannot start → "Mini did not switch" with reason and log tail → stays on current → Try again | docs/CONTRACT.md § 3.6 (detail.stayed) | `browse.html` |
| ENG-05 | Open this tab in another engine | Tab menu or engine control → Open in Chromium → cookies synced → tab reloads in the other engine → chip shows engine | apps/browser/src/ui/EngineControl.tsx, apps/browser/src/engines/switch.ts | `browse.html` |
| ENG-06 | Ask before opening in another engine | Setting on → a tab needing another engine asks first → allow once, always or decline | ui/shell/src/pages/settings/engine.tsx ("Ask before opening a tab in another engine") | `browse.html` |
| ENG-07 | Engine per site | Site menu → Always open this site in Chromium → rule saved → future tabs for that site use it → remove in settings | new (per-site rule not found in repo) | `browse.html` |
| ENG-08 | Stale or refused engine | Pack older than 21 days → warning on row; older than 42 days → refuses to start → update or switch back | docs/CONTRACT.md § 3.6 (ER1, minUpstream) | `browse.html` |
| ENG-09 | Engine cannot start: Try again | Engine check fails → reason (wrong CPU, quarantine, profile in use) → Try again → runs check → success or log | POST /engines/{id}/check | `browse.html` |
| ENG-10 | Off-screen engine page | Chromium tab streams frames to a canvas → keyboard, IME and paste through hidden field → resting sharp frame → latest frame restored on tab return | apps/browser/src/ui/Offscreen.tsx, apps/browser-chromium | `browse.html` |
| ENG-11 | Free disk, idle stop, uninstall | Row → Free download → pack stays installed; helper stops after 5 min idle; uninstalling the pack stops it | docs/CONTRACT.md § 3.6 (DELETE download) | `browse.html` |
| ENG-12 | Inspect Element and developer mode | Right-click → Inspect Element → Mini offers developer mode → turn on → inspector opens (any engine) | DECISIONS D21, ui/shell/src/pages/settings/Developer.tsx | `browse.html` |

## Browsing

The Browser app, from address bar to downloads, extensions and shared research.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| BRW-01 | Open a site from the address bar | Focus bar (⌘L) → type → ranked suggestions (tabs, bookmarks, history, search) → Enter → page loads with load bar | apps/browser/src/ui/Omnibox.tsx, apps/browser/src/core/omnibox.ts, apps/browser/src/core/suggest.ts | `browse.html` |
| BRW-02 | Ask Mini from the address bar | Type a question in the bar → Ask Mini suggestion → Enter → Agent panel streams an answer; ⌥↩ runs it in the background | apps/browser/src/core/omnibox.ts (partial), PARITY B6 | `browse.html` |
| BRW-03 | Back, forward, reload, stop | Bar buttons or ⌘[ ⌘] ⌘R → load bar trickles, completes, fades → failure shows PageNotes card | apps/browser/src/ui/ControlBar.tsx, apps/browser/src/ui/LoadBar.tsx | `browse.html` |
| BRW-04 | Browser chrome in the top band | Browser focused → top band shows back/forward/reload, URL field, page actions → window under 1000 px collapses actions → island stays centred | ui/shell/src/frame/BrowserBand.tsx, docs/design/browser-chrome-in-topbar.md | `browse.html` |
| BRW-05 | Find in page | ⌘F → find bar → type → match count → next/previous → Esc closes | apps/browser (find), PARITY B8 | `browse.html` |
| BRW-06 | Zoom | ⌘+ ⌘− ⌘0 → page zoom → remembered per site → indicator in bar → reset | PARITY B22 (SiteZoom) | `browse.html` |
| BRW-07 | Reader mode | Top-bar Reader button (⇧⌘R) → page re-flowed → adjust text → exit | apps/browser/src/ui/Reader.tsx, apps/browser/src/core/reader.ts | `browse.html` |
| BRW-08 | Print and export PDF | Page menu → Print… or Export as PDF → system dialog → saved or printed | PARITY B22 | `browse.html` |
| BRW-09 | Share page to another app | Page menu → Share page… → intent chooser lists Save to Notes, Ask the Agent about it, Add as a task → pick → app receives title, URL, excerpt | apps/browser/src/core/share.ts, ui/shell/src/frame/IntentChooser.tsx | `browse.html` |
| BRW-10 | Picture in picture | Video page → PiP button (⌃⌘P) → floating video → return to tab | new (PARITY B9 original; not built) | `browse.html` |
| BRW-11 | Private tab or window | File → New private tab → private badge and identity chip → browse → close wipes site state; never in history; agent cannot see | apps/browser/src/core/identity.ts | `browse.html` |
| BRW-12 | Site permission prompt | Page asks camera, microphone or location → Browser prompt card pauses the page → Allow once, Always, Deny → remembered per site and profile → revoke from site menu | apps/browser/src/ui/Prompts.tsx, apps/browser/src/core/prompts.ts | `browse.html` |
| BRW-13 | HTTP sign-in prompt | Site asks for basic auth → card with user and password fields (kept only until sent) → Sign in or Cancel | apps/browser/src/ui/Prompts.tsx | `browse.html` |
| BRW-14 | JavaScript dialog and file chooser | Page opens alert, confirm, prompt or file input → card in Browser UI → OK/Cancel or choose file → page resumes | apps/browser/src/ui/Prompts.tsx | `browse.html` |
| BRW-15 | Download a file | Click download → Downloads list opens with progress → Open, Show in folder, Cancel → org policy may block | apps/browser/src/ui/Downloads.tsx, apps/browser/src/core/downloads.ts | `browse.html` |
| BRW-16 | Bookmark a page | ⌘D → name and folder → saved → appears in suggestions and manager | apps/browser/src/core/bookmarks.ts, apps/browser/src/ui/Pages.tsx | `browse.html` |
| BRW-17 | Bookmarks manager | Open bookmarks page → browse folders and search → rename, move or delete → import a file → changes show in suggestions | apps/browser/src/ui/Pages.tsx | `browse.html` |
| BRW-18 | History page | Open history (⌘Y) → grouped by day with agent visits marked → search → delete entry or range | apps/browser/src/ui/Pages.tsx, apps/browser/src/core/history.ts, DECISIONS D7 | `browse.html` |
| BRW-19 | Extensions: the v1 answer and the v2 guest | Paste or open a store link → Mini says in one sentence what it does → offers the built-in or a recipe for the job → v2: the extension arrives as a guest → four-cell card with What it can touch → every grant has an end date | new (PARITY B14 not built on this engine path) | `browse.html` |
| BRW-20 | Content blocking per site | Shield button → trackers and ads blocked count → toggle for this site → reload | new (PARITY B20) | `browse.html` |
| BRW-21 | Ask about a selection | Select text → right-click → Ask, Summarize, Translate, Explain → Agent panel opens with the text attached | apps/browser/src/ui/PageContextMenu.tsx, PARITY B23 | `browse.html` |
| BRW-22 | Lasso a region | Choose Lasso → drag region → Ask about it, Copy text (OCR) or Copy image → result | new (PARITY B23 lasso) | `browse.html` |
| BRW-23 | Change a site's layout (Page layout) | Page actions → Page layout → enter edit mode over the page → hide or move elements → save per site → Reset to the site's own | apps/browser/src/ui/PageActions.tsx, apps/browser/src/siteLayout.ts, docs/design/layout-editor/PHASE3.md | `browse.html` |
| BRW-24 | Open a link sent from another app | Another app sends open.url → Mini opens in Browser (or asks which handler) → new tab in right identity | docs/CONTRACT.md § 3.8, ui/shell/src/state/openUrl.ts | `browse.html` |
| BRW-25 | Live walkthrough: presenter | Page menu → Live walkthrough… → start the walkthrough, invite teammates → Share this page → teammates follow → remove anyone → End | apps/browser/src/ui/Walkthrough.tsx, apps/browser/src/core/walkthrough.ts | `browse.html` |
| BRW-26 | Live walkthrough: follower | Invite arrives → join → each shared page opens in own tab with own sign-in → Pause to explore and Rejoin → page that cannot open shows a problem | apps/browser/src/ui/Walkthrough.tsx | `browse.html` |
| BRW-27 | Send a research packet | Page menu → Send research packet… → pick tabs and bookmarks, choose project → read what is sent and left out → Send → Portal snapshot | apps/browser/src/ui/PacketDialog.tsx, apps/browser/src/portalShare.ts | `browse.html` |
| BRW-28 | Review a teammate's research packet | Open packet → entry by entry → reopen page in own browser → evidence check (holds, changed) → leave note as own snapshot | apps/browser/src/core/review.ts, apps/browser/src/core/evidence.ts | `browse.html` |
| BRW-29 | Tabs sleep and wake | Idle tab past setting (default 3 min) → sleeps and frees memory → click wakes it → state restored | manifest setting sleepAfterMinutes, state of apps/browser | `browse.html` |
| BRW-30 | Choose search engine and home page | Library › Browser › settings → DuckDuckGo, Google or Bing → home page → new tabs follow | apps/browser/manifest.json settings, ui/shell/src/pages/library/AppSettings.tsx | `browse.html` |
| BRW-31 | Autofill a login from the Vault | Focus login field → Vault offers matching item → Touch ID or passphrase → fills (page never sees the secret in the model) → save offer for new logins | vault capability, PARITY B16 | `browse.html` |
| BRW-32 | Passkey handoff | Site asks for passkey → Mini shows reference and hands to the person → use system sheet | new (PARITY B16, docs browser-passkeys) | `browse.html` |
| BRW-33 | Open a PDF link | Click PDF → open.pdf intent → Reader opens it in a pane (or ask which handler) | apps/reader manifest intents | `browse.html` |
| BRW-34 | Pop-up window.open handling | Site opens pop-up → opens as a tab in same identity (engine reports newWindow) → close | docs/CONTRACT.md § 3.6 (Popups) | `browse.html` |

## Tabs, stacks, pins, history, the time ribbon, snooze and Tidy

The sidebar mock page. The decision on Dec 3 chose Thread + Lens; Round 2 concepts are open explorations.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| TAB-01 | Open a new tab | ⌘T or + in sidebar → new row at top → address bar focused → type → row takes the page title and icon | apps/browser/manifest.json topbar, ui/shell/src/frame/sidebar/Thread.tsx | `sidebar.html` |
| TAB-02 | Switch tabs | Click a row, ⌘1–9, or arrow keys through the sidebar list → pane shows that tab → selected row shows pane mark | ui/shell/src/frame/sidebar/rows.tsx, ui/shell/src/state/sidebar.ts | `sidebar.html` |
| TAB-03 | Close and reopen a closed tab | Close with × or ⌘W → row folds away with Undo toast → ⇧⌘T brings the last one back with address, group and scroll | apps/browser/src/core/closed.ts | `sidebar.html` |
| TAB-04 | Pin a tab or app as a favourite | Drag to favourites or Pin in row menu → square tile (two rows max) → click opens → unpin | ui/shell/src/frame/Sidebar.tsx, ui/shell/src/state/launcher.ts | `sidebar.html` |
| TAB-05 | Make a stack | Select tabs → New stack → name and colour or emoji → stack appears in Stacks lens and as a bead on the spine → rename in place | ui/shell/src/frame/sidebar/Stacks.tsx, ui/shell/src/state/sidebarModel.ts | `sidebar.html` |
| TAB-06 | Drag to stack, reorder, move to pane | Drag a row onto a stack header or between rows → stack count updates → drop on a pane opens it there | ui/shell/src/frame/sidebar/dnd.ts, ui/shell/src/state/tabDrag.ts | `sidebar.html` |
| TAB-07 | Tidy loose tabs | "N loose tabs" row → Tidy → Agent proposes stacks → review groupings → accept all or edit → tabs fly into stacks → Undo | ui/shell/src/frame/sidebar/Stacks.tsx, browser.tabs.group.v1 | `sidebar.html` |
| TAB-08 | Snooze a tab | Row menu → Snooze → Tonight, Tomorrow, Next week or pick → row moves to Later with wake time | apps/browser/src/core/snooze.ts, ui/shell/src/frame/sidebar/Day.tsx | `sidebar.html` |
| TAB-09 | Wake from Later | Wake time arrives → notification and row returns to Now → open or snooze again; or wake early from Later tray | browser.snooze.wake.v1 | `sidebar.html` |
| TAB-10 | Day lens: Thread with Now marker | Open sidebar (default Day lens) → stacks as beads on a time spine → red Now marker → earlier hours fold → tap a fold to expand | ui/shell/src/frame/sidebar/Thread.tsx, ui/shell/src/frame/sidebar/Day.tsx, docs/design/quick-style/DESIGN.md (sidebar-redesign) | `sidebar.html` |
| TAB-11 | Time ribbon: scrub back in time | Tap Now marker → 24-hour ribbon opens (activity per hour, coloured by stack) → drag back → list shows what was open → restore a tab or the whole hour | new (sidebar-redesign direction C; recommendation E) | `sidebar.html` |
| TAB-12 | Switch lens: Day, Stacks, Tabs | Three-way control under search pill → rows slide to new grouping (stable keys) → choice remembered per app with "auto" dot | ui/shell/src/state/sidebar.ts (lensFor), sidebar-redesign docs/design/quick-style/DESIGN.md | `sidebar.html` |
| TAB-13 | Stacks lens | Foldable groups in my order → active stack on top → other stacks show thumbnails and counts → loose tabs last with Tidy | ui/shell/src/frame/sidebar/Stacks.tsx | `sidebar.html` |
| TAB-14 | Tabs lens | Flat recency list with stack-colour dot → filter by typing → sort stays stable | ui/shell/src/frame/sidebar/Thread.tsx | `sidebar.html` |
| TAB-15 | Sidebar follows the open app | Focus a pane → app header row shows app icon and up to 3 quick actions → focused app's rows full strength, others step back (never hidden) | sidebar-redesign docs/design/quick-style/DESIGN.md § Adaptive sidebar | `sidebar.html` |
| TAB-16 | Pane map in the sidebar | Two or three panes → proportional pane map above list → click a cell to focus → drag a row to a cell to open it there | sidebar-redesign docs/design/quick-style/DESIGN.md § 2 | `sidebar.html` |
| TAB-17 | Pane marks on rows | Row is on screen → column glyph shows left, middle, right or dock → select a row → in the first column its fill joins the sidebar edge and the pane | sidebar-redesign docs/design/quick-style/DESIGN.md, continuous-sidebar §2.3 | `sidebar.html` |
| TAB-18 | Concept: Rooms (a stack is a saved arrangement) | Sidebar drawn as a mini screen → each room is a live diagram of its split → click rebuilds the whole screen → pull down past top for flat list | new (sidebar-redesign direction F, lead of round 2) | `sidebar.html` |
| TAB-19 | Concept: Lanes | One pane one lane; split panes split the sidebar into lanes above each pane → each lane lists that pane's trail → merging panes zips lanes | new (direction G) | `sidebar.html` |
| TAB-20 | Concept: Journal | Mini drafts entries from what you did, local only → each entry offers Reopen, Redo and Into a note → Keep or Not this; nothing unkept stays → retention on the undo ladder; private windows are gaps | new (direction H) | `sidebar.html` |
| TAB-21 | Concept: Tape | Film of desk frames: layout, address, scroll and selection, never page content → scrub with arrows or hover → legend shows what is and isn't recorded → Step in restores the frame → fold to the time ribbon at the sidebar foot | new (direction I) | `sidebar.html` |
| TAB-22 | Agent presence in the sidebar | Agent run is a row with live line and 2 px progress hairline → stack the agent works in pulses → anything waiting gets a Needs you ring and floats to top | sidebar-redesign docs/design/quick-style/DESIGN.md (shared parts) | `sidebar.html` |
| TAB-23 | Choose a sidebar layout | Sidebar ⋯ menu → Browser, Day, Stacks, Tab Zero, Sites, Thread → list re-renders → choice saved | ui/shell/src/frame/Sidebar.tsx, ui/shell/src/pages/settings/Appearance.tsx (Sidebar layout) | `sidebar.html` |
| TAB-24 | Tab Zero (inbox-style) layout | Choose Tab Zero → tabs as an inbox to clear → snooze or close each → empty state when zero | ui/shell/src/frame/sidebar/Inbox.tsx | `sidebar.html` |
| TAB-25 | Sites layout | Choose Sites → tabs grouped by site → collapse a site | ui/shell/src/frame/sidebar/Sites.tsx | `sidebar.html` |
| TAB-26 | Sidebar widgets | Sidebar widget block → each widget shows glance data without opening the app → menu to move, resize, remove → stale, paused, failing states | ui/shell/src/frame/sidebar/Widgets.tsx, ui/shell/src/state/widgets.ts | `sidebar.html` |
| TAB-27 | Resize, collapse and rail | Drag grip → magnetic detents (rail, compact, comfortable) → below 160 hides → Shift+← reaches rail → hover reveals when hidden | ui/shell/src/frame/sidebar/Grip.tsx, ui/shell/src/state/sidebarDetents.ts | `sidebar.html` |
| TAB-28 | Search or ask pill | Click the pill in the sidebar header (or ⌘K) → palette opens → query is seeded from what was typed → pick Open or Ask | ui/shell/src/frame/Sidebar.tsx | `sidebar.html` |
| TAB-29 | App entry context menu and update icon | Right-click an app button → Open, its Library page, surfaces picker → update icon on the button when an update exists → click updates | ui/shell/src/frame/AppSurfaceMenu.tsx, ui/shell/src/frame/UpdateButton.tsx | `sidebar.html` |
| TAB-30 | Apps put items in the sidebar | Notes, Terminal sessions, Recipes, Team board publish entries (with sparkline or subtitle) → rows appear under their app → click opens the item in a pane | docs/CONTRACT.md § 3.4 shell.sidebar, ui/shell/src/frame/sidebar/Spark.tsx | `sidebar.html` |
| TAB-31 | Keyboard reorder in the sidebar | Focus a row → Alt+↑/↓ moves it → announced to screen reader → Esc cancels | ui/shell/src/frame/sidebarShortcut.ui.test.ts, docs/design/mobile-and-cross-platform.md | `sidebar.html` |
| TAB-32 | Tab handed between Browser views | Open the same tab in two Browser panes → one pane holds the page → the other shows "another Browser view holds it" → press Take it → page moves | apps/browser/src/handoffClaim.ts, apps/browser/src/ui/PageNotes.tsx | `sidebar.html` |
| TAB-33 | Earlier today and history in the sidebar | Scroll past Now → earlier hours fold into one row → expand → click an entry to reopen it (closed tabs come from history) → search narrows | ui/shell/src/frame/sidebar/Day.tsx, apps/browser/src/core/history.ts | `sidebar.html` |

## Window, panes, dock, layouts and focus

The shell: how views are arranged, torn off, saved and shared.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| SHL-01 | Window chrome per platform | macOS: transparent title bar with traffic lights → Windows and Linux: OS title bar and caption buttons (Snap Layouts kept) → frameless variant draws minimize, maximize, close | ui/shell/src/frame/WindowCaption.tsx, crates/mini-desktop/src/titlebar.rs, DECISIONS D38 | `shell.html` |
| SHL-02 | Top band anatomy | Band shows workspace and title, browser chrome or app actions, layout picker, widgets, island in the middle, inbox, update icon → hover and focus states → collapses by width | ui/shell/src/frame/TopBand.tsx, ui/shell/src/frame/TopbarActions.tsx, ui/shell/src/frame/TopbarWidgets.tsx | `shell.html` |
| SHL-03 | Open an app in a pane | Click an app in sidebar, launcher or palette → opens in focused pane (or first free) → pane header shows title and actions | ui/shell/src/state/store.ts (openView), ui/shell/src/frame/Panes.tsx | `shell.html` |
| SHL-04 | Split by dragging | Drag a tab or app toward a pane edge → drop zones light up → release → new column (max 3) → seam is one hairline | ui/shell/src/frame/Panes.tsx, ui/shell/src/frame/dropZones.ui.test.ts, ui/shell/src/state/tabDrop.ts | `shell.html` |
| SHL-05 | Resize panes with detents | Drag divider → snaps at detents (even, 2:1, 1:2) → double-click resets → glide animation for presets | ui/shell/src/frame/Panes.tsx, ui/shell/src/frame/panesDetent.ui.test.ts | `shell.html` |
| SHL-06 | Dock a pane | Pane menu → Dock pane → pane moves to bottom dock spanning columns → toggle or close dock | ui/shell/src/frame/paneCommands.ts, ui/shell/src/state/layout.ts | `shell.html` |
| SHL-07 | Agent panel | Open Agent panel → opens as a pane on the right of what is open (in front of a Browser page, the Browser opens it with the page attached) → shows current task → press again to close; its header can move it to the sidebar panel | apps/agent manifest (panel view), ui/shell/src/state/agentPanel.ts, apps/browser `browser.askAgent` | `shell.html` |
| SHL-08 | Move view to new pane, swap panes | Pane menu → Move view to new pane or Swap with next pane → layout glides | ui/shell/src/frame/paneCommands.ts | `shell.html` |
| SHL-09 | Pop a pane out to its own window | Pane menu → Pop pane out → new window with slim title bar → sidebar closed until asked → closing main window leaves it open | ui/shell/src/frame/PopWindow.tsx, docs/design/magnetic-layout-and-runtimes.md § 1 | `shell.html` |
| SHL-10 | Detach, attach and merge windows | Palette → Detach focused pane to new window → Windows & runtimes… opens switcher → focus, attach (A), merge everything | ui/shell/src/frame/RuntimeSwitcher.tsx, ui/shell/src/frame/commands.ts | `shell.html` |
| SHL-11 | Window magnet | Drag a window near another → glowing edge brightens → banner: Merge, Show preview, Switch side, Dismiss → press Merge → views join | ui/shell/src/frame/MagnetOverlay.tsx, ui/shell/src/frame/magnet.css | `shell.html` |
| SHL-12 | Layout & Runtime Lab | Palette → Layout & Runtime Lab → six-step checklist ticking from real actions → "Try it now" per step | ui/shell/src/pages/LayoutLab.tsx | `shell.html` |
| SHL-13 | Pick an arrangement | Top-band layout picker → built-in arrangements (single, side by side, three columns, code and agent…) → panes rearrange | ui/shell/src/frame/LayoutPicker.tsx, ui/shell/src/state/savedLayouts.ts (ARRANGEMENT_PRESETS) | `shell.html` |
| SHL-14 | Save the current layout | Palette or picker → Save current layout… → name, glyph, bundle apps or not → saved → listed in picker | ui/shell/src/state/savedLayouts.ts, ui/shell/src/frame/layoutEdit/SaveDialog.tsx | `shell.html` |
| SHL-15 | Apply, rename, delete a saved layout | Picker → pick layout → whole arrangement returns (installing missing apps asks first) → ⋯ rename or delete | ui/shell/src/frame/LayoutPicker.tsx | `shell.html` |
| SHL-16 | Pin a layout in the sidebar | Layout menu → Pin → row under favourites with glyph and hint → one click applies (attaches stage from the strip) | ui/shell/src/frame/sidebar/PinnedLayouts.tsx | `shell.html` |
| SHL-17 | Share a layout with a person | Layout → Share… → pick teammate and parts → one direct message sent (or file if too large) | ui/shell/src/frame/ShareLayoutDialog.tsx, ui/shell/src/state/sharedLayouts.ts | `shell.html` |
| SHL-18 | Make this the team layout | Admin → Make this the team layout… → choose workspace or project they manage → suggested or fixed → parts → Portal enforces | ui/shell/src/frame/ShareLayoutDialog.tsx, apps/dashboard orgSettings.layout | `shell.html` |
| SHL-19 | Receive a shared layout | Message with layout arrives → preview parts → Apply (never carries files, tabs or conversations; custom widgets come with what was typed in them, which the preview shows) → confirmation toast with Undo | ui/shell/src/state/sharedLayouts.ts, docs/superpowers/specs/2026-11-21-shareable-layouts-design.md | `shell.html` |
| SHL-20 | Edit the layout (layout editor) | Palette → Edit layout → regions outlined → select region → inspector (hide, move, resize) → Save with scope → Done | frame/layoutEdit/*, docs/design/layout-editor/DESIGN.md | `shell.html` |
| SHL-21 | Layout edit scope | Save dialog → For this app, this workspace or the organisation → scope overlay shows what changes → confirm | ui/shell/src/frame/layoutEdit/ScopeOverlay.tsx, ui/shell/src/frame/layoutEdit/SaveDialog.tsx | `shell.html` |
| SHL-22 | Undo and restore default layout | Palette → Undo layout change (history stack) or Restore default layout → confirm → layout resets | ui/shell/src/state/layoutHistory.ts, ui/shell/src/frame/commands.ts | `shell.html` |
| SHL-23 | Single-surface modes | Palette → Switch to Browser mode (or Agent, Editor, Terminal) → one app fills window as full skin → hover top edge shows exit pill → exit | ui/shell/src/state/layoutMode.ts, ui/shell/src/frame/SkinExit.tsx | `shell.html` |
| SHL-24 | Launcher strip (sidebar only) | Palette → Sidebar only → window shrinks to a 300 px strip → click an app → stage attaches and window grows → Show full workspace returns | ui/shell/src/state/stageMode.ts, continuous-sidebar §3 | `shell.html` |
| SHL-25 | Start in the strip | Setting shell.startInStrip → launch with no panes → Mini opens as strip | ui/shell/src/state/stageMode.ts | `shell.html` |
| SHL-26 | Full window for one pane | Palette → Fill window (Full skin) → pane fills window → Exit full window | ui/shell/src/frame/commands.ts, ui/shell/src/frame/SkinExit.tsx | `shell.html` |
| SHL-27 | Focus mode | Palette → Focus mode: on → chrome fades, only the pane → Peek at sidebar on edge hover → Focus mode: off | ui/shell/src/frame/focusMode.ts, ui/shell/src/frame/resumeFocusCommands.ts | `shell.html` |
| SHL-28 | Restored session strip | Relaunch → strip "Restored 3 panes: Browser, Editor, Agent" → stays until dismissed or first action → focus goes to active pane | ui/shell/src/frame/ResumeStrip.tsx | `shell.html` |
| SHL-29 | Lock Mini and unlock | Palette → Lock Mini (or auto-lock) → lock screen covers shell and everything is inert → enter passphrase or recovery key → shell returns where it was | ui/shell/src/frame/LockScreen.tsx, ui/shell/src/pages/settings/PrivacyLock.tsx | `shell.html` |
| SHL-30 | Narrow window | Window under 800 px → sidebar becomes a sheet, panes collapse to single column → swipe or button to open sidebar | ui/shell/src/state/store.ts (sidebarMode), docs/design/mobile-and-cross-platform.md § 4 | `shell.html` |
| SHL-31 | Overlays over native pages | Open palette, menu or dialog over a native web page → page steps aside (occlusion) → closing restores it | ui/shell/src/state/occlusion.ts, docs/CONTRACT.md § Pop-ups over native pages | `shell.html` |
| SHL-32 | Close window | Close the last window → if background Mini is on the icon stays → services keep running → else Mini quits after a running-work warning | crates/mini-desktop/src/background.rs, magnetic-layout §1 | `shell.html` |
| SHL-33 | Split view from the Browser | ⌘⇧ and backslash with two tabs → side by side → swap → restore after relaunch | PARITY B4, ui/shell/src/state/layout.ts | `shell.html` |
| SHL-34 | New window and drag a tab out | ⌘N opens a new window → drag a tab out of the sidebar or a pane → new window with that tab → drag back to merge | PARITY B5, ui/shell/src/frame/PopWindow.tsx, ui/shell/src/state/popWindows.ts | `shell.html` |

## Search and the command palette

One field for open, do and ask.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| SRC-01 | Open the palette | ⌘K in the window (modal) or the global hotkey (floating window over any app) → field focused → recents shown | ui/shell/src/frame/Palette.tsx (standalone), ui/shell/src/state/desktopBridge.ts | `command.html` |
| SRC-02 | Narrow by scope | Palette → chips All, Actions, Apps, Views, Settings, Clipboard, Windows, Snippets, Emoji → type to filter | ui/shell/src/frame/Palette.tsx (SCOPES) | `command.html` |
| SRC-03 | Omni-search the workspace | Type 2+ characters → grouped hits: tabs, bookmarks, history, notes, files, tasks, recipes, bots, chats → Enter opens in right app | ui/shell/src/state/crossSearch.ts, ui/shell/src/frame/palette.omni.ui.test.ts | `command.html` |
| SRC-04 | Stale or failed search source | A source fails or answer lands after a workspace switch → small notice names the failed source → stale hit re-checked on open and fails with a clear message | ui/shell/src/state/crossSearch.ts (failureNotice, checkHit) | `command.html` |
| SRC-05 | Open an app or view | Palette → Open app… → pick → opens in a pane (or attaches stage in the strip) | ui/shell/src/frame/commands.ts | `command.html` |
| SRC-06 | Run an action with a form | Type action → schema-driven fields → Run → side-effect class shown → confirm if risky → result toast | ui/shell/src/state/schema.ts, ui/shell/src/frame/Palette.tsx | `command.html` |
| SRC-07 | Ask the agent from the palette | Type a question or @bot → Ask row → Agent panel opens and runs → palette closes | ui/shell/src/state/crossSearch.ts (botTriggerInput), apps/agent intents ask.agent | `command.html` |
| SRC-08 | Calculator and conversions | Type "12*4.5" or "5 km in mi" → answer row → Enter copies | ui/shell/src/state/calc.ts | `command.html` |
| SRC-09 | Quicklinks | Type "yt cats" → quicklink row with query → Enter opens URL template in Browser | ui/shell/src/state/quicklinks.ts, ui/shell/src/pages/settings/Quicklinks.tsx | `command.html` |
| SRC-10 | Clipboard history | Scope Clipboard (opt-in) → recent items (no concealed ones) → Enter pastes to front app → Clear Clipboard History | ui/shell/src/frame/palette/system.ts, ui/shell/src/state/desktopBridge.ts | `command.html` |
| SRC-11 | Snippets, emoji and symbols | Scope Snippets or Emoji → search → insert; snippets expand placeholders | ui/shell/src/frame/palette/content.ts | `command.html` |
| SRC-12 | Window tiling and display moves | Open palette → type tile or window → pick Tile Left Half, Maximize, Center or Move to Next Display → front window moves | ui/shell/src/frame/palette/system.ts | `command.html` |
| SRC-13 | System commands | Palette → Lock Mini, Toggle Light / Dark Appearance, Quit Mini → confirm for quit when work is running | ui/shell/src/frame/palette/system.ts | `command.html` |
| SRC-14 | Launch an installed OS app | Type app name → OS app row → Enter launches | palette (systemApps) | `command.html` |
| SRC-15 | Frecency and pinned results | Use commands over days → frequently used results rise → pin a command title to keep it first → unpin in the same menu | ui/shell/src/state/usage.ts, ui/shell/src/state/rank.ts | `command.html` |
| SRC-16 | Seed the palette from a selection | Select text anywhere → palette opens with it as the query or attachment → pick Ask, Save to Notes, Add as task | ui/shell/src/state/store.ts (paletteSeed) | `command.html` |
| SRC-17 | Keyboard-only palette | Open palette → ↑↓ move and ↵ run → ⌘1–9 pick a row → Esc clears then closes → screen reader hears listbox position | ui/shell/src/frame/palette.keyboard.ui.test.ts | `command.html` |
| SRC-18 | Palette no results | Nothing matches → empty state with "Ask Mini" and "Search the web" → Enter | ui/shell/src/frame/Palette.tsx | `command.html` |
| SRC-19 | Search settings | Settings search field → type → matching sections and rows → ↑↓ ↵ → page scrolls to the row and highlights it | ui/shell/src/pages/settings/search.ts, ui/shell/src/pages/settings/index.tsx | `command.html` |
| SRC-20 | Search this workspace | Palette → Search this workspace… → scoped to the active context only → results by app | ui/shell/src/frame/commands.ts, ui/shell/src/state/crossSearch.ts | `command.html` |
| SRC-21 | Palette inside the Agent | Open the Agent view → ⌘K opens its own palette (chats, bots, skills) → pick one → ⌘/ shows the shortcut sheet | apps/agent/src/ui/CommandPalette.tsx | `command.html` |

## Notifications, toasts, inbox and requests

How Mini tells you something and how you answer.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| NTF-01 | Toast | An action completes → toast with message and optional action (Undo, Change) → auto-dismiss, pause on hover → announced to screen readers | ui/shell/src/state/store.ts (toast), ui/shell/src/state/announce.ts | `command.html` |
| NTF-02 | Top-bar inbox | Bell with unread count → panel lists Portal notifications → click opens item → mark read → online teammates stack beside it | ui/shell/src/frame/Inbox.tsx, ui/shell/src/state/inbox.ts | `command.html` |
| NTF-03 | Open Requests | Open Requests (A3) → list with who → agent → resource chain → filter by app, agent, status → open one | ui/shell/src/pages/requests/index.tsx | `command.html` |
| NTF-04 | Decide a request | Request sheet → read inputs and risk → Allow once, Allow for this task, Always allow (rule), or Deny → countdown to expiry → result | ui/shell/src/pages/requests/index.tsx, ui/shell/src/pages/requests/logic.ts | `command.html` |
| NTF-05 | Approve inline on the Dashboard | Needs you widget → Approve or Deny on each request (setting, org can set) → row clears | apps/dashboard settings inlineApprovals | `command.html` |
| NTF-06 | Request expires | Nobody answers → countdown ends → request expires → agent told, Activity records it | ui/shell/src/pages/requests/logic.ts | `command.html` |
| NTF-07 | OS notification | Task needs OK or finishes while Mini is in background → system notification → click focuses the request | notify capability, ui/shell/src/state/notificationsLogic.ts | `command.html` |
| NTF-08 | Do Not Disturb and per-app mute | Notifications settings → DND on (only urgent passes) → mute an app → switch triggers off | ui/shell/src/pages/settings/Notifications.tsx, ui/shell/src/pages/settings/TopbarAlerts.tsx | `settings.html` |
| NTF-09 | Proactive top-bar activity | Terminal shell ends or a routine fails → alert card in island with buttons → open or dismiss → expires after 15 min | DECISIONS D23.1, apps/terminal manifest topbar.activities | `command.html` |
| NTF-10 | Island activity card | Runs, timers, downloads, calls show as pill → click expands card with every entry and its buttons → dismiss one | apps/island/src/ui/Dock.tsx, ui/shell/src/state/islandActivities.ts | `command.html` |
| NTF-11 | Mentions and collaboration inbox | Someone mentions me or hands me work → item in Portal › Messages inbox → open thread or accept/decline hand-off | apps/portal apps/portal/src/sections/CollaborationInbox.tsx | `portal.html` |
| NTF-12 | Top-bar widget chips | Add widget with "Add to top bar" → chip (icon and ≤24 chars) → one tab stop, arrows move → menu Open or Remove | ui/shell/src/frame/TopbarWidgets.tsx | `command.html` |
| NTF-13 | Remote answers needs-you | Phone or Touch Bar shows Needs You → Approve or Deny → desktop request closes | apps/remote/src/ui/Requests.tsx | `command.html` |

## Voice, Island, menu bar and notch

Talking to Mini and the glanceable surfaces outside the window.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| VOI-01 | Talk with hold-to-talk | Hold Talk shortcut → island turns bar into an orb that moves with voice → speak → release → words go to Agent → answer appears (and is spoken) | apps/voice, apps/island, ui/shell/src/frame/voice/IslandHost.tsx | `command.html` |
| VOI-02 | Tap to keep listening | Quick tap → session stays open → orb listens → idle 90 s ends it → tap orb or Esc to stop | apps/voice/src/core/session.ts | `command.html` |
| VOI-03 | Voice stage | During a session expand island → full-window stage with orb → fold back to bar | apps/island/src/ui/fold.ts, apps/island/src/ui/scene.ts | `command.html` |
| VOI-04 | Spoken replies and barge-in | Agent replies out loud → speaking while "say what it's doing" narrates steps → speak over it to interrupt → quiet stop | apps/voice/src/core/narration.ts, apps/voice/src/platform/tts.ts | `command.html` |
| VOI-05 | Microphone permission or device missing | First use → system mic prompt → denied or no input → plain message with Settings link → retry | apps/voice/src/core/errors.ts, apps/voice/src/platform/mic.ts | `command.html` |
| VOI-06 | Voice app main view | Open Voice → status, history of sessions, provider, shortcut → stop or replay | apps/voice/src/ui/Main.tsx | `command.html` |
| VOI-07 | Record and share a debrief | Voice → Debrief → Record (visible banner) or paste → edit draft → exact preview → share to everyone in the team workspace, or to a project in Board → in the workspace, Still open lists what a person took, can take or answer → a line opens its handoff there → Take this, then Done, or Put on the Board… for the ones that belong there → once nothing is open the handoff reads as finished | apps/voice/src/ui/Debrief.tsx, apps/voice/src/core/debrief.ts, apps/voice/src/ui/Handoffs.tsx, apps/voice/src/core/teamHandoff.ts | `command.html` |
| VOI-08 | Record a new talk shortcut | Settings › Voice → Talk shortcut → Record → press chord with a modifier → shows how the platform will say it → saved | apps/voice/src/ui/Recorder.tsx | `settings.html` |
| VOI-09 | Island home | Open the Island app → read what it is and whether Voice is connected → set entries shown (1–5) → toggle Voice button | apps/island/src/ui/Home.tsx | `command.html` |
| VOI-10 | Start voice from the palette | Palette → Start voice → session starts | ui/shell/src/frame/commands.ts | `command.html` |
| VOI-11 | Replace Voice Island | Old Voice Island installed → Mini offers to switch → keeps settings → removed | ui/shell/src/frame/voice/migration.ts, ui/shell/src/state/islandMigration.ts | `command.html` |
| VOI-12 | Menu-bar popover | Click menu-bar icon (dot when something waits) → popover opens → answer requests with Allow or Deny → press buttons on running activities → use chosen widgets and quick actions | ui/shell/src/pages/menubar/MenuBarPopover.tsx, ui/shell/src/pages/menubar/GlanceSections.tsx | `command.html` |
| VOI-13 | Customize the menu bar | Popover → Customize… → main window opens → pick widgets and quick actions → hide an app's activities | ui/shell/src/frame/MenubarCustomize.tsx, ui/shell/src/state/menubarPrefs.ts | `command.html` |
| VOI-14 | Notch island | Setting on → compact at the notch (pill under menu bar without one) → pointer over expands card → approve or press button in place | ui/shell/src/pages/island/NotchIsland.tsx | `command.html` |
| VOI-15 | Redacted while locked or presenting | Lock Mini or Presenting → popover and notch show only counts → no buttons act | ui/shell/src/state/glanceModel.ts, pages/menubar | `command.html` |
| VOI-16 | Lock-screen widgets | Locked Mini → widgets at the audience level (counts, bars where private) → nothing clickable | ui/shell/src/frame/LockWidgets.tsx, ui/shell/src/state/lockWidgets.ts | `command.html` |
| VOI-17 | Keep Mini running in the background | Settings › General › Background on → close window → icon stays (menu bar, tray) → background services run → quit from icon | ui/shell/src/pages/settings/Background.tsx, DECISIONS D27 | `settings.html` |
| VOI-18 | Start Mini at login | Background settings → Start Mini at login → next login starts in background | ui/shell/src/pages/settings/Background.tsx | `settings.html` |

## The agent

Built-in agent, bots, external agents over MCP, recipes and the safety loop around them.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| AGT-01 | Start a new chat | Agent → New chat → hero composer over backdrop with tools above and skills below → type → send | apps/agent/src/ui/Chat.tsx, apps/agent/src/ui/Composer.tsx | `agent.html` |
| AGT-02 | Ask and watch a run | Send → reply streams → steps appear with tool names → live line in sidebar and island → final answer | apps/agent/src/ui/Chat.tsx, apps/agent/src/ui/run/model.ts | `agent.html` |
| AGT-03 | Composer pickers | Click + in composer → attach context or images → pick mode, model and effort → toggle Research or Ensemble → context meter and queue update before sending | apps/agent/src/ui/Composer.tsx, apps/agent/src/ui/effort.ts | `agent.html` |
| AGT-04 | Steer or queue during a run | Type while a run is going → Steer now or Queue for next → run adapts or waits | AGENT run steer (agent.run.steer.v1), Composer | `agent.html` |
| AGT-05 | Plan mode | Choose plan mode → agent writes a plan card → Approve, or send back with feedback → approved plan runs | apps/agent/src/ui/PlanReviewCards.tsx | `agent.html` |
| AGT-06 | Review mode report | Ask for a review → findings by severity → each has "Ask for the fix" → fix runs as a new step | apps/agent/src/ui/PlanReviewCards.tsx | `agent.html` |
| AGT-07 | Task graph | Plan tab → nodes with status and dependencies → run, stop, approve or reject review node, retry failed | apps/agent/src/ui/TaskGraphCard.tsx, apps/agent/src/core/task-graph.ts | `agent.html` |
| AGT-08 | Run inspector | Open a run → read big step count → scan step list → read trace on shared time axis → check what it can touch → read receipt | apps/agent/src/ui/RunView.tsx | `agent.html` |
| AGT-09 | Pause, cancel, take over a run | Run row → Pause, Stop or Take over → agent halts safely → Resume or Hand back | agent.run.pause.v1, agent.run.cancel.v1 | `agent.html` |
| AGT-10 | Side panel | Open panel → current task steps, what it is allowed for this task, compact composer → header switches bots and recent chats | apps/agent/src/ui/Panel.tsx | `agent.html` |
| AGT-11 | Tasks page | Open Tasks → every run in progress, queued for a slot, recent, 7-day usage → open or stop | apps/agent/src/ui/Tasks.tsx | `agent.html` |
| AGT-12 | Choose autonomy mode | Composer or Settings › Agent and access → Ask, Full or Read → applies to this chat or as default → badge shows mode | ui/shell/src/pages/settings/AgentAccess.tsx, ui/shell/src/pages/settings/core.ts (AGENT_MODES) | `agent.html` |
| AGT-13 | Approval card in the thread | Run needs permission → AskCard shows what and why → Review opens the shell dialog over the pane → Allow or Deny → run continues | apps/agent/src/ui/AskCard.tsx, apps/agent/src/ui/askBridge.ts | `agent.html` |
| AGT-14 | Agent asks a question | Agent pauses with question and choices → answer inline → run continues | apps/agent/src/ui/AskCard.tsx | `agent.html` |
| AGT-15 | Always allow or deny: rules | Settings → Agent and access → Add rule (action or app, Allow/Ask/Deny, scope) → list with edit and remove → effective immediately | ui/shell/src/pages/settings/AgentAccess.tsx, ui/shell/src/pages/settings/rules.ts | `agent.html` |
| AGT-16 | Org policy caps the agent | Org sets mode or rules → row shows "Set by your organisation" → control locked with reason | ui/shell/src/pages/settings/AgentAccess.tsx | `agent.html` |
| AGT-17 | Inspector beside the thread | Open inspector beside thread → switch tabs: run, plan, changed files → model context and pinned context → permission rules → bot health | apps/agent/src/ui/Inspector.tsx | `agent.html` |
| AGT-18 | What this run received | Context review above composer → see files, memory and attachments sent → remove an item → run | apps/agent/src/ui/ContextReviewPanel.tsx, apps/agent/src/core/context-review.ts | `agent.html` |
| AGT-19 | Review a diff | Step with file change → inline diff (line numbers, spoken added/removed) → open in Editor review | apps/agent/src/ui/DiffView.tsx, apps/editor/src/ReviewPanel.tsx | `agent.html` |
| AGT-20 | Change set: approve, reject, revert | Dry run proposes writes → card lists exact write set and per-file outcome (not atomic) → Approve, Reject or Revert | apps/agent/src/ui/ChangeSetCard.tsx, apps/agent/src/core/change-set.ts | `agent.html` |
| AGT-21 | Changes pane (git) | Open Changes → files with diffs (unstaged, staged, vs base) → stage, unstage, discard, commit | apps/agent/src/ui/ChangesPane.tsx | `agent.html` |
| AGT-22 | Checkpoint and rewind | Files → New checkpoint before edits → later Rewind to a turn → diff of what changes → restore files (and tab) | apps/files, apps/agent/src/ui/rewind.ts, apps/agent/src/core/rewind-files.ts | `agent.html` |
| AGT-23 | Fork or branch a chat | Message menu → Fork from here → new chat with history up to there → compare branches | apps/agent/src/core/branch.ts, apps/agent/src/ui/run/branches.ts | `agent.html` |
| AGT-24 | Chat timeline | Inspector → Timeline → messages, runs, requests, failures, checkpoints, forks by day → click scrolls thread | apps/agent/src/ui/TimelinePane.tsx | `agent.html` |
| AGT-25 | Worktree thread | New worktree thread → pick repo and branch → chat works in its own folder → merge or discard | apps/agent/src/ui/WorktreeDialog.tsx, apps/agent/src/core/worktree.ts | `agent.html` |
| AGT-26 | Memory sheet | Open Memory → items by type (fact, preference, episode, procedure), scope and source → edit, pin, move scope, forget → export | apps/agent/src/ui/MemorySheet.tsx, core/memory/* | `agent.html` |
| AGT-27 | Suggested memories | Proposal or item learned after a page tried to instruct the agent → waits under Suggested → Accept or Dismiss | apps/agent/src/ui/MemorySheet.tsx, DECISIONS D17 | `agent.html` |
| AGT-28 | Memory files, history and tidy | Memory → Files shows the folder view → History lists changes → "Undo this tidy" reverts a whole dream pass → set apply, propose or off | apps/agent/src/core/memory/files.ts, apps/agent/src/core/memory/dream.ts, DECISIONS D40-D41 | `agent.html` |
| AGT-29 | Share to team memory | Memory item → Share to team memory → confirm what leaves → appears in team store (admins cannot read private memory) | DECISIONS D19, docs/PORTAL_API.md § Organisation knowledge | `agent.html` |
| AGT-30 | Skills | Type / → pick a skill or "Save as skill" from a finished run → team skills from org appear | apps/agent/src/core/skills.ts, docs/PORTAL_API.md § Team skills | `agent.html` |
| AGT-31 | Delete a chat | Chat menu → Delete → sheet says what goes and what stays, choices for what only this chat taught and files made → confirm | apps/agent/src/ui/DeleteConfirm.tsx | `agent.html` |
| AGT-32 | Export a run or trace | Run → Export → trace JSON or chat export → file saved | apps/agent/src/ui/trace-export.ts, apps/agent/src/ui/export.ts | `agent.html` |
| AGT-33 | Long output viewer | Step with long result → "View all" → paged output with search → close | apps/agent/src/ui/run/OutputViewer.tsx | `agent.html` |
| AGT-34 | Stall, goal and budget prompts | Run stalls or hits token budget → question card (continue, raise budget, stop) → answer | apps/agent/src/core/stall.ts, apps/agent/src/core/goal.ts, apps/agent/src/ui/Composer.tsx | `agent.html` |
| AGT-35 | Hooks and agent files | Agent app settings → command files, agent files, hooks JSON → saved → run shows hook steps | apps/agent manifest settings, apps/agent/src/core/hook-config.ts | `agent.html` |
| AGT-36 | Parallel helpers | Agent delegates sub-tasks → Working strip shows each helper, state and time → open a helper's run | apps/agent/src/ui/bots/Working.tsx, apps/agent/src/core/subagents.ts | `agent.html` |
| AGT-37 | Playbooks | Playbooks page → pick revision, fill inputs, check own access → start in new chat → run held at review points | apps/agent/src/ui/Playbooks.tsx, apps/agent/src/core/playbooks.ts | `agent.html` |
| AGT-38 | Capture a playbook from a run | Finished run → Save as playbook → choose inputs and review points → preview → publish | apps/agent/src/ui/Playbooks.tsx (CapturePlaybook) | `agent.html` |
| AGT-39 | Ask the agent about this | From Terminal, Editor, Reader or Browser → "Ask the Agent about it" intent → panel opens with prefilled prompt and attachment chip | apps/editor/src/ask.ts, apps/agent manifest intents | `agent.html` |
| AGT-40 | Bots home | Open Bots → cards with avatar state, line, current work and last words, needs-you first → templates below → empty state offers first bot | apps/agent/src/ui/bots/Home.tsx | `agent.html` |
| AGT-41 | Create a bot | New bot → Start (template or describe) → Identity → Behaviour → First words with live preview → Create bot | apps/agent/src/ui/bots/Create.tsx, apps/agent/src/core/bot-drafting.ts | `agent.html` |
| AGT-42 | Bot Studio | Open bot → Profile, Behaviour, Automation, Test, Activity → edit → save bar → Advanced fold shows what is in use | apps/agent/src/ui/BotStudio.tsx, apps/agent/src/ui/bots/Advanced.tsx, apps/agent/src/ui/bots/SaveBar.tsx | `agent.html` |
| AGT-43 | Bot version history | Profile → History → each save with plain-words diff → Restore (creates new version, undoable) | apps/agent/src/ui/bots/History.tsx | `agent.html` |
| AGT-44 | Bot triggers and schedules | Automation → add schedule (time zone, next fire times), webhook or event trigger, handoff conditions → copy trigger call | apps/agent/src/ui/bots/Workflow.tsx, apps/agent/src/core/bot-schedules.ts | `agent.html` |
| AGT-45 | Test bench | Test → fire bot against a copy of its world → see trigger, prompt, writes it would make, memory change, handoffs → saved test case expectations | apps/agent/src/ui/bots/TestBench.tsx, apps/agent/src/core/bot-test.ts | `agent.html` |
| AGT-46 | Run ledger and replay | Activity → ledger newest first with trigger, cost, end → Replay (dry or real) or send to Test bench | apps/agent/src/ui/bots/Ledger.tsx | `agent.html` |
| AGT-47 | Bot working memory | Memory tab → keys → edit, add, remove | apps/agent/src/ui/bots/Memory.tsx | `agent.html` |
| AGT-48 | Fleet and bot packs | Fleet Home → every bot's state, one-click ready-made bots → import or export .bot.json | apps/agent/src/ui/bots/Fleet.tsx, apps/agent/src/core/bot-pack.ts | `agent.html` |
| AGT-49 | Bot mail | Studio → bot's address, who it accepts → Mail page lists mail, answers, held mail → owner starts a held one | apps/agent/src/ui/MailView.tsx, apps/agent/src/core/mail.ts | `agent.html` |
| AGT-50 | Bot takes work from boards | Studio → Can take work, May assign work, rules → Work page lists tasks → Start, Post or Turn down | apps/agent/src/ui/WorkView.tsx, apps/agent/src/core/work.ts | `agent.html` |
| AGT-51 | Delete a bot | Bot menu → Delete → dialog names bot and what goes (picture, memory, triggers, run record) → Cancel has focus → confirm | apps/agent/src/ui/DeleteConfirm.tsx, apps/agent/src/ui/bots/Confirm.tsx | `agent.html` |
| AGT-52 | Bot picture and past chats | Profile → picture seed or upload; Start fresh files old chat → Past chats list, read-only | apps/agent/src/ui/bots/ProfileTab.tsx, apps/agent/src/ui/bots/PastChats.tsx | `agent.html` |
| AGT-53 | Connect an external agent (MCP) | Settings › Connected agents → copy command (Claude Code, Codex, Cursor, any stdio or HTTP) → run it → "wants to connect to Mini" request → Approve → tools appear | ui/shell/src/pages/settings/Agents.tsx, docs/EXTERNAL_AGENTS.md | `agent.html` |
| AGT-54 | Approve an external agent's action | Agent calls tool → request names agent, app, action, inputs → Allow, Allow for this task, Deny → agent waits up to 2 min (mini_wait_request) | docs/EXTERNAL_AGENTS.md, pages/requests | `agent.html` |
| AGT-55 | Review and revoke connected agents | Connected agents list → last seen, token via HTTP → Revoke → next call fails and next start asks again | ui/shell/src/pages/settings/Agents.tsx | `agent.html` |
| AGT-56 | Filter Activity by agent | Activity → filter actor → external agent's calls with results → export JSON | ui/shell/src/pages/activity/index.tsx | `agent.html` |
| AGT-57 | Choose the agent harness | Settings › Models → built-in loop, ACP agent, Claude Code, Codex or Pi → turn runs through it with shared plan and approvals | docs/AGENT_HARNESSES.md | `agent.html` |
| AGT-58 | Register an ACP agent | Models → Register agent provider → name, command, args → Check (models, sign-in offered) → allow turns | ui/shell/src/pages/settings/Models.tsx, ui/shell/src/pages/settings/AcpRegistry.tsx | `agent.html` |
| AGT-59 | External harness asks permission | Claude Code or Codex wants a tool → request with up to 8 choices → allow once, always or reject → time waiting not counted | docs/AGENT_HARNESSES.md | `agent.html` |
| AGT-60 | Connect a model provider | Models → detected on this Mac or Add provider → key or local runtime → Test connection → routing per task | ui/shell/src/pages/settings/Models.tsx, ui/shell/src/pages/settings/modelsLogic.ts | `agent.html` |
| AGT-61 | Add an MCP server (client) | Settings › MCP servers → Add server (stdio or HTTP) → keys and tokens in Vault → consent for its tools → appears in tool list | ui/shell/src/pages/settings/McpServers.tsx | `agent.html` |
| AGT-62 | Run a recipe | Recipes → pick recipe → fill inputs → confirm what will happen → run → result and activity entry | apps/recipes/src/ui/Detail.tsx | `agent.html` |
| AGT-63 | Make a routine | Recipe → Make a routine → schedule, bot, notify choice (toast, island, none) → saved → listed in next routines | apps/recipes/src/ui/RoutineSheet.tsx | `agent.html` |
| AGT-64 | Pause, resume, run now, delete a routine | Routine row → Pause, Resume, Run now or Delete → status updates → history | recipes.routine.* actions | `agent.html` |
| AGT-65 | Routine failed | Run errors → island alert "A routine did not finish" → open Recipes → history shows failed step and reason → Run again | apps/recipes manifest topbar.activities | `agent.html` |
| AGT-66 | Author a recipe | New recipe → steps over Notes, Browser, Terminal, Editor, Team board → inputs → save → appears in palette | apps/recipes/src/ui/Editor.tsx | `agent.html` |
| AGT-67 | Event-triggered recipe | Recipe → Trigger on event → pick app event → fires when event happens → heartbeat view | recipes.trigger.event.v1, apps/recipes/src/ui/Heartbeat.tsx | `agent.html` |
| AGT-68 | See and steer the agent on a page | Agent browses a tab → control bar shows what it is doing → Pause, Take over, Hand back, Stop → page shows agent cursor, highlight, frame | apps/browser/src/ui/ControlBar.tsx, apps/browser/src/overlay.ts | `agent.html` |
| AGT-69 | Page prompts during an agent run | Page asks permission, dialog or sign-in → agent answers alerts and denies permissions → hands over the rest → prompt stays alive while person decides | DECISIONS D20, apps/browser/src/agentGuard.ts | `agent.html` |
| AGT-70 | Agent visits in history | Agent browses → history rows marked as the agent's → agent tabs use own identity → approve per-run access to personal tabs | DECISIONS D7, apps/browser/src/core/ownership.ts | `agent.html` |
| AGT-71 | Prompt-injection guard | Page text wrapped as untrusted → scan flags instruction → run escalates to Ask even in Full → memory proposal held | apps/browser/src/core/injection.ts, agent apps/agent/src/core/guard.ts | `agent.html` |
| AGT-72 | Activity log | Open Activity → summary cards, heat grid, filter by actor/app/result → event sheet with redacted secrets → export JSON | ui/shell/src/pages/activity/index.tsx | `agent.html` |
| AGT-73 | Agent builds a widget | Ask agent "build me a widget for X" → it calls dashboard.widget.add → Dashboard inbox turns it into a widget → Edit or remove | apps/dashboard/src/core/inbox.ts | `agent.html` |
| AGT-74 | Research mode | Toggle Research → many steps in a separate store → cited report | new (PARITY H21; composer toggle exists) | `agent.html` |
| AGT-75 | Watchers | Watch a page on a schedule → diff text or selector → notify or run task | new (PARITY H13) | `agent.html` |
| AGT-76 | Agent over Slack, Telegram, Discord | Pair Slack, Telegram or Discord with a code (Connect / Don't connect) → send a task from chat → status and the four-cell card mirror back with the same verbs → send, pay and delete open Mini or the Companion to approve | new (PARITY H27) | `agent.html` |
| AGT-77 | Computer use | Grant desktop access → agent sees screen and acts → approvals per app → stop | new (PARITY H23) | `agent.html` |
| AGT-78 | Team bots and shared compute | Portal team bots listed → use one → work routes to shared compute pool with budget shown | apps/portal apps/portal/src/sections/TeamBots.tsx, apps/portal/src/sections/Compute.tsx | `agent.html` |
| AGT-79 | Joint run across teams | Start joint run with another team → both approve → progress → reconcile or cancel | apps/portal apps/portal/src/sections/JointRuns.tsx, docs/PORTAL_API.md § Joint runs | `agent.html` |

## App: Notes

Markdown notes per workspace. Local files plus a shared room in team workspaces.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-NOTES-01 | Create a note | Top-bar New note (or ⌘N, or "Save to Notes" intent) → empty note focused → type Markdown → autosaved → row in list and sidebar | apps/notes/src/App.tsx, manifest topbar | `apps.html` |
| APP-NOTES-02 | Edit with checklists, #tags and [[links]] | Type "- [ ]" → checkbox; "#tag" → tag chip; "[[" → note picker → link → backlinks shown | apps/notes/src/markdown.tsx, apps/notes/src/core.ts | `apps.html` |
| APP-NOTES-03 | Search notes | Top-bar Search → type → results with excerpt → open | notes.search.open.v1, apps/notes/src/App.tsx | `apps.html` |
| APP-NOTES-04 | Pin a note | Row menu → Pin → pinned section on top and Pinned widget | notes.widget.pinned.v1 | `apps.html` |
| APP-NOTES-05 | Delete, trash and restore | Delete → note moves to Trash (not permanent) → Trash view → Restore or Empty trash | notes.trash.list.v1, notes.restore.v1 | `apps.html` |
| APP-NOTES-06 | Revisions | Note → History → revisions list with times → preview diff → Restore revision | notes.revisions.list.v1, notes.revisions.restore.v1 | `apps.html` |
| APP-NOTES-07 | Two people change one shared note | Different words or lines: both are kept, with nothing to press. The same words → banner above editor "two versions disagree" → compare → Keep mine, Keep theirs or Merge → nothing saved until a button is pressed | apps/notes/src/noteSync.ts, apps/notes/src/mergeNotes.ts, apps/notes/src/ConflictBanner.tsx, apps/notes/src/conflict.ts | `apps.html` |
| APP-NOTES-08 | Project brief | In a team project open Brief → shared sections → ↑↓ choose, Enter edits → shows who else edits → compare and recover kept drafts | apps/notes/src/BriefPanel.tsx, apps/notes/src/brief.ts | `apps.html` |
| APP-NOTES-09 | Team notes live | In org workspace notes are room entries → see teammates' edits and pinned order live → offline edits wait and merge → a note a teammate changed since you read it carries a dot → open it → "Priya changed this since you read it" → Show changes or Close | apps/notes/src/collab.ts, apps/notes/src/since/ | `apps.html` |
| APP-NOTES-10 | Agent reads and writes notes | Agent calls notes.create/update/search → change appears in list with agent marker → revert via revision | apps/notes/manifest.json actions | `apps.html` |
| APP-NOTES-11 | Export a note | Note menu → Export as Markdown, HTML, PDF, DOCX or print → file saved | new (docs/research/notes-formatting-export.md, DECISIONS D2) | `apps.html` |
| APP-NOTES-12 | Sort notes | Settings → Sort by recent or title → list reorders | apps/notes/manifest.json settings | `apps.html` |

## App: Team board

Shared task board with fields, assignments to people and agents, and portfolio views.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-TEAM-01 | Open the board | Open Team board → columns To do, Doing, Done (admin-defined) → cards with fields | apps/teamboard/src/Board.tsx | `apps.html` |
| APP-TEAM-02 | Create a task | New task (or "Add to the team board" intent) → title, notes, due, assignee person or agent → card appears live | teamboard.task.create.v1, apps/teamboard/src/App.tsx | `apps.html` |
| APP-TEAM-03 | Move a card | Drag between columns (or keys) → status changes → live for others → undo toast | apps/teamboard/src/undo.ts, apps/teamboard/src/keys.ts | `apps.html` |
| APP-TEAM-04 | Open the task sheet | Click card → sheet with fields, comments, history, decision panel → edit → Save | apps/teamboard/src/TaskSheet.tsx, apps/teamboard/src/DecisionPanel.tsx | `apps.html` |
| APP-TEAM-05 | Comment and mention | Task sheet → comment box → @name → posted → mentioned person gets inbox item | apps/teamboard/src/Collaboration.tsx, crates/mini-portal/src/mentions.rs | `apps.html` |
| APP-TEAM-06 | Table view | Switch to Table → sortable columns → inline edit → filters | apps/teamboard/src/TableView.tsx, apps/teamboard/src/table.ts | `apps.html` |
| APP-TEAM-07 | Timeline view | Switch to Timeline → tasks by dates with milestones → drag to reschedule | apps/teamboard/src/TimelineView.tsx, apps/teamboard/src/Milestones.tsx | `apps.html` |
| APP-TEAM-08 | Search and triage | Type in search → pick quick filters (mine, overdue, blocked) → board or table narrows → clear filters | apps/teamboard/src/triage.ts | `apps.html` |
| APP-TEAM-09 | My tasks | Open Mine → my open tasks across projects → mark done | apps/teamboard views mine, apps/teamboard/src/MyTasks.tsx | `apps.html` |
| APP-TEAM-10 | Portfolio | Open Portfolio → several projects in one view → progress, risks, dependencies | apps/teamboard/src/Portfolio.tsx, apps/teamboard/src/portfolio-model.ts | `apps.html` |
| APP-TEAM-11 | Run a card with the Agent | Card → Run with Agent → ready-to-review prompt opens in Agent panel → agent works and comments | apps/teamboard/src/handoff.ts | `apps.html` |
| APP-TEAM-12 | Blocked task | Card depends on unfinished work → stays → "Start anyway?" question names what it waits on → confirm or cancel | apps/teamboard/src/Blocked.tsx | `apps.html` |
| APP-TEAM-13 | Board settings (admin) | Board settings → fields, columns, card fields → live card preview → save at project, workspace or org level | apps/teamboard/src/BoardSettings.tsx, docs/PORTAL_API.md § Custom fields | `apps.html` |
| APP-TEAM-14 | Choose a board template | First admin visit card "Choose a template for your boards" → preview → apply → or keep | apps/teamboard/src/Templates.tsx, crates/mini-portal/src/boardtpl.rs | `apps.html` |
| APP-TEAM-15 | Share the board as a snapshot | Board → Share snapshot → read what is included (≤256 KB) → send to org → teammates view read-only | apps/teamboard/src/snapshot.ts | `apps.html` |
| APP-TEAM-16 | Personal board in a local workspace | Local workspace → board kept on this device → same views, no portal | apps/teamboard/src/personal.ts | `apps.html` |
| APP-TEAM-17 | Keyboard shortcuts | Press ? → shortcut dialog opens → learn keys (j/k move, e edit) → use them on the board → Esc closes | apps/teamboard/src/Overlays.tsx, apps/teamboard/src/keys.ts | `apps.html` |

## App: Schedule

The week of a workspace or project, shared with the team.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-SCHED-01 | See the week | Open Schedule → week grid with events at real times → today highlighted → next/previous week | apps/schedule/src/WeekGrid.tsx | `apps.html` |
| APP-SCHED-02 | Add an event | Click a slot → event dialog → title, type (meeting, brainstorm, build session, review), time, repeat, Only me → errors named next to fields → Save | apps/schedule/src/EventDialog.tsx, apps/schedule/src/form.ts | `apps.html` |
| APP-SCHED-03 | Edit or delete a repeating event | Open event → change → this event or all → Save or Delete | apps/schedule/src/EventDialog.tsx | `apps.html` |
| APP-SCHED-04 | Join a live event in Mini | Event → Join in Mini → opens the live session in Creative with host and countdown | apps/schedule/src/live.ts | `apps.html` |
| APP-SCHED-05 | Other apps' dates as overlays | Toggle overlays → due tasks, check-ins and focus blocks appear beside events (read-only) → click one to open its app → toggle off | apps/schedule/src/overlays.ts | `apps.html` |
| APP-SCHED-06 | Next widget | Open Widget Gallery → find Schedule "Next" → Add to sidebar or Dashboard → tile shows next event → click opens Schedule | schedule.widget.next.v1 | `apps.html` |
| APP-SCHED-07 | Only me events | Open event dialog → mark Only me → save → event stays on this device → teammates never see it | apps/schedule/src/EventDialog.tsx | `apps.html` |

## App: Check-ins

Project check-ins and the recurring project check with a human owner.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-CHECK-01 | Draft a check-in | Open Check-ins → Draft → gathers project facts → edit text → preview | checkin.draft.v1, apps/checkin/src/App.tsx | `apps.html` |
| APP-CHECK-02 | Post a check-in | Draft → Post → goes to project channel → latest shows in widget | checkin.post.v1 | `apps.html` |
| APP-CHECK-03 | Set up a recurring project check | Check panel → Preview what it gathers and who reads it → schedule weekly → Save | apps/checkin/src/CheckPanel.tsx, apps/checkin/src/projectcheck.ts | `apps.html` |
| APP-CHECK-04 | Inspect a check run | Panel → run history → what it gathered, what failed, who saw it → approve if it waits | checkin.check.approve.v1 | `apps.html` |
| APP-CHECK-05 | Pause, run now, remove a check | Open check row → Pause → Resume or Run now → read run result → Remove with confirm | checkin.check.* actions | `apps.html` |
| APP-CHECK-06 | Release readiness review | Open readiness → evidence from project → sign-off status → open record in Portal | apps/checkin manifest description, Portal Releases | `apps.html` |

## App: Focus

A calm private focus timer.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-FOCUS-01 | Start a focus block | Open Focus (or "Start a focus block" intent) → title and minutes (preset) → Start → island shows countdown | focus.session.start.v1, apps/focus/src/App.tsx | `apps.html` |
| APP-FOCUS-02 | Pause, resume, cancel | Island or Focus view → Pause → Resume → or Cancel with confirm | focus.session.pause/resume/cancel | `apps.html` |
| APP-FOCUS-03 | Block ends | Alarm → notification → Complete → short digest saved | focus.session.alarm.v1, digest.v1 | `apps.html` |
| APP-FOCUS-04 | Save and use presets | Presets list → save new (name, minutes, category) → one tap starts | focus.presets.save.v1 | `apps.html` |
| APP-FOCUS-05 | Link a block to a planned hour | From Capital planned hour → Start focus → linkedHourId set → completion updates the hour | focus intent map linkedHourId | `apps.html` |
| APP-FOCUS-06 | Digest history | Open digests → list of finished blocks by day → open one → read summary and linked hour | focus.digest.list.v1 | `apps.html` |

## App: Dashboard

The start page: ask, needs you, and widgets from every app.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-DASH-01 | Open the Dashboard | Start Mini or open Dashboard → greeting and ask box → Needs you list → widgets grid → pulse strip and setup checklist if any | apps/dashboard/src/ui/App.tsx, apps/dashboard/src/core/builtins.ts | `apps.html` |
| APP-DASH-02 | Ask the agent from the Dashboard | Type in ask box → Enter → Agent panel opens with the prompt | apps/dashboard/src/core/prompt.ts | `apps.html` |
| APP-DASH-03 | Edit mode: add a widget | Edit → Catalog panel → every widget of every app drawn from static preview → drag onto grid (drop slot shows cells) → size s, m, l, xl | apps/dashboard/src/ui/Catalog.tsx, apps/dashboard/src/ui/Grid.tsx, apps/dashboard/src/core/grid.ts | `apps.html` |
| APP-DASH-04 | Widget gallery from Dashboard | Open Gallery → search → add a widget from an app not yet installed (install prompt) | apps/dashboard/src/ui/Gallery.tsx | `apps.html` |
| APP-DASH-05 | Build your own widget | Builder → pick data action or source → map fields → chart or list → style (glass, flat) → save → appears on grid | apps/dashboard/src/ui/Builder.tsx, apps/dashboard/src/ui/EditWidget.tsx, apps/dashboard/src/core/mapping.ts | `apps.html` |
| APP-DASH-06 | Pin an action as a tile | Catalog → action:<app>:<id> → tile with one button → runs as the viewer; destructive actions ask every time | apps/dashboard/src/ui/ActionTile.tsx | `apps.html` |
| APP-DASH-07 | Today briefing | Today widget → six lines: waiting, running, coming up → missing apps become quiet lines | apps/dashboard/src/core/briefing.ts | `apps.html` |
| APP-DASH-08 | Suggested widgets | Suggested shelf shows a card (app, widget, reason ≤80 chars) → Add, Build one, Not now or Don't suggest this → shelf updates → nothing added without a click | apps/dashboard/src/ui/Suggested.tsx, ui/shell/src/state/suggestions.ts | `apps.html` |
| APP-DASH-09 | Switch layout preset | Open Presets → pick a whole dashboard → preview → apply in one click (or "add Today and Bot fleet") → undo | apps/dashboard/src/core/presets.ts | `apps.html` |
| APP-DASH-10 | Team dashboard | Org sets team layout → members see fixed layout (or suggested) → cannot change when fixed | apps/dashboard/src/core/orgPolicy.ts, apps/dashboard/src/core/layoutPart.ts | `apps.html` |
| APP-DASH-11 | Needs you (live) | Requests and questions listed → latest text, never latched → Approve/Deny inline or open Requests | apps/dashboard/src/core/inbox.ts, apps/dashboard/src/ui/builtins.tsx | `apps.html` |
| APP-DASH-12 | Redacted widgets | Lock Mini or turn on Presenting → widgets redraw with bars instead of private text → unlock or stop presenting → text returns | apps/dashboard/src/ui/Redacted.tsx | `apps.html` |
| APP-DASH-13 | Widget refresh and failure | Each widget refreshes on its own interval → one fails → tile shows state line → Retry → hidden Dashboard stops refreshing | apps/dashboard/src/core/scheduler.ts, Settings › Diagnostics › Widgets | `apps.html` |

## App: Capital

Plan and review your hours privately.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-CAP-01 | Plan the next hour | Today view → plan hour (task, category, expected leverage) → saved → Next hour widget | capital.hour.plan.v1, apps/capital/src/TodayView.tsx | `apps.html` |
| APP-CAP-02 | Close an hour | End of hour → close with reflection and outcome → no streaks or scores shown | capital.hour.close.v1 | `apps.html` |
| APP-CAP-03 | Backlog | Open Backlog → add item → update fields → complete it → delete with confirm | apps/capital/src/BacklogView.tsx | `apps.html` |
| APP-CAP-04 | Agent queue | Queue a backlog item for the agent → task list shows status → update or review result | apps/capital/src/AgentQueueView.tsx, capital.task.queue.v1 | `apps.html` |
| APP-CAP-05 | Weekly patterns | Open Patterns → read weekly leverage chart → read notes (no guilt messages, no single score) → adjust next week's plan | apps/capital/src/PatternsView.tsx, capital.analytics.weekly.v1 | `apps.html` |
| APP-CAP-06 | Promote to Team board | Backlog item → Promote → dialog shows what leaves → creates a team task | apps/capital/src/PromoteDialog.tsx, capital.promote.teamboard.v1 | `apps.html` |
| APP-CAP-07 | Back up and restore | Backup view → Export file → later Import → merges | apps/capital/src/BackupView.tsx | `apps.html` |

## App: Canvas

A shared board for sketching with the team.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-CANVAS-01 | Draw on the board | Pick tool (rectangle, ellipse, text, frame) → draw → select and drag → everyone's cursors and selections live | apps/canvas/src/App.tsx, apps/canvas/src/tools.ts | `apps.html` |
| APP-CANVAS-02 | Chat on the canvas | Open chat panel → @people → send (waits offline) → read mark moves | apps/canvas/src/ChatPanel.tsx | `apps.html` |
| APP-CANVAS-03 | Comment on a frame | Select a frame → Feedback panel → thread and composer → resolve; removed frames marked | apps/canvas/src/FeedbackPanel.tsx | `apps.html` |
| APP-CANVAS-04 | Run a workshop | Workshop panel → ideas (drafts private) → review and vote (revealed) → decide (frozen) | apps/canvas/src/WorkshopPanel.tsx, apps/canvas/src/workshop.ts | `apps.html` |
| APP-CANVAS-05 | Local canvas | Open Canvas in a local workspace → draw as usual → note says it stays on this device → no collaborators or presence shown | manifest description | `apps.html` |
| APP-CANVAS-06 | Read-only member | Viewer without write role opens the board → tools are disabled → reason shown → request access or leave | apps/canvas/src/collab.ts | `apps.html` |

## App: Creative

Live sessions for brainstorms, builds, reviews and meetings.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-CREATE-01 | Start a session | Home → New session → type (brainstorm, build, review, meeting), title → board of cards opens | apps/creative/src/Home.tsx | `apps.html` |
| APP-CREATE-02 | Sort and vote on cards | Add cards → drag into groups → vote → results shown | apps/creative/src/Session.tsx | `apps.html` |
| APP-CREATE-03 | Host a live session | Start live → host, countdown, people list → raise hand, react → host puts a card on screen for all | apps/creative/src/Session.tsx, apps/creative/src/rooms.ts | `apps.html` |
| APP-CREATE-04 | Join from Schedule | Schedule event → Join in Mini → lands on the session | apps/schedule/src/live.ts | `apps.html` |

## App: Moldable

Explain a system with live views, notebooks and examples.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-MOLD-01 | First run coach | Open Moldable → coach strip above editor → steps tick themselves as you use the Playground | apps/moldable/src/ui/Coach.tsx | `apps.html` |
| APP-MOLD-02 | Play with a script | Playground → write a small script → run → result strip and variables left behind | apps/moldable/src/ui/Playground.tsx, core/lang/* | `apps.html` |
| APP-MOLD-03 | Custom view of a live object | Inspect object → write a view script → views switch in ViewHost → save as tool | apps/moldable/src/ui/ViewHost.tsx, apps/moldable/src/ui/ToolEditor.tsx | `apps.html` |
| APP-MOLD-04 | Notebook pages | Pages list → new page → snippets and rich text with links → save | apps/moldable/src/ui/Notebook.tsx, apps/moldable/src/ui/NotebookPage.tsx | `apps.html` |
| APP-MOLD-05 | Spotter search | Open Spotter → type → hits across pages, tools, examples, files | apps/moldable/src/ui/Spotter.tsx | `apps.html` |
| APP-MOLD-06 | Run examples as checks | Examples → run all → pass/fail per example | apps/moldable/src/ui/Examples.tsx | `apps.html` |
| APP-MOLD-07 | Debugger | Open a script in Playground → set breakpoint or step → watch variables → read call stack → continue or stop | apps/moldable/src/ui/Debugger.tsx | `apps.html` |
| APP-MOLD-08 | Browse files | Files tab → file tree → open source with views | apps/moldable/src/ui/FilesTab.tsx, apps/moldable/src/ui/FileTree.tsx | `apps.html` |

## App: System Monitor

How much Mini itself uses.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-SYSMON-01 | See live usage | Open System Monitor → memory, CPU, disk charts → refresh interval 2/5/10 s | apps/sysmon/src/ui/App.tsx | `apps.html` |
| APP-SYSMON-02 | Copy diagnostics for support | Diagnostics page → Copy report → pasted to support | apps/sysmon/src/core/report.ts | `apps.html` |
| APP-SYSMON-03 | Clear cache | Diagnostics → disk use by area → Clear cache → size drops | sysmon.cache.clear.v1 | `apps.html` |
| APP-SYSMON-04 | Compact status in sidebar | Open System Monitor in sidebar panel or narrow pane → compact view replaces full page → read bars and sparklines → open full page | apps/sysmon/src/ui/Compact.tsx | `apps.html` |
| APP-SYSMON-05 | Per-app and per-widget cost | Groups widget → which apps use what → Widgets costs page shows paused widgets and Resume | sysmon.widget.groups.v1, ui/shell/src/pages/settings/WidgetCosts.tsx | `apps.html` |

## App: Reader

PDF reading with glass toolbar and reflow.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-READER-01 | Open a PDF | Top-bar Open a PDF (or open.pdf intent, or drag file) → file picker → document renders in pane | apps/reader/src/App.tsx, reader.open.picker.v1 | `browse.html` |
| APP-READER-02 | Read and navigate | Scroll pages → open thumbnails or outline sidebar → go to page → progress saved per document → resume on next open | apps/reader/src/view/PageScroller.tsx, apps/reader/src/view/Thumbnails.tsx, reader.progress.save.v1 | `browse.html` |
| APP-READER-03 | Find in PDF | ⌘F → find bar → matches highlighted in page and results list | apps/reader/src/view/usePageFind.ts | `browse.html` |
| APP-READER-04 | Appearance: Light, Dark, Sepia, HDR | Toolbar → Appearance popover → mode, text size → page restyles | apps/reader/src/Chrome.tsx | `browse.html` |
| APP-READER-05 | Reading view (reflow) | Toggle Reading view → single column article with headings and tables → text size and line height | apps/reader/src/Reflow.tsx | `browse.html` |
| APP-READER-06 | Presentation mode | Choose Presentation → one page on dark backdrop → arrows turn pages → Esc exits | apps/reader/src/view/Presentation.tsx | `browse.html` |
| APP-READER-07 | Print or save a copy | Open Print dialog → choose current page or range → print, or choose Save copy → file written | apps/reader/src/view/PrintDialog.tsx, apps/reader/src/view/useSaveCopy.ts | `browse.html` |
| APP-READER-08 | Properties | Open Properties sheet → read file info → read metadata (rendered as text) → read page size | apps/reader/src/Properties.tsx | `browse.html` |
| APP-READER-09 | Review a document with the team | Review panel → notes on this revision → "share for review" shows what leaves → send to Portal | apps/reader/src/ReviewPanel.tsx, apps/reader/src/review.ts, docs/design/document-review.md | `browse.html` |
| APP-READER-10 | Open a review note at the passage | Portal Document reviews → Open in Reader → lands at exact revision and passage | open.review intent | `browse.html` |
| APP-READER-11 | Ask the agent about what I read | Select text → Ask, cite page → agent reads, searches and cites | reader.cite.v1, reader.selection.v1 | `browse.html` |
| APP-READER-12 | Keyboard shortcuts sheet | Press ? → shortcut sheet opens → groups from the key table → find a binding → Esc closes | apps/reader/src/Shortcuts.tsx | `browse.html` |
| APP-READER-13 | Large book (ranged reads) | Open a large PDF → pages stream by range → no 10 MB limit | apps/reader/src/ranged.ts, DECISIONS D36 | `browse.html` |

## App: Files

Workspace file browser with checkpoints.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-FILES-01 | Browse and preview | Open Files → tree of workspace folder → click previews file | apps/files/src/App.tsx | `browse.html` |
| APP-FILES-02 | Find a file | Top-bar Find file → type → open | files.find.open.v1 | `browse.html` |
| APP-FILES-03 | Create a checkpoint | Top-bar New checkpoint → name → snapshot of tracked files saved | files.checkpoint.create.v1 | `browse.html` |
| APP-FILES-04 | Compare and restore a checkpoint | Checkpoints → pick → diff per file → Restore (rewind) | files.checkpoint.diff.v1, restore.v1 | `browse.html` |
| APP-FILES-05 | Bookmark folders | Select a path → Bookmark → bookmark appears in Recent files widget → click opens it → remove bookmark | files.bookmark.add.v1 | `browse.html` |
| APP-FILES-06 | Off-limits paths | Try to open a protected path (keychains, SSH keys, Mini data) → request refused → reason in plain words → pick another file | docs/design/files-and-checkpoints.md | `browse.html` |
| APP-FILES-07 | No folder yet | Open Files in a workspace with no folder → empty state explains why → Choose folder → tree loads | docs/CONTRACT.md § 3.12 (no-folder reason) | `browse.html` |

## App: Terminal

Real shells with tabs, split panes and profiles.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-TERM-01 | Open a terminal | Open Terminal → shell starts in workspace folder → prompt | apps/terminal/src/App.tsx | `browse.html` |
| APP-TERM-02 | Tabs and split panes | New tab (+) or split → drag divider → close pane | apps/terminal/src/layout.ts | `browse.html` |
| APP-TERM-03 | Profiles | Manage profiles → command, folder, env, colour scheme → New terminal uses profile | apps/terminal/src/ProfileDialog.tsx, apps/terminal/src/profiles.ts | `browse.html` |
| APP-TERM-04 | Snippets | Open snippets → search → insert or run → placeholders asked first → add or delete | apps/terminal/src/SnippetPicker.tsx | `browse.html` |
| APP-TERM-05 | Find in output | Press ⌘F in a terminal → find bar opens over scrollback → type → next and previous match → Esc closes | apps/terminal/src/FindBar.tsx | `browse.html` |
| APP-TERM-06 | Command history | History picker → search commands → rerun | apps/terminal/src/HistoryPicker.tsx, apps/terminal/src/history.ts | `browse.html` |
| APP-TERM-07 | Shell integration | Shell integration emits prompt marks (OSC 133) and folder (OSC 7) → output shows path:line links → click a link → file opens in Editor at line | apps/terminal/src/shellint.ts | `browse.html` |
| APP-TERM-08 | Sessions keep running | Close the view → sessions continue → sidebar lists sessions → reopen reattaches | apps/terminal manifest, apps/terminal/src/sessions.ts | `browse.html` |
| APP-TERM-09 | Hand a selection to the Agent | Select output → Ask Agent → panel opens with prefilled prompt | apps/terminal manifest description (hand a selection to the agent), same pattern as apps/editor/src/ask.ts | `browse.html` |
| APP-TERM-10 | Shell ended alert | Shell exits → top-bar alert with exit code → Open or dismiss | apps/terminal manifest topbar.activities | `browse.html` |
| APP-TERM-11 | Font size and family | Press ⌘+ ⌘− ⌘0 (Ctrl+Shift on others) or open settings → pick font and size → terminals restyle live → reset | apps/terminal manifest settings | `browse.html` |
| APP-TERM-12 | Drop files to paste paths | Drag a file from Finder → drop on terminal → path is pasted at the prompt → edit or run | apps/terminal/src/drop.ts, apps/terminal/src/paste.ts (Labs `labsTermDrop`, off by default) | `browse.html` |

## App: Editor

A small code editor for the workspace folder.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-EDIT-01 | Open a workspace folder | Open Editor → tree → click file → tab | apps/editor/src/App.tsx, apps/editor/src/Tree.tsx | `browse.html` |
| APP-EDIT-02 | Quick open | ⌘P → fuzzy file name → Enter | apps/editor/src/QuickOpen.tsx, apps/editor/src/fuzzy.ts | `browse.html` |
| APP-EDIT-03 | Find in files | ⌘⇧F → search workspace → results → click line | apps/editor/src/FindInFiles.tsx | `browse.html` |
| APP-EDIT-04 | Edit and save | Type → dirty dot → ⌘S writes → context change keeps dirty tabs | apps/editor/src/files.ts, editor.write.v1 | `browse.html` |
| APP-EDIT-05 | Recover unsaved drafts | Quit or crash with dirty buffers → relaunch → drafts restored by workspace and path | apps/editor/src/drafts.ts | `browse.html` |
| APP-EDIT-06 | Markdown preview | Open a .md file → press Preview toggle → rendered Markdown beside source → toggle off | apps/editor/src/markdown.ts | `browse.html` |
| APP-EDIT-07 | Diff | Open a changed file → choose Diff → compare with saved or git version → jump between hunks → close | apps/editor/src/DiffView.tsx, apps/editor/src/diff.ts | `browse.html` |
| APP-EDIT-08 | Explain, Review or Fix a selection | Select code → Explain, Review or Fix → Agent panel opens with prefilled prompt and code chip | apps/editor/src/ask.ts | `browse.html` |
| APP-EDIT-09 | Review a change the agent proposed | Agent proposes edit → Editor opens read-only review → Approve or Deny in Agent | apps/editor/src/ReviewPanel.tsx | `browse.html` |
| APP-EDIT-10 | Open file from another app | Another app sends open.url (file) or "Edit as a draft" → Mini opens Editor → file or draft loads → edit and save | apps/editor manifest intents | `browse.html` |
| APP-EDIT-11 | Language packs | Open Library → install a language pack (Java, TypeScript, Rust, Python) → review → open a matching file → diagnostics, completion and build tasks appear | new (docs/research/ide-language-packs.md, DECISIONS D1) | `browse.html` |

## App: Vault

Secrets, 2FA codes and metadata.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-VAULT-01 | Add an item | Vault → New item (login, card, note, API key) → fields → Save (sealed) | apps/vault/src/main.tsx, Settings › Vault | `browse.html` |
| APP-VAULT-02 | View and copy a secret | Select item → Reveal needs unlock → Copy clears clipboard after delay | ui/shell/src/pages/settings/Vault.tsx, ui/shell/src/pages/settings/vaultLogic.ts | `browse.html` |
| APP-VAULT-03 | Live 2FA codes | Item with TOTP → code and countdown ring → copy | apps/vault manifest description | `browse.html` |
| APP-VAULT-04 | Generate a password | New login → Generate → length and types → insert | PARITY PW (generator) | `browse.html` |
| APP-VAULT-05 | Per-item agent rule | Item → Agent access: ask, allow or never → agent login tool follows | PARITY B16 | `browse.html` |
| APP-VAULT-06 | Vault unreachable | Open Vault → host cannot reach it → plain message names the problem → Try again → items load | ui/shell/src/pages/settings/Vault.tsx ("Mini cannot reach the vault") | `browse.html` |
| APP-VAULT-07 | Export vault | Export → passphrase → sealed file | PARITY PW export | `browse.html` |

## App: Remote

Touch Bar, control deck and phone remote.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| APP-REMOTE-01 | Touch Bar strip | Open Remote or dock it → app selector and Needs You on the left → live status and actions in the scrubber → controls on the right | apps/remote/src/ui/TouchBar.tsx | `browse.html` |
| APP-REMOTE-02 | Follow the active app | Follow on → strip switches to the focused app's actions → choose an app to pin | remote.focus.v1, manifest setting followActiveByDefault | `browse.html` |
| APP-REMOTE-03 | Run a quick action | Tap an action → sheet from JSON schema (one row in strip) → destructive or external asks confirm → runs | apps/remote/src/ui/ActionSheet.tsx | `browse.html` |
| APP-REMOTE-04 | Control Deck | Open Control Deck → switch app and views → read Needs You → read live status → run actions → change options and top bar | apps/remote/src/ui/Deck.tsx | `browse.html` |
| APP-REMOTE-05 | Answer Needs You | Open Needs You → read request or question → Approve, Deny or answer → row clears on desktop too | apps/remote/src/ui/Requests.tsx | `browse.html` |
| APP-REMOTE-06 | Top bar from Remote | Open top bar tab → see live activities and status items → press an activity button → flip Do Not Disturb, Presenting or Agent mode | apps/remote/src/ui/Topbar.tsx | `browse.html` |
| APP-REMOTE-07 | Pair a phone | Remote → Pair → choose portal or direct link → QR code, link and code → scan → phone connects → listed | apps/remote/src/ui/PairingModal.tsx, ui/shell/src/pages/relay/Pairing.tsx | `browse.html` |
| APP-REMOTE-08 | Phone remote | Open link on phone → status bar, tab, Touch Bar strip at thumb reach, tab bar → act on desktop | apps/remote/src/ui/Mobile.tsx | `browse.html` |
| APP-REMOTE-09 | Unpaired or revoked phone | Open link without token → type the code shown in Mini → paired | apps/remote/src/ui/PairEntry.tsx | `browse.html` |
| APP-REMOTE-10 | Revoke a phone or stop sharing | Open Pairing modal → rotate code or stop sharing → revoke a paired phone → phone returns to code entry | apps/remote/src/ui/PairingModal.tsx | `browse.html` |
| APP-REMOTE-11 | Follow live output and send a prompt | Live output → send a prompt from phone → desktop shows chat (per-device setting) | apps/remote/src/ui/LiveOutput.tsx | `browse.html` |

## Library, launcher, install, updates, consent and add-ons

Where apps come from and how they get on a computer, with consent at every step.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| LIB-01 | Browse the Library | Open Library → tabs Apps, Installed, Updates → chips by kind (apps, add-ons, themes, engines, widgets) and scope → search → cards | ui/shell/src/pages/library/index.tsx, ui/shell/src/pages/library/logic.ts | `portal.html` |
| LIB-02 | App detail | Click a card → sheet opens → read description, publisher, screenshots → read slots and permissions in plain sentences → check versions → Install | ui/shell/src/pages/library/AppDetail.tsx, ui/shell/src/pages/library/Screenshots.tsx | `portal.html` |
| LIB-03 | Install an app | Install → pick scope (just me, workspace, project, org if allowed) → permission review lists capabilities and what the person will be asked → Confirm → progress → installed | ui/shell/src/pages/library/InstallFlow.tsx, ui/shell/src/state/installReviews.ts | `portal.html` |
| LIB-04 | Permission and capability consent | Review lists capabilities (files, process, network, vault, microphone, top-bar alerts) → Accept or Cancel → later each risky action asks as a request → revoke in app settings | ui/shell/src/pages/common/capabilities.ts, docs/CONTRACT.md § 3 | `portal.html` |
| LIB-05 | Install from a file | Library or Developer → Install from file → choose .minipkg or drop it → same review → install | ui/shell/src/pages/library/FileDialog.tsx, ui/shell/src/pages/library/drop.ts | `portal.html` |
| LIB-06 | Install started elsewhere (CLI) | `mini app install file.minipkg` in a terminal → review dialog appears in Mini (IncomingReview) → confirm answers the terminal | ui/shell/src/frame/IncomingReview.tsx | `portal.html` |
| LIB-07 | Updates tab | Updates · n → each app with new version and added permissions marked → Update all or one | ui/shell/src/pages/library/index.tsx, ui/shell/src/state/updatesModel.ts | `portal.html` |
| LIB-08 | One-click update | Update icon on sidebar entry, launcher tile or Library card → hover "Update available - click to update" → click → updates; failed shows error chip | ui/shell/src/frame/UpdateButton.tsx, DECISIONS D28 | `portal.html` |
| LIB-09 | Update that adds permissions | Update needs more → review shows added lines marked → Accept or Keep current → nothing installs until accepted | ui/shell/src/frame/UpdateReview.tsx | `portal.html` |
| LIB-10 | Probation and rollback | New version runs 24 h on probation → fails → rolls back to previous → notice in Library | docs/design/app-distribution.md § 5 | `portal.html` |
| LIB-11 | Installed app settings | Installed → app → settings page: grants with Revoke, settings form from manifest, exported actions, data, uninstall | ui/shell/src/pages/library/AppSettings.tsx | `portal.html` |
| LIB-12 | Uninstall an app | App settings → Uninstall → what is removed vs kept (data choice) → confirm → entry leaves sidebar | ui/shell/src/pages/library/AppSettings.tsx, docs/data-retention | `portal.html` |
| LIB-13 | Enable or disable an app | Toggle off → app stops, widgets paused → toggle on | ui/shell/src/pages/library/index.tsx | `portal.html` |
| LIB-14 | Add-ons (plugins) | Chip Add-ons → add-on contributes panel, toolbar item, renderer or theme into host app slots → install → shows in host app's add-on settings | docs/design/app-kinds.md § 4, DECISIONS D24-D25 | `portal.html` |
| LIB-15 | Add-on performance warning | Three or more add-on frames mount → warning appears in host app's add-on settings and Library → follow link to System Monitor → disable one add-on | DECISIONS D32 | `portal.html` |
| LIB-16 | Theme pack from the Library | Library → Themes → install Dusk or another pack → choose in Settings › Appearance › Theme pack | apps/theme-dusk, ui/shell/src/pages/settings/ThemePacks.tsx | `portal.html` |
| LIB-17 | App launcher | Open Launcher → grid of apps → click to open or ⌘1–9 → hover shows update icon | ui/shell/src/frame/Launcher.tsx, ui/shell/src/state/launcherModel.ts | `portal.html` |
| LIB-18 | Arrange the launcher | Arrange → drag tiles to targets (favourites, sidebar, folder) → Done → keyboard move supported | ui/shell/src/frame/launcher/ArrangeBar.tsx, ui/shell/src/frame/launcher/DropTargets.tsx, ui/shell/src/state/launcherArrange.ts | `portal.html` |
| LIB-19 | Intent chooser ("Send to…") | App sends share/open intent → chooser lists handlers (icon, app, title) → ↑↓ ↵ or ⌘1–9 → Always use this → toast offers Change | ui/shell/src/frame/IntentChooser.tsx, ui/shell/src/state/intents.ts | `portal.html` |
| LIB-20 | Widget Gallery | Open gallery → every widget of installed and Library apps with previews → Add to sidebar, Dashboard, top bar, menu bar, or (admin) team layout → style (glass, flat) | ui/shell/src/pages/widgets/Gallery.tsx, ui/shell/src/state/widgetsModel.ts | `portal.html` |
| LIB-21 | Suggested widgets shelf | Shelf in gallery or Dashboard → card with reason → Add or Not now or Don't suggest | ui/shell/src/pages/widgets/Suggested.tsx | `portal.html` |
| LIB-22 | Widget cost and paused widget | Widget slowed or paused → state line on tile → Settings › Diagnostics › Widgets shows cost → Resume | ui/shell/src/pages/settings/WidgetCosts.tsx | `portal.html` |
| LIB-23 | App blocked by an admin or yanked | Org or owner blocks a listing or version → Library card shows Blocked with who → installed copy stops or rolls back | docs/PORTAL_API.md (listing block), DECISIONS D35 | `portal.html` |
| LIB-24 | Catalog sources | Embedded catalog, org portal catalog and (later) CDN source merged → duplicates collapsed → source shown on card | ui/shell/src/state/appList.ts, docs/design/app-distribution.md | `portal.html` |
| LIB-25 | Download an app from the CDN | Install non-seed app (all except Agent, Browser, Notes) → verified signed download → install | new (docs/design/app-distribution.md, DECISIONS D34-D35) | `portal.html` |
| LIB-26 | App icon kinds and surfaces | Right-click sidebar app icon → Surfaces picker → turn on status item, sidebar footer item or settings page → surface appears → turn off | ui/shell/src/frame/AppSurfaceMenu.tsx, ui/shell/src/pages/common/SurfacePicker.tsx | `portal.html` |
| LIB-27 | Offline Library | No portal or network → embedded catalog still lists seed apps → remote sources show offline note | ui/shell/src/pages/library/index.tsx | `portal.html` |

## Building and publishing apps

From blueprint to approved listing.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| BLD-01 | Start from a blueprint | Open Builder → pick blueprint (app, add-on, theme, widget) → name → working app in preview | apps/builder/src/core/blueprints.ts, apps/builder/src/ui/App.tsx | `portal.html` |
| BLD-02 | Tick what it may use | Capabilities checklist → each shows exactly what a person will be asked → least-privilege hints | apps/builder/src/ui/Inspector.tsx, apps/builder/src/core/capabilities.ts | `portal.html` |
| BLD-03 | Describe it and review the draft | Compose → write what you want → agent drafts files → review draft bar → Accept or discard | apps/builder/src/ui/Compose.tsx, apps/builder/src/ui/DraftBar.tsx, apps/builder/src/core/generate.ts | `portal.html` |
| BLD-04 | Edit code beside a live preview | Code editor + preview pane → save → hot reload → widget tile preview | apps/builder/src/ui/CodeEditor.tsx, apps/builder/src/ui/PreviewPane.tsx, apps/builder/src/ui/usePreview.ts | `portal.html` |
| BLD-05 | Design the widget tile | Widget tab → pick data action, face, size → tile preview as Dashboard draws it | apps/builder/src/ui/WidgetTile.tsx, apps/builder/src/core/widget.ts | `portal.html` |
| BLD-06 | Visual studio | Visual tab → arrange UI visually → generated code | apps/builder/src/ui/VisualStudio.tsx, apps/builder/src/core/visual.ts | `portal.html` |
| BLD-07 | Problems and readiness | Open Problems → rows say what is wrong in words → press a safe repair → open Readiness → read score and least-privilege checks → fix remaining items | apps/builder/src/ui/Problems.tsx, apps/builder/src/ui/Readiness.tsx | `portal.html` |
| BLD-08 | Simulate a bot | Bot simulator → send sample events → see actions | apps/builder/src/ui/BotSimulator.tsx | `portal.html` |
| BLD-09 | Ship: export a folder or download | Ship → write folder via host.fs (or download zip if not possible) → build and pack instructions | apps/builder/src/ui/Ship.tsx, apps/builder/src/core/zip.ts | `portal.html` |
| BLD-10 | Install locally to try | Ship → Install on this computer → review → try with real data | apps/builder/src/core/installedRuntime.ts | `portal.html` |
| BLD-11 | Link a dev app (hot reload) | Developer › Link a dev app → path → app reloads on change | ui/shell/src/pages/settings/Developer.tsx, POST /api/v1/dev/link | `portal.html` |
| BLD-12 | Scaffold and pack from the terminal | node tools/create-app.mjs name → build → node tools/pack-apps.mjs → .minipkg | docs/APPS.md (mini app new/pack not implemented) | `portal.html` |
| BLD-13 | Publish | Library › Publish → pick portal account and scope (user, project, workspace, org, public) → dialog says who must approve → submit → status Pending | ui/shell/src/pages/library/PublishDialog.tsx, ui/shell/src/pages/library/publish.ts | `portal.html` |
| BLD-14 | Follow a submission | My listings → Pending, Approved, Rejected, Withdrawn → reason on reject → Withdraw or resubmit | docs/PORTAL_API.md (/listings/{id}/withdraw) | `portal.html` |
| BLD-15 | Approve or reject a submission | Project manager or workspace/org admin → Portal › Approvals → read scan results, permissions, diff from previous → Approve or Reject with reason | apps/portal apps/portal/src/sections/Approvals.tsx, docs/PORTAL_API.md (/listings/{id}/decide) | `portal.html` |
| BLD-16 | Self-approve rule | Workspace admin submits own app → can approve unless org sharing.selfApprove is off → blocked note | DECISIONS D32 | `portal.html` |
| BLD-17 | Team workshop | Workshop → author a team app from template → run on fixture data → submit frozen draft → maintainers review → everyone on project sees catalog | apps/builder/src/ui/Workshop.tsx, apps/builder/src/core/workshop.ts | `portal.html` |
| BLD-18 | Staged rollout to pilot workspaces | Admin releases new app version to pilot workspaces → each reports it works → gate opens → rest of org gets it | docs/design/staged-rollout.md, /orgs/{org}/rollouts | `portal.html` |
| BLD-19 | Author a theme pack | Appearance → Add theme.json (or save existing as file) → checks list every reason on failure → pack selectable | ui/shell/src/pages/settings/ThemePacks.tsx, ui/shell/src/state/themePack.ts | `portal.html` |
| BLD-20 | Builder visual launch dialog | Palette or Builder → Open visual Builder → dialog launches it or reviews a package it prepared → confirm → opens in pane | ui/shell/src/frame/BuilderDialog.tsx | `portal.html` |
| BLD-21 | Import a signed private catalog | Operator opens Server → Import signed bundle → verify signature and contents → confirm → org catalog fills offline | docs/PORTAL_API.md § Private catalog (Prompt 48) | `portal.html` |

## Organisation Portal: members and admins

The Portal app. Member sections first, admin sections after.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| PTL-01 | Portal home | Open Portal → Home: organisation summary, what needs me, approvals widget → jump to a section | apps/portal/src/sections/Home.tsx, apps/vault/src/widgets.ts | `portal.html` |
| PTL-02 | Messages: channels and DMs | Messages → list (kind filter, search, unread) → open thread → paged history, live messages, sends that wait offline → mention | apps/portal/src/sections/Messages.tsx, apps/portal/src/messages.ts | `portal.html` |
| PTL-03 | Mail and messages outside the org | Compose to someone outside → federation message through portals → delivery status | apps/portal/src/sections/FederationSettings.tsx, docs/PORTAL_API.md § Federation | `portal.html` |
| PTL-04 | Projects hub | Projects → every project with progress, overdue and own share → open sheet or board | apps/portal/src/sections/Projects.tsx | `portal.html` |
| PTL-05 | Project sheet | Open project → overview, open tasks, members, check-ins, milestones → header editor for managers | apps/portal/src/sections/ProjectSheet.tsx | `portal.html` |
| PTL-06 | Project home | Open a project → Home tab → read what team works on → read what needs me → open evidence (board, notes, packets) | apps/portal/src/sections/ProjectHome.tsx | `portal.html` |
| PTL-07 | Roadmap | Projects → Roadmap → calendar by target date with milestones and health in words → agenda under 640 px | apps/portal/src/sections/Roadmap.tsx | `portal.html` |
| PTL-08 | Search this project | Project sheet → Search tab → tasks, notes, packets → every hit says where from | apps/portal/src/sections/ProjectSearch.tsx | `portal.html` |
| PTL-09 | Shared snapshots and team skills | Shared → what teammates shared; skills the org gives members' agents → pin or open | apps/portal/src/sections/Shared.tsx | `portal.html` |
| PTL-10 | Organisation knowledge | Knowledge → repo status → read entries (access by ACCESS files) → Refresh | apps/portal/src/sections/Knowledge.tsx, docs/PORTAL_API.md § Organisation knowledge | `portal.html` |
| PTL-11 | Release readiness records | Releases → record with items → sign-offs show version and hash seen → decision (read-only record) | apps/portal/src/sections/Releases.tsx | `portal.html` |
| PTL-12 | People: list, chart, network | People → list, org chart or network (people orbs, bots tiles, reporting lines) → search → person sheet | apps/portal/src/sections/People.tsx, apps/portal/src/sections/OrgChart.tsx, apps/portal/src/sections/Network.tsx | `portal.html` |
| PTL-13 | Person sheet | Open person → title, manager, reports, teams → admin edits title and manager (loop refused in plain words); anyone sets own title | apps/portal/src/sections/PersonSheet.tsx | `portal.html` |
| PTL-14 | Network canvas | Pan, zoom, focus node → docked panel for bot or person → admin drags a person onto another to change manager | apps/portal/src/sections/Network.tsx, apps/portal/src/sections/NetworkPanel.tsx | `portal.html` |
| PTL-15 | Workspaces (member) | Workspaces → mine and available → open or request access | apps/portal/src/sections/Workspaces.tsx | `portal.html` |
| PTL-16 | Team bots | Team bots → shared bots, owners, who can use → use or request | apps/portal/src/sections/TeamBots.tsx, apps/portal/src/sections/BotSharing.tsx | `portal.html` |
| PTL-17 | Shared compute | Compute → submit a job to pool → status, share, cancel own team's job | apps/portal/src/sections/Compute.tsx | `portal.html` |
| PTL-18 | My requests | Open My requests → list of what I asked (access, listings, device) → read status and decider → withdraw or follow up | apps/portal/src/sections/MyRequests.tsx | `portal.html` |
| PTL-19 | Control room | Control room → shared agent runs, their state, needs → open or stop | apps/portal/src/sections/ControlRoom.tsx | `portal.html` |
| PTL-20 | Blocked job escalation | Open a blocked job → read why it is blocked → see who the escalation went to → read acknowledgement both teams see | apps/portal/src/sections/BlockedEscalation.tsx | `portal.html` |
| PTL-21 | Document reviews | Project → Document reviews → each review, notes with where they stand in latest revision → Open in Reader (or text fallback) | apps/portal/src/sections/DocumentReviews.tsx | `portal.html` |
| PTL-22 | Partner review (pilot) | Origin previews who receives a snapshot and what leaves → share → partner reviews → revoke | apps/portal/src/sections/PartnerReview.tsx, docs/design/partner-review.md | `portal.html` |
| PTL-23 | Removed from a project | Open a project I lost → notice says who removed me and when → request access again or dismiss → list no longer shows it | apps/portal/src/sections/AccessNotices.tsx | `portal.html` |
| PTL-24 | Admin overview | Open Admin › Overview → read members, apps, devices counts → read pending approvals and health → jump to a section | apps/portal/src/sections/Overview.tsx | `portal.html` |
| PTL-25 | Invite members | Members → Invite (email, role, workspace) → link or mail → pending list → resend or revoke | apps/portal/src/sections/Members.tsx, /orgs/{org}/invites | `portal.html` |
| PTL-26 | Change a role or remove a member | Members → row → role change (owner rules enforced; last owner cannot be demoted) → confirm | apps/portal/src/sections/Members.tsx, docs/PORTAL_API.md § Roles | `portal.html` |
| PTL-27 | Offboard a member | Offboarding → pick person → preview what moves (bots, tasks, access) → confirm → access ends | apps/portal/src/sections/Offboarding.tsx | `portal.html` |
| PTL-28 | Groups and roles | Groups → permission matrix per role (owner, admin, approver, developer, member, guest) → IdP groups map to workspace roles → preview who loses access → apply | apps/portal/src/sections/Groups.tsx, apps/portal/src/sections/IdentityGroups.tsx, apps/portal/src/perms.ts | `portal.html` |
| PTL-29 | Create workspace or project | Admin › Workspaces & projects → New → name/slug dialog → add members with roles | apps/portal/src/sections/Workspaces.tsx, apps/portal/src/sections/dialogs.tsx | `portal.html` |
| PTL-30 | Project access change | Project access → who can use and why → change previewed (lost, kept, left behind) → confirm → verified | apps/portal/src/sections/ProjectAccess.tsx | `portal.html` |
| PTL-31 | Move a project to another portal | Export dialog previews what travels and stays → bundle → import on target | apps/portal/src/sections/ProjectMove.tsx | `portal.html` |
| PTL-32 | Policies | Policies → area (browser, agent, devices, background, sharing, dashboard…) → edit → preview → impact on members → publish | apps/portal/src/sections/Policies.tsx, apps/portal/src/sections/PolicyImpact.tsx, crates/mini-portal/src/policy_preview.rs | `portal.html` |
| PTL-33 | App settings (org) | App settings → each app's orgSettings → set org-wide → override per workspace or project → "Reset to inherited" | apps/portal/src/sections/AppSettings.tsx | `portal.html` |
| PTL-34 | Team board config | App settings or board settings → fields, columns, template → saved at chosen level | apps/teamboard orgSettings, apps/teamboard/src/BoardSettings.tsx | `portal.html` |
| PTL-35 | AI Gateway and budgets | Gateway → providers, budgets by team → decision log, run reconciliation → members see own spend | apps/portal/src/sections/Gateway.tsx, apps/portal/src/sections/GatewayRequests.tsx | `portal.html` |
| PTL-36 | Catalog admin | Catalog → org listings → block, unblock, template defaults (required vs suggested) → publish template | apps/portal/src/sections/Catalog.tsx | `portal.html` |
| PTL-37 | Approvals queue | Approvals → pending listings, agent requests, devices, joint runs → open → Approve or Reject with reason | apps/portal/src/sections/Approvals.tsx, /listings/pending | `portal.html` |
| PTL-38 | Device approval | Devices → pending devices → Approve or Revoke → audit entry | apps/portal/src/sections/Devices.tsx | `portal.html` |
| PTL-39 | Audit log | Audit → filter by actor, area, time → open event → Export CSV | apps/portal/src/sections/Audit.tsx, /orgs/{org}/audit.csv | `portal.html` |
| PTL-40 | Organisation settings: SSO and SIEM | Organisation → SSO (OIDC) setup → SIEM webhook with test delivery and delivery log | apps/portal/src/sections/Organisation.tsx, apps/portal/src/sections/Governance.tsx | `portal.html` |
| PTL-41 | Federation settings | Organisation → Federation → peers, signed delivery, policy → test | apps/portal/src/sections/FederationSettings.tsx | `portal.html` |
| PTL-42 | Access reviews | Start review of who can reach org or workspace → keep or remove per person with reason → close → portal carries out removals | apps/portal/src/sections/AccessReviews.tsx | `portal.html` |
| PTL-43 | Joint runs across teams | Joint runs → propose to another team → both approve → attempts → reconcile or cancel | apps/portal/src/sections/JointRuns.tsx | `portal.html` |
| PTL-44 | Portal operator server page | Operator opens Server → list organisations and stats → export health → block a package version everywhere with confirm | apps/portal/src/sections/Server.tsx, /admin/health | `portal.html` |
| PTL-45 | Portal island view | Portal publishes an island view → count of pending approvals shows in top bar → click → opens Approvals | apps/portal/src/Island.tsx | `portal.html` |
| PTL-46 | Portal on a narrow pane | Narrow the Portal pane under 640 px → section list becomes drill-down → open a section → roadmap becomes agenda → back button | docs/design/portal-collaboration-and-pm.md § 4 | `portal.html` |
| PTL-47 | Workspace kit admin | Admin publishes workspace as kit → versions → members adopt updates | docs/PORTAL_API.md § Workspace kits | `portal.html` |
| PTL-48 | Live updates in the Portal | Org event arrives (SSE or poll) → affected list refreshes without reload → "updated just now" indicator | apps/portal/src/live.ts, apps/portal/src/live-refresh.ts | `portal.html` |
| PTL-49 | Edit the org template | Admin › Catalog → Template → mark each app required or suggested → preview what new members get → save → applies to the next joiner | docs/PORTAL_API.md (/orgs/{org}/templates), docs/ARCHITECTURE.md § Portal | `portal.html` |
| PTL-50 | Org knowledge repository setup | Admin → Knowledge → connect git repository (https, ssh, local) → ssh key file name → status shows skipped files and faults → Refresh | apps/portal/src/sections/Knowledge.tsx, DECISIONS D42-D51 | `portal.html` |

## Settings: general, appearance, quick style, privacy and system

Eight groups: Appearance, General, Notifications, Voice, Agent, Workspace, Privacy and security, System.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| SET-01 | Open Settings and search | Open Settings (⌘,) → group list with search field → type → hits with matched rows → pick scrolls and highlights | ui/shell/src/pages/settings/index.tsx, ui/shell/src/pages/settings/search.ts | `settings.html` |
| SET-02 | General: start page, layout mode, my layout | General → Start page, Layout mode (shell or single-surface), My layout → saved | ui/shell/src/pages/settings/General.tsx | `settings.html` |
| SET-03 | Quicklinks | General → Quicklinks → rows name and URL with {query} → saved when valid → used in ⌘K | ui/shell/src/pages/settings/Quicklinks.tsx | `settings.html` |
| SET-04 | Hyper key and shortcuts | Settings → Shortcuts → record global chords (palette, voice) → Hyper key supported → conflicts shown | new (docs/research/hyper-key.md, DECISIONS D5) | `settings.html` |
| SET-05 | Keyboard shortcuts sheet | Press ⌘/ or Help → shortcut sheet opens → groups from the key table (Layout, Palette, Panes) → find a binding → close | ui/shell/src/frame/commands.ts, quick-style docs/design/quick-style/DESIGN.md (Shortcuts sheet) | `settings.html` |
| SET-06 | Appearance: theme and accent | Appearance → Theme (light, dark, system, packs) and Accent color → live | ui/shell/src/pages/settings/Appearance.tsx | `settings.html` |
| SET-07 | Density and text size | Appearance → Density and Text size → whole UI rescales | ui/shell/src/pages/settings/Appearance.tsx, ui/shell/src/state/appearance.ts | `settings.html` |
| SET-08 | Sidebar appearance | Open Appearance → Sidebar layout → color and transparency → hover reveal → detached window sidebar → preview live | ui/shell/src/pages/settings/Appearance.tsx, ui/shell/src/state/sidebarTint.ts | `settings.html` |
| SET-09 | Top bar and island appearance | Open Appearance → Top bar options → Top-bar island options → toggle entries and voice button → band updates live | ui/shell/src/pages/settings/Appearance.tsx | `settings.html` |
| SET-10 | Look: Classic, Dusk or Glass | Appearance → Look → Classic (default), Dusk or Glass → Glass previews what this machine really gets and fogs when contrast would fail | ui/shell/src/pages/settings/LiquidGlass.tsx (glass finished in design, branch wip) | `settings.html` |
| SET-11 | Theme packs | Appearance → Theme pack row → choose, add theme.json, save as file, remove | ui/shell/src/pages/settings/ThemePacks.tsx | `settings.html` |
| SET-12 | Per-app looks | Appearance → Per-app looks → apps with own accent or contrast → Reset or Reset all; missing app listed as not installed | ui/shell/src/pages/settings/AppLooks.tsx | `settings.html` |
| SET-13 | Quick Style panel | ⌘⇧L → glass HUD under top band: Looks, theme, accent, density, text size, motion, switches, sidebar, arrangement, saved layouts → Esc closes | ui/shell/src/frame/QuickStyle.tsx, docs/design/quick-style/DESIGN.md | `settings.html` |
| SET-14 | Quick Style: this app | App focused → "This app" → own accent and Increase contrast → only that app's frames change → Reset | ui/shell/src/frame/ThisAppLook.tsx | `settings.html` |
| SET-15 | Quick Style: Auto rules | Auto section → add rule (time, app, workspace → Look) → "what Auto is doing now" line → edit in Settings › Appearance › Auto rules | ui/shell/src/frame/AutoLook.tsx, ui/shell/src/frame/AutoLookSettings.tsx | `settings.html` |
| SET-16 | Named Looks | Pick a Look bundle (theme, accent, density, sidebar, arrangement) → all apply → create own Look | ui/shell/src/state/looks.ts, ui/shell/src/state/quickStyle.ts | `settings.html` |
| SET-17 | Quick Style on a narrow window | Narrow the window → press ⌘⇧L → panel becomes a bottom sheet → change a control → Esc closes | ui/shell/src/frame/QuickStyle.tsx | `settings.html` |
| SET-18 | Notifications settings | Open Notifications → show on this computer → show details → follow Do Not Disturb → per-app switches → top-bar alerts per trigger | ui/shell/src/pages/settings/Notifications.tsx, ui/shell/src/pages/settings/TopbarAlerts.tsx | `settings.html` |
| SET-19 | Voice settings | Open Voice → pick input device → set listening and send-after-stop → pick speech engine and rate → toggle noise and echo handling → test | ui/shell/src/pages/settings/Voice.tsx | `settings.html` |
| SET-20 | Privacy and data: protection status | Privacy → status of sealing, what is sealed, who can receive private content → change allowed recipients | ui/shell/src/pages/settings/Privacy.tsx, ui/shell/src/pages/settings/privacyModel.ts | `settings.html` |
| SET-21 | Passphrase and recovery key | Privacy → Choose a passphrase → Make a new recovery key (old one stops working) → show, copy, download | ui/shell/src/pages/settings/Privacy.tsx | `settings.html` |
| SET-22 | Retention | Privacy → How long Mini keeps things (history, transcripts 30 d, audit 90 d) → change → applies | ui/shell/src/pages/settings/Privacy.tsx, DECISIONS D7-D10 | `settings.html` |
| SET-23 | Delete browsing data | Privacy → Delete browsing data → choose range and kinds → confirm "Delete all browsing history?" → done | ui/shell/src/pages/settings/Privacy.tsx, PARITY DC1-DC2 | `settings.html` |
| SET-24 | Export my data | Privacy → Export my data → passphrase or recovery key → file | ui/shell/src/pages/settings/Privacy.tsx | `settings.html` |
| SET-25 | Backup and restore | Privacy → Back up (sealed file) → later Restore (adds, never overwrites) | ui/shell/src/pages/settings/PrivacyBackup.tsx | `settings.html` |
| SET-26 | Auto-lock | Privacy → Lock now or Auto-lock after N minutes → lock screen appears | ui/shell/src/pages/settings/PrivacyLock.tsx | `settings.html` |
| SET-27 | Presenting mode and widget audience | Privacy → Presenting on → widgets and lock screen redact → choose what lock screen shows | ui/shell/src/pages/settings/PrivacyWidgets.tsx, ui/shell/src/state/audience.ts | `settings.html` |
| SET-28 | Running services and tasks | Running → background services and scheduled tasks → when they run → pause or stop | ui/shell/src/pages/settings/Running.tsx | `settings.html` |
| SET-29 | Diagnostics | Diagnostics → System Monitor page inside Settings (or install it) → Copy diagnostics; under More options, Record a slow moment saves 30 seconds of Mini's processor and memory use and window-opening times as one file for support | ui/shell/src/pages/settings/Diagnostics.tsx, ui/shell/src/pages/settings/SlowMomentRow.tsx | `settings.html` |
| SET-30 | Verbose logs and log folder | Diagnostics → Verbose logs for 24 hours (auto-off) → Reveal log folder → Copy last 200 lines | ui/shell/src/pages/settings/VerboseLogs.tsx, ui/shell/src/pages/settings/LogActions.tsx | `settings.html` |
| SET-31 | About and licences | About → version → Licences list (notices embedded) | ui/shell/src/pages/settings/About.tsx | `settings.html` |
| SET-32 | Developer mode | Developer → turn on developer mode (org may disallow) → Inspect Element enabled | ui/shell/src/pages/settings/Developer.tsx, ui/shell/src/state/developerModeLogic.ts | `settings.html` |
| SET-33 | Developer tools | Open Developer → Install from file → Link a dev app → read Installed versions → copy the terminal command for calling an action | ui/shell/src/pages/settings/Developer.tsx | `settings.html` |
| SET-34 | App settings of an app | Library › app › settings or Settings › app page surface → typed fields (enum, number, boolean, string, json) → saved | ui/shell/src/pages/library/AppSettings.tsx, ui/shell/src/pages/settings/SurfacePage.tsx | `settings.html` |
| SET-35 | Settings under org policy | Org locks a setting → control is disabled → label says "Set by your organisation" and who → open policy note → pick another setting | ui/shell/src/pages/settings/AgentAccess.tsx, ui/shell/src/state/audience.ts | `settings.html` |
| SET-37 | Settings on a phone-width window | Narrow window → group list becomes drill-down → back button | pages/settings/layout.browser.mjs | `settings.html` |
| SET-38 | Motion, transparency and contrast settings | Appearance → Motion (reduce), Reduce transparency, Increase contrast → UI swaps blur for opaque and animations for fades | ui/shell/src/pages/settings/Appearance.tsx, ui/shell/src/state/motion.ts | `settings.html` |
| SET-39 | Run Mini headless and open in a browser | `mini serve` → host on 127.0.0.1:7410 → open shell in any browser → apps use iframe webview fallback | README.md, docs/ARCHITECTURE.md | `settings.html` |
| SET-40 | Call an action from a terminal | `mini call notes.create.v1 {json}` (optionally --as-agent) → request may wait for approval in Mini → result printed | ui/shell/src/pages/settings/Developer.tsx, docs/ARCHITECTURE.md | `settings.html` |
| SET-41 | Read the log | `mini logs --tail N` or Settings › Diagnostics → secrets removed → send with a bug report | docs/dev/LOGS.md | `settings.html` |
| SET-42 | Try the demo org | `mini portal --seed-demo` prints Acme accounts once → Connect a portal → sign in as admin → switch Personal and Acme › Engineering › Mini 1.4 | README.md § Try the demo | `settings.html` |

## Sync, continuity, Relay and remote environments

Reaching Mini from other devices and moving between machines.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| SYN-01 | Mini Relay: choose a connection | Settings › Mini Relay → Choose your connection (tunnel, Cloudflare DNS) → test → Save | ui/shell/src/pages/relay/index.tsx, ui/shell/src/pages/relay/model.ts | `settings.html` |
| SYN-02 | Relay pairing with QR | Relay → Pair → QR, link and code appear → scan on phone → paired | ui/shell/src/pages/relay/Pairing.tsx, ui/shell/src/pages/relay/PairQr.tsx | `settings.html` |
| SYN-03 | Persistent link | Relay → Persistent link → one bookmark that keeps finding this computer (registry only holds ciphertext) | ui/shell/src/pages/relay/PersistentLink.tsx, docs/design/relay-landing-and-registry.md | `settings.html` |
| SYN-04 | Remembered devices | Devices list → reconnect without a new code → Forget a device | ui/shell/src/pages/relay/Devices.tsx | `settings.html` |
| SYN-05 | Relay sessions and diagnostics | Sessions list (who is connected) → Diagnostics → startup and availability | ui/shell/src/pages/relay/Sessions.tsx | `settings.html` |
| SYN-06 | Relay unavailable | Open Relay settings → relay is down → "Mini Relay is unavailable" with reason → Try again → status updates | ui/shell/src/pages/relay/index.tsx | `settings.html` |
| SYN-07 | Relay indicator | Top band shows relay chip (connected, sessions) → click → Relay settings open → manage sessions or devices | ui/shell/src/frame/RelayIndicator.tsx | `settings.html` |
| SYN-08 | Add a remote environment | Workspace switcher → Environment switcher → + Add environment… → name and address → pairing → listed with status | ui/shell/src/frame/EnvironmentMenu.tsx, ui/shell/src/state/environments.ts | `settings.html` |
| SYN-09 | Switch environment and bind a window | Pick remote → window shows environment badge → views run on that computer ("on <computer>") | ui/shell/src/frame/EnvironmentMenu.tsx | `settings.html` |
| SYN-10 | Remote environment offline or errors | Remote not connected → badge shows state; messages from other computer rendered as text only → Reconnect | ui/shell/src/state/environments.ts | `settings.html` |
| SYN-11 | Follow host apps from a relay session | Pair a phone or browser session → turn on follow host apps → desktop focuses another app → remote view switches with it | ui/shell/src/state/remoteSync.ts (relayFollowHostApps) | `settings.html` |
| SYN-12 | Personal sync across devices | Sign in to Mini account → choose what syncs (bookmarks, history, settings) → device keys → conflict handling | new (PARITY S3-S4, fixture-tested only) | `settings.html` |
| SYN-13 | Continue a task on another device | Phone → open Remote or paired host → see run and requests → send follow-up | apps/remote, docs/design/mobile-and-cross-platform.md | `settings.html` |
| SYN-14 | Pair a phone as a full host (mobile) | Desktop Settings › Devices shows QR → phone scans → Noise handshake → device grant, revocable | new (docs/design/mobile-and-cross-platform.md § 5.2) | `settings.html` |
| SYN-15 | Phone routes a capability to a paired desktop | Phone needs terminal → pane header "on <computer>" with link glyph → stream over paired channel | new (mobile § 5.2-5.3) | `settings.html` |
| SYN-16 | Org workspace runner | Org names a runner → phone in that workspace routes to it → audit entry | new (mobile § 5.2 point 4) | `settings.html` |
| SYN-17 | Hide, don't break on unsupported platform | Run Mini on a platform that lacks a capability → commands and sidebar entries are left out → remote-only views say "Terminal needs your Mac" → pair a computer | new (mobile § 5.3) | `settings.html` |
| SYN-18 | Phone shell: a room is the unit | Open Mini on a phone → home is the Rooms miniature → one pane at a time; swipe across a room's panes → four-cell card and Cairn stones are native sheets | new (mobile § 4) | `settings.html` |

## Updates of Mini itself and install

Installing, verifying and updating the Mini binary.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| UPD-01 | Download and verify an install | Release page → pick installer → verify SHA256SUMS and signature → open → macOS "unidentified developer" or Windows SmartScreen prompt → first launch | README.md § Install, docs/DISTRIBUTION.md | `settings.html` |
| UPD-02 | Command-line install and uninstall | Run version installer script → checksum → install → later `install.sh --uninstall` (data stays) | README.md, docs/RELEASING.md | `settings.html` |
| UPD-03 | Update Mini (manual today) | About shows version → release page offers new build → verify → install over old → relaunch restores session | docs/DISTRIBUTION.md (updates are manual) | `settings.html` |
| UPD-04 | In-app update of the binary | Update icon in top band → notes and size → Update → signed download verified → swap at quit → relaunch | new (PARITY R2 self-update missing; ui/shell/src/frame/UpdateButton.tsx is for apps) | `settings.html` |
| UPD-05 | Update available with org policy | Org pins a version or holds updates → update icon shows managed state → banner says "managed by your organisation" → no install offered | new (PORTAL policy areas) | `settings.html` |
| UPD-06 | Relaunch and restore after update | After update → Restored session strip → active pane focused → what's new note | ui/shell/src/frame/ResumeStrip.tsx | `settings.html` |
| UPD-07 | Data location and uninstall | About or Privacy → where data lives (profile folder, MINI_HOME) → uninstall keeps data → Delete data option | README.md, docs/data-retention | `settings.html` |

## Errors, offline, empty, crash, permission denied and policy-blocked states

Every place the product can fail or be empty. Each needs a designed state.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| STA-01 | Empty app or list | Open an app with no data → one sentence on what it is → one primary action (zero-empty-state rule) → no blank panes | docs/design/onboarding-and-tactile-craft.md § 2 | `settings.html` |
| STA-02 | Page failed to open | Navigation fails → card over page area says why (DNS, offline, certificate) → Try again, Open in another engine | apps/browser/src/ui/PageNotes.tsx | `settings.html` |
| STA-03 | Page crashed twice | Renderer crash → reload → crash again → "Try again" page with log tip | PARITY B22 | `settings.html` |
| STA-04 | Mini is offline | Network lost → quiet banner → local apps keep working → portal features show last sync time → retry on reconnect | ui/shell/src/pages/common/errors.ts | `settings.html` |
| STA-05 | Portal unreachable | Portal down → Portal app shows cached data with "Last updated" → Retry → org actions queue or disable | apps/portal/src/portal.ts | `settings.html` |
| STA-06 | Older portal lacks a feature | Portal answers 404 on a newer route → section says the portal is older → controls are not offered → link to admin docs | apps/portal/src/sections/Governance.tsx, apps/portal/src/sections/IdentityGroups.tsx | `settings.html` |
| STA-07 | Permission denied for an action | Action denied by rule, request denied or expired → plain message names who and what → "Ask again" or open the rule | ui/shell/src/pages/common/errors.ts, ui/shell/src/state/store.ts | `settings.html` |
| STA-08 | Blocked by org policy | Domain blocked, download blocked, app blocked, setting locked → message says "Your organisation blocks this" with policy area → no workaround offered | apps/browser/src/orgPolicy.ts | `settings.html` |
| STA-09 | Capability not granted | App calls a capability it was not granted → inline prompt in app frame → Allow in review or leave off | docs/CONTRACT.md § 4 | `settings.html` |
| STA-10 | Host unreachable | Shell cannot reach host → full-window "Mini cannot connect" → Restart host → Open logs → reconnect resumes | ui/shell/src/api/client.ts | `settings.html` |
| STA-11 | App crashed or failed to load | App frame errors → frame shows "This app stopped" → Reload → Open settings → Report with log | ui/shell/src/frame/AppFrame.tsx | `settings.html` |
| STA-12 | Crash recovery on relaunch | Unclean exit → relaunch → restored session strip and unsaved Editor drafts → crash diagnostics offered | ui/shell/src/frame/ResumeStrip.tsx, apps/editor/src/drafts.ts | `settings.html` |
| STA-13 | Page cannot be opened for this member (walkthrough) | Shared page needs a sign-in the follower lacks → page shows as a problem → follower never retries with others' credentials → ask presenter or skip | apps/browser/src/ui/Walkthrough.tsx | `settings.html` |
| STA-14 | Load failed with retry | Any data load fails → ErrorState with message → Retry → never an empty list drawn as "no items" | ui/shell/src/pages/common/ui.tsx (ErrorState) | `settings.html` |
| STA-15 | Request denied by user | Agent action denied → agent told → step marked denied in run and Activity | ui/shell/src/pages/requests/index.tsx | `settings.html` |
| STA-16 | Model not connected | Ask the agent with no provider → "No model connected" → detected runtimes listed inline → Connect → question sends | ui/shell/src/pages/settings/Models.tsx | `settings.html` |
| STA-17 | Storage full or write failed | Write fails (disk full, readonly) → note names path and reason → Retry or choose another folder | docs/CONTRACT.md § 8 Errors | `settings.html` |
| STA-18 | Rate limited | Portal returns 429 → message with wait time → auto retry | docs/PORTAL_API.md § Rate limiting | `settings.html` |
| STA-19 | Draft recovered | Write could not land (offline) → drafts kept → compare and recover panel | apps/notes/src/BriefPanel.tsx | `settings.html` |
| STA-20 | Wrong platform or engine unavailable | Open a feature the platform or engine lacks → "Needs X" state → offer install or pair → continue elsewhere | docs/design/mobile-and-cross-platform.md § 5 | `settings.html` |
| STA-21 | Sealed content while locked | Locked Mini → sealed reads refused → lock screen explains → unlock | ui/shell/src/frame/LockScreen.tsx | `settings.html` |

## Accessibility

Keyboard-only, screen reader, text size, reduced motion and transparency, contrast.

| ID | Flow | Steps (start → end) | Where it lives today | Hub page |
| --- | --- | --- | --- | --- |
| A11Y-01 | Keyboard-only through the shell | Tab and arrow keys through sidebar, panes, top band → visible focus ring ≥3:1 → shortcuts for focus pane, palette, quick style | DECISIONS D38 (NU1), ui/kit/src/tokens.css | `settings.html` |
| A11Y-02 | Screen reader announcements | State changes (toast, layout, restore, search count) → announced through a live region → pane header and landmarks are named → focus moves to the right place | ui/shell/src/state/announce.ts | `settings.html` |
| A11Y-03 | Text size | Appearance → Text size (and ⌘+/⌘−) → UI rescales in px helper → layouts stay usable | ui/shell/src/pages/settings/Appearance.tsx, ui/kit textPx | `settings.html` |
| A11Y-04 | Reduced motion | OS or Settings reduce motion → glides and animations become instant or fades → motion in orb and pulses stops | ui/shell/src/state/motion.ts | `settings.html` |
| A11Y-05 | Reduced transparency and increased contrast | Switch on → blur replaced by opaque materials → borders stronger | ui/shell/src/pages/settings/Appearance.tsx (Reduce transparency, Increase contrast) | `settings.html` |
| A11Y-06 | Forced colors | Turn on OS forced-colors → shell redraws with system colours → seams, selection and focus stay visible → no information lost | ui/shell/src/frame/continuity.ui.test.ts (forced-colors rules) | `settings.html` |
| A11Y-07 | Sidebar and layout by keyboard | Focus a sidebar row or divider → move with keys → resize with Shift+Arrows → each change announced → Esc cancels | ui/shell/src/frame/sidebarShortcut.ui.test.ts, magnetic §3 | `settings.html` |
| A11Y-08 | Combobox patterns | Open palette or settings search → input has combobox role → listbox follows → active option announced → Enter picks | ui/shell/src/frame/Palette.tsx | `settings.html` |
| A11Y-09 | Diff and reading without colour | Read a diff or status → lines say added or removed in words → status never colour only → works in greyscale | apps/agent/src/ui/DiffView.tsx | `settings.html` |
| A11Y-10 | Reader for screen readers | Open PDF with screen reader → Reflow view is an article with headings → tables keep structure → PDF pages offer text fallback | apps/reader/src/Reflow.tsx | `settings.html` |
| A11Y-11 | Hit targets and touch | Use touch density → targets meet size → no hover-only actions → long-press replaces right-click | docs/design/onboarding-and-tactile-craft.md § 3.4 | `settings.html` |
| A11Y-12 | Terminal scrollback for VoiceOver | Open Terminal with VoiceOver → focus scrollback → output is exposed as text → commands and results navigable | docs PARITY T3 | `settings.html` |
| A11Y-13 | Voice as an input alternative | Hold to talk instead of typing → words go to Agent → captions show on stage → spoken reply is optional | apps/voice | `settings.html` |

## Summary: flows per hub page

| Hub page | Flows | Areas it draws from |
| --- | ---: | --- |
| `shell.html` | 34 | SHL 34 |
| `sidebar.html` | 33 | TAB 33 |
| `start.html` | 46 | ACC 24, ONB 22 |
| `agent.html` | 79 | AGT 79 |
| `command.html` | 47 | SRC 21, VOI 15, NTF 11 |
| `browse.html` | 107 | BRW 34, APP-READER 13, ENG 12, APP-TERM 12, APP-EDIT 11, APP-REMOTE 11, APP-FILES 7, APP-VAULT 7 |
| `apps.html` | 91 | APP-TEAM 17, APP-DASH 13, APP-NOTES 12, APP-MOLD 8, APP-SCHED 7, APP-CAP 7, APP-CHECK 6, APP-FOCUS 6, APP-CANVAS 6, APP-SYSMON 5, APP-CREATE 4 |
| `portal.html` | 99 | PTL 50, LIB 27, BLD 21, NTF 1 |
| `settings.html` | 104 | SET 41, STA 21, SYN 18, A11Y 13, UPD 7, VOI 3, NTF 1 |
| **Total** | **640** | |

## Open questions where the repo is unclear

1. **Count.** The brief expected 150 to 260 flows. The repo supports 640, because every app, every Portal section and every error state is a flow. If the design team needs a smaller first pass, group by hub page and mock the flows tagged `new` and the first flow of each area first. Tell me and I will add a priority column.
2. **Sidebar page name.** The brief gives `sidebar` with no extension. It is used as written. Rename to `sidebar.html` here if that is the file.
3. **Import from other browsers (ONB-19, ONB-20).** Only Netscape-HTML bookmark import exists (`apps/browser/src/core/bookmarkImport.ts`). PARITY B13 and PW6 list Chrome, Brave, Edge, Arc, Vivaldi, Firefox and Safari profile import and password import as missing. Which browsers, and whether cookies and passwords are in scope for v1, is undecided.
4. **Per-site engine (ENG-07).** The repo has a default engine, a per-tab engine and an "ask before opening a tab in another engine" setting. A per-site rule is in the brief but not in the code or docs.
5. **Extensions (BRW-19).** PARITY B14 describes Chrome MV3 extensions in the original Mini. Nothing in `apps/browser` or the Chromium pack handles them. Decide whether to design the flow or mark it out of scope.
6. **Not built in the repo, only in the original Mini or the parity plan:** picture in picture (BRW-10), content blocking (BRW-20), lasso (BRW-22), passkey handoff (BRW-32), default-browser prompt (ONB-21), first-run hints (ONB-22), research mode (AGT-74), watchers (AGT-75), remote channels (AGT-76), computer use (AGT-77). They are listed so they get a mock if wanted.
7. **Sidebar concepts.** On Dec 3 Vinny chose Thread + Lens (E) and asked for something more unique. TAB-18 to TAB-21 (Rooms, Lanes, Journal, Tape) are explorations in `docs/design/sidebar-redesign/DESIGN.md`, with Rooms as the lead. The time ribbon (TAB-11) is only drawn in mocks, not built.
8. **Mini updating itself (UPD-04).** Updates are manual today (`docs/DISTRIBUTION.md`); PARITY R2 lists a signed self-update as missing. The in-app update flow and its org-policy variant (UPD-05) are open design.
9. **Mobile and tablet (SYN-14 to SYN-18).** `docs/design/mobile-and-cross-platform.md` is a spec with no iOS or Android host in the repo. The only phone surface that exists is the Remote app's phone view. Decide whether the design team mocks a full mobile shell or only the Remote companion. (`mobile.html` draws both and recommends the companion plus a tablet shell.)
10. **Hyper key and a Shortcuts page (SET-04).** `docs/research/hyper-key.md` is research. Voice has a shortcut recorder, and Quick Style mentions a shortcuts sheet, but there is no general Settings › Shortcuts page.
11. **Liquid Glass.** Parked on 2020-11-20 per `docs/design/liquid-glass-and-widget-themes.md`; Classic is the default and the glass group in Settings only appears when supported. Mock glass or not (SET-10)?
12. **Hub assignments that follow the brief but differ from where the code lives:** Quick Style and the layout of themes are in `settings.html` although Quick Style is shell chrome; the launcher, intent chooser and widget gallery are in `portal.html` with the Library; Reader, Files, Terminal, Editor, Vault and Remote are in `browse.html`; the Activity log is in `agent.html`; Voice and Island flows are in `command.html`.
13. **The `managed` onboarding step (ACC-04).** `onboarding/logic.ts` has an account step then a `managed` step for the organisation path. The repo does not say what the managed step shows beyond required and suggested apps and org policy; confirm the content.
14. **Sign-in.** There is no stand-alone sign-in screen. Sign-in happens in Settings › Accounts (portal email and password, OIDC exchange) and in the onboarding account step. A Mini account (OIDC for personal sync, PARITY S3) is not built.
15. **Guests and partners (ACC-24, PTL-22).** The guest role is described in the permissions matrix, but there is no dedicated guest experience. Partner review is a gated pilot.
16. **Dusk theme pack.** It changes the sidebar into a rail. How theme packs change shell layout, beyond colour, is not described in a doc; mock Dusk as a full alternative look under `settings.html`.
17. **Windows and Linux.** The repo builds for both. Only the title bar and tray differences are documented. Windows Snap Layouts and the Linux StatusNotifier tray are called out in DECISIONS D27 and D38; other differences are unspecified.
18. **Agent harness flows for Pi and Codex.** `docs/AGENT_HARNESSES.md` says Pi runs without tools and Codex asks only beyond its sandbox. The agent mock should show these as variants of AGT-57 and AGT-59; their own screens are not described.
