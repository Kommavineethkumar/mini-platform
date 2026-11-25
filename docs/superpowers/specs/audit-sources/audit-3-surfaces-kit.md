# Audit 3: non-Agent bot surfaces, shared UI kit, verification, house style

Read-only audit of mini-platform. Nothing in the repo was changed. Dated 2026-11-23.

## 0. Coverage (what was read how)

Read in full: docs/AGENTS.md, CONTRIBUTING.md, docs/dev/CONVENTIONS.md, docs/dev/TESTING.md, README.md, ui/kit/src/index.ts, ui/kit/src/motion.ts, ui/kit/src/presence.tsx, ui/kit/package.json, tools/e2e/gate-list.txt, package.json, apps/portal/src/sections/BotSharing.tsx, apps/teamboard/src/bots.ts, apps/voice/src/ui/useBots.ts, apps/recipes/src/ui/BotPicker.tsx, apps/builder/src/core/bot.ts, apps/builder/src/ui/BotSimulator.tsx.

Only sampled (grep or line ranges): TeamBots.tsx, portal bots.ts, Network.tsx, network.ts, NetworkPanel.tsx, crates/mini-portal/src/service/bots.rs, components.tsx, collab.tsx, tokens.css, widgets.tsx, the Agent files, docs/CHANGE_REQUESTS.md, docs/release/EVIDENCE.md, bot.e2e.mjs (first 40 lines), seed.rs, Palette.tsx, crossSearch.ts, the Dashboard files, the Builder templates.

Barely touched: the three UI specs (headings and keyword grep only; the grep output was hard to read, so the house style in section 4 is partly inferred from CONVENTIONS and tokens.css), apps/browser/src/ui/Identity.tsx (first lines only), tools/gate.sh (not opened). Several portal files that mention bots (CollaborationInbox, ControlRoom, FederationSettings, People, ProjectSearch) and about a dozen Builder files were found by search but not inspected.

## 1. Non-Agent bot surfaces

Where the data comes from, in all cases: the Agent's `agent.bots.list.v1` (id, title, role, mode, enabled, paused, circuitState, deadLetterCount), `agent.conversations.list.v1`, the widget `agent.widget.bots.v1`, or the portal (team-bot blueprints, `GET/PUT /orgs/{org}/bots/members`). No payload carries any look or avatar field today.

Identity key: `bot:<owner>/<botId>` (sdk/types/address.ts:70). The botId is the Agent conversation id. The Agent's own avatar (apps/agent/src/ui/BotStudio.tsx:28-31) is a **name initial**, so a rename changes it. Three different looks exist today for one bot: Agent initial tile, portal Network gradient tile, and a generic icon elsewhere.

| Surface | Shows today | Data source | What must change | Refs |
|---|---|---|---|---|
| Portal team bots (TeamBots) | Card with name, role, pills, "By x", Add to my agent / Open in Agent. No avatar | Portal `TeamBot` (id, name, role, instructions, defaultMode, recommendedModel, scheduleHint, allowedActions, ...). No appearance field | Add an appearance/seed field to the team-bot model (server, SQLite, types.ts), carry it through `agentBotInput` to `agent.bot.create.v1`, render the shared avatar in `BotCard`. Portal-server change, needs a CR | apps/portal/src/sections/TeamBots.tsx:77-108; apps/portal/src/bots.ts:68-75,78-108; types.ts:215 |
| Portal bot sharing | Org toggle only. No bot identity | `api.patchOrg` (`sharedBots`) | Nothing | BotSharing.tsx (30 lines) |
| Portal Network canvas | Bots as rounded-square gradient tiles (`orbGradient(address)`), tier ring, "Lv N" | `NetBot` (address, name, role, owner, work, score...). No avatar | Replace the tile with the shared avatar at the same key. The gradient is the existing deterministic precedent | Network.tsx:513-515 (people orbs at 502); network.ts:51,230 (`hashId`),238 (palette),246 (`orbGradient`); portal.css:406-422 |
| Portal member bots (registration) | Not UI. Registers address, name, role, acceptsFrom, workspaceId, colleagues | Agent registers via controllerWork.ts:141, platform/work.ts:54 | If the look is stored (not derived), add a field to `BotMember` and `register_member`. Portal-server change, needs a CR | crates/mini-portal/src/service/bots.rs:298,319; model.rs:1238 |
| Portal text mentions | Names only; others' bots appear as "a bot" (`hidden_handle`) | Messages / Projects | Add the avatar beside names where it fits. Hidden bots must stay generic (privacy) | Messages.tsx:374,400,632; ProjectSheet.tsx:28-29; ProjectHome.tsx:109; messages.ts:16-28 |
| Teamboard | Text label "Bot: title · role · id6 (why)" in a Select; "Bot · who" on cards; `Pill icon="agent"` | `agent.bots.list.v1` (limit 100) with conversations fallback; portal `BotMember` for org boards | Need the look in the list output. A native `<select>` cannot show avatars, so use a custom listbox | apps/teamboard/src/bots.ts:10,19-28,39-43; Board.tsx:703; TaskSheet.tsx:192,362; parts.tsx:46,131; core.ts:78,98,106 |
| Voice | Native `<select>` "Default Agent" plus titles | `agent.conversations.list.v1` limit 100, filtered `bot===true && !archived`. Widget "Replies go to" uses `icon:"agent"` | Same: look in the payload, custom listbox | apps/voice/src/ui/useBots.ts; ui/Main.tsx:147; platform/host.ts:56-63; core/handoff.ts:42; widgets.ts:36 |
| Recipes | Native `<select>` with option text "title · role · mode · Unavailable: why". Also creates a bot | `agent.bots.list.v1` (limit 200) with fallback; `agent.bot.create.v1` | Same. Heartbeat is another creation surface that bypasses the guided flow | BotPicker.tsx; api.ts:82; core.ts:1059; Heartbeat.tsx:39; RoutineSheet.tsx:146; Editor.tsx:148 |
| Builder | Bot pack parser and a simulator. Bot appears as a bold text name. Templates carry no identity | Local files; `mini.bot-pack/v1` | Add the appearance field to the v1 template and `parseBotPack`; show the avatar in `BotSimulator`; use kit components instead of raw `class="inp"` / `class="btn primary"` | apps/builder/src/core/bot.ts; ui/BotSimulator.tsx; templates/botpack/bot.json.tpl, view.tsx.tpl, styles.css.tpl |
| Dashboard "Bot fleet" | Every item gets `icon:"agent"` plus badge and tint; section icon `cpu` | Agent widget `agent.widget.bots.v1` | `WidgetItem` has only an icon. A per-bot look needs a contract change in sdk/types (integrator) and a kit change in widgets.tsx. Either add an optional `avatar` field to `WidgetItem`, or keep icons in widgets | apps/dashboard/src/core/briefing.ts:107; Agent worker.ts:2387; core/widgets.ts ~85-110; sdk/types/index.ts:160; ui/kit/src/widgets.tsx:182,190 |
| Shell omni-search | Bot hits use generic `cpu` icon, chats `agent` | `hitsFromBots` over `agent.bots.list.v1` | Render the avatar in palette rows | ui/shell/src/frame/Palette.tsx:59,675; state/crossSearch.ts:120 |
| Canvas chat mentions | `@{bot:owner/bot}` text tokens | - | Optional avatar chip | canvas/src/chat.ts:56-59 |

Portable packs: Agent `mini.bot-pack/v2` (apps/agent/src/core/bot-pack.ts:8, `BOT_PACK_FIELDS` at 21, export ~236-275) and Builder `mini.bot-pack/v1`. Neither has an avatar field. Adding one means the pack whitelist, `Conversation` type (core/types.ts:1680 area) and the manifest input schemas for `agent.bot.create.v1`.

Design implication: the cheapest way to make a bot look the same everywhere is to **derive the look from the stable address** (as `orbGradient` already does), with an optional stored override later. Derivation needs no contract or portal change, and works for the seeded demo bots (see section 3), which have no Agent-side conversation.

## 2. Shared UI kit (@mini/kit, ui/kit/src)

Ownership: docs/AGENTS.md assigns `ui/kit/` and `ui/shell/` to **shell-frame** (pages under ui/shell/src/pages to shell-pages). agent-app owns apps/agent only. Edits outside your own paths go as an appended row in docs/CHANGE_REQUESTS.md (columns `# | From | Needs | Status`). **So yes, adding a shared BotAvatar to the kit needs a change request** unless the person doing it is shell-frame. In practice, git history shows feature commits touching the kit (for example 78aee1a4), so the written rule is stricter than the habit; still follow the rule.

Exports (index.ts re-exports all): icons, contrast, components, presence, toasts, overlay, motion, platform, popup, tactile, keys, grid, textScale, flip, collab, live, widgets. It imports tokens.css, tactile.css, keyboard.css.

components.tsx (764 lines): Icon, SvgIcon, Button, IconButton, Pill, Badge, Kbd, Toggle, Checkbox, Radio, Segmented, Tabs, Field, TextArea, Select, **Avatar, Who, Tile**, Spinner, Dot, Stat, StepsBar, SegBar, HeatGrid, Bars, Card, Section, SettingRow, PageHead, SubNav, Table, Empty, EmptyState, Skeleton, ErrorNote, AppIcon, Ticks, Scrim, Dialog, Sheet, Portal, Popover, MenuItem, MenuSep, Toast, Locked, KV, ago.

Avatar/identity component: **an `Avatar` exists but is not suitable**. It is initials in a circle, colour = sum of char codes mod 7, from raw hex values (`AVATAR_COLORS`), name-keyed, no state, no shape cue. Raw hex also breaks the "tokens only" rule. `Tile` is an icon tile. apps/browser/src/ui/Identity.tsx is a browser profile chip (project/personal identity for tabs), not a person or bot avatar; only its first lines were read.

Useful building blocks for a BotAvatar:
- presence.tsx: `AgentState = "working"|"thinking"|"idle"|"needs"|"blocked"|"offline"|"done"`, `AgentStatus`, `agentStateLabel`, and the pieces `Thinking`, `Breath` (`still` prop stops the pulse), `Shimmer`, `NeedsRing`, `ProgressLine`. This is a ready state vocabulary. Their CSS (`.mini-think`, `.mini-breath`, `.mini-shimmer`, `.mini-attn`, `.mini-pline`) lives in tokens.css and stops under reduced motion.
- collab.tsx: `PEER_HUES = 8` (`--peer-0..--peer-7`), `PEER_SHAPES` (a non-colour cue), `peerHue()`, `peerShape()`, `peerInitials()`, `CollabAvatarStack`, `PresenceStack`. Nearest precedent for a per-entity hue plus shape.
- tactile.tsx: `ProgressRing`, `concentricRadius`. motion.ts: `reducedMotion()`, `onMotion`. flip.ts: `useFlip`.

Recommendation: a generated, state-reactive BotAvatar belongs in the kit (every surface in section 1 needs it, and `Avatar` is already there). Build it from `--peer-*` hues, the presence state vocabulary and the motion tokens, and keep the old `Avatar` for people.

Token categories (tokens.css, 728 lines): surfaces and colour (`--desk --ink --hair --line --sel --card --pop --win --canvas --raised --field --ground --muted`, `--accent --agent --agent-ink --progress --ok --warn --warn-ink --danger --faint --private`); per-entity hues `--peer-0..7`; glass/material (`--mat --mat-thin --mat-rim --ns-glass* --blur`, `data-material="liquid"` selectors); type (`--sans --mono --fs-micro/-sm/-body/-head --tracking --lh --text-scale`); radius (`--r-xs .. --r-sm --r-xl`); elevation (`--card-shadow --pill-shadow --pop-shadow --win-shadow --canvas-shadow --hover-shadow`); motion (`--dur-fast --ease --t-swap --t-press --e-quick`); layout and safe area (`--row --hit --safe-top --safe-bottom --dvh --kb --vvh --bottom-inset`); system (`--sys-accent --focus-ring --menu-*`).

Light/dark: tokens.css defines `:root, .light` and `.dark` blocks (seen in the last grep, which was an image; the exact selector list was not verified line by line) with `[data-material="liquid"]` variants. The `--sys-accent` token follows `-apple-system-control-accent` under `@supports`. There are also `prefers-contrast: more`, `forced-colors: active`, `prefers-reduced-transparency: reduce`, `pointer: coarse` and a `max-width: 560px` block.

Reduced motion: `motion.ts` stores `mini.motion` (system|full|reduced) and sets `<html data-motion="full|reduced">`; app frames follow a `motion` message from the shell. tokens.css uses `:root[data-motion="reduced"]` plus `:root:not([data-motion="full"])` under `@media (prefers-reduced-motion: reduce)` to shorten durations and stop loops (spin, skeleton, breath, attn, shimmer, dialogs, sheets, menus, toasts, switches, tabs, collab pills). In JS use `reducedMotion()`.

Kit tests live beside it (a11y.test.tsx, contrastMatrix.test.ts, tokens.test.ts). Scripts: `typecheck` (`tsc -p tsconfig.json --noEmit`), `test` (`vitest run --passWithNoTests`).

## 3. How UI work is verified

Commands (exact):
- Kit: `pnpm --filter @mini/kit typecheck` and `pnpm --filter @mini/kit test`
- Agent: `pnpm --filter <agent pkg> typecheck` / `test` (scripts `typecheck`, `test`, `build`=vite build). Package name not confirmed.
- Everything: `pnpm typecheck`, `pnpm -r test`, `pnpm lint` (lint ratchet, tools/lint-ratchet.mjs), `pnpm build` (case check, SDK, UI, shell, apps, packages)
- Rust: `cargo test -p <crate>`; never `--workspace` mid-change (CI runs `cargo test --workspace --exclude mini-desktop`)
- Merge gate: `tools/gate.sh --fast` (case check, typecheck, lint, JS tests, cargo test) and `tools/gate.sh --e2e --binary target/debug/mini` (full)
- Real shell with screenshots: `node tools/shell-shots.mjs target/debug/mini` (env `SHOTS=/tmp/mini-shell-shots THEME=light|dark CHROME=...`; saves light and dark shots; fails on any console error)
- Alignment audit: `node tools/ui-audit.mjs [target/debug/mini]` (`STRICT=1`, `JSON=out.json`); as a module, `import { audit, summarize } from "./ui-audit.mjs"` then `await audit(page)` on any Playwright page. Findings: small-target, text-clipped, h-overflow, focus-clipped, icon-off-centre, row-height, padding-mismatch, baseline. `tools/ui-a11y-audit.mjs` also exists (not read).
- Frames: `node tools/frames-check.mjs` (no iframe may navigate again after first load)
- App e2e: `node tools/e2e/<name>.e2e.mjs` (helpers in tools/e2e/lib.mjs: setup, check, snap, done); needs `pnpm build` and `node tools/pack-apps.mjs`. Bot flows: `MINI_HOST_BIN=... CHROME=... node apps/agent/test/e2e/bot.e2e.mjs` (real host, mock model, isolated profile, needs apps/agent/dist/manifest.json). It is **not** in the gate list.
- Demo data: `target/release/mini portal --data ~/mini-demo-portal --seed-demo` (README line 45; flag at line 25). Logins admin@acme.test and vinny@acme.test, one-time passwords are printed. It seeds five portal-side demo bots (crates/mini-portal/src/seed.rs ~452-467: lena/triage, rahul/release-notes, priya/standup-digest, sara/invoice-check, vinny/test-runner) with **no Agent-side conversation**. The avatar therefore has to derive from the address or be stored on the portal. `scripts/run-demo.sh` also exists (not read).
- Evidence: docs/release/EVIDENCE.md is the matrix (AH-xx rows for the Agent, AP-xx, CO-xx), checked by tools/e2e/evidence.e2e.mjs (334 lines). Baseline: docs/release/baseline-2026-11-23.md and .json. tools/e2e/gate-list.txt lists about 22 passing scripts including evidence.e2e.mjs and memory.e2e.mjs. Not in the gate: terminal, editor, capital, focus, shell-focus, bot.e2e.mjs, and collab.e2e.mjs (fails every run on bot-schedule-catchup). A new e2e script joins the gate list only after passing against the real binary.

Rules to follow before calling UI work done:
1. Light and dark, narrow and wide, with the keyboard (CONTRIBUTING.md line 64).
2. Tokens only, no raw colours; real button/input/label; `aria-label` on icon buttons; visible focus; reduced motion respected (CONVENTIONS, AGENTS.md).
3. Animate only opacity and transform with the kit durations (120, 150, 280, 400 ms). Stop timers and animation in hidden frames. No polling.
4. Copy: sentence case, buttons are verbs, no emoji, no exclamation marks. When an agent acts, the UI says so (the `agent` colour and label).
5. Run `ui-audit` for new pages and `shell-shots` for visible changes; wait for state, not time; screenshot only after `backdrop-filter` animations end.
6. New widgets data or app views update `widgets[]`, previews and their tests in the same change (`checkWidgetData` from `@mini/sdk`).
7. `pnpm lint` must not rise; if it falls, run `pnpm lint --update` and commit tools/lint-baseline.json. Gate must pass before merge.
8. Out-of-lane changes (kit, sdk/types, mini-portal, mini-contract) go through a CR row. No git commands for agents.

## 4. House style (from CONVENTIONS, tokens.css, spec headings)

Motion: short, calm, opacity and transform only, the four duration tokens, loops stop on reduced motion and when hidden. Existing loops are slow breathing and shimmer, not bouncing. Glass: the `--mat*` / `data-material="liquid"` system, with a native-vs-CSS split and a tint floor for contrast (`TINT_FLOOR_CONTRAST` appears in the liquid-glass spec) and fallbacks under reduced transparency and forced colours. Density: row height `--row`, hit target `--hit`, coarse-pointer enlargement, tabular numbers (`.num`). Naming: components PascalCase.tsx, modules camelCase.ts, CSS prefixes `mini-` in the kit, camelCase JSON, ids with prefixes. Specs are `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` (people-network, liquid-glass, menubar-island, onboarding-live-sidebar, shareable-layouts, instinct-memory, release-hardening); related notes are in docs/design/. Only headings and keywords of the three most recent UI specs were skimmed, so treat the motion/glass specifics beyond the above as unverified.

## 5. Defects in non-Agent bot surfaces

CONFIRMED (traced in code, not run):
1. **Voice drops bots past the first 100 conversations.** `bots()` in apps/voice/src/platform/host.ts:56-63 calls `agent.conversations.list.v1` with `limit:100` and filters bots afterwards. The Agent worker slices to the limit before any bot filtering (apps/agent/src/worker.ts, `agent.conversations.list.v1`), so a bot older than the 100 newest conversations is missing from the target list. `agent.bots.list.v1` (worker.ts:2409) filters first and allows 200. Fix: use `agent.bots.list.v1` as Teamboard and Recipes do. Reproducing needs more than 100 conversations.
2. **Builder simulator ignores handoff rules.** BotSimulator.tsx:24 tests a hard-coded `/human|person|help|escalat/i`, not the handoff's `on` rule (always, escalation, keyword, explicit; core/bot.ts:5,9). The reply uses `handoffs[0].target` regardless of which handoff matched, and only `bots[0]` is simulated. The simulator can show behaviour the real bot would not have.

SUSPECTED:
3. Builder `parseBotPack` (core/bot.ts) does not check `schema` and drops `mode`, so a v2 pack or a pack with a mode loads silently with lost fields.

Not defects, but drift worth fixing during the rebuild: `BotInfo` and `botUnavailable` are duplicated in Teamboard (bots.ts:10,31) and Recipes (core.ts:1059,1062) with different label casing ("Disabled" vs "disabled"); Recipes Heartbeat creates bots outside any guided flow; the Agent avatar changes when the bot is renamed; the kit `Avatar` uses raw hex colours.

Known gap (not new): collab.e2e.mjs fails every run on bot-schedule-catchup, per the baseline.
