/* Generated from FLOWS.md. Do not edit by hand. */
window.MINI_FLOWS = [
{
"id": "ONB-01",
"area": "First launch and onboarding",
"name": "First run: pick where to start",
"steps": [
"Launch Mini on a fresh profile",
"first-run choice offers Browser, Editor or Agent",
"first button focused",
"pick one",
"app opens through the normal open path",
"Dashboard Setup checklist waits in the sidebar"
],
"where": "ui/shell/src/frame/FirstRunChoice.tsx, ui/shell/src/frame/firstRunPane.ui.test.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-02",
"area": "First launch and onboarding",
"name": "Welcome: choose a path",
"steps": [
"Welcome shows a three-card bento (For me, Join my organisation, Set up a team portal)",
"For me is the large lead card",
"pick a card",
"card expands in place",
"continue"
],
"where": "ui/shell/src/pages/onboarding/index.tsx, ui/shell/src/pages/onboarding/logic.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-03",
"area": "First launch and onboarding",
"name": "Quick start (express, under 15 s)",
"steps": [
"Welcome with For me selected",
"workspace name pre-filled \"Personal\"",
"press Quick start (or Enter)",
"workspace renamed, model auto-connected if one exists",
"done installs the starter pack",
"Open Dashboard"
],
"where": "docs/design/onboarding-and-tactile-craft.md § 1.2, ui/shell/src/pages/onboarding/logic.ts (EXPRESS)",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-04",
"area": "First launch and onboarding",
"name": "Customize setup (streamlined flow)",
"steps": [
"Welcome",
"Customize setup…",
"workspace",
"team",
"engine",
"apps",
"model",
"done (6 clicks)"
],
"where": "ui/shell/src/pages/onboarding/logic.ts, ui/shell/src/pages/onboarding/index.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-05",
"area": "First launch and onboarding",
"name": "Name the personal workspace",
"steps": [
"Workspace step",
"type a name (default Personal)",
"name shows live in the locked sidebar",
"continue"
],
"where": "ui/shell/src/pages/onboarding/index.tsx, ui/shell/src/state/setupDraft.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-06",
"area": "First launch and onboarding",
"name": "Team step: not now, join, or start a portal",
"steps": [
"Team step",
"choose Not now, Join an organisation or Start a portal",
"flow branches to account, managed or portal steps"
],
"where": "ui/shell/src/pages/onboarding/logic.ts (OPENING, FLOWS)",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-07",
"area": "First launch and onboarding",
"name": "Choose a browser engine at first run",
"steps": [
"Engine step",
"options Built-in, WebKit, Chromium (note \"intended for developers\")",
"pick",
"choice stored once",
"Chromium download starts in the background"
],
"where": "ui/shell/src/pages/onboarding/EngineStep.tsx, DECISIONS D22",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-08",
"area": "First launch and onboarding",
"name": "Choose starter apps",
"steps": [
"Apps step",
"defaults ticked",
"toggle apps",
"Done installs in batches of 3",
"rows move Waiting, Installing, Ready (or Needs your review, Skipped, Failed)",
"one combined review if needed"
],
"where": "ui/shell/src/pages/onboarding/index.tsx, docs/design/onboarding-and-tactile-craft.md § 1.4",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-09",
"area": "First launch and onboarding",
"name": "Connect a model at first run",
"steps": [
"Model step",
"Mini lists detected local runtimes and API keys in the environment",
"one-click Connect, add a key, or Skip",
"Agent can answer"
],
"where": "ui/shell/src/pages/onboarding/index.tsx, ui/shell/src/pages/settings/Models.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-10",
"area": "First launch and onboarding",
"name": "Done: first Mini",
"steps": [
"Done step",
"install progress with live count",
"recovery-key pill and Dashboard checklist mentioned",
"Open Dashboard",
"first view appears"
],
"where": "ui/shell/src/pages/onboarding/index.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-11",
"area": "First launch and onboarding",
"name": "Locked sidebar shows setup draft",
"steps": [
"During setup the sidebar is locked",
"pending apps listed with a download mark and the typed workspace name",
"rows turn real as installs finish",
"sidebar unlocks"
],
"where": "ui/shell/src/state/setupDraft.ts, ui/shell/src/frame/Sidebar.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-12",
"area": "First launch and onboarding",
"name": "Quit and resume setup",
"steps": [
"Quit mid-setup",
"relaunch",
"first run shows again at the saved step",
"nothing installed until done",
"finish"
],
"where": "ui/shell/src/pages/onboarding/logic.ts (parseProgress, PROGRESS_KEY)",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-13",
"area": "First launch and onboarding",
"name": "Save the recovery key (non-blocking)",
"steps": [
"Pill \"Save recovery key · recommended\" on done",
"dialog shows key",
"Copy or Download",
"acknowledge",
"pill disappears"
],
"where": "ui/shell/src/pages/onboarding/Recovery.tsx, ui/shell/src/pages/onboarding/recoveryModel.ts, DECISIONS D13",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-14",
"area": "First launch and onboarding",
"name": "Dashboard Setup checklist",
"steps": [
"Dashboard shows up to 5 items (recovery key, model, engine, invite team, try the agent)",
"click an item to its settings",
"item ticks from host state",
"finished items collapse",
"Dismiss hides it"
],
"where": "apps/dashboard/src/ui/Setup.tsx, apps/dashboard/src/core/setup.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-15",
"area": "First launch and onboarding",
"name": "Revisit the welcome tour",
"steps": [
"Settings › General › Welcome tour",
"Replay",
"tour runs again without reinstalling"
],
"where": "ui/shell/src/pages/settings/General.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-16",
"area": "First launch and onboarding",
"name": "Start a team portal in one click",
"steps": [
"Portal step",
"Start a portal on this Mac (local)",
"live status and setup code",
"account step in Create account mode",
"org created"
],
"where": "ui/shell/src/pages/onboarding/index.tsx (PortalHelp), design/onboarding §1.6",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-17",
"area": "First launch and onboarding",
"name": "Portal on a remote server",
"steps": [
"Portal step",
"\"Hosting on a remote server?\" disclosure",
"copy the mini portal command (or \"My portal is running elsewhere\")",
"enter its address",
"continue"
],
"where": "ui/shell/src/pages/onboarding/index.tsx, docs/PORTAL_API.md § First run: the operator setup code",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-18",
"area": "First launch and onboarding",
"name": "Import bookmarks from a file",
"steps": [
"Start page or bookmarks manager",
"Import",
"choose exported Netscape HTML (Safari, Chrome, Arc, Edge, Firefox)",
"preview folders",
"import",
"bookmarks appear"
],
"where": "apps/browser/src/core/bookmarkImport.ts, apps/browser/src/ui/Pages.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ONB-19",
"area": "First launch and onboarding",
"name": "Import from another browser profile",
"steps": [
"Offer on first run or Settings",
"pick Chrome, Brave, Edge, Arc, Vivaldi, Firefox or Safari",
"bookmarks and history unpack at once; cookies only for sites you pick",
"read-only preview",
"import; passwords stay sealed",
"summary of what moved and what stays boxed"
],
"where": "new (PARITY B13 is missing; only HTML bookmark import exists)",
"isNew": true,
"page": "start.html"
},
{
"id": "ONB-20",
"area": "First launch and onboarding",
"name": "Import passwords",
"steps": [
"Vault",
"Import",
"choose a browser or password-manager export",
"passwords go into a sealed box (OS authentication once)",
"each unpacks the first time you visit its site; stale ones stay boxed",
"shred the export file"
],
"where": "new (PARITY_PLAN PW6)",
"isNew": true,
"page": "start.html"
},
{
"id": "ONB-21",
"area": "First launch and onboarding",
"name": "Make Mini the default browser",
"steps": [
"After first browse",
"prompt \"Make Mini your default browser?\"",
"open system settings or accept",
"links from other apps open in Mini"
],
"where": "new (original Mini O2)",
"isNew": true,
"page": "start.html"
},
{
"id": "ONB-22",
"area": "First launch and onboarding",
"name": "First-run hints",
"steps": [
"First time sidebar, split or palette is used",
"one-line hint with gesture",
"dismissed on use or by button"
],
"where": "new (original Mini O2: sidebar gesture hints)",
"isNew": true,
"page": "start.html"
},
{
"id": "ACC-01",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Connect a portal",
"steps": [
"Settings › Accounts › Connect a portal",
"enter portal address",
"email and password",
"signed in",
"org shown with workspaces and projects"
],
"where": "ui/shell/src/pages/settings/Accounts.tsx, ui/shell/src/pages/settings/accountsLogic.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-02",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Register on a new portal with the setup code",
"steps": [
"Portal first run prints a one-time setup code",
"open Accounts",
"Create account",
"enter code, email, password",
"first user becomes the portal operator"
],
"where": "docs/PORTAL_API.md § Hosting (setup code), crates/mini-portal/src/setup_code.rs",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-03",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Accept an invite",
"steps": [
"Open invite link",
"preview org, role and inviter",
"accept",
"set password or sign in",
"joined",
"template apps install"
],
"where": "docs/PORTAL_API.md (/invites/{token}/preview, /invites/accept)",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-04",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Join an organisation during onboarding",
"steps": [
"Team step",
"Join",
"account step (portal address, sign in)",
"managed step shows what the org requires and suggests",
"engine",
"apps",
"model",
"done"
],
"where": "ui/shell/src/pages/onboarding/logic.ts (org flow)",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-05",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Single sign-on (OIDC)",
"steps": [
"Accounts",
"Sign in with organisation",
"browser opens identity provider",
"returns with code",
"exchange",
"signed in"
],
"where": "docs/PORTAL_API.md § Org access & SSO (/auth/oidc/{org}/start)",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-06",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Org template installs on join",
"steps": [
"After joining",
"required apps install (Agent, Team board)",
"suggested apps offered (Notes, Terminal, Editor, Browser)",
"accept or skip",
"sidebar updates"
],
"where": "docs/ARCHITECTURE.md § Portal (Templates)",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-07",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Switch workspace or project",
"steps": [
"Sidebar header switcher (mosaic badge)",
"list Personal and Org › Workspace › Project",
"pick",
"views, apps, sidebar and memory swap to that context"
],
"where": "ui/shell/src/frame/sidebar/WorkspaceMosaic.tsx, ui/shell/src/state/contextSwitch.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-08",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Create, rename and remove a local workspace",
"steps": [
"Settings › Workspaces",
"New workspace",
"name and folder",
"appears in switcher",
"rename or remove (data kept or deleted choice)"
],
"where": "ui/shell/src/pages/settings/Workspaces.tsx, ui/shell/src/pages/settings/workspacesLogic.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-09",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Workspace map",
"steps": [
"Open Map page",
"every workspace drawn as a frame with its open views",
"click a frame",
"switch context"
],
"where": "ui/shell/src/pages/map/index.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-10",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Next and previous workspace",
"steps": [
"Palette or shortcut",
"Next workspace / Previous workspace",
"context switches",
"toast names the workspace"
],
"where": "ui/shell/src/frame/commands.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-11",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Publish a workspace as a team kit",
"steps": [
"Palette",
"Publish this workspace as a team kit…",
"name, version, what it carries (what it never carries is stated)",
"publish"
],
"where": "ui/shell/src/frame/KitDialogs.tsx, docs/PORTAL_API.md § Workspace kits",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-12",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "New workspace from a team kit",
"steps": [
"Palette",
"New workspace from a team kit…",
"browse kits",
"preview apps and layout",
"Create",
"workspace built"
],
"where": "ui/shell/src/frame/KitDialogs.tsx, ui/shell/src/state/kitActions.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-13",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Review a kit update",
"steps": [
"Workspace made from a kit",
"newer version",
"Review the kit update…",
"diff of apps and layout",
"Adopt or Skip"
],
"where": "ui/shell/src/frame/KitDialogs.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-14",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Save workspace as a recipe and launch one",
"steps": [
"Palette",
"Save this workspace as a recipe",
"name",
"later Launch recipe",
"fill name/address/command",
"read what will happen",
"Launch"
],
"where": "ui/shell/src/frame/RecipeLaunchDialog.tsx, ui/shell/src/frame/commands.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-15",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Browser identity chip",
"steps": [
"Address bar chip shows identity (Personal, project profile, Agent, Private)",
"open panel",
"see where site state lives",
"pick the profile new tabs use"
],
"where": "apps/browser/src/ui/Identity.tsx, docs/design/browser-project-identities.md",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-16",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Add a browser profile for a Portal project",
"steps": [
"Identity panel",
"Add a profile for a project",
"choose project",
"profile created",
"new tabs for that project use it"
],
"where": "apps/browser/src/profiles.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-17",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Deep link names a project with no profile here",
"steps": [
"Open link into a project",
"dialog asks to create the profile",
"create",
"link opens in the project identity (or open as Personal)"
],
"where": "apps/browser/src/ui/Identity.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-18",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Clear one project profile",
"steps": [
"Identity panel",
"Clear this profile",
"confirm what goes (cookies, storage, permissions, history)",
"only that profile cleared"
],
"where": "apps/browser/src/profiles.ts",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-19",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Sign out or disconnect a portal",
"steps": [
"Accounts",
"Signed in row",
"Sign out / Disconnect",
"confirm",
"org contexts disappear, personal stays"
],
"where": "ui/shell/src/pages/settings/Accounts.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-20",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Just you on this Mac",
"steps": [
"Fresh profile with no portal",
"Settings › Accounts shows \"Just you, on this Mac\"",
"read what stays local",
"Connect a portal when ready"
],
"where": "ui/shell/src/pages/settings/Accounts.tsx",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-21",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "New device waits for admin approval",
"steps": [
"Sign in on a new computer in an org with device approval",
"\"Waiting for approval\" state",
"admin approves in Portal",
"Mini continues"
],
"where": "docs/PORTAL_API.md § Device approval (/me/devices)",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-22",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Choose the start page",
"steps": [
"Settings › General › Start page",
"Dashboard, New tab or last app",
"saved",
"org-locked variant shows \"Set by your organisation\""
],
"where": "ui/shell/src/pages/settings/General.tsx, ui/shell/src/state/startPage.ts, DECISIONS D4",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-23",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "New tab / start page",
"steps": [
"Open a new tab",
"centred search field, favourites and recents",
"type or pick",
"page loads"
],
"where": "apps/browser/src/ui/Pages.tsx (start page), manifest setting homePage",
"isNew": false,
"page": "start.html"
},
{
"id": "ACC-24",
"area": "Sign-in, accounts, profiles, workspaces and joining an organisation",
"name": "Guest or limited member context",
"steps": [
"Guest joins by invite",
"sees only the workspaces and projects granted",
"names-only directory",
"apps limited"
],
"where": "docs/PORTAL_API.md § Roles",
"isNew": false,
"page": "start.html"
},
{
"id": "ENG-01",
"area": "Browser engines",
"name": "See engines on this computer",
"steps": [
"Settings › Browser engine",
"list Built-in, WebKit pack, Chromium pack with version, size, channel, state",
"current marked"
],
"where": "ui/shell/src/pages/settings/engine.tsx, ui/shell/src/pages/settings/engineLogic.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-02",
"area": "Browser engines",
"name": "Download the Chromium pack",
"steps": [
"Engine row",
"Download (about 200 MB, \"intended for developers\")",
"progress downloading, verifying, unpacking, ready",
"resumable",
"Cancel frees partial file"
],
"where": "docs/CONTRACT.md § 3.6, apps/browser-chromium/manifest.json",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-03",
"area": "Browser engines",
"name": "Switch the default engine",
"steps": [
"Pick engine",
"Switch (migrate cookies on)",
"engine started first",
"cookies moved and skipped shown",
"setting saved",
"toast; open tabs keep their engine"
],
"where": "POST /api/v1/engines/switch, ui/shell/src/pages/settings/engineLive.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-04",
"area": "Browser engines",
"name": "Switch fails and nothing changes",
"steps": [
"Pick an engine that cannot start",
"\"Mini did not switch\" with reason and log tail",
"stays on current",
"Try again"
],
"where": "docs/CONTRACT.md § 3.6 (detail.stayed)",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-05",
"area": "Browser engines",
"name": "Open this tab in another engine",
"steps": [
"Tab menu or engine control",
"Open in Chromium",
"cookies synced",
"tab reloads in the other engine",
"chip shows engine"
],
"where": "apps/browser/src/ui/EngineControl.tsx, apps/browser/src/engines/switch.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-06",
"area": "Browser engines",
"name": "Ask before opening in another engine",
"steps": [
"Setting on",
"a tab needing another engine asks first",
"allow once, always or decline"
],
"where": "ui/shell/src/pages/settings/engine.tsx (\"Ask before opening a tab in another engine\")",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-07",
"area": "Browser engines",
"name": "Engine per site",
"steps": [
"Site menu",
"Always open this site in Chromium",
"rule saved",
"future tabs for that site use it",
"remove in settings"
],
"where": "new (per-site rule not found in repo)",
"isNew": true,
"page": "browse.html"
},
{
"id": "ENG-08",
"area": "Browser engines",
"name": "Stale or refused engine",
"steps": [
"Pack older than 21 days",
"warning on row; older than 42 days",
"refuses to start",
"update or switch back"
],
"where": "docs/CONTRACT.md § 3.6 (ER1, minUpstream)",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-09",
"area": "Browser engines",
"name": "Engine cannot start: Try again",
"steps": [
"Engine check fails",
"reason (wrong CPU, quarantine, profile in use)",
"Try again",
"runs check",
"success or log"
],
"where": "POST /engines/{id}/check",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-10",
"area": "Browser engines",
"name": "Off-screen engine page",
"steps": [
"Chromium tab streams frames to a canvas",
"keyboard, IME and paste through hidden field",
"resting sharp frame",
"latest frame restored on tab return"
],
"where": "apps/browser/src/ui/Offscreen.tsx, apps/browser-chromium",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-11",
"area": "Browser engines",
"name": "Free disk, idle stop, uninstall",
"steps": [
"Row",
"Free download",
"pack stays installed; helper stops after 5 min idle; uninstalling the pack stops it"
],
"where": "docs/CONTRACT.md § 3.6 (DELETE download)",
"isNew": false,
"page": "browse.html"
},
{
"id": "ENG-12",
"area": "Browser engines",
"name": "Inspect Element and developer mode",
"steps": [
"Right-click",
"Inspect Element",
"Mini offers developer mode",
"turn on",
"inspector opens (any engine)"
],
"where": "DECISIONS D21, ui/shell/src/pages/settings/Developer.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-01",
"area": "Browsing",
"name": "Open a site from the address bar",
"steps": [
"Focus bar (⌘L)",
"type",
"ranked suggestions (tabs, bookmarks, history, search)",
"Enter",
"page loads with load bar"
],
"where": "apps/browser/src/ui/Omnibox.tsx, apps/browser/src/core/omnibox.ts, apps/browser/src/core/suggest.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-02",
"area": "Browsing",
"name": "Ask Mini from the address bar",
"steps": [
"Type a question in the bar",
"Ask Mini suggestion",
"Enter",
"Agent panel streams an answer; ⌥↩ runs it in the background"
],
"where": "apps/browser/src/core/omnibox.ts (partial), PARITY B6",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-03",
"area": "Browsing",
"name": "Back, forward, reload, stop",
"steps": [
"Bar buttons or ⌘[ ⌘] ⌘R",
"load bar trickles, completes, fades",
"failure shows PageNotes card"
],
"where": "apps/browser/src/ui/ControlBar.tsx, apps/browser/src/ui/LoadBar.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-04",
"area": "Browsing",
"name": "Browser chrome in the top band",
"steps": [
"Browser focused",
"top band shows back/forward/reload, URL field, page actions",
"window under 1000 px collapses actions",
"island stays centred"
],
"where": "ui/shell/src/frame/BrowserBand.tsx, docs/design/browser-chrome-in-topbar.md",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-05",
"area": "Browsing",
"name": "Find in page",
"steps": [
"⌘F",
"find bar",
"type",
"match count",
"next/previous",
"Esc closes"
],
"where": "apps/browser (find), PARITY B8",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-06",
"area": "Browsing",
"name": "Zoom",
"steps": [
"⌘+ ⌘− ⌘0",
"page zoom",
"remembered per site",
"indicator in bar",
"reset"
],
"where": "PARITY B22 (SiteZoom)",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-07",
"area": "Browsing",
"name": "Reader mode",
"steps": [
"Top-bar Reader button (⇧⌘R)",
"page re-flowed",
"adjust text",
"exit"
],
"where": "apps/browser/src/ui/Reader.tsx, apps/browser/src/core/reader.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-08",
"area": "Browsing",
"name": "Print and export PDF",
"steps": [
"Page menu",
"Print… or Export as PDF",
"system dialog",
"saved or printed"
],
"where": "PARITY B22",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-09",
"area": "Browsing",
"name": "Share page to another app",
"steps": [
"Page menu",
"Share page…",
"intent chooser lists Save to Notes, Ask the Agent about it, Add as a task",
"pick",
"app receives title, URL, excerpt"
],
"where": "apps/browser/src/core/share.ts, ui/shell/src/frame/IntentChooser.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-10",
"area": "Browsing",
"name": "Picture in picture",
"steps": [
"Video page",
"PiP button (⌃⌘P)",
"floating video",
"return to tab"
],
"where": "new (PARITY B9 original; not built)",
"isNew": true,
"page": "browse.html"
},
{
"id": "BRW-11",
"area": "Browsing",
"name": "Private tab or window",
"steps": [
"File",
"New private tab",
"private badge and identity chip",
"browse",
"close wipes site state; never in history; agent cannot see"
],
"where": "apps/browser/src/core/identity.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-12",
"area": "Browsing",
"name": "Site permission prompt",
"steps": [
"Page asks camera, microphone or location",
"Browser prompt card pauses the page",
"Allow once, Always, Deny",
"remembered per site and profile",
"revoke from site menu"
],
"where": "apps/browser/src/ui/Prompts.tsx, apps/browser/src/core/prompts.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-13",
"area": "Browsing",
"name": "HTTP sign-in prompt",
"steps": [
"Site asks for basic auth",
"card with user and password fields (kept only until sent)",
"Sign in or Cancel"
],
"where": "apps/browser/src/ui/Prompts.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-14",
"area": "Browsing",
"name": "JavaScript dialog and file chooser",
"steps": [
"Page opens alert, confirm, prompt or file input",
"card in Browser UI",
"OK/Cancel or choose file",
"page resumes"
],
"where": "apps/browser/src/ui/Prompts.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-15",
"area": "Browsing",
"name": "Download a file",
"steps": [
"Click download",
"Downloads list opens with progress",
"Open, Show in folder, Cancel",
"org policy may block"
],
"where": "apps/browser/src/ui/Downloads.tsx, apps/browser/src/core/downloads.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-16",
"area": "Browsing",
"name": "Bookmark a page",
"steps": [
"⌘D",
"name and folder",
"saved",
"appears in suggestions and manager"
],
"where": "apps/browser/src/core/bookmarks.ts, apps/browser/src/ui/Pages.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-17",
"area": "Browsing",
"name": "Bookmarks manager",
"steps": [
"Open bookmarks page",
"browse folders and search",
"rename, move or delete",
"import a file",
"changes show in suggestions"
],
"where": "apps/browser/src/ui/Pages.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-18",
"area": "Browsing",
"name": "History page",
"steps": [
"Open history (⌘Y)",
"grouped by day with agent visits marked",
"search",
"delete entry or range"
],
"where": "apps/browser/src/ui/Pages.tsx, apps/browser/src/core/history.ts, DECISIONS D7",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-19",
"area": "Browsing",
"name": "Extensions: the v1 answer and the v2 guest",
"steps": [
"Paste or open a store link",
"Mini says in one sentence what it does",
"offers the built-in or a recipe for the job",
"v2: the extension arrives as a guest",
"four-cell card with What it can touch",
"every grant has an end date"
],
"where": "new (PARITY B14 not built on this engine path)",
"isNew": true,
"page": "browse.html"
},
{
"id": "BRW-20",
"area": "Browsing",
"name": "Content blocking per site",
"steps": [
"Shield button",
"trackers and ads blocked count",
"toggle for this site",
"reload"
],
"where": "new (PARITY B20)",
"isNew": true,
"page": "browse.html"
},
{
"id": "BRW-21",
"area": "Browsing",
"name": "Ask about a selection",
"steps": [
"Select text",
"right-click",
"Ask, Summarize, Translate, Explain",
"Agent panel opens with the text attached"
],
"where": "apps/browser/src/ui/PageContextMenu.tsx, PARITY B23",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-22",
"area": "Browsing",
"name": "Lasso a region",
"steps": [
"Choose Lasso",
"drag region",
"Ask about it, Copy text (OCR) or Copy image",
"result"
],
"where": "new (PARITY B23 lasso)",
"isNew": true,
"page": "browse.html"
},
{
"id": "BRW-23",
"area": "Browsing",
"name": "Change a site's layout (Page layout)",
"steps": [
"Page actions",
"Page layout",
"enter edit mode over the page",
"hide or move elements",
"save per site",
"Reset to the site's own"
],
"where": "apps/browser/src/ui/PageActions.tsx, apps/browser/src/siteLayout.ts, docs/design/layout-editor/PHASE3.md",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-24",
"area": "Browsing",
"name": "Open a link sent from another app",
"steps": [
"Another app sends open.url",
"Mini opens in Browser (or asks which handler)",
"new tab in right identity"
],
"where": "docs/CONTRACT.md § 3.8, ui/shell/src/state/openUrl.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-25",
"area": "Browsing",
"name": "Live walkthrough: presenter",
"steps": [
"Page menu",
"Live walkthrough…",
"start the walkthrough, invite teammates",
"Share this page",
"teammates follow",
"remove anyone",
"End"
],
"where": "apps/browser/src/ui/Walkthrough.tsx, apps/browser/src/core/walkthrough.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-26",
"area": "Browsing",
"name": "Live walkthrough: follower",
"steps": [
"Invite arrives",
"join",
"each shared page opens in own tab with own sign-in",
"Pause to explore and Rejoin",
"page that cannot open shows a problem"
],
"where": "apps/browser/src/ui/Walkthrough.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-27",
"area": "Browsing",
"name": "Send a research packet",
"steps": [
"Page menu",
"Send research packet…",
"pick tabs and bookmarks, choose project",
"read what is sent and left out",
"Send",
"Portal snapshot"
],
"where": "apps/browser/src/ui/PacketDialog.tsx, apps/browser/src/portalShare.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-28",
"area": "Browsing",
"name": "Review a teammate's research packet",
"steps": [
"Open packet",
"entry by entry",
"reopen page in own browser",
"evidence check (holds, changed)",
"leave note as own snapshot"
],
"where": "apps/browser/src/core/review.ts, apps/browser/src/core/evidence.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-29",
"area": "Browsing",
"name": "Tabs sleep and wake",
"steps": [
"Idle tab past setting (default 3 min)",
"sleeps and frees memory",
"click wakes it",
"state restored"
],
"where": "manifest setting sleepAfterMinutes, state of apps/browser",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-30",
"area": "Browsing",
"name": "Choose search engine and home page",
"steps": [
"Library › Browser › settings",
"DuckDuckGo, Google or Bing",
"home page",
"new tabs follow"
],
"where": "apps/browser/manifest.json settings, ui/shell/src/pages/library/AppSettings.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-31",
"area": "Browsing",
"name": "Autofill a login from the Vault",
"steps": [
"Focus login field",
"Vault offers matching item",
"Touch ID or passphrase",
"fills (page never sees the secret in the model)",
"save offer for new logins"
],
"where": "vault capability, PARITY B16",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-32",
"area": "Browsing",
"name": "Passkey handoff",
"steps": [
"Site asks for passkey",
"Mini shows reference and hands to the person",
"use system sheet"
],
"where": "new (PARITY B16, docs browser-passkeys)",
"isNew": true,
"page": "browse.html"
},
{
"id": "BRW-33",
"area": "Browsing",
"name": "Open a PDF link",
"steps": [
"Click PDF",
"open.pdf intent",
"Reader opens it in a pane (or ask which handler)"
],
"where": "apps/reader manifest intents",
"isNew": false,
"page": "browse.html"
},
{
"id": "BRW-34",
"area": "Browsing",
"name": "Pop-up window.open handling",
"steps": [
"Site opens pop-up",
"opens as a tab in same identity (engine reports newWindow)",
"close"
],
"where": "docs/CONTRACT.md § 3.6 (Popups)",
"isNew": false,
"page": "browse.html"
},
{
"id": "TAB-01",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Open a new tab",
"steps": [
"⌘T or + in sidebar",
"new row at top",
"address bar focused",
"type",
"row takes the page title and icon"
],
"where": "apps/browser/manifest.json topbar, ui/shell/src/frame/sidebar/Thread.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-02",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Switch tabs",
"steps": [
"Click a row, ⌘1–9, or arrow keys through the sidebar list",
"pane shows that tab",
"selected row shows pane mark"
],
"where": "ui/shell/src/frame/sidebar/rows.tsx, ui/shell/src/state/sidebar.ts",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-03",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Close and reopen a closed tab",
"steps": [
"Close with × or ⌘W",
"row folds away with Undo toast",
"⇧⌘T brings the last one back with address, group and scroll"
],
"where": "apps/browser/src/core/closed.ts",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-04",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Pin a tab or app as a favourite",
"steps": [
"Drag to favourites or Pin in row menu",
"square tile (two rows max)",
"click opens",
"unpin"
],
"where": "ui/shell/src/frame/Sidebar.tsx, ui/shell/src/state/launcher.ts",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-05",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Make a stack",
"steps": [
"Select tabs",
"New stack",
"name and colour or emoji",
"stack appears in Stacks lens and as a bead on the spine",
"rename in place"
],
"where": "ui/shell/src/frame/sidebar/Stacks.tsx, ui/shell/src/state/sidebarModel.ts",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-06",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Drag to stack, reorder, move to pane",
"steps": [
"Drag a row onto a stack header or between rows",
"stack count updates",
"drop on a pane opens it there"
],
"where": "ui/shell/src/frame/sidebar/dnd.ts, ui/shell/src/state/tabDrag.ts",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-07",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Tidy loose tabs",
"steps": [
"\"N loose tabs\" row",
"Tidy",
"Agent proposes stacks",
"review groupings",
"accept all or edit",
"tabs fly into stacks",
"Undo"
],
"where": "ui/shell/src/frame/sidebar/Stacks.tsx, browser.tabs.group.v1",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-08",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Snooze a tab",
"steps": [
"Row menu",
"Snooze",
"Tonight, Tomorrow, Next week or pick",
"row moves to Later with wake time"
],
"where": "apps/browser/src/core/snooze.ts, ui/shell/src/frame/sidebar/Day.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-09",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Wake from Later",
"steps": [
"Wake time arrives",
"notification and row returns to Now",
"open or snooze again; or wake early from Later tray"
],
"where": "browser.snooze.wake.v1",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-10",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Day lens: Thread with Now marker",
"steps": [
"Open sidebar (default Day lens)",
"stacks as beads on a time spine",
"red Now marker",
"earlier hours fold",
"tap a fold to expand"
],
"where": "ui/shell/src/frame/sidebar/Thread.tsx, ui/shell/src/frame/sidebar/Day.tsx, docs/design/quick-style/DESIGN.md (sidebar-redesign)",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-11",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Time ribbon: scrub back in time",
"steps": [
"Tap Now marker",
"24-hour ribbon opens (activity per hour, coloured by stack)",
"drag back",
"list shows what was open",
"restore a tab or the whole hour"
],
"where": "new (sidebar-redesign direction C; recommendation E)",
"isNew": true,
"page": "sidebar.html"
},
{
"id": "TAB-12",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Switch lens: Day, Stacks, Tabs",
"steps": [
"Three-way control under search pill",
"rows slide to new grouping (stable keys)",
"choice remembered per app with \"auto\" dot"
],
"where": "ui/shell/src/state/sidebar.ts (lensFor), sidebar-redesign docs/design/quick-style/DESIGN.md",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-13",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Stacks lens",
"steps": [
"Foldable groups in my order",
"active stack on top",
"other stacks show thumbnails and counts",
"loose tabs last with Tidy"
],
"where": "ui/shell/src/frame/sidebar/Stacks.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-14",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Tabs lens",
"steps": [
"Flat recency list with stack-colour dot",
"filter by typing",
"sort stays stable"
],
"where": "ui/shell/src/frame/sidebar/Thread.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-15",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Sidebar follows the open app",
"steps": [
"Focus a pane",
"app header row shows app icon and up to 3 quick actions",
"focused app's rows full strength, others step back (never hidden)"
],
"where": "sidebar-redesign docs/design/quick-style/DESIGN.md § Adaptive sidebar",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-16",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Pane map in the sidebar",
"steps": [
"Two or three panes",
"proportional pane map above list",
"click a cell to focus",
"drag a row to a cell to open it there"
],
"where": "sidebar-redesign docs/design/quick-style/DESIGN.md § 2",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-17",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Pane marks on rows",
"steps": [
"Row is on screen",
"column glyph shows left, middle, right or dock",
"select a row",
"in the first column its fill joins the sidebar edge and the pane"
],
"where": "sidebar-redesign docs/design/quick-style/DESIGN.md, continuous-sidebar §2.3",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-18",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Concept: Rooms (a stack is a saved arrangement)",
"steps": [
"Sidebar drawn as a mini screen",
"each room is a live diagram of its split",
"click rebuilds the whole screen",
"pull down past top for flat list"
],
"where": "new (sidebar-redesign direction F, lead of round 2)",
"isNew": true,
"page": "sidebar.html"
},
{
"id": "TAB-19",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Concept: Lanes",
"steps": [
"One pane one lane; split panes split the sidebar into lanes above each pane",
"each lane lists that pane's trail",
"merging panes zips lanes"
],
"where": "new (direction G)",
"isNew": true,
"page": "sidebar.html"
},
{
"id": "TAB-20",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Concept: Journal",
"steps": [
"Mini drafts entries from what you did, local only",
"each entry offers Reopen, Redo and Into a note",
"Keep or Not this; nothing unkept stays",
"retention on the undo ladder; private windows are gaps"
],
"where": "new (direction H)",
"isNew": true,
"page": "sidebar.html"
},
{
"id": "TAB-21",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Concept: Tape",
"steps": [
"Film of desk frames: layout, address, scroll and selection, never page content",
"scrub with arrows or hover",
"legend shows what is and isn't recorded",
"Step in restores the frame",
"fold to the time ribbon at the sidebar foot"
],
"where": "new (direction I)",
"isNew": true,
"page": "sidebar.html"
},
{
"id": "TAB-22",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Agent presence in the sidebar",
"steps": [
"Agent run is a row with live line and 2 px progress hairline",
"stack the agent works in pulses",
"anything waiting gets a Needs you ring and floats to top"
],
"where": "sidebar-redesign docs/design/quick-style/DESIGN.md (shared parts)",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-23",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Choose a sidebar layout",
"steps": [
"Sidebar ⋯ menu",
"Browser, Day, Stacks, Tab Zero, Sites, Thread",
"list re-renders",
"choice saved"
],
"where": "ui/shell/src/frame/Sidebar.tsx, ui/shell/src/pages/settings/Appearance.tsx (Sidebar layout)",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-24",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Tab Zero (inbox-style) layout",
"steps": [
"Choose Tab Zero",
"tabs as an inbox to clear",
"snooze or close each",
"empty state when zero"
],
"where": "ui/shell/src/frame/sidebar/Inbox.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-25",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Sites layout",
"steps": [
"Choose Sites",
"tabs grouped by site",
"collapse a site"
],
"where": "ui/shell/src/frame/sidebar/Sites.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-26",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Sidebar widgets",
"steps": [
"Sidebar widget block",
"each widget shows glance data without opening the app",
"menu to move, resize, remove",
"stale, paused, failing states"
],
"where": "ui/shell/src/frame/sidebar/Widgets.tsx, ui/shell/src/state/widgets.ts",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-27",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Resize, collapse and rail",
"steps": [
"Drag grip",
"magnetic detents (rail, compact, comfortable)",
"below 160 hides",
"Shift+← reaches rail",
"hover reveals when hidden"
],
"where": "ui/shell/src/frame/sidebar/Grip.tsx, ui/shell/src/state/sidebarDetents.ts",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-28",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Search or ask pill",
"steps": [
"Click the pill in the sidebar header (or ⌘K)",
"palette opens",
"query is seeded from what was typed",
"pick Open or Ask"
],
"where": "ui/shell/src/frame/Sidebar.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-29",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "App entry context menu and update icon",
"steps": [
"Right-click an app button",
"Open, its Library page, surfaces picker",
"update icon on the button when an update exists",
"click updates"
],
"where": "ui/shell/src/frame/AppSurfaceMenu.tsx, ui/shell/src/frame/UpdateButton.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-30",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Apps put items in the sidebar",
"steps": [
"Notes, Terminal sessions, Recipes, Team board publish entries (with sparkline or subtitle)",
"rows appear under their app",
"click opens the item in a pane"
],
"where": "docs/CONTRACT.md § 3.4 shell.sidebar, ui/shell/src/frame/sidebar/Spark.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-31",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Keyboard reorder in the sidebar",
"steps": [
"Focus a row",
"Alt+↑/↓ moves it",
"announced to screen reader",
"Esc cancels"
],
"where": "ui/shell/src/frame/sidebarShortcut.ui.test.ts, docs/design/mobile-and-cross-platform.md",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-32",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Tab handed between Browser views",
"steps": [
"Open the same tab in two Browser panes",
"one pane holds the page",
"the other shows \"another Browser view holds it\"",
"press Take it",
"page moves"
],
"where": "apps/browser/src/handoffClaim.ts, apps/browser/src/ui/PageNotes.tsx",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "TAB-33",
"area": "Tabs, stacks, pins, history, the time ribbon, snooze and Tidy",
"name": "Earlier today and history in the sidebar",
"steps": [
"Scroll past Now",
"earlier hours fold into one row",
"expand",
"click an entry to reopen it (closed tabs come from history)",
"search narrows"
],
"where": "ui/shell/src/frame/sidebar/Day.tsx, apps/browser/src/core/history.ts",
"isNew": false,
"page": "sidebar.html"
},
{
"id": "SHL-01",
"area": "Window, panes, dock, layouts and focus",
"name": "Window chrome per platform",
"steps": [
"macOS: transparent title bar with traffic lights",
"Windows and Linux: OS title bar and caption buttons (Snap Layouts kept)",
"frameless variant draws minimize, maximize, close"
],
"where": "ui/shell/src/frame/WindowCaption.tsx, crates/mini-desktop/src/titlebar.rs, DECISIONS D38",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-02",
"area": "Window, panes, dock, layouts and focus",
"name": "Top band anatomy",
"steps": [
"Band shows workspace and title, browser chrome or app actions, layout picker, widgets, island in the middle, inbox, update icon",
"hover and focus states",
"collapses by width"
],
"where": "ui/shell/src/frame/TopBand.tsx, ui/shell/src/frame/TopbarActions.tsx, ui/shell/src/frame/TopbarWidgets.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-03",
"area": "Window, panes, dock, layouts and focus",
"name": "Open an app in a pane",
"steps": [
"Click an app in sidebar, launcher or palette",
"opens in focused pane (or first free)",
"pane header shows title and actions"
],
"where": "ui/shell/src/state/store.ts (openView), ui/shell/src/frame/Panes.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-04",
"area": "Window, panes, dock, layouts and focus",
"name": "Split by dragging",
"steps": [
"Drag a tab or app toward a pane edge",
"drop zones light up",
"release",
"new column (max 3)",
"seam is one hairline"
],
"where": "ui/shell/src/frame/Panes.tsx, ui/shell/src/frame/dropZones.ui.test.ts, ui/shell/src/state/tabDrop.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-05",
"area": "Window, panes, dock, layouts and focus",
"name": "Resize panes with detents",
"steps": [
"Drag divider",
"snaps at detents (even, 2:1, 1:2)",
"double-click resets",
"glide animation for presets"
],
"where": "ui/shell/src/frame/Panes.tsx, ui/shell/src/frame/panesDetent.ui.test.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-06",
"area": "Window, panes, dock, layouts and focus",
"name": "Dock a pane",
"steps": [
"Pane menu",
"Dock pane",
"pane moves to bottom dock spanning columns",
"toggle or close dock"
],
"where": "ui/shell/src/frame/paneCommands.ts, ui/shell/src/state/layout.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-07",
"area": "Window, panes, dock, layouts and focus",
"name": "Sidebar panel (agent panel)",
"steps": [
"Open Agent panel",
"sits beside layout as the single sidebar-panel",
"shows current task",
"close or promote to a pane"
],
"where": "apps/agent manifest (panel view), ui/shell/src/state/layout.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-08",
"area": "Window, panes, dock, layouts and focus",
"name": "Move view to new pane, swap panes",
"steps": [
"Pane menu",
"Move view to new pane or Swap with next pane",
"layout glides"
],
"where": "ui/shell/src/frame/paneCommands.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-09",
"area": "Window, panes, dock, layouts and focus",
"name": "Pop a pane out to its own window",
"steps": [
"Pane menu",
"Pop pane out",
"new window with slim title bar",
"sidebar closed until asked",
"closing main window leaves it open"
],
"where": "ui/shell/src/frame/PopWindow.tsx, docs/design/magnetic-layout-and-runtimes.md § 1",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-10",
"area": "Window, panes, dock, layouts and focus",
"name": "Detach, attach and merge windows",
"steps": [
"Palette",
"Detach focused pane to new window",
"Windows & runtimes… opens switcher",
"focus, attach (A), merge everything"
],
"where": "ui/shell/src/frame/RuntimeSwitcher.tsx, ui/shell/src/frame/commands.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-11",
"area": "Window, panes, dock, layouts and focus",
"name": "Window magnet",
"steps": [
"Drag a window near another",
"glowing edge brightens",
"banner: Merge, Show preview, Switch side, Dismiss",
"press Merge",
"views join"
],
"where": "ui/shell/src/frame/MagnetOverlay.tsx, ui/shell/src/frame/magnet.css",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-12",
"area": "Window, panes, dock, layouts and focus",
"name": "Layout & Runtime Lab",
"steps": [
"Palette",
"Layout & Runtime Lab",
"six-step checklist ticking from real actions",
"\"Try it now\" per step"
],
"where": "ui/shell/src/pages/LayoutLab.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-13",
"area": "Window, panes, dock, layouts and focus",
"name": "Pick an arrangement",
"steps": [
"Top-band layout picker",
"built-in arrangements (single, side by side, three columns, code and agent…)",
"panes rearrange"
],
"where": "ui/shell/src/frame/LayoutPicker.tsx, ui/shell/src/state/savedLayouts.ts (ARRANGEMENT_PRESETS)",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-14",
"area": "Window, panes, dock, layouts and focus",
"name": "Save the current layout",
"steps": [
"Palette or picker",
"Save current layout…",
"name, glyph, bundle apps or not",
"saved",
"listed in picker"
],
"where": "ui/shell/src/state/savedLayouts.ts, ui/shell/src/frame/layoutEdit/SaveDialog.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-15",
"area": "Window, panes, dock, layouts and focus",
"name": "Apply, rename, delete a saved layout",
"steps": [
"Picker",
"pick layout",
"whole arrangement returns (installing missing apps asks first)",
"⋯ rename or delete"
],
"where": "ui/shell/src/frame/LayoutPicker.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-16",
"area": "Window, panes, dock, layouts and focus",
"name": "Pin a layout in the sidebar",
"steps": [
"Layout menu",
"Pin",
"row under favourites with glyph and hint",
"one click applies (attaches stage from the strip)"
],
"where": "ui/shell/src/frame/sidebar/PinnedLayouts.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-17",
"area": "Window, panes, dock, layouts and focus",
"name": "Share a layout with a person",
"steps": [
"Layout",
"Share…",
"pick teammate and parts",
"one direct message sent (or file if too large)"
],
"where": "ui/shell/src/frame/ShareLayoutDialog.tsx, ui/shell/src/state/sharedLayouts.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-18",
"area": "Window, panes, dock, layouts and focus",
"name": "Make this the team layout",
"steps": [
"Admin",
"Make this the team layout…",
"choose workspace or project they manage",
"suggested or fixed",
"parts",
"Portal enforces"
],
"where": "ui/shell/src/frame/ShareLayoutDialog.tsx, apps/dashboard orgSettings.layout",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-19",
"area": "Window, panes, dock, layouts and focus",
"name": "Receive a shared layout",
"steps": [
"Message with layout arrives",
"preview parts",
"Apply (never carries data or custom widgets)",
"confirmation toast with Undo"
],
"where": "ui/shell/src/state/sharedLayouts.ts, docs/superpowers/specs/2026-11-21-shareable-layouts-design.md",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-20",
"area": "Window, panes, dock, layouts and focus",
"name": "Edit the layout (layout editor)",
"steps": [
"Palette",
"Edit layout",
"regions outlined",
"select region",
"inspector (hide, move, resize)",
"Save with scope",
"Done"
],
"where": "frame/layoutEdit/*, docs/design/layout-editor/DESIGN.md",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-21",
"area": "Window, panes, dock, layouts and focus",
"name": "Layout edit scope",
"steps": [
"Save dialog",
"For this app, this workspace or the organisation",
"scope overlay shows what changes",
"confirm"
],
"where": "ui/shell/src/frame/layoutEdit/ScopeOverlay.tsx, ui/shell/src/frame/layoutEdit/SaveDialog.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-22",
"area": "Window, panes, dock, layouts and focus",
"name": "Undo and restore default layout",
"steps": [
"Palette",
"Undo layout change (history stack) or Restore default layout",
"confirm",
"layout resets"
],
"where": "ui/shell/src/state/layoutHistory.ts, ui/shell/src/frame/commands.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-23",
"area": "Window, panes, dock, layouts and focus",
"name": "Single-surface modes",
"steps": [
"Palette",
"Switch to Browser mode (or Agent, Editor, Terminal)",
"one app fills window as full skin",
"hover top edge shows exit pill",
"exit"
],
"where": "ui/shell/src/state/layoutMode.ts, ui/shell/src/frame/SkinExit.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-24",
"area": "Window, panes, dock, layouts and focus",
"name": "Launcher strip (sidebar only)",
"steps": [
"Palette",
"Sidebar only",
"window shrinks to a 300 px strip",
"click an app",
"stage attaches and window grows",
"Show full workspace returns"
],
"where": "ui/shell/src/state/stageMode.ts, continuous-sidebar §3",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-25",
"area": "Window, panes, dock, layouts and focus",
"name": "Start in the strip",
"steps": [
"Setting shell.startInStrip",
"launch with no panes",
"Mini opens as strip"
],
"where": "ui/shell/src/state/stageMode.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-26",
"area": "Window, panes, dock, layouts and focus",
"name": "Full window for one pane",
"steps": [
"Palette",
"Fill window (Full skin)",
"pane fills window",
"Exit full window"
],
"where": "ui/shell/src/frame/commands.ts, ui/shell/src/frame/SkinExit.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-27",
"area": "Window, panes, dock, layouts and focus",
"name": "Focus mode",
"steps": [
"Palette",
"Focus mode: on",
"chrome fades, only the pane",
"Peek at sidebar on edge hover",
"Focus mode: off"
],
"where": "ui/shell/src/frame/focusMode.ts, ui/shell/src/frame/resumeFocusCommands.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-28",
"area": "Window, panes, dock, layouts and focus",
"name": "Restored session strip",
"steps": [
"Relaunch",
"strip \"Restored 3 panes: Browser, Editor, Agent\"",
"stays until dismissed or first action",
"focus goes to active pane"
],
"where": "ui/shell/src/frame/ResumeStrip.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-29",
"area": "Window, panes, dock, layouts and focus",
"name": "Lock Mini and unlock",
"steps": [
"Palette",
"Lock Mini (or auto-lock)",
"lock screen covers shell and everything is inert",
"enter passphrase or recovery key",
"shell returns where it was"
],
"where": "ui/shell/src/frame/LockScreen.tsx, ui/shell/src/pages/settings/PrivacyLock.tsx",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-30",
"area": "Window, panes, dock, layouts and focus",
"name": "Narrow window",
"steps": [
"Window under 800 px",
"sidebar becomes a sheet, panes collapse to single column",
"swipe or button to open sidebar"
],
"where": "ui/shell/src/state/store.ts (sidebarMode), docs/design/mobile-and-cross-platform.md § 4",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-31",
"area": "Window, panes, dock, layouts and focus",
"name": "Overlays over native pages",
"steps": [
"Open palette, menu or dialog over a native web page",
"page steps aside (occlusion)",
"closing restores it"
],
"where": "ui/shell/src/state/occlusion.ts, docs/CONTRACT.md § Pop-ups over native pages",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-32",
"area": "Window, panes, dock, layouts and focus",
"name": "Close window",
"steps": [
"Close the last window",
"if background Mini is on the icon stays",
"services keep running",
"else Mini quits after a running-work warning"
],
"where": "crates/mini-desktop/src/background.rs, magnetic-layout §1",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-33",
"area": "Window, panes, dock, layouts and focus",
"name": "Split view from the Browser",
"steps": [
"⌘⇧ and backslash with two tabs",
"side by side",
"swap",
"restore after relaunch"
],
"where": "PARITY B4, ui/shell/src/state/layout.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SHL-34",
"area": "Window, panes, dock, layouts and focus",
"name": "New window and drag a tab out",
"steps": [
"⌘N opens a new window",
"drag a tab out of the sidebar or a pane",
"new window with that tab",
"drag back to merge"
],
"where": "PARITY B5, ui/shell/src/frame/PopWindow.tsx, ui/shell/src/state/popWindows.ts",
"isNew": false,
"page": "shell.html"
},
{
"id": "SRC-01",
"area": "Search and the command palette",
"name": "Open the palette",
"steps": [
"⌘K in the window (modal) or the global hotkey (floating window over any app)",
"field focused",
"recents shown"
],
"where": "ui/shell/src/frame/Palette.tsx (standalone), ui/shell/src/state/desktopBridge.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-02",
"area": "Search and the command palette",
"name": "Narrow by scope",
"steps": [
"Palette",
"chips All, Actions, Apps, Views, Settings, Clipboard, Windows, Snippets, Emoji",
"type to filter"
],
"where": "ui/shell/src/frame/Palette.tsx (SCOPES)",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-03",
"area": "Search and the command palette",
"name": "Omni-search the workspace",
"steps": [
"Type 2+ characters",
"grouped hits: tabs, bookmarks, history, notes, files, tasks, recipes, bots, chats",
"Enter opens in right app"
],
"where": "ui/shell/src/state/crossSearch.ts, ui/shell/src/frame/palette.omni.ui.test.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-04",
"area": "Search and the command palette",
"name": "Stale or failed search source",
"steps": [
"A source fails or answer lands after a workspace switch",
"small notice names the failed source",
"stale hit re-checked on open and fails with a clear message"
],
"where": "ui/shell/src/state/crossSearch.ts (failureNotice, checkHit)",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-05",
"area": "Search and the command palette",
"name": "Open an app or view",
"steps": [
"Palette",
"Open app…",
"pick",
"opens in a pane (or attaches stage in the strip)"
],
"where": "ui/shell/src/frame/commands.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-06",
"area": "Search and the command palette",
"name": "Run an action with a form",
"steps": [
"Type action",
"schema-driven fields",
"Run",
"side-effect class shown",
"confirm if risky",
"result toast"
],
"where": "ui/shell/src/state/schema.ts, ui/shell/src/frame/Palette.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-07",
"area": "Search and the command palette",
"name": "Ask the agent from the palette",
"steps": [
"Type a question or @bot",
"Ask row",
"Agent panel opens and runs",
"palette closes"
],
"where": "ui/shell/src/state/crossSearch.ts (botTriggerInput), apps/agent intents ask.agent",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-08",
"area": "Search and the command palette",
"name": "Calculator and conversions",
"steps": [
"Type \"12*4.5\" or \"5 km in mi\"",
"answer row",
"Enter copies"
],
"where": "ui/shell/src/state/calc.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-09",
"area": "Search and the command palette",
"name": "Quicklinks",
"steps": [
"Type \"yt cats\"",
"quicklink row with query",
"Enter opens URL template in Browser"
],
"where": "ui/shell/src/state/quicklinks.ts, ui/shell/src/pages/settings/Quicklinks.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-10",
"area": "Search and the command palette",
"name": "Clipboard history",
"steps": [
"Scope Clipboard (opt-in)",
"recent items (no concealed ones)",
"Enter pastes to front app",
"Clear Clipboard History"
],
"where": "ui/shell/src/frame/palette/system.ts, ui/shell/src/state/desktopBridge.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-11",
"area": "Search and the command palette",
"name": "Snippets, emoji and symbols",
"steps": [
"Scope Snippets or Emoji",
"search",
"insert; snippets expand placeholders"
],
"where": "ui/shell/src/frame/palette/content.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-12",
"area": "Search and the command palette",
"name": "Window tiling and display moves",
"steps": [
"Open palette",
"type tile or window",
"pick Tile Left Half, Maximize, Center or Move to Next Display",
"front window moves"
],
"where": "ui/shell/src/frame/palette/system.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-13",
"area": "Search and the command palette",
"name": "System commands",
"steps": [
"Palette",
"Lock Mini, Toggle Light / Dark Appearance, Quit Mini",
"confirm for quit when work is running"
],
"where": "ui/shell/src/frame/palette/system.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-14",
"area": "Search and the command palette",
"name": "Launch an installed OS app",
"steps": [
"Type app name",
"OS app row",
"Enter launches"
],
"where": "palette (systemApps)",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-15",
"area": "Search and the command palette",
"name": "Frecency and pinned results",
"steps": [
"Use commands over days",
"frequently used results rise",
"pin a command title to keep it first",
"unpin in the same menu"
],
"where": "ui/shell/src/state/usage.ts, ui/shell/src/state/rank.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-16",
"area": "Search and the command palette",
"name": "Seed the palette from a selection",
"steps": [
"Select text anywhere",
"palette opens with it as the query or attachment",
"pick Ask, Save to Notes, Add as task"
],
"where": "ui/shell/src/state/store.ts (paletteSeed)",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-17",
"area": "Search and the command palette",
"name": "Keyboard-only palette",
"steps": [
"Open palette",
"↑↓ move and ↵ run",
"⌘1–9 pick a row",
"Esc clears then closes",
"screen reader hears listbox position"
],
"where": "ui/shell/src/frame/palette.keyboard.ui.test.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-18",
"area": "Search and the command palette",
"name": "Palette no results",
"steps": [
"Nothing matches",
"empty state with \"Ask Mini\" and \"Search the web\"",
"Enter"
],
"where": "ui/shell/src/frame/Palette.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-19",
"area": "Search and the command palette",
"name": "Search settings",
"steps": [
"Settings search field",
"type",
"matching sections and rows",
"↑↓ ↵",
"page scrolls to the row and highlights it"
],
"where": "ui/shell/src/pages/settings/search.ts, ui/shell/src/pages/settings/index.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-20",
"area": "Search and the command palette",
"name": "Search this workspace",
"steps": [
"Palette",
"Search this workspace…",
"scoped to the active context only",
"results by app"
],
"where": "ui/shell/src/frame/commands.ts, ui/shell/src/state/crossSearch.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "SRC-21",
"area": "Search and the command palette",
"name": "Palette inside the Agent",
"steps": [
"Open the Agent view",
"⌘K opens its own palette (chats, bots, skills)",
"pick one",
"⌘/ shows the shortcut sheet"
],
"where": "apps/agent/src/ui/CommandPalette.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-01",
"area": "Notifications, toasts, inbox and requests",
"name": "Toast",
"steps": [
"An action completes",
"toast with message and optional action (Undo, Change)",
"auto-dismiss, pause on hover",
"announced to screen readers"
],
"where": "ui/shell/src/state/store.ts (toast), ui/shell/src/state/announce.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-02",
"area": "Notifications, toasts, inbox and requests",
"name": "Top-bar inbox",
"steps": [
"Bell with unread count",
"panel lists Portal notifications",
"click opens item",
"mark read",
"online teammates stack beside it"
],
"where": "ui/shell/src/frame/Inbox.tsx, ui/shell/src/state/inbox.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-03",
"area": "Notifications, toasts, inbox and requests",
"name": "Open Requests",
"steps": [
"Open Requests (A3)",
"list with who",
"agent",
"resource chain",
"filter by app, agent, status",
"open one"
],
"where": "ui/shell/src/pages/requests/index.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-04",
"area": "Notifications, toasts, inbox and requests",
"name": "Decide a request",
"steps": [
"Request sheet",
"read inputs and risk",
"Allow once, Allow for this task, Always allow (rule), or Deny",
"countdown to expiry",
"result"
],
"where": "ui/shell/src/pages/requests/index.tsx, ui/shell/src/pages/requests/logic.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-05",
"area": "Notifications, toasts, inbox and requests",
"name": "Approve inline on the Dashboard",
"steps": [
"Needs you widget",
"Approve or Deny on each request (setting, org can set)",
"row clears"
],
"where": "apps/dashboard settings inlineApprovals",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-06",
"area": "Notifications, toasts, inbox and requests",
"name": "Request expires",
"steps": [
"Nobody answers",
"countdown ends",
"request expires",
"agent told, Activity records it"
],
"where": "ui/shell/src/pages/requests/logic.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-07",
"area": "Notifications, toasts, inbox and requests",
"name": "OS notification",
"steps": [
"Task needs OK or finishes while Mini is in background",
"system notification",
"click focuses the request"
],
"where": "notify capability, ui/shell/src/state/notificationsLogic.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-08",
"area": "Notifications, toasts, inbox and requests",
"name": "Do Not Disturb and per-app mute",
"steps": [
"Notifications settings",
"DND on (only urgent passes)",
"mute an app",
"switch triggers off"
],
"where": "ui/shell/src/pages/settings/Notifications.tsx, ui/shell/src/pages/settings/TopbarAlerts.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "NTF-09",
"area": "Notifications, toasts, inbox and requests",
"name": "Proactive top-bar activity",
"steps": [
"Terminal shell ends or a routine fails",
"alert card in island with buttons",
"open or dismiss",
"expires after 15 min"
],
"where": "DECISIONS D23.1, apps/terminal manifest topbar.activities",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-10",
"area": "Notifications, toasts, inbox and requests",
"name": "Island activity card",
"steps": [
"Runs, timers, downloads, calls show as pill",
"click expands card with every entry and its buttons",
"dismiss one"
],
"where": "apps/island/src/ui/Dock.tsx, ui/shell/src/state/islandActivities.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-11",
"area": "Notifications, toasts, inbox and requests",
"name": "Mentions and collaboration inbox",
"steps": [
"Someone mentions me or hands me work",
"item in Portal › Messages inbox",
"open thread or accept/decline hand-off"
],
"where": "apps/portal apps/portal/src/sections/CollaborationInbox.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "NTF-12",
"area": "Notifications, toasts, inbox and requests",
"name": "Top-bar widget chips",
"steps": [
"Add widget with \"Add to top bar\"",
"chip (icon and ≤24 chars)",
"one tab stop, arrows move",
"menu Open or Remove"
],
"where": "ui/shell/src/frame/TopbarWidgets.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "NTF-13",
"area": "Notifications, toasts, inbox and requests",
"name": "Remote answers needs-you",
"steps": [
"Phone or Touch Bar shows Needs You",
"Approve or Deny",
"desktop request closes"
],
"where": "apps/remote/src/ui/Requests.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-01",
"area": "Voice, Island, menu bar and notch",
"name": "Talk with hold-to-talk",
"steps": [
"Hold Talk shortcut",
"island turns bar into an orb that moves with voice",
"speak",
"release",
"words go to Agent",
"answer appears (and is spoken)"
],
"where": "apps/voice, apps/island, ui/shell/src/frame/voice/IslandHost.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-02",
"area": "Voice, Island, menu bar and notch",
"name": "Tap to keep listening",
"steps": [
"Quick tap",
"session stays open",
"orb listens",
"idle 90 s ends it",
"tap orb or Esc to stop"
],
"where": "apps/voice/src/core/session.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-03",
"area": "Voice, Island, menu bar and notch",
"name": "Voice stage",
"steps": [
"During a session expand island",
"full-window stage with orb",
"fold back to bar"
],
"where": "apps/island/src/ui/fold.ts, apps/island/src/ui/scene.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-04",
"area": "Voice, Island, menu bar and notch",
"name": "Spoken replies and barge-in",
"steps": [
"Agent replies out loud",
"speaking while \"say what it's doing\" narrates steps",
"speak over it to interrupt",
"quiet stop"
],
"where": "apps/voice/src/core/narration.ts, apps/voice/src/platform/tts.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-05",
"area": "Voice, Island, menu bar and notch",
"name": "Microphone permission or device missing",
"steps": [
"First use",
"system mic prompt",
"denied or no input",
"plain message with Settings link",
"retry"
],
"where": "apps/voice/src/core/errors.ts, apps/voice/src/platform/mic.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-06",
"area": "Voice, Island, menu bar and notch",
"name": "Voice app main view",
"steps": [
"Open Voice",
"status, history of sessions, provider, shortcut",
"stop or replay"
],
"where": "apps/voice/src/ui/Main.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-07",
"area": "Voice, Island, menu bar and notch",
"name": "Record and share a debrief",
"steps": [
"Voice",
"Debrief",
"Record (visible banner) or paste",
"edit draft",
"exact preview",
"share"
],
"where": "apps/voice/src/ui/Debrief.tsx, apps/voice/src/core/debrief.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-08",
"area": "Voice, Island, menu bar and notch",
"name": "Record a new talk shortcut",
"steps": [
"Settings › Voice",
"Talk shortcut",
"Record",
"press chord with a modifier",
"shows how the platform will say it",
"saved"
],
"where": "apps/voice/src/ui/Recorder.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "VOI-09",
"area": "Voice, Island, menu bar and notch",
"name": "Island home",
"steps": [
"Open the Island app",
"read what it is and whether Voice is connected",
"set entries shown (1–5)",
"toggle Voice button"
],
"where": "apps/island/src/ui/Home.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-10",
"area": "Voice, Island, menu bar and notch",
"name": "Start voice from the palette",
"steps": [
"Palette",
"Start voice",
"session starts"
],
"where": "ui/shell/src/frame/commands.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-11",
"area": "Voice, Island, menu bar and notch",
"name": "Replace Voice Island",
"steps": [
"Old Voice Island installed",
"Mini offers to switch",
"keeps settings",
"removed"
],
"where": "ui/shell/src/frame/voice/migration.ts, ui/shell/src/state/islandMigration.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-12",
"area": "Voice, Island, menu bar and notch",
"name": "Menu-bar popover",
"steps": [
"Click menu-bar icon (dot when something waits)",
"popover opens",
"answer requests with Allow or Deny",
"press buttons on running activities",
"use chosen widgets and quick actions"
],
"where": "ui/shell/src/pages/menubar/MenuBarPopover.tsx, ui/shell/src/pages/menubar/GlanceSections.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-13",
"area": "Voice, Island, menu bar and notch",
"name": "Customize the menu bar",
"steps": [
"Popover",
"Customize…",
"main window opens",
"pick widgets and quick actions",
"hide an app's activities"
],
"where": "ui/shell/src/frame/MenubarCustomize.tsx, ui/shell/src/state/menubarPrefs.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-14",
"area": "Voice, Island, menu bar and notch",
"name": "Notch island",
"steps": [
"Setting on",
"compact at the notch (pill under menu bar without one)",
"pointer over expands card",
"approve or press button in place"
],
"where": "ui/shell/src/pages/island/NotchIsland.tsx",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-15",
"area": "Voice, Island, menu bar and notch",
"name": "Redacted while locked or presenting",
"steps": [
"Lock Mini or Presenting",
"popover and notch show only counts",
"no buttons act"
],
"where": "ui/shell/src/state/glanceModel.ts, pages/menubar",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-16",
"area": "Voice, Island, menu bar and notch",
"name": "Lock-screen widgets",
"steps": [
"Locked Mini",
"widgets at the audience level (counts, bars where private)",
"nothing clickable"
],
"where": "ui/shell/src/frame/LockWidgets.tsx, ui/shell/src/state/lockWidgets.ts",
"isNew": false,
"page": "command.html"
},
{
"id": "VOI-17",
"area": "Voice, Island, menu bar and notch",
"name": "Keep Mini running in the background",
"steps": [
"Settings › General › Background on",
"close window",
"icon stays (menu bar, tray)",
"background services run",
"quit from icon"
],
"where": "ui/shell/src/pages/settings/Background.tsx, DECISIONS D27",
"isNew": false,
"page": "settings.html"
},
{
"id": "VOI-18",
"area": "Voice, Island, menu bar and notch",
"name": "Start Mini at login",
"steps": [
"Background settings",
"Start Mini at login",
"next login starts in background"
],
"where": "ui/shell/src/pages/settings/Background.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "AGT-01",
"area": "The agent",
"name": "Start a new chat",
"steps": [
"Agent",
"New chat",
"hero composer over backdrop with tools above and skills below",
"type",
"send"
],
"where": "apps/agent/src/ui/Chat.tsx, apps/agent/src/ui/Composer.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-02",
"area": "The agent",
"name": "Ask and watch a run",
"steps": [
"Send",
"reply streams",
"steps appear with tool names",
"live line in sidebar and island",
"final answer"
],
"where": "apps/agent/src/ui/Chat.tsx, apps/agent/src/ui/run/model.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-03",
"area": "The agent",
"name": "Composer pickers",
"steps": [
"Click + in composer",
"attach context or images",
"pick mode, model and effort",
"toggle Research or Ensemble",
"context meter and queue update before sending"
],
"where": "apps/agent/src/ui/Composer.tsx, apps/agent/src/ui/effort.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-04",
"area": "The agent",
"name": "Steer or queue during a run",
"steps": [
"Type while a run is going",
"Steer now or Queue for next",
"run adapts or waits"
],
"where": "AGENT run steer (agent.run.steer.v1), Composer",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-05",
"area": "The agent",
"name": "Plan mode",
"steps": [
"Choose plan mode",
"agent writes a plan card",
"Approve, or send back with feedback",
"approved plan runs"
],
"where": "apps/agent/src/ui/PlanReviewCards.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-06",
"area": "The agent",
"name": "Review mode report",
"steps": [
"Ask for a review",
"findings by severity",
"each has \"Ask for the fix\"",
"fix runs as a new step"
],
"where": "apps/agent/src/ui/PlanReviewCards.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-07",
"area": "The agent",
"name": "Task graph",
"steps": [
"Plan tab",
"nodes with status and dependencies",
"run, stop, approve or reject review node, retry failed"
],
"where": "apps/agent/src/ui/TaskGraphCard.tsx, apps/agent/src/core/task-graph.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-08",
"area": "The agent",
"name": "Run inspector",
"steps": [
"Open a run",
"read big step count",
"scan step list",
"read trace on shared time axis",
"check what it can touch",
"read receipt"
],
"where": "apps/agent/src/ui/RunView.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-09",
"area": "The agent",
"name": "Pause, cancel, take over a run",
"steps": [
"Run row",
"Pause, Stop or Take over",
"agent halts safely",
"Resume or Hand back"
],
"where": "agent.run.pause.v1, agent.run.cancel.v1",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-10",
"area": "The agent",
"name": "Side panel",
"steps": [
"Open panel",
"current task steps, what it is allowed for this task, compact composer",
"header switches bots and recent chats"
],
"where": "apps/agent/src/ui/Panel.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-11",
"area": "The agent",
"name": "Tasks page",
"steps": [
"Open Tasks",
"every run in progress, queued for a slot, recent, 7-day usage",
"open or stop"
],
"where": "apps/agent/src/ui/Tasks.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-12",
"area": "The agent",
"name": "Choose autonomy mode",
"steps": [
"Composer or Settings › Agent and access",
"Ask, Full or Read",
"applies to this chat or as default",
"badge shows mode"
],
"where": "ui/shell/src/pages/settings/AgentAccess.tsx, ui/shell/src/pages/settings/core.ts (AGENT_MODES)",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-13",
"area": "The agent",
"name": "Approval card in the thread",
"steps": [
"Run needs permission",
"AskCard shows what and why",
"Review opens the shell dialog over the pane",
"Allow or Deny",
"run continues"
],
"where": "apps/agent/src/ui/AskCard.tsx, apps/agent/src/ui/askBridge.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-14",
"area": "The agent",
"name": "Agent asks a question",
"steps": [
"Agent pauses with question and choices",
"answer inline",
"run continues"
],
"where": "apps/agent/src/ui/AskCard.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-15",
"area": "The agent",
"name": "Always allow or deny: rules",
"steps": [
"Settings",
"Agent and access",
"Add rule (action or app, Allow/Ask/Deny, scope)",
"list with edit and remove",
"effective immediately"
],
"where": "ui/shell/src/pages/settings/AgentAccess.tsx, ui/shell/src/pages/settings/rules.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-16",
"area": "The agent",
"name": "Org policy caps the agent",
"steps": [
"Org sets mode or rules",
"row shows \"Set by your organisation\"",
"control locked with reason"
],
"where": "ui/shell/src/pages/settings/AgentAccess.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-17",
"area": "The agent",
"name": "Inspector beside the thread",
"steps": [
"Open inspector beside thread",
"switch tabs: run, plan, changed files",
"model context and pinned context",
"permission rules",
"bot health"
],
"where": "apps/agent/src/ui/Inspector.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-18",
"area": "The agent",
"name": "What this run received",
"steps": [
"Context review above composer",
"see files, memory and attachments sent",
"remove an item",
"run"
],
"where": "apps/agent/src/ui/ContextReviewPanel.tsx, apps/agent/src/core/context-review.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-19",
"area": "The agent",
"name": "Review a diff",
"steps": [
"Step with file change",
"inline diff (line numbers, spoken added/removed)",
"open in Editor review"
],
"where": "apps/agent/src/ui/DiffView.tsx, apps/editor/src/ReviewPanel.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-20",
"area": "The agent",
"name": "Change set: approve, reject, revert",
"steps": [
"Dry run proposes writes",
"card lists exact write set and per-file outcome (not atomic)",
"Approve, Reject or Revert"
],
"where": "apps/agent/src/ui/ChangeSetCard.tsx, apps/agent/src/core/change-set.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-21",
"area": "The agent",
"name": "Changes pane (git)",
"steps": [
"Open Changes",
"files with diffs (unstaged, staged, vs base)",
"stage, unstage, discard, commit"
],
"where": "apps/agent/src/ui/ChangesPane.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-22",
"area": "The agent",
"name": "Checkpoint and rewind",
"steps": [
"Files",
"New checkpoint before edits",
"later Rewind to a turn",
"diff of what changes",
"restore files (and tab)"
],
"where": "apps/files, apps/agent/src/ui/rewind.ts, apps/agent/src/core/rewind-files.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-23",
"area": "The agent",
"name": "Fork or branch a chat",
"steps": [
"Message menu",
"Fork from here",
"new chat with history up to there",
"compare branches"
],
"where": "apps/agent/src/core/branch.ts, apps/agent/src/ui/run/branches.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-24",
"area": "The agent",
"name": "Chat timeline",
"steps": [
"Inspector",
"Timeline",
"messages, runs, requests, failures, checkpoints, forks by day",
"click scrolls thread"
],
"where": "apps/agent/src/ui/TimelinePane.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-25",
"area": "The agent",
"name": "Worktree thread",
"steps": [
"New worktree thread",
"pick repo and branch",
"chat works in its own folder",
"merge or discard"
],
"where": "apps/agent/src/ui/WorktreeDialog.tsx, apps/agent/src/core/worktree.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-26",
"area": "The agent",
"name": "Memory sheet",
"steps": [
"Open Memory",
"items by type (fact, preference, episode, procedure), scope and source",
"edit, pin, move scope, forget",
"export"
],
"where": "apps/agent/src/ui/MemorySheet.tsx, core/memory/*",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-27",
"area": "The agent",
"name": "Suggested memories",
"steps": [
"Proposal or item learned after a page tried to instruct the agent",
"waits under Suggested",
"Accept or Dismiss"
],
"where": "apps/agent/src/ui/MemorySheet.tsx, DECISIONS D17",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-28",
"area": "The agent",
"name": "Memory files, history and tidy",
"steps": [
"Memory",
"Files shows the folder view",
"History lists changes",
"\"Undo this tidy\" reverts a whole dream pass",
"set apply, propose or off"
],
"where": "apps/agent/src/core/memory/files.ts, apps/agent/src/core/memory/dream.ts, DECISIONS D40-D41",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-29",
"area": "The agent",
"name": "Share to team memory",
"steps": [
"Memory item",
"Share to team memory",
"confirm what leaves",
"appears in team store (admins cannot read private memory)"
],
"where": "DECISIONS D19, docs/PORTAL_API.md § Organisation knowledge",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-30",
"area": "The agent",
"name": "Skills",
"steps": [
"Type /",
"pick a skill or \"Save as skill\" from a finished run",
"team skills from org appear"
],
"where": "apps/agent/src/core/skills.ts, docs/PORTAL_API.md § Team skills",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-31",
"area": "The agent",
"name": "Delete a chat",
"steps": [
"Chat menu",
"Delete",
"sheet says what goes and what stays, choices for what only this chat taught and files made",
"confirm"
],
"where": "apps/agent/src/ui/DeleteConfirm.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-32",
"area": "The agent",
"name": "Export a run or trace",
"steps": [
"Run",
"Export",
"trace JSON or chat export",
"file saved"
],
"where": "apps/agent/src/ui/trace-export.ts, apps/agent/src/ui/export.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-33",
"area": "The agent",
"name": "Long output viewer",
"steps": [
"Step with long result",
"\"View all\"",
"paged output with search",
"close"
],
"where": "apps/agent/src/ui/run/OutputViewer.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-34",
"area": "The agent",
"name": "Stall, goal and budget prompts",
"steps": [
"Run stalls or hits token budget",
"question card (continue, raise budget, stop)",
"answer"
],
"where": "apps/agent/src/core/stall.ts, apps/agent/src/core/goal.ts, apps/agent/src/ui/Composer.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-35",
"area": "The agent",
"name": "Hooks and agent files",
"steps": [
"Agent app settings",
"command files, agent files, hooks JSON",
"saved",
"run shows hook steps"
],
"where": "apps/agent manifest settings, apps/agent/src/core/hook-config.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-36",
"area": "The agent",
"name": "Parallel helpers",
"steps": [
"Agent delegates sub-tasks",
"Working strip shows each helper, state and time",
"open a helper's run"
],
"where": "apps/agent/src/ui/bots/Working.tsx, apps/agent/src/core/subagents.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-37",
"area": "The agent",
"name": "Playbooks",
"steps": [
"Playbooks page",
"pick revision, fill inputs, check own access",
"start in new chat",
"run held at review points"
],
"where": "apps/agent/src/ui/Playbooks.tsx, apps/agent/src/core/playbooks.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-38",
"area": "The agent",
"name": "Capture a playbook from a run",
"steps": [
"Finished run",
"Save as playbook",
"choose inputs and review points",
"preview",
"publish"
],
"where": "apps/agent/src/ui/Playbooks.tsx (CapturePlaybook)",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-39",
"area": "The agent",
"name": "Ask the agent about this",
"steps": [
"From Terminal, Editor, Reader or Browser",
"\"Ask the Agent about it\" intent",
"panel opens with prefilled prompt and attachment chip"
],
"where": "apps/editor/src/ask.ts, apps/agent manifest intents",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-40",
"area": "The agent",
"name": "Bots home",
"steps": [
"Open Bots",
"cards with avatar state, line, current work and last words, needs-you first",
"templates below",
"empty state offers first bot"
],
"where": "apps/agent/src/ui/bots/Home.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-41",
"area": "The agent",
"name": "Create a bot",
"steps": [
"New bot",
"Start (template or describe)",
"Identity",
"Behaviour",
"First words with live preview",
"Create bot"
],
"where": "apps/agent/src/ui/bots/Create.tsx, apps/agent/src/core/bot-drafting.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-42",
"area": "The agent",
"name": "Bot Studio",
"steps": [
"Open bot",
"Profile, Behaviour, Automation, Test, Activity",
"edit",
"save bar",
"Advanced fold shows what is in use"
],
"where": "apps/agent/src/ui/BotStudio.tsx, apps/agent/src/ui/bots/Advanced.tsx, apps/agent/src/ui/bots/SaveBar.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-43",
"area": "The agent",
"name": "Bot version history",
"steps": [
"Profile",
"History",
"each save with plain-words diff",
"Restore (creates new version, undoable)"
],
"where": "apps/agent/src/ui/bots/History.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-44",
"area": "The agent",
"name": "Bot triggers and schedules",
"steps": [
"Automation",
"add schedule (time zone, next fire times), webhook or event trigger, handoff conditions",
"copy trigger call"
],
"where": "apps/agent/src/ui/bots/Workflow.tsx, apps/agent/src/core/bot-schedules.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-45",
"area": "The agent",
"name": "Test bench",
"steps": [
"Test",
"fire bot against a copy of its world",
"see trigger, prompt, writes it would make, memory change, handoffs",
"saved test case expectations"
],
"where": "apps/agent/src/ui/bots/TestBench.tsx, apps/agent/src/core/bot-test.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-46",
"area": "The agent",
"name": "Run ledger and replay",
"steps": [
"Activity",
"ledger newest first with trigger, cost, end",
"Replay (dry or real) or send to Test bench"
],
"where": "apps/agent/src/ui/bots/Ledger.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-47",
"area": "The agent",
"name": "Bot working memory",
"steps": [
"Memory tab",
"keys",
"edit, add, remove"
],
"where": "apps/agent/src/ui/bots/Memory.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-48",
"area": "The agent",
"name": "Fleet and bot packs",
"steps": [
"Fleet Home",
"every bot's state, one-click ready-made bots",
"import or export .bot.json"
],
"where": "apps/agent/src/ui/bots/Fleet.tsx, apps/agent/src/core/bot-pack.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-49",
"area": "The agent",
"name": "Bot mail",
"steps": [
"Studio",
"bot's address, who it accepts",
"Mail page lists mail, answers, held mail",
"owner starts a held one"
],
"where": "apps/agent/src/ui/MailView.tsx, apps/agent/src/core/mail.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-50",
"area": "The agent",
"name": "Bot takes work from boards",
"steps": [
"Studio",
"Can take work, May assign work, rules",
"Work page lists tasks",
"Start, Post or Turn down"
],
"where": "apps/agent/src/ui/WorkView.tsx, apps/agent/src/core/work.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-51",
"area": "The agent",
"name": "Delete a bot",
"steps": [
"Bot menu",
"Delete",
"dialog names bot and what goes (picture, memory, triggers, run record)",
"Cancel has focus",
"confirm"
],
"where": "apps/agent/src/ui/DeleteConfirm.tsx, apps/agent/src/ui/bots/Confirm.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-52",
"area": "The agent",
"name": "Bot picture and past chats",
"steps": [
"Profile",
"picture seed or upload; Start fresh files old chat",
"Past chats list, read-only"
],
"where": "apps/agent/src/ui/bots/ProfileTab.tsx, apps/agent/src/ui/bots/PastChats.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-53",
"area": "The agent",
"name": "Connect an external agent (MCP)",
"steps": [
"Settings › Connected agents",
"copy command (Claude Code, Codex, Cursor, any stdio or HTTP)",
"run it",
"\"wants to connect to Mini\" request",
"Approve",
"tools appear"
],
"where": "ui/shell/src/pages/settings/Agents.tsx, docs/EXTERNAL_AGENTS.md",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-54",
"area": "The agent",
"name": "Approve an external agent's action",
"steps": [
"Agent calls tool",
"request names agent, app, action, inputs",
"Allow, Allow for this task, Deny",
"agent waits up to 2 min (mini_wait_request)"
],
"where": "docs/EXTERNAL_AGENTS.md, pages/requests",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-55",
"area": "The agent",
"name": "Review and revoke connected agents",
"steps": [
"Connected agents list",
"last seen, token via HTTP",
"Revoke",
"next call fails and next start asks again"
],
"where": "ui/shell/src/pages/settings/Agents.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-56",
"area": "The agent",
"name": "Filter Activity by agent",
"steps": [
"Activity",
"filter actor",
"external agent's calls with results",
"export JSON"
],
"where": "ui/shell/src/pages/activity/index.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-57",
"area": "The agent",
"name": "Choose the agent harness",
"steps": [
"Settings › Models",
"built-in loop, ACP agent, Claude Code, Codex or Pi",
"turn runs through it with shared plan and approvals"
],
"where": "docs/AGENT_HARNESSES.md",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-58",
"area": "The agent",
"name": "Register an ACP agent",
"steps": [
"Models",
"Register agent provider",
"name, command, args",
"Check (models, sign-in offered)",
"allow turns"
],
"where": "ui/shell/src/pages/settings/Models.tsx, ui/shell/src/pages/settings/AcpRegistry.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-59",
"area": "The agent",
"name": "External harness asks permission",
"steps": [
"Claude Code or Codex wants a tool",
"request with up to 8 choices",
"allow once, always or reject",
"time waiting not counted"
],
"where": "docs/AGENT_HARNESSES.md",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-60",
"area": "The agent",
"name": "Connect a model provider",
"steps": [
"Models",
"detected on this Mac or Add provider",
"key or local runtime",
"Test connection",
"routing per task"
],
"where": "ui/shell/src/pages/settings/Models.tsx, ui/shell/src/pages/settings/modelsLogic.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-61",
"area": "The agent",
"name": "Add an MCP server (client)",
"steps": [
"Settings › MCP servers",
"Add server (stdio or HTTP)",
"keys and tokens in Vault",
"consent for its tools",
"appears in tool list"
],
"where": "ui/shell/src/pages/settings/McpServers.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-62",
"area": "The agent",
"name": "Run a recipe",
"steps": [
"Recipes",
"pick recipe",
"fill inputs",
"confirm what will happen",
"run",
"result and activity entry"
],
"where": "apps/recipes/src/ui/Detail.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-63",
"area": "The agent",
"name": "Make a routine",
"steps": [
"Recipe",
"Make a routine",
"schedule, bot, notify choice (toast, island, none)",
"saved",
"listed in next routines"
],
"where": "apps/recipes/src/ui/RoutineSheet.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-64",
"area": "The agent",
"name": "Pause, resume, run now, delete a routine",
"steps": [
"Routine row",
"Pause, Resume, Run now or Delete",
"status updates",
"history"
],
"where": "recipes.routine.* actions",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-65",
"area": "The agent",
"name": "Routine failed",
"steps": [
"Run errors",
"island alert \"A routine did not finish\"",
"open Recipes",
"history shows failed step and reason",
"Run again"
],
"where": "apps/recipes manifest topbar.activities",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-66",
"area": "The agent",
"name": "Author a recipe",
"steps": [
"New recipe",
"steps over Notes, Browser, Terminal, Editor, Team board",
"inputs",
"save",
"appears in palette"
],
"where": "apps/recipes/src/ui/Editor.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-67",
"area": "The agent",
"name": "Event-triggered recipe",
"steps": [
"Recipe",
"Trigger on event",
"pick app event",
"fires when event happens",
"heartbeat view"
],
"where": "recipes.trigger.event.v1, apps/recipes/src/ui/Heartbeat.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-68",
"area": "The agent",
"name": "See and steer the agent on a page",
"steps": [
"Agent browses a tab",
"control bar shows what it is doing",
"Pause, Take over, Hand back, Stop",
"page shows agent cursor, highlight, frame"
],
"where": "apps/browser/src/ui/ControlBar.tsx, apps/browser/src/overlay.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-69",
"area": "The agent",
"name": "Page prompts during an agent run",
"steps": [
"Page asks permission, dialog or sign-in",
"agent answers alerts and denies permissions",
"hands over the rest",
"prompt stays alive while person decides"
],
"where": "DECISIONS D20, apps/browser/src/agentGuard.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-70",
"area": "The agent",
"name": "Agent visits in history",
"steps": [
"Agent browses",
"history rows marked as the agent's",
"agent tabs use own identity",
"approve per-run access to personal tabs"
],
"where": "DECISIONS D7, apps/browser/src/core/ownership.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-71",
"area": "The agent",
"name": "Prompt-injection guard",
"steps": [
"Page text wrapped as untrusted",
"scan flags instruction",
"run escalates to Ask even in Full",
"memory proposal held"
],
"where": "apps/browser/src/core/injection.ts, agent apps/agent/src/core/guard.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-72",
"area": "The agent",
"name": "Activity log",
"steps": [
"Open Activity",
"summary cards, heat grid, filter by actor/app/result",
"event sheet with redacted secrets",
"export JSON"
],
"where": "ui/shell/src/pages/activity/index.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-73",
"area": "The agent",
"name": "Agent builds a widget",
"steps": [
"Ask agent \"build me a widget for X\"",
"it calls dashboard.widget.add",
"Dashboard inbox turns it into a widget",
"Edit or remove"
],
"where": "apps/dashboard/src/core/inbox.ts",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-74",
"area": "The agent",
"name": "Research mode",
"steps": [
"Toggle Research",
"many steps in a separate store",
"cited report"
],
"where": "new (PARITY H21; composer toggle exists)",
"isNew": true,
"page": "agent.html"
},
{
"id": "AGT-75",
"area": "The agent",
"name": "Watchers",
"steps": [
"Watch a page on a schedule",
"diff text or selector",
"notify or run task"
],
"where": "new (PARITY H13)",
"isNew": true,
"page": "agent.html"
},
{
"id": "AGT-76",
"area": "The agent",
"name": "Agent over Slack, Telegram, Discord",
"steps": [
"Pair Slack, Telegram or Discord with a code (Connect / Don't connect)",
"send a task from chat",
"status and the four-cell card mirror back with the same verbs",
"send, pay and delete open Mini or the Companion to approve"
],
"where": "new (PARITY H27)",
"isNew": true,
"page": "agent.html"
},
{
"id": "AGT-77",
"area": "The agent",
"name": "Computer use",
"steps": [
"Grant desktop access",
"agent sees screen and acts",
"approvals per app",
"stop"
],
"where": "new (PARITY H23)",
"isNew": true,
"page": "agent.html"
},
{
"id": "AGT-78",
"area": "The agent",
"name": "Team bots and shared compute",
"steps": [
"Portal team bots listed",
"use one",
"work routes to shared compute pool with budget shown"
],
"where": "apps/portal apps/portal/src/sections/TeamBots.tsx, apps/portal/src/sections/Compute.tsx",
"isNew": false,
"page": "agent.html"
},
{
"id": "AGT-79",
"area": "The agent",
"name": "Joint run across teams",
"steps": [
"Start joint run with another team",
"both approve",
"progress",
"reconcile or cancel"
],
"where": "apps/portal apps/portal/src/sections/JointRuns.tsx, docs/PORTAL_API.md § Joint runs",
"isNew": false,
"page": "agent.html"
},
{
"id": "APP-NOTES-01",
"area": "App: Notes",
"name": "Create a note",
"steps": [
"Top-bar New note (or ⌘N, or \"Save to Notes\" intent)",
"empty note focused",
"type Markdown",
"autosaved",
"row in list and sidebar"
],
"where": "apps/notes/src/App.tsx, manifest topbar",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-02",
"area": "App: Notes",
"name": "Edit with checklists, #tags and [[links]]",
"steps": [
"Type \"- [ ]\"",
"checkbox; \"#tag\"",
"tag chip; \"[[\"",
"note picker",
"link",
"backlinks shown"
],
"where": "apps/notes/src/markdown.tsx, apps/notes/src/core.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-03",
"area": "App: Notes",
"name": "Search notes",
"steps": [
"Top-bar Search",
"type",
"results with excerpt",
"open"
],
"where": "notes.search.open.v1, apps/notes/src/App.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-04",
"area": "App: Notes",
"name": "Pin a note",
"steps": [
"Row menu",
"Pin",
"pinned section on top and Pinned widget"
],
"where": "notes.widget.pinned.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-05",
"area": "App: Notes",
"name": "Delete, trash and restore",
"steps": [
"Delete",
"note moves to Trash (not permanent)",
"Trash view",
"Restore or Empty trash"
],
"where": "notes.trash.list.v1, notes.restore.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-06",
"area": "App: Notes",
"name": "Revisions",
"steps": [
"Note",
"History",
"revisions list with times",
"preview diff",
"Restore revision"
],
"where": "notes.revisions.list.v1, notes.revisions.restore.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-07",
"area": "App: Notes",
"name": "Two versions disagree (conflict)",
"steps": [
"Banner above editor \"two versions disagree\"",
"compare",
"Keep mine, Keep theirs or Merge",
"nothing saved until a button is pressed"
],
"where": "apps/notes/src/ConflictBanner.tsx, apps/notes/src/conflict.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-08",
"area": "App: Notes",
"name": "Project brief",
"steps": [
"In a team project open Brief",
"shared sections",
"↑↓ choose, Enter edits",
"shows who else edits",
"compare and recover kept drafts"
],
"where": "apps/notes/src/BriefPanel.tsx, apps/notes/src/brief.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-09",
"area": "App: Notes",
"name": "Team notes live",
"steps": [
"In org workspace notes are room entries",
"see teammates' edits and pinned order live",
"offline edits wait and merge"
],
"where": "apps/notes/src/collab.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-10",
"area": "App: Notes",
"name": "Agent reads and writes notes",
"steps": [
"Agent calls notes.create/update/search",
"change appears in list with agent marker",
"revert via revision"
],
"where": "apps/notes/manifest.json actions",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-NOTES-11",
"area": "App: Notes",
"name": "Export a note",
"steps": [
"Note menu",
"Export as Markdown, HTML, PDF, DOCX or print",
"file saved"
],
"where": "new (docs/research/notes-formatting-export.md, DECISIONS D2)",
"isNew": true,
"page": "apps.html"
},
{
"id": "APP-NOTES-12",
"area": "App: Notes",
"name": "Sort notes",
"steps": [
"Settings",
"Sort by recent or title",
"list reorders"
],
"where": "apps/notes/manifest.json settings",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-01",
"area": "App: Team board",
"name": "Open the board",
"steps": [
"Open Team board",
"columns To do, Doing, Done (admin-defined)",
"cards with fields"
],
"where": "apps/teamboard/src/Board.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-02",
"area": "App: Team board",
"name": "Create a task",
"steps": [
"New task (or \"Add to the team board\" intent)",
"title, notes, due, assignee person or agent",
"card appears live"
],
"where": "teamboard.task.create.v1, apps/teamboard/src/App.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-03",
"area": "App: Team board",
"name": "Move a card",
"steps": [
"Drag between columns (or keys)",
"status changes",
"live for others",
"undo toast"
],
"where": "apps/teamboard/src/undo.ts, apps/teamboard/src/keys.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-04",
"area": "App: Team board",
"name": "Open the task sheet",
"steps": [
"Click card",
"sheet with fields, comments, history, decision panel",
"edit",
"Save"
],
"where": "apps/teamboard/src/TaskSheet.tsx, apps/teamboard/src/DecisionPanel.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-05",
"area": "App: Team board",
"name": "Comment and mention",
"steps": [
"Task sheet",
"comment box",
"@name",
"posted",
"mentioned person gets inbox item"
],
"where": "apps/teamboard/src/Collaboration.tsx, crates/mini-portal/src/mentions.rs",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-06",
"area": "App: Team board",
"name": "Table view",
"steps": [
"Switch to Table",
"sortable columns",
"inline edit",
"filters"
],
"where": "apps/teamboard/src/TableView.tsx, apps/teamboard/src/table.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-07",
"area": "App: Team board",
"name": "Timeline view",
"steps": [
"Switch to Timeline",
"tasks by dates with milestones",
"drag to reschedule"
],
"where": "apps/teamboard/src/TimelineView.tsx, apps/teamboard/src/Milestones.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-08",
"area": "App: Team board",
"name": "Search and triage",
"steps": [
"Type in search",
"pick quick filters (mine, overdue, blocked)",
"board or table narrows",
"clear filters"
],
"where": "apps/teamboard/src/triage.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-09",
"area": "App: Team board",
"name": "My tasks",
"steps": [
"Open Mine",
"my open tasks across projects",
"mark done"
],
"where": "apps/teamboard views mine, apps/teamboard/src/MyTasks.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-10",
"area": "App: Team board",
"name": "Portfolio",
"steps": [
"Open Portfolio",
"several projects in one view",
"progress, risks, dependencies"
],
"where": "apps/teamboard/src/Portfolio.tsx, apps/teamboard/src/portfolio-model.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-11",
"area": "App: Team board",
"name": "Run a card with the Agent",
"steps": [
"Card",
"Run with Agent",
"ready-to-review prompt opens in Agent panel",
"agent works and comments"
],
"where": "apps/teamboard/src/handoff.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-12",
"area": "App: Team board",
"name": "Blocked task",
"steps": [
"Card depends on unfinished work",
"stays",
"\"Start anyway?\" question names what it waits on",
"confirm or cancel"
],
"where": "apps/teamboard/src/Blocked.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-13",
"area": "App: Team board",
"name": "Board settings (admin)",
"steps": [
"Board settings",
"fields, columns, card fields",
"live card preview",
"save at project, workspace or org level"
],
"where": "apps/teamboard/src/BoardSettings.tsx, docs/PORTAL_API.md § Custom fields",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-14",
"area": "App: Team board",
"name": "Choose a board template",
"steps": [
"First admin visit card \"Choose a template for your boards\"",
"preview",
"apply",
"or keep"
],
"where": "apps/teamboard/src/Templates.tsx, crates/mini-portal/src/boardtpl.rs",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-15",
"area": "App: Team board",
"name": "Share the board as a snapshot",
"steps": [
"Board",
"Share snapshot",
"read what is included (≤256 KB)",
"send to org",
"teammates view read-only"
],
"where": "apps/teamboard/src/snapshot.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-16",
"area": "App: Team board",
"name": "Personal board in a local workspace",
"steps": [
"Local workspace",
"board kept on this device",
"same views, no portal"
],
"where": "apps/teamboard/src/personal.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-TEAM-17",
"area": "App: Team board",
"name": "Keyboard shortcuts",
"steps": [
"Press ?",
"shortcut dialog opens",
"learn keys (j/k move, e edit)",
"use them on the board",
"Esc closes"
],
"where": "apps/teamboard/src/Overlays.tsx, apps/teamboard/src/keys.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SCHED-01",
"area": "App: Schedule",
"name": "See the week",
"steps": [
"Open Schedule",
"week grid with events at real times",
"today highlighted",
"next/previous week"
],
"where": "apps/schedule/src/WeekGrid.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SCHED-02",
"area": "App: Schedule",
"name": "Add an event",
"steps": [
"Click a slot",
"event dialog",
"title, type (meeting, brainstorm, build session, review), time, repeat, Only me",
"errors named next to fields",
"Save"
],
"where": "apps/schedule/src/EventDialog.tsx, apps/schedule/src/form.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SCHED-03",
"area": "App: Schedule",
"name": "Edit or delete a repeating event",
"steps": [
"Open event",
"change",
"this event or all",
"Save or Delete"
],
"where": "apps/schedule/src/EventDialog.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SCHED-04",
"area": "App: Schedule",
"name": "Join a live event in Mini",
"steps": [
"Event",
"Join in Mini",
"opens the live session in Creative with host and countdown"
],
"where": "apps/schedule/src/live.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SCHED-05",
"area": "App: Schedule",
"name": "Other apps' dates as overlays",
"steps": [
"Toggle overlays",
"due tasks, check-ins and focus blocks appear beside events (read-only)",
"click one to open its app",
"toggle off"
],
"where": "apps/schedule/src/overlays.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SCHED-06",
"area": "App: Schedule",
"name": "Next widget",
"steps": [
"Open Widget Gallery",
"find Schedule \"Next\"",
"Add to sidebar or Dashboard",
"tile shows next event",
"click opens Schedule"
],
"where": "schedule.widget.next.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SCHED-07",
"area": "App: Schedule",
"name": "Only me events",
"steps": [
"Open event dialog",
"mark Only me",
"save",
"event stays on this device",
"teammates never see it"
],
"where": "apps/schedule/src/EventDialog.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CHECK-01",
"area": "App: Check-ins",
"name": "Draft a check-in",
"steps": [
"Open Check-ins",
"Draft",
"gathers project facts",
"edit text",
"preview"
],
"where": "checkin.draft.v1, apps/checkin/src/App.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CHECK-02",
"area": "App: Check-ins",
"name": "Post a check-in",
"steps": [
"Draft",
"Post",
"goes to project channel",
"latest shows in widget"
],
"where": "checkin.post.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CHECK-03",
"area": "App: Check-ins",
"name": "Set up a recurring project check",
"steps": [
"Check panel",
"Preview what it gathers and who reads it",
"schedule weekly",
"Save"
],
"where": "apps/checkin/src/CheckPanel.tsx, apps/checkin/src/projectcheck.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CHECK-04",
"area": "App: Check-ins",
"name": "Inspect a check run",
"steps": [
"Panel",
"run history",
"what it gathered, what failed, who saw it",
"approve if it waits"
],
"where": "checkin.check.approve.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CHECK-05",
"area": "App: Check-ins",
"name": "Pause, run now, remove a check",
"steps": [
"Open check row",
"Pause",
"Resume or Run now",
"read run result",
"Remove with confirm"
],
"where": "checkin.check.* actions",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CHECK-06",
"area": "App: Check-ins",
"name": "Release readiness review",
"steps": [
"Open readiness",
"evidence from project",
"sign-off status",
"open record in Portal"
],
"where": "apps/checkin manifest description, Portal Releases",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-FOCUS-01",
"area": "App: Focus",
"name": "Start a focus block",
"steps": [
"Open Focus (or \"Start a focus block\" intent)",
"title and minutes (preset)",
"Start",
"island shows countdown"
],
"where": "focus.session.start.v1, apps/focus/src/App.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-FOCUS-02",
"area": "App: Focus",
"name": "Pause, resume, cancel",
"steps": [
"Island or Focus view",
"Pause",
"Resume",
"or Cancel with confirm"
],
"where": "focus.session.pause/resume/cancel",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-FOCUS-03",
"area": "App: Focus",
"name": "Block ends",
"steps": [
"Alarm",
"notification",
"Complete",
"short digest saved"
],
"where": "focus.session.alarm.v1, digest.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-FOCUS-04",
"area": "App: Focus",
"name": "Save and use presets",
"steps": [
"Presets list",
"save new (name, minutes, category)",
"one tap starts"
],
"where": "focus.presets.save.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-FOCUS-05",
"area": "App: Focus",
"name": "Link a block to a planned hour",
"steps": [
"From Capital planned hour",
"Start focus",
"linkedHourId set",
"completion updates the hour"
],
"where": "focus intent map linkedHourId",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-FOCUS-06",
"area": "App: Focus",
"name": "Digest history",
"steps": [
"Open digests",
"list of finished blocks by day",
"open one",
"read summary and linked hour"
],
"where": "focus.digest.list.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-01",
"area": "App: Dashboard",
"name": "Open the Dashboard",
"steps": [
"Start Mini or open Dashboard",
"greeting and ask box",
"Needs you list",
"widgets grid",
"pulse strip and setup checklist if any"
],
"where": "apps/dashboard/src/ui/App.tsx, apps/dashboard/src/core/builtins.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-02",
"area": "App: Dashboard",
"name": "Ask the agent from the Dashboard",
"steps": [
"Type in ask box",
"Enter",
"Agent panel opens with the prompt"
],
"where": "apps/dashboard/src/core/prompt.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-03",
"area": "App: Dashboard",
"name": "Edit mode: add a widget",
"steps": [
"Edit",
"Catalog panel",
"every widget of every app drawn from static preview",
"drag onto grid (drop slot shows cells)",
"size s, m, l, xl"
],
"where": "apps/dashboard/src/ui/Catalog.tsx, apps/dashboard/src/ui/Grid.tsx, apps/dashboard/src/core/grid.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-04",
"area": "App: Dashboard",
"name": "Widget gallery from Dashboard",
"steps": [
"Open Gallery",
"search",
"add a widget from an app not yet installed (install prompt)"
],
"where": "apps/dashboard/src/ui/Gallery.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-05",
"area": "App: Dashboard",
"name": "Build your own widget",
"steps": [
"Builder",
"pick data action or source",
"map fields",
"chart or list",
"style (glass, flat)",
"save",
"appears on grid"
],
"where": "apps/dashboard/src/ui/Builder.tsx, apps/dashboard/src/ui/EditWidget.tsx, apps/dashboard/src/core/mapping.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-06",
"area": "App: Dashboard",
"name": "Pin an action as a tile",
"steps": [
"Catalog",
"action:<app>:<id>",
"tile with one button",
"runs as the viewer; destructive actions ask every time"
],
"where": "apps/dashboard/src/ui/ActionTile.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-07",
"area": "App: Dashboard",
"name": "Today briefing",
"steps": [
"Today widget",
"six lines: waiting, running, coming up",
"missing apps become quiet lines"
],
"where": "apps/dashboard/src/core/briefing.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-08",
"area": "App: Dashboard",
"name": "Suggested widgets",
"steps": [
"Suggested shelf shows a card (app, widget, reason ≤80 chars)",
"Add, Build one, Not now or Don't suggest this",
"shelf updates",
"nothing added without a click"
],
"where": "apps/dashboard/src/ui/Suggested.tsx, ui/shell/src/state/suggestions.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-09",
"area": "App: Dashboard",
"name": "Switch layout preset",
"steps": [
"Open Presets",
"pick a whole dashboard",
"preview",
"apply in one click (or \"add Today and Bot fleet\")",
"undo"
],
"where": "apps/dashboard/src/core/presets.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-10",
"area": "App: Dashboard",
"name": "Team dashboard",
"steps": [
"Org sets team layout",
"members see fixed layout (or suggested)",
"cannot change when fixed"
],
"where": "apps/dashboard/src/core/orgPolicy.ts, apps/dashboard/src/core/layoutPart.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-11",
"area": "App: Dashboard",
"name": "Needs you (live)",
"steps": [
"Requests and questions listed",
"latest text, never latched",
"Approve/Deny inline or open Requests"
],
"where": "apps/dashboard/src/core/inbox.ts, apps/dashboard/src/ui/builtins.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-12",
"area": "App: Dashboard",
"name": "Redacted widgets",
"steps": [
"Lock Mini or turn on Presenting",
"widgets redraw with bars instead of private text",
"unlock or stop presenting",
"text returns"
],
"where": "apps/dashboard/src/ui/Redacted.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-DASH-13",
"area": "App: Dashboard",
"name": "Widget refresh and failure",
"steps": [
"Each widget refreshes on its own interval",
"one fails",
"tile shows state line",
"Retry",
"hidden Dashboard stops refreshing"
],
"where": "apps/dashboard/src/core/scheduler.ts, Settings › Diagnostics › Widgets",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CAP-01",
"area": "App: Capital",
"name": "Plan the next hour",
"steps": [
"Today view",
"plan hour (task, category, expected leverage)",
"saved",
"Next hour widget"
],
"where": "capital.hour.plan.v1, apps/capital/src/TodayView.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CAP-02",
"area": "App: Capital",
"name": "Close an hour",
"steps": [
"End of hour",
"close with reflection and outcome",
"no streaks or scores shown"
],
"where": "capital.hour.close.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CAP-03",
"area": "App: Capital",
"name": "Backlog",
"steps": [
"Open Backlog",
"add item",
"update fields",
"complete it",
"delete with confirm"
],
"where": "apps/capital/src/BacklogView.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CAP-04",
"area": "App: Capital",
"name": "Agent queue",
"steps": [
"Queue a backlog item for the agent",
"task list shows status",
"update or review result"
],
"where": "apps/capital/src/AgentQueueView.tsx, capital.task.queue.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CAP-05",
"area": "App: Capital",
"name": "Weekly patterns",
"steps": [
"Open Patterns",
"read weekly leverage chart",
"read notes (no guilt messages, no single score)",
"adjust next week's plan"
],
"where": "apps/capital/src/PatternsView.tsx, capital.analytics.weekly.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CAP-06",
"area": "App: Capital",
"name": "Promote to Team board",
"steps": [
"Backlog item",
"Promote",
"dialog shows what leaves",
"creates a team task"
],
"where": "apps/capital/src/PromoteDialog.tsx, capital.promote.teamboard.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CAP-07",
"area": "App: Capital",
"name": "Back up and restore",
"steps": [
"Backup view",
"Export file",
"later Import",
"merges"
],
"where": "apps/capital/src/BackupView.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CANVAS-01",
"area": "App: Canvas",
"name": "Draw on the board",
"steps": [
"Pick tool (rectangle, ellipse, text, frame)",
"draw",
"select and drag",
"everyone's cursors and selections live"
],
"where": "apps/canvas/src/App.tsx, apps/canvas/src/tools.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CANVAS-02",
"area": "App: Canvas",
"name": "Chat on the canvas",
"steps": [
"Open chat panel",
"@people",
"send (waits offline)",
"read mark moves"
],
"where": "apps/canvas/src/ChatPanel.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CANVAS-03",
"area": "App: Canvas",
"name": "Comment on a frame",
"steps": [
"Select a frame",
"Feedback panel",
"thread and composer",
"resolve; removed frames marked"
],
"where": "apps/canvas/src/FeedbackPanel.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CANVAS-04",
"area": "App: Canvas",
"name": "Run a workshop",
"steps": [
"Workshop panel",
"ideas (drafts private)",
"review and vote (revealed)",
"decide (frozen)"
],
"where": "apps/canvas/src/WorkshopPanel.tsx, apps/canvas/src/workshop.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CANVAS-05",
"area": "App: Canvas",
"name": "Local canvas",
"steps": [
"Open Canvas in a local workspace",
"draw as usual",
"note says it stays on this device",
"no collaborators or presence shown"
],
"where": "manifest description",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CANVAS-06",
"area": "App: Canvas",
"name": "Read-only member",
"steps": [
"Viewer without write role opens the board",
"tools are disabled",
"reason shown",
"request access or leave"
],
"where": "apps/canvas/src/collab.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CREATE-01",
"area": "App: Creative",
"name": "Start a session",
"steps": [
"Home",
"New session",
"type (brainstorm, build, review, meeting), title",
"board of cards opens"
],
"where": "apps/creative/src/Home.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CREATE-02",
"area": "App: Creative",
"name": "Sort and vote on cards",
"steps": [
"Add cards",
"drag into groups",
"vote",
"results shown"
],
"where": "apps/creative/src/Session.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CREATE-03",
"area": "App: Creative",
"name": "Host a live session",
"steps": [
"Start live",
"host, countdown, people list",
"raise hand, react",
"host puts a card on screen for all"
],
"where": "apps/creative/src/Session.tsx, apps/creative/src/rooms.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-CREATE-04",
"area": "App: Creative",
"name": "Join from Schedule",
"steps": [
"Schedule event",
"Join in Mini",
"lands on the session"
],
"where": "apps/schedule/src/live.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-MOLD-01",
"area": "App: Moldable",
"name": "First run coach",
"steps": [
"Open Moldable",
"coach strip above editor",
"steps tick themselves as you use the Playground"
],
"where": "apps/moldable/src/ui/Coach.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-MOLD-02",
"area": "App: Moldable",
"name": "Play with a script",
"steps": [
"Playground",
"write a small script",
"run",
"result strip and variables left behind"
],
"where": "apps/moldable/src/ui/Playground.tsx, core/lang/*",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-MOLD-03",
"area": "App: Moldable",
"name": "Custom view of a live object",
"steps": [
"Inspect object",
"write a view script",
"views switch in ViewHost",
"save as tool"
],
"where": "apps/moldable/src/ui/ViewHost.tsx, apps/moldable/src/ui/ToolEditor.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-MOLD-04",
"area": "App: Moldable",
"name": "Notebook pages",
"steps": [
"Pages list",
"new page",
"snippets and rich text with links",
"save"
],
"where": "apps/moldable/src/ui/Notebook.tsx, apps/moldable/src/ui/NotebookPage.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-MOLD-05",
"area": "App: Moldable",
"name": "Spotter search",
"steps": [
"Open Spotter",
"type",
"hits across pages, tools, examples, files"
],
"where": "apps/moldable/src/ui/Spotter.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-MOLD-06",
"area": "App: Moldable",
"name": "Run examples as checks",
"steps": [
"Examples",
"run all",
"pass/fail per example"
],
"where": "apps/moldable/src/ui/Examples.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-MOLD-07",
"area": "App: Moldable",
"name": "Debugger",
"steps": [
"Open a script in Playground",
"set breakpoint or step",
"watch variables",
"read call stack",
"continue or stop"
],
"where": "apps/moldable/src/ui/Debugger.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-MOLD-08",
"area": "App: Moldable",
"name": "Browse files",
"steps": [
"Files tab",
"file tree",
"open source with views"
],
"where": "apps/moldable/src/ui/FilesTab.tsx, apps/moldable/src/ui/FileTree.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SYSMON-01",
"area": "App: System Monitor",
"name": "See live usage",
"steps": [
"Open System Monitor",
"memory, CPU, disk charts",
"refresh interval 2/5/10 s"
],
"where": "apps/sysmon/src/ui/App.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SYSMON-02",
"area": "App: System Monitor",
"name": "Copy diagnostics for support",
"steps": [
"Diagnostics page",
"Copy report",
"pasted to support"
],
"where": "apps/sysmon/src/core/report.ts",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SYSMON-03",
"area": "App: System Monitor",
"name": "Clear cache",
"steps": [
"Diagnostics",
"disk use by area",
"Clear cache",
"size drops"
],
"where": "sysmon.cache.clear.v1",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SYSMON-04",
"area": "App: System Monitor",
"name": "Compact status in sidebar",
"steps": [
"Open System Monitor in sidebar panel or narrow pane",
"compact view replaces full page",
"read bars and sparklines",
"open full page"
],
"where": "apps/sysmon/src/ui/Compact.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-SYSMON-05",
"area": "App: System Monitor",
"name": "Per-app and per-widget cost",
"steps": [
"Groups widget",
"which apps use what",
"Widgets costs page shows paused widgets and Resume"
],
"where": "sysmon.widget.groups.v1, ui/shell/src/pages/settings/WidgetCosts.tsx",
"isNew": false,
"page": "apps.html"
},
{
"id": "APP-READER-01",
"area": "App: Reader",
"name": "Open a PDF",
"steps": [
"Top-bar Open a PDF (or open.pdf intent, or drag file)",
"file picker",
"document renders in pane"
],
"where": "apps/reader/src/App.tsx, reader.open.picker.v1",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-02",
"area": "App: Reader",
"name": "Read and navigate",
"steps": [
"Scroll pages",
"open thumbnails or outline sidebar",
"go to page",
"progress saved per document",
"resume on next open"
],
"where": "apps/reader/src/view/PageScroller.tsx, apps/reader/src/view/Thumbnails.tsx, reader.progress.save.v1",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-03",
"area": "App: Reader",
"name": "Find in PDF",
"steps": [
"⌘F",
"find bar",
"matches highlighted in page and results list"
],
"where": "apps/reader/src/view/usePageFind.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-04",
"area": "App: Reader",
"name": "Appearance: Light, Dark, Sepia, HDR",
"steps": [
"Toolbar",
"Appearance popover",
"mode, text size",
"page restyles"
],
"where": "apps/reader/src/Chrome.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-05",
"area": "App: Reader",
"name": "Reading view (reflow)",
"steps": [
"Toggle Reading view",
"single column article with headings and tables",
"text size and line height"
],
"where": "apps/reader/src/Reflow.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-06",
"area": "App: Reader",
"name": "Presentation mode",
"steps": [
"Choose Presentation",
"one page on dark backdrop",
"arrows turn pages",
"Esc exits"
],
"where": "apps/reader/src/view/Presentation.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-07",
"area": "App: Reader",
"name": "Print or save a copy",
"steps": [
"Open Print dialog",
"choose current page or range",
"print, or choose Save copy",
"file written"
],
"where": "apps/reader/src/view/PrintDialog.tsx, apps/reader/src/view/useSaveCopy.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-08",
"area": "App: Reader",
"name": "Properties",
"steps": [
"Open Properties sheet",
"read file info",
"read metadata (rendered as text)",
"read page size"
],
"where": "apps/reader/src/Properties.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-09",
"area": "App: Reader",
"name": "Review a document with the team",
"steps": [
"Review panel",
"notes on this revision",
"\"share for review\" shows what leaves",
"send to Portal"
],
"where": "apps/reader/src/ReviewPanel.tsx, apps/reader/src/review.ts, docs/design/document-review.md",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-10",
"area": "App: Reader",
"name": "Open a review note at the passage",
"steps": [
"Portal Document reviews",
"Open in Reader",
"lands at exact revision and passage"
],
"where": "open.review intent",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-11",
"area": "App: Reader",
"name": "Ask the agent about what I read",
"steps": [
"Select text",
"Ask, cite page",
"agent reads, searches and cites"
],
"where": "reader.cite.v1, reader.selection.v1",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-12",
"area": "App: Reader",
"name": "Keyboard shortcuts sheet",
"steps": [
"Press ?",
"shortcut sheet opens",
"groups from the key table",
"find a binding",
"Esc closes"
],
"where": "apps/reader/src/Shortcuts.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-READER-13",
"area": "App: Reader",
"name": "Large book (ranged reads)",
"steps": [
"Open a large PDF",
"pages stream by range",
"no 10 MB limit"
],
"where": "apps/reader/src/ranged.ts, DECISIONS D36",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-FILES-01",
"area": "App: Files",
"name": "Browse and preview",
"steps": [
"Open Files",
"tree of workspace folder",
"click previews file"
],
"where": "apps/files/src/App.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-FILES-02",
"area": "App: Files",
"name": "Find a file",
"steps": [
"Top-bar Find file",
"type",
"open"
],
"where": "files.find.open.v1",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-FILES-03",
"area": "App: Files",
"name": "Create a checkpoint",
"steps": [
"Top-bar New checkpoint",
"name",
"snapshot of tracked files saved"
],
"where": "files.checkpoint.create.v1",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-FILES-04",
"area": "App: Files",
"name": "Compare and restore a checkpoint",
"steps": [
"Checkpoints",
"pick",
"diff per file",
"Restore (rewind)"
],
"where": "files.checkpoint.diff.v1, restore.v1",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-FILES-05",
"area": "App: Files",
"name": "Bookmark folders",
"steps": [
"Select a path",
"Bookmark",
"bookmark appears in Recent files widget",
"click opens it",
"remove bookmark"
],
"where": "files.bookmark.add.v1",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-FILES-06",
"area": "App: Files",
"name": "Off-limits paths",
"steps": [
"Try to open a protected path (keychains, SSH keys, Mini data)",
"request refused",
"reason in plain words",
"pick another file"
],
"where": "docs/design/files-and-checkpoints.md",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-FILES-07",
"area": "App: Files",
"name": "No folder yet",
"steps": [
"Open Files in a workspace with no folder",
"empty state explains why",
"Choose folder",
"tree loads"
],
"where": "docs/CONTRACT.md § 3.12 (no-folder reason)",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-01",
"area": "App: Terminal",
"name": "Open a terminal",
"steps": [
"Open Terminal",
"shell starts in workspace folder",
"prompt"
],
"where": "apps/terminal/src/App.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-02",
"area": "App: Terminal",
"name": "Tabs and split panes",
"steps": [
"New tab (+) or split",
"drag divider",
"close pane"
],
"where": "apps/terminal/src/layout.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-03",
"area": "App: Terminal",
"name": "Profiles",
"steps": [
"Manage profiles",
"command, folder, env, colour scheme",
"New terminal uses profile"
],
"where": "apps/terminal/src/ProfileDialog.tsx, apps/terminal/src/profiles.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-04",
"area": "App: Terminal",
"name": "Snippets",
"steps": [
"Open snippets",
"search",
"insert or run",
"placeholders asked first",
"add or delete"
],
"where": "apps/terminal/src/SnippetPicker.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-05",
"area": "App: Terminal",
"name": "Find in output",
"steps": [
"Press ⌘F in a terminal",
"find bar opens over scrollback",
"type",
"next and previous match",
"Esc closes"
],
"where": "apps/terminal/src/FindBar.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-06",
"area": "App: Terminal",
"name": "Command history",
"steps": [
"History picker",
"search commands",
"rerun"
],
"where": "apps/terminal/src/HistoryPicker.tsx, apps/terminal/src/history.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-07",
"area": "App: Terminal",
"name": "Shell integration",
"steps": [
"Shell integration emits prompt marks (OSC 133) and folder (OSC 7)",
"output shows path:line links",
"click a link",
"file opens in Editor at line"
],
"where": "apps/terminal/src/shellint.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-08",
"area": "App: Terminal",
"name": "Sessions keep running",
"steps": [
"Close the view",
"sessions continue",
"sidebar lists sessions",
"reopen reattaches"
],
"where": "apps/terminal manifest, apps/terminal/src/sessions.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-09",
"area": "App: Terminal",
"name": "Hand a selection to the Agent",
"steps": [
"Select output",
"Ask Agent",
"panel opens with prefilled prompt"
],
"where": "apps/terminal manifest description (hand a selection to the agent), same pattern as apps/editor/src/ask.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-10",
"area": "App: Terminal",
"name": "Shell ended alert",
"steps": [
"Shell exits",
"top-bar alert with exit code",
"Open or dismiss"
],
"where": "apps/terminal manifest topbar.activities",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-11",
"area": "App: Terminal",
"name": "Font size and family",
"steps": [
"Press ⌘+ ⌘− ⌘0 (Ctrl+Shift on others) or open settings",
"pick font and size",
"terminals restyle live",
"reset"
],
"where": "apps/terminal manifest settings",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-TERM-12",
"area": "App: Terminal",
"name": "Drop files to paste paths",
"steps": [
"Drag a file from Finder",
"drop on terminal",
"path is pasted at the prompt",
"edit or run"
],
"where": "apps/terminal/src/paste.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-01",
"area": "App: Editor",
"name": "Open a workspace folder",
"steps": [
"Open Editor",
"tree",
"click file",
"tab"
],
"where": "apps/editor/src/App.tsx, apps/editor/src/Tree.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-02",
"area": "App: Editor",
"name": "Quick open",
"steps": [
"⌘P",
"fuzzy file name",
"Enter"
],
"where": "apps/editor/src/QuickOpen.tsx, apps/editor/src/fuzzy.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-03",
"area": "App: Editor",
"name": "Find in files",
"steps": [
"⌘⇧F",
"search workspace",
"results",
"click line"
],
"where": "apps/editor/src/FindInFiles.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-04",
"area": "App: Editor",
"name": "Edit and save",
"steps": [
"Type",
"dirty dot",
"⌘S writes",
"context change keeps dirty tabs"
],
"where": "apps/editor/src/files.ts, editor.write.v1",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-05",
"area": "App: Editor",
"name": "Recover unsaved drafts",
"steps": [
"Quit or crash with dirty buffers",
"relaunch",
"drafts restored by workspace and path"
],
"where": "apps/editor/src/drafts.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-06",
"area": "App: Editor",
"name": "Markdown preview",
"steps": [
"Open a .md file",
"press Preview toggle",
"rendered Markdown beside source",
"toggle off"
],
"where": "apps/editor/src/markdown.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-07",
"area": "App: Editor",
"name": "Diff",
"steps": [
"Open a changed file",
"choose Diff",
"compare with saved or git version",
"jump between hunks",
"close"
],
"where": "apps/editor/src/DiffView.tsx, apps/editor/src/diff.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-08",
"area": "App: Editor",
"name": "Explain, Review or Fix a selection",
"steps": [
"Select code",
"Explain, Review or Fix",
"Agent panel opens with prefilled prompt and code chip"
],
"where": "apps/editor/src/ask.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-09",
"area": "App: Editor",
"name": "Review a change the agent proposed",
"steps": [
"Agent proposes edit",
"Editor opens read-only review",
"Approve or Deny in Agent"
],
"where": "apps/editor/src/ReviewPanel.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-10",
"area": "App: Editor",
"name": "Open file from another app",
"steps": [
"Another app sends open.url (file) or \"Edit as a draft\"",
"Mini opens Editor",
"file or draft loads",
"edit and save"
],
"where": "apps/editor manifest intents",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-EDIT-11",
"area": "App: Editor",
"name": "Language packs",
"steps": [
"Open Library",
"install a language pack (Java, TypeScript, Rust, Python)",
"review",
"open a matching file",
"diagnostics, completion and build tasks appear"
],
"where": "new (docs/research/ide-language-packs.md, DECISIONS D1)",
"isNew": true,
"page": "browse.html"
},
{
"id": "APP-VAULT-01",
"area": "App: Vault",
"name": "Add an item",
"steps": [
"Vault",
"New item (login, card, note, API key)",
"fields",
"Save (sealed)"
],
"where": "apps/vault/src/main.tsx, Settings › Vault",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-VAULT-02",
"area": "App: Vault",
"name": "View and copy a secret",
"steps": [
"Select item",
"Reveal needs unlock",
"Copy clears clipboard after delay"
],
"where": "ui/shell/src/pages/settings/Vault.tsx, ui/shell/src/pages/settings/vaultLogic.ts",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-VAULT-03",
"area": "App: Vault",
"name": "Live 2FA codes",
"steps": [
"Item with TOTP",
"code and countdown ring",
"copy"
],
"where": "apps/vault manifest description",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-VAULT-04",
"area": "App: Vault",
"name": "Generate a password",
"steps": [
"New login",
"Generate",
"length and types",
"insert"
],
"where": "PARITY PW (generator)",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-VAULT-05",
"area": "App: Vault",
"name": "Per-item agent rule",
"steps": [
"Item",
"Agent access: ask, allow or never",
"agent login tool follows"
],
"where": "PARITY B16",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-VAULT-06",
"area": "App: Vault",
"name": "Vault unreachable",
"steps": [
"Open Vault",
"host cannot reach it",
"plain message names the problem",
"Try again",
"items load"
],
"where": "ui/shell/src/pages/settings/Vault.tsx (\"Mini cannot reach the vault\")",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-VAULT-07",
"area": "App: Vault",
"name": "Export vault",
"steps": [
"Export",
"passphrase",
"sealed file"
],
"where": "PARITY PW export",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-01",
"area": "App: Remote",
"name": "Touch Bar strip",
"steps": [
"Open Remote or dock it",
"app selector and Needs You on the left",
"live status and actions in the scrubber",
"controls on the right"
],
"where": "apps/remote/src/ui/TouchBar.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-02",
"area": "App: Remote",
"name": "Follow the active app",
"steps": [
"Follow on",
"strip switches to the focused app's actions",
"choose an app to pin"
],
"where": "remote.focus.v1, manifest setting followActiveByDefault",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-03",
"area": "App: Remote",
"name": "Run a quick action",
"steps": [
"Tap an action",
"sheet from JSON schema (one row in strip)",
"destructive or external asks confirm",
"runs"
],
"where": "apps/remote/src/ui/ActionSheet.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-04",
"area": "App: Remote",
"name": "Control Deck",
"steps": [
"Open Control Deck",
"switch app and views",
"read Needs You",
"read live status",
"run actions",
"change options and top bar"
],
"where": "apps/remote/src/ui/Deck.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-05",
"area": "App: Remote",
"name": "Answer Needs You",
"steps": [
"Open Needs You",
"read request or question",
"Approve, Deny or answer",
"row clears on desktop too"
],
"where": "apps/remote/src/ui/Requests.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-06",
"area": "App: Remote",
"name": "Top bar from Remote",
"steps": [
"Open top bar tab",
"see live activities and status items",
"press an activity button",
"flip Do Not Disturb, Presenting or Agent mode"
],
"where": "apps/remote/src/ui/Topbar.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-07",
"area": "App: Remote",
"name": "Pair a phone",
"steps": [
"Remote",
"Pair",
"choose portal or direct link",
"QR code, link and code",
"scan",
"phone connects",
"listed"
],
"where": "apps/remote/src/ui/PairingModal.tsx, ui/shell/src/pages/relay/Pairing.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-08",
"area": "App: Remote",
"name": "Phone remote",
"steps": [
"Open link on phone",
"status bar, tab, Touch Bar strip at thumb reach, tab bar",
"act on desktop"
],
"where": "apps/remote/src/ui/Mobile.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-09",
"area": "App: Remote",
"name": "Unpaired or revoked phone",
"steps": [
"Open link without token",
"type the code shown in Mini",
"paired"
],
"where": "apps/remote/src/ui/PairEntry.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-10",
"area": "App: Remote",
"name": "Revoke a phone or stop sharing",
"steps": [
"Open Pairing modal",
"rotate code or stop sharing",
"revoke a paired phone",
"phone returns to code entry"
],
"where": "apps/remote/src/ui/PairingModal.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "APP-REMOTE-11",
"area": "App: Remote",
"name": "Follow live output and send a prompt",
"steps": [
"Live output",
"send a prompt from phone",
"desktop shows chat (per-device setting)"
],
"where": "apps/remote/src/ui/LiveOutput.tsx",
"isNew": false,
"page": "browse.html"
},
{
"id": "LIB-01",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Browse the Library",
"steps": [
"Open Library",
"tabs Apps, Installed, Updates",
"chips by kind (apps, add-ons, themes, engines, widgets) and scope",
"search",
"cards"
],
"where": "ui/shell/src/pages/library/index.tsx, ui/shell/src/pages/library/logic.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-02",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "App detail",
"steps": [
"Click a card",
"sheet opens",
"read description, publisher, screenshots",
"read slots and permissions in plain sentences",
"check versions",
"Install"
],
"where": "ui/shell/src/pages/library/AppDetail.tsx, ui/shell/src/pages/library/Screenshots.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-03",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Install an app",
"steps": [
"Install",
"pick scope (just me, workspace, project, org if allowed)",
"permission review lists capabilities and what the person will be asked",
"Confirm",
"progress",
"installed"
],
"where": "ui/shell/src/pages/library/InstallFlow.tsx, ui/shell/src/state/installReviews.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-04",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Permission and capability consent",
"steps": [
"Review lists capabilities (files, process, network, vault, microphone, top-bar alerts)",
"Accept or Cancel",
"later each risky action asks as a request",
"revoke in app settings"
],
"where": "ui/shell/src/pages/common/capabilities.ts, docs/CONTRACT.md § 3",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-05",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Install from a file",
"steps": [
"Library or Developer",
"Install from file",
"choose .minipkg or drop it",
"same review",
"install"
],
"where": "ui/shell/src/pages/library/FileDialog.tsx, ui/shell/src/pages/library/drop.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-06",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Install started elsewhere (CLI)",
"steps": [
"`mini app install file.minipkg` in a terminal",
"review dialog appears in Mini (IncomingReview)",
"confirm answers the terminal"
],
"where": "ui/shell/src/frame/IncomingReview.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-07",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Updates tab",
"steps": [
"Updates · n",
"each app with new version and added permissions marked",
"Update all or one"
],
"where": "ui/shell/src/pages/library/index.tsx, ui/shell/src/state/updatesModel.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-08",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "One-click update",
"steps": [
"Update icon on sidebar entry, launcher tile or Library card",
"hover \"Update available - click to update\"",
"click",
"updates; failed shows error chip"
],
"where": "ui/shell/src/frame/UpdateButton.tsx, DECISIONS D28",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-09",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Update that adds permissions",
"steps": [
"Update needs more",
"review shows added lines marked",
"Accept or Keep current",
"nothing installs until accepted"
],
"where": "ui/shell/src/frame/UpdateReview.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-10",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Probation and rollback",
"steps": [
"New version runs 24 h on probation",
"fails",
"rolls back to previous",
"notice in Library"
],
"where": "docs/design/app-distribution.md § 5",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-11",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Installed app settings",
"steps": [
"Installed",
"app",
"settings page: grants with Revoke, settings form from manifest, exported actions, data, uninstall"
],
"where": "ui/shell/src/pages/library/AppSettings.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-12",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Uninstall an app",
"steps": [
"App settings",
"Uninstall",
"what is removed vs kept (data choice)",
"confirm",
"entry leaves sidebar"
],
"where": "ui/shell/src/pages/library/AppSettings.tsx, docs/data-retention",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-13",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Enable or disable an app",
"steps": [
"Toggle off",
"app stops, widgets paused",
"toggle on"
],
"where": "ui/shell/src/pages/library/index.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-14",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Add-ons (plugins)",
"steps": [
"Chip Add-ons",
"add-on contributes panel, toolbar item, renderer or theme into host app slots",
"install",
"shows in host app's add-on settings"
],
"where": "docs/design/app-kinds.md § 4, DECISIONS D24-D25",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-15",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Add-on performance warning",
"steps": [
"Three or more add-on frames mount",
"warning appears in host app's add-on settings and Library",
"follow link to System Monitor",
"disable one add-on"
],
"where": "DECISIONS D32",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-16",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Theme pack from the Library",
"steps": [
"Library",
"Themes",
"install Dusk or another pack",
"choose in Settings › Appearance › Theme pack"
],
"where": "apps/theme-dusk, ui/shell/src/pages/settings/ThemePacks.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-17",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "App launcher",
"steps": [
"Open Launcher",
"grid of apps",
"click to open or ⌘1–9",
"hover shows update icon"
],
"where": "ui/shell/src/frame/Launcher.tsx, ui/shell/src/state/launcherModel.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-18",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Arrange the launcher",
"steps": [
"Arrange",
"drag tiles to targets (favourites, sidebar, folder)",
"Done",
"keyboard move supported"
],
"where": "ui/shell/src/frame/launcher/ArrangeBar.tsx, ui/shell/src/frame/launcher/DropTargets.tsx, ui/shell/src/state/launcherArrange.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-19",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Intent chooser (\"Send to…\")",
"steps": [
"App sends share/open intent",
"chooser lists handlers (icon, app, title)",
"↑↓ ↵ or ⌘1–9",
"Always use this",
"toast offers Change"
],
"where": "ui/shell/src/frame/IntentChooser.tsx, ui/shell/src/state/intents.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-20",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Widget Gallery",
"steps": [
"Open gallery",
"every widget of installed and Library apps with previews",
"Add to sidebar, Dashboard, top bar, menu bar, or (admin) team layout",
"style (glass, flat)"
],
"where": "ui/shell/src/pages/widgets/Gallery.tsx, ui/shell/src/state/widgetsModel.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-21",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Suggested widgets shelf",
"steps": [
"Shelf in gallery or Dashboard",
"card with reason",
"Add or Not now or Don't suggest"
],
"where": "ui/shell/src/pages/widgets/Suggested.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-22",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Widget cost and paused widget",
"steps": [
"Widget slowed or paused",
"state line on tile",
"Settings › Diagnostics › Widgets shows cost",
"Resume"
],
"where": "ui/shell/src/pages/settings/WidgetCosts.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-23",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "App blocked by an admin or yanked",
"steps": [
"Org or owner blocks a listing or version",
"Library card shows Blocked with who",
"installed copy stops or rolls back"
],
"where": "docs/PORTAL_API.md (listing block), DECISIONS D35",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-24",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Catalog sources",
"steps": [
"Embedded catalog, org portal catalog and (later) CDN source merged",
"duplicates collapsed",
"source shown on card"
],
"where": "ui/shell/src/state/appList.ts, docs/design/app-distribution.md",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-25",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Download an app from the CDN",
"steps": [
"Install non-seed app (all except Agent, Browser, Notes)",
"verified signed download",
"install"
],
"where": "new (docs/design/app-distribution.md, DECISIONS D34-D35)",
"isNew": true,
"page": "portal.html"
},
{
"id": "LIB-26",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "App icon kinds and surfaces",
"steps": [
"Right-click sidebar app icon",
"Surfaces picker",
"turn on status item, sidebar footer item or settings page",
"surface appears",
"turn off"
],
"where": "ui/shell/src/frame/AppSurfaceMenu.tsx, ui/shell/src/pages/common/SurfacePicker.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "LIB-27",
"area": "Library, launcher, install, updates, consent and add-ons",
"name": "Offline Library",
"steps": [
"No portal or network",
"embedded catalog still lists seed apps",
"remote sources show offline note"
],
"where": "ui/shell/src/pages/library/index.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-01",
"area": "Building and publishing apps",
"name": "Start from a blueprint",
"steps": [
"Open Builder",
"pick blueprint (app, add-on, theme, widget)",
"name",
"working app in preview"
],
"where": "apps/builder/src/core/blueprints.ts, apps/builder/src/ui/App.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-02",
"area": "Building and publishing apps",
"name": "Tick what it may use",
"steps": [
"Capabilities checklist",
"each shows exactly what a person will be asked",
"least-privilege hints"
],
"where": "apps/builder/src/ui/Inspector.tsx, apps/builder/src/core/capabilities.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-03",
"area": "Building and publishing apps",
"name": "Describe it and review the draft",
"steps": [
"Compose",
"write what you want",
"agent drafts files",
"review draft bar",
"Accept or discard"
],
"where": "apps/builder/src/ui/Compose.tsx, apps/builder/src/ui/DraftBar.tsx, apps/builder/src/core/generate.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-04",
"area": "Building and publishing apps",
"name": "Edit code beside a live preview",
"steps": [
"Code editor + preview pane",
"save",
"hot reload",
"widget tile preview"
],
"where": "apps/builder/src/ui/CodeEditor.tsx, apps/builder/src/ui/PreviewPane.tsx, apps/builder/src/ui/usePreview.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-05",
"area": "Building and publishing apps",
"name": "Design the widget tile",
"steps": [
"Widget tab",
"pick data action, face, size",
"tile preview as Dashboard draws it"
],
"where": "apps/builder/src/ui/WidgetTile.tsx, apps/builder/src/core/widget.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-06",
"area": "Building and publishing apps",
"name": "Visual studio",
"steps": [
"Visual tab",
"arrange UI visually",
"generated code"
],
"where": "apps/builder/src/ui/VisualStudio.tsx, apps/builder/src/core/visual.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-07",
"area": "Building and publishing apps",
"name": "Problems and readiness",
"steps": [
"Open Problems",
"rows say what is wrong in words",
"press a safe repair",
"open Readiness",
"read score and least-privilege checks",
"fix remaining items"
],
"where": "apps/builder/src/ui/Problems.tsx, apps/builder/src/ui/Readiness.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-08",
"area": "Building and publishing apps",
"name": "Simulate a bot",
"steps": [
"Bot simulator",
"send sample events",
"see actions"
],
"where": "apps/builder/src/ui/BotSimulator.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-09",
"area": "Building and publishing apps",
"name": "Ship: export a folder or download",
"steps": [
"Ship",
"write folder via host.fs (or download zip if not possible)",
"build and pack instructions"
],
"where": "apps/builder/src/ui/Ship.tsx, apps/builder/src/core/zip.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-10",
"area": "Building and publishing apps",
"name": "Install locally to try",
"steps": [
"Ship",
"Install on this computer",
"review",
"try with real data"
],
"where": "apps/builder/src/core/installedRuntime.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-11",
"area": "Building and publishing apps",
"name": "Link a dev app (hot reload)",
"steps": [
"Developer › Link a dev app",
"path",
"app reloads on change"
],
"where": "ui/shell/src/pages/settings/Developer.tsx, POST /api/v1/dev/link",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-12",
"area": "Building and publishing apps",
"name": "Scaffold and pack from the terminal",
"steps": [
"node tools/create-app.mjs name",
"build",
"node tools/pack-apps.mjs",
".minipkg"
],
"where": "docs/APPS.md (mini app new/pack not implemented)",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-13",
"area": "Building and publishing apps",
"name": "Publish",
"steps": [
"Library › Publish",
"pick portal account and scope (user, project, workspace, org, public)",
"dialog says who must approve",
"submit",
"status Pending"
],
"where": "ui/shell/src/pages/library/PublishDialog.tsx, ui/shell/src/pages/library/publish.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-14",
"area": "Building and publishing apps",
"name": "Follow a submission",
"steps": [
"My listings",
"Pending, Approved, Rejected, Withdrawn",
"reason on reject",
"Withdraw or resubmit"
],
"where": "docs/PORTAL_API.md (/listings/{id}/withdraw)",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-15",
"area": "Building and publishing apps",
"name": "Approve or reject a submission",
"steps": [
"Project manager or workspace/org admin",
"Portal › Approvals",
"read scan results, permissions, diff from previous",
"Approve or Reject with reason"
],
"where": "apps/portal apps/portal/src/sections/Approvals.tsx, docs/PORTAL_API.md (/listings/{id}/decide)",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-16",
"area": "Building and publishing apps",
"name": "Self-approve rule",
"steps": [
"Workspace admin submits own app",
"can approve unless org sharing.selfApprove is off",
"blocked note"
],
"where": "DECISIONS D32",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-17",
"area": "Building and publishing apps",
"name": "Team workshop",
"steps": [
"Workshop",
"author a team app from template",
"run on fixture data",
"submit frozen draft",
"maintainers review",
"everyone on project sees catalog"
],
"where": "apps/builder/src/ui/Workshop.tsx, apps/builder/src/core/workshop.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-18",
"area": "Building and publishing apps",
"name": "Staged rollout to pilot workspaces",
"steps": [
"Admin releases new app version to pilot workspaces",
"each reports it works",
"gate opens",
"rest of org gets it"
],
"where": "docs/design/staged-rollout.md, /orgs/{org}/rollouts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-19",
"area": "Building and publishing apps",
"name": "Author a theme pack",
"steps": [
"Appearance",
"Add theme.json (or save existing as file)",
"checks list every reason on failure",
"pack selectable"
],
"where": "ui/shell/src/pages/settings/ThemePacks.tsx, ui/shell/src/state/themePack.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-20",
"area": "Building and publishing apps",
"name": "Builder visual launch dialog",
"steps": [
"Palette or Builder",
"Open visual Builder",
"dialog launches it or reviews a package it prepared",
"confirm",
"opens in pane"
],
"where": "ui/shell/src/frame/BuilderDialog.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "BLD-21",
"area": "Building and publishing apps",
"name": "Import a signed private catalog",
"steps": [
"Operator opens Server",
"Import signed bundle",
"verify signature and contents",
"confirm",
"org catalog fills offline"
],
"where": "docs/PORTAL_API.md § Private catalog (Prompt 48)",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-01",
"area": "Organisation Portal: members and admins",
"name": "Portal home",
"steps": [
"Open Portal",
"Home: organisation summary, what needs me, approvals widget",
"jump to a section"
],
"where": "apps/portal/src/sections/Home.tsx, apps/vault/src/widgets.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-02",
"area": "Organisation Portal: members and admins",
"name": "Messages: channels and DMs",
"steps": [
"Messages",
"list (kind filter, search, unread)",
"open thread",
"paged history, live messages, sends that wait offline",
"mention"
],
"where": "apps/portal/src/sections/Messages.tsx, apps/portal/src/messages.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-03",
"area": "Organisation Portal: members and admins",
"name": "Mail and messages outside the org",
"steps": [
"Compose to someone outside",
"federation message through portals",
"delivery status"
],
"where": "apps/portal/src/sections/FederationSettings.tsx, docs/PORTAL_API.md § Federation",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-04",
"area": "Organisation Portal: members and admins",
"name": "Projects hub",
"steps": [
"Projects",
"every project with progress, overdue and own share",
"open sheet or board"
],
"where": "apps/portal/src/sections/Projects.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-05",
"area": "Organisation Portal: members and admins",
"name": "Project sheet",
"steps": [
"Open project",
"overview, open tasks, members, check-ins, milestones",
"header editor for managers"
],
"where": "apps/portal/src/sections/ProjectSheet.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-06",
"area": "Organisation Portal: members and admins",
"name": "Project home",
"steps": [
"Open a project",
"Home tab",
"read what team works on",
"read what needs me",
"open evidence (board, notes, packets)"
],
"where": "apps/portal/src/sections/ProjectHome.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-07",
"area": "Organisation Portal: members and admins",
"name": "Roadmap",
"steps": [
"Projects",
"Roadmap",
"calendar by target date with milestones and health in words",
"agenda under 640 px"
],
"where": "apps/portal/src/sections/Roadmap.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-08",
"area": "Organisation Portal: members and admins",
"name": "Search this project",
"steps": [
"Project sheet",
"Search tab",
"tasks, notes, packets",
"every hit says where from"
],
"where": "apps/portal/src/sections/ProjectSearch.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-09",
"area": "Organisation Portal: members and admins",
"name": "Shared snapshots and team skills",
"steps": [
"Shared",
"what teammates shared; skills the org gives members' agents",
"pin or open"
],
"where": "apps/portal/src/sections/Shared.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-10",
"area": "Organisation Portal: members and admins",
"name": "Organisation knowledge",
"steps": [
"Knowledge",
"repo status",
"read entries (access by ACCESS files)",
"Refresh"
],
"where": "apps/portal/src/sections/Knowledge.tsx, docs/PORTAL_API.md § Organisation knowledge",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-11",
"area": "Organisation Portal: members and admins",
"name": "Release readiness records",
"steps": [
"Releases",
"record with items",
"sign-offs show version and hash seen",
"decision (read-only record)"
],
"where": "apps/portal/src/sections/Releases.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-12",
"area": "Organisation Portal: members and admins",
"name": "People: list, chart, network",
"steps": [
"People",
"list, org chart or network (people orbs, bots tiles, reporting lines)",
"search",
"person sheet"
],
"where": "apps/portal/src/sections/People.tsx, apps/portal/src/sections/OrgChart.tsx, apps/portal/src/sections/Network.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-13",
"area": "Organisation Portal: members and admins",
"name": "Person sheet",
"steps": [
"Open person",
"title, manager, reports, teams",
"admin edits title and manager (loop refused in plain words); anyone sets own title"
],
"where": "apps/portal/src/sections/PersonSheet.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-14",
"area": "Organisation Portal: members and admins",
"name": "Network canvas",
"steps": [
"Pan, zoom, focus node",
"docked panel for bot or person",
"admin drags a person onto another to change manager"
],
"where": "apps/portal/src/sections/Network.tsx, apps/portal/src/sections/NetworkPanel.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-15",
"area": "Organisation Portal: members and admins",
"name": "Workspaces (member)",
"steps": [
"Workspaces",
"mine and available",
"open or request access"
],
"where": "apps/portal/src/sections/Workspaces.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-16",
"area": "Organisation Portal: members and admins",
"name": "Team bots",
"steps": [
"Team bots",
"shared bots, owners, who can use",
"use or request"
],
"where": "apps/portal/src/sections/TeamBots.tsx, apps/portal/src/sections/BotSharing.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-17",
"area": "Organisation Portal: members and admins",
"name": "Shared compute",
"steps": [
"Compute",
"submit a job to pool",
"status, share, cancel own team's job"
],
"where": "apps/portal/src/sections/Compute.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-18",
"area": "Organisation Portal: members and admins",
"name": "My requests",
"steps": [
"Open My requests",
"list of what I asked (access, listings, device)",
"read status and decider",
"withdraw or follow up"
],
"where": "apps/portal/src/sections/MyRequests.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-19",
"area": "Organisation Portal: members and admins",
"name": "Control room",
"steps": [
"Control room",
"shared agent runs, their state, needs",
"open or stop"
],
"where": "apps/portal/src/sections/ControlRoom.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-20",
"area": "Organisation Portal: members and admins",
"name": "Blocked job escalation",
"steps": [
"Open a blocked job",
"read why it is blocked",
"see who the escalation went to",
"read acknowledgement both teams see"
],
"where": "apps/portal/src/sections/BlockedEscalation.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-21",
"area": "Organisation Portal: members and admins",
"name": "Document reviews",
"steps": [
"Project",
"Document reviews",
"each review, notes with where they stand in latest revision",
"Open in Reader (or text fallback)"
],
"where": "apps/portal/src/sections/DocumentReviews.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-22",
"area": "Organisation Portal: members and admins",
"name": "Partner review (pilot)",
"steps": [
"Origin previews who receives a snapshot and what leaves",
"share",
"partner reviews",
"revoke"
],
"where": "apps/portal/src/sections/PartnerReview.tsx, docs/design/partner-review.md",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-23",
"area": "Organisation Portal: members and admins",
"name": "Removed from a project",
"steps": [
"Open a project I lost",
"notice says who removed me and when",
"request access again or dismiss",
"list no longer shows it"
],
"where": "apps/portal/src/sections/AccessNotices.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-24",
"area": "Organisation Portal: members and admins",
"name": "Admin overview",
"steps": [
"Open Admin › Overview",
"read members, apps, devices counts",
"read pending approvals and health",
"jump to a section"
],
"where": "apps/portal/src/sections/Overview.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-25",
"area": "Organisation Portal: members and admins",
"name": "Invite members",
"steps": [
"Members",
"Invite (email, role, workspace)",
"link or mail",
"pending list",
"resend or revoke"
],
"where": "apps/portal/src/sections/Members.tsx, /orgs/{org}/invites",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-26",
"area": "Organisation Portal: members and admins",
"name": "Change a role or remove a member",
"steps": [
"Members",
"row",
"role change (owner rules enforced; last owner cannot be demoted)",
"confirm"
],
"where": "apps/portal/src/sections/Members.tsx, docs/PORTAL_API.md § Roles",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-27",
"area": "Organisation Portal: members and admins",
"name": "Offboard a member",
"steps": [
"Offboarding",
"pick person",
"preview what moves (bots, tasks, access)",
"confirm",
"access ends"
],
"where": "apps/portal/src/sections/Offboarding.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-28",
"area": "Organisation Portal: members and admins",
"name": "Groups and roles",
"steps": [
"Groups",
"permission matrix per role (owner, admin, approver, developer, member, guest)",
"IdP groups map to workspace roles",
"preview who loses access",
"apply"
],
"where": "apps/portal/src/sections/Groups.tsx, apps/portal/src/sections/IdentityGroups.tsx, apps/portal/src/perms.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-29",
"area": "Organisation Portal: members and admins",
"name": "Create workspace or project",
"steps": [
"Admin › Workspaces & projects",
"New",
"name/slug dialog",
"add members with roles"
],
"where": "apps/portal/src/sections/Workspaces.tsx, apps/portal/src/sections/dialogs.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-30",
"area": "Organisation Portal: members and admins",
"name": "Project access change",
"steps": [
"Project access",
"who can use and why",
"change previewed (lost, kept, left behind)",
"confirm",
"verified"
],
"where": "apps/portal/src/sections/ProjectAccess.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-31",
"area": "Organisation Portal: members and admins",
"name": "Move a project to another portal",
"steps": [
"Export dialog previews what travels and stays",
"bundle",
"import on target"
],
"where": "apps/portal/src/sections/ProjectMove.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-32",
"area": "Organisation Portal: members and admins",
"name": "Policies",
"steps": [
"Policies",
"area (browser, agent, devices, background, sharing, dashboard…)",
"edit",
"preview",
"impact on members",
"publish"
],
"where": "apps/portal/src/sections/Policies.tsx, apps/portal/src/sections/PolicyImpact.tsx, crates/mini-portal/src/policy_preview.rs",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-33",
"area": "Organisation Portal: members and admins",
"name": "App settings (org)",
"steps": [
"App settings",
"each app's orgSettings",
"set org-wide",
"override per workspace or project",
"\"Reset to inherited\""
],
"where": "apps/portal/src/sections/AppSettings.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-34",
"area": "Organisation Portal: members and admins",
"name": "Team board config",
"steps": [
"App settings or board settings",
"fields, columns, template",
"saved at chosen level"
],
"where": "apps/teamboard orgSettings, apps/teamboard/src/BoardSettings.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-35",
"area": "Organisation Portal: members and admins",
"name": "AI Gateway and budgets",
"steps": [
"Gateway",
"providers, budgets by team",
"decision log, run reconciliation",
"members see own spend"
],
"where": "apps/portal/src/sections/Gateway.tsx, apps/portal/src/sections/GatewayRequests.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-36",
"area": "Organisation Portal: members and admins",
"name": "Catalog admin",
"steps": [
"Catalog",
"org listings",
"block, unblock, template defaults (required vs suggested)",
"publish template"
],
"where": "apps/portal/src/sections/Catalog.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-37",
"area": "Organisation Portal: members and admins",
"name": "Approvals queue",
"steps": [
"Approvals",
"pending listings, agent requests, devices, joint runs",
"open",
"Approve or Reject with reason"
],
"where": "apps/portal/src/sections/Approvals.tsx, /listings/pending",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-38",
"area": "Organisation Portal: members and admins",
"name": "Device approval",
"steps": [
"Devices",
"pending devices",
"Approve or Revoke",
"audit entry"
],
"where": "apps/portal/src/sections/Devices.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-39",
"area": "Organisation Portal: members and admins",
"name": "Audit log",
"steps": [
"Audit",
"filter by actor, area, time",
"open event",
"Export CSV"
],
"where": "apps/portal/src/sections/Audit.tsx, /orgs/{org}/audit.csv",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-40",
"area": "Organisation Portal: members and admins",
"name": "Organisation settings: SSO and SIEM",
"steps": [
"Organisation",
"SSO (OIDC) setup",
"SIEM webhook with test delivery and delivery log"
],
"where": "apps/portal/src/sections/Organisation.tsx, apps/portal/src/sections/Governance.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-41",
"area": "Organisation Portal: members and admins",
"name": "Federation settings",
"steps": [
"Organisation",
"Federation",
"peers, signed delivery, policy",
"test"
],
"where": "apps/portal/src/sections/FederationSettings.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-42",
"area": "Organisation Portal: members and admins",
"name": "Access reviews",
"steps": [
"Start review of who can reach org or workspace",
"keep or remove per person with reason",
"close",
"portal carries out removals"
],
"where": "apps/portal/src/sections/AccessReviews.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-43",
"area": "Organisation Portal: members and admins",
"name": "Joint runs across teams",
"steps": [
"Joint runs",
"propose to another team",
"both approve",
"attempts",
"reconcile or cancel"
],
"where": "apps/portal/src/sections/JointRuns.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-44",
"area": "Organisation Portal: members and admins",
"name": "Portal operator server page",
"steps": [
"Operator opens Server",
"list organisations and stats",
"export health",
"block a package version everywhere with confirm"
],
"where": "apps/portal/src/sections/Server.tsx, /admin/health",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-45",
"area": "Organisation Portal: members and admins",
"name": "Portal island view",
"steps": [
"Portal publishes an island view",
"count of pending approvals shows in top bar",
"click",
"opens Approvals"
],
"where": "apps/portal/src/Island.tsx",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-46",
"area": "Organisation Portal: members and admins",
"name": "Portal on a narrow pane",
"steps": [
"Narrow the Portal pane under 640 px",
"section list becomes drill-down",
"open a section",
"roadmap becomes agenda",
"back button"
],
"where": "docs/design/portal-collaboration-and-pm.md § 4",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-47",
"area": "Organisation Portal: members and admins",
"name": "Workspace kit admin",
"steps": [
"Admin publishes workspace as kit",
"versions",
"members adopt updates"
],
"where": "docs/PORTAL_API.md § Workspace kits",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-48",
"area": "Organisation Portal: members and admins",
"name": "Live updates in the Portal",
"steps": [
"Org event arrives (SSE or poll)",
"affected list refreshes without reload",
"\"updated just now\" indicator"
],
"where": "apps/portal/src/live.ts, apps/portal/src/live-refresh.ts",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-49",
"area": "Organisation Portal: members and admins",
"name": "Edit the org template",
"steps": [
"Admin › Catalog",
"Template",
"mark each app required or suggested",
"preview what new members get",
"save",
"applies to the next joiner"
],
"where": "docs/PORTAL_API.md (/orgs/{org}/templates), docs/ARCHITECTURE.md § Portal",
"isNew": false,
"page": "portal.html"
},
{
"id": "PTL-50",
"area": "Organisation Portal: members and admins",
"name": "Org knowledge repository setup",
"steps": [
"Admin",
"Knowledge",
"connect git repository (https, ssh, local)",
"ssh key file name",
"status shows skipped files and faults",
"Refresh"
],
"where": "apps/portal/src/sections/Knowledge.tsx, DECISIONS D42-D51",
"isNew": false,
"page": "portal.html"
},
{
"id": "SET-01",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Open Settings and search",
"steps": [
"Open Settings (⌘,)",
"group list with search field",
"type",
"hits with matched rows",
"pick scrolls and highlights"
],
"where": "ui/shell/src/pages/settings/index.tsx, ui/shell/src/pages/settings/search.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-02",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "General: start page, layout mode, my layout",
"steps": [
"General",
"Start page, Layout mode (shell or single-surface), My layout",
"saved"
],
"where": "ui/shell/src/pages/settings/General.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-03",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Quicklinks",
"steps": [
"General",
"Quicklinks",
"rows name and URL with {query}",
"saved when valid",
"used in ⌘K"
],
"where": "ui/shell/src/pages/settings/Quicklinks.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-04",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Hyper key and shortcuts",
"steps": [
"Settings",
"Shortcuts",
"record global chords (palette, voice)",
"Hyper key supported",
"conflicts shown"
],
"where": "new (docs/research/hyper-key.md, DECISIONS D5)",
"isNew": true,
"page": "settings.html"
},
{
"id": "SET-05",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Keyboard shortcuts sheet",
"steps": [
"Press ⌘/ or Help",
"shortcut sheet opens",
"groups from the key table (Layout, Palette, Panes)",
"find a binding",
"close"
],
"where": "ui/shell/src/frame/commands.ts, quick-style docs/design/quick-style/DESIGN.md (Shortcuts sheet)",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-06",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Appearance: theme and accent",
"steps": [
"Appearance",
"Theme (light, dark, system, packs) and Accent color",
"live"
],
"where": "ui/shell/src/pages/settings/Appearance.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-07",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Density and text size",
"steps": [
"Appearance",
"Density and Text size",
"whole UI rescales"
],
"where": "ui/shell/src/pages/settings/Appearance.tsx, ui/shell/src/state/appearance.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-08",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Sidebar appearance",
"steps": [
"Open Appearance",
"Sidebar layout",
"color and transparency",
"hover reveal",
"detached window sidebar",
"preview live"
],
"where": "ui/shell/src/pages/settings/Appearance.tsx, ui/shell/src/state/sidebarTint.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-09",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Top bar and island appearance",
"steps": [
"Open Appearance",
"Top bar options",
"Top-bar island options",
"toggle entries and voice button",
"band updates live"
],
"where": "ui/shell/src/pages/settings/Appearance.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-10",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Look: Classic, Dusk or Glass",
"steps": [
"Appearance",
"Look",
"Classic (default), Dusk or Glass",
"Glass previews what this machine really gets and fogs when contrast would fail"
],
"where": "ui/shell/src/pages/settings/LiquidGlass.tsx (glass finished in design, branch wip)",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-11",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Theme packs",
"steps": [
"Appearance",
"Theme pack row",
"choose, add theme.json, save as file, remove"
],
"where": "ui/shell/src/pages/settings/ThemePacks.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-12",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Per-app looks",
"steps": [
"Appearance",
"Per-app looks",
"apps with own accent or contrast",
"Reset or Reset all; missing app listed as not installed"
],
"where": "ui/shell/src/pages/settings/AppLooks.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-13",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Quick Style panel",
"steps": [
"⌘⇧L",
"glass HUD under top band: Looks, theme, accent, density, text size, motion, switches, sidebar, arrangement, saved layouts",
"Esc closes"
],
"where": "ui/shell/src/frame/QuickStyle.tsx, docs/design/quick-style/DESIGN.md",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-14",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Quick Style: this app",
"steps": [
"App focused",
"\"This app\"",
"own accent and Increase contrast",
"only that app's frames change",
"Reset"
],
"where": "ui/shell/src/frame/ThisAppLook.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-15",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Quick Style: Auto rules",
"steps": [
"Auto section",
"add rule (time, app, workspace",
"Look)",
"\"what Auto is doing now\" line",
"edit in Settings › Appearance › Auto rules"
],
"where": "ui/shell/src/frame/AutoLook.tsx, ui/shell/src/frame/AutoLookSettings.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-16",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Named Looks",
"steps": [
"Pick a Look bundle (theme, accent, density, sidebar, arrangement)",
"all apply",
"create own Look"
],
"where": "ui/shell/src/state/looks.ts, ui/shell/src/state/quickStyle.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-17",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Quick Style on a narrow window",
"steps": [
"Narrow the window",
"press ⌘⇧L",
"panel becomes a bottom sheet",
"change a control",
"Esc closes"
],
"where": "ui/shell/src/frame/QuickStyle.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-18",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Notifications settings",
"steps": [
"Open Notifications",
"show on this computer",
"show details",
"follow Do Not Disturb",
"per-app switches",
"top-bar alerts per trigger"
],
"where": "ui/shell/src/pages/settings/Notifications.tsx, ui/shell/src/pages/settings/TopbarAlerts.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-19",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Voice settings",
"steps": [
"Open Voice",
"pick input device",
"set listening and send-after-stop",
"pick speech engine and rate",
"toggle noise and echo handling",
"test"
],
"where": "ui/shell/src/pages/settings/Voice.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-20",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Privacy and data: protection status",
"steps": [
"Privacy",
"status of sealing, what is sealed, who can receive private content",
"change allowed recipients"
],
"where": "ui/shell/src/pages/settings/Privacy.tsx, ui/shell/src/pages/settings/privacyModel.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-21",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Passphrase and recovery key",
"steps": [
"Privacy",
"Choose a passphrase",
"Make a new recovery key (old one stops working)",
"show, copy, download"
],
"where": "ui/shell/src/pages/settings/Privacy.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-22",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Retention",
"steps": [
"Privacy",
"How long Mini keeps things (history, transcripts 30 d, audit 90 d)",
"change",
"applies"
],
"where": "ui/shell/src/pages/settings/Privacy.tsx, DECISIONS D7-D10",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-23",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Delete browsing data",
"steps": [
"Privacy",
"Delete browsing data",
"choose range and kinds",
"confirm \"Delete all browsing history?\"",
"done"
],
"where": "ui/shell/src/pages/settings/Privacy.tsx, PARITY DC1-DC2",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-24",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Export my data",
"steps": [
"Privacy",
"Export my data",
"passphrase or recovery key",
"file"
],
"where": "ui/shell/src/pages/settings/Privacy.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-25",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Backup and restore",
"steps": [
"Privacy",
"Back up (sealed file)",
"later Restore (adds, never overwrites)"
],
"where": "ui/shell/src/pages/settings/PrivacyBackup.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-26",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Auto-lock",
"steps": [
"Privacy",
"Lock now or Auto-lock after N minutes",
"lock screen appears"
],
"where": "ui/shell/src/pages/settings/PrivacyLock.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-27",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Presenting mode and widget audience",
"steps": [
"Privacy",
"Presenting on",
"widgets and lock screen redact",
"choose what lock screen shows"
],
"where": "ui/shell/src/pages/settings/PrivacyWidgets.tsx, ui/shell/src/state/audience.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-28",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Running services and tasks",
"steps": [
"Running",
"background services and scheduled tasks",
"when they run",
"pause or stop"
],
"where": "ui/shell/src/pages/settings/Running.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-29",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Diagnostics",
"steps": [
"Diagnostics",
"System Monitor page inside Settings (or install it)",
"Copy diagnostics"
],
"where": "ui/shell/src/pages/settings/Diagnostics.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-30",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Verbose logs and log folder",
"steps": [
"Diagnostics",
"Verbose logs for 24 hours (auto-off)",
"Reveal log folder",
"Copy last 200 lines"
],
"where": "ui/shell/src/pages/settings/VerboseLogs.tsx, ui/shell/src/pages/settings/LogActions.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-31",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "About and licences",
"steps": [
"About",
"version",
"Licences list (notices embedded)"
],
"where": "ui/shell/src/pages/settings/About.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-32",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Developer mode",
"steps": [
"Developer",
"turn on developer mode (org may disallow)",
"Inspect Element enabled"
],
"where": "ui/shell/src/pages/settings/Developer.tsx, ui/shell/src/state/developerModeLogic.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-33",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Developer tools",
"steps": [
"Open Developer",
"Install from file",
"Link a dev app",
"read Installed versions",
"copy the terminal command for calling an action"
],
"where": "ui/shell/src/pages/settings/Developer.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-34",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "App settings of an app",
"steps": [
"Library › app › settings or Settings › app page surface",
"typed fields (enum, number, boolean, string, json)",
"saved"
],
"where": "ui/shell/src/pages/library/AppSettings.tsx, ui/shell/src/pages/settings/SurfacePage.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-35",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Settings under org policy",
"steps": [
"Org locks a setting",
"control is disabled",
"label says \"Set by your organisation\" and who",
"open policy note",
"pick another setting"
],
"where": "ui/shell/src/pages/settings/AgentAccess.tsx, ui/shell/src/state/audience.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-37",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Settings on a phone-width window",
"steps": [
"Narrow window",
"group list becomes drill-down",
"back button"
],
"where": "pages/settings/layout.browser.mjs",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-38",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Motion, transparency and contrast settings",
"steps": [
"Appearance",
"Motion (reduce), Reduce transparency, Increase contrast",
"UI swaps blur for opaque and animations for fades"
],
"where": "ui/shell/src/pages/settings/Appearance.tsx, ui/shell/src/state/motion.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-39",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Run Mini headless and open in a browser",
"steps": [
"`mini serve`",
"host on 127.0.0.1:7410",
"open shell in any browser",
"apps use iframe webview fallback"
],
"where": "README.md, docs/ARCHITECTURE.md",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-40",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Call an action from a terminal",
"steps": [
"`mini call notes.create.v1 {json}` (optionally --as-agent)",
"request may wait for approval in Mini",
"result printed"
],
"where": "ui/shell/src/pages/settings/Developer.tsx, docs/ARCHITECTURE.md",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-41",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Read the log",
"steps": [
"`mini logs --tail N` or Settings › Diagnostics",
"secrets removed",
"send with a bug report"
],
"where": "docs/dev/LOGS.md",
"isNew": false,
"page": "settings.html"
},
{
"id": "SET-42",
"area": "Settings: general, appearance, quick style, privacy and system",
"name": "Try the demo org",
"steps": [
"`mini portal --seed-demo` prints Acme accounts once",
"Connect a portal",
"sign in as admin",
"switch Personal and Acme › Engineering › Mini 1.4"
],
"where": "README.md § Try the demo",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-01",
"area": "Sync, continuity, Relay and remote environments",
"name": "Mini Relay: choose a connection",
"steps": [
"Settings › Mini Relay",
"Choose your connection (tunnel, Cloudflare DNS)",
"test",
"Save"
],
"where": "ui/shell/src/pages/relay/index.tsx, ui/shell/src/pages/relay/model.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-02",
"area": "Sync, continuity, Relay and remote environments",
"name": "Relay pairing with QR",
"steps": [
"Relay",
"Pair",
"QR, link and code appear",
"scan on phone",
"paired"
],
"where": "ui/shell/src/pages/relay/Pairing.tsx, ui/shell/src/pages/relay/PairQr.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-03",
"area": "Sync, continuity, Relay and remote environments",
"name": "Persistent link",
"steps": [
"Relay",
"Persistent link",
"one bookmark that keeps finding this computer (registry only holds ciphertext)"
],
"where": "ui/shell/src/pages/relay/PersistentLink.tsx, docs/design/relay-landing-and-registry.md",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-04",
"area": "Sync, continuity, Relay and remote environments",
"name": "Remembered devices",
"steps": [
"Devices list",
"reconnect without a new code",
"Forget a device"
],
"where": "ui/shell/src/pages/relay/Devices.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-05",
"area": "Sync, continuity, Relay and remote environments",
"name": "Relay sessions and diagnostics",
"steps": [
"Sessions list (who is connected)",
"Diagnostics",
"startup and availability"
],
"where": "ui/shell/src/pages/relay/Sessions.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-06",
"area": "Sync, continuity, Relay and remote environments",
"name": "Relay unavailable",
"steps": [
"Open Relay settings",
"relay is down",
"\"Mini Relay is unavailable\" with reason",
"Try again",
"status updates"
],
"where": "ui/shell/src/pages/relay/index.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-07",
"area": "Sync, continuity, Relay and remote environments",
"name": "Relay indicator",
"steps": [
"Top band shows relay chip (connected, sessions)",
"click",
"Relay settings open",
"manage sessions or devices"
],
"where": "ui/shell/src/frame/RelayIndicator.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-08",
"area": "Sync, continuity, Relay and remote environments",
"name": "Add a remote environment",
"steps": [
"Workspace switcher",
"Environment switcher",
"+ Add environment…",
"name and address",
"pairing",
"listed with status"
],
"where": "ui/shell/src/frame/EnvironmentMenu.tsx, ui/shell/src/state/environments.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-09",
"area": "Sync, continuity, Relay and remote environments",
"name": "Switch environment and bind a window",
"steps": [
"Pick remote",
"window shows environment badge",
"views run on that computer (\"on <computer>\")"
],
"where": "ui/shell/src/frame/EnvironmentMenu.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-10",
"area": "Sync, continuity, Relay and remote environments",
"name": "Remote environment offline or errors",
"steps": [
"Remote not connected",
"badge shows state; messages from other computer rendered as text only",
"Reconnect"
],
"where": "ui/shell/src/state/environments.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-11",
"area": "Sync, continuity, Relay and remote environments",
"name": "Follow host apps from a relay session",
"steps": [
"Pair a phone or browser session",
"turn on follow host apps",
"desktop focuses another app",
"remote view switches with it"
],
"where": "ui/shell/src/state/remoteSync.ts (relayFollowHostApps)",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-12",
"area": "Sync, continuity, Relay and remote environments",
"name": "Personal sync across devices",
"steps": [
"Sign in to Mini account",
"choose what syncs (bookmarks, history, settings)",
"device keys",
"conflict handling"
],
"where": "new (PARITY S3-S4, fixture-tested only)",
"isNew": true,
"page": "settings.html"
},
{
"id": "SYN-13",
"area": "Sync, continuity, Relay and remote environments",
"name": "Continue a task on another device",
"steps": [
"Phone",
"open Remote or paired host",
"see run and requests",
"send follow-up"
],
"where": "apps/remote, docs/design/mobile-and-cross-platform.md",
"isNew": false,
"page": "settings.html"
},
{
"id": "SYN-14",
"area": "Sync, continuity, Relay and remote environments",
"name": "Pair a phone as a full host (mobile)",
"steps": [
"Desktop Settings › Devices shows QR",
"phone scans",
"Noise handshake",
"device grant, revocable"
],
"where": "new (docs/design/mobile-and-cross-platform.md § 5.2)",
"isNew": true,
"page": "settings.html"
},
{
"id": "SYN-15",
"area": "Sync, continuity, Relay and remote environments",
"name": "Phone routes a capability to a paired desktop",
"steps": [
"Phone needs terminal",
"pane header \"on <computer>\" with link glyph",
"stream over paired channel"
],
"where": "new (mobile § 5.2-5.3)",
"isNew": true,
"page": "settings.html"
},
{
"id": "SYN-16",
"area": "Sync, continuity, Relay and remote environments",
"name": "Org workspace runner",
"steps": [
"Org names a runner",
"phone in that workspace routes to it",
"audit entry"
],
"where": "new (mobile § 5.2 point 4)",
"isNew": true,
"page": "settings.html"
},
{
"id": "SYN-17",
"area": "Sync, continuity, Relay and remote environments",
"name": "Hide, don't break on unsupported platform",
"steps": [
"Run Mini on a platform that lacks a capability",
"commands and sidebar entries are left out",
"remote-only views say \"Terminal needs your Mac\"",
"pair a computer"
],
"where": "new (mobile § 5.3)",
"isNew": true,
"page": "settings.html"
},
{
"id": "SYN-18",
"area": "Sync, continuity, Relay and remote environments",
"name": "Phone shell: a room is the unit",
"steps": [
"Open Mini on a phone",
"home is the Rooms miniature",
"one pane at a time; swipe across a room's panes",
"four-cell card and Cairn stones are native sheets"
],
"where": "new (mobile § 4)",
"isNew": true,
"page": "settings.html"
},
{
"id": "UPD-01",
"area": "Updates of Mini itself and install",
"name": "Download and verify an install",
"steps": [
"Release page",
"pick installer",
"verify SHA256SUMS and signature",
"open",
"macOS \"unidentified developer\" or Windows SmartScreen prompt",
"first launch"
],
"where": "README.md § Install, docs/DISTRIBUTION.md",
"isNew": false,
"page": "settings.html"
},
{
"id": "UPD-02",
"area": "Updates of Mini itself and install",
"name": "Command-line install and uninstall",
"steps": [
"Run version installer script",
"checksum",
"install",
"later `install.sh --uninstall` (data stays)"
],
"where": "README.md, docs/RELEASING.md",
"isNew": false,
"page": "settings.html"
},
{
"id": "UPD-03",
"area": "Updates of Mini itself and install",
"name": "Update Mini (manual today)",
"steps": [
"About shows version",
"release page offers new build",
"verify",
"install over old",
"relaunch restores session"
],
"where": "docs/DISTRIBUTION.md (updates are manual)",
"isNew": false,
"page": "settings.html"
},
{
"id": "UPD-04",
"area": "Updates of Mini itself and install",
"name": "In-app update of the binary",
"steps": [
"Update icon in top band",
"notes and size",
"Update",
"signed download verified",
"swap at quit",
"relaunch"
],
"where": "new (PARITY R2 self-update missing; ui/shell/src/frame/UpdateButton.tsx is for apps)",
"isNew": true,
"page": "settings.html"
},
{
"id": "UPD-05",
"area": "Updates of Mini itself and install",
"name": "Update available with org policy",
"steps": [
"Org pins a version or holds updates",
"update icon shows managed state",
"banner says \"managed by your organisation\"",
"no install offered"
],
"where": "new (PORTAL policy areas)",
"isNew": true,
"page": "settings.html"
},
{
"id": "UPD-06",
"area": "Updates of Mini itself and install",
"name": "Relaunch and restore after update",
"steps": [
"After update",
"Restored session strip",
"active pane focused",
"what's new note"
],
"where": "ui/shell/src/frame/ResumeStrip.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "UPD-07",
"area": "Updates of Mini itself and install",
"name": "Data location and uninstall",
"steps": [
"About or Privacy",
"where data lives (profile folder, MINI_HOME)",
"uninstall keeps data",
"Delete data option"
],
"where": "README.md, docs/data-retention",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-01",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Empty app or list",
"steps": [
"Open an app with no data",
"one sentence on what it is",
"one primary action (zero-empty-state rule)",
"no blank panes"
],
"where": "docs/design/onboarding-and-tactile-craft.md § 2",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-02",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Page failed to open",
"steps": [
"Navigation fails",
"card over page area says why (DNS, offline, certificate)",
"Try again, Open in another engine"
],
"where": "apps/browser/src/ui/PageNotes.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-03",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Page crashed twice",
"steps": [
"Renderer crash",
"reload",
"crash again",
"\"Try again\" page with log tip"
],
"where": "PARITY B22",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-04",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Mini is offline",
"steps": [
"Network lost",
"quiet banner",
"local apps keep working",
"portal features show last sync time",
"retry on reconnect"
],
"where": "ui/shell/src/pages/common/errors.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-05",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Portal unreachable",
"steps": [
"Portal down",
"Portal app shows cached data with \"Last updated\"",
"Retry",
"org actions queue or disable"
],
"where": "apps/portal/src/portal.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-06",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Older portal lacks a feature",
"steps": [
"Portal answers 404 on a newer route",
"section says the portal is older",
"controls are not offered",
"link to admin docs"
],
"where": "apps/portal/src/sections/Governance.tsx, apps/portal/src/sections/IdentityGroups.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-07",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Permission denied for an action",
"steps": [
"Action denied by rule, request denied or expired",
"plain message names who and what",
"\"Ask again\" or open the rule"
],
"where": "ui/shell/src/pages/common/errors.ts, ui/shell/src/state/store.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-08",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Blocked by org policy",
"steps": [
"Domain blocked, download blocked, app blocked, setting locked",
"message says \"Your organisation blocks this\" with policy area",
"no workaround offered"
],
"where": "apps/browser/src/orgPolicy.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-09",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Capability not granted",
"steps": [
"App calls a capability it was not granted",
"inline prompt in app frame",
"Allow in review or leave off"
],
"where": "docs/CONTRACT.md § 4",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-10",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Host unreachable",
"steps": [
"Shell cannot reach host",
"full-window \"Mini cannot connect\"",
"Restart host",
"Open logs",
"reconnect resumes"
],
"where": "ui/shell/src/api/client.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-11",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "App crashed or failed to load",
"steps": [
"App frame errors",
"frame shows \"This app stopped\"",
"Reload",
"Open settings",
"Report with log"
],
"where": "ui/shell/src/frame/AppFrame.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-12",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Crash recovery on relaunch",
"steps": [
"Unclean exit",
"relaunch",
"restored session strip and unsaved Editor drafts",
"crash diagnostics offered"
],
"where": "ui/shell/src/frame/ResumeStrip.tsx, apps/editor/src/drafts.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-13",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Page cannot be opened for this member (walkthrough)",
"steps": [
"Shared page needs a sign-in the follower lacks",
"page shows as a problem",
"follower never retries with others' credentials",
"ask presenter or skip"
],
"where": "apps/browser/src/ui/Walkthrough.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-14",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Load failed with retry",
"steps": [
"Any data load fails",
"ErrorState with message",
"Retry",
"never an empty list drawn as \"no items\""
],
"where": "ui/shell/src/pages/common/ui.tsx (ErrorState)",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-15",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Request denied by user",
"steps": [
"Agent action denied",
"agent told",
"step marked denied in run and Activity"
],
"where": "ui/shell/src/pages/requests/index.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-16",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Model not connected",
"steps": [
"Ask the agent with no provider",
"\"No model connected\"",
"detected runtimes listed inline",
"Connect",
"question sends"
],
"where": "ui/shell/src/pages/settings/Models.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-17",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Storage full or write failed",
"steps": [
"Write fails (disk full, readonly)",
"note names path and reason",
"Retry or choose another folder"
],
"where": "docs/CONTRACT.md § 8 Errors",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-18",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Rate limited",
"steps": [
"Portal returns 429",
"message with wait time",
"auto retry"
],
"where": "docs/PORTAL_API.md § Rate limiting",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-19",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Draft recovered",
"steps": [
"Write could not land (offline)",
"drafts kept",
"compare and recover panel"
],
"where": "apps/notes/src/BriefPanel.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-20",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Wrong platform or engine unavailable",
"steps": [
"Open a feature the platform or engine lacks",
"\"Needs X\" state",
"offer install or pair",
"continue elsewhere"
],
"where": "docs/design/mobile-and-cross-platform.md § 5",
"isNew": false,
"page": "settings.html"
},
{
"id": "STA-21",
"area": "Errors, offline, empty, crash, permission denied and policy-blocked states",
"name": "Sealed content while locked",
"steps": [
"Locked Mini",
"sealed reads refused",
"lock screen explains",
"unlock"
],
"where": "ui/shell/src/frame/LockScreen.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-01",
"area": "Accessibility",
"name": "Keyboard-only through the shell",
"steps": [
"Tab and arrow keys through sidebar, panes, top band",
"visible focus ring ≥3:1",
"shortcuts for focus pane, palette, quick style"
],
"where": "DECISIONS D38 (NU1), ui/kit/src/tokens.css",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-02",
"area": "Accessibility",
"name": "Screen reader announcements",
"steps": [
"State changes (toast, layout, restore, search count)",
"announced through a live region",
"pane header and landmarks are named",
"focus moves to the right place"
],
"where": "ui/shell/src/state/announce.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-03",
"area": "Accessibility",
"name": "Text size",
"steps": [
"Appearance",
"Text size (and ⌘+/⌘−)",
"UI rescales in px helper",
"layouts stay usable"
],
"where": "ui/shell/src/pages/settings/Appearance.tsx, ui/kit textPx",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-04",
"area": "Accessibility",
"name": "Reduced motion",
"steps": [
"OS or Settings reduce motion",
"glides and animations become instant or fades",
"motion in orb and pulses stops"
],
"where": "ui/shell/src/state/motion.ts",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-05",
"area": "Accessibility",
"name": "Reduced transparency and increased contrast",
"steps": [
"Switch on",
"blur replaced by opaque materials",
"borders stronger"
],
"where": "ui/shell/src/pages/settings/Appearance.tsx (Reduce transparency, Increase contrast)",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-06",
"area": "Accessibility",
"name": "Forced colors",
"steps": [
"Turn on OS forced-colors",
"shell redraws with system colours",
"seams, selection and focus stay visible",
"no information lost"
],
"where": "ui/shell/src/frame/continuity.ui.test.ts (forced-colors rules)",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-07",
"area": "Accessibility",
"name": "Sidebar and layout by keyboard",
"steps": [
"Focus a sidebar row or divider",
"move with keys",
"resize with Shift+Arrows",
"each change announced",
"Esc cancels"
],
"where": "ui/shell/src/frame/sidebarShortcut.ui.test.ts, magnetic §3",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-08",
"area": "Accessibility",
"name": "Combobox patterns",
"steps": [
"Open palette or settings search",
"input has combobox role",
"listbox follows",
"active option announced",
"Enter picks"
],
"where": "ui/shell/src/frame/Palette.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-09",
"area": "Accessibility",
"name": "Diff and reading without colour",
"steps": [
"Read a diff or status",
"lines say added or removed in words",
"status never colour only",
"works in greyscale"
],
"where": "apps/agent/src/ui/DiffView.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-10",
"area": "Accessibility",
"name": "Reader for screen readers",
"steps": [
"Open PDF with screen reader",
"Reflow view is an article with headings",
"tables keep structure",
"PDF pages offer text fallback"
],
"where": "apps/reader/src/Reflow.tsx",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-11",
"area": "Accessibility",
"name": "Hit targets and touch",
"steps": [
"Use touch density",
"targets meet size",
"no hover-only actions",
"long-press replaces right-click"
],
"where": "docs/design/onboarding-and-tactile-craft.md § 3.4",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-12",
"area": "Accessibility",
"name": "Terminal scrollback for VoiceOver",
"steps": [
"Open Terminal with VoiceOver",
"focus scrollback",
"output is exposed as text",
"commands and results navigable"
],
"where": "docs PARITY T3",
"isNew": false,
"page": "settings.html"
},
{
"id": "A11Y-13",
"area": "Accessibility",
"name": "Voice as an input alternative",
"steps": [
"Hold to talk instead of typing",
"words go to Agent",
"captions show on stage",
"spoken reply is optional"
],
"where": "apps/voice",
"isNew": false,
"page": "settings.html"
}
];
