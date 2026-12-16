# Everyday Basics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close eleven verified gaps in the basics people install Mini for, each as a finished, tested feature.

**Architecture:** Eleven independent lanes, one per owner path, each built test-first in its own git worktree by its own agent and merged by the integrator into `claude/confident-thompson-8eljkd`. No lane changes the contract crate or another lane's paths, except lane 11's one small Vault action.

**Tech Stack:** Rust (workspace crates, `cargo test -p <crate>`), TypeScript with Preact and vitest (`pnpm --filter <package> test`), SQLite, the Mini SDK.

**Spec:** `docs/superpowers/specs/2026-12-16-everyday-basics-design.md`

## Global Constraints

* Follow `docs/AGENTS.md`, `docs/dev/CONVENTIONS.md` and `docs/dev/SIMPLE_FIRST.md` (load the `simple-ui` skill for anything a person sees). Exception: a lane commits on its own worktree branch.
* Scope every command: `cargo test -p <crate>`, `cargo clippy -p <crate>`, `pnpm --filter <package> test|typecheck`. Never `--workspace`.
* Test first: write the failing test, watch it fail, implement, watch it pass, commit. Follow the package's existing test style (for apps: the pure core and the worker with a fake `ctx`).
* No new dependency unless the lane report justifies it.
* New controls go under "More" unless they are the one clear next step. Plain words; no ids or codenames as labels. Every feature reachable by search/route/shortcut where the app already has those.
* Destructive actions have a way back or ask first. Inputs are validated; paths stay confined. Secrets are never logged.
* New manifest actions follow the app's existing id pattern (`<app>.<noun>.<verb>.v1`) and declare the right side effect so the host asks before destructive ones.
* If something cannot be finished or proven headless, say so in the UI text and in the lane report. Never claim it.

## Review Focus

* A malformed import file (CSV with quotes, commas and newlines inside fields, a byte-order mark, CRLF, an empty file, a 50 MB file): import reports how many rows it took and why it skipped the rest; it never half-writes silently.
* A name clash on copy, move, restore from Trash or duplicate: nothing is overwritten; the new item gets a "name 2" style name or the person is asked.
* Repeats on awkward dates (monthly on the 31st, yearly on 29 February, across a daylight-saving change): the rule is stated in a test and holds.
* Autosave racing an outside change to the same file, or a file that fails to parse for formatting: the person's text is never lost or replaced with something they did not write.
* A wrong current password, a too-weak new one, or an expired session on change-password; an update that fails its check or dies mid-swap: the old state stays intact and the message is plain.

Each line is pinned by a test in the lane that owns it (1, 2, 3, 4: imports and clashes; 4: dates; 5: autosave; 7 and 10: the last line).

---

## Lanes

Every lane runs these steps for each behaviour listed: write the failing test → run it and see it fail → implement → run the package's tests, typecheck (or clippy) → commit. The behaviours below are the test names to write, in the lane's own test style.

### Lane 1: Files (`apps/files/`)

- [ ] "moves a file or folder to Trash and restores it to where it was"; "restoring over an existing name keeps both"; "empties Trash only after asking"
- [ ] "copies, moves and duplicates without overwriting" (clash → "name 2")
- [ ] "sorts by name, date and size, folders first, and remembers the choice"
- [ ] Manifest actions for trash, restore, copy and move, with side effects declared; menu entries inside the Simple-first budgets.

### Lane 2: Notes (`apps/notes/`)

- [ ] "exports a note as Markdown with its title and tags"; "exports a note as a standalone HTML file with text escaped"
- [ ] "imports .md files as notes, title from the first heading or the file name"; "reports files it skipped and why"; "importing the same file twice does not silently duplicate without saying so"
- [ ] Manifest actions `notes.export` / `notes.import` in the app's id style; entries under the note's More menu.

### Lane 3: Vault (`apps/vault/`)

- [ ] "parses Chrome, Firefox, Bitwarden and 1Password CSV exports" (header detection; quoted fields, embedded newlines, BOM, CRLF)
- [ ] "imports logins, skips exact duplicates, and reports taken/skipped counts"; "a row without a password is skipped with a reason"
- [ ] "exports to CSV only after a warning that the file is not encrypted"
- [ ] "marks logins that reuse a password" without showing or logging the password.

### Lane 4: Schedule (`apps/schedule/`)

- [ ] "repeats monthly, yearly and every N days/weeks/months, until an end date or count"; "monthly on the 31st lands on the last day of shorter months"; "yearly on 29 February lands on 28 February in other years"; old `none/daily/weekdays/weekly` values still read
- [ ] "month view shows each day's events and opens a day"; week stays the default
- [ ] "exports events to .ics and reads them back unchanged" (VEVENT, DTSTART/DTEND, RRULE, all-day, line folding, escaping); "imports an .ics file, skips what it cannot read and says so"

### Lane 5: Editor (`apps/editor/`)

- [ ] "autosaves a changed file after a pause when the setting is on"; off by default; "does not autosave over a file that changed on disk since it was opened"; "does not autosave an untitled buffer"
- [ ] "Format document" for JSON, plus any language a formatter already in the dependency tree covers; "leaves the text untouched and says why when the file does not parse"; one undo step.

### Lane 6: Agent (`apps/agent/`)

- [ ] "exports a chat as Markdown: title, date, each turn with who said it, tool calls as short summaries, attachments by name"; reachable from the chat's menu and as an action
- [ ] "Regenerate" on the last answer reruns the same user message with the same attachments and model, and keeps the earlier answer reachable the way Fork does.

### Lane 7: Portal accounts (`crates/mini-portal/`, `ui/shell/src/pages/settings/Accounts*`, `accountsLogic.ts`)

- [ ] `POST /me/password` `{currentPassword, newPassword}`: "wrong current password is refused"; "applies the same strength rule as register"; "signs out every other session and keeps this one"; rate-limited like login. Document it in `docs/PORTAL_API.md`.
- [ ] `POST /me/sessions/revoke-others`: "signs out every other device, keeps this one".
- [ ] Accounts page: "Change password" and "Sign out everywhere else" under More, with ui tests beside `accounts.forgot.ui.test.ts`.

### Lane 8: SDK test host (`sdk/js/`)

- [ ] Public export `@mini/sdk/testing`: `createTestHost(options)` giving an in-memory `storage.kv`, recorded action calls, settable grants and a fake clock, promoted from the private fakes in `sdk/js/test/` and the apps' `fake-ctx.ts`.
- [ ] Tests: "an app worker runs against the test host"; "a call without the grant fails with the same typed error as the real host".
- [ ] A page in `developer/` showing a ten-line app test, and `mini app new` templates left alone (lane 9 owns `crates/mini`).

### Lane 9: CLI (`crates/mini/`)

- [ ] `mini completions bash|zsh|fish` prints a script covering every verb in the help text; a test fails if a help verb is missing from the completions.
- [ ] `mini app test [folder]`: runs `mini app check` and then the app's own test script; exit status reflects both.
- [ ] `mini app sign <file.minipkg> --key FILE` producing a signature `crates/mini-trust` verifies (round-trip test); `mini app publish <file.minipkg> --scope …` posting to the portal routes the Builder already uses (integration test against a real portal on a free port).
- [ ] Follow `docs/design/app-kinds.md` §9.2 and §12; where the doc and the portal API disagree, the API wins and the lane report says so.

### Lane 10: Self-update (`crates/mini-host/src/app_update*`, `crates/mini-desktop/`, About page)

- [ ] A pure, testable swap step: "replaces the installed program with the staged, verified one and keeps the old copy"; "a failed or interrupted swap leaves the old program in place"; "an unverified artifact is never installed"; "rolls back when the new version does not confirm it started".
- [ ] Wire `staged_artifact` to an "Install and restart" button on the About row; per-platform install kinds the swap cannot do safely (for example a Debian package owned by root) say what to do instead.
- [ ] The real relaunch in a window is not provable headless: report it as unverified.

### Lane 11: Browser (`apps/browser/`, one action in `apps/vault/src/worker.ts`, engine print ops)

- [ ] "offers to save a login after a form with a password is submitted on a site with no saved login"; "offers to update when the password differs"; "never offers on a site marked never"; "never offers in a private tab"; the password is not logged or kept after the answer.
- [ ] A Vault action that creates or updates one login, which the host asks about like any write.
- [ ] Print / Save as PDF: a menu entry under More, wired to each engine's print (`crates/mini-desktop` ops for WebKit, CDP `Page.printToPDF` for Chromium); engines that cannot print keep the entry hidden via the existing feature flag.

## Integration

- [ ] Merge each lane branch into `claude/confident-thompson-8eljkd`; resolve conflicts (expected only in `apps/vault/`, lanes 3 and 11).
- [ ] Re-run each touched package's tests and typecheck on the merged branch, `pnpm lint`, and `cargo clippy -p` for touched crates.
- [ ] One review pass over the merged diff against the Review Focus list; fix what it finds.
- [ ] Push.
