# Working rules for every agent on this repo

Repo: `/home/claude/mini` (one shared checkout; several agents work in it at the same time).

## Ownership — touch only your own paths

| Owner | Paths |
| --- | --- |
| integrator (lead) | `docs/`, `crates/mini-contract/`, `sdk/types/`, root configs (`Cargo.toml`, `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`), `crates/mini/src/main.rs` after wave 1 |
| host-core | `crates/mini-store/`, `crates/mini-host/`, `crates/mini/` (until the integrator takes it) |
| capabilities | `crates/mini-caps/` |
| portal-server | `crates/mini-portal/` |
| runtime-mcp | `crates/mini-runtime/`, `crates/mini-mcp/` |
| desktop | `crates/mini-desktop/` |
| shell-frame | `ui/kit/`, `ui/shell/` except `ui/shell/src/pages/` |
| shell-pages | `ui/shell/src/pages/` |
| sdk-apps | `sdk/js/`, `tools/`, `apps/notes/`, `apps/terminal/`, `apps/editor/` |
| portal-app | `apps/portal/` |
| browser-app | `apps/browser/` |
| agent-app | `apps/agent/` |
| canvas-app | `apps/canvas/` (and the shared canvas package, once there is one) |

If you need a change outside your paths (contract types, another crate's API, a doc), **do not edit it**. Append a short entry to `docs/CHANGE_REQUESTS.md` (who, what, why, the exact signature you need) and work around it locally (e.g. a private shim in your own code) until the integrator applies it. Read `docs/CHANGE_REQUESTS.md` before you start; something you need may already be there.

## Build and test

* Rust: always scope commands to your crate: `cargo build -p <crate>`, `cargo test -p <crate>`, `cargo clippy -p <crate>`. Never `--workspace` (other crates may be mid-change). The target dir is shared; if cargo says "Blocking waiting for file lock", just wait.
* Node: `pnpm --filter <package> <script>`. Add dependencies only to your own `package.json` (`pnpm --filter <pkg> add <dep>`), keep them small, and say why in your report.
* Rust dependencies: prefer what is already in `[workspace.dependencies]`. If you must add one, add it to your crate's `Cargo.toml` only (not the root) and justify it in your report. Lightweight matters: binary ≤ 25 MB, idle host RSS ≤ 40 MB.
* No git commands (no commit, no stash, no checkout). The integrator commits.
* Do not delete or rewrite files you do not own.
* When you change an app, raise its version with `node tools/app-version.mjs raise <app> <major|minor|patch> "What changed"`, never by hand in `manifest.json`. That, and the lists many branches add to: `docs/dev/MERGING.md`.

## Quality bar

* This is the product, not a mock. Real storage (SQLite), real processes, real HTTP. Seed/demo data must be created through the same code paths as normal use.
* Follow `docs/CONTRACT.md`, `docs/HOST_API.md`, `docs/PORTAL_API.md` exactly (field names are camelCase in JSON). `crates/mini-contract` and `sdk/types` are the source of truth for shared types.
* UI follows the canvas design: tokens and classes in `ui/kit/src/tokens.css`, icons in `ui/kit/src/icons.ts`. Light and dark. Real `<button>`, `<input>`, `<label>`; `aria-label` on icon buttons; visible focus; reduced motion respected.
* **Simple first.** Every change a person can see follows `docs/dev/SIMPLE_FIRST.md`: one clear primary action, small budgets for toolbars, navs, tabs, menus and settings cards, extra controls behind "More" or "Advanced", plain words instead of codenames or ids, and every moved feature still reachable by search, route and shortcut. Claude Code loads it as the `simple-ui` skill.
* Errors are typed (`MiniError`, codes from the contract) and shown to people in plain words.
* Write tests for what you build (Rust unit/integration tests, vitest for TS logic). Keep them fast.
* Security: never log secrets; validate every input; paths are confined; tokens are random 32-byte, stored hashed where persisted.

## Report

End with a short report: what you built (files), how to run it, tests and results, what is missing or stubbed (be honest), and any change requests you filed.
