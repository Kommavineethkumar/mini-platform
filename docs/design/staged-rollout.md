# Staged rollout (Prompt 29)

An org offers a new version of an app to a few **pilot workspaces** first, and to the rest of the org only after every
pilot workspace has reported that the new version works. Builds on the per-app release lifecycle
(`docs/design/app-distribution.md` §5: channels, probation, rollback) and the Portal catalog. Nothing here is a new
distribution channel: the rollout only decides which version the Portal *catalog* offers to which workspace.

## Model

`Rollout` (`crates/mini-portal/src/model.rs`, table `rollouts`, migration `staged_rollouts`):

| field | meaning |
| --- | --- |
| `subject` | `{kind, id}`. `kind` is `app` today; `kit` is reserved for workspace kits (Prompt 26, not built) and is refused with 400 until a kit artifact exists. |
| `fromVersion` / `toVersion` | the version being replaced, and the one being staged. `fromVersion` is optional; when given it must be older and published. Without it the rollout cannot be rolled back (400), only stopped. |
| `pilotWorkspaces` | workspaces of the org that see `toVersion` during the pilot. |
| `stage` | `pilot` → `broad`; `paused`, `stopped`, `rolledBack`. |
| `checks` | one per pilot workspace: `{workspaceId, ok, note, by, at}`; the latest report counts. |
| `history` | every stage change with who, when and an optional note (also written to the audit log as `rollout.*`). |

One open rollout per app per org (409 otherwise).

## Stages

```
pilot ──promote (all pilot checks ok)──▶ broad
  │  ▲                                     │
pause resume                              stop / rollBack
  ▼  │
paused ──stop──▶ stopped
pilot, paused, broad or stopped ──rollBack (needs fromVersion)──▶ rolledBack
```

* `promote` is refused (409, `error.detail.waitingOn` / `error.detail.failed`) until every pilot workspace has a passing
  latest check. `waitingOn` lists every pilot workspace without a passing latest check; `failed` is the subset whose
  latest report failed. A failing check blocks promotion; nothing else changes for anyone.
* A pilot workspace deleted (or otherwise unable to report) mid-pilot stays in `waitingOn` and keeps promotion blocked.
  Nobody can report for it (404), so the way out is `stop`, then a new rollout with the remaining workspaces.
* `pause` holds `toVersion` back from the pilot too; `resume` reopens it.
* `stop` ends the rollout without offering `toVersion` to anyone; installed copies are left alone.
* `rollBack` ends it and tells hosts with `toVersion` installed to go back to `fromVersion`. It is also accepted after
  `stop`, so a stopped pilot whose hosts already installed `toVersion` can still be sent back.

Staging and stage changes need `Approve` on the org. That means the org owner or admin; an org Approver has it only when
the org's published `publishing` policy sets `approverCanApproveOrg` (default off). Check reports need `WriteTasks` on
that pilot workspace (members and admins of it; viewers and guests are refused).

## Gating

`rollouts::gate` is applied in `packages::catalog_items`, and `rollouts::held_from_user` in
`packages::authorize_download`. Each `(app, toVersion)` pair is decided by the newest rollout that staged it, so a
later rollout of the same app does not release an older held version.

* A context in a workspace the rollout is not offered to is shown the newest *other* approved version
  (normally `fromVersion`), and a download of `toVersion` is 404 — so other groups are unaffected.
* A version whose deciding rollout ended in `stopped` or `rolledBack` stays held from everyone except approvers.
  It is released again only by a later rollout of that same version that reaches `broad`.
* A version with a public listing cannot be staged (409): anyone can fetch it, so no org can hold it back. The
  other way round, a version an org is holding cannot be listed publicly (409) until that rollout reaches `broad`.
* Org approvers can always download `toVersion` (they test before promoting).
* Only pilot workspaces and the people who manage the rollout see a `rollout` key on the catalog entry
  (`{id, stage, fromVersion, toVersion, pilot, rollBack}`). For everyone else the entry looks exactly as it would
  with no rollout at all.

Approving the `toVersion` listing while a rollout is in `pilot` does **not** open it to everyone: staging before
approval is the intended order. If `toVersion` is published by someone who can approve for the org, its org listing is
auto-approved at upload and the version is visible org-wide until a rollout is created; the rollout then pulls it back
from non-pilots. Anyone who fetched it in that window keeps what they installed. To avoid the window, have a
non-approver publish (the listing then waits as pending) or stage it immediately.

## App and workspace state

The Portal never touches an installed copy. A host that sees `rollout.rollBack` (or a version it has that the catalog no
longer offers) uses the existing `mini-host` `updates::rollback`, which restores the previous files, record and grants
and keeps the app's data (`apps.notes` etc.). Workspace settings and other apps are not part of a rollout.

## Not delivered

* **Kits**: Prompt 26 (workspace kits) does not exist, so there is no kit artifact to stage. `RolloutSubjectKind::Kit`
  is the seam; gating and checks are keyed on `subject`, so a kit catalog can plug in by implementing the
  "which version does this context get" lookup for kits.
* **Host automation**: the host does not yet read `rollout.rollBack` and roll back by itself; the rollback path it would
  call (`updates::rollback`) exists and is exercised by `tools/apps-release-pilot.mjs`.
* **UI**: no Portal screen for rollouts; the HTTP API is `POST/GET /orgs/{org}/rollouts`, `GET /rollouts/{id}`,
  `POST /rollouts/{id}/checks`, `POST /rollouts/{id}/{promote|pause|resume|stop|rollback}`.
