# Mini Platform — Prompt 1 baseline (2026-11-21)

Status: **Prompt 1 VERIFIED (done).** Prompts 2–6 open, starting points below. No source changes made.

## Checkout
- Branch `main` @ `fa4799f`, tracking `origin/main`, 0 ahead / 0 behind (cached refs, no fetch).
- Staged: none. Unstaged: none. Untracked: `prompts/` only. No stashes. Single worktree.
- `5083a73` (layout editor) is an ancestor of HEAD — the earlier widget/dashboard edits are committed, not pending.

## Stack (checked against manifests)
- Rust 1.99.1, edition 2021, 10-crate workspace, version 0.1.1-beta.1. No toolchain pin.
- Desktop: direct **wry =0.57.1 / tao =0.37.2** (`Cargo.toml:60-61`, `crates/mini-desktop`). **Not Tauri** — confirmed.
- Node 24.16.0 (unpinned), pnpm 10.28.0, TS 5.9.3, Preact, vitest. No lint config (no ESLint/Biome/clippy config); cargo-deny is CI-only.

## Build / test evidence (isolated detached worktree at fa4799f, target dir in scratchpad, worktree removed afterwards)
| Check | Result |
|---|---|
| `node tools/check-case.mjs` | pass |
| `pnpm typecheck` | pass |
| `pnpm build` | pass |
| `pnpm test` | 627 files / 8,138 tests pass, 0 fail (4 skipped in apps/agent) |
| `cargo check --workspace --locked` | pass |
| `cargo test --workspace --locked --exclude mini-desktop` | 1,334 pass, 0 fail, 9 ignored |
| `cargo build --workspace --locked` | pass; 1 warning: unused `reload_main` (`crates/mini-desktop/src/native.rs:1763`) |
| Lint | not configured — not run |
| cargo-deny | CI-only — not run |

## Platform matrix
| | Build | Tests | Desktop smoke |
|---|---|---|---|
| macOS (this host) | **pass** | **pass** (mini-desktop excluded by design) | **not run** (no GUI launched) |
| Windows | not run (code exists: `win.rs`, `auto_win.rs`, webview2-com) | not run | not run |
| Linux | not run (code exists: `auto_gtk.rs`, webkit2gtk, ksni) | not run | not run (`tools/desktop-check.sh` needs Xvfb) |

## Wired vs documented vs unverified
- **Wired (code + tests):**
  - top bar
  - keyboard focus
  - independent pane resizing
  - per-workspace layout save/restore (`PUT /api/v1/layout`, `window_state.rs`)
  - Editor, Terminal, Agent and Browser apps
  - Dashboard catalog, per-app widgets, tile styles
  - layout editor
  - Liquid Glass clarity
  - onboarding/first run
  - Portal crate/app
  - per-app `.minipkg` packaging + catalog
  - host packaging scripts per OS
- **Partial / gaps found in code:**
  - Editor open tabs are in-memory only (`apps/editor/src/App.tsx:34`), so tabs and editor position are **not** restored on reopen (only drafts are).
  - Terminal sessions don't survive a host restart (`docs/PARITY.md:305`).
  - Agent chat restore is unclear.
  - Some window commands are no-ops off macOS.
- **Documented only:** host auto-update (proposal, `docs/RELEASING.md:150`).
- **Stale docs:** `docs/PARITY.md:234` says single window, but pop-out windows exist.
- **Not in repo at all:** Home Desk, Focus Stack, Resume entry. These are design concepts only, as the handoff says.
- **Cross-app flow:** done through intents. `ask.agent`/`share.url` go from Browser to Agent, `editor.open.v1` from Agent to Editor, and `agent.ask.v1` from Editor to Agent. Provenance exists only on agent memory. There is no shared selection, by design (`docs/INTEGRATION.md`).

## Starting points for later prompts
- **P2 (workflows + reopen):** unblocked on macOS. Run `scripts/build.sh --debug`, then launch with `MINI_HOME=<temp dir>` (or `--profile DIR`) so the real `~/Library/Application Support/Mini` is untouched. The likely first parity gap is Editor tab/position restore. Windows/Linux are blocked here (no hosts).
- **P3 (cross-app):** the intent paths above are the candidate slice. Provenance on handoff is the main open piece.
- **P4 (per-app releases):** `tools/pack-apps.mjs`, `packages/catalog.json`, `frame/UpdateButton.tsx` exist. Install/upgrade/rollback has not been exercised yet.
- **P5 (first run/Portal):** onboarding is wired (Just me / My org / A portal). Not walked through yet.
- **P6:** depends on P2–P5 evidence.
