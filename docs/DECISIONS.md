# Owner decisions

Decisions the owner made that shape the plan. Newest first. Each points to where the work is planned (`docs/PARITY_PLAN.md` § 5) or to the app research file.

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
| D18 | Dream | Proposals only: runs when idle or on a schedule with a cheaper model and a monthly token cap, and suggests merges, contradiction fixes, episode summaries and skills for the person to accept. | Dream inbox in the Memory sheet. |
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
