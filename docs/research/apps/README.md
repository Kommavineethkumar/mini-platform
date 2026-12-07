# Mini app maturity research (2026-11-07)

One file per app: what it does today (with file paths), mature references in its category, what the original Mini and Aside offer, a prioritised gap table (P0 blocks daily use, P1 expected, P2 delight) with testable acceptance, quick wins, and open questions. The full cross-app feature plan is `docs/PARITY_PLAN.md`; these files are the per-app view of it.

| App | File | Top gaps | Lane |
| --- | --- | --- | --- |
| Browser | [browser.md](browser.md) | third-party cookie setting not applied (P0); permission and HTTP-auth prompts never appear (P0); page text not flagged for injection (P0) | Wave 7A/7B (in progress) |
| Agent | [agent.md](agent.md) | no prompt-injection guard (P0); no compaction (P0); no retries on 429/overloaded (P1) | Wave 6A (in progress), 7C |
| Terminal | [terminal.md](terminal.md) | no find in output (P1); agent cannot read a closed session (P1); no shell integration (P1) | Wave 9 |
| Editor | [editor.md](editor.md) | context change drops dirty tabs (P0); no draft recovery (P1); no find in files (P1) | Wave 9 |
| Notes | [notes.md](notes.md) | delete is permanent (P1); no Markdown preview or checklists (P1); every list reads every note (P1) | Wave 9 |
| Dashboard | [dashboard.md](dashboard.md) | Needs you shows stale text and latches (P0); widgets poll only (P1) | Wave 8/9 |
| Team board | [teamboard.md](teamboard.md) | no search (P1); thin keyboard coverage (P1); polling, not live sync (P1) | Wave 9 |
| Recipes | [recipes.md](recipes.md) | a step skipped by the mode gate reports "ok" (P0); routines run only while Mini is open (P1); agent cannot create routines (P1) | Wave 7C |
| Voice | [voice.md](voice.md) | shortcut only works with the view focused (P0); replies not spoken (P1); no quiet stop (P1) | Wave 10 |
| Voice Island (retired, source removed 2026-11-26) | [voice-island.md](voice-island.md) | shortcut only works with the shell focused (P0); covered-bar state not reported (P1); no palette entry (P1) | Wave 10 |
| Portal | [portal.md](portal.md) | no OIDC sign-in (P0); no SCIM (P1); audit cannot be exported (P1) | Wave 7D, 11 |

## Already decided by "all features of the original Mini and Aside"

These open questions in the files are settled by that decision, so the plan builds them: trusted native page input and an isolated world (browser 7, PARITY decision 1); MCP client in v1 (agent 4); a Files app with checkpoints and a sandboxed `run_command` (agent 3); concurrent runs and sub-agents (agent 5); cited research reports (agent 6); split view, ad and tracker blocking, import from other browsers (browser 2, 4, 5); quick capture and a global hotkey palette (notes 5, recipes 7); unattended routines (recipes 2); agent-created routines (recipes 3); shell integration and session restore (terminal 2, 3); OIDC and SCIM on the portal (portal 2); dictation into any app (voice 1, as in the original).

## Still the owner's call (most decisive first)

1. **Editor scope:** basic editor or developer IDE with language servers, git and a debugger (the original had LSP and build/test runs)?
2. **Notes storage:** keep notes in Mini's store, or real Markdown files in the workspace that other tools can open?
3. **Team board:** system of record for team tasks, or a light board beside the agent?
4. **Dashboard:** replace the browser's New Tab as the start surface, and may Needs you approve requests inline?
5. **Voice shortcut:** ⌥Space types a non-breaking space in many macOS fields; the original used ⇧⌘Space. Pick one global default for Voice and Voice Island.
6. **Voice and Voice Island:** one app shown in two places (merge the code), or two products?
7. **Privacy defaults:** agent visits in personal history; chat and terminal text encrypted at rest; how long transcripts and audit are kept.
8. **Portal hosting:** one organisation per server, or several on shared hosting?

Your own ideas per app slot into each file's gap table; send them in any form and they will be merged there with priorities.
