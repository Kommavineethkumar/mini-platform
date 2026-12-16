# Everyday basics: the features people install Mini for

Date: 2026-12-16. Status: approved by the owner ("all of them").

## Why

Mini is a platform, so people arrive with expectations set by the tools it replaces: a file manager can delete, a
notes app can export, a password manager can import, a calendar has a month view. A code audit on 2026-12-16 (not the
older parity documents) found these basics missing while much deeper features exist. Each gap is a moment where a
person concludes Mini is not ready for their real work.

## Goals

Close the verified gaps below, each as a finished, tested feature that follows `docs/dev/SIMPLE_FIRST.md`.

## Non-goals

Browser extensions, cross-device sync, Picture-in-Picture, a portal mailer, language servers, git in the Editor.

## Anti-goals

* A crowded screen. New controls go under "More" unless they are the one clear next step.
* Destructive actions with no way back. Delete means Trash with restore; overwrites ask first.
* A feature that claims more than it does. Where a part cannot be finished or verified headless, the UI and the lane
  report say so plainly.

## Approaches

1. **One lane per owner path, in parallel (picked).** Each lane stays inside one app or crate, works test-first with
   that package's own tests, in its own git worktree, and is merged by the integrator. Fits the ownership rules in
   `docs/AGENTS.md` and keeps merges small.
2. **One contract change first, then apps.** For example a manifest-level export/import contract shared by Notes,
   Vault, Schedule and Agent. Tidier in theory, but it serialises all work behind a contract change nobody asked for.
3. **One feature at a time, sequentially.** Safest, far slower, and the lanes do not depend on each other.

## Lanes

| # | Lane | Paths | What a person gets |
| --- | --- | --- | --- |
| 1 | Files | `apps/files/` | Move to Trash with restore, copy, move, duplicate, sort by name/date/size |
| 2 | Notes | `apps/notes/` | Export a note as Markdown or HTML; import `.md` files |
| 3 | Vault | `apps/vault/` | Import logins from a browser, Bitwarden or 1Password CSV; export; a reused-password warning |
| 4 | Schedule | `apps/schedule/` | Month view; monthly, yearly, every-N repeats with an end date; `.ics` import and export |
| 5 | Editor | `apps/editor/` | Autosave (a setting); Format document |
| 6 | Agent | `apps/agent/` | Export a chat as Markdown; Regenerate an answer |
| 7 | Portal accounts | `crates/mini-portal/`, `ui/shell/src/pages/settings/Accounts*` | Change password while signed in; sign out everywhere |
| 8 | SDK test host | `sdk/js/` | A public `@mini/sdk/testing` fake host so app authors can unit-test an app |
| 9 | CLI | `crates/mini/` | `mini completions bash|zsh|fish`; `mini app test`, `sign`, `publish` |
| 10 | Self-update | `crates/mini-host/src/app_update*`, `crates/mini-desktop/`, About page | Install a staged, verified update with a kept rollback copy |
| 11 | Browser | `apps/browser/`, a minimal Vault write in `apps/vault/src/worker.ts`, engine print ops | Offer to save a new or changed password; Print / Save as PDF |

## Constraints

* Ownership, build and quality rules in `docs/AGENTS.md` and `docs/dev/CONVENTIONS.md`, except that each lane commits
  on its own worktree branch (the integrator merges).
* Cargo and pnpm commands are scoped to the lane's crate or package.
* No new dependency unless the lane justifies it; binary and memory budgets hold.
* Errors are typed and shown in plain words. Inputs (CSV, `.ics`, `.md`, paths) are validated; paths stay confined.
* Secrets are never logged. A Vault export asks first and says the file is not encrypted.

## Left to the builder

File formats' fine detail, menu placement inside the budgets, and how much of lanes 10 and 11 can be completed and
proven without a desktop window. Whatever cannot be proven is reported, not claimed.
