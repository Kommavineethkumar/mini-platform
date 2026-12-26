# Feature parity: original Mini (Swift/AppKit) vs mini-platform (Rust + apps)

## Agent harness update, 2026-11-17

The Agent app now supports rewind with file restoration, conversation forks, real project context and worktree tasks, and synchronous delegation with per-role permissions. Async children, background tasks, and crash resume are **in progress** in parallel work.

### Configurable hooks

`src/core/hook-config.ts` loads user settings before `.mini/hooks.json`. The JSON schema is `{ "version": 1, "events": { "PreToolUse": [{ "id": "check", "actionPattern": "files.*", "timeoutMs": 5000, "handler": { "kind": "builtin", "name": "deny" } }] } }`. Events are SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop, SubagentStop, PreCompact, and Notification. Handlers are compiled builtins or commands with `command` and optional `args`. Output can contain `decision`, `reason`, and `additionalContext`. User command hooks are trusted configuration. A project's command hooks run only after the person has seen the exact commands and allowed them (`core/hook-projects.ts`), in ask or full mode and never in read mode; a changed command is asked about again, and "Work without them" leaves the commands out while the project's builtins still apply. Execution and output sizes are bounded. A hook that fails three times in a row is not started again in that run: one that guards a step keeps the step stopped, one that only watches is left out and the others go on.

**Your rules** (the Agent's More menu, ⌘K; it was called Automatic checks) holds what a person wrote in plain words, such as "Never book before 10", and below them the ready-made rules. `core/person-rules.ts` keeps a person's rules in `storage.person`, so they hold in every workspace, chat, helper, bot and scheduled job. `person-rule-words.ts` reads the words into a check where it is sure of every word (a time, a day, a person, an app, a site, an amount); otherwise the person can set the parts by hand, or the agent only reads the rule. The gate asks `person-rule-check.ts` about every call after the hooks: it can stop the call or have Mini ask (`mustAsk`), never allow one. A time or a person it cannot read is asked about. Rules that cannot be read leave the run read-only. No action of the agent's writes a rule. What a click on a website, a script or a recipe goes on to do is not in the call, so only the agent's reading holds a rule there, and an outside assistant gets the rules as words. A use is noted in `hook-log` with the rule's id and never its words.

**The ready-made rules** are the ready-made hooks (`core/ready-hooks.ts`): `ask-before-deleting`, `ask-before-sending`, `ask-before-installing`, `protect-private-files`, `check-for-secrets` (all PreToolUse) and `check-the-work` (Stop). They are builtins, so a switch only adds `{ "kind": "builtin", "name": "…" }` to the same setting, and `.mini/hooks.json` may name them. An `ask` from a hook goes to the host as `mustAsk` (HOST_API.md), so a permission given for good does not answer it. What each hook did is kept as `hook-log` (`core/hook-log.ts`, the last 100, without paths, messages or commands), shown in the same sheet, and an entry goes with its chat.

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


Audit date 2026-11-07. Author: parity agent. The original is read from `/home/claude/orig-mini` (README, ASIDE_PARITY, docs/, specs/, `Sources/Mini` 297 files / 133k lines plus 27 smaller modules). mini-platform is read from this checkout (`crates/`, `ui/shell`, `apps/*/manifest.json` and `src`). Every "done/partial/missing" below was checked by opening the code on both sides, not inferred from file names. Where the original's own docs say a feature is only fixture-tested, disabled or a prototype, the **Original** column says so: parity is measured against what the original actually has, not against its marketing.

How to read the status column:

* **done**: mini-platform does what the original's feature does for a person, in shipped code.
* **partial**: part of it exists (named in the gap column), or the UI exists without the native/back-end half.
* **missing**: nothing in mini-platform does it.
* **n.a.**: deliberately not part of the new architecture (reason given), or not shipped in the original either.

Effort: S ≤ 2 days, M ≤ 2 weeks, L > 2 weeks for one agent. Priority: P0 blocks replacing the original for its current users or is a safety/correctness hole; P1 is expected by people coming from the original; P2 is nice to have.

---

## 1. Summary

Score per area: done = 1, partial = 0.5, missing = 0; n.a. rows are excluded. Scores reflect the original 2026-11-07 matrix. The eight P0 rows in § 3 carry the later evidence.

| Area | Rows scored | done | partial | missing | n.a. | Parity |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Browser | 24 | 8 | 9 | 7 | 0 | 52% |
| Agent harness | 28 | 4 | 10 | 14 | 0 | 32% |
| Command palette | 5 | 0 | 1 | 4 | 0 | 10% |
| Terminal | 5 | 1 | 2 | 2 | 0 | 40% |
| Voice | 5 | 2 | 3 | 0 | 0 | 70% |
| Sync, accounts and providers | 7 | 2 | 2 | 3 | 1 | 43% |
| Settings | 3 | 1 | 2 | 0 | 0 | 67% |
| CLI | 6 | 1 | 2 | 3 | 0 | 33% |
| Onboarding | 2 | 1 | 1 | 0 | 0 | 75% |
| Privacy and egress | 5 | 1 | 2 | 2 | 0 | 40% |
| Performance | 4 | 3 | 1 | 0 | 2 | 88% |
| Release, signing, update | 4 | 0 | 1 | 3 | 1 | 12% |
| Team board, IDE, other | 7 | 3 | 3 | 1 | 0 | 64% |
| **All** | **105** | **27** | **39** | **39** | **4** | **44%** |

Reading: the platform layer (apps, typed actions, host-enforced approvals, portal, engines) is **ahead** of the original; the feature depth that made the original useful day to day (agent memory/skills, palette extras, data controls, signed updates) is mostly **missing**. Performance is the one area where mini-platform is clearly within (and well under) the original's budgets, for what can be measured on Linux without a window.

---

## 2. Inventory of the original's features

Paths are relative to `orig-mini/`. `Sources/MiniBrowserProduct` is a duplicate build of `Sources/Mini` for the standalone Browser product and is not listed separately.

### 2.1 Browser

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| B1 | Tabs | Lazy WKWebView per tab, restore, pinned tabs, ⌘1–9, background open, duplicate, reopen closed (⇧⌘T), tab sleeping after 30 min idle | `Sources/Mini/Browser.swift`, `Tab.swift`, `RecentlyClosedTabStore.swift`, `IdlePageSafety.swift` |
| B2 | Vertical sidebar, drag and drop | Sidebar tab list with chats section; drag to reorder, group, pin, split, move windows | `Sidebar.swift`, `SidebarChats.swift`, `DragDrop.swift` |
| B3 | Tab groups | Emoji-named groups, fold, rename in place, saved with the session; "Organize tabs with Mini" via `tab_groups` tool | `TabGroups.swift`, `AgentTabGroupTools.swift`, `Sources/MiniBrowserCore/TabGroup.swift` |
| B4 | Split view | Two tabs side by side (⌘⇧\, drag to an edge), resize, swap, restored after relaunch | `Browser.swift`, `SplitRestoration.swift`, `DragDrop.swift` |
| B5 | Multiple windows | ⌘N, drag tab out/in, merge windows, all windows restored; agent `windows` tool | `Windows.swift`, `MiniBrowserWindow.swift` |
| B6 | Omnibox | Centred one-field address bar; suggestions from tabs, bookmarks, history, chats; "Ask Mini", "Do it in the background" (⌥↩) | `Omnibox.swift`, `Sources/MiniBrowserCore/OmniboxInput.swift` |
| B7 | Reader | Reader mode (⇧⌘R) | `Tab.swift`, `Browser.swift` |
| B8 | Find in page | Find bar (⌘F) with match navigation | `Browser.swift`, `Sources/MiniBrowserCore/BrowserFindRequestGeneration.swift` |
| B9 | Picture in Picture | ⌃⌘P for page video; "Div pop-out" floats any DOM element always-on-top | `Browser.swift`, `App.swift`, `PopOut.swift` |
| B10 | History | 90-day JSONL history of own tabs (never private/agent tabs), history page (⌘Y), agent `history_search` | `History.swift`, `HistoryPage.swift` |
| B11 | Downloads | WKDownload progress, staging, macOS quarantine flag, history, native list, agent downloads into task folder | `Downloads.swift`, `DownloadsUI.swift`, `DownloadLifecycle.swift`, `DownloadStaging.swift`, `DownloadQuarantine.swift`, `DownloadHistory.swift` |
| B12 | Bookmarks | ⌘D, folders, mini://bookmarks, in suggestions | `Sources/MiniBrowserBookmarks/*`, `BrowserProductBookmarks.swift` |
| B13 | Import | Bookmarks/history from Chrome, Brave, Edge, Arc, Vivaldi, Firefox (incl. cookies), Safari; passwords from CSV | `Sources/MiniBrowserCore/ChromiumBookmarkImporter.swift`, `SafariBookmarkImporter.swift`, `FirefoxPlacesImporter.swift`, `FirefoxCookieImporter.swift`, `VaultImportPreview.swift` |
| B14 | Extensions | Chrome MV3 (and MV2 fixtures) via WKWebExtension, CRX3 signature check, Chrome Web Store install/update, permission prompts and grants, Safari .appex, "For agents" switch | `Extensions.swift`, `Crx.swift`, `ExtensionPermissionGrants.swift`, `ExtensionPermissionPrompts.swift`, `ExtensionDownloads.swift`, `ExtensionCompatibility.swift`, `Plugins.swift` |
| B15 | Site permissions | Camera/microphone/location prompts, remembered per site, profile boundaries | `BrowserPermissionPolicy.swift`, `Tab.swift` |
| B16 | Passwords and passkeys | Keychain vault, Touch ID fill, save offer, agent `login` tool with per-item rule, cards, generator, export; passkeys stored as references and handed to the person | `Vault.swift`, `VaultPolicy.swift`, `VaultPasskeys.swift`, `VaultCards.swift`, `VaultPasswordGenerator.swift`, `VaultExport.swift`, `docs/browser-passkeys.md` |
| B17 | Data controls | Clear website data / history by site and time range, per profile | `PrivacyDataControls.swift`, `WebsiteData.swift`, `docs/data-retention-and-uninstall.md` |
| B18 | Pop-ups | Site `window.open` handled in-tab; Mini Popup quick chat window (⌥Space) over any app | `Tab.swift` (`createWebViewWith`), `MiniPopup.swift`, `MiniPopupIntegration.swift` |
| B19 | Developer tools | Web Inspector per setting (Inspect Element); opt-in CDP subset endpoint (targets, Runtime, DOM, Input, Network, screenshots, PDF) | `Tab.swift`, `CDP.swift`, `CDPRuntime.swift`, `CDPAuthorization.swift`, `docs/chrome-devtools-parity.md` |
| B20 | Content blocking | Ad/tracker blocking with WKContentRuleList, per-site toggle | `Blocker.swift` |
| B21 | Private and agent profiles | Private tabs; agents in their own WKWebsiteDataStore; per-run approved access to personal tabs | `Web.swift`, `Sources/MiniAgentCore/AgentTabAccessPolicy.swift`, `BrowserProfileLease.swift` |
| B22 | Zoom, print, PDF | Per-site zoom, Print, Export as PDF, crash-twice "Try again" page | `SiteZoom.swift`, `Sources/MiniBrowserCore/SiteZoomStore.swift`, `BrowserPDFExport.swift`, `BrowserNavigationFailure.swift` |
| B23 | Selection and lasso | Right-click Ask/Summarize/Translate/Explain; lasso a region → ask, OCR copy (Vision), copy image | `Selection.swift`, `LassoCapture.swift`, `LassoActions.swift`, `LassoReviewController.swift` |
| B24 | Themes | Five "aura" themes, light/dark | `Theme.swift` |

### 2.2 Agent harness

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| H1 | Chat | mini://agent full page + side panel on one store; Markdown streaming, chat list (search/pin/rename/delete), @-attach tabs, sidebar chats | `Conversations.swift`, `AgentPanel.swift`, `AgentPanelViews.swift`, `ThreadsView.swift`, `AgentComposerAttachments.swift` |
| H2 | Steer and queue | Messages during a run steer it or queue for the next run | `AgentPanelSendIntent.swift`, `AgentEngine.swift` |
| H3 | Runs and concurrency | Up to 3 (1–8) concurrent tasks in own agent tabs, mini://tasks with pause/take over/resume/stop, 7-day token usage | `Tasks.swift`, `TasksPage.swift`, `Runs.swift`, `RunPowerAssertion.swift` |
| H4 | Browser page tools | 26 Playwright-shaped tools: snapshot with stable refs (isolated world), click/type/fill/select/press/hover/scroll, evaluate, wait_for, console, network log, cookies, cross-origin frames, upload, dialogs; trusted NSEvent input in background tabs | `AgentTools.swift`, `AgentScript.swift`, `Agent.swift`, `AgentHub.swift` |
| H5 | File and command tools | list/find/search/read (PDF, Word, XLSX)/write/edit/move files in approved folders; `run_command` under `sandbox-exec`; spreadsheets | `Files.swift`, `Files+FileTools.swift`, `RunCommandAccessPolicy.swift`, `ScriptSandbox.swift`, `SpreadsheetReader.swift`, `SpreadsheetWriter.swift`, `Sources/MiniWorkspaceAgentTools/*` |
| H6 | Approvals and modes | Ask / Full / Read only per chat; per-site first-action approval card; per-tool Allow/Ask/Deny rules; org policy caps | `AgentContextPolicies.swift`, `Policy.swift`, `AgentReview.swift`, `ApprovedText.swift` |
| H7 | Prompt-injection guard | Page text wrapped as untrusted, injection scan, escalation to ask even in Full, sensitive-button and exfil checks | `Guard.swift`, `GuardianReview.swift` |
| H8 | See and steer on page | Agent cursor, highlight, frame, Pause / Take over / Stop / Hand back | `AgentLayer.swift`, `AgentPageToolActivity.swift`, `AgentTabPreview.swift` |
| H9 | Memory | `memory.md` in every prompt, `remember`/`forget`, remembered tasks with retention, `recall`, memory graph, change history | `Memory.swift`, `MemoryHost.swift`, `MemoryIndex.swift`, `MemoryRuns.swift`, `MemoryGraph.swift`, `MemoryGraphExtraction.swift`, `RoutineMemory.swift` |
| H10 | Skills | Own/team/plugin skills, `read_skill`, `/name` runs a skill, "Save as skill", `mini skills install` | `Skills.swift`, `SkillActivation.swift`, `Sources/MiniKit/Skill.swift` |
| H11 | Recipes / plugins with tools | Plugins (extensions with a `mini` manifest section) add tools, skills, routines, MCP; "New plugin…" template | `Plugins.swift`, `PluginsPage.swift`, `MiniApp.swift`, `MiniAppMarket.swift`, `SiteApps.swift` |
| H12 | Routines | Every N minutes or daily on days; new chat or heartbeat; suggestions from repeated prompts; agent `routines` tool; wake runtime | `Routines.swift`, `RoutineSchedule.swift`, `RoutineWakeRuntime.swift`, `BackgroundRoutines.swift`, `Automations.swift` |
| H13 | Watchers | Re-open a page on a schedule in a hidden tab, diff text or a CSS selector, notify or run a task | `Watchers.swift`, `docs/watchers.md` |
| H14 | Run inspector, traces, replays | Per-run snapshot, saved traces, replay without the model, save as test, `mini tests`; activity journal with JSON export | `RunInspector.swift`, `Traces.swift`, `Activity.swift`, `ActivityJournal.swift` |
| H15 | Go back and fork | Go back to an earlier message (undo what changed since; tabs are not restored), fork a chat | `Conversations.swift`, `Files+ChangeHistory.swift`, `AgentFileChangeReview.swift` |
| H16 | Projects and task folders | Projects with folder + instructions + AGENTS.md; per-chat folder; tab group → workspace; worktree tasks | `Projects.swift`, `WorkspaceContext.swift`, `WorktreeTasks.swift` |
| H17 | Compaction, budgets, retries | Auto-compact at 75% of context, `/compact`, token budget per task, fast side model, retries on 429/5xx | `AgentEngine.swift`, `LLM.swift`, `ModelDispatch.swift` |
| H18 | Extended thinking, prompt caching | Adaptive thinking / budgets, reasoning effort for OpenAI-compatible, cache breakpoints, cached-token accounting | `LLM.swift`, `ModelMessageSerialization.swift`, `Sources/MiniModelCore/*` |
| H19 | Sub-agents and plan | `delegate` in a clean context, `todo` checklist, coder sessions | `Subagents.swift`, `SubagentViews.swift`, `CoderSessions.swift` |
| H20 | Hooks | Claude Code `hooks.json`: SessionStart, UserPromptSubmit, Pre/PostToolUse, Stop | `Hooks.swift` |
| H21 | Research mode | 120 steps, separate research data store behind a local proxy, cited report | `ResearchEvidence.swift`, `ResearchNetworkProxy.swift`, `ResearchNetworkGuard.swift` |
| H22 | Site playbooks | Steps that worked on a site are kept and given back next time | `Playbooks.swift` |
| H23 | Computer use | Accessibility + ScreenCaptureKit desktop control, optional cua-driver over MCP with identity checks | `Desktop.swift`, `CUADriverManifest.swift`, `CUADriverInstaller.swift`, `CUADriverEmbeddedBridge.swift` |
| H24 | MCP server | `mini mcp` stdio MCP (2025-06-18) for external harnesses; agent API on a 0600 Unix socket | `Sources/MiniCLI/MCP.swift`, `AgentServer.swift`, `Sources/MiniKit/MiniKit.swift` |
| H25 | MCP client | External MCP servers from `mcp.json`/plugins, stdio and HTTP, OAuth, consent, secrets | `ExternalMCP.swift`, `MCPHTTPClient.swift`, `MCPAuthorization.swift`, `MCPConsent.swift`, `MCPSecrets.swift`, `MCPConfiguration.swift` |
| H26 | WebMCP | `navigator.modelContext` for pages; `webmcp_list` / `webmcp_call` | `WebMCP.swift` |
| H27 | Remote channels | Tasks over Slack, Telegram, Discord with pairing approval | `Channels.swift`, `ChannelsSlackTransport.swift`, `ChannelsTelegramTransport.swift`, `ChannelsDiscordTransport.swift`, `PairingApproval.swift` |
| H28 | Image generation, structured output | OpenAI Images API output; JSON-schema structured output | `ImageGeneration.swift`, `StructuredOutput.swift` |

### 2.3 Command palette

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| P1 | Palette | ⌘K palette in browser windows and a Raycast-style floating window over any app with a user-chosen global hotkey | `CommandPalette.swift` (5k lines), `PaletteWindow.swift`, `PaletteViews.swift`, `HotkeyCenter.swift`, `CommandRegistry.swift` |
| P2 | Commands | Mini commands, Mac app launch/window management, page control, system actions | `PaletteActions.swift`, `PaletteCommands.swift`, `PaletteSystem.swift`, `PaletteScreen.swift`, `PaletteExtras.swift` |
| P3 | Calculator | Inline arithmetic/unit results | `PaletteCalculator.swift` |
| P4 | Clipboard history | Opt-in, skips concealed/transient items, capped retention, paste into front app | `PaletteClipboardHistory.swift` |
| P5 | Quicklinks | URL templates with `{argument}` ("yt" → YouTube search) | `PaletteQuicklinks.swift` |

### 2.4 Terminal

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| T1 | Terminal dock and window | Lazy SwiftTerm dock (⌘⌥T) kept alive while hidden; standalone `mini terminal-ui`; `mini shell` | `Sources/MiniTerminalUI/EmbeddedTerminal.swift`, `MiniProcessTerminalView.swift`, `Sources/MiniTerminal/main.swift`, `Sources/MiniCLI/StandaloneShell.swift` |
| T2 | Command history | Shell-integrated (bash, fish, zsh) opt-in, workspace-local history, search, rerun | `Sources/MiniTerminalUI/TerminalCommandHistory*.swift`, `BashTerminalHistoryIntegration.swift`, `FishTerminalHistoryIntegration.swift`, `TerminalHistoryEventPipe.swift` |
| T3 | Find in output, accessibility | Find in scrollback, VoiceOver scrollback | `TerminalScrollbackAccessibility.swift`, `TerminalCommandHistoryView.swift` |
| T4 | Session restore, file drop | Restore sessions after relaunch, drop files to paste paths | `MiniTerminalSessionRestoration.swift`, `TerminalFileDrop.swift` |
| T5 | Agent use | Agent `run_command`, interactive command sessions, terminal output snapshots | `InteractiveCommandSessions.swift`, `Sources/MiniWorkspaceAgentTools/WorkspaceInteractiveCommandSessions.swift`, `Sources/MiniCore/BrowserTerminalOutputSnapshot.swift` |

### 2.5 Voice

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| V1 | Talk to Mini | ⇧⌘Space; Wispr Flow ASR; turn goes into the visible chat; barge-in; 90 s idle stop | `Voice.swift`, `VoiceIO.swift`, `VoiceTranscriptionRequest.swift` |
| V2 | Speech out | Phonon on-device neural voice if installed, else macOS voices; "say what it's doing" | `VoiceSpeech.swift` |
| V3 | Voice island | Metal-shaded top-bar pill with orb, words and controls; fold animation to/from the stage | `VoiceIsland.swift`, `VoiceViews.swift` |
| V4 | Voice stage | Full-window night scene with WebGL glass orb on mini://agent | `VoiceStage.swift` |
| V5 | Live activities (Island SDK) | Prototype: declarative packs and programmatic actions rendered in the top bar (mini://island, fixtures only) | `IslandSDKPage.swift` |

### 2.6 Sync, accounts and providers

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| S1 | Model providers | Anthropic, OpenAI, OpenAI-compatible (Ollama, OpenRouter, DeepSeek), xAI, Vercel AI Gateway; Keychain keys; Test connection; model routing | `LLM.swift`, `ModelDispatch.swift`, `ProviderIdentities.swift`, `Sources/MiniModelProviderSession/*` |
| S2 | Provider OAuth (plan sign-in) | ChatGPT plan via Codex public OAuth client and Claude plan: **implemented but disabled** pending eligibility; Copilot not implemented | `ChatGPT.swift`, `ProviderAuthorization.swift`, `ProviderOAuthGate.swift`, `docs/release/provider-oauth-*.md` |
| S3 | Mini account (OIDC) | OIDC session, token validation, enrollment client for personal sync | `MiniAccountOIDCSession.swift`, `MiniAccountOIDCTokenValidation.swift`, `MiniAccountOIDCTransport.swift`, `MiniAccountEnrollmentClient.swift` |
| S4 | Personal sync | E2E-encrypted bookmarks and history sync with device keys, outbox, signed mutations, key transfer; vault records designed. **Fixture-tested only, no production issuer** | `PersonalSync*.swift` (20 files), `docs/personal-sync/`, `specs/personal-sync/` |
| S5 | Team portal client | Join an org, task/policy sync over event stream + 2 min poll, enrollment | `TeamClient.swift`, `TeamPortalClient.swift`, `TeamEnrollmentPersistence.swift` |
| S6 | Portal server | Go binary: SQLite or Postgres, OIDC SSO, SCIM 2.0, roles with model/budget/tool policy, audit log + signed webhook, rate limits | `README.md` § Portal for production (Go `portal/` not in this snapshot), `docs/portal/self-hosting.md` |
| S7 | Org policy enforcement | Roles cap access, block tools, private sites, required injection guard, watchers on/off | `Policy.swift` |
| S8 | MCP OAuth | OAuth for HTTP MCP servers | `MCPAuthorization.swift` |

### 2.7 Settings, CLI, onboarding

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| G1 | Settings page | mini://settings grouped like Aside: General, Agent, Models, Voice, Palette, Passwords, Plugins, Developer | `SettingsPage.swift`, `SettingsBridge.swift`, `FeatureSettings.swift`, `BrowserSettings.swift`, `Sources/MiniBrowserPreferences/*` |
| G2 | Tool rules | Allow/Ask/Deny per tool incl. MCP and plugin tools | `SettingsBridge.swift`, `AgentContextPolicies.swift` |
| G3 | Diagnostics export | Crash handler, diagnostics bundle | `Diagnostics.swift`, `DiagnosticsExport.swift` |
| C1 | Browser control CLI | `mini open/snapshot/click/tabs/text/…`, `mini repl` (incl. Playwright syntax), `mini call` | `Sources/MiniCLI/main.swift`, `BrowserCommands.swift`, `PlaywrightREPL.swift`, `ScriptWorker.swift` |
| C2 | Agent CLI | `mini ask [--json --chat --project --research --think]`, `chats`, `activity`, `runs`, `approve`, `pause/resume/takeover/stop`, `rewind`, `fork`, `usage`, `traces`, `replay`, `tests`, `watch` | `Sources/MiniCLI/main.swift`, `AskOutput.swift`, `ToolOutput.swift` |
| C3 | Modes | `mini browser / harness / ide / terminal / terminal-ui / shell` | `Sources/MiniCore/MiniMode.swift`, `ExperienceProfile.swift`, `WorkspaceMode.swift` |
| C4 | Doctor and completions | `mini doctor [--json]` setup check; shell completions installer | `MiniDoctor.swift`, `DoctorJSONOutput.swift`, `ShellCompletions.swift`, `ShellCompletionInstaller.swift` |
| C5 | Team, plugin, sync CLI | `mini tasks/task …`, `plugins`, `plugin add/remove`, `skills install`, `import`, `bookmarks`, `sync`, `login` | `Sources/MiniCLI/main.swift` |
| C6 | UI shots | `mini ui-shot` PNGs of Mini's windows in light/dark | `UIShot.swift` |
| O1 | Welcome tour | mini://welcome with WebGL stage, video, holo cards, Web Audio; voice and shortcut setup | `Welcome.swift`, `Resources/Onboarding/*` |
| O2 | First-run guidance | Default-browser prompt, import offer, profile choice, sidebar gesture hints | `App.swift`, `Browser.swift`, `docs/user-guide/mini-v1-quickstart.md` |

### 2.8 Privacy, performance, release

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| Y1 | Egress inventory | Static inventory of every outbound path per mode | `docs/privacy-egress-v1.md`, `docs/release/network-egress-inventory-2026-10-27.md` |
| Y2 | Provider egress receipts | Per-request provider receipt with terminal-marker tracking | `ProviderEgressReceipt.swift` |
| Y3 | Sealed conversations | Conversations encrypted at rest with a Keychain key | `Sealed.swift`, `Sources/MiniSealedConversationPersistence/*` |
| Y4 | Secrets never reach the model | Filled passwords masked in tool output; off-limits paths (keychains, SSH keys, cookies, Mini data) | `Vault.swift`, `Files.swift`, `Guard.swift` |
| Y5 | Retention and uninstall | Documented retention per store; uninstall removes data | `docs/data-retention-and-uninstall.md` |
| F1 | Performance budgets | `tests/bench.sh` gates (see § 6) | `docs/PERFORMANCE.md`, `docs/performance/*.md` |
| R1 | Signing | Ad-hoc or `MINI_SIGN_IDENTITY` self-signed; no Developer ID; notarization audited | `build.sh`, `docs/release/signing-notarization-audit-2026-10-27.md` |
| R2 | Self-update | Portal-delivered release zip, SHA-256 + Ed25519 signature, code-identity check, swap at quit | `Updater.swift`, `UpdaterStartupRecovery.swift`, `UpdateCodeIdentity.swift` |
| R3 | Release provenance | License audit, third-party notices, size measurement, release quality bar | `docs/release/*`, `docs/release-provenance-2026-10-29/`, `docs/release-quality-bar.md` |
| R4 | Distribution | DMG, MDM profile sample, CI draft | `build.sh dmg`, `deploy/mini.mobileconfig` (per README), `ci/ci.yml` |

### 2.9 Team board, IDE and other

| ID | Feature | What it does | Source |
| --- | --- | --- | --- |
| X1 | Team board | Kanban (Backlog → Done), priority, due, labels, deps, risk, run mode; agent runs land in Review; lead approval for high risk | `BoardAssets.swift`, `TeamTaskMessaging.swift`, `TeamTools.swift` |
| X2 | IDE | Multi-file editor, Quick Open, Go to Line, Find in Files, diff review, saved-version restore, LSP (diagnostics, completion, hover, definition, references, rename preview) | `IDESurface.swift`, `IDEPage.swift`, `IDELanguageServer.swift`, `IDEWorkspaceSearch.swift`, `IDEGitReviewPath.swift` |
| X3 | IDE build/debug | Go build check with diagnostics page; debug sessions | `IDEProjectDiagnostics.swift`, `IDEProjectDiagnosticsPage.swift`, `IDEDebugSession.swift`, `IDEProjectDebugging.swift` |
| X4 | Notifications | When a task needs OK or finishes in background | `AgentEngine.swift`, `App.swift` |
| X5 | Mini apps (prototype) | Folder with `mini-app.json` + `app.js`, bridge, permissions, marketplace feed | `MiniApp.swift`, `MiniAppBridge.swift`, `MiniAppPermissions.swift`, `MiniAppRuntime.swift`, `MiniAppMarket.swift`, `MarketplacePage.swift` |

---

## 3. Parity matrix

Owner names: an app (`browser app`, `agent app`, `terminal app`, `recipes app`, `voice app`, `voice-island app`, `editor app`, `teamboard app`, `portal app`) or a core part (`core: shell-frame`, `core: shell-pages`, `core: mini-host`, `core: mini-caps`, `core: mini-desktop`, `core: mini-portal`, `core: mini-mcp`, `core: integrator`).

### 3.1 Browser

| Feature | Original | mini-platform | Where in mini-platform | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B1 Tabs, pinned, sleep | shipped | done | `apps/browser/src/core/tabs.ts`, `pages.ts` (`sleepTab`), setting `sleepAfterMinutes` | No ⇧⌘T reopen-closed store found; otherwise equal | S | P2 | browser app |
| B2 Sidebar, drag and drop | shipped | partial | `apps/browser/src/sidebar.ts`, `core/sidebar.ts`, `ui/shell/src/frame/Sidebar.tsx` (Browser/Day/Stacks layouts) | Sidebar entries, nesting by opener and layouts exist; no drag-to-group / drag-to-split / drag-between-windows gestures | M | P2 | core: shell-frame |
| B3 Tab groups | shipped | done | `core/types.ts` `Group` (name, colour, collapsed), `core/sidebar.ts` actions | No agent "organize tabs" tool (`browser.*` has no group action) | S | P2 | browser app |
| B4 Split view | shipped | partial | Shell panes (`ui/shell/src/frame/Panes.tsx`, `placement: "beside"`); Browser omnibox "open beside" (`onBeside`) | Two Browser views can sit side by side, but there is no split of two tabs within one view, no swap/resize-even, not restored as a split | M | P2 | core: shell-frame |
| B5 Multiple windows | shipped | partial | `crates/mini-desktop/src/app.rs`: a main window plus pop-out windows; views are sent between windows and merged (`pending_sends`, `close_pop`) | Pop-outs still open at quit come back on the next launch with their view, params, position and size (`<profile>/windows-open.json`, clamped onto a connected screen; one a user closed never returns), kept per workspace: a workspace switch puts the old workspace's pop-outs away and brings back the new one's. Not yet exercised in a live GUI session. The main window's layout is per workspace (`/api/v1/layout`); pop-outs show the saved layout but editing it happens in the main window | M | P2 | core: mini-desktop |
| B6 Omnibox | shipped | done | `ui/Omnibox.tsx`, `core/suggest.ts` (tabs, history, bookmarks), ⌘↩ = ask agent; Paste and go and ⇧↩ search in both address bars; Copy link in the address menu | No "do it in the background"; no chat-title suggestions | S | P2 | browser app |
| B7 Reader | shipped | done | `core/reader.ts`, `ui/Reader.tsx`, `readerPrefs` | Equal for article pages | – | – | browser app |
| B8 Find in page | shipped | done | `host.webview` op `find` (`crates/mini-desktop/src/ops.rs`), find bar in `ui/Main.tsx`, `findCountScript` | Equal | – | – | browser app |
| B9 Picture in Picture, div pop-out | shipped | missing | – | No PiP command; no div pop-out window. (WebKit's own video PiP button may work in the native webview; not wired or verified) | M | P2 | core: mini-desktop |
| B10 History | shipped | done | `core/history.ts` (cap 5000, `by: you/agent`), `ui/Pages.tsx` HistoryPage, `browser.history.search.v1` | Count cap (5000) instead of 90-day window; records agent visits (tagged) where the original never records agent/private tabs | S | P2 | browser app |
| B11 Downloads | shipped | partial | Desktop download hooks confined to ~/Downloads (`native.rs` `confine_download`), `core/downloads.ts`, `ui/Downloads.tsx` | No macOS quarantine xattr, no staging/resume, no agent task-folder downloads, list capped at 30 | M | P1 | core: mini-desktop |
| B12 Bookmarks | shipped | done | `core/bookmarks.ts` (folders), BookmarksPage, `browser.bookmark.add.v1` / `bookmarks.list.v1` | Equal | – | – | browser app |
| B13 Import from other browsers | shipped | missing | – | Profile reading (history, passwords, cookies) from Chrome, Safari, Firefox is missing. Bookmark files from Chrome, Firefox and Safari export are partial: the Browser app imports a file the person chooses | M | P1 | browser app + core: mini-caps (`host.fs` read of browser profiles) |
| B14 Extensions | shipped (WKWebExtension, macOS 15.4+) | missing | Chromium pack manifest `features.extensions: null` | No extension runtime on any engine | L | P2 (decision) | core: mini-desktop / engine pack |
| B15 Site permissions | shipped | partial | Desktop emits `permission` and `authRequest`. Browser prompts return decisions via `answerPermission` and `answerAuth` (CONTRACT § 3.1.1, PAR3 and Browser B6). | PARITY_PLAN B15/B15b records Linux (Xvfb) and Chromium runtime checks despite the release review’s headless-only Linux summary. macOS and Windows were compile-only. Verify real-page prompt answers and remembered permission boundaries across sites and profiles on both native engines. | M | P0 | core: mini-desktop |
| B16 Passwords, passkeys | shipped (passkeys as references) | partial | `crates/mini-caps/src/vault.rs` (login, api_key, note), `host.webview` `fillCredentials`, `ui/shell/src/pages/settings/Vault.tsx` | No save-on-submit offer, no biometric gate, no cards/generator/export/CSV import, no passkey references, no per-item agent rule | M | P1 | core: mini-caps + browser app |
| B17 Data controls | shipped | partial | History delete one/all, clear downloads, `sitePerms` forget (`state.ts`, `live.ts`) | No "clear cookies and site data" by site/time, no per-store wipe of the native webview data stores | M | P1 | core: mini-desktop + browser app |
| B18 Pop-ups | shipped | partial | `newWindow` event → new tab with toast (`native.rs:884`, `pages.ts`) | Site pop-ups done; the Mini Popup quick-chat window over any app is missing | M | P2 | core: mini-desktop + agent app |
| B19 Developer tools | shipped (Web Inspector + CDP subset) | missing | Shell devtools only with `--dev` (`native.rs` `with_devtools(dev_tools)`); page webviews are built without devtools; Chromium pack uses CDP internally only | No Inspect Element for pages, no CDP endpoint for external tools | S (inspector) / L (CDP) | P1 | core: mini-desktop |
| B20 Content blocking | shipped | missing | – | No ad/tracker blocking on any engine | M | P1 | core: mini-desktop |
| B21 Private and agent profiles | shipped | done | Private store per CONTRACT § 3.6 (`private` cookie store refused for export), `Tab.private`, `Tab.agent` + `control` takeover, `browser.agentStop` | No per-run "use my personal tabs" approval (agent works only in its own tabs) | S | P2 | browser app |
| B22 Zoom, print, PDF | shipped | partial | `host.webview` `zoom`, `setZoom` per tab | No print, no PDF export, no crash-loop page | S | P2 | core: mini-desktop |
| B23 Selection and lasso | shipped | missing | Terminal can hand a selection to the agent; nothing for pages | No right-click Ask/Summarize/Translate, no lasso + OCR | M | P2 | browser app |
| B24 Third-party cookie setting | n/a in original (WebKit default) | partial | Browser applies Allow/Block at creation and through `setStorePolicy` (`apps/browser/src/pages.ts`, PAR3). | PARITY_PLAN B24 records Linux and Chromium runtime checks. macOS and Windows were compile-only. Verify third-party cookie availability under both settings on each native engine. Windows may return `unsupported`, which keeps the check open. | S | P0 | core: mini-desktop |

### 3.2 Agent harness

| Feature | Original | mini-platform | Where in mini-platform | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 Chat | shipped | done | `apps/agent` views `main` (full page) and `panel` (side panel), `ui/Chat.tsx`, `core/store.ts`, `core/stream.ts`, `ui/markdown.tsx`, `agent.conversations.list.v1` | No @-attach of tabs/files, no pin/rename/search in list | S | P1 | agent app |
| H2 Steer and queue | shipped | partial | `core/loop.ts` session follow-up queue, Panel "Steer the agent" composer | Messages only queue; no mid-run steering into the next model step | S | P2 | agent app |
| H3 Runs and concurrency | shipped | partial | `agent.runs.list.v1`, `agent.run.cancel.v1`, RunView | One running conversation at a time (`ui/Chat.tsx:143` "working in another chat… queued"); no pause/resume/take-over for whole runs; no usage page | M | P1 | agent app |
| H4 Browser page tools | shipped (26 tools, trusted input) | partial | PAR1 landed isolated-world snapshots with stable refs, input by ref, frames, dialogs, file selection, wait, console and network actions (PARITY_PLAN H4a–H4e, `apps/browser/src/automation.ts`). | Linux/WebKitGTK and Chromium ran automation checks. Native macOS and Windows were compile-only. Exercise trusted background-tab input, cross-origin frames and file selection on both. macOS scroll and keys without hardware codes can fall back to script. | L | P0 | browser app + core: mini-desktop |
| H5 File and command tools | shipped | partial | `editor.read/write/open.v1` (`host.fs`, workspace folder), `terminal.start/sessions/output.v1` (`host.pty`), `host.process` cap | No list/search/edit/move tools for the agent, no PDF/Word/XLSX reading, no checkpoints/revert, no sandboxed run_command | M | P1 | editor app + terminal app |
| H6 Approvals and modes | shipped | done | `crates/mini-host/src/dispatch.rs` (rules, `allow_once/task/always`, `limits.where`, input-hash bound allowance), shell `pages/requests`, mode downgrade (CR A4), org policy | Stronger than the original (host-enforced for every caller). Missing: per-site "first act on this site" card | S | P2 | core: mini-host |
| H7 Prompt-injection guard | shipped | partial | Browser scans page content and Agent wraps web results as untrusted. A flagged result downgrades the run to Ask (PAR2, `apps/browser/src/core/injection.ts`, `apps/agent/src/core/guard.ts`). | PARITY_PLAN H7 marks the guard done under its Linux/engine-neutral coverage rule. The release review keeps H7 open. Verify that Ask persists for the task and a sensitive cross-site action requires review. No macOS or Windows acceptance run is recorded. | M | P0 | agent app (+ browser app for page flags) |
| H8 See and steer on page | shipped | partial | Agent tabs with `control: "agent" \| "person"`, take over and Stop (`core/types.ts`, `KV.agentStop`) | No agent cursor/highlight/frame overlay, no Pause / Hand back | M | P2 | browser app |
| H9 Memory | shipped | done | `apps/agent` `core/memory.ts` (`memory.md` + finished-task records, 30 days or 90 when kept), `agent.memory.remember/forget/recall.v1` (`worker.ts`), `agent.conversations.search/read.v1` as the model's own tools to look back at earlier chats (`core/recall.ts`), `ui/MemorySheet.tsx` (notes, edit file, tasks, Forget per entry), fenced block in `core/prompt.ts` | No memory graph, change history or per-routine memory (the original's extras) | – | – | agent app |
| H10 Skills | shipped | partial | `crates/mini-host/src/skills.rs` (`<profile>/skills` and apps' `manifest.skills`; `actions.invoke` ops `skills`/`skill`, `GET /api/v1/skills`), `agent.skill.read.v1`, `/name` in the composer (`apps/agent` `core/skills.ts`), CONTRACT § 3.9 | Team skills from the portal (TODO in `skills.rs`: the portal API has no skills resource yet); no manual "Save as skill" on a finished run (the Agent does offer to save a typed task that repeats: `skills.write`, `apps/agent` `core/skillHints.ts`, `core/skillDraft.ts`), no `mini skills install` | S | P1 | core: mini-portal + agent app |
| H11 Plugins with tools | shipped | done | The whole app platform: `.minipkg`, typed actions, `worker.js` (QuickJS), catalog, `tools/create-app.mjs` | Stronger by design (see § 4). Not compatible with Claude Code plugin folders | – | – | core |
| H12 Routines | shipped | partial | `apps/recipes` (`recipes.routine.fire.v1`, RoutineSheet) on host `schedule` cap (`crates/mini-host/src/schedule.rs`, minutes/hours/daily/weekdays/cron) | Runs only while Mini is open (same as original); no heartbeat (continue one chat), no suggestions from repeated prompts, agent cannot create routines (no action) | S | P1 | recipes app |
| H13 Watchers | shipped | missing | – | No page-change watcher (a recipe could, but no diff/selector action exists) | M | P2 | browser app + recipes app |
| H14 Run inspector, traces, replays | shipped | partial | `apps/agent/src/ui/RunView.tsx` (steps, time axis, access, receipt, tokens), shell Activity with filters and JSON export (`pages/activity`) | A run told in plain lines, saved as a file and replayed without a model (`pnpm replay:agent`) or kept as a test (`--keep`) | M | P2 | agent app |
| H15 Rewind and fork | shipped | done | `apps/agent/src/core/rewind-files.ts`, `ui/rewind.ts`, conversation branching in `ui/controller.ts` | File restoration and conversation forks implemented | M | P2 | agent app |
| H16 Projects and task folders | shipped | done | `apps/agent/src/core/project-context.ts`, real project picker and worktree tasks | Project context, instructions, and worktrees implemented | M | P1 | agent app |
| H17 Compaction, budgets, retries | shipped | done | `crates/mini-caps/src/model/retry.rs` (429/5xx/overloaded after 2, 6, 15 s, Retry-After, cancellable), `contextWindow` in `model/models`; `apps/agent` `core/compact.ts` (context meter, auto-compact at 75%, `/compact`), `tokenBudget` setting with a pause-and-ask card | No fast side model for summaries (the chosen model summarises) | – | – | agent app + core: mini-caps |
| H18 Thinking, prompt caching | shipped | done | `model/complete` `thinking: off\|on\|hard` (Anthropic adaptive with budget fallback, OpenAI `reasoning_effort`, Ollama `think`), reasoning blocks streamed and sent back signed, Anthropic `cache_control`, OpenAI `prompt_cache_key`, cached tokens in usage (`crates/mini-caps/src/model/wire.rs`); Agent thinking picker and collapsed reasoning | `docs/CONTRACT.md` has no `model/complete` paragraph for the new fields yet (documented in `model/mod.rs`) | S | P2 | integrator |
| H19 Sub-agents and plan | shipped | done | `core/subagents.ts`, `core/virtual.ts`, `plan_step_update` | Synchronous delegation implemented; async children in progress | M | P1 | agent app |
| H20 Hooks | shipped | done | `core/hook-config.ts`, `core/hooks.ts` | User and project config with trust boundaries | M | P2 | agent app |
| H21 Research mode | shipped | partial | Setting `research` + prompt text (`core/prompt.ts`) | Prompt-only; no isolated research store, no extra steps budget by default, no saved report | M | P2 | agent app |
| H22 Site playbooks | shipped | missing | – | – | S | P2 | agent app |
| H23 Computer use | shipped (optional, permission gated) | partial | `host.desktop` (`crates/mini-contract/src/desktop.rs`, `crates/mini-host/src/desktop_gate.rs`, `crates/mini-desktop/src/desktop.rs` and `desktop_mac.rs`), behind the Labs switch "Hands on the desk" (`labs.desktop`) | macOS only: reads one window of a declared program as an accessibility tree and presses a control or sets a field's text, asked on every action. The gate, scope, block list and snapshot rules are tested against a mock; reading and pressing a real window is a manual pass still to do. Left: pointer, keyboard, scroll and drag input, screenshots, Agent tools or MCP exposure, Windows and Linux | L | P2 (decision) | new app + core: mini-caps |
| H24 MCP server | shipped | done | `crates/mini-mcp` (stdio + streamable HTTP `/mcp`), `mini mcp --name`, one-time `agent_connect` approval, every action as a tool + 4 core tools | Stronger: rules/approvals apply to external agents | – | – | core: mini-mcp |
| H25 MCP client | shipped | partial | The host connects to external stdio and streamable HTTP servers, handles consent and vault references, and exposes tools as actions (PAR7, `crates/mini-host/src/mcp_client.rs`, CONTRACT § 3.10). | PARITY_PLAN H25 marks the host client done under its Linux coverage rule. The release review keeps parity open. Verify discovery, consent and invocation on macOS and Windows. | L | P0 | core: mini-mcp + agent app |
| H26 WebMCP | shipped | missing | – | – | M | P2 | browser app |
| H27 Remote channels | shipped | partial | `crates/mini-host/src/channels/` (a host module, not an app: DECISIONS D52), Settings > Channels (`ui/shell/src/pages/channels/`), capabilities `channels.read` and `channels.send`, `mini.channels` (2026-12-10) | Telegram only: engine, pairing, "Only me" (the pairing allowlist), Settings page and app capability are built with unit and integration tests, but never run against a live bot or the real Agent app. No Slack, no Discord; iMessage is built on the Mac's Messages database and AppleScript (macOS only, DECISIONS D60) and has never run against real Messages. From chat: runs are asked for in `ask` mode, allow once at low risk only, `/stop` does not cancel a run (security review changes: DECISIONS D58) | L | P2 | core: mini-host |
| H28 Image generation, structured output | shipped | partial | Screenshot results render in steps (`ui/parts.tsx`); model cap returns text/tool_use only | No image output, no JSON-schema mode | S | P2 | core: mini-caps |

### 3.3 Command palette

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 Palette (in window and global) | shipped | partial | `ui/shell/src/frame/Palette.tsx`: actions, apps, views, settings sections, schema-driven forms, "ask the agent"; a pasted `mini://open?app=…&view=…` link is parsed (`state/openLink.ts`, `frame/palette/linkRow.ts`) and opens that view in the active workspace, under a "From a link" row; a command row shows the key that runs it, read from the person's current bindings (so a rebind in Settings shows at once; an unbound command shows none; the selected row's Return hint and the held-Mod digit hint win; app and view rows have no stable command id and show none) | In-window only: no floating window and no system-wide hotkey (`crates/mini-desktop` registers none) | M | P1 | core: shell-frame + core: mini-desktop |
| P2 Mac commands, page control | shipped | missing | Palette runs Mini actions only | No app launch / window management / system actions | M | P2 | core: mini-desktop |
| P3 Calculator | shipped | missing | – | – | S | P1 | core: shell-frame |
| P4 Clipboard history | shipped (opt-in) | missing | – | – | M | P2 | new app (needs a `clipboard` capability) |
| P5 Quicklinks | shipped | missing | – | – | S | P1 | core: shell-frame (or browser app action) |

### 3.4 Terminal

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T1 Terminal view | shipped | done | `apps/terminal` (xterm.js 6, `host.pty` with scrollback replay on reattach), sessions survive closing the view, selection to agent | No standalone terminal-only mode (`mini terminal-ui`) | S | P2 | terminal app |
| T2 Command history | shipped | missing | – | No shell integration, history search or rerun | M | P1 | terminal app + core: mini-caps (`host.pty` shell hooks) |
| T3 Find in output, a11y | shipped | missing | – (xterm search addon not used) | – | S | P1 | terminal app |
| T4 Restore, file drop | shipped | partial | Sessions live while the host runs (`crates/mini-caps/src/pty.rs`); with Terminal > Keep terminals after quitting set to On or Ask they live in a detached `mini pty-host` and the next start takes them back (docs/ARCHITECTURE.md "Terminals that outlive Mini") | Off by default, so by default sessions are not restored after the host restarts, and nothing is kept on Windows yet; the saved tabs and splits are, and each pane whose session is gone stays in place, says "Session ended" and offers a new session there (nothing is restarted: the new session opens in the folder and under the name the pane had, `apps/terminal/src/layout.ts` `keepPlaces`, and still only when the person presses "New session"). While the host runs, a reconnect appends only the missed output (`?after=` on `/api/v1/ws/pty/{id}`) and a slow client is caught up instead of losing output; no file drop | M | P2 | terminal app |
| T5 Agent use | shipped | partial | `terminal.start.v1`, `terminal.output.v1` | No interactive command session tool with wait-for-exit and sandbox | M | P1 | terminal app |

### 3.5 Voice

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V1 Talk to Mini | shipped (Wispr Flow) | done | `apps/voice` (`controller.ts`: record or Web Speech → `model/transcribe` → agent), shell mic bridge `ui/shell/src/state/mic.ts` | Provider-neutral transcription instead of Wispr Flow; no barge-in | S | P2 | voice app |
| V2 Speech out | shipped | partial | `voice.speak.v1`, `core/speechText.ts` (Web Speech synthesis) | No neural on-device voice; no "say what it's doing" | S | P2 | voice app |
| V3 Voice island | shipped | partial | `apps/voice-island` + `ui/shell/src/frame/voice/VoiceIslandHost.tsx`, `frame/Island.tsx` | CSS/web orb instead of Metal shaders; no fold animation from stage | M | P2 | voice-island app |
| V4 Voice stage | shipped | partial | voice-island opens "into a full view" (manifest description) | Not the WebGL night stage | S | P2 | voice-island app |
| V5 Live activities (Island SDK) | prototype only | done | Shell `island` event + `state/island.ts` lets any app put live state in the top bar (CONTRACT § 7 `island`) | Ahead of the original's fixture-only prototype | – | – | core: shell-frame |

### 3.6 Sync, accounts and providers

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 Model providers | shipped | done | `crates/mini-caps/src/model` (Anthropic, OpenAI, Ollama, OpenAI-compatible), keys in vault, routing (`/models/routing`), Settings › Models | No xAI/Vercel presets (usable as OpenAI-compatible) | S | P2 | core: mini-caps |
| S2 Provider OAuth (plan sign-in) | disabled in original | n.a. | – | Original ships it switched off pending provider approval; keep API keys | – | – | – |
| S3 Mini account (OIDC) | fixture-tested | missing | Portal accounts use email + password or invite (`crates/mini-host/src/portal.rs` `connect`) | No OIDC sign-in to a portal | M | P1 | core: mini-portal + core: mini-host |
| S4 Personal sync | fixture-tested, not live | missing | – | No personal cross-device sync of bookmarks/history/vault | L | P2 (decision) | core |
| S5 Team portal client | shipped | done | Accounts, contexts, event stream + refresh (`crates/mini-host/src/portal.rs`), Portal app, Team board | Equal or better (multi-org) | – | – | core: mini-host |
| S6 Portal server | shipped (Go, SQLite/Postgres, OIDC, SCIM) | partial | `crates/mini-portal` (Rust, SQLite; orgs/workspaces/projects, roles, invites, catalog approvals, templates, policies, devices, audit) | No Postgres, no OIDC SSO, no SCIM, no signed webhook, no TLS flags | L | P1 | core: mini-portal |
| S7 Org policy enforcement | shipped | partial | PAR4 exposes effective policy and per-key enforcement. The host enforces `agent.domains`, `data.auditRetentionDays`, `data.blockSecretsInPrompts` and `models.defaultModel`. Portal enforces `devices.approval` (PL-3/PL-4, `crates/mini-host/src/policy.rs`). PL-3 retains an older list labelling all five unenforced. | PARITY_PLAN S7 marks the policy layer done under its Linux coverage rule. Five keys have no consumer: `browser.allowExtensions`, `data.allowExport`, `data.syncEnabled`, `devices.blockAfterDays`, `devices.requireEncryption`. Verify effective behavior, pending-device approval and visible “Not enforced yet” labels. No macOS or Windows policy acceptance run is recorded. | M | P0 | core: mini-host + agent app + browser app |
| S8 MCP OAuth | shipped | missing | – | Depends on H25 | M | P2 | core: mini-mcp |

### 3.7 Settings, CLI, onboarding

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G1 Settings page | shipped | done | `ui/shell/src/pages/settings` (General, Workspaces, Agent and access, Models, Connected agents, Vault, Accounts, Developer, Browser engine) + per-app settings from manifests (`pages/library/AppSettings.tsx`) | – | – | – | core: shell-pages |
| G2 Tool rules | shipped | partial | Rules in `pages/settings/rules.ts` + `dispatch.rs` (`matching_rule` by actor kind, action glob, where) | Rules are per action/actor, which covers Allow/Ask/Deny (including MCP tool actions, see H25 and PARITY_PLAN G2) | S | P2 | core: shell-pages |
| G3 Diagnostics export | shipped | partial | Activity JSON export; logs dir in profile | No diagnostics bundle, no crash handler report | S | P2 | core: integrator |
| C1 Browser control CLI | shipped | partial | `mini call <action> [json]` reaches every action incl. `browser.*` (`crates/mini/src/main.rs`) | No `mini open/snapshot/click` shortcuts, no REPL / Playwright syntax | M | P2 | core: integrator |
| C2 Agent CLI | shipped | partial | `mini ask` with `--chat`, `--mode` and `--json`; `mini runs` (list, `get`, `stop`, `pause`, `resume`, `steer`); `mini usage`; `mini requests` and `requests wait <id>`; `--as-agent NAME` so the agent mode, rules and approvals apply (`crates/mini/src/agentcmd.rs`, `developer/cli.md`). Exit status 2 means the call waits for approval in Mini. `mini approve <id>` and `mini deny <id>` are the person's: refused with `--as-agent`, by the command and by the host (`agent_cannot_decide`), and from the command line a yes is once only, for an action another program asked for. Built-in guide `mini-cli` with `mini skills get`, `skills list --builtin` and `skills stub --dir` (`crates/mini/src/guides.rs`) | No `--project/--research/--think`, `rewind`, `fork`, `traces`, `replay` or `tests`; no `skills install` (H10) and no `MINI_AS_AGENT` default | M | P1 | core: integrator |
| C3 Modes | shipped | missing | One shell; apps installed per context | No `mini browser/terminal/ide` single-surface launch | S | P2 | core: integrator |
| C4 Doctor, completions | shipped | missing | – | No `mini doctor`, no completions | S | P1 | core: integrator |
| C5 Team/plugin/sync CLI | shipped | partial | `mini app install <file.minipkg> [--scope] [--yes]` | No `mini tasks`, plugin list/remove, import | S | P2 | core: integrator |
| C6 UI shots | shipped | done | `tools/shell-shots.mjs` (headless Chrome screenshots of the real shell) | – | – | – | core: integrator |
| O1 Welcome tour | shipped | partial | `ui/shell/src/pages/onboarding` (Just me / Join org / Set up portal, apps, engine, models, agent mode, account) | Functional, not the WebGL/video tour; no voice/shortcut step | S | P2 | core: shell-pages |
| O2 First-run guidance | shipped | done | First-run gate latched until finished (CR EUX6), org template installs required apps; in the first seven days the empty command bar suggests one step (move in bookmarks while Moving day is on, connect a model), turned off by Show tips | No default-browser prompt; the import offer needs the Moving day lab (B13) | S | P2 | core: shell-pages |

### 3.8 Privacy and egress

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Y1 Egress inventory | shipped (static doc) | missing | – | No inventory doc. Known paths: model providers, portal, Chrome for Testing download (engine pack), `net.fetch` allow-lists, page traffic | S | P1 | core: integrator (doc) |
| Y2 Provider egress receipts | shipped | partial | `model` ops `complete`/`transcribe` flagged as sending data (`crates/mini-caps/src/model/mod.rs:458`), activity log per action | No per-request receipt | S | P2 | core: mini-caps |
| Y3 Encrypted conversations | shipped | missing | Conversations in `storage.kv` (SQLite) in plaintext | No at-rest encryption for chats | M | P1 | core: mini-store |
| Y4 Secrets never reach apps/models | shipped | done | Vault `use` is host-internal (CR C3), `fillCredentials` system-only, `net.fetch` allow-list with private-IP guard (`crates/mini-caps/src/net.rs`), activity `redactSecrets` | Equal in effect: `browser.click/type` refuse password and payment fields (`apps/browser/src/core/scripts.ts` guard) and `read` returns page text, not field values | – | – | browser app |
| Y5 Retention and uninstall | shipped | partial | Uninstall with `purge` deletes app data (`DELETE /apps/{id}?purge=`) | No documented retention, no history/activity time limits | S | P2 | core: mini-host |

### 3.9 Performance (see § 6 for numbers)

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F1 Startup ≤ 1,000 ms to ready | 272 ms | done | measured 43 ms to first API answer (headless) | Desktop window not measured (no display here) | S | P1 | core: integrator |
| F2 Idle CPU ≤ 1% / ≤ 1.5% after work | 0.0% / 0.2% | done | 0.000% before and after workload | – | – | – | – |
| F3 Bundle ≤ 5,000 KiB | 12,084 KiB (over) | partial | headless release 14,636,032 B (~14.0 MiB) incl. portal + 11 apps; own target ≤ 25 MB | Under its own 25 MB gate, over the original's 5,000 KiB gate | M | P2 | core: integrator |
| F4 Idle RSS | 94 MB (app + WebKit) | done | host 11.6 MiB idle, 17.3 MiB after installing 11 apps and 100 actions (target ≤ 40 MB) | Webview processes excluded | – | – | – |
| F5 Per extra tab ≤ 60 MB footprint | not assessed | n.a. | not measurable headless | – | – | – | – |
| F6 Snapshot 3,000 rows ≤ 400 ms; 2-tool task ≤ 1,500 ms | 98 ms / 448 ms | n.a. | No ref snapshot tool exists (H4); worker action p50 4.4 ms | Re-measure once H4 lands | – | – | – |

### 3.10 Release, signing, update

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 Signing | ad-hoc / self-signed | partial | The macOS beta uses a stable self-signed identity. The native rehearsal verified universal DMG and ZIP hashes and signatures for both architectures. Windows x64 rehearsed unsigned setup, portable ZIP and private MSIX artifacts. Linux x64 verified packages and exercised temporary-prefix install/removal ([release rehearsal](RELEASING.md#rehearsal-results-and-remaining-checks)). This supersedes PARITY_PLAN’s unsigned macOS baseline. | Developer ID signing and notarization, Windows publisher signing, clean-Mac download and TCC continuity, Windows desktop install/upgrade/uninstall, and hosted signing checks remain open. | M | P0 | core: integrator |
| R2 Self-update | shipped (Ed25519) | missing | App-package update and rollback ran on the macOS arm64 headless debug host ([app-release pilot](research/prompt-04-app-release-pilot-2026-11-22.md)). The signed desktop GUI, Windows and Linux were outside that lifecycle run. | No platform has a demonstrated host self-update. The signed host update manifest, verifier and binary replacement remain open (PARITY_PLAN R2). Self-update gates parity and is deferred for the private pilot ([release review](research/prompt-06-release-review-2026-11-22.md)). | L | P0 | core: mini-host + core: mini-portal |
| R3 Release provenance | shipped (docs) | missing | – | No third-party notices / license audit (xterm, CodeMirror, QuickJS, wry…) | S | P1 | core: integrator |
| R4 Distribution | DMG + MDM sample | partial | `Run Mini.command`, `Run Mini.cmd`, `scripts/run-demo.sh` | No DMG/MSI/AppImage packaging | M | P1 | core: integrator |
| R5 Package signing | n/a (CRX signatures for extensions) | n.a. | `.minipkg` integrity by SHA-256 only; engine pack downloads are verified (CONTRACT § 3.6) | Publisher signatures for `.minipkg` are a new-platform need, tracked in PAR9 | – | – | – |

### 3.11 Team board, IDE, other

| Feature | Original | mini-platform | Where | Gap | Effort | Prio | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| X1 Team board | shipped | done | `apps/teamboard` (custom fields, templates, My tasks, sidebar), portal `tasks.rs`, `boardcfg.rs`, `boardtpl.rs` | No "run this task with my agent" with Review landing and lead approval for high-risk tasks | M | P1 | teamboard app + agent app |
| X2 IDE | shipped | partial | `apps/editor` (CodeMirror, tree, tabs, quick open, find, go to line); open tabs, front file and cursor return per workspace on reopen (`src/session.ts`), unsaved drafts too (`src/drafts.ts`) | No LSP, find in files, diff review, saved-version restore | L | P2 | editor app |
| X3 IDE build/debug | shipped | missing | – | – | L | P2 | editor app |
| X4 Notifications | shipped | done | `notify` cap, badges (CR C1), Agent declares `notify` | – | – | – | – |
| X5 Mini apps | prototype | done | The platform itself | Far ahead | – | – | core |
| X6 Themes | shipped (5 auras) | partial | `ui/kit/src/tokens.css` light/dark, vibrancy on macOS | No aura themes | S | P2 | core: shell-frame |
| X7 Sealed agent data store separation | shipped | partial | App storage isolated per app id in `storage.kv` | Agent and person share one profile store per app; see Y3 | – | – | – |

---

## 4. What mini-platform has that the original lacks

| Capability | Where | Why it matters |
| --- | --- | --- |
| Installable app platform: `.minipkg`, manifest, typed **versioned actions with side-effect classes**, sandboxed iframes, headless QuickJS workers | `crates/mini-host/src/apps.rs`, `crates/mini-runtime`, `docs/APPS.md`, `docs/CONTRACT.md` | Every feature is installable/disablable per context; agents, CLI and MCP call the same actions |
| One host-side dispatcher for people, built-in agent, external agents and CLI, with rules (actor kind, action glob, `where`, expiry), `allow_once/task/always`, approvals bound to an input hash | `crates/mini-host/src/dispatch.rs`, `ui/shell/src/pages/requests` | Approvals cannot be bypassed by a client; the original enforced most policy inside its own agent |
| External agent onboarding: one-time `agent_connect` approval, per-agent token, MCP over stdio **and streamable HTTP**, every app action becomes an MCP tool | `crates/mini-mcp`, `docs/EXTERNAL_AGENTS.md` | Claude Code / Codex use Mini under the same rules |
| Multi-org portal in the same binary: orgs → workspaces → projects, roles, invites, device approval, catalog with scoped publishing approvals, org templates (required/suggested apps), app config, board templates, audit | `crates/mini-portal`, `apps/portal`, `docs/PORTAL_API.md` | Original portal had one org per deployment and no app catalog |
| Context switcher (Personal vs Org › Workspace › Project) with per-context app sets | `docs/ARCHITECTURE.md` § Context, `ui/shell/src/frame/Sidebar.tsx` | – |
| Cross-platform: macOS (WKWebView), Linux (WebKitGTK), Windows (WebView2, built but untested per CR D8), and `mini serve` in any browser | `crates/mini-desktop/src/{macos,win,gtk_cookies}.rs` | Original is macOS 14+ only |
| Engine packs: Chromium (Chrome for Testing, verified download), per-site engine rules, "Reopen in Chromium", cookie export/import across engines | `crates/mini-host/src/engines`, `apps/browser-chromium`, `apps/browser/src/engines` | Sites that need Chromium (Meet, DRM-free codecs) without leaving Mini |
| Tab snooze (tonight/tomorrow/next week), thumbnails, Day and Stacks sidebar layouts, tabs nested by opener | `apps/browser/src/core/snooze.ts`, `thumbs.ts`, `ui/shell/src/state/sidebarModel.ts` | – |
| Recipes: deterministic action steps with typed inputs plus optional agent prompt; cron schedules via a host `schedule` capability any app can use | `apps/recipes`, `crates/mini-host/src/schedule.rs` | Routines that run without a model |
| Notes app; Team board with org-defined custom fields and templates; Voice and Voice Island as separate installable apps; a generic `island` top-bar API for any app | `apps/notes`, `apps/teamboard`, `apps/voice*`, CONTRACT § 7 | – |
| `net.fetch` capability with host allow-lists, per-hop redirect checks and private-IP (SSRF/DNS-rebinding) guard | `crates/mini-caps/src/net.rs` | Apps can't reach the LAN or arbitrary hosts |
| Provider-neutral speech to text (`model/transcribe`) instead of a Wispr Flow dependency | `crates/mini-caps/src/model/transcribe.rs` | – |
| Footprint: 14.0 MiB headless release binary including the portal, 11.6 MiB idle RSS | § 6 | – |

---

## 5. Top 15 gaps to close next

This is the original request list. [PL-47](PUNCHLIST.md) flagged stale open labels. [CHANGE_REQUESTS.md](CHANGE_REQUESTS.md) now records PAR1–PAR4, PAR7 and Browser B6 as landed in Wave 7. The P0 rows in § 3 give [platform coverage](PARITY_PLAN.md) and the outstanding parity checks from the [release review](research/prompt-06-release-review-2026-11-22.md).

Each is filed in `docs/CHANGE_REQUESTS.md` as `PAR1` … `PAR15`, in this order. P0 safety and "control that does nothing" items come first, then what blocks daily use of the agent, then expected polish.

1. **PAR1 Page tools the agent can rely on (H4).** Add `host.webview` ops `snapshot` (accessibility-style tree with stable refs, in an isolated world where the engine offers one: WKContentWorld on macOS, a CDP isolated world on Chromium), `input` with native trusted events on the built-in engine (the Chromium pack already has CDP `Input.*`), and `frames`. Then Browser actions `browser.snapshot/click(ref)/fill/press/select/hover/scroll/wait_for/console/network.v1`, gated by the existing take-over and Stop. Acceptance: the original's agent-test spike list (React input, cross-origin iframe, background tab, search via type + Enter) passes on macOS and Linux.
2. **PAR2 Prompt-injection guard (H7).** The Agent wraps every result from web sources as `<untrusted source=…>`; Browser `read`/`snapshot` return an `injection` flag from a small pattern scanner (port the rules in `Guard.swift`). A flagged run downgrades to `ask` for the rest of the task through the existing mode downgrade (CR A4). Sensitive buttons on a site other than the task's first site ask first. Since Agent 1.47.0 everything else the agent reads (files, notes, tasks, command output, attachments) is looked at too, for orders to an agent only (`apps/agent/src/core/orders.ts`); what that check is known to miss is listed in `apps/agent/test/orders.test.ts`.
3. **PAR3 Site permissions, HTTP auth and the third-party cookie setting (B15, B24).** Desktop emits `webview.event` `permission {requestId, origin, permission}` and `authRequest {requestId, host, realm}` and accepts `answerPermission` / `answerAuth` (WKUIDelegate media capture on macOS, WebKitGTK `permission-request`, WebView2 `PermissionRequested`). Apply `blockThirdPartyCookies` at `create`. The Browser's prompt UI is already built.
4. **PAR4 Enforce the org policy areas (S7).** Host exposes the effective org policy to the dispatcher and to apps (`GET /api/v1/policy` + a `policy` field on the context); dispatcher applies `agent.allowFull/allowAsk/allowRead/fullModeForGuests/highRisk`; `model` cap applies `models.allowedProviders/allowOwnKeys/maxTokensPerRun`; Browser applies `browser.httpsOnly/blockedDomains/downloads`; `devices.minVersion` warns. Until each key is enforced, the Portal app labels it "not enforced yet".
5. **PAR5 Agent memory (H9).** Per-workspace `memory.md` in the Agent's kv, shown and editable in the Agent app, injected into the system prompt; actions `agent.memory.remember/forget/recall.v1` (local side effect); remembered tasks with 30/90-day retention; Forget per entry. **Done.** Memory file, remember/forget/recall actions, editor and task retention are in `apps/agent`; `recall` has side effect `none` since it only reads.
6. **PAR6 Skills (H10).** Load `SKILL.md` files from `<profile>/skills`, from apps (`manifest.skills`) and from the portal (team skills, versioned); names and descriptions in the prompt, `agent.skill.read.v1`, `/name` in the composer. Contract change: optional `skills` path in the manifest. **Done except team skills.** Host side in `crates/mini-host/src/skills.rs`, manifest `skills` in `mini-contract`, CONTRACT § 3.9; the portal has no skills resource yet, so team skills are a TODO with a proposed shape.
7. **PAR7 MCP client (H25).** Host reads `mcp.json` (stdio and HTTP servers), starts them under `host.process` rules on first use, and exposes their tools as actions `mcp.<server>.<tool>` with `sideEffect: "external"` by default so the dispatcher asks; secrets from the vault; consent once per server in Requests.
8. **PAR8 Compaction, retries and budgets (H17).** Model cap retries 429/5xx/overloaded after 2, 6 and 15 s. Agent: context meter, auto-compact near 75% of the model window, `/compact`, per-run token budget that pauses and asks. **Done.** Retries and `contextWindow` in `mini-caps`; context meter, auto-compact, `/compact` and the token budget in the Agent.
9. **PAR9 Signed binary, self-update and signed packages (R1, R2, R5).** Stable codesign identity on macOS (Developer ID if available, else documented self-signed), Windows Authenticode; an update manifest signed with Ed25519, served by the portal, verified by the host and swapped at quit; publisher signatures on `.minipkg` checked at install.
10. **PAR10 Data controls (B17).** Desktop op `data.clear {store, origins?, since?, kinds: cookies|cache|storage}`; Browser "Clear browsing data" by site and time range plus "Forget this site"; Settings shows what each store holds.
11. **PAR11 `mini ask`, `mini doctor`, `mini activity` (C2, C4).** `mini ask [--json] [--chat ID] "…"` wraps `agent.ask.v1` and streams; `mini doctor [--json]` checks runtime.json, host reachability, configured providers (without contacting them) and MCP config; `mini activity [--json]`; `mini requests approve|deny <id>`.
12. **PAR12 Palette: calculator, quicklinks, global hotkey (P1, P3, P5).** Calculator and quicklinks (user templates with `{query}`) in the shell palette; the desktop registers a user-chosen global shortcut that brings Mini forward with the palette open.
13. **PAR13 Terminal history and find (T2, T3).** xterm search addon with a find bar; opt-in OSC 133 shell integration from `host.pty` (bash, zsh, fish) so the Terminal keeps a per-workspace command history with search and rerun.
14. **PAR14 Concurrent runs, sub-agents and plan (H3, H19).** N concurrent runs (setting, default 3), each with its own agent tabs; `agent.delegate.v1` runs a sub-task with a clean context and returns a report; a `todo` list shown above the composer.
15. **PAR15 Extended thinking and prompt caching (H18).** `model/complete` accepts `thinking: off|on|hard` (Anthropic adaptive with budget fallback, OpenAI `reasoning_effort`) and streams reasoning blocks; Anthropic `cache_control` breakpoints and OpenAI `prompt_cache_key`; cached tokens in run usage. **Done** (CONTRACT `model/complete` text still to be written by the integrator).

Just below the line: import from other browsers (B13), content blocking (B20), Web Inspector for page webviews (B19, S), encrypted chat storage (Y3), OIDC/SCIM on the portal (S3, S6), and run-with-my-agent from the Team board (X1).

---

## 6. Performance budgets

### 6.1 The original's budgets and results

From `docs/PERFORMANCE.md` (`tests/bench.sh` gates) and `docs/performance/*`:

| Measure | Original budget | Original result (2026-10-19, M-series Mac, one run) |
| --- | ---: | ---: |
| Launch Services → Mini ready | 1,000 ms | 272 ms |
| Window shown | 600 ms | 176 ms |
| Idle CPU | 1.0% | 0.0% |
| Idle CPU after workload | 1.5% | 0.2% |
| 3,000-row page snapshot | 400 ms | 98 ms |
| Scripted two-tool task median | 1,500 ms | 448 ms |
| App bundle (`du -sk`) | 5,000 KiB | 8,800 KiB, later 12,084 KiB (over) |
| Memory per extra tab (physical footprint) | 60 MB | 27.4 MB RSS (footprint not assessed) |
| Idle RSS, Mini + WebKit | – | 94 MB |
| Mini alone after tab cycles (vmmap footprint) | – | 48.7 MB |
| `navigate` tool p50 (settle A/B) | – | 29 ms |

### 6.2 mini-platform targets

`docs/ARCHITECTURE.md` and `docs/AGENTS.md`: binary ≤ 25 MB, host idle RSS ≤ 40 MB excluding webviews, idle CPU ≈ 0, no Node at runtime.

### 6.3 Measured here (2026-11-07)

Linux x86_64 container, 2 vCPU, 8 GB RAM; no display, so only `mini serve` (host without window). Binaries: `cargo build -p mini --no-default-features --release` (built for this audit, 5 min 26 s) and the existing `target/debug/mini`. Script: start `mini serve --dev --port N --profile <fresh tmp>`, poll `/api/v1/status` every 5 ms, read `/proc/<pid>/status` and `/proc/<pid>/stat`.

| Measure | Release (headless) | Debug | Budget | Verdict |
| --- | ---: | ---: | ---: | --- |
| Binary size | 14,635,904 B (14.0 MiB), includes portal, MCP, QuickJS, shell and 11 bundled apps (packages 868 KB) | 213.7 MB | ≤ 25 MB (new); 5,000 KiB (original) | Within new; over original's bundle gate (as was the original) |
| Process start → first API answer | 43 ms | 44 ms | 1,000 ms (original "ready") | Within |
| `GET /` shell document | 1 ms (798 B) | 1 ms | – | – |
| RSS 5 s after start | 11.6 MiB, 3 threads | 51.9 MiB | ≤ 40 MB | Within (release) |
| Idle CPU over 60 s | 0.000% (0 ticks) | 0.000% | ≈ 0 / 1.0% | Within |
| Install all 11 bundled packages (review + confirm) | 71 ms total | – | – | – |
| `notes.create.v1` via QuickJS worker, ×50 | p50 4.4 ms, p95 5.2 ms | – | – | – |
| `notes.search.v1` ×50 (50 notes) | p50 33.5 ms, p95 41.7 ms | – | – | Slow relative to create; worth a look |
| RSS after the workload | 17.3 MiB (peak 17.3) | – | ≤ 40 MB | Within |
| Idle CPU 60 s after workload | 0.000% | – | 1.5% (original) | Within |
| Profile dir after start / after workload | 236 KiB / 7.1 MiB | – | – | Unpacked packages dominate |

The desktop window is built hidden and shown when the shell reports its first frame painted (or after a 1.5 s safety timeout). With `RUST_LOG=mini_desktop=debug` the startup trace logs `window created (hidden)`, `host up`, `shell URL loading` and then `window shown (first paint)` or `window shown (first-paint timeout)`, each with its milliseconds since launch; the measured figure is just below. A debug build needs `MINI_DEV_UI=1`: without it the debug binary has no embedded shell, so the window is shown by the 1.5 s timeout (about 1.7–2.4 s) and that is what gets measured.

Measured (macOS, Apple Silicon, unoptimised `cargo build -p mini-desktop` binary, `MINI_DEV_UI=1` serving `ui/shell/dist`, a fresh empty profile, `RUST_LOG=mini_desktop=debug`, five cold launches): `window shown (first paint)` at 432, 463, 479, 482 and 514 ms after launch (median 479 ms), against 115–129 ms for `window created (hidden)` and 192–223 ms for `shell URL loading`; every run was a first paint, none the timeout. A release build and a profile with saved layout were not measured, so treat the figure as an upper bound for a fresh profile.

Not measured, and needed before any "lighter than the original" claim: first paint of a release build and of a profile with saved layout, RSS of the shell WebView plus each app iframe and each native tab webview (these, not the host, dominate the original's 94 MB), and per-tab cost. On macOS the comparable figure is host + WebKit processes after opening the shell with Browser, Agent and Terminal visible.

How the architectures compare by design: the host process is far smaller than the original's app process (11.6 MiB vs ~48 MB footprint) because UI lives in webviews; but each app is an iframe in the shell webview, and each browser tab is a native child webview, so the total for a person is likely to be similar to the original once WebKit processes are counted. The original's lazy-tab and 30-minute tab-sleep strategies are both present (`sleepAfterMinutes`).

---

## 7. Weaker by design: decisions for the person

**Decided 2026-11-07 (owner):** build all features of the original Mini and of the Aside browser. Every item below is resolved toward building unless impossible or blocked on something the owner does not have (Apple Developer account, Windows signing certificate, provider approval for subscription sign-in). The plan, waves and blocked list are in [PARITY_PLAN.md](PARITY_PLAN.md); wave numbers below refer to it.

1. **Page automation through injected scripts.** Decided: build native trusted input and isolated-world snapshots per engine (PAR1). Plan: H4a-H4e, Wave 7 (lanes 7A desktop ops, 7B Browser actions). Chromium-pack CDP is the first reference, not the only path.
2. **No browser extensions.** Decided: build. Plan: EX1-EX7, Wave 11 (lane 11B): Chromium pack first, then WKWebExtension on macOS 15.4+ and WebView2 extensions on Windows; Linux built-in engine uses the Chromium pack. Chrome Web Store install (EX2) needs the owner's go-ahead on store terms (BL5); Safari extensions (EX8) are blocked (BL1).
3. **The agent can only do what apps expose.** Decided: ship a first-party Files app with checkpoints and a sandboxed `run_command`. Plan: H5, H5b, H5c, H30, Wave 9 (lane 9C); rewind and fork H15, Wave 9 (lane 9D).
4. **Computer use and external MCP.** The MCP client landed in Wave 7 (PAR7, H25). Plan for computer use: CU1-CU4 in Wave 11 (lane 11A), channel agents CU5 in Wave 12. (This section previously cited PAR6 for the MCP client; it is PAR7.)
5. **One running agent conversation.** Decided: lift it. Plan: H3 concurrent runs (PAR14, default 3, setting up to 8), H19 sub-agents, Wave 7 (lane 7C). (Previously cited as PAR13.)
6. **No personal sync.** Decided: build end-to-end encrypted sync of bookmarks, history, tabs, groups, cookies (opt-in) and vault, served by `mini portal`. Plan: S4a-S4f, Wave 10 (lane 10A); needs a reachable portal endpoint from the owner (BL7).
7. **Single window, web-drawn chrome.** Decided: the desktop crate owns multiple windows, split view, PiP, print/PDF and the global palette window. Plan: B5, B9, B22, P1h, B18 in Waves 8-9 (lanes 8A, 9B, 9A).
8. **Binary-size gate.** Not a parity feature; keep the 25 MB target and track size per wave (F3), re-measure in Wave 12 (lane 12C). The original's 5,000 KiB claim is dropped.
9. **Secrets and history at rest.** Decided: encrypt chat data and apply history retention. Plan: Y3 sealed storage and Y5 retention in Wave 8 (lane 8D); whether agent visits belong in history is settled by B10/Y5 (agent visits excluded).
10. **Home Desk Resume and Focus Stack reopen.** Recorded 2026-11-24 (release hardening, Task 9): out of scope for the beta. The Prompt 2 brief asks to "Compare the Home Desk Resume entry and a Focus Stack reopen as concepts, including a fresh workspace, missing items and disconnected sessions." Neither exists as code in this repository; `git show bcc10ef3` and a grep for `home desk|focus stack|resume entry` match only docs (`docs/release/prompts/audit-a.md` row 2.8). What a reopen restores instead is per workspace and checked against the real binary by `tools/e2e/reopen.e2e.mjs`: the shell layout and open apps (`/api/v1/layout?workspace=`), the Editor's open file, and Terminal panes, where a pane whose session did not survive says "Session ended" and offers a new session in its place (nothing restarts on its own). Building either concept needs a design first; it is not a fix.

## Configurable agent hooks

Agent runs load user hooks from the profile's Agent `hooks` setting (JSON text), followed by project hooks from `.mini/hooks.json` in the chat's project or workspace. Each executed handler receives its source (`user` or `project`) and hook id. Invalid configuration blocks admission. Missing project files are allowed.

```json
{
  "version": 1,
  "events": {
    "PreToolUse": [
      {
        "id": "check-write",
        "actionPattern": "editor.write.*",
        "timeoutMs": 5000,
        "handler": { "kind": "command", "command": "node", "args": [".mini/check-write.mjs"] }
      }
    ]
  }
}
```

Events are `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop`, `PreCompact`, and `Notification`. `actionPattern` uses literal action ids with `*` wildcards. Virtual delegation uses `agent.delegate.v1` for both single and parallel calls; handoffs use `agent.handoff.v1`. Handlers run in array order, user before project. A compiled builtin can be selected with `{"kind":"builtin","name":"deny"}`. Project JavaScript is never evaluated by the agent.

Command handlers receive one JSON event on stdin and return one JSON object on stdout, limited to 64 KiB: `{"decision":"allow|ask|deny","reason":"...","updatedInput":{},"additionalContext":"..."}`. Commands use `host.process/run`, including its executable allowlist, workspace roots, timeout, and bounded output. The Agent manifest requests `sh`, `bash`, `node`, and `python3`; the host must grant the capability. Commands require Full mode and cannot override permission rules or host grants. Each handler defaults to 5000 ms and accepts at most 30000 ms. Timeout, malformed output, and pre-tool errors block the call. Rewritten arguments are validated and checked against permissions again. Post-tool observers cannot undo a completed call.

`UserPromptSubmit` may block admission or add context. `Stop` may return `{"decision":"continue","reason":"Check the result"}` to request another model turn, at most three times per run. `SubagentStop` runs before delivery of a child's report and may block that report. `PreCompact` runs before automatic and manual compaction; `Notification` runs when the agent requests approval. In-process callbacks also have timeout and abort bounds so stopping a run releases a hung callback.
