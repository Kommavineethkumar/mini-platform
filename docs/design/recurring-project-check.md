# Recurring project check with a human owner (Prompt 34)

Status: built (Check-ins app, Portal). This note says what existed before, why the feature lives where it does, how it
behaves, and how each verify case is covered.

## What existed before

Nothing on `main` already did this. The candidates, and what was missing from each:

| Candidate | What it does | What it lacked for Prompt 34 |
| --- | --- | --- |
| `apps/checkin` check-ins and release gates | A person drafts a check-in from their tasks and posts it as a project update by hand | No schedule, no owner, no run ledger, no approval, no "seen" |
| `apps/dashboard` briefing (`src/core/briefing.ts`) | A personal "Today" view assembled when it is opened | Not scheduled, not published to a project, no audience |
| `apps/agent` bot schedules, schedule queue, bot packs | LLM bots with host schedules (IANA zone, missed policy) and an ask-first queue | A bot run is a model turn. Nothing pins a deterministic runbook to one project, binds an approval to its audience, or publishes once per period |
| Recipes routines and Prompt 23 task graphs | Recurring prompts, and human-reviewed task graphs started from a chat | Run on demand or as prompts. No project audience, and no portal publication |
| Portal `task_work`, project updates | Bot task state, check-in storage | No idempotent publication and no view receipts |

The check is built in Check-ins because Check-ins already reads the project board and already publishes project updates.
It reuses the same host pieces that Agent bot schedules use: a durable `schedule` entry (`missed`, `input.scheduledFor`,
CONTRACT § 3.3), the offset re-set at every fire (as `zoneOffsetMinutes` does for bots), a ledger that is idempotent on
the firing (as the schedule queue is), and one durable status per run (as Prompt 23 task graph nodes have).

## Shape

* **Check** (`apps/checkin/src/projectcheck.ts`): the owner, the pinned org/workspace/project, the filters (test labels
  `test`/`qa`, review column `review` or a pending approval, stale after 3 days), the audience (everyone the portal lets
  open the project when it was pinned, from `GET /projects/{p}/check-digests/audience`: org admins, workspace members and
  project members, not only the project's own member list), the schedule (weekday, `HH:MM` and an IANA zone), `active`/`paused` with a reason, and the approval
  (`scopeHash`). It is kept in the app's storage on the owner's host. The delivery target is fixed to `project_update`.
* **Run**: one per ISO week in the check's zone (`period`, e.g. `2026-W48`) with its status, trigger, attempts, duplicate
  wakes, what was gathered, the audience, the digest, the failure (stage, message and whether it is retryable), and the
  publication. Statuses: `running`, `publishing`, `awaiting_approval`, `published`, `failed`, `held_scope`,
  `blocked_access`, `missed`, `skipped_paused`.
* **Provider**: `mockProvider` writes the digest from what was gathered. `mock_down` simulates an outage. A real model
  would sit behind the same `DigestProvider` interface.
* **Portal** (`crates/mini-portal/src/service/check_digests.rs`): `POST /projects/{p}/check-digests` publishes once per
  `(project, checkKey, period)` and needs `WriteTasks`. `/project-updates/{id}/seen` records and reads who opened a
  digest. See docs/PORTAL_API.md under Project management.
* **Worker actions** (`checkin.check.*.v1`): preview, save, pause, run (the host fires it), approve, list and remove.
  Save, resume, remove and approve need the person: `actor.kind === "user"`, or Check-ins' own view
  (`app` / `dev.mini.checkin`, which is what a view's `mini.call` to its own worker carries). An agent or another app is
  refused. Pausing is open to any caller, because it can only stop things. Re-saving keeps the approval only when the
  new scope hash is the same, and never un-pauses the check. **UI**: the Check-ins *Weekly check* tab (`src/CheckPanel.tsx`).

## What the owner can tell

* **When it runs.** The rule ("Every Monday at 09:00 (Europe/Berlin)"), the next run in that zone and in UTC, or "not
  scheduled while paused" with the reason.
* **What was gathered.** Each run lists the overdue test tasks and stale reviews it found and how many tasks it read. The
  preview shows the same before anything is saved, together with the definitions it uses.
* **What failed.** The stage (checking access, gathering, writing the digest, publishing), the message, and whether it
  will be retried. The panel also lists missed weeks, skipped weeks and duplicate wakes.
* **Whether anyone saw it.** "Seen by N: names" from the Portal receipt, "Not seen yet", or "unknown" when the portal could
  not be reached.

## Verify cases

Tests: `apps/checkin/test/projectcheck.test.ts`, `apps/checkin/test/ui.check.test.tsx`,
`apps/checkin/test/worker.test.ts` and `crates/mini-portal/tests/check_digests.rs`.

| Case | Behaviour | Tests |
| --- | --- | --- |
| First publication | The first run is `awaiting_approval` and posts nothing. Only `actor.kind === "user"` may approve, and the approval is bound to `scopeHash` | "the first publication waits for the owner…" |
| Missed window | The host keeps only the newest missed window, for 18 hours. Weeks with no run are written down as `missed` on the next wake and when the owner opens the app, and are never run late. Weeks skipped while paused are `skipped_paused`, and resuming does not catch them up | `missed windows` (3 tests) |
| Duplicate wake | The period is the run's identity. A second wake, or "Run now", for a settled week only counts `duplicateWakes`. Two of the owner's devices publish once, because the portal key holds no device id. A run stuck in `running` for more than 10 minutes may be run again | `duplicate wakes` (3 tests); Portal `a_period_is_published_once_whatever_wakes_it` |
| Time zone / daylight saving | Windows are computed in the IANA zone. A time skipped by spring-forward runs as the clock jumps. A time repeated by fall-back runs once. The host entry is set again for the offset at the next window after every run (whatever its outcome), every save and pause, and every time the owner opens the list. A host that fires at the old offset is still in the same week. Changing the zone mid-week does not run the week again | `time zones and daylight saving` (5 tests) |
| Provider outage | `failed` at stage `provider`, retryable, nothing posted, and the check stays active. A retry publishes once. A portal 5xx while gathering is also a retryable failure, never lost access | `provider outage` (2 tests) |
| Owner's access lost | A 401/403/404 on reading or publishing, or someone else signed in on the device, makes the run `blocked_access`. Nothing is gathered or posted, the check is paused (`owner_access_lost`) and its host entry turned off, and later wakes are `skipped_paused`. Resuming proves the access is back | `loss of the owner's access` (3 tests); Portal `an_owner_who_lost_access_cannot_publish…` |
| Reconnect: no double publish | A lost answer leaves the run `publishing` with the digest it was about to post. The retry posts the same digest, and the portal returns the first update (`created:false`) | "a publication whose answer was lost…" |
| Reconnect: no silent widening | Before publishing, including on resume, the run reads the project's members again. Anyone new makes the run `held_scope` and pauses the check (`scope_widened`) until the owner approves the new audience. An approval for an audience that changed again is refused (`scope_changed`). Fewer readers stay within the approval | "a reconnect after the audience grew…", "an approval for an audience that changed again…", "fewer readers…" |
| Never outside Mini | The only target is a project update. The portal audits `project_check.publish` without the title or body, so a webhook learns only that a digest was published | Portal `a_digest_never_leaves_mini_through_a_webhook`; worker manifest test |
| Project health | A digest never sets the project's `effectiveHealth` or "latest check-in", so an all-clear digest cannot hide a person's off-track check-in | Portal `a_digest_never_sets_the_projects_health_or_latest_check_in` |

Decision for the integrator: an org webhook that takes every audit row (`events: ["*"]`) still receives
`project_check.publish` with ids only. This is the org's audit feed, and it is kept rather than suppressed. The digest's
text never leaves Mini.

## Not done

* The Portal app's project home does not record views yet, so "seen" counts only views in Check-ins (CR P34-1).
* A failed run is retried by the owner (Retry) or by the next wake for that week. No retry timer is scheduled on its own.
* A digest published by hand on the Portal is not linked to the check. Deleting a published digest does not reopen its
  week.
* There is no real model provider, only the mock.
* No live event is sent when a digest is published (`project_check.publish` has no event mapping), so teammates' open
  feeds show it on their next refresh.
* "Run this week now" re-runs a week that was stopped, skipped or missed. A published week, or one that waits for the
  owner, is never re-run.
