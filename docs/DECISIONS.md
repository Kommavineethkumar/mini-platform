# Owner decisions

Decisions the owner made that shape the plan. Newest first. Each points to where the work is planned (`docs/PARITY_PLAN.md` § 5) or to the app research file.

## 2026-12-10: Channels, chat with Mini's agent from Telegram (see `docs/superpowers/specs/2026-12-10-channels-design.md`)

These are the calls the design and the build made for H27 (`docs/PARITY_PLAN.md` lane 10B), as built. Routes and behaviour are in `docs/HOST_API.md` § Channels. The acceptance test in lane 10B (a paired Telegram test bot runs a task; "Only me" ignores others) has **not** been run: nothing has been tried against the real Telegram API or the real Agent app, and the Settings page is tested with mocked requests only. It needs a bot token from the owner.

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D52 | Host module, not `apps/channels/` | Channels live in `crates/mini-host/src/channels/`, not in the `apps/channels/` app that `PARITY_PLAN.md` named. A long poll needs a long-lived host task, the OS keystore, the dispatcher and the event bus; app workers start fresh for each call and can hold none of them. | No new app or package. The engine starts with the host (`channels::spawn`) and stops with it. Apps reach it through two capabilities (D57). |
| D53 | A connected account runs as the owner | A message from a connected account calls `agent.ask.v1` as `Actor::User`. The pairing allowlist is therefore the only barrier between a chat and the agent. | What guards it: a one-time code minted in Mini (9 minutes, single use, stored as a hash), then Connect pressed in Mini; private chats only; the sender is checked on arrival, again before the run and again before the reply; the fifth wrong code in an hour locks a sender out for an hour; at most 5 accounts per channel; a stranger's text never reaches the agent. Codes and lockouts are in memory and reset on restart. Disconnecting an account mid-run drops the reply but does not cancel the run. |
| D54 | Long poll only | The adapter polls (`getUpdates`, 25 s). There is no webhook route. | Nothing has to be reachable from the internet and no relay is needed. Messages are read only while the host runs. A crash between reading and answering re-delivers, and the de-dup window (512 ids, saved before acting) keeps a message from running twice. |
| D55 | `"channel"` deciding surface: allow once at low risk, or deny | A chat shows one line of text, not the approval card, so `via: "channel"` has the Dashboard's rule: `allow_once` is refused with `needs_full_card` above low risk, and a task or lasting yes with `once_only_here`. | Built narrower than the surface allows: YES/NO is offered only when the `agent.ask.v1` call itself comes back pending at low risk. Approvals raised by the agent's own tool calls during a run cannot be decided from chat, because the host cannot tie them to the chat's run while they are pending; they are decided in Mini. `/stop` in chat drops queued messages and does not cancel a running answer. |
| D56 | iMessage deferred | Not built. The roadmap marks it blocked (BL4: Apple offers no API for incoming messages), and the other route (read `chat.db`, send through AppleScript) needs Full Disk Access and is macOS-only. | H27c stays `missing`. Slack, Discord and WhatsApp are also not built; each would be a new `ChannelAdapter` (`docs/ARCHITECTURE.md` § Channels). |
| D57 | Apps get send and status only | `channels.read` lists the channels with connected accounts as `{state, since}` and no identities; `channels.send` sends the owner a message with the app's name on the first line, 4,000 characters, 10 per app per minute (429 `rate_limited`). `channels.send` is marked sensitive in the install review because the text leaves the computer for a third-party service; `channels.read` is not. | Apps never receive what the owner writes in chat, and cannot configure, pair or connect. The CLI as the person may list and send; the rest is shell only. |

## 2026-11-23: Organisation knowledge in a git repository (see `docs/superpowers/specs/2026-11-23-org-knowledge-repo-design.md`)

Git is the store: the organisation connects one repository of Markdown files, and the portal clones it, indexes it and serves it. Phase 1 is read-only. These are the calls the phase 1 plan made where the design left them open, as built. The routes are in `docs/PORTAL_API.md` § Organisation knowledge (repository).

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D42 | Remote forms | `https://host/path` (no user, password, query or fragment), `ssh://[user@]host[:port]/path`, the short `user@host:path` (stored as `ssh://user@host/path`) and `local:<name>`. Nothing else. | `local:<name>` is `<data>/knowledge/local/<org id>/<name>`, so an operator can serve a repository from the portal's own disk and tests need no network. The short form `user@host:path` is stored as `ssh://user@host/path`, so its path starts at the root of the host, not in the home folder. |
| D43 | SSH key | `sshKey` is a file name, never a path. The file sits in `<data>/knowledge/keys/<org id>/`, one folder per organisation. An `ssh://` address is refused without one, and the git runner never lets ssh read the portal user's own keys, agent or `~/.ssh/config`. | An owner on a shared portal cannot point at any file on the machine, and one organisation cannot use a key placed for another. A changed address or branch also removes the organisation's index in the same transaction, so an empty `indexed_commit` always means an empty index. |
| D44 | Org owners read everything | Access files cannot shut out an org owner or a portal operator. | Whoever holds the repository credential can read the repository anyway. |
| D45 | Guests | A guest matches `workspace:`, `project:`, their email and `role:guest`, but not `org` and not the default for `org/`. | Fail closed for people outside the company. |
| D46 | Files outside the layout | Only `*.md` under `org/` and `workspaces/` are entries. Everything else is listed as skipped with a reason. | The status shows what was left out. |
| D47 | Folder scope | It lives on the folder row, not on each entry. | Attaching a folder to another workspace or project rewrites one row. |
| D48 | An entry's own `share` | Stored as written, or empty. The effective value is worked out when the entry is read. | Changing a folder's default needs no entry rewrite. |
| D49 | A broken `ACCESS` file | A valid deeper `ACCESS` file replaces a broken one above it, the same as it replaces a valid one. A broken file is a fault on its folder, which is closed to everyone but organisation owners and portal operators, and the status lists it. | An organisation owner sees the fault in the status and fixes the file. |
| D50 | `knowledge.updated` | It carries only the commit, never paths. | It goes to every member of the organisation. |
| D51 | No live push to the Portal app in phase 1 | The portal sends `knowledge.updated`, but the host turns portal events into `portal.invalidate` only for the areas it knows, and phase 1 does not change the host. | The Knowledge page reads again when the app becomes visible, after a sync it was watching, and on a Refresh button. The host mapping comes in phase 2. |

## 2026-11-23: Instinct-style memory (see `docs/superpowers/specs/2026-11-23-instinct-memory-design.md`)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D40 | Dream applies its changes (replaces D18) | Owner: the tidy pass **applies** what it finds instead of only proposing. It merges repeats, rewords, adds other words a note is found by, files a note under what it is about, retires what is stale, and writes the one-pager. It never rewords a note the person typed, and a broader note still goes through the normal save checks. | Setting `memoryDream`: `apply` (default), `propose` (D18's behaviour, changes wait under Suggested) or `off`; `memoryDreamModel` picks a smaller model. One pass per workspace per 24 h after a finished task, at most 25 changes, 12,000 tokens in and 3,000 out, inside the run's cost limit. Every pass is one entry in the history, and "Undo this tidy" takes the whole pass back. |
| D41 | Memory as files with history | Owner: copy the file-tree shape too. The same notes are laid out as markdown files (a profile, an index, entities, knowledge, chats, a timeline, workstreams) with a commit history of what changed, when and by whom. | The files are a **view** built from the typed items, not a second store and not a git repository on disk: scopes, the safety screen and D19 isolation stay in one place. History is kept beside the person's, the workspace's and each project's notes (150 commits or 250 KB, oldest dropped first). The model reads it through `agent.memory.files.v1` (list, read, grep, log, show; read-only); the person sees it in the Memory sheet under Files and History. |

Also built under the same plan, with no new decision needed: other words a note is found by (aliases) and what a note is about; a one-pager per scope in the system prompt (`memoryOnePagerTokens`, default 1,200); daily and weekly digests of finished tasks (`memoryDigests`, `memoryDigestWeeklyDays`).

## 2026-11-20: App CDN provider (see `docs/design/app-distribution.md` § 4.7)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D39 | App CDN provider (answers Q1 of `app-distribution.md`) | Owner: **Cloudflare R2** as the primary app store, and **GitHub Releases in the public `Kommavineethkumar/mini-releases` repository** as the second source. There is **no custom domain**. | Primary base is a small read-only Worker on `*.workers.dev` bound to the R2 bucket (the `r2.dev` URL is rate-limited and "not intended for production", so it is used only for staging). Fallback is one rolling release (tag `apps`) in `mini-releases` with flat, hash-named assets; the host allows exactly one redirect from `github.com` to GitHub's release-asset host for that source only. Free limits: Workers Free 100,000 requests a day (about 20,000 people at the § 4.6 model); past that, Workers Paid (USD 5 a month) or a custom domain, added later as a new `base` in root N+1 with no client change. Q4 (root key holders) and Q5 stay open. Design § 4.7 holds the details. Nothing changes in code. |

## 2026-11-11: Reader, Capital, ranged file streaming and native UI baseline (see `docs/design/product-strategy-native-ui-and-integrations.md`)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D36 | Reader, `open.file` and ranged file reads | Approved: **Reader** (`dev.mini.reader`), a first-party app rebuilt on an upstream, pinned Apache-2.0 PDF.js. From `pdfjs_clone` only the owner's own work is ported (the Reflow and Academic document model, the reading controls); its Liquid Glass toolbar is rebuilt on the kit's material tokens (D38), and nothing captured from welib.org ships. **RD1:** one standard `open.file {path, mime?, page?}` intent with `types` and `extensions` filters on handlers, `open.pdf` kept as an alias for one release. **RD2:** ranged `host.fs/read {offset, length}` and a Range-capable app-token file URL answering `206` with `Content-Range`, under the same grant checks as `read`. Until the CDN (D34) exists Reader is embedded like the other first-party apps, as Q2 recommended, if it measures within the per-package budget. | Strategy doc §§ 2.3-2.9 (RD0-RD10) and § 8 Q1-Q4. The 10 MB whole-file cap on `host.fs` reads stops blocking real books once RD2 lands. |
| D37 | Capital | Approved: **Capital** (`dev.mini.capital`) keeps its name and its principles (no streaks, no surveillance, no guilt messages, no single score) and declares `audience: "person"` (CP6): portal templates may only suggest it, it takes no `orgSettings`, team dashboard layouts cannot place its widgets, and its data follows the split of strategy § 3.5. Work runs on Mini's built-in Agent and on external agents that connect over MCP; Mini does not start external agents, and the Codex bridge Add-on (CP9) is not planned for now. | Strategy doc §§ 3.4-3.8 and § 8 Q5, Q6 and Q8. |
| D38 | Native UI baseline: focus, materials, title bars | Approved: **NU1**, a solid keyboard focus ring at 3:1 or more by default across `@mini/kit` (a visible change to every control); **NU9**, shared material tokens `--mat-thin`, `--mat-regular` and `--mat-chrome` with opaque fallbacks; **NU11**, the operating system's own title bar on Windows and Linux (Snap Layouts, Aero Snap and the window manager's controls kept) and the transparent traffic-light title bar on macOS. | Done on 2026-11-11: `ui/kit/src/tokens.css` measured by `tokens.test.ts` (the ring reaches 3.59 to 5.43:1 against `--ground`, `--side` and `--raised` with the default accent; any other accent is clamped to 3:1), the palette, island card, toasts and menus on the materials, `crates/mini-desktop/src/titlebar.rs`, and `developer/ui-guidelines.md` ("Materials", "Windows and title bars"). Strategy doc § 8 Q7 and Q10. Q9 (Text size, NU8) stays open. |

## 2026-11-08: separate distribution of apps (see `docs/design/app-distribution.md`)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D34 | Apps distributed separately via CDN | Owner: "We need to distribute them also separately via CDN later on. First-party apps as well." Apps, first-party ones included, are to be distributed separately from the binary through a CDN, in addition to what is embedded today. **"Later on": not scheduled.** | Design only: signed catalogue, seed set, CDN layout, update flow, publishing pipeline, migration, change requests DIST1 to DIST15 and eight owner questions (CDN provider, seed set, channels, root key holder, org mirror, telemetry, public read, kill-switch authority; answers in D35) in `docs/design/app-distribution.md`. Nothing changes in code until the owner schedules it; the embedded catalogue and AK5/AK6/AK23 stay as they are. |
| D35 | Answers to the app-distribution questions | Owner answers to Q1-Q8 of `app-distribution.md` § 11. **Seed (Q2):** Agent, Browser and Notes stay in the binary; every other app is an extra download from the CDN (a `full-offline` build with all apps stays an option). **Channels (Q3):** stable only at launch; beta later. **Telemetry (Q6):** none. **Public read (Q7):** anyone may download apps from the CDN while the source repository stays private (D15). **Yank and block (Q8):** the owner for the global first-party catalogue; organisation and workspace admins for their own organisation or workspace (its portal catalogue, mirror and installs). **Still open:** Q1 CDN provider and domain (recommended: Cloudflare R2 with a CDN); Q4 root key holders (recommended: 3 keys, threshold 2); Q5 whether organisations need a zero-CDN mode (recommended: yes, phase 5). | `app-distribution.md` §§ 0, 1, 4.4, 5.2, 5.4, 8, 9, 10 and 11 updated to match. Nothing changes in code. Phase 0 still needs Q1 and Q4 (and Q5 for phase 5). |

## 2026-11-08: Unlicense allowed for dependencies

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D33 | Unlicense for dependencies | The Unlicense is on the licence allow-list. It is permissive and public-domain-style, OSI-approved and compatible with Apache-2.0. It is used today by `ksni` (the Linux tray backend of `tray-icon`, background Mini). | `Unlicense` added to `allow` in `deny.toml` and to `POLICY.allow` in `tools/third-party-notices.mjs` (kept identical); noted in `docs/LICENSING.md` § 2; notices regenerated. |

## 2026-11-08: widgets, top-bar actions and the app-kinds answers (see `docs/design/app-kinds.md`)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D23 | Widgets and top-bar actions | Each mini app has its own set of widgets, placeable on the top bar, the sidebar and the Dashboard. The top bar carries two kinds of app actions: **fixed** actions (declared, shown by default whenever that app is open; the person can hide and reorder them) and **proactive** actions/activities (shown when an event happens, Live Activities / Dynamic Island style, built on the island activities of CONTRACT § 3.11). A Widget Gallery lists every widget of every installed (and Library) app with previews, to add to the sidebar or Dashboard. Widgets run on a lightweight runtime: data drawn by the shell, fed by the app's worker or a declared data source, no app frame loaded. | `app-kinds.md` §§ 7.0-7.6; change requests AK8 (placements and gallery), AK17 (fixed strip), AK18 (event triggers), AK19 (widget runtime budget); new org key `topbar.proactive`. |
| D24 | Name of plugins in the UI | The UI says **Add-ons**; manifest, docs and code say `plugin`. Reason: "Add-ons" matches the plain wording of "Mini apps" and the Library, and does not clash with "Browser extension". | `app-kinds.md` § 3.2; Library chip "Add-ons"; no manifest change. |
| D25 | What a plugin may do | A plugin tweaks the host app, like mods for Claude Code or the Claude desktop app. It may contribute UI into slots the host declares (panels, toolbar items, renderers, themes; declarative UI or a sandboxed frame) and/or run background code. It never gets DOM access to the host. | `app-kinds.md` §§ 3, 4.1-4.5, 6.1; AK2/AK3 extended; new AK21 (plugin UI slots); org key `plugins.ui`. |
| D26 | Publishing and sharing | The global first-party catalogue is published only by the owner. Inside an organisation, anything published to the organisation reaches, via the portal, every workspace the person belongs to. Any team member can build and share within their team alone. Themes are shared the same way. | `app-kinds.md` § 5.4; new AK22. |
| D27 | Background Mini | Mini may keep running in the background: menu-bar extra on macOS, tray icon on Windows (notification area) and Linux (StatusNotifier/AppIndicator), and the macOS login-item mechanism (`SMAppService`) where available. Background services run while that Mini is alive, even with no window. The person controls it in Settings. | `app-kinds.md` § 9.1 and 9.1a; new AK20; AK11 changed; org key `background.allow`. |
| D28 | Updates | A simple, visually distinct update icon on the app in the sidebar, the launcher and the Library; hover shows "Update available - click to update"; click updates. Default is click to update, no silent auto-update. | `app-kinds.md` § 5.3; AK6 changed; new AK23. |
| D29 | Proactive widgets and suggestions | Both: widgets show live data without the app open, through the lightweight widget runtime; and Mini suggests widgets to add or build for what the person does, under the existing rate limits and privacy levels. | `app-kinds.md` §§ 7.3, 7.6; AK10 changed; AK19 and AK20 cover the runtime in the background. |
| D30 | Screenshots | Stored in the package (`listing/`). | `app-kinds.md` § 5.2; AK5. |
| D31 | The Builder | A builder app with manual, functional tools and an optional agent. It helps anyone build mini apps, add-ons, themes and widgets. Builds are shared with team members directly; organisations build their own apps with it. Sharing to other workspaces needs the person to publish and a workspace admin to approve. The agent never publishes or approves. | `app-kinds.md` §§ 5.4, 9.2; AK15, AK16, AK22. |
| D32 | Defaults from the design pass | (1) A workspace admin may approve their own app or add-on; there is no "only admin" rule; an org can turn this off with `sharing.selfApprove`. (2) The tray or menu-bar icon cannot be hidden while background Mini is on: kept. (3) Add-on frames have no per-window limit; instead a performance warning shows in the host app's add-on settings and in the Library when three or more are mounted at once, with a link to System Monitor. (4) Widget suggestions use only local usage counters: kept. (5) The Builder agent is on by default when a model provider is enabled, and off when none is configured. | `app-kinds.md` §§ 4.5, 5.1, 5.4, 9.2, 11 (AK21, AK22), 13. |

## 2026-11-08: proactive top-bar activities (AK18, phase 3 lane P3b)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D23.1 | How proactive alerts are triggered and held back | A manifest declares `topbar.activities[]` with `triggers[]` (`app:<name>`, `schedule`, `host:<type>` from P3a's event allowlist). The **host** starts the activity, so no app code has to run. The person consents once, in the install review (a line "Can show alerts in the top bar when something happens"), and keeps **Do Not Disturb** (one switch for Mini, only `urgent` passes), per-app **mute**, and per-trigger switches; the organization can turn all of it off with `topbar.proactive`. `urgent` is lowered to `high` unless the app is Mini's own or the person allows it. Held back, in order: policy, mute, trigger off, no consent, Do Not Disturb, `minIntervalSec`, coalescing (the 4th identical alert in 10 minutes becomes "×4"), 6 an hour and 30 a day per app, 20 an hour overall. Alerts expire (`expiresSec`, default 15 minutes) and cannot be ended by the app. A card is drawn through the widget redaction function with its `privacy`; a card that is not fully shown has inactive buttons. | `docs/CONTRACT.md` § 3.11 "Proactive activities"; `developer/activities.md`; the shared cases `sdk/js/contract/activity-triggers.cases.json` run by Rust and TypeScript. First-party users: Terminal (shell ended) and Recipes (routine failed). A host without the feature ignores the field; `mini.activities.trigger` falls back to `notify/island`. |

## 2026-11-08: Chromium engine availability

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D22 | Chromium engine | The Chromium engine pack is offered to everyone, not only in developer mode, with a clear "intended for developers" note (a testing build, updates via Mini). | ER1's developer-mode gate for Chrome for Testing is removed; staleness warn/refuse, signer pins, the DRM probe and the `MINI_ENGINE_LOCAL_*` override stay. Onboarding's engine choice and Settings → Browser engine show the note. |

## 2026-11-08: page prompts and developer tools

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D20 | Page prompts during agent runs | Holding a site-permission request until someone answers is fine, but no page prompt may stall or silently derail an agent run. | Agent actions report pending prompts and blocking dialogs at once; the agent may answer alerts and deny permissions, needs the person (or Ask-mode approval) for the rest; prompts stay alive while the person is asked. |
| D21 | Inspect Element | An explicit developer mode in Settings, which Mini offers to turn on when someone picks Inspect Element. | `developer.mode` setting (off by default) and org key `devices.allowDeveloperMode`; inspect on every engine only in developer mode; Chromium's inspector connection allowed for Mini's own loopback origin only, never a wildcard. |

## 2026-11-08: agent memory (answers to `docs/research/agent-memory.md` § 8)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D16 | Memory design | Option B: typed, scored memory (facts, preferences, episodes, procedures) with provenance, relevance and fading, supersession of contradicted facts, per-scope retention. | Plan MEM1–MEM12; MEM1 (evaluation harness) first; MEM1–MEM5 already give option A. Replaces D11's "not decided". |
| D17 | Saving | The agent saves memories quietly while it works; the person reviews, edits and forgets them later. | Safeguards kept: nothing is saved quietly from a run the injection guard flagged (it becomes a proposal), credential-like and sensitive-category text is refused, every item shows where it came from. |
| D18 | Dream | **Replaced by D40 (2026-11-23): the pass now applies its changes, and proposing is a setting.** Was: Proposals only: runs when idle or on a schedule with a cheaper model and a monthly token cap, and suggests merges, contradiction fixes, episode summaries and skills for the person to accept. | Dream inbox in the Memory sheet. |
| D19 | Org privacy | Org admins cannot read a member's private memory; anything for the team goes through an explicit "share to team memory" step. | Team memory is a separate, admin-visible store fed only by explicit shares. |

Proposed defaults for the remaining questions (Q3, Q6–Q8), to be confirmed by the owner: person-wide memory yes, limited to what was learned in personal workspaces or marked "about me"; episodes 30 days (90 if kept), facts until forgotten, fading to dormant before deletion, and deleting a chat forgets what only that chat taught; team memory in the portal once explicit sharing exists (self-hosted portals included); keyword (BM25) recall first, an optional local multilingual embedding pack later.

## 2026-11-08: licence and release hosting

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D14 | Mini's licence | Apache-2.0. | `LICENSE`, `NOTICE`, licence fields in Cargo.toml and package.json; third-party notices in every package (`docs/LICENSING.md`). |
| D15 | Release hosting | Private for now: the repository and its releases need a GitHub login. | One-line installers work for people with access via `gh release download` + `MINI_RELEASE_BASE` (`docs/DISTRIBUTION.md`); SignPath free signing becomes possible once the repo is public. |

## 2026-11-08: data protection (answers to `docs/design/data-protection.md` § 12)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D9 | Browsing history | Sealed (encrypted at rest) like chats and terminal text. | DP plan covers `browser.data` history. |
| D10 | History retention | Kept until the person clears it with Delete Browsing Data; a retention period can be set in Settings. | Default retention for history: none (forever); setting + Delete Browsing Data. Transcripts 30 days and audit 90 days stay as D7. |
| D11 | Agent memory | Not decided. Ideas to explore: a "dreaming" pass (consolidation), forgetting / relevance decay, and memory scoped by context (organisation, workspace, project, chat). Needs research and a discussion before more is built. | Research `docs/research/agent-memory.md`; the wave 6 memory (per-workspace `memory.md`, task records 30/90 days) stays as is until then. |
| D12 | macOS signing | Use the free self-signed identity for every release (stable designated requirement, so permissions and Keychain access survive updates). | `tools/make-signing-identity.sh` run once by the owner (wired into `Publish to GitHub.command`), secrets in the repo, release.yml signs with it; licence material prepared (third-party notices, licence audit, `deny.toml`). |
| D13 | Recovery key | Shown at first run for everyone, with Copy and Download. | Onboarding step in the data-protection work (DP plan). |

## 2026-11-08: app scope and privacy (answers to `docs/research/apps/README.md`)

| # | Topic | Decision | Consequence |
| --- | --- | --- | --- |
| D1 | Editor | A developer IDE, but modular: language support (language server, grammar, formatter, build/test tasks, debugger) ships as separate installable **language packs** (mini apps or plugins), so the IDE core stays light. Someone who only works in Java installs only the Java pack. | IDE core + language-pack contract (like engine packs); first packs Java, TypeScript/JavaScript, Rust, Python. Research: `docs/research/ide-language-packs.md`. |
| D2 | Notes | Real Markdown files that other tools can open (in addition to Mini's index), with every useful formatting option and export format checked. | Notes stored as `.md` files in the workspace with a kv index; formatting (checklists, tables, code, math, diagrams, callouts, links, embeds) and export (Markdown, HTML, PDF, DOCX, print, share) researched in `docs/research/notes-formatting-export.md`. |
| D3 | Team board | Both: a system of record for team tasks, and a light board beside the agent. | Full tracker (fields, workflows, views, search, live sync) with a light personal/agent mode. |
| D4 | Dashboard | The person chooses whether it replaces New Tab and whether Needs you can approve inline. An organisation can enforce both, and a team can share one configured dashboard; personal workspaces stay the person's choice. | Settings + org policy keys (`dashboard.startPage`, `dashboard.inlineApprovals`, team dashboard layouts in the portal). |
| D5 | Shortcuts | The voice shortcut is changed in Settings for now. Check whether Mini shortcuts can use a Hyper key (all four modifiers, often on Caps Lock). | Shortcut settings for Voice/Island; research `docs/research/hyper-key.md`. |
| D6 | Island and voice | The top band (island) is for many things, not only voice: a new **Island** mini app handles every island feature, and the Voice and Voice Island features merge into Voice. Voice integrates with the Island seamlessly. Cross-app integration must be designed so that apps can depend on each other without breaking. | New `dev.mini.island`; Voice becomes the single voice app; `docs/INTEGRATION.md` (versioned provides/consumes, negotiation, fallbacks, contract tests). |
| D7 | Privacy | Agent visits appear in browsing history, marked as the agent's. Chats and terminal text are encrypted at rest; only Mini can decrypt them, and it hands them to external tools (integrations, CLI, MCP) only per configuration and approval gates. Retention is configurable: transcripts 30 days by default, audit logs 90 days. | Data protection design `docs/design/data-protection.md`; Core lane implements (Y3, retention settings, history `actor`). |
| D8 | Portal hosting | Self-hosted server deployments must be possible as well as hosted. | The portal supports one organisation on the customer's own server and several organisations on shared hosting. |

## 2026-11-07: scope

- "We need to have all features with respect to original Mini and Aside browser." Every open "decide" item in `docs/PARITY.md` § 7 is resolved toward building it; see `docs/PARITY_PLAN.md`.
- No Apple Developer account and no Windows signing certificate: install paths that need neither (`docs/DISTRIBUTION.md`).

## Earlier

- Engines: light by default (built-in WebKit/WebView2), Chromium as a downloadable developer engine, chosen up front and switchable in Settings, with a warning that cookies and sessions may not carry over.
- Protected (DRM) video opens in the built-in engine; no castLabs.
- Platforms: Linux, macOS and Windows now; iOS and Android later.
- One repository folder on the owner's Mac, updated in place.
