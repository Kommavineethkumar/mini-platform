# Everyday Basics, Round 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the next twelve verified gaps in what people expect from Mini as a platform and from its everyday apps.

**Architecture:** As in round 1: independent lanes, one per owner path, each built test-first in its own git worktree and merged by the integrator. The owner asked for rounds to continue without further questions, so each lane makes its own design calls and states them in its report.

**Tech Stack:** Rust (`cargo test -p <crate>`), TypeScript with Preact and vitest (`pnpm --filter <package> test`), SQLite, the Mini SDK.

**Spec:** `docs/superpowers/specs/2026-12-16-everyday-basics-design.md` (same intent, goals, anti-goals and constraints; this plan only adds lanes).

## Global Constraints

Everything in round 1's Global Constraints (`docs/superpowers/plans/2026-12-16-everyday-basics.md`) holds. In addition, learned in round 1:

* CI gates a lane must pass before reporting: `node tools/check-case.mjs` (no two files differing only by letter case), `pnpm lint:style` (no raw px or shadows over the per-file baseline; use tokens from `ui/kit/src/tokens.css`), `pnpm lint:biome` (no rule may rise; if a count falls, run `node tools/lint-ratchet.mjs --update --biome-only` and commit the baseline).
* When an app's shipped code or manifest changes, bump its manifest version (minor for new actions or features) and update any test that pins it; `packages/catalog.json` is rebuilt by the integrator.
* A secret (password, token, key, code) never appears in an action input that the host may show, store or route, in a log, or in an export unless the person asked for exactly that and was warned.
* Any new portal route that changes an account must be unreachable by installed apps through the host's portal proxy (`portal::app_blocked` in `crates/mini-host/src/portal.rs`).
* Text files are decoded as strict UTF-8 and refused in plain words otherwise.

## Review Focus

* A shared or view-only space: a new write feature is hidden or refused there, never half-applied.
* A very large input (a 2 GB zip, a folder tree of 200,000 files, a 10,000-task board): bounded work, a plain message, no freeze.
* A zip with `../` paths, absolute paths, symlinks or a huge expansion ratio: nothing is written outside the chosen folder and expansion is capped.
* Clock and zone edges for anything dated (recurring tasks, time zones, TOTP windows): the rule is stated in a test.
* Lockout: a person who loses their second factor, or an admin reset racing a sign-in, always has a documented way back and never ends up with no working credential.

Each line is pinned by a test in the lane that owns it.

---

## Lanes

Each lane: for every behaviour, write the failing test → see it fail → implement → package tests, typecheck or clippy, and the CI gates above → commit.

### Lane 1: Board (`apps/teamboard/`)

- [ ] "month calendar view shows tasks on their due dates and opens a task"; the current default view stays the default.
- [ ] "a task can repeat daily, weekly, monthly or yearly; completing it creates the next one with the next due date" (monthly on the 31st → last day of shorter months); works on local boards; on portal boards only if no server change is needed, otherwise hidden there and reported.

### Lane 2: Notes (`apps/notes/`)

- [ ] Folders: "a note can live in a folder; folders nest; moving a folder moves its notes; deleting a folder asks and sends its notes to Trash"; existing notes and tags are untouched; search and the sidebar respect folders within the Simple-first budgets.
- [ ] Images: "an image pasted or dropped into a note is kept with the note and shown in preview", with a size cap and a plain message over it; export (Markdown, web page) carries the image or says it could not.

### Lane 3: Files (`apps/files/`)

- [ ] "compresses a selection or folder to a .zip" and "extracts a .zip into a new folder beside it", refusing path traversal, absolute paths, symlinks and over-cap expansion.
- [ ] "previews common images (png, jpg, gif, webp, svg shown safely as an image, never as markup)" with a size cap.

### Lane 4: Browser (`apps/browser/`)

- [ ] Tab search: "finds an open tab by title or address and switches to it", with a shortcut and a palette/search entry.
- [ ] Site permissions page: "lists every site with a remembered answer, and lets the person change or forget each".
- [ ] "Watch this page" under More starts the existing page-watch recipe for the current page, and says honestly when it only runs while Mini is open.

### Lane 5: Portal sign-in safety (`crates/mini-portal/`, `apps/portal/`, shell Accounts page)

- [ ] Two-step sign-in with an authenticator app (TOTP, RFC 6238): enrol with a secret and a confirmation code, one-time recovery codes shown once and stored hashed, sign-in asks for the code, turn off needs the password and a code. Window ±1 step; a code cannot be replayed; attempts share the login failure budget.
- [ ] An org admin can issue a member a one-time reset code (as the operator console does today), audited, never showing a password.
- [ ] A person can sign out one of their own devices from the Accounts page.
- [ ] New routes blocked for apps via `portal::app_blocked`; documented in `docs/PORTAL_API.md`.

### Lane 6: Search everywhere (`crates/mini-contract/`, `sdk/types/`, `ui/shell/src/state/crossSearch.ts`, palette, and manifests of apps not in another lane)

- [ ] A manifest-level search-provider field naming the app's search action and result shape; validated by the contract crate and the manifest schema.
- [ ] The palette reads providers from installed apps' manifests instead of the hard-coded list; the existing six keep working; Reader and Moldable (which already have search actions) are wired; Schedule, Canvas and Editor get a search action where the app's data makes one cheap.
- [ ] Results are bounded per app and a slow or failing provider never blocks the rest.

### Lane 7: Notification history (`ui/shell/src/state/inbox*`, `ui/shell/src/frame/Inbox*`, `crates/mini-host` notify path)

- [ ] "a notification an app sent is kept in the inbox until read or cleared", per-app, bounded, with Clear all; respects per-app notification switches and Do Not Disturb (kept quietly, not shown as a toast).
- [ ] Nothing secret is stored beyond what the notification already showed.

### Lane 8: Watching a whole project folder (`crates/mini-caps/src/fs/watch.rs`, `sdk/js`)

- [ ] `watch` with `recursive: true`: "reports a change in a nested folder"; "follows folders created later"; bounded (entry and depth caps with a plain overflow event); ignores `.git`, `node_modules`, `target` and the Files Trash folder by default; never follows a symlink out of the confined root.
- [ ] SDK typing and docs; the per-app watch limit stays.

### Lane 9: Agent spend overview (`apps/agent/`)

- [ ] "shows tokens and cost by day, by model and by chat for a chosen period", built from the per-run cost data that already exists; reachable from the app's menu and by search; an export of the table as CSV.

### Lane 10: Trusting packages (`crates/mini/`, the install path in `crates/mini-host`, `crates/mini-trust`)

- [ ] Installing a package verifies its signature when it has one: "a tampered signed package is refused"; "a package signed by an unknown key is shown as unverified and asks"; unsigned local packages keep today's behaviour, labelled plainly.
- [ ] `mini update [--check]`: checks for a Mini update through the host API and reports it; installs only where round 1's Install and restart can.

### Lane 11: Schedule time zones (`apps/schedule/`)

- [ ] "an event has a time zone; it shows in the viewer's zone with the original zone named"; existing events read as before.
- [ ] `.ics` export writes a `VTIMEZONE` block for each zone used; import honours `VTIMEZONE`/`TZID`.

### Lane 12: Vault checks and full export (`crates/mini-caps` vault, `crates/mini-host` approval text, `apps/vault/`)

- [ ] A host-side reuse report: "tells Vault which saved logins share a password" without any password leaving the host; the in-memory-only marker from round 1 is replaced.
- [ ] A full export with passwords, performed by the host only after an explicit, per-use approval that says the file is not encrypted; never grantable "always"; never available to agents or other apps.

## Integration

- [ ] Merge each lane; rebuild `packages/catalog.json` (`pnpm build`); run the CI gates, every touched package's tests, `cargo test --workspace --exclude mini-desktop`, `cargo test -p mini-desktop --lib`, clippy.
- [ ] Security review and correctness review of the merged diff; fix what they confirm.
- [ ] Merge to `main`.
