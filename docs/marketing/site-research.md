# Mini marketing site: research notes

Status: the homepage is built (`tools/site-web/public/index.html`); these notes are the research it was written from, recorded 2026-11-26. Where a fact below has moved on, the homepage and `node tools/site-web/scripts/check.mjs` are current.

## The request

Build a marketing page for Mini in the style of https://gradium.ai/ :

- a rich website that represents how Mini works, close to how it actually looks
- Mini's own UI elements reproduced on the page, so the page shows our theme and quality of work
- gradium.ai is the bar for structure and craft level, not something to copy text, images or code from

## Research status

| Track | Status | Section |
|---|---|---|
| Product facts for copy | Done | 1 to 9 below |
| Mini design tokens, shell anatomy, kit components, logo assets | Done, with gaps listed at the end of the section | "Design tokens and shell anatomy" |
| gradium.ai teardown and Dribbble references | Done in part: measured styles and five Dribbble shots recorded; gaps listed under "Open gaps" | "Reference teardown" |

How the facts were gathered: targeted extracts from the repo, not whole-file reads. `docs/PERFORMANCE-2026-11-17.md` was only grepped. `docs/DECISIONS.md`, `PARITY*.md` and `docs/design/*` were not read. Commit subjects were read only partially. Re-check any figure against its source file before it goes on a public page.

## 1. What Mini is

- "Mini is a small desktop core plus mini apps. The core is the shell: workspaces, layout, the sidebar (Browser, Day or Stacks layout), approvals, activity, settings. Everything else is an app installed from a catalog" (`README.md`).
- "Mini is a small native core plus installable **mini apps**… Everything else… is a package that is installed, configured, run, disabled or uninstalled through the same path" (`docs/ARCHITECTURE.md`).
- "Mini is an MCP server" (`README.md`, External agents section).
- The README intro still lists "Voice, Island" and its demo paragraph mentions both. Island is fine (see section 3). Voice Island is retired.

## 2. Differentiators

- **Small core, everything is an app.** One Rust binary, `mini`. Budget targets: binary ≤ 25 MB, idle host RSS ≤ 40 MB. No Node runtime in production, no Electron (`ARCHITECTURE.md`). These are targets, not measurements.
- **Approvals.** Every call is checked in this order: token, actor, declared action, grants and rules (local, then org policy), then allow, deny, or a request that waits. Requests appear in **Requests** (`ARCHITECTURE.md`, Security model).
- **Vault.** "Secrets never reach apps or models: the vault fills credentials into native webviews or injects provider keys inside `model.*` calls" (`ARCHITECTURE.md`).
- **Activity log.** Every allow, deny or request decision and every agent action invocation is logged. Org-context events also go to the portal audit (`ARCHITECTURE.md`).
- **Local-first.** Data lives in `~/Library/Application Support/Mini` on macOS and `~/.local/share/mini` on Linux, in SQLite (`mini.db`). `MINI_HOME` overrides the folder (`README.md`, `ARCHITECTURE.md`).
- **Portal / org.** `mini portal` is a multi-org server (SQLite). It hosts the catalog, members, policies, templates and audit (`ARCHITECTURE.md`, `README.md`).
- **External agents.** `mini mcp` (stdio) and `/mcp` (streamable HTTP). `EXTERNAL_AGENTS.md` documents Claude Code, Codex and Cursor.
- **Browser engine.** The Browser app uses the system webview (WKWebView on macOS, WebKitGTK on Linux, WebView2 on Windows). A Chromium engine is a "developer preview" app that downloads Chrome for Testing from Google (catalog description).
- **Remote.** Relay pairs a phone to the desktop through a browser launcher (`DISTRIBUTION.md`).

## 3. App catalog

All 26 entries in `packages/catalog.json` have a matching `.minipkg` in `packages/`. `catalog.json` is modified but uncommitted in the working tree; its last commit is `ce7dd4c8` ("catalog repacked from current source"). Descriptions come from the manifests; long ones are truncated at about 100 characters.

| App | id | Version | What it does |
|---|---|---|---|
| Agent | `dev.mini.agent` | 1.9.0 | Built-in agent; uses your installed apps' actions and asks before anything external or destructive |
| Browser | `dev.mini.browser` | 1.6.0 | Tabs in the sidebar, snooze, groups, private browsing, reader mode, find |
| Builder | `dev.mini.builder` | 1.1.0 | Studio for making a Mini app from a working blueprint |
| Canvas | `dev.mini.canvas` | 0.2.0 | Shared sketching board |
| Capital | `dev.mini.capital` | 0.1.0 | Private plan and review of your hours |
| Check-ins | `dev.mini.checkin` | 0.1.0 | Project check-ins and release readiness |
| Creative | `dev.mini.creative` | 0.1.0 | Live sessions with a shared board of cards to sort and vote on |
| Dashboard | `dev.mini.dashboard` | 1.3.0 | Start page with widgets |
| Editor | `dev.mini.editor` | 1.1.0 | Small code editor for the workspace folder |
| Chromium (developer preview) | `dev.mini.engine.chromium` | 0.2.0 | Chromium engine, downloaded as Chrome for Testing |
| Files | `dev.mini.files` | 1.0.0 | Browse and preview files; checkpoints before edits and rewind |
| Focus | `dev.mini.focus` | 0.1.0 | Private focus timer |
| Island | `dev.mini.island` | 1.0.0 | Live-activity island in the top bar |
| Moldable | `dev.mini.moldable` | 0.2.0 | Inspect live objects through custom views you write as small scripts |
| Notes | `dev.mini.notes` | 1.3.0 | Markdown notes with checklists, #tags and [[links]] |
| Portal | `dev.mini.portal` | 0.3.0 | Org messages, people, requests, admin tools |
| Reader | `dev.mini.reader` | 1.0.0 | PDF reader with Light, Dark, Sepia and HDR modes |
| Recipes | `dev.mini.recipes` | 1.3.2 | Reusable tasks for Notes, Browser, Terminal, Editor and Team board |
| Remote | `dev.mini.remote` | 1.0.0 | Touch Bar and control deck for the current app |
| Schedule | `dev.mini.schedule` | 0.1.0 | Shared week of your workspace or project |
| System Monitor | `dev.mini.sysmon` | 1.1.1 | Memory, processor and disk use of Mini itself |
| Team board | `dev.mini.teamboard` | 1.1.1 | Org's shared task board |
| Terminal | `dev.mini.terminal` | 1.4.0 | Real shells with tabs, split panes, profiles and snippets |
| Dusk | `dev.mini.theme-dusk` | 0.1.0 | Warm theme pack |
| Vault | `dev.mini.vault` | 1.1.0 | Manage vault items, live 2FA codes, saved metadata |
| Voice | `dev.mini.voice` | 2.1.0 | Hold a shortcut to speak to the Agent |

- Voice Island (`apps/voice-island`, source removed) is not in the catalog. Island is a separate app, still listed and packed.
- The README's Layout section lists only six apps and looks stale (inferred, not confirmed).

## 4. Agents

- **Harnesses** (`AGENT_HARNESSES.md`): the built-in loop, ACP agents (any agent that speaks ACP can be registered), Claude Code, Codex and Pi.
  - All ask before acting, except Pi. Pi runs with `--no-tools`, so it has nothing to ask about.
  - Codex asks only when it wants to go beyond its read-only sandbox.
- **Models:** Settings → Models. An environment API key is read each time it is used and never copied into the vault (commit `5786140d`).
- **Modes:** Ask, Full and Read.
- **External agents:**
  - The first connection raises a one-time "wants to connect to Mini" request.
  - After that, each action is exposed as an MCP tool tagged with a side-effect class: `none`, `local`, `external` or `destructive`.
  - A request that needs approval waits up to 2 minutes. If it is denied, or a rule blocks it, the agent gets an error with the reason.
  - "Allow for this task" covers that MCP session.
  - **Settings › Connected agents** lists agents and lets you revoke one; revoking takes effect at once.
- **What the user sees:** Requests, Activity (filterable by agent) and Connected agents.
- **Vault:** the Vault app is exempt from per-use approval for its own items (commit `d7141fa5`). Linked copies, other apps, ask and deny rules and a locked vault are unchanged.
- **Logs:** `mini logs` prints the log with secrets removed.

## 5. Portal and teams

**Exists (docs and README):**

- Multiple orgs, workspaces and projects
- Roles, invites and a package catalog
- Templates, and policies in the areas agent, browser, data, models, devices, publishing and dashboard, with a draft and a publish step
- Devices and audit
- Approval routing for app submissions by scope: user, project, workspace, org or public
- Project updates, and a Team board
- The demo org "Acme", seeded with `--seed-demo`

**Not implemented** (`PORTAL_API.md`): task attachments, task history beyond the audit, notifications other than mentions and assignments, moving a task between boards.

**Draft only:** commit `f8241aff`, "Design: whole Mini in a browser behind a sign-in… (draft)". Spec: `docs/superpowers/specs/2026-11-26-browser-sign-in-direct-relay-design.md`.

## 6. Platforms, distribution, licence

- **Platforms** (`DISTRIBUTION.md`):
  - macOS 13+ on Apple silicon or Intel, as a universal DMG or ZIP
  - Windows 10 or 11 x64, as a setup EXE or portable ZIP (needs WebView2)
  - Linux x64, as a Debian package for Ubuntu 24.04-era systems with WebKitGTK 4.1; tarball and AppImage also need glibc 2.39+
- **Status** (as of 18 Nov 2026): "the first public desktop beta is forthcoming".
- **Signing:** the Mac build lacks Apple notarization and may show an "unidentified developer" warning. The Windows installer is unsigned and may trigger SmartScreen.
- **Integrity:** a minisign-signed `SHA256SUMS`. Updates are manual.
- **Version:** `Cargo.toml` has `0.1.1-beta.2`.
- **URLs:** https://mini-platform-downloads.web.app/ , https://github.com/Kommavineethkumar/mini-releases/releases , https://mini-relay.web.app/
- **Licence:** `LICENSE` is Apache-2.0 and `NOTICE` exists. `docs/LICENSING.md` records a decision of 2026-11-08: Mini is Apache-2.0, but "the repository and the releases stay private for now."
  - An "open software under Apache 2.0" line exists only as proposed Settings › About › Licences text.
- **Dependency audit:** no GPL, LGPL, AGPL, SSPL or BUSL components. One MPL-2.0 crate (`option-ext`) is shipped unmodified.

## 7. Measured numbers

Source: `docs/PERFORMANCE-2026-11-17.md`, dated 17 Nov 2026.

| Measurement | Value | Limit |
|---|---|---|
| Binary size | 19,324,864 bytes | 26,214,400 |
| Catalogue size | 5,102,300 bytes | 8,388,608 |
| Packages embedded in the binary | 21 of 21 | |
| Reader startup JavaScript | 1,820,765 → 188,546 bytes | |
| Startup smoke test | 21 of 21 main views loaded, zero uncaught page errors | |

Interaction timings (five trials each, median input-to-captured-change in a native run):

| Interaction | Median |
|---|---|
| Open Controls | 78.6 ms |
| Dismiss Controls | 24.6 ms |
| Return to Terminal | 70.8 ms |
| First drag move to visible sidebar movement | 44.2 ms |

Caveats:

- The doc says these timings are callback and visible-embedding measurements, not a fully painted terminal.
- A drag-memory workload (12 rounds, 216 switches) measured Chrome RSS only.
- The binary size and the 21-package count predate the current 26-app catalog.
- `LICENSING.md` (2026-11-08) counts 383 shipped components (344 Rust, 37 JavaScript, 2 native).
- No startup-time or test-count figures were found.

## 8. Do not claim

- A public beta is live. `DISTRIBUTION.md` says it is "forthcoming".
- Notarized or signed installers.
- Open source or a public repository. Apache-2.0 with a private repo is the documented state.
- Voice Island.
- Browser-based Mini behind a sign-in (draft only).
- Binary ≤ 25 MB or idle RSS ≤ 40 MB as measured guarantees. They are targets; only the 19.3 MB build figure is documented.
- `mini app new`, `dev`, `pack` and `publish`. These CLI commands are "not implemented".
- Pi tool use.
- Auto-update. Updates are manual.
- The Chromium engine as production-ready. It is a developer preview.

## 9. Build your own app

Source: `APPS.md`, `ARCHITECTURE.md`.

- An app is a folder with `manifest.json`, `icon.svg`, a UI (Vite entry `index.html`, Preact recommended) and an optional `src/worker.ts`. The worker builds to a single `worker.js` ES module that runs headless in QuickJS.
- Scaffold: `node tools/create-app.mjs`
- Pack: `node tools/pack-apps.mjs` zips `apps/*/dist` into `packages/<appId>.minipkg`
- Install: `mini app install <file.minipkg> [--scope user|workspace|project] [--yes]`
- Hot reload: `POST /api/v1/dev/link` on a `mini serve --dev` host
- Publish: `POST /api/v1/packages/publish` or Library › Publish, to a project, workspace or org scope
- SDK: `@mini/sdk` (`mini.ready`, `mini.kv`, `mini.invoke`, `mini.model.complete`, `mini.pty`)
- Check actions from the CLI: `mini call <action> [json]`

## Design tokens and shell anatomy

Read from the repo; nothing was modified. Items marked **[inferred]** were not read directly. Gaps are listed under "Not covered" at the end of this section.

### D1. Design tokens

- Source of truth: `ui/kit/src/tokens.css` (1,119 lines, no `@import`s). Light is the default; dark applies via `.dark` on `<html>` or a container.
- `tools/relay-web/public/vendor/mini-tokens.css` is a stale, slightly older copy. It lacks `--warn/--info/--conn-*` and the `--bot-*` tokens. `tools/relay-web/scripts/sync-kit.mjs` (`npm run sync`) regenerates it. Use the kit file.
- There are no `--art-*`, `--orb-*`, `--cushion-*`, `--pad-*` or `--gap` tokens in the shipped kit (grepped css, ts, tsx and md). The nearest equivalents are `--sp-*` (spacing), `--r-*` and `--ns-*` (the "Nightshift" tokens).

**Light (`:root, .mini`)**

- Surfaces: `--desk:#e9e9ea; --side:#f2f2f3; --field:#ffffff; --ground:#fafafb; --raised:#ffffff; --raised2:#fbfbfc; --wash:#f4f4f6; --sheet:#ffffff; --pop:#ffffff`
- Ink: `--ink:#111216; --ink2:#24262d; --muted:#545663; --faint:#636572`
- Hairlines: `--hair:rgba(0,0,0,.10); --hair2:.16; --hair3:.24`
- States: `--sel:rgba(0,0,0,.06); --hover:.035; --press:.065; --fill:.035; --fill2:.055`. `--highlight:rgba(255,255,255,.75)`
- Shadows:
  - `--pill-shadow:0 0 0 .5px rgba(0,0,0,.18),0 1px 1.5px rgba(0,0,0,.07),inset 0 1px 0 var(--highlight)`
  - `--card-shadow:0 0 0 .5px rgba(0,0,0,.16),0 1px 2px rgba(0,0,0,.06)`
  - `--pop-shadow:0 0 0 .5px rgba(0,0,0,.15),0 2px 6px rgba(0,0,0,.05),0 22px 56px -16px rgba(0,0,0,.26)`
  - `--win-shadow:0 0 0 .5px rgba(0,0,0,.15),0 4px 12px rgba(0,0,0,.05),0 30px 70px -20px rgba(0,0,0,.28)`
  - `--canvas-shadow:0 0 0 .5px rgba(0,0,0,.16),0 1px 3px rgba(0,0,0,.06)`
- Materials:
  - `--mat-thin:rgba(250,250,252,.8)` with `blur(26px) saturate(1.7)`
  - `--mat-regular:rgba(250,250,252,.88)` with `blur(30px) saturate(1.8)`
  - `--mat-chrome:rgba(250,250,252,.92)` with `blur(20px)`; the saturate value was not captured
  - `--mat-rim:inset 0 1px 0 var(--highlight),inset 0 0 0 .5px rgba(255,255,255,.4)`
- Accent: `--sys-accent:#007aff` (dark `#0a84ff`). Falls back to the OS `AccentColor` where supported. `--on-accent:#fff; --link:#1f5fd1`
- Semantic colours: agent `#db660f` (ink `#a84d09`), progress `#2f6fe4` (ink `#1d55c4`), ok `#178542`, warn-ink `#7f5300`, danger `#cc292e`, private `#7047d6`, mark `#e0306b`
- Nightshift (glass): `--ns-glass:rgba(250,250,252,.82); --ns-glass-border:rgba(0,0,0,.10); --ns-glass-filter:blur(28px) saturate(1.5); --ns-row-active:#e9e9ec; --ns-coral:#e2531a; --ns-emerald:#12924a`
  - `--ns-card-rim:0 0 0 .5px rgba(0,0,0,.11),0 8px 24px -10px rgba(0,0,0,.07),inset 0 1px 0 rgba(255,255,255,.8)`
  - `--ns-composer-shadow:0 0 0 1px rgba(0,0,0,.10),0 12px 32px -12px rgba(0,0,0,.10),inset 0 1px 0 rgba(255,255,255,.85)`
- Peer hues (presence): `#c2410c #1d63d8 #15803d #a21caf #96600a #0e7490 #6d4fd8` and one more that was not captured

**Dark (`.dark`, "Nightshift obsidian")**

- Surfaces: `--desk:#050505; --side:#111112; --field:#18181b; --ground:#0c0c0e; --raised:#18181b; --raised2:#1d1d21; --wash:#121215; --pill:#1a1a1e; --pop:#1c1c20; --sheet:#141417`
- Ink: `--ink:#f5f5f7; --ink2:#e4e4ea; --muted:#b0b0bc; --faint:#868693`
- Hairlines: `rgba(255,255,255,.095/.145/.21)`. `--highlight:rgba(255,255,255,.065)`
- Materials: `--mat-thin:rgba(20,20,23,.72)`, regular `.88`, chrome `.92`
- Semantic colours: agent `#ff7a45`, progress `#6c98f8`, ok `#4ade80`, warn `#f2c14e`, danger `#ff706b`, private `#a98bff`, mark `#ff5c93`
- Nightshift: `--ns-glass:rgba(14,15,13,.78); --ns-row-active:#1f1f24`
- Shadows (only partly captured): `--card-shadow:0 0 0 1px rgba(255,255,255,.09),inset 0 1px 0 rgba(255,255,255,.045)`; `--pill-shadow:0 0 0 1px rgba(255,255,255,.10),0 1px 2px rgba(0,0,0,.5),inset 0 1px 0 var(--highlight)`

**Fonts**

- `--sans:"Google Sans","Product Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif`
- `--mono:"Google Sans Code",ui-monospace,"SF Mono","Cascadia Mono",Menlo,Consolas,monospace`
- `--font-features:"kern" 1,"liga" 1,"calt" 1`; mono uses `"liga" 0,"calt" 0`
- Type scale (× `--text-scale`, default 1): micro 10.5px, meta 11px, sm 12px, body 13px, title 14px, lead 15px, head 20px
- Tracking: `--tracking-tight:-0.022em; --tracking-ui:-0.011em; --track-body:-.004em`. Line height: `--lh:1.45; --lh-tight:1.25`
- Body rendering: antialiased, `text-rendering:optimizeLegibility`
- Font files (both SIL OFL 1.1, licence texts beside them) in `ui/kit/src/fonts/`: `GoogleSans-Variable-Latin.woff2` (weight 400–700), `GoogleSansCode-Variable-Latin.woff2` (400–600), `OFL-GoogleSans.txt`, `OFL-GoogleSansCode.txt`. Duplicated at `tools/relay-web/public/vendor/fonts/`.
- The `@font-face` rules use `font-display:swap`, and the unicode-range excludes the arrows U+2191 and U+2193.

**Radii, sizes, spacing**

- Radii: `--r-xs:4px; --r-sm:6px; --r-md:8px; --r-lg:10px; --r-xl:12px; --r-2xl:14px`
- Sizes: `--row:28px; --hit:28px; --hit-sm:24px; --hit-lg:34px; --icon-hit:26px; --field-h:30px; --menu-row:24px; --seg-h:24px`. On a coarse pointer these grow to 40–48px.
- Spacing `--sp-1..12`: 4, 8, 12, 16, 20, 24, 32, 40, 48px
- `--blur:blur(26px) saturate(1.7)`

**Motion**

- Durations: `--dur-fast:120ms; --dur-base:150ms; --dur-layout:280ms; --dur-enter:400ms; --dur-exit:160ms`
- Easings: `--ease:cubic-bezier(.2,.8,.2,1); --ease-pop:cubic-bezier(.3,1.2,.5,1); --ease-exit:cubic-bezier(.4,0,1,1); --ease-in-out:cubic-bezier(.45,0,.2,1); --e-glide:cubic-bezier(.45,0,.15,1)`. `--t-glide:950ms; --t-press:90ms`
- Keyframes: `mini-pop`, `mini-rise` (translateY 12px, scale .98), `mini-menu`, `mini-sheet`, `mini-fade`

### D2. Theme packs

Packs are `ui/shell/src/themes/<id>/theme.json`. Each sets `material:"solid"` (all seven), a `radius` multiplier, `layout` and light/dark tokens.

- **Default look:** the Classic material with the kit tokens above (neutral grey, system-blue accent, Google Sans, 13px). Liquid Glass is parked per `docs/design/liquid-glass-and-widget-themes.md` (re-scoped 2026-11-20). The doc names `data-material` as `liquid | classic`; the shipped default was not confirmed.

| Pack | Radius | Sidebar | Character |
|---|---|---|---|
| spine | 0.5 | rail | White ground, electric-blue accent `#1c2cff` (dark `#8b95ff`) |
| night | 1 | rail | Blue-slate ground (`#07080c` dark, `#eaeff5` light), accent `#7cc8ff` dark / `#1d4ed8` light, a "lamp": 2px inset line beside the current item |
| pearl | 1.35 | rail | Island switcher and field, shelf lists, soft grey `#eceef2` ground, near-black accent |
| poster | 0 | full | Swiss style: heavy uppercase pane heads, square corners, black/white accent, banner "working" indicator |
| dial | 0.85 | rail | Fan switcher, card lists, warm paper `#f4f4f2`, orange accent `#c2410c` |
| pencil | 0.35 | full | Cream paper `#f8f3e8`, red accent `#c6302a` |
| shapes | 1.5 | full | Indigo ink `#12133a`, accent `#2a33c9`, cream ground `#fbfaf5` |

Related files, not read in full:

- `ui/mock/matte/DESIGN.md`: a separate direction, "Matte". Tokens `--under #131415/#dcdcd8`, `--sheet #1e1f21/#f2f2ef`, `--raised #2c2e30/#fdfdfc`, `--well`, and one blue `--lit #0a93f5/#0a84e6`. It is a mock, not the shipped theme.
- `ui/mock/THEME-FORMAT.md` (245 lines): not read.
- `ui/mock/designs/*`: HTML mocks of each pack.

### D3. Shell anatomy

- `.shell` is `position:fixed; inset:0`, with `background: --side` blended at 64% as a translucent plane.
- **Sidebar:** width `--sbw:252px` (rail `68px`, none `0`). It has no box of its own; the shell plane shows through. On macOS the traffic lights sit above it.
- **Top band:** 48px high. Left to right: sidebar button, title (14px/600, with an 11.5px muted subtitle), a centred "island" (30px high, dims to .66 opacity when idle), view actions on the right.
- **Stage:** the main area has a top-left radius of `--stage-r:16px`. Panes use `--pane-r:14px`, background `--ground`, `box-shadow:var(--canvas-shadow)`. A focused pane gets `0 0 0 1px var(--hair3)`. Attached panes meet on a 1px hairline.
- **Sidebar contents, top to bottom:**
  1. Workspace switcher and environment badge
  2. Search pill: text "Search, open or ask" plus a `⌘K` kbd. 32px high, radius 9px, `--sb-fill2` background, `inset 0 0 0 1px` hairline
  3. Layout-specific block
  4. Pinned layouts
  5. The list
- **Layouts:** `"browser" | "day" | "stacks" | "zero" | "sites"`
  - Browser: favourites and app buttons (40px "pins"), then an "All apps" button with a grid icon and a hidden-count. The list is labelled "Tabs and items".
  - Day: a `DayHeader` and a `DayList`, labelled "Today".
  - Stacks: a `StacksList`, labelled "Stacks".
  - Day and Stacks row styling was not read; the `sidebar/*.tsx` files hold it.
- **Rows:** `.sb-item` is min 32px high, radius 7px, margin `0 8px 1px`. Selected rows use `--sb-sel:var(--sel-strong)` (rgba .08) with `inset 0 0 0 1px --sel-strong-line` and a 1px soft shadow, at font-weight 550.

**Approval card** (sources: `ui/shell/src/frame/Overlays.tsx`, `pages/requests/logic.ts`)

- Quick toast: summary text, a sub-line `"<actor> · <kind label> · <risk> risk"`, and buttons **Deny** and **Approve** (primary). High-risk, install and update requests show **Review**; questions show **Answer**.
- Full dialog:
  - Title is the summary, subtitle `"<Kind> request"`, width 520px.
  - A risk pill on top: "high risk" is danger, medium is warn, low is ok. It can add a "Routed to your organisation" pill.
  - A key/value list with "Asked by" etc.
  - Footer buttons: ghost "All requests", then **Deny** (danger), **Allow once**, **Allow for this task**, **Always allow** (primary). "Always allow" is hidden for install and agent_connect.
  - Other copy: "Fill once", "Allow on <host> for this task", "Allowed once", "Declined."
- Agent change-set card (`apps/agent/src/ui/ChangeSetCard.tsx`): **Show in Editor**, **Approve and write** (primary), **Reject**, **Revert what was written**.

**Command palette**

- Scrim `--scrim-dark`, fixed, centred; width `min(740px, 100vw-32px)`, max-height `min(520px,76dvh)`, top `14dvh`.
- Radius 16px (the kit's `--r-2xl`, 14px, may override it in `native.css`); `--mat-regular` with its blur, `--mat-rim` and `--pop-shadow`. Animates in over 280ms from translateY(-6px) at scale .98.
- Head: 17px input with placeholder "Search apps, actions, clipboard, or ask", then a segmented scope control: All, Actions, Apps, Views, Settings, Clipboard, Windows, Snippets, Emoji.
- Section headers are 11px/600 muted. Items are min 40px high, padding `6px 10px`, radius 8px; the selected item uses `--sel`. Item sub-lines are mono 11.5px. An optional 320px detail pane sits on the right.
- Footer: `↑↓ move`, `↵ <verb>`, `⇥ edit fields`, `⌘↵ ask the agent instead`, and `esc close` pushed right.

### D4. Kit components

Exports (`ui/kit/src/index.ts`): Icon, Button, IconButton, Pill, Badge, Kbd, Toggle, Checkbox, Radio, Segmented, Tabs, Field, TextArea, Select, Listbox, Avatar, Tile, Spinner, Stat, Bars, HeatGrid, Card, Section, SettingRow, PageHead, SubNav, Table, Empty, Skeleton, Dialog, Sheet, Popover, Toast/ToastStack, KV, Ring, Widget* components, StatePanel, Stepper, plus a bot avatar and presence.

```css
.btn{min-height:var(--hit);min-width:var(--hit);padding:0 12px;border-radius:7px;border:0;background:var(--pill);box-shadow:var(--pill-shadow);font-size:var(--fs-body);font-weight:500;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;flex:none;color:var(--ink);letter-spacing:var(--track-body)}
.btn.primary{background:var(--accent);color:var(--on-accent);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 0 0 .5px rgba(0,0,0,.12),0 1px 2px rgba(0,0,0,.12)}
.btn.ghost{background:transparent;box-shadow:none}
.btn.danger{background:var(--danger-wash);color:var(--danger-ink);box-shadow:none}
.btn.sm{min-height:var(--hit-sm);padding:0 9px;font-size:var(--fs-sm);border-radius:var(--r-sm)}
.btn:disabled{opacity:.45}
.btn:active:not(:disabled){transform:scale(.97)}
.chip{height:22px;padding:0 8px;border-radius:var(--r-sm);background:var(--fill2);font-size:calc(11.5px*var(--text-scale));display:inline-flex;align-items:center;gap:5px;color:var(--ink)}
.kbd{font-family:var(--font);font-size:var(--fs-meta);color:var(--muted);box-shadow:inset 0 0 0 1px var(--hair2);border-radius:var(--r-xs);padding:0 4px;line-height:16px;min-width:16px;text-align:center;display:inline-block}
.inp{height:var(--field-h);box-sizing:border-box;border:0;border-radius:var(--r-md);background:var(--field);box-shadow:0 0 0 .5px var(--hair3),inset 0 1px 1px rgba(0,0,0,.03);padding:0 10px;font-size:var(--field-fs);width:100%;color:var(--ink);transition:box-shadow var(--dur-fast) var(--ease)}
.inp:focus{outline:none;box-shadow:0 0 0 2px var(--focus-ring)}
.card{background:var(--raised);border-radius:var(--r-xl);box-shadow:var(--card-shadow)}
.mini-seg{position:relative;display:inline-flex;padding:2px;gap:2px;border-radius:var(--r-md);background:var(--fill2)}
.mini-seg .thumb{position:absolute;top:2px;bottom:2px;border-radius:var(--r-sm);background:var(--raised);box-shadow:var(--pill-shadow)}
```

- `.btn.primary:hover` applies `filter:brightness(1.07)`. The `.btn.primary` accent is overridden to `var(--sys-accent)` later in the file.
- The `.mini-switch` base rule was not found; only its focus and forced-colors rules were seen. The switch is probably styled inline or by a component **[inferred]**.
- Sidebar search pill: `min-height:max(32px,28px); border-radius:9px; background:var(--sb-fill2); box-shadow:inset 0 0 0 1px var(--sb-sep); padding:0 8px 0 10px`

### D5. Brand assets

- Folder `assets/brand/`:
  - SVGs: `mini-icon.svg` (macOS tile with margin and shadow), `mini-icon-flat.svg` (full-bleed, Windows/Linux), `mini-icon-small.svg`, `mini-icon-16.svg`, `mini-icon-store.svg`, `mini-tray-template.svg`, `mini-tray-white.svg`
  - Other: `linux/hicolor/scalable/apps/mini.svg`, `png/`, `store/`, `tray/`, `mini.icns`, `mini.ico`, `build_icons.py`, `contact-sheet.png`
- The mark is a lowercase **"mi"** (a rounded-stroke "m" plus an "i") with an orange dot, on a dark gradient tile. There is no separate wordmark file. The Relay page renders its brand as a small "m" tile plus the text "Mini".
- Colours: letters `#f6f6f9`, dot `#fc9e3d`, tile gradient `#383841` → `#1c1c23`.
- `mini-icon-flat.svg` (973 bytes):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><title>Mini</title><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#383841"/><stop offset="1" stop-color="#1c1c23"/></linearGradient><linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".5" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#fff" stop-opacity=".13"/></linearGradient></defs>
<rect x="0" y="0" width="1024" height="1024" rx="230" fill="url(#g)"/>
<rect x="3" y="3" width="1018" height="1018" rx="227" fill="none" stroke="url(#h)" stroke-width="6"/>
<path d="M246.5 774.0V420.0M246.5 508.5A88.5 88.5 0 0 1 423.5 508.5V774.0M423.5 508.5A88.5 88.5 0 0 1 600.5 508.5V774.0M777.5 420.0V774.0" fill="none" stroke="#f6f6f9" stroke-width="101.5" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="777.5" cy="264.2" r="64.9" fill="#fc9e3d"/></svg>
```

- `assets/brand/mini-icon.svg` has the same letter shapes on an 824px tile at (100,100) with rx 185, a blurred drop shadow and the same hairline. Path: `M287.0 734.0V434.0M287.0 509.0A75.0 75.0 0 0 1 437.0 509.0V734.0M437.0 509.0A75.0 75.0 0 0 1 587.0 509.0V734.0M737.0 434.0V734.0`, stroke width 86, dot at (737,302) r 55.
- `tools/relay-web/public/favicon.svg` is a different, older blue "m" tile (`#3395ff` → `#007aff`) and does not match the main mark.
- Icons: `ui/kit/src/icons.ts` holds named SVG path strings; `tools/relay-web/public/vendor/icons.js` is a copy of a subset.

### D6. Existing web pages

- `tools/relay-web/` is the "Mini Relay" launcher, a static Firebase Hosting site with no bundler and no dependencies (`package.json`: "no dependencies, no build"). Live at https://mini-relay.web.app . Design doc: `docs/design/relay-landing-and-registry.md`.
- Layout: `public/index.html` (a 48px band, a 264px sidebar and a pane in a grid), `relay.css` (137 lines), `app.js`, `model.js`, `theme.js`, `config.js`, `manifest.webmanifest`, and `vendor/` (tokens, fonts, icons).
- Token reuse: `index.html` links `/vendor/mini-tokens.css`, which `scripts/sync-kit.mjs` copies from `ui/kit/src` together with the fonts and a subset of icons. `relay.css` only lays things out and takes colours from the tokens. The CSP forbids inline styles.
- Likely home for the marketing site **[inferred from this one example]**: a sibling static site under `tools/`, such as `tools/<name>-web/public/`, with its own `sync` script and vendored tokens. `tools/templates/`, `tools/build-dev-docs.mjs` and the root `developer/` folder were not read and are other possible homes.

### D7. Screenshots

- `apps/notes/listing/screenshots/home.png` (viewed): a light-theme Notes window, roughly 1180×840. Breadcrumb "Notes / **Notes**", a "Search notes" field with a "+" button, three note rows (Groceries, Ideas, Launch checklist) each with a bold title, a "Just now" timestamp and a one-line preview. The right pane is an empty state: icon tile, "Select a note", "Pick a note on the left, or start a new one.", and a "New note ⌘N" button. Plain white, thin hairlines, very airy.
- `apps/sysmon/listing/screenshots/diagnostics.png` (viewed): "Diagnostics" with the line "Mini only, never your other programs…". A white "Refresh" button and a blue primary "Copy diagnostics" button. Four KPI cards (PROCESSOR 1.5%, MEMORY 62.1 MB, DISK 4.46 MB, HEALTH 0.06 ms) with uppercase 11px labels, 26px values and sparklines. Below, a "Processor" line-chart card with blue and orange lines. White cards with about 12px radius and hairline borders.
- `assets/brand/contact-sheet.png` (viewed): the "mi" icon at each size in light and dark.
- Not viewed:
  - `apps/terminal/listing/screenshots/home.png`
  - `docs/superpowers/specs/shots/2a-avatar-sheet.png`
  - `packaging/macos/dmg-background(.@2x).png`
  - `scratchpad/ws-onboard/shots/*.png` (about 26 onboarding and portal captures at 1280 and 390 widths; portal and first-run flow, not the main shell)
- No screenshot of the full shell (sidebar, panes, palette) was found. `tools/shell-shots.mjs` is a Playwright script that produces them; it has not been run. The `ui/mock/*.html` mocks are another visual source.

### Not covered

- Tokens: the full dark shadow strings, `--mat-chrome-filter`, the remaining peer hue, the Liquid override block (`[data-material="liquid"]`, around line 146 of `tokens.css`).
- Themes: `ui/mock/THEME-FORMAT.md`.
- Shell: Day and Stacks row CSS, the toast-stack CSS, the `Overlays.tsx` key/value rows.
- Kit: the `.mini-switch` base CSS.
- Screenshots: no real full-shell screenshot was viewed.

## Reference teardown

Gathered over three runs. The first captured screenshots and the mobile hero (R1); two follow-up runs measured the desktop page (R2) and collected Dribbble references (R3). Each part states its own limits, and what is still missing is collected under "Open gaps".

### R1. gradium.ai, mobile hero at 390px (from the first run)

Only the top of the mobile page was captured; the scroll never moved, so nothing below the hero was seen at this width.

- **Announcement bar:** a white strip with a marquee ("NEW · Introducing Phonon · Our first open, on-device TTS model") and a black "Check it out →" pill pinned at the right.
- **Nav:** collapses to the logo, a "Talk to us" text link, a white "Sign in" pill and a hamburger.
- **Hero:** the headline "Real-world voice models" stays about 60px, on two lines. A glassy demo card (a "Text-to-speech" dropdown, a text area, a play bar with a "0:00" timer, and "Harper" and "English" selects) is laid over the middle of the headline.
- **Background:** a particle ribbon of coloured dots on black.
- **Cookie banner:** covers the bottom of the view with Reject, Customize and Accept buttons.

### R2. gradium.ai, desktop teardown

Limits: the numbers come from computed styles read through the `aside` CLI and are the reliable part. The section outline is built from the page's headings and scroll offsets, and the 12 screenshots were not all re-viewed for it, so the per-section visual notes are thin. The page was requested at 1440px but laid out at 1600px, so widths are at 1600px; sizes and spacing are unaffected.

**Section outline (heading, approximate Y offset in px)**

| Y | Section |
|---|---|
| 0 | Nav: fixed, 67px tall |
| ≈44 | Hero: H1 "Real-world voice models", with a demo card overlapping it |
| ≈1513 | "The fastest text to speech. Accurate and on time at scale." (a second H2 with the same text sits at Y 0, probably a hidden or sticky duplicate) |
| ≈2273 | "Full suite of voice AI models to power your agents": product/model grid, led by a "Models" eyebrow |
| ≈5700 | "Built by the pioneers of voice AI": credibility |
| ≈6152 | "Behaves the same for one request or a hundred thousand.": a four-card row at Y≈6434–6656 (Real-time API, Runs where you need it, One-prompt install SDKs, Predictable & secure) |
| ≈7152 | "The voice layer of products people actually talk to.": use cases |
| ≈8332 | "Start building": closing call to action |
| after | Footer |

Document height is about 9,800px.

**Measured styles**

| Element | Values |
|---|---|
| Body | background `rgb(255,255,255)`, text `rgb(18,19,20)`, IBM Plex Sans 16px |
| Hero H1 | "favorit" (ABC Favorit Trial), 56px, weight 500, line-height 56px, colour `rgb(242,242,242)` on a dark hero. Letter-spacing was read ambiguously; treat as roughly -0.03em and re-measure before relying on it |
| Section H2 | favorit, 44px, weight 400, line-height 56px; `rgb(242,242,242)` on dark sections, dark on light sections |
| Card H3 | favorit, 24px |
| Body copy | favorit / IBM Plex Sans, 16px, line-height 24px, colour `rgb(126,126,126)` |
| Eyebrow | "komuna", 12px, uppercase, letter-spacing 3px, colour `rgb(126,126,126)` |
| Primary button ("Try now") | background `rgb(242,242,242)`, text `rgb(18,19,20)`, radius 0px, padding 0 12px, height 38px |
| "Talk to us" | background `rgb(242,242,242)`, dark text, radius 8px, padding 0 12px |
| "Sign in" | background `rgb(29,30,33)`, radius 8px, padding 8px 12px, oklab-based border |
| Secondary link ("Discover") | favorit, 16px, weight 500, bottom border 1px solid `rgb(242,242,242)`: an underlined text link, not a button |
| Nav bar | 67px tall, `position: fixed`, top 0, transparent, no backdrop-filter. Behaviour on scroll was not checked |
| Section padding | 0, 72, 120 and 160px top/bottom seen; a typical content section is about 120px |
| Section bands | alternates `rgb(18,19,20)` and white; one section background is `rgb(17,20,255)` blue |
| Text column caps | max-widths of 696, 680, 578 and 330px inside a wider grid |
| Canvas | 0 `<canvas>` elements, so the hero visuals are not canvas-drawn |

Not measured: the card (estimate from screenshots: dark `rgb(18,19,20)`-family fill, 1px hairline border, radius about 8px, no shadow), the page container width, the nav's scroll behaviour, and anything on mobile beyond R1.

**Fonts loaded**

- ABC Favorit Trial, as `.otf` under `/media/`: Light, Book, Regular, Medium, Bold and Extrabold, each with an italic. This is a commercial typeface; Mini's page uses its own fonts (see D1).
- Komuna: the uppercase eyebrows.
- IBM Plex Sans and IBM Plex Mono, weights 300–700: body and code.
- Fallback chain: `-apple-system, system-ui, Segoe UI, Roboto, Oxygen, Ubuntu, Cantarell, Fira Sans, Droid Sans, Helvetica Neue, sans-serif`

**Takeaways for Mini's page**

- Large, tight display type (44–56px, weight 400–500, line-height equal to or close to the font size) carries most of the premium feel.
- Letter-spaced uppercase 12px eyebrows in mid-grey sit above each heading.
- A restrained two-tone palette, `rgb(18,19,20)` and `rgb(242,242,242)`, with one accent.
- Buttons are small (38px tall), and the secondary action is an underlined text link.
- Section spacing is generous, 72–160px.
- Each section has one heading and one idea, with a four-card row closing the proof section.
- The hero's working product demo overlapping the headline is the signature move (seen in R1); Mini's equivalent is its own shell reproduced in HTML/CSS.

Still missing from the brief: a proper per-section visual and motion description, the footer and nav structure, and the list of craft details. The screenshots listed below would cover these if viewed.

### R3. Dribbble references

Limits: Dribbble loaded with no login wall. One result grid was viewed ("AI workspace landing") plus the first viewport of five shot pages, which is the title bar and the top of each shot image. The shots were not scrolled, so below-the-fold layouts are not described. The queries "productivity app website dark" and "saas landing bento" were not searched.

**Shots viewed**

| Shot | By | File | Layout | Idea for Mini |
|---|---|---|---|---|
| [ZENO desktop app landing page car app](https://dribbble.com/shots/27740416-ZENO-desktop-app-landing-page-car-app) | Alex Bender for FANCY | `dribbble_zeno.jpg` | A full dark desktop window with traffic-light dots and a sidebar, face-on and uncropped, on a flat green-to-blue gradient. Inside: a featured banner, three video cards, a "Get started" card pinned to the bottom of the sidebar | Use the real window chrome as the whole hero over one quiet backdrop (for Mini, a blue-to-white wash). The pinned card becomes a pinned approval card |
| [Lark – Nocturnal Messenger & Private Workspace](https://dribbble.com/shots/27768467-Lark-Nocturnal-Messenger-Private-Workspace-Web-UI-UX-Design) | Muhammad Ibrahim | `dribbble_lark.jpg` | The whole page framed in a laptop bezel. Dark navy, large serif headline, centred pill nav. A yellow download button is the only warm accent | One warm accent on the primary action only (Mini's orange agent colour). A pill-shaped segmented nav such as Overview / Apps / Agents / Security |
| [Sync.Sphere Productivity App Landing Page](https://dribbble.com/shots/27020490-Sync-Sphere-Productivity-App-Landing-Page) | Taras Migulko for Emote Agency | `dribbble_syncsphere.jpg` | Sections as a board of light frames: a black rounded CTA band with a big "20k+" stat, a huge sans headline over a small isometric UI, an FAQ accordion with circular chevrons, an integrations row | One rounded obsidian block with a single large stat among light sections, which is where Mini's dark mode can appear. FAQ rows with a highlighted open item suit Mini's hairline style |
| [Taskly – AI Smart Task Management App Landing Page](https://dribbble.com/shots/26945524-Taskly-AI-Smart-Task-Management-App-Landing-Page) | Sagor Shopon for Design Veli | `dribbble_taskly.jpg` | Split hero. Left: headline with the last phrase in the accent colour, an email field, a faint logo strip. Right: a tinted card holding one real piece of product UI. Below: a white-card feature grid and three-tier pricing | Colour only the last phrase of the headline. Show a single real component beside the headline in a tinted panel; for Mini, an approval card |
| [Noma – Software Product Landing Page](https://dribbble.com/shots/27666431-Noma-Software-Product-Landing-Page) | Saimun Jubayer Shoyeb | `dribbble_noma.jpg` | Full-bleed sky-and-meadow photo, centred italic serif headline, a prompt bar, a "New" pill, and two download buttons (dark "Apple", white "Windows") | Two side-by-side download buttons with platform glyphs. Do not borrow the photo background |

**Patterns in the "AI workspace landing" grid** (8 thumbnails seen)

- A dark hero with the product UI cropped at the bottom edge, so the window bleeds off the fold (at least three thumbnails)
- A large centred headline with a small pill or badge above it and two buttons below
- A logo strip directly under the hero
- A purple or green glow behind a dark window
- Light pages mixed with dark blocks
- Many pages show little real UI and lean on gradients or photos; the "real UI as hero" shots are the minority

**Top three ideas for Mini**

1. **One real window as the hero, framed with desktop chrome (Zeno).** Mini's UI is the product, and its hairlines and grey surfaces read best undisturbed on a very quiet backdrop.
2. **A single live component beside the headline (Taskly).** An approval card is Mini's clearest difference (agents that ask before acting), and the orange agent colour becomes the only warm element.
3. **A dark "obsidian" block among light sections (Sync.Sphere, Lark).** It shows the dark mode without a toggle gimmick and gives the page rhythm.

Any approval-card copy on the page should use the real strings in D3, not invented ones.

### Captured screenshots

In `/private/tmp/claude-502/-Users-vineeth-14679-Documents-Vinny-projects-mini-platform/67b0c7f7-0b94-45be-b0ad-78365c8030c0/scratchpad/refs/`. This is a session temp folder and can be cleared at any time; the files are not in the repo.

- `gradium_00_y0.jpg` to `gradium_11_y8990.jpg`: 12 desktop frames, top to bottom (the number after `y` is the scroll offset in px)
- `gradium_mobile_0_y0.jpg` to `gradium_mobile_4_y7000.jpg`: five copies of the same mobile hero frame
- `dribbble_zeno.jpg`, `dribbble_lark.jpg`, `dribbble_syncsphere.jpg`, `dribbble_taskly.jpg`, `dribbble_noma.jpg`: the first viewport of each shot page in R3
- `dribbble_search1.jpg`, `dribbble_search2.jpg`, `dribbble_search3.jpg`: search result grids; only the "AI workspace landing" grid was viewed

## Open gaps

- gradium.ai: per-section visuals and motion, nav and footer structure, card styles, container width, and the mobile page below the hero (R1, R2).
- Dribbble: shots were seen only at the first viewport, and two suggested queries were not searched (R3).
- Mini's own UI: the items under "Not covered" in the design section, and there is no full-shell screenshot yet (`tools/shell-shots.mjs` can produce one).
- Figures in sections 1 to 9 were gathered from extracts; re-check each against its source before publishing.

## Next steps when building resumes

1. Close the open gaps that the chosen page design depends on.
2. Write the design doc for the page (sections, where it lives in the repo, how Mini's UI is reproduced) and get it approved.
3. Write the implementation plan, then build.
