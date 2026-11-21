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
| `fromVersion` / `toVersion` | the version being replaced, and the one being staged. `fromVersion` must be older and published. |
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
any open stage ──rollBack (needs fromVersion)──▶ rolledBack
```

* `promote` is refused (409, `waitingOn` / `failed`) until every pilot workspace has a passing latest check. A failing
  check blocks promotion; nothing else changes for anyone.
* `pause` holds `toVersion` back from the pilot too; `resume` reopens it.
* `stop` ends the rollout without offering `toVersion` to anyone; installed copies are left alone.
* `rollBack` ends it and tells hosts with `toVersion` installed to go back to `fromVersion`.

Staging and stage changes need `Approve` on the org; check reports need `ViewWorkspace` on that pilot workspace.

## Gating

`rollouts::gate` is applied in `packages::catalog_items`, and `rollouts::held_from_user` in
`packages::authorize_download`. Only the newest rollout of each app counts.

* A context in a workspace the rollout is not offered to is shown the newest *other* approved version
  (normally `fromVersion`), and a download of `toVersion` is 404 — so other groups are unaffected.
* Org approvers can always download `toVersion` (they test before promoting).
* Each staged catalog entry carries `rollout: {id, stage, fromVersion, toVersion, pilot, rollBack}`.

Approving the `toVersion` listing while a rollout is in `pilot` does **not** open it to everyone: staging before
approval is the intended order.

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
