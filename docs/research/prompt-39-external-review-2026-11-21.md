# Prompt 39 — external review in Portal: reconciliation (2026-11-21)

Branch `p39-external-review`, cut from `main` at `021ccfb`.

## What exists on main

* **Team Board tasks** (`crates/mini-portal/src/tasks.rs`): `create_task` puts a task on a workspace or project board. Its default columns are `todo/doing/review/done`, columns can be edited, and the last column means "done". Each change writes one audit row, and that row is the live event (`events.rs` `publish_audit` → `task.*` → the host's `portal.invalidate` → `useLive(["tasks"])`).
* **Inbox** (`apps/portal/src/sections/CollaborationInbox.tsx`): `GET /orgs/{o}/notifications` → `tasks::discussion::inbox`. Rows have the kinds `task | message | task_assigned | task_work`, and each row is re-checked with `ReadTasks` when it is read. When a task is assigned to a teammate, that teammate gets a `task_assigned` row.
* **Webhooks** (`service/webhooks.rs`): these only go *out* (SIEM audit deliveries signed with `crypto::hmac_sha256`). Nothing on main receives signed deliveries yet.
* **No connector or integration code exists.** Grepping for "integration", "external", "connector", "mirror" and "provider" turns up only LLM-gateway providers, OIDC providers, `ureq`'s connector and code comments. Neither design note specifies a connector: `docs/design/systems-performance-mobile-and-integrations.md` § Integration architecture covers PDF.js and Capital, and `portal-collaboration-and-pm.md` has no connector section. So, per the brief, this uses a **local provider simulator** and no live service.
* **Prompt 14** (a teammate review task) is only on the local branch `p14-teammate-review`. `git merge-base --is-ancestor p14-teammate-review main` fails, so that branch is **not on main**. This work does not use it. It builds on the Team Board's own `review` column and on the inbox that is on main.
* **Prompts 21–38 are not on main** (only local branches exist). Nothing here depends on them.

## What is missing

1. A record of a linked external item: where it comes from, which fields are mirrored, and when it was last successfully updated.
2. A way to receive provider deliveries with signature checks, dedup and ordering.
3. A way to read from the provider, and a simulator to test against.
4. UI that shows the source, the link and whether Mini is current.

## Design

**Server model (new module `service/external_review.rs`; three tables added in one idempotent migration, `external_review`):**

* `review_sources`: one per project per provider and scope (`simulator`, `acme/widgets`). It has a signing secret, which is shown once, and a status: `active`, `no_access` (the provider withdrew access) or `disconnected` (someone in Mini switched it off). Only project managers connect or disconnect a source.
* `review_links`: one per external item per source, stored as `UNIQUE(source_id, item_ref)`. It points to the Mini task that holds the review.
  * The mirror (`title, url, state, kind, number, author, updatedAt`) is a closed list of fields. Anything else in a provider payload is dropped, including body, comments, attachments and reviewers.
  * `version` is the provider's monotonic `updatedAt` in ms. `synced_at` is the last successful update. `checked_at` and `check_error` record the last failed attempt.
* `review_deliveries`: `PRIMARY KEY(source_id, delivery_id)`, so the same delivery arriving twice is recorded once and applied once.

**Ownership.** Mirrored fields belong to the provider and Mini only displays them. The task (title, assignee, column, notes, due date, comments) belongs to Mini. A sync **never** changes the task. When an item is merged or closed upstream, Mini shows that, but the reviewer still moves the card themselves.

**Read-only toward the provider.** The provider client only issues `GET`s. Mini never writes to the source.

**Flows.**

* *Link* (`POST /projects/{p}/review-links {sourceId, number, assignee?}`): requires `WriteTasks`.
  1. Fetch the item. The fetch must succeed before anything is created.
  2. Create one task in the `review` column (or the first column if there is none), assigned to the reviewer. The existing `task_assigned` notification brings it to the reviewer's inbox.
  3. Linking the same item again returns the existing link with `created: false`. No second review is created.
* *Delivery* (`POST /portal/v1/review-hooks/{sourceId}`): signed with `X-Mini-Signature: sha256=…`, carrying `X-Mini-Delivery`. Outcomes:
  * a duplicate delivery id → `duplicate`
  * an item that is not linked → `ignored` (items are never created from deliveries)
  * an older `updatedAt` → `older` (the mirror is unchanged)
  * `access.revoked` → the source becomes `no_access`
  * a disconnected source → `410`
* *Refresh* (`POST /review-links/{id}/refresh`): requires `ReadTasks` and pulls the latest state.
  * The provider is unreachable → the mirror and the task stay as they were and `check_error` is recorded. The state is `stale` and shows the last successful update.
  * `403` → `no_access`.
* *Disconnect* (`DELETE /review-sources/{id}`): the tasks and their last mirror stay. The state becomes `disconnected`, and later deliveries are rejected.

**State shown to people:** `current` (last check succeeded), `stale` (the last check failed; shows the last successful update), `no_access`, `disconnected`.

**Provider:** a `ReviewProvider` trait with one implementation, the simulator client. It is enabled only when the portal is started with `MINI_PORTAL_REVIEW_SIMULATOR=<loopback URL>`, or in tests through `PortalState::set_review_simulator`. A URL that is not loopback is refused, so this cannot become a live connector by accident.

**UI:** inbox rows for a linked task carry an `externalReview` summary (source, link, last update, state, which fields are mirrored). The inbox shows it on the row, so there is no second feed.

## Re-checked against main at `60350e26` (2026-11-22), implemented on `p39-external-review-impl`

* **Prompt 14 is now on main** (`d12dafb4`): it is a person's review of what their bot brought back (`review_requested` rows, gone once decided). A linked review uses the persistent `task_assigned` row instead, so it stays in the reviewer's inbox while the review is open. Prompts 21–60 are on main; nothing in them is a connector, so the local simulator stands.
* Built as designed, with these decisions: the table is `review_links.task_id UNIQUE`; the migration is named `p39_external_review` (appended last); the reviewer defaults to the caller (assigning oneself writes no inbox row, so a teammate should be named); reconnecting reuses the source row with a new secret, so re-linking never makes a second review; while a source is `no_access`, item deliveries are not applied, and the next successful refresh restores `active`; a delivery id is recorded only after its signature passes; sync changes publish `task.review_link` so the inbox refreshes live.
* Not built: a standalone simulator server, a connect/link UI in Portal (routes only; the inbox row shows the link, its state and a "Check now" refresh), and project move does not carry links.

