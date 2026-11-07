# Portal: maturity research

Date: 2026-11-07. Scope: `apps/portal` (manifest, `src/`, `test/`) and the server crate `crates/mini-portal` (`src/`). Research and documentation only; no code was changed. The API surface is in `docs/PORTAL_API.md`.

Key: P0 blocks daily use or is a correctness hole. P1 is expected by people who use this category. P2 is delight. Size: S up to 2 days, M up to 2 weeks, L over 2 weeks.

Priority rationale: PO1 (OIDC) is the only P0 because an organisation with its own identity provider cannot adopt the portal without it. The audit, policy and review gaps (PO3, PO4, PO6, PO7) are P1 because they decide whether admins can prove who had access and when. The portal works for a single team today, so these are not blockers for a pilot without an external identity provider.

## 1. Current state

### 1.1 What it is

- An admin and approvals console for an organisation's Mini installs: overview, catalog of apps, approvals, audit, members, policies, workspaces, devices, offboarding, and per-app settings.
- Manifest `apps/portal/manifest.json`: views `main` (full-page and pane) and `island` (topbar-island slot, showing pending approvals for admins and the organisation name for everyone else). Action `portal.open.v1`. Capabilities `portal.api` and `notify`.
- Sections are defined in `src/perms.ts` `SECTIONS` (line 34). The sections an approver sees are listed in `APPROVER_SECTIONS` (line 55): `overview`, `catalog`, `approvals` and `audit`. Role text (`ROLE_BLURB`) covers developer and member roles that publish apps and recipes.

### 1.2 Code map (line counts)

| Area | File | Lines | Notes |
| --- | --- | --- | --- |
| App shell | `apps/portal/src/app.tsx` | 180 | Routing between sections |
| Session and badges | `src/session.tsx` | 147 | Badges refresh every 60 s while visible and on focus (lines 103 to 109) |
| Island | `src/Island.tsx` | not counted | Polls every 60 s while visible (line 34) |
| Approvals | `src/sections/Approvals.tsx` | 121 | Allow or deny with a note; high-risk confirm; SLA label |
| SLA | `src/sla.ts` | short | Warns in the last 20 % of the window, at least 5 min (line 23) |
| Audit | `src/sections/Audit.tsx` | 68 | Actor select, debounced action search, range presets, limit 300 |
| Policies | `src/sections/Policies.tsx` | 180 | `diffPolicy` compares published and current; no rollback |
| Members | `src/sections/Members.tsx` | 196 | Search by name or email, role change, invite chips, offboard sheet |
| Catalog | `src/sections/Catalog.tsx` | 263 | App catalog |
| Server routes | `crates/mini-portal/src/http.rs` | 1,028 | 64 `.route(` calls under `/portal/v1` |
| Admin service | `crates/mini-portal/src/service/admin.rs` | 601 | `query_audit` and admin operations |
| Storage | `crates/mini-portal/src/store/sqlite.rs` | 1,328 | SQLite only; `store/mod.rs` (241 lines) is the repository layer |
| Permissions | `crates/mini-portal/src/perm.rs` | 364 | Server-side permission checks |
| Tasks and boards | `src/tasks.rs` (1,154), `src/boardcfg.rs` (891) | | Shared with Teamboard |

### 1.3 Server facts (verified in this pass)

- 64 routes under `/portal/v1` in `http.rs`.
- No OIDC, SCIM, webhook or event-stream code. The only mention of Postgres is a comment in `store/mod.rs` line 1 that says a Postgres backend could implement the transaction trait. No Postgres implementation exists.
- `query_audit` in `service/admin.rs`: limit defaults to 100 and is clamped to 1 to 1000 (line 257). Filters: actor, action, since. No cursor, no export, no target or resource filter. The UI asks for 300 rows.
- A separate internal path at `admin.rs` line 509 reads up to 100,000 audit rows at once. Its purpose was not traced in this pass.
- An organisation layer exists (`service/orgs.rs`, 774 lines), which suggests the server was built for more than one organisation; this pass did not confirm how tenants are isolated.
- Rust tests: about 71 test functions (count from an earlier pass). App tests: about 57.

### 1.4 Client facts

- Approvals: allow or deny with a note, confirm before high-risk approvals, SLA countdown from `expiresAt`.
- Audit: actor select, debounced action search, range presets, up to 300 rows.
- Policies: `diffPolicy` shows what changed against the last published version. There is no way to restore an earlier version.
- Members: role change, invite chips, and an offboarding sheet.
- `SECTIONS` has 17 entries in total (earlier pass count). The Devices, Offboarding and Workspaces sections are among them.

### 1.5 What already works well

- Approvals carry a note with the decision, and high-risk approvals ask for confirmation before they are allowed (`Approvals.tsx`, 121 lines).
- The SLA label is computed from `expiresAt` and warns in the last 20 % of the window, with a floor of 5 minutes, then counts overdue time (`sla.ts`).
- Policy edits are compared with the last published version before they are saved (`diffPolicy`, `Policies.tsx`), so the person sees what will change.
- Audit filters are debounced for the action search and offer range presets, and the list is capped at 300 rows in the UI.
- Badges and the topbar island refresh on a 60 s timer while visible, and badges also refresh on focus and visibility change (`session.tsx` lines 103 to 109).
- The server is split by concern: routes (`http.rs`), service modules (`service/`), a permission module (`perm.rs`) and a repository layer (`store/mod.rs`), with a test suite of about 71 functions (earlier pass count).

## 2. Mature references

| Product | What makes it mature | Source |
| --- | --- | --- |
| 1Password activity log | Filters by date, actor and event type; results are paged; export to CSV; events retained for 365 days; event reporting to a SIEM. | [Activity log](https://support.1password.com/activity-log/) |
| Microsoft Entra access reviews | Scheduled reviews of who still has access, with scopes, recurring cadence (weekly, monthly, quarterly, annual), reviewers chosen as selected people, owners, self or managers, and a required justification. Reviews need the right licence. | [Access reviews overview](https://learn.microsoft.com/entra/id-governance/access-reviews-overview) |
| Okta access reports | Three reports: Group Membership, User Accounts and User App Access. Each answers who has access to what. | [Access reports](https://help.okta.com/oie/en-us/Content/Topics/Reports/access/access-reports.htm) |

What these suggest:

- Admin consoles treat the audit log as a product: filter, page, export, and keep for a stated period.
- Access is reviewed on a schedule, not only when someone asks. Reviewers and their reasons are recorded.
- Reports answer a fixed question ("who has access to this app?") and can be re-run. Mini's Members and Catalog views answer parts of this but not as a report.

## 3. Original Mini and Aside equivalents

| Capability | Original Mini (README "Team portal"; PARITY S3, S6) | Aside (Terms and docs) | Mini today |
| --- | --- | --- | --- |
| Server | Go binary; SQLite or Postgres | Not described | Rust crate; SQLite only |
| Sign-in | OIDC SSO | Terms: org-managed accounts may let admins restrict access and view logs; no detail on SSO | No OIDC code found (grep of `crates/mini-portal`); the sign-in path itself was not traced |
| Provisioning | SCIM 2.0 | Not described | None |
| Audit | Signed audit webhook | Terms mention admins may view logs | Query API and UI; no export; no webhook |
| Roles | Roles with model, budget and tool policy | No detailed role model in the public docs | Approver, developer and member roles; section visibility only |
| Policy changes | Not in the README | Not described | Versioned diff; no rollback |

PARITY S3 and S6 are correct on the points above: no OIDC, no SCIM, no webhook, no Postgres. The Aside column is thin because its public terms do not describe a role or SSO model. Do not read that as Aside lacking those features.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| PO1 | No OIDC sign-in | An organisation with its own identity provider cannot use the portal; this blocks any real rollout | P0 | L | An OIDC test provider signs an admin in; unknown users are rejected; sessions expire and refresh | Portal server auth (`PORTAL_API.md`); no `CONTRACT.md` change |
| PO2 | No SCIM provisioning | Joiners and leavers are typed by hand; offboarding misses people | P1 | L | A SCIM 2.0 test client creates, updates and deactivates a user, and the portal reflects each change within 60 s | Portal server; depends on PO1 |
| PO3 | Audit cannot be exported | Admins cannot hand the log to a reviewer or a SIEM; the 1Password reference exports CSV | P1 | S | "Export CSV" writes every row matching the current filters, up to 100,000 rows, with a header row and the same columns as the UI | `query_audit` cursor or export route (`service/admin.rs`) |
| PO4 | No signed audit webhook or event stream | The original sends signed audit events; without them a SIEM cannot follow the log live | P1 | M | Each new audit row is posted to a configured URL within 60 s, signed with HMAC; a failed post is retried 5 times with back-off | New server route and outbox table; the event stream is not implemented server-side (PARITY) |
| PO5 | Audit filters lack target or resource | "What happened to this app?" needs a filter by target, not only actor and action | P2 | S | A target filter returns only audit rows whose target matches the given id | `query_audit` filter (`service/admin.rs`) |
| PO6 | Policy changes cannot be rolled back | `diffPolicy` shows changes but there is no restore; a bad policy stays until someone fixes it by hand | P1 | S | "Restore this version" makes the chosen published version the current draft, and the change is audited | Portal server (new policy version write) |
| PO7 | No scheduled access review | Access is granted and not re-checked; Entra and Okta both have this | P1 | L | An admin can set a monthly review; each member's access shows as keep or remove, with a reviewer and a note; removals are queued for approval | Portal server; uses `notify` for reminders |
| PO8 | No access report | Admins cannot answer "who has access to this app?" as a report | P1 | M | A report page lists, for a chosen app, every user with access and the date it was granted; it exports as CSV | Portal server query; reuses PO3 export |
| PO9 | Roles lack budget and tool policy | The original sets model, budget and tool limits per role; Mini's roles only control which sections show | P1 | L | A developer role with a monthly token budget of N blocks further model calls once N is reached, and the block is in the audit | Needs budget data for each role; not checked against `CONTRACT.md` in this pass |
| PO10 | Single database backend | Postgres is needed for a hosted deployment; only SQLite exists | P2 | L | The same test suite passes against SQLite and Postgres | `store/mod.rs` `Tx` trait; new `store/postgres` module |
| PO11 | Approval SLA does not escalate | The SLA counts down and goes overdue but nothing else happens | P2 | S | When an approval passes its SLA, the approver gets one `notify` reminder and the island shows an overdue count | `notify` capability in the manifest |

## 5. Quick wins (each under a day)

1. Add a "Restore this version" button in Policies that loads the chosen published JSON into the editor and saves it as a new version (PO6, partial, no server change beyond the existing save).
2. In Audit, show "Showing 300 of more" when the limit is reached, so the cut-off is visible (the server default is 100; the UI asks for 300).
3. Replace the hard-coded 300 in `Audit.tsx` with a shared constant that matches the server clamp of 1 to 1000.
4. Add a "Copy as CSV" button to the Audit table that exports the 300 rows already loaded (PO3, partial, client-side only).
5. Add range presets of 7 and 90 days to Audit, if they are not already in the list.
6. Add unit tests for `sla.ts` at the boundaries: exactly 20 % of the window, and a window shorter than 25 min (where the 5-min floor applies).
7. Document in `PORTAL_API.md` which audit fields are guaranteed (the current doc does not list them).
8. Check `admin.rs` line 509: if the 100,000-row read is only for an internal summary, add a comment and a limit; if it is an export path, link it to PO3.

## 6. Open questions for the owner

1. Who is the portal for: one organisation on its own server, or several organisations on shared hosting? The server already models organisations (`orgs.rs`), which changes the value of PO1 and PO10.
2. Is OIDC needed before any external pilot? If yes, PO1 becomes the first item in the plan.
3. How long is audit kept? The 1Password reference keeps 365 days; Mini does not state a limit.
4. Should a policy change need a second approver (two-person rule), or is the audit trail enough?
5. Are access reviews (PO7) in v1, or after SSO and SCIM?
6. Which SIEM or webhook targets matter first (PO4)? The payload format depends on it.
7. Should roles carry budgets and tool policies (PO9), and who sets them: owners only, or approvers too?
