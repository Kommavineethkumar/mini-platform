# Aside 2.0 vs Mini: gap analysis
Researched 2026-12-05. Read-only: no code changed. Sources: docs.aside.com help + changelogs (native, components), piunikaweb, insiderpaper, unite.ai, Chanhee's "Sneak peek of Aside v2" post. Mini side: docs/PARITY_PLAN.md (status 2026-11-08), apps/browser/src.
Caveat: the Aside 2.0 roadmap is partly a stated plan (Q4 2026), not shipped. Items marked (plan) are unconfirmed.

## What Aside 2.0 is
Repositioned from "AI browser" to a "personal work assistant". Stated pillars: (1) Profile v2, (2) Context Awareness, (3) Computer Use, (4) mobile app + Aside Cloud (plan, SDK).

## Feature matrix
| Aside 2.0 feature | Mini status | Evidence / gap | Pri |
|---|---|---|---|
| Profile v2: several profiles under one account, synced across devices, colour/icon/name per profile, per-profile cookies/bookmarks/extensions | Partial | B21 per-profile private tabs; PARITY says profiles are per-profile data dirs but no account-level sync of profiles (sync is Wave 10) | P1 |
| Context Awareness: local index of screen/tab/history, `memory` command, agent retrieves summaries, opt-out in incognito, per-account settings | Partial | Memory engine exists (apps/agent/src/core/memory/engine.ts), history is host-side; no screen/tab-content index feeding the agent, no opt-out UI | P0 |
| Computer Use (agent drives desktop apps, not only the browser), permission prompts, Stop/Escape | Missing / Wave 11 | PARITY 1.8; browser-tab automation exists (snapshot/click via automation.rs) but no OS-level control | P2 |
| Aside Vault (renamed password manager): autofill, passkeys, TOTP, import from Chrome/Helium/1Password CSV | Partial | PARITY 1.6 (PW1-PW12); import B13 missing; in-flow unlock mostly open | P1 |
| Tab switcher with MRU order and configurable shortcut | Missing | B30 "no MRU switcher"; Ctrl+Tab cycles only by position | P1 |
| Vertical tabs, horizontal tab cards, Split View (drag tab into split, tab groups, pinned tabs) | Partial | B1/B3 done; B4 split view partial (two views, no drag-to-split, no resize persistence) | P1 |
| Side panel tasks: start a task from the current page, page attached as context | Partial | agent.ask.v1 + attachments exist; page-as-context auto-attach UX less polished | P1 |
| Background tasks / "do it in the background" in omnibox | Missing | B6b: no Ask AI background, no ⌥+Return | P1 |
| Agent tabs group (agent-driven tabs grouped, Take over / Stop) | Partial | per-run Take over/Stop exists; agent tab group present via `browser.tabs.group` | P2 |
| Channels: Slack/Discord/Telegram, remote control of the agent | Missing / Wave 10 | PARITY 1.7; only Portal/Mail paths exist | P2 |
| Routines/schedules | Done (agent harness) | In-app schedules in PARITY "Agent harness update 2026-11-17"; Aside also has cloud routines | n/a |
| Mini Popup (floating quick-ask window, global shortcut) | Partial | B18/B19 popup shortcuts exist in shortcuts.rs; no pop-over on arbitrary apps | P2 |
| Ultrabrowse (long research tasks, bigger model) | Partial | Model choice exists; no dedicated long-run research mode | P2 |
| Memory Saver, Picture-in-Picture, translate, Lasso (select region -> ask) | Partial / Missing | B28 partial; B8 PiP missing; B31 translate missing; Lasso present (Lasso.tsx) | P2 |
| Aside Cloud + SDK + mobile app (plan) | Not applicable now | Hosted service; not shipped | n/a |

## Top gaps to close first
1. Context Awareness parity (P0): screen/tab/history index + agent `memory` retrieval + incognito opt-out.
2. Profile v2 sync (P1) once sync wave lands.
3. MRU tab switcher (B30), background ask (B6b), drag-to-split (B4).
4. Vault import (B13).

## Open questions for the owner
- Does Mini want "personal work assistant" positioning, or stay a browser with an agent?
- Is OS-level computer use in scope before the engine decision?
