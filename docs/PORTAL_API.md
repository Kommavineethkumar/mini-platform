# Portal server (v1)

`mini portal [--data <dir>] [--listen 127.0.0.1:7420] [--public-url https://…] [--seed-demo]` (`--data` defaults to `<profile>/portal`). SQLite (`portal.db`, WAL) + `blobs/` for packages. All SQL stays portable to Postgres: no SQLite-only types, `TEXT` ids, `INTEGER` unix-ms timestamps, `TEXT` JSON columns, explicit indexes, repository layer behind a trait so a Postgres implementation can be added.

Base path `/portal/v1`. Auth: `Authorization: Bearer <portal token>` (from login). Errors as CONTRACT.md § 8. Every mutating call writes an audit row.

## Roles

* Portal: `operator` (first user; approves public listings, manages orgs on hosted servers).
* Org: `owner`, `admin`, `approver`, `developer`, `member`, `guest` (PA4 matrix).
* Workspace: `admin`, `member`. Project: `manager`, `member`.

Effective permissions (subset enforced in v1):

| permission | who |
| --- | --- |
| manage members, invites, roles | org owner/admin (only an owner, or the operator, may grant, change, remove or offboard an owner; the last active owner can never be removed, offboarded or demoted) |
| set a member's manager | org owner/admin (§ Company structure) |
| set a member's title | org owner/admin, or the member themself |
| read the people directory | any active member; guests see names only |
| create workspaces | org owner/admin |
| create projects | workspace admin, org owner/admin |
| approve listing for project | project manager, workspace admin, org owner/admin |
| approve listing for workspace | workspace admin, org owner/admin |
| approve listing for org | org owner/admin (approver role may approve if policy allows) |
| approve public listing | portal operator |
| block a listing | whoever can approve that listing's scope; the block applies to that listing only |
| block a version everywhere | portal operator only (`POST /admin/packages/{id}/versions/{v}/block`) |
| publish (submit) | any member except guest (org policy can restrict to developer+) |
| edit templates, policies | org owner/admin |
| read audit | org owner/admin/approver |

## Response envelopes

Single objects are wrapped under their name and lists under the plural name; there is no bare array. Mutations return the changed object in the same wrapper. Errors are CONTRACT § 8.

| Endpoint | Response |
| --- | --- |
| `GET /health` · `GET /ready` | Unauthenticated process liveness and database write readiness. `/ready` returns `{ok: true}` on success or `503` with `{ok: false}` if the write probe cannot complete within one second. A full database queue returns `429 rate_limited` with `detail.code: "database_busy"` and `Retry-After`. |
| `POST /auth/register` | `{token, user, invite}` (`invite` = the accepted invite result, or null) |
| `POST /auth/login` | `{token, user, device}` |
| `POST /auth/logout`, `DELETE` on workspaces/projects/templates | `{ok: true}` |
| `GET /me` | `{user, orgs:[…]}` (tree as in HOST_API contexts); `GET /me/devices` → `{devices}` |
| `GET /orgs` · `GET/POST/PATCH /orgs/{o}` | `{orgs}` · `{org}` (`{id, slug, name, logoSvg, color, createdAt, createdBy, role}`) |
| `GET /orgs/{o}/members` · `PATCH/DELETE …/members/{u}` · `POST …/offboard` · `POST …/restore` | `{members}` · `{member}` |
| `GET /orgs/{o}/people?q=&cursor=&limit=` | `{people, nextCursor}` (§ Company structure) |
| `GET /orgs/{o}/network` | `{generatedAt, canManage, viewerUserId, people, bots, links}` (§ Company structure) |
| `GET /orgs/{o}/invites` · `POST` · `DELETE …/{id}` | `{invites}` · `{invite, token, url}` · `{invite}` |
| `GET /invites/{token}/preview` (no auth) | `{org, inviter, email, role, message, workspaces, expiresAt, status}` |
| `POST /invites/accept` | `{org, membership, workspaces, installs}` (`installs` = the effective template items) |
| `GET/POST /orgs/{o}/workspaces` · `GET/PATCH /workspaces/{ws}` | `{workspaces}` · `{workspace}` |
| `GET/PUT/POST /workspaces/{ws}/members`, `/projects/{p}/members` · `DELETE …/members/{u}` | `{members}` |
| `GET/POST /workspaces/{ws}/projects` · `GET/PATCH /projects/{p}` | `{projects}` · `{project}` (includes `description`, `status`, `targetDate`, `leadUserId`) |
| `GET /workspaces/{ws}/projects/summary` · `GET /projects/{p}/summary` | `{projects:[ProjectSummary]}` · `{summary: ProjectSummary}` |
| `GET/POST /workspaces/{ws}/milestones`, `/projects/{p}/milestones` · `PATCH/DELETE /milestones/{id}` | `{milestones}` · `{milestone}` · `{ok:true}` |
| `GET/POST /projects/{p}/updates` · `DELETE /project-updates/{id}` | `{updates}` · `{update}` (`POST` returns `201`) · `{ok:true}` |
| `POST /projects/{p}/check-digests` · `GET /projects/{p}/check-digests/audience` · `GET/POST /project-updates/{id}/seen` | `{update, publication, created}` · `{readers}` · `{updateId, count, seen}` · `{recorded}` (Prompt 34) |
| `POST /packages` | `{package, version, listing}` |
| `GET /packages/{id}` · `…/versions` | `{package, publisher, latestVersion, isPublisher}` · `{versions}` |
| `POST /packages/{id}/versions/{v}/listings`, `…/listings/{id}/decide`, `…/withdraw` | `{listing}` |
| `GET /catalog` | `{context:{org, workspace, project}, items}` |
| `GET /listings/pending`, `GET /orgs/{o}/listings` | `{listings}` |
| `GET/POST /orgs/{o}/templates` · `PUT /templates/{id}` | `{templates}` · `{template}` |
| `GET /orgs/{o}/templates/effective` | `{orgId, workspaceId, items}` |
| `GET /orgs/{o}/policies` · `PUT …/{area}` · `POST …/{area}/publish` | `{policies:[{area, published, draft}]}` · `{policy}` |
| `GET /orgs/{o}/policy` | `{orgId, policies}` (published, any member; § Effective policy for members) |
| `GET /orgs/{o}/skills` · `GET …/skills/{name}` · `GET …/skills/{name}/versions` · `POST …/skills` · `DELETE …/skills/{name}` | `{skills}` · `{skill}` · `{versions}` · `{skill}` · `{ok}` (§ Team skills) |
| `GET/POST /workspaces/{ws}/skills` · `GET …/{name}?version=` · `GET …/{name}/versions` · `DELETE …/{name}` (same routes under `/projects/{p}`) | `{skills}` · `{skill}` · `{versions}` · `{ok}` |
| `GET/PUT /orgs/{o}/gateway` · `POST /orgs/{o}/gateway/meter` | `{gateway, usage, canManage}` · `{allowed, spentMicros, remainingMicros}` (§ Model gateway & budgets) |
| `GET/POST /orgs/{o}/bots` · `PATCH/DELETE /orgs/{o}/bots/{id}` | `{bots, canPublish}` · `{bot}` · `{bot}` · `{ok: true}` (§ Shared team bots) |
| `GET/PUT /orgs/{o}/access` · `GET/PUT /orgs/{o}/sso` | `{access, canEdit}` · `{enabled, issuerUrl, ...}` (§ Org access & SSO) |
| `GET /orgs/{o}/audit?actor=&action=&target=&since=&limit=` · `GET /orgs/{o}/audit.csv?...` | `{audit}` · RFC-4180 CSV |
| `GET/POST /orgs/{o}/webhooks` · `PATCH/DELETE …/{id}` · `GET …/{id}/deliveries` · `POST …/{id}/test` | `{webhooks}` · `{webhook}` · `{ok}` · `{deliveries}` · `{delivery, queued}` |
| `GET/POST /orgs/{o}/access-reviews` · `GET /access-reviews/{id}` · `POST …/items/{userId}/decide` · `POST …/close` | `{reviews}` · `{review, items}` |
| `GET /projects/{p}/access` · `POST …/access/preview` · `POST …/access/apply` · `GET /me/access-notices` | `{project, surfaces, people, fingerprint}` · preview · `{preview, verification, fingerprint}` · `{notices}` |
| `GET /orgs/{o}/devices` · `POST …/approve` · `…/revoke` | `{devices}` · `{device}` |
| `GET/POST /orgs/{o}/agent-requests` · `GET /agent-requests/{id}` · `POST …/decide` | `{requests}` · `{request}` |
| `GET /orgs/{o}/overview` | `{orgId, members:{total, active, offboarding, byRole}, invited, devices:{total, byStatus}, pendingApprovals:{listings, agentRequests, total}, listings, activity:[{day, count}]}` |
| `GET /workspaces/{ws}/board` · `GET /projects/{p}/board` | `{board, tasks, people, can}` (§ Team board) |
| `PUT /workspaces/{ws}/board` · `PUT /projects/{p}/board` | `{board}` |
| `POST /workspaces/{ws}/tasks` · `POST /projects/{p}/tasks` · `PATCH /tasks/{id}` · `POST /tasks/{id}/move` | `{task}` |
| `POST /tasks/{id}/dependencies` · `DELETE /tasks/{id}/dependencies/{depId}` · `POST /tasks/{id}/request-approval` · `POST /tasks/{id}/approve` · `POST /tasks/{id}/reject` | `{task}` |
| `GET /tasks/{id}` | `{task, comments}` |
| `DELETE /tasks/{id}` | `{ok: true}` |
| `GET /tasks/{id}/comments` · `POST /tasks/{id}/comments` | `{comments}` · `{comment}` |
| `GET /tasks/{id}/decision` · `POST /tasks/{id}/decision/versions` · `POST /tasks/{id}/decision/versions/{n}/approve\|decline` · `POST /tasks/{id}/decision/reviews` · `GET /tasks/{id}/decisions` · `GET /orgs/{o}/snapshots/{id}/decisions` | `{decision, current, versions, reviewedWork, canSuggest}` · `{version}` · `{version}` · `{review}` · `{decisions}` · `{decisions}` |
| `GET /orgs/{o}/tasks` | `{tasks}` |
| `GET /orgs/{o}/apps` | `{apps}` (§ App configuration) |
| `GET/PUT /orgs/{o}/apps/{appId}/config` · `GET/PUT /workspaces/{ws}/apps/{appId}/config` · `GET/PUT /projects/{p}/apps/{appId}/config` | config object (§ App configuration) |
| `GET/POST /orgs/{o}/board-templates` · `DELETE …/{id}` · `POST …/{id}/apply` | `{templates}` · `{template}` · `{ok}` · apply result (§ Board templates) |
| `GET /orgs/{o}/events?since=&limit=` | `{events:[{seq, ts, action, actorId, workspaceId?, projectId?, targetType?, targetId?, detail}], nextSeq, resync}` or a `text/event-stream` (§ Org events) |
| `GET/POST /orgs/{o}/snapshots` · `GET /snapshots/{id}` · `DELETE /snapshots/{id}` | `{snapshots}` · `{snapshot}` · `{snapshot}` · `{ok: true}` (§ Shared snapshots) |
| `GET/POST /workspaces/{ws}/work-orders` · `GET /work-orders/{id}` · `POST /work-orders/{id}/{step}` | `{sent, received, teams}` · `{order, duplicate}` · `{order}` · `{order, repeated}` (§ Cross-team work orders) |
| `GET/POST /work-orders/{id}/releases` · `GET /boundary-releases/{id}` · `POST /boundary-releases/{id}/{step}` | `{releases}` · `{release}` · `{release}` · `{release, repeated}` (§ Boundary releases) |
| `GET/POST /work-orders/{id}/evidence-grants` · `POST …/evidence-grants/preview` · `GET /evidence-grants/{id}` · `POST /evidence-grants/{id}/read` · `POST /evidence-grants/{id}/revoke` | `{grants}` · `{grant}` · `{preview}` · `{grant}` · `{grant, evidence, modelContext, terms}` · `{grant, repeated}` (§ Evidence grants) |
| `GET /work-orders/{id}/deliverable` · `POST /work-orders/{id}/deliverable/{step}` | `{deliverable}` · `{deliverable, repeated}` (§ Deliverables) |
| `GET/POST /orgs/{o}/release-records` · `GET /orgs/{o}/release-records/{id}[?version=]` · `POST …/{id}/items` · `…/sync` · `…/signoff` · `…/decision` | `{records}` · record view · new version · new version · sign-off · decision (§ Release decision records) |
| `GET /admin/orgs` · `GET /admin/stats` | `{orgs}` · counts object |
| `GET /admin/health` (operator only) | `{generatedAt, overall: "healthy"\|"attention", attention:[id], freshWithinMs, components:[{id, label, affectedWorkflow, status: "healthy"\|"degraded"\|"down"\|"stale"\|"unknown", observedAt, ageMs, detail, nextCheck}]}`; components are `signIn`, `events`, `provider`, `backup`. `stale` = not observed within `freshWithinMs`, or no event stream is open right now (no client connected is normal at night, so `events` reads `stale` with the time the last stream closed, never `down`; `down` is the event hub shut down); `unknown` = never observed (neither is `healthy`). `backup` adds `lastBackupAt`, `policyMaxAgeMs`. Backup health reads `unknown` until `tools/portal-drill/backup.py` has been run against the data directory and has written its report; it never reads `healthy` on no evidence. Signals come from live use: event-stream subscribers, gateway calls to the provider, and the `backup-report.json` the backup tool (`tools/portal-drill/backup.py`) writes beside the database |
| `PUT /admin/health/policy` (operator only) | `{backupMaxAgeHours}` (1 to 8760) → same; audited as `health.policy`. Default 24 h |
| `GET /admin/health/export` (operator only) | the health report plus `{kind: "portal-health-export", redacted: true, portalVersion, note}`; state and times only, no transcript, secret, member or organisation data; never sent anywhere automatically |

The invite `token` and `url` are returned **once**, by `POST /orgs/{o}/invites`; later reads (`GET …/invites`) never include them.

Org join policy (`invite_only`, `domain_auto_join`, `domain_request`) and SSO provider metadata (OIDC/SAML configuration; full OAuth redirect handshake remains external) are managed at `GET/PUT /orgs/{o}/access` (§ Org access & SSO). First-time sign-up without an invite is `POST /auth/register` without `inviteToken` (open on a self-serve portal, refused when `MINI_PORTAL_CLOSED=1`; the first user becomes the operator).

## Data model

```
users(id, email UNIQUE, name, password_hash, is_operator, created_at)
tokens(id, user_id, token_hash UNIQUE, device_id NULL, kind: session|device, created_at, expires_at, last_used_at)
devices(id, user_id, name, os, mini_version, status: pending|approved|revoked, created_at, last_seen_at)
orgs(id, slug UNIQUE, name, logo_svg NULL, color NULL, created_at, created_by)
org_members(org_id, user_id, role, status: active|offboarding|removed, joined_at, title NULL (≤ 80), manager_user_id NULL, PRIMARY KEY(org_id,user_id))
workspaces(id, org_id, slug, name, description (default ''), lead_user_id NULL, created_at, created_by, UNIQUE(org_id, slug))
workspace_members(workspace_id, user_id, role, PRIMARY KEY(workspace_id,user_id))
projects(id, workspace_id, slug, name, description, status: planned|active|at_risk|paused|completed|archived, target_date NULL, lead_user_id NULL, created_at, created_by, UNIQUE(workspace_id, slug))
project_members(project_id, user_id, role, PRIMARY KEY(project_id,user_id))
invites(id, org_id, email, role, workspace_ids_json, project_ids_json (default '[]'), token_hash, message NULL, created_by, created_at, expires_at, accepted_at NULL, revoked_at NULL)
packages(id (app id), name, description, category, icon_svg NULL, publisher_user_id, publisher_org_id NULL, created_at)
package_versions(package_id, version, manifest_json, sha256, size, blob_key, scan_json, created_by, created_at, PRIMARY KEY(package_id, version))
listings(id, package_id, version, scope_kind: user|project|workspace|org|public, scope_id NULL, availability: available|required,
         status: pending|approved|rejected|blocked|withdrawn, requested_by, requested_at, decided_by NULL, decided_at NULL, note NULL)
templates(id, org_id, scope_kind: org|workspace, scope_id, name, items_json [{packageId, version?, required}], updated_by, updated_at)
policies(id, org_id, area: agent|browser|data|models|devices|publishing|dashboard, version, json, published_by, published_at, is_draft)
agent_requests(id, org_id, user_id, summary, detail_json, risk, status, routed_to_role, decided_by, decided_at, note, created_at, expires_at)
audit(id, org_id NULL, actor_user_id NULL, actor_kind: user|agent|system, action, target_kind, target_id, detail_json, at)
task_boards(id, scope_key UNIQUE (workspace id, or project id for a project board), org_id, workspace_id, project_id NULL, columns_json (legacy: since migration 4 the columns live in `app_config`), created_at, updated_at)
tasks(id, board_id, org_id, workspace_id, project_id NULL, title, notes, column_id, position, assignee NULL (an address: user:<id> or bot:<ownerId>/<botId>),
      assignee_label NULL (a bot's name; with no assignee, a free-text agent from before addresses),
      due NULL (YYYY-MM-DD), milestone_id NULL, labels_json, fields_json (custom field values by field id, default '{}'), created_by, via NULL, created_at, updated_at, updated_by)
app_config(id, org_id, app_id, level: org|workspace|project, scope_id (the org, workspace or project id), values_json, updated_by, updated_at,
           UNIQUE(org_id, app_id, level, scope_id))
board_templates(id, org_id, name, description NULL, columns_json, fields_json, card_fields_json, created_by, created_at, UNIQUE(org_id, lower(name)))
task_comments(id, task_id, author_id, via NULL, body, created_at)
milestones(id, org_id, workspace_id, project_id NULL, title, description, due_date NULL, status: open|closed, created_by, created_at, updated_at)
task_dependencies(task_id, depends_on_task_id, created_by, created_at, PRIMARY KEY(task_id, depends_on_task_id))
project_updates(id, project_id, org_id, workspace_id, author_id, health: on_track|at_risk|off_track, title NULL, body, created_at)
```

## Scan

On upload: verify zip structure, manifest schema, path safety, size limits, sha256; flag native code, wide `net.fetch` hosts (`*`), sensitive capabilities (`host.fs` rw, `host.process`, `vault`, `portal.api`). `scan_json = {ok, findings:[{level: info|warn|block, code, message}]}`. `block` findings refuse the upload. A manifest may declare `orgSettings` (§ App configuration); a malformed list is a `block` finding `invalid_org_settings`, a valid one an `info` finding `org_settings`. `orgSettings` is read by the portal from the raw manifest (it is not part of `mini.app/v1` yet; see CHANGE_REQUESTS).

## Endpoints

Auth and me
* `POST /auth/register {email, name, password, inviteToken?}` → `{token, user}` (first user becomes operator)
* `POST /auth/login {email, password, device?:{name, os, miniVersion}}` → `{token, user, device}`
* `POST /auth/logout`, `GET /me` → `{user, orgs:[{id,name,role, workspaces:[{id,name,role, projects:[…]}]}]}`
* `GET /me/devices`

Organisations
* `GET /orgs` (mine), `POST /orgs {name, slug}` (operator or anyone on a self-serve portal; creator = owner; applies default template), `GET/PATCH /orgs/{org}`
* `GET /orgs/{org}/members?q=&role=`, `PATCH /orgs/{org}/members/{user} {role?, title?, managerUserId?}`, `POST /orgs/{org}/members/{user}/offboard {transferTo, at?}`, `DELETE /orgs/{org}/members/{user}`, `POST /orgs/{org}/members/{user}/restore` (§ Restoring a removed member); `GET /orgs/{org}/people` (§ Company structure)
* `GET/POST /orgs/{org}/invites {email, role, workspaceIds, projectIds?, message?, expiresInDays?}`, `DELETE /orgs/{org}/invites/{id}`; `POST /invites/accept {token}` (logged in) → membership + workspace and project memberships + template installs list
* `GET /invites/{token}/preview` (no auth) → org name, inviter, role, workspaces, projects, expiry (PM1 step 1)

Workspaces and projects
* `GET/POST /orgs/{org}/workspaces`, `GET/PATCH/DELETE /workspaces/{ws}` (`PATCH {name?, slug?, description?, leadUserId?}`), `GET/PUT/POST /workspaces/{ws}/members`, `DELETE /workspaces/{ws}/members/{user}`
* `GET/POST /workspaces/{ws}/projects`, `GET/PATCH/DELETE /projects/{p}`, `GET/PUT/POST /projects/{p}/members`, `DELETE /projects/{p}/members/{user}`

## Company structure

docs/design/company-and-federation.md § 1. A workspace is the team; reporting lines live on the person.

* **Title and manager.** `PATCH /orgs/{o}/members/{u}` takes any of `role`, `title` and `managerUserId` (`null` or `""` clears the last two) → `{member}`. A title is at most 80 characters on one line. `role` and `managerUserId` need an org owner or admin; a person may set their own `title`. The manager must be an active member who is not a guest (`400`, `detail.code: "manager_guest"`) and not the person (`400`, `detail.code: "manager_self"`), and the line may not loop: the chain above the proposed manager is walked, and if it reaches the person the request is `400` with `detail.code: "manager_cycle"`, `detail.chain` (the proposed manager first, the person last) and a message such as "Ana reports to Cai through Ben, so Cai cannot report to Ana." Audit `member.update` (`detail: {title, managerUserId, from}`), only when something changed. Members in `GET /orgs/{o}/members` carry `title` and `managerUserId`, except to guests.
* **Restoring a removed member.** `POST /orgs/{org}/members/{user}/restore` (org owner/admin) returns `200 {member}` (the same shape as the members list) and audits `member.restore` once. Removal keeps the person's row (`status: removed`, `offboardAt`, `role`), so for `RESTORE_WINDOW_DAYS` = 30 days after `offboardAt` they can be brought back with their previous role, active, with no `offboardAt` or `transferTo`. Nothing else comes back: workspace and project seats, tokens, devices, reporting line and transferred packages stay as removal left them; the person signs in again and is added to workspaces afresh. Only an owner (or the operator) may restore an owner: `403 "Only an owner can restore an owner."`. Restoring an active member is `200` with no second audit row. A member still `offboarding` gets `409 {code: "not_removed"}`; one removed more than 30 days ago gets `409 {code: "restore_window_passed", restoreUntil}`; an unknown user `404`. `GET /orgs/{org}/members?status=removed` lists the people who can still be restored (inside the window): each member row plus `removedAt`, `restoreUntil` and `daysLeft` (whole days, rounded up). The default list is unchanged.
* **Leaving.** When a manager leaves the org (offboarding completes, removal, an access review), the people who reported to them report to that manager's manager, or to nobody; audit `member.reports` (`detail: {reports, to}`). The person's own line is dropped.
* **People directory.** `GET /orgs/{o}/people?q=&cursor=&limit=` → `{people, nextCursor}`: active members ordered by user id, `limit` 1–500 (default 200), `cursor` the `nextCursor` of the page before (`null` on the last page). Each is `{userId, name, email, role, title, managerUserId, reports, teams:[{workspaceId, name, role, lead}]}`: `reports` counts direct reports, `teams` are the workspaces the caller can see. Any active member may read it; a guest gets `{userId, name}` only, and `q` matches names only (otherwise name, email or title).
* **People network.** `GET /orgs/{o}/network` → `{generatedAt, canManage, viewerUserId, people, bots, links}`, read-only, for any active member; a guest gets `403`. `canManage` is whether the caller may change someone's `managerUserId` (`PATCH …/members/{u}`). `people` are every active member, `{userId, name, email, title, role, managerUserId, teams:[{id, name}], joinedAt}` (`teams` the workspaces the caller can see). `bots` are the registered bots, `{address, name, role, ownerUserId, workspaceId, workspaceName, acceptsFrom, createdAt, work, score, worksOn, badges, recent}`: `work` is `{running, queued, waiting, done7, done30, done90, failed90, lastActiveAt}` (a claim counts as running, `waiting_owner` as waiting); `score` is `{value, trust, tier, level, rank, nextLevelAt, parts:[{label, points}], explain}` — `value` = finished tasks ×2 in the last 7 days, ×1 in 8–30, ×½ in 31–90, plus ½ per task it handed to another bot that got finished, minus 2 per failure in 90 days, floored at 0 and to one decimal; `trust` = round(100·(done90+1)/(done90+failed90+2)); `tier` is `cold` with no activity in 30 days, else `strong` (trust ≥ 90 and done30 ≥ 8), `good` (trust ≥ 75) or `weak`; `level`/`rank` climb Intern 0 · Associate 5 · Specialist 15 · Senior 30 · Lead 60 · Principal 100 · Distinguished 160 (`nextLevelAt` `null` at the top); `parts` lists only the non-zero kinds. `badges` are always all five, `{id, label, earned}`: `first_task`, `ten_done` (in 90 days), `streak_5` (finished something on 5 consecutive days), `team_player` (in a link either way), `clean_week` (≥ 3 done and none failed in 7 days). `worksOn` is the top 4 projects or workspaces of its tasks, `{kind, id, name, count}`; `recent` its last 5 tasks with work, `{taskId, title, state, at}`. `links` are `{id, from, to, kind:"delegates", count90, lastAt, live, state, latest}`, one per pair of registered bots where a task assigned to `to` has a parent assigned to `from`: `live` while any such task is claimed or running, `state` the most active of them (`running` › `queued` › `waiting` › `idle`), `latest` the newest `{taskId, title, state, at}`. Counts and scores cover every task of the org; titles (`latest`, `recent`, `worksOn` names) appear only where the caller can read the task (`latest` is then `null`, the others leave it out). A task's finish time is its `updated_at`, the last move of its work.
* **Teams.** `PATCH /workspaces/{ws}` takes `description` (at most 2000 characters) and `leadUserId` (an active member of the workspace, or `null`), for a workspace admin or an org owner or admin. Workspaces carry `description` and `leadUserId`. A workspace lead who leaves the workspace or the org is cleared, as is a project lead who is taken off the project or can no longer see it (audit `workspace.update` / `project.update` with `detail.leadLeft`).
* **Staffing.** `POST /workspaces/{ws}/members {userId, role}` and `POST /projects/{p}/members {userId, role}` add one person or change their role; `DELETE …/members/{userId}` removes one. Each answers `{members}` with `200`; asking for what is already there changes nothing and writes no audit row (`workspace.members` / `project.members`, `detail: {userId, role, from}`). The same people as for `PUT` may call them (workspace admin or org admin; project manager, workspace admin or org admin). `PUT` still replaces the whole list.
* **Invites.** `projectIds` on `POST /orgs/{o}/invites`: each project must be in this org and in one of the invited workspaces or visible to the inviter (`400` otherwise). Accepting adds the person to each as a project `member` (an existing role is kept). The invite, its preview and the accept answer list them (`projectIds`; `projects:[{id, name, workspaceId}]`).
* **Assigning a report.** See § Team board, assignee.

Packages and catalog
* `POST /packages` — multipart: `file` (.minipkg), `scopeKind`, `scopeId?`, `availability?` → creates package (if new; publisher = caller), version, scan, and a listing with status `approved` for `user` scope, else `pending` (auto-approved if the caller can approve that scope).
* `GET /packages/{id}`, `GET /packages/{id}/versions`, `GET /packages/{id}/versions/{v}/download` → bytes (auth: caller can see a listing of it or is publisher)
* Block semantics: `decide {decision: "block"}` marks **that listing** `blocked` and nothing else. The same version stays listed and downloadable through listings in other scopes (other orgs, public); the blocked scope cannot list it again. Only the portal operator can block a version everywhere (see Operator).
* Package ids are claimed by their first publisher. Nobody else can publish a new version of that id (`409 conflict`) or list its versions elsewhere. A package whose first listing was in an org, workspace or project scope is **org-owned** (`packages.publisher_org_id`): its publisher and any other *active* member of that org with publish rights can publish new versions into scopes of that org (the usual approval routing still applies). A member who left the org (including the original publisher) loses that right; user and public scope releases of an org-owned package stay with the publisher.
* `GET /catalog?org=&workspace=&project=&q=` → approved listings visible in that context (public + org + workspace + project + the caller's own `user` listings), latest approved version per package, with `availability` and `scope`.
* `GET /listings/pending?org=` → listings the caller can decide (PA6, UF8); `POST /listings/{id}/decide {decision: approve|reject|block, note?, availability?}`; `POST /listings/{id}/withdraw` (requester)
* `GET /orgs/{org}/listings?status=`

Templates, policies, audit, devices, agent requests
* `GET/POST /orgs/{org}/templates`, `PUT/DELETE /templates/{id}`; `GET /orgs/{org}/templates/effective?workspace=` → apps to install for a member on join/switch
* `GET /orgs/{org}/policies`, `PUT /orgs/{org}/policies/{area}` (draft), `POST /orgs/{org}/policies/{area}/publish`
* Agent policy impact preview (Prompt 57; admins with `EditPolicies`, `agent` area only; simulation: nothing is dispatched and no policy changes):
  * `POST /orgs/{org}/policies/agent/previews` body `{ teams?, workOrders? }` (both optional; sample fixtures when omitted: `teams: [{id, label, role?, rules:[{action, appliesTo?, decision, routeTo?, slaMinutes?}]}]`, `workOrders: [{id, teamId, state: "queued"|"running", action, input?}]`) → `{ preview: {id, orgId, area, draftHash, draftVersion, baseVersion, createdBy, createdAt, freshness: "fresh"|"draft_changed"|"draft_gone"|"baseline_moved", stale}, report: {teams:[{teamId, label, role, current:[RuleView], proposed:[RuleView]}], queued:[Case], running:[Case], unevaluated:[orderId], counts:{unchanged, becomesBlocked, newlyAllowed, approverChanged}, warnings:[{code, message}]} }`. `Case` = `{orderId, teamId, state, action, change: "unchanged"|"becomes_blocked"|"newly_allowed"|"approver_changed", current, proposed, guidance, freshAuthorizationRequired}`; `current`/`proposed` = `{decision: {kind: "allowed"|"member"|"blocked"|"admin", route_to?, sla_minutes?}, deciding: {source: "org"|"team"|"none", rule}, conflict?}`. 404 when there is no draft; 400 for malformed fixtures.
  * `GET /orgs/{org}/policies/agent/previews/{id}?team=` → the same shape, with `freshness` recomputed now; `team` narrows the report to one team's own rules and orders.
  * `POST /orgs/{org}/policies/agent/previews/{id}/publish` → `{ policy, freshAuthorizationRequired: [{orderId, teamId, state, action, change}] }`. `409 conflict` (`detail.freshness`) when the draft was edited, discarded or the published version moved after the preview; nothing is published. The plain `POST …/{area}/publish` is unchanged.
* `GET /orgs/{org}/audit?actor=&action=&since=&limit=`
* `GET /orgs/{org}/events?since=&limit=` — the live change feed for members (§ Org events); `POST/GET /orgs/{org}/snapshots`, `GET/DELETE /snapshots/{id}` — shared snapshots (§ Shared snapshots)
* `GET /orgs/{org}/devices`, `POST /orgs/{org}/devices/{id}/approve|revoke`. Device status is enforced on every request (see "Device approval" below).
* `POST /orgs/{org}/agent-requests` (from a member's host when policy routes to admins), `GET /orgs/{org}/agent-requests?status=`, `POST /agent-requests/{id}/decide`
* `GET /orgs/{org}/overview` → counts for PA1 (members, invited, devices, pending approvals, listings by status, activity per day)

Operator
* `GET /admin/orgs`, `GET /admin/stats`, `GET /listings/pending?scope=public`
* `POST /admin/packages/{id}/versions/{v}/block {note?}` / `…/unblock` → `{version}` (`blockedAt` set or null). The one way to block a version in every scope at once: it disappears from all catalogs, every download (publisher included) gets `403`, and it cannot be listed again until unblocked. Audit rows `package.block` / `package.unblock`.

## Team board

Shared tasks for a workspace, or for one project of it (the `dev.mini.teamboard` app). A board exists for every workspace and project. Its **columns and custom fields come from the organisation's configuration** (§ App configuration, § Board templates): a fresh organisation gets the **Simple** template (columns **To do, Doing, Review, Done**, ids `todo`, `doing`, `review`, `done`, and one field, Priority). A board nobody has written to is returned with the effective columns and no tasks. Deleting a workspace or project deletes its board, tasks and comments.

| permission | who |
| --- | --- |
| read board, tasks, comments (`GET`) | anyone who can see the workspace or project, **guests included** |
| create, edit, move, comment | org members who are not guests and can see the workspace or project (`403` for guests, `404` when the caller cannot see the workspace or project at all) |
| delete a task | the task's creator, or a workspace admin (org owners and admins count); never a guest |
| change columns and fields | the app configuration rules: org admin for the org default, workspace admin for a workspace, project manager for a project board (§ App configuration) |
| assignee | a person (`user:<id>`) who is an active org member and can create tasks on that board, or a **registered** bot (`bot:<ownerId>/<botId>`, § Bots that take work) whose owner is; a bot is called by its registered name |
| assign a report | a manager who can read the board, and whose org role is not `guest`, may set `assignee` to one of their reports (direct or not) who can read it too, even when one of them may only view it: a `PATCH /tasks/{id}` from a manager without write access may carry `assignee` (and the ignored `assigneeLabel`, or `via`) and nothing else. Reporting lines grant nothing else (§ Company structure) |

Endpoints (base `/portal/v1`, `Authorization: Bearer`):

* `GET /workspaces/{ws}/board` · `GET /projects/{p}/board` → `{board, tasks, people, can}`. Query filters: `assignee` (`me`; `mybots`, the caller's bots; `bots`, any bot and the free-text agents from before addresses; `unassigned`, neither; or an address; `agents` and `agent:<name>` are read for one more release), `column` (column id), `label`, `milestone` (milestone id or `none`), `q` (words in title or notes). `field=<field id or name>:<value>` keeps tasks whose custom field has that value (select: option id or label; person: user id, name or email; checkbox: `yes`/`no`; text: contains; `none` or an empty value: no value); an unknown field or a malformed `field` is `400`. `board` is `{id, orgId, workspace:{id,name}, project:{id,name}|null, workspaceId, projectId, columns:[{id,name}], fields:[Field], cardFields:[fieldId], template, onboarded, sources, createdAt, updatedAt}`, where `columns`, `fields`, `cardFields`, `template` and `onboarded` are the **effective** values and `sources` says where each came from (`default`, `org`, `workspace` or `project`); `tasks` are ordered by column, then `order`; `people` is `[{id, name, email, role}]`, the people tasks can be assigned to; `can` is `{write, delete, columns, force, levels:{org, workspace, project}}` for the caller (`delete` means "may delete any task", i.e. workspace admin; the creator may always delete their own when `write`; `columns` is "may change this board's setup at its own level"; `force` is "may move a task past its unfinished blockers", i.e. `write` and manages the board: org owner/admin, workspace admin, or the project's manager on a project board; `levels` says at which levels the caller may write the board's config).
* `PUT /workspaces/{ws}/board` · `PUT /projects/{p}/board` `{columns:[{id?, name}]}` → `{board}`. Kept for compatibility: it writes the `columns` key of the board's own level (workspace or project) through the app configuration. 1–8 columns, names 1–40 characters and unique; a column with an `id` keeps its tasks (rename or reorder), one without gets a new id. Removing a column that still has tasks is `409 conflict` (`detail.reason: "columns_in_use"`, with the columns and task counts). Writes at the org or workspace level are checked the same way against every board that would use the new columns.
* `POST /workspaces/{ws}/tasks` · `POST /projects/{p}/tasks` `{title, notes?, column?, assignee?, assigneeLabel?, due?, milestoneId?, labels?, fields?, via?, viaApp?}` → `{task}`. `viaApp` (only with `via`) is the id of the app writing, as the caller's host knows it (`dev.mini.capital`): a bot's owner can let that app's tasks start on their own (§ Bots that take work); never an agent's own name for itself. The task goes to the end of `column` (default: the first column). A milestone must belong to the same workspace and either be workspace-wide or belong to this project.
* `GET /tasks/{id}` → `{task, comments}`.
* `PATCH /tasks/{id}` `{title?, notes?, column?, index?, assignee?, assigneeLabel?, due?, milestoneId?, labels?, fields?, force?, via?}` → `{task}`. `via` names the agent or app writing for the caller (as on create): a title or notes it writes are not the caller's own words (see `GET /tasks/{id}/work` `trust`). An absent key is left alone (inside `fields` too: only the fields named change, `null` clears one); `assignee`, `due` and `milestoneId` set to `null` clear them; `column` and `index` move the task (default: end of the column).
* `POST /tasks/{id}/move` `{column, index?, force?}` → `{task}`. `index` is the position inside the target column (clamped); the columns it touches are renumbered 0..n. Moving a blocked task out of the first column returns `409 conflict` with `detail.reason: "blocked_by_dependencies"` and blocker ids/titles. `force: true` (here and on `PATCH /tasks/{id}`) bypasses this gate only for a person who manages the board (`can.force`: org owner/admin, workspace admin, or the project's manager on a project board). Anyone else, and an agent or app writing for someone (`via`), even for a manager, gets the same `409` with the blockers. A blocker that becomes done clears `blocked`, and nothing moves or starts on its own.
* `POST /tasks/{id}/dependencies` `{dependsOnTaskId}` adds a blocker; `DELETE /tasks/{id}/dependencies/{depId}` removes it. Both tasks must be on the same board: the same project, or both workspace-level tasks of the same workspace (else `400 invalid_input`, `detail.reason: "dependency_cross_board"`). The caller needs write access to the task and read access to its blocker. Self-dependencies and cycles return `400 invalid_input` (`detail.reason: "dependency_cycle"` for a cycle); at most 25 dependencies are allowed per task. Deleting either task cascades its dependency rows.
* `DELETE /tasks/{id}` → `{ok: true}`.
* `GET /tasks/{id}/comments` → `{comments}`; `POST /tasks/{id}/comments` `{body, via?, from?}` (1–4000 characters) → `{comment}`. `from` writes it as one of the caller's own bots (`bot:<caller>/<botId>`; anyone else's, or a remote address, is refused); a comment then carries `from` and `fromName` (the bot's registered name, else its id), and its `author` stays the owner, who answers for it.
* `GET /orgs/{o}/tasks?assignee=&column=&label=&q=&milestone=` → `{tasks}`: tasks across every board in the org that the caller can read (the "My tasks" view); each task also has `scope:{workspace:{id,name}, project:{id,name}|null}`, `columnName` and `done` (it sits in its board's last column). Use `milestone=none` for tasks without a milestone.

A task is `{id, boardId, orgId, workspaceId, projectId, title (1–200), notes (≤ 10 000), column, order, assignee, assigneeLabel, due, milestoneId, labels, fields, risk, approvalStatus, approvedBy, approvedAt, blockedBy:[{id,title,done}], blocked, createdBy:{id,name}, via, createdAt, updatedAt, commentCount, work, assignedBy, parentId}`; `work` is a bot task's work or `null`, `assignedBy` who gave it its assignee, `parentId` the task a lead bot split it from (§ Bots that take work). Risk is `low|medium|high`; high-risk tasks start pending. Title, notes or risk edits clear an existing approval. `POST /tasks/{id}/request-approval {note?}` sets `pending`; `POST /tasks/{id}/approve {decision?, note?}` defaults to approved and also accepts `decision:"approve"`; `POST /tasks/{id}/reject {note?}` sets rejected. Decisions are limited to org owner/admin/approver, workspace admin or project manager; guests and regular members/developers are denied. `blocked` is true when a dependency is not in its board's last column; `blockedBy` lists blockers visible to the caller. `assignee` is an address on this portal (`user:<id>` or `bot:<ownerId>/<botId>`, docs/design/company-and-federation.md § Foundation) or `null`; `assigneeLabel` is what to call the assignee (a person's name, a bot's name or else its id, or a free-text agent's name when `assignee` is `null`). In requests `assignee` is an address or `null`; `assigneeLabel` is ignored (a bot goes by its registered name). An unregistered bot is `400` with `detail.code: "bot_not_registered"`. For one more release the objects from before addresses are read too: `{kind:"user", id}` as `user:<id>`, and `{kind:"agent", name}` as a free-text agent (no address, the name as its label). An address on another portal is `400` with `detail.code: "federation_disabled"` (tasks do not federate; § Federation covers mail and direct messages). `due` is a real calendar date `YYYY-MM-DD`; `labels` are up to 8 distinct (case-insensitive) strings of 1–24 characters. `via` is the name of an agent that acted for the person (an agent that creates a task or comment through the person's connection says so); it is shown on the task and recorded in the audit detail, and the actor stays the person.

Assignment: creating a task with an `assignee`, or changing it to another address, writes a `task.assign` audit row (`detail: {title, assignee, assigneeLabel, owner, workspaceId, projectId}`, where `owner` is the user who answers for the address) that the org feed announces as `task.assigned` to whoever can see the task's scope (the assignee always can: they, or the bot's owner, can write on the board, or at least read it when a manager assigned a report). It also leaves a `task_assigned` notification for `owner`, unless `owner` assigned it. Unassigning, a new `assigneeLabel` for the same bot, and a free-text agent announce nothing.

`GET /orgs/{o}/notifications` → `{notifications}`: the caller's latest 100 that they can still read, newest first, each `{id, kind, body, title, sender, workspaceId, projectId, createdAt, readAt}` and by `kind`: `task` (a mention in a task comment: `taskId, commentId`), `message` (a mention in a message: `conversationId, messageId`), `task_assigned` (`taskId, assignee`: the address the task went to, the caller's own or one of their bots; `body` is the task's title) or `task_work` (`taskId, assignee, state`: the bot the caller gave the task to is `done`, `failed` or `waiting_owner`). An assignment and a work change are kept once per task and recipient: a newer one refreshes the row (unread again). `POST /orgs/{o}/notifications/{id}/read` marks one read. Types: `OrgNotification` and `TaskAssignedData` in `sdk/types/tasks.ts`.

Audit (`GET /orgs/{o}/audit`): `task.create`, `task.update` (`detail.fields` lists what changed; a custom field shows as `field:<id>`), `task.assign`, `task.move` (`detail.from`/`to` are column names; also written for a reorder inside a column), `task.delete`, `task.comment` (target kind `task`) and `board.columns` (target kind `board`; written by the legacy `PUT …/board`). Configuration changes write `appconfig.update` and the template actions `board.template.create|delete|apply` (§ App configuration, § Board templates). A request that changes nothing writes no row.

Not implemented: attachments, task history beyond the audit, notifications other than mentions and assignments, and moving a task between boards.

## Project management

Project creation remains `{name, slug?}` compatible and also accepts optional `{description, status, targetDate, leadUserId, health}`. `status` is `planned`, `active`, `at_risk`, `paused`, `completed` or `archived` (default `active`); `health` is `on_track`, `at_risk`, `off_track` or `null`; `targetDate` is a real `YYYY-MM-DD` date; `leadUserId` must identify an active org member who can access the workspace. `PATCH /projects/{p}` accepts these fields alongside `name` and `slug`; `targetDate: null`, `leadUserId: null` and `health: null` clear them. Only the project manager, workspace admin, or org owner/admin may update project metadata.

* `GET /workspaces/{ws}/milestones` · `GET /projects/{p}/milestones` → `{milestones:[{id, workspaceId, projectId, title, description, dueDate, status, createdBy, createdAt, updatedAt, totalTasks, doneTasks}]}`. `doneTasks` counts tasks in the last column of their board.
* `POST /workspaces/{ws}/milestones` · `POST /projects/{p}/milestones` `{title, description?, dueDate?}` creates an open milestone. Workspace admins/org admins manage workspace milestones; project managers, workspace admins and org admins manage project milestones. `PATCH /milestones/{id}` accepts `title`, `description`, `dueDate` (nullable) and `status` (`open|closed`). `DELETE /milestones/{id}` clears task references to `null` in the same transaction before deleting the milestone.
* `GET /projects/{p}/updates?limit=` → `{updates}` (default 50, maximum 200). `POST /projects/{p}/updates` `{health, title?, body, syncProjectHealth?}` → `{update}` with `health` in `on_track|at_risk|off_track`; it synchronizes `projects.health` by default (`syncProjectHealth:false` disables this). Credentials detected in either text field are rejected with `400` and `detail.code: "secret_detected"`. Non-guest project members may post. `DELETE /project-updates/{id}` is allowed to its author, project manager, workspace admin, or org owner/admin.
* **Recurring project check digests (Prompt 34, `service/check_digests.rs`, tests `tests/check_digests.rs`).** `POST /projects/{p}/check-digests {checkKey, period, title?, body, health}` publishes a recurring check's digest as an ordinary project update, **at most once per `(project, checkKey, period)`**: a second call for the same period (a duplicate wake, a retry after a lost answer, the owner's other device) writes nothing and returns the first `{update, publication, created:false}` (`update` is `null` if someone deleted it; the period still counts as published). `checkKey` is 1–120 and `period` 1–32 letters, digits, `.`, `_`, `:` or `-`; unknown fields are refused (`400`), and so are credentials (`detail.code: "secret_detected"`). The caller needs `WriteTasks` on the project at that moment (`403`/`404` otherwise), so an owner who lost access cannot publish. It never changes the project's health, and project summaries skip digests for `effectiveHealth` and `latestUpdate` (a digest is a report, not a person's check-in). `GET /projects/{p}/check-digests/audience` (for callers with `WriteTasks`) → `{readers:[{userId, name}]}`: everyone who can open the project and so read a digest there (active org owners and admins, workspace members and project members who pass `ViewProject`; Portal operators with no role in the org are not listed). It is audited as `project_check.publish` with `{workspaceId, projectId, checkKey, period}` only (no title or body), which has no live-event mapping: an org webhook that takes every audit row learns that a digest was published, never what it said. Check-ins uses `checkKey = "overdue-tests-stale-reviews:<ownerUserId>"` and the ISO week in the owner's zone as `period`.
* **Who saw an update.** `POST /project-updates/{id}/seen` (anyone who can view the project) records the caller's first view → `{recorded}`; the author's own view is not recorded (`{recorded:false, reason:"author"}`), nor a second one. `GET /project-updates/{id}/seen` → `{updateId, count, seen}`: `seen` is `[{userId, name, seenAt}]` for the update's author and project managers, `null` (count only) for other viewers. Check-ins records a view when its feed shows the update; other clients (the Portal app's project home) do not yet (CR P34-1). Tables `p34_check_publications`, `p34_update_views` (migration `p34_project_check_digest`).
* Project summaries return `{effectiveHealth, project:{health, effectiveHealth, …}, lead:{id,name,email}|null, memberCount, tasks:{total,open,done,overdue,blocked,byColumn:[{id,name,count}]}, milestones:{open,closed,nextDue}, latestUpdate:{id,health,title,body,author,createdAt}|null}`. `effectiveHealth` is the project override, otherwise latest check-in health, otherwise `null`. The workspace endpoint returns only projects visible to the caller. Task and dependency rollups scan task/dependency rows in batches, rather than querying once per task.

Project and team mutations write audit rows: `project.update`, `milestone.create|update|delete`, `task.dependency.add|remove`, and `project_update.create|delete`. The event feed emits scoped `project.updated`, `milestone.*`, `task.dependency.*` and `project_update.*` events only to members allowed to view the relevant workspace or project.

### Custom fields

A board's field set is the effective `fields` setting: a list of `Field = {id, name, type, description?, required?, hidden?, options?, default?, min?, max?}`, at most 30. Built-ins stay as they are (title, column/status, assignee, due, labels, notes); a field may not take one of those names, and names are unique per board (case-insensitive). `id` is `[a-z0-9_]` and made from the name when absent; it never changes, so values survive a rename.

| `type` | stored value (`tasks.fields_json[id]`) | accepted on write |
| --- | --- | --- |
| `text` | string ≤ 200 | text |
| `longtext` | string ≤ 10 000 (newlines kept) | text |
| `number` | number | a number or numeric text; checked against `min`/`max` |
| `select` | option id | option id or label (any case) |
| `multiselect` | list of option ids | list, or one value; duplicates dropped |
| `date` | `YYYY-MM-DD` | a real calendar date |
| `person` | user id | user id, email or name of an active member who can work on the board (guests and non-members are refused) |
| `agent` | agent name (1–60) | a name, optionally `agent:<name>` |
| `checkbox` | boolean | `true`/`false` |
| `url` | string ≤ 2000 | `http://` or `https://` only |
| `tags` | up to 12 distinct strings | list, or comma-separated text |

`select` and `multiselect` have 1–50 `options` `{id, label, color}` (`color` is one of `gray red orange yellow green teal blue purple pink`; ids are made from labels when absent; labels are unique). `required` is enforced on create (and when clearing a value), not retroactively, and not for hidden fields; `default` fills an empty value on create.

Writes are **strict** (`400` with the field's name and the allowed options in plain words, and nothing is half-written), reads are **forgiving** and nothing is destroyed: a value that no longer fits the field (a deleted option, a changed type, a hidden or removed field) is simply not returned and stays stored, and shows again if the option, type or field comes back; an edit of another field never touches it. A single select that becomes a multi select reads as a list of one. Keys of `fields` in requests are field ids or names.

## App configuration

Apps may let an organisation decide things. A manifest declares them in `orgSettings`, an array (at most 64) of

```
{key, type: string|text|number|integer|boolean|enum|json, title, description?, options? (enum), default?, min?, max?, maxLength?, levels?: ["org"|"workspace"|"project"]}
```

`levels` limits where a key may be set (default: all three). The Team board declares its own (`template`, `onboarded`, `columns`, `fields`, `cardFields`); the same list is built into the portal, so it works for any installed version. So does the **Dashboard** (`dev.mini.dashboard`): `layout` (`json`, `{"items": [{"widget": "builtin:needs-you", "size": "l"}, {"widget": "app:<appId>:<widgetId>"}, {"widget": "action:<appId>:<actionId>"}]}` (`action:` pins an action that each member runs as themselves), default no items; a malformed item is refused on write with its position) and `layoutMode` (`suggested` = members may change it, `fixed` = they may not). The Dashboard reads the effective values through the host (`GET /api/v1/apps/dashboard/org-config`).

Values are stored per app and level in `app_config`, one row per org, workspace or project. **Effective value = default ← org ← workspace ← project, per key**, and every key reports its level in `sources`. A value is validated against its declaration on every write (type, `min`/`max`, `maxLength`, enum options; a `json` value is at most 64 KB).

* `GET /orgs/{o}/apps` → `{apps:[{appId, name, version, icon, schema, configured:{org, workspaces, projects}}]}`: apps visible to the org that declare settings (the Team board always does). Any member.
* `GET /orgs/{o}/apps/{appId}/config?workspace=&project=` (also `GET /workspaces/{ws}/apps/{appId}/config`, `GET /projects/{p}/apps/{appId}/config`) → `{appId, name, version, orgId, workspaceId, projectId, level, schema, values, sources, layers:{org, workspace, project}, can:{org, workspace, project}}`. `values`/`sources` are the effective ones at that scope; `layers` is what each level stores; `can` is what the caller may write. Anyone who can see the org, workspace or project.
* `PUT` the same paths (without the query) `{values:{key: value | null}}` → the config object. `null` removes the key at that level, so it is inherited again ("reset to inherited"). Keys the app did not declare, or not allowed at the level, are `400`. **Who may write:** org owner/admin for the org level; workspace admin (or org admin) for a workspace; project manager (or workspace/org admin) for a project. Others get `403`. A write that changes nothing writes no audit row.
* Audit `appconfig.update` (target kind `app`): `detail {app, level, scopeId, keys, cleared, workspaceId, projectId}`.
* Deleting a workspace or project deletes its configuration rows.
* The Team board refuses a `columns` change that would leave tasks in a column the board no longer has (`409`, `detail.reason: "columns_in_use"`); every board that would inherit the value is checked.

## Board templates

A template is `{id, name, description, builtin, columns, fields, cardFields}`. Four ship with the portal, as data (`board_templates.json`): **Simple** (Priority), **Software team** (Type, Priority, Story points, Sprint, Component; Backlog → Done), **Support desk** (Priority, Customer, Channel, SLA due; New → Resolved) and **Marketing** (Channel, Campaign, Publish date, Owner; Ideas → Published). A new organisation uses Simple until an admin chooses; `board.onboarded` is `false` until a template is applied (or kept) and drives the one-time "Choose a template for your boards" card in the Team board and in Portal › App settings.

* `GET /orgs/{o}/board-templates` → `{templates}`: shipped ones first, then the org's own. Any member.
* `POST /orgs/{o}/board-templates` `{name, description?, workspaceId?, projectId?}` → `{template}`: saves that board's *effective* setup as an organisation template (default: the org default). Org owner/admin. Names are unique (case-insensitive, shipped names included, `409`); at most 50.
* `DELETE /orgs/{o}/board-templates/{id}` → `{ok}`: custom ones only (`403` for shipped). Boards that used it keep their setup.
* `POST /orgs/{o}/board-templates/{id}/apply` `{level: "org"|"workspace"|"project", workspaceId?, projectId?, moveTasks?, resetBelow?, dryRun?}` → `{applied:{template, level, scopeId}, moves, overridesCleared, config}`. It writes `template`, `columns`, `fields`, `cardFields` and `onboarded: true` at that level, with the permission of that level (org admin / workspace admin / project manager). If tasks would be left in columns the template does not have, it is `409` (`detail.boards:[{board, column, tasks, firstColumn}]`) unless `moveTasks: true`, which moves them to the new first column in order. `resetBelow` clears the setup of workspaces and projects below the level so they follow it (otherwise boards with their own setup keep it). `dryRun` returns `{dryRun: true, moves, boards}` and changes nothing. Existing tasks keep their field values.
* Audit: `board.template.create`, `board.template.delete`, `board.template.apply` (`detail {template, level, scopeId, tasksMoved, overridesCleared}`).

Migration 4 gives every existing board its current columns as a stored `columns` value at its own level, so applying an org default later never changes a board that already had its own columns.

## Team skills (Wave 7, PAR6)

Instructions an organisation shares with its members' agents (CONTRACT § 3.9). Org level only. A skill is `{name, description, body}`; each publish adds a **version** (1, 2, 3 …) and the latest non-retracted one is what members get. `name` is lower case letters, digits, `-` `_` (1 to 64, starts with a letter or digit), `description` one line of up to 300 characters, `body` the Markdown instructions (1 byte to 64 KB, UTF-8, no NUL). At most 100 skills per org.

| permission | who |
| --- | --- |
| list and read | any active org member, guests included |
| publish a new version | org owner, admin, or developer |
| retract | org owner or admin |

* `GET /orgs/{o}/skills` → `{skills: [{name, description, version, bytes, body, publishedBy:{id,name}, publishedAt}]}`: the latest version of each live skill, name order.
* `GET /orgs/{o}/skills/{name}?version=` → `{skill}` (same shape; default latest; a retracted skill is `404`).
* `GET /orgs/{o}/skills/{name}/versions` → `{versions: [{version, description, bytes, publishedBy, publishedAt}]}`, newest first (org owner/admin/developer).
* `POST /orgs/{o}/skills {name, description?, body}` → `{skill}` with `version` = previous + 1 (first publish: 1). An identical body and description to the latest version is a no-op returning that version (no new row, no audit row). `400` for an invalid name, body or description; `403` for a member or guest.
* `DELETE /orgs/{o}/skills/{name}` → `{ok: true}`: retracts every version; publishing the name again starts again at the next version number.
* Audit: `skill.publish` (`detail {name, version, bytes}`) and `skill.retract` (target kind `skill`).

Table: `skills(org_id, name, version, description, body, created_by, created_at, retracted_at NULL, PRIMARY KEY(org_id, name, version))`.

Workspace and project scopes use `GET/POST /workspaces/{ws}/skills`, `GET …/skills/{name}?version=`, `GET …/skills/{name}/versions`, and `DELETE /workspaces/{ws}/skills/{name}`, with matching `/projects/{p}/skills` routes. Members may read; workspace admins or project managers may publish/retract (org owner/admin also allowed). `GET /orgs/{o}/skills?workspace={ws}&project={p}` merges org, workspace and project skills, with the closer scope replacing a same-name skill and `scopeKind`/`scopeId` on each result. The legacy org-only response shape is unchanged. Scoped publish/retract changes write the same skill audit actions and route `skill.published` / `skill.retracted` events to the workspace or project audience.

## Effective policy for members (Wave 7, PAR4)

`GET /orgs/{o}/policies` lists every area with its published row and its draft (the Portal app's editor). Hosts need only what is **published**, in one object:

* `GET /orgs/{o}/policy` → `{orgId, policies: {<area>: {version, publishedAt, publishedBy, json}}}`: only areas with a published row. Any active member (guests included). Areas: `agent`, `browser`, `data`, `models`, `devices`, `publishing` and `dashboard` (`startPage`, `inlineApprovals`; stored like the others).

The host caches this per org and enforces what it can (CONTRACT § 4 "Org policy").

## Device approval

A token created by `POST /auth/login` with a `device` is bound to that device. With the devices policy `approval` published, a new device is registered by `approval`: `auto` (default) approves it at once, `manual` leaves it `pending`, `if_compliant` approves it when the Mini's version meets `devices.minVersion` (no minimum: approved) and leaves it `pending` otherwise. The old `requireApproval: true` means `manual` and is rewritten to `approval` by migration 6; when both are stored, `approval` wins. Enforcement is in authentication, on every request:

| device status | what its token can do |
| --- | --- |
| `approved` | everything its user can |
| `pending` | only `GET /me`, `GET /me/devices` and `POST /auth/logout`. Anything else: `403` `{error: {code: "forbidden", detail: {code: "device_pending", reason: "device_pending", deviceId}}}` |
| `revoked` | `401 unauthenticated` (revoking also deletes the device's tokens) |

An administrator approving the device (`POST /orgs/{org}/devices/{id}/approve`) unlocks tokens it already holds, with no new sign-in. A pending device cannot approve devices, its own included. Tokens without a device (plain `session` tokens, as the Portal web app uses) are not device-bound and are not affected.

## Org events (live sync)

`GET /orgs/{org}/events?since=<seq>&limit=<n>` is the org's change feed. Hosts read it to keep the Team Board, the Portal app, the Dashboard and the shell's caches live without re-reading everything. It is **not** the audit log: `GET /orgs/{o}/audit` is the admin record (owner/admin/approver, free-form filters); this feed is for every member and carries only what that member may see.

Every entry has a `seq`: a number that grows by one for each change in the org, never reused. A host keeps the highest `seq` it has handled per `(account, org)` and asks for what came after it.

### JSON poll (default)

```
GET /portal/v1/orgs/org_1/events?since=41&limit=100
Authorization: Bearer <token>

200 {
  "events": [
    { "seq": 42, "ts": 1767225600000, "action": "task.move", "actorId": "usr_ada",
      "workspaceId": "ws_e", "projectId": "prj_1", "targetType": "task", "targetId": "tsk_9",
      "detail": { "title": "Ship 1.4", "from": "Doing", "to": "Done" } }
  ],
  "nextSeq": 42,
  "resync": false
}
```

| Field | Meaning |
| --- | --- |
| `seq` | Position in the org's feed. Events come in ascending `seq`. A host ignores any `seq` at or below its cursor (a repeat is harmless). |
| `ts` | When it happened, unix ms. |
| `action` | The same names as the audit log: `task.create\|update\|move\|delete\|comment`, `board.columns`, `snapshot.create\|delete`, `member.role\|remove\|offboard\|restore`, `invite.create\|revoke\|accept`, `workspace.*`, `project.*`, `org.update`, `package.upload\|block\|unblock`, `listing.*`, `template.*`, `appconfig.update`, `skill.publish\|retract`, `policy.publish`. A host treats an unknown action as "something happened" and still shows it. |
| `actorId` | The user who did it (an agent that acted for a person is still the person; `detail.via` names the agent). |
| `workspaceId`, `projectId` | Where it happened, when it happened somewhere. |
| `targetType`, `targetId` | What it happened to (`task`, `snapshot`, `user`, `package`, ...). |
| `detail` | Small object, at most 8 KB serialised (a host replaces a bigger one with `{"truncated": true}`). Never a secret, a password, a token or the body of a snapshot. |
| `nextSeq` | Where to continue: the `seq` of the last event returned, or the head of the feed when none were. A host stores it as its cursor. |
| `resync` | `true`: the portal **cannot** give the events between `since` and its head (the log was pruned, the portal was restored from a backup, or `since` is ahead of the head). `events` is empty and `nextSeq` is the head. See below. |

* **`since` omitted** — "start from now": `events` is empty and `nextSeq` is the head. A host that has never polled an org asks this way, so history is never replayed as if it were new.
* **`limit`** — 1–200, default 100. A full page means there may be more: ask again with `since=nextSeq`.
* **Order and gaps** — `seq` has no gaps *for a member who can see everything*. A member who may not see an event (below) sees a gap in `seq`; that is not an error and `nextSeq` still moves past it.

### Server-sent events

With `Accept: text/event-stream` the same feed is a stream: one `event: org` frame per entry, `id:` = its `seq`, `data:` = the JSON entry above. `since` may also come from the `Last-Event-ID` header on a reconnect. The stream opens with an `event: ready` frame (`data: {orgId, head, epoch, resync}`). When the portal cannot replay from there it sends one `event: resync` frame (`data: {"head": <head>, "reason": "cursor"|"lagged", "epoch": <epoch>}`) and then continues from the head. `epoch` identifies the portal's current feed. It changes whenever the portal starts (`seq` restarts with it), so a cold restore always changes it. A comment frame (`: keep-alive`) is sent about every 25 seconds. The stream ends when the token is revoked or the member loses the org.

### Who sees which event (RBAC, per event)

The portal filters **each event** for the asking member, at read time, with the same rules as the matching read endpoint:

| Events about | Visible to |
| --- | --- |
| `task.*`, `board.*` | members who can read that board: the workspace's or the project's members (and org owners/admins) |
| `snapshot.*` | members the snapshot is shared with (§ Shared snapshots) and its author; org owners/admins see the metadata of all |
| `member.*`, `invite.*` | org owners/admins; the person it is about (`targetId`) sees their own `member.role` / `member.remove` |
| `workspace.*`, `project.*` | members of that workspace/project, org owners/admins |
| `package.*`, `listing.*`, `template.*`, `appconfig.*` | every member for what is visible in their catalog; approvers for pending ones |
| `skill.*`, `policy.*` | every member (the same as `GET /orgs/{o}/skills` and `…/policy`) |
| `device.*`, `agent_request.*`, `auth.*` | never in this feed (admin audit only) |

A member removed from the org gets `403` on the next request. A host that loses access to a workspace sees a `workspace.members` or `member.role` event and re-reads `GET /me`.

### What the host does with it

The host (`mini-host`) opens an authenticated SSE stream for each connected org and resumes it with `Last-Event-ID: <cursor>`. It parses `ready`, domain event frames (such as `task.created`) and `resync` frames as they arrive, stores each handled cursor and reconnects with bounded exponential backoff and jitter. If SSE is rejected (for example, `406` or a response without `text/event-stream`), it falls back to the JSON feed every 5 seconds and retries SSE periodically. On the first connection it establishes a head cursor without replaying old history.

For each new event, the host:

1. Emits `portal.event` `{account, orgId, seq, ts, action, actorId, workspaceId?, projectId?, targetType?, targetId?, detail, mine}` (`mine`: the actor is the signed-in person).
2. Emits `portal.invalidate` `{account, orgId, scopes, workspaceIds, projectIds, seq}` for each new event. `scopes` is a subset of `tasks`, `snapshots`, `members`, `catalog`, `tree`, `policy`; screens re-fetch what they show for those scopes. `catalog` also emits `catalog.changed`; `tree` (membership, workspaces, projects, org) re-reads `GET /me` first and emits `contexts.changed`.
3. Stores each handled cursor; a `resync` may move it to the current head.
4. On `resync` or an epoch change, the host re-reads `/me` and org data before moving the cursor; it then emits `portal.resync` `{account, orgId, seq, restored}` and invalidates every scope. `restored: true` means the portal's epoch differs from the one this host saved, so the portal may have lost writes it had already acknowledged (§ Restore and resend). If that refresh fails, it reconnects with the old cursor and retries.
5. On `429` it emits `portal.rate_limited` `{account, orgId, retryAfterMs}` and waits. An unreachable portal marks the account `offline` (the cached tree keeps working) and is retried with bounded backoff and jitter. A portal that answers `404` or rejects SSE uses JSON polling and is asked about SSE again after ten minutes.

`portal.event`, `portal.invalidate`, `portal.resync` and `portal.rate_limited` go to the shell over the host's event stream, and to the installed first-party apps that follow the org (Team Board `dev.mini.teamboard`, Portal `dev.mini.portal`, Dashboard `dev.mini.dashboard`) as a copy tagged with that app's id, because an app token only receives events tagged with its own id. The shell, which sees every event, should use the copy that has no `app_id`. They are **not** on the third-party event allowlist (`mini_contract::events_allowlist`), because they say who did what in a team. `portal.resync` carries no team data, so every enabled app gets a tagged copy: any app may hold a shared collab room.

### Restore and resend

After a cold restore, the portal no longer has anything written after the backup, even writes it had acknowledged. The hosts that made those writes recover what they can:

* **What the portal returns.** Every collab op receipt in `applied` carries `at`, the portal's clock when it applied the op: `{i, seq, at}`. Every row of a room document (`entries` and `arrangement`) carries the `at` of its last write.
* **What a host keeps.** Each open team room keeps its own acknowledged writes (the op as applied plus the receipt's `at`) in the host's workspace kv, next to its send queue. It keeps the latest write per key, at most 200 writes and 7 days per room (`RESEND_WINDOW`). Personal (local-only) rooms keep nothing, so nothing private is ever re-sent.
* **What it re-sends.** On `portal.resync` with `restored: true`, each open room reloads the document and compares every kept write with the restored row. If the row is missing, or its `at` is older than the kept receipt's `at`, the write was lost and goes out again. Nothing is re-sent when the row is the same age or newer: either the backup already held the write, or someone wrote after the restore. The `at` values all come from the portal's clock, so host clocks don't matter.
* **No duplicates, no silent overwrite.** A re-sent `set` or `del` is compare-and-set against the restored row (`ifSeq` = its `seq`, or `0` when there is none). If the row changed in between, the portal answers `conflict` and the room raises a conflict for the person to redo, and the newer value stays. Each write lands at most once. When the restore made no difference (a plain restart), no rows are older and nothing is sent.
* **Still lost.** Task, comment, invite and other REST writes made after the backup (they are never queued or kept). Room messages. Room writes older than the window or beyond its 200 writes. Writes from a host whose profile was lost. Writes in a room that no app had open when the host saw the restore (the trigger is the live `portal.resync`; an offline host sees it when it reconnects). Arrangement (order) writes go out without compare-and-set, so the last mover wins, as it does for live arrangement writes.

## Release decision records

Two teams (workspaces) of one organisation bring accepted deliverables, check results, explicit risks and evidence links into one read-only record. Recording a decision ships and deploys nothing.

* `POST /orgs/{o}/release-records` `{title, workspaceIds: [a, b]}` opens a record; `POST …/{id}/items` `{baseVersion, items}` replaces the caller's team's items as a new version (stale `baseVersion` → `409 stale_version`; a team cannot touch the other team's items).
* Only an accepted deliverable can enter a record; evidence links must point at a live snapshot of the organisation.
* `GET …/{id}[?version=]` returns `{readOnly, record, selected, needsSync, versions, actions, viewer}`. Each item carries `currentStatus` and `changedSinceVersion`, so a revoked or expired evidence link stays visible. `POST …/{id}/sync` records such changes as a new version.
* `POST …/{id}/signoff` `{version, contentHash, note}` and `POST …/{id}/decision` `{version, contentHash, choice: proceed|hold, reason}` are for a team's lead only and must quote the version and hash they saw (`409 version_mismatch` otherwise). A decision needs a sign-off first. A new version needs fresh sign-off; earlier versions and their actions are never rewritten.
* When both leads have decided on the same version the record freezes (`outcome`: `proceed`, `hold` or `split`) and later writes fail with `409 record_frozen`.
* People outside both teams who are not org admins get `404`; a plain member of a team can read but not act. Leads of unrelated teams cannot read the record.

## Shared snapshots

A snapshot is a read-only picture of something a member chose to share with the org (a board view, an agent run's result, a dashboard) so a teammate can open exactly what they saw, without access to the source.

* `POST /orgs/{org}/snapshots {kind, title, body, share?: {workspaceId?, projectId?, members?: [userId]}, expiresAt?}` → `{snapshot}` (`201`). (Kind `document` is a document-review revision, § Document reviews; project search does not list it.)
  * `kind`: `board` \| `run` \| `note` \| `dashboard`. `title`: 1–120 characters. `body`: JSON, at most **256 KB** serialised; anything bigger is `400 invalid_input`.
  * `share` narrows who can open it. Omitted: every member of the org. Otherwise the union of the listed workspace's/project's members and the listed users, plus the author.
  * **Secrets are refused, not stripped silently.** The portal scans `title` and every string in `body` for credentials (private keys, `Bearer` tokens, API keys with a known prefix, `password=` pairs, vault item values). A hit is `400 invalid_input` with `detail: {reason: "secret_detected", paths: ["body.env.API_KEY"]}`; nothing is stored. Hosts redact before sending (`mini_contract::redaction`), so this is the second line of defence; a host that gets the `400` shows which fields to remove.
* `GET /orgs/{org}/snapshots?kind=&workspace=&project=&mine=1&limit=&before=` → `{snapshots}`: metadata only (`id, kind, title, authorId, authorName, workspaceId?, projectId?, size, createdAt, expiresAt?`), newest first, only those the caller may open. `limit` 1–100, default 50.
* `GET /snapshots/{id}` → `{snapshot}` with `body`. `404` when it does not exist **or** the caller may not open it (the portal never says which). An expired snapshot is `404`.
* `DELETE /snapshots/{id}` → `{ok: true}`. The author, a workspace/project admin of where it is shared, or an org owner/admin. Everyone else who can see it gets `403`.
* Audit and feed: `snapshot.create` and `snapshot.delete` (target kind `snapshot`; `detail`: `{kind, title, size}`, never the body).
* `POST /orgs/{org}/snapshots/{id}/pin {pinned: bool}` → `{snapshot, changed}`. Pins a live **project** snapshot to that project's home (Prompt 21) or takes the pin off. Allowed for the person who shared it or a project manager (`ManageProject`); other people who can see it get `403`, everyone else `404`. A snapshot not shared to a project is `400`. At most **5** pins per project: a sixth is `409 conflict` until one is removed. Revoked or expired snapshots stop counting and cannot be pinned again. Snapshot metadata carries `pinnedAt` (`null` when not pinned; absent on portals older than Prompt 21, which a client reads as "this portal has no pins"). Audited as `snapshot.pin` / `snapshot.unpin`; the feed sends `snapshot.pinned {pinned, title, kind}` to the project only, and hosts refresh the `snapshots` scope.

### Search this project (Prompt 24)

`GET /projects/{p}/search?q=` → `{project: {id, name, workspaceId, workspaceName}, query, results: [Result], total, truncated}` answers what the caller can find in **one** project: task titles on its board, published notes, and shared Browser research packets. It reads the live records each time (there is no team index and nothing is copied), and it is kept separate from workspace-wide search.

* The caller needs `ViewProject` on `p`, checked on every call. Otherwise it is `404` (the project's existence stays hidden), so a newly revoked membership stops results immediately. Task titles also need `ReadTasks`. Task notes are never returned.
* Notes and packets are the project's live, `org`-visibility snapshots of kind `note` and `report`. Research packets are `report`s whose body has `type: "research-packet"`. `link` snapshots, workspace-only snapshots and other projects' snapshots never appear, even for their author or an org admin.
* `q`: at most 200 characters, case-insensitive substring. It is matched on the task title, the note's title and text, and the packet's title, page titles, URLs and notes. An empty `q` lists everything shared in the project. Newest first, at most 100 results.
* `Result`: `{source: "task"|"note"|"packet", id, title, snippet, updatedAt, createdBy?, revision?, historical, supersededBy?, projectId, projectName}`.
* **Current vs historical.** Snapshots never change, so a revision is a new snapshot. Within the project, snapshots of one source with the same base title form a chain (a packet's ` (vN)` suffix is ignored). The newest one, or the one with the highest packet `revision`, is current. Every older one has `historical: true` and `supersededBy` set to the current one's id. Revoking or expiring the current one makes the previous one current again.
* Opening a result goes through the normal checks (`GET /snapshots/{id}`, `GET /tasks/{id}`). A result that was revoked, expired or deleted, or that is no longer visible, is `404` there.

Published `data` policies may set `defaultSnapshotRetentionDays` and `maxSnapshotRetentionDays` to positive integers. When expiry is omitted, the default is applied (or the existing 30-day default if unset), capped at the configured maximum. Explicit `expiresAt` or `expiresInSec` beyond the maximum returns `400 invalid_input`.

## Decision records (Prompt 38)

A decision is an ordinary task labelled `Decision` (case-insensitive; the Team Board's decision template is unchanged). Its versions are append-only rows beside it (`crates/mini-portal/src/service/decisions.rs`), so the past is never edited: a new version supersedes the old one.

* Who may do what: anyone who can read the decision task (`ReadTasks`) can read it; anyone who can write tasks there (`WriteTasks`) can suggest a version and record a review; only the version's owner or a project manager (`ManageProject`, or `ManageWorkspace` for a task with no project) can approve or decline (`can_decide`). Calling any of these routes on a task without the label is `400 invalid_input`; a task the caller cannot read is `404`.
* `GET /tasks/{id}/decision` → `{decision: {taskId, title, workspaceId, projectId}, current, versions, reviewedWork, canSuggest}`. `current` is the highest **approved** version (or `null`); `versions` lists every version, newest first. A version is `{taskId, version, baseVersion, status: suggested|approved|declined, current, superseded, owner, outcome, rationale, evidence, reviewDate, reviewDue, createdBy, createdAt, decidedBy, decidedAt}` (people are `{id, name}`). Each `evidence` item is `{kind: task|snapshot, id, readable, title?}`: work the reader can no longer open stays listed with `readable: false` and no title. `reviewedWork` items are `{kind, id, title, version, stillApplies, reviewedBy, reviewedAt}`, and only work the reader can open is listed.
* `POST /tasks/{id}/decision/versions {ownerId, outcome, rationale, evidence?: [{kind, id}], reviewDate?: "YYYY-MM-DD", baseVersion?}` → `{version}` with status `suggested`. `outcome` is 1–2,000 characters and `rationale` 1–10,000, with at most 20 evidence links, each one the writer can open now; the owner must be able to read the decision. Secrets are refused (`400`, `detail.code: "secrets_detected"`). `baseVersion` is the approved version the writer was looking at (omit it when there is none yet); if it is not the current approved version, the answer is `409 conflict` with `detail.currentVersion`.
* `POST /tasks/{id}/decision/versions/{n}/approve` or `/decline` → `{version}`. Only a `suggested` version can be decided (`409` otherwise), and a suggestion written against an approved version that is no longer current cannot be approved (`409`; it can still be declined). Approving does not change the version's `reviewDate`.
* `POST /tasks/{id}/decision/reviews {kind: task|snapshot, id}` → `{review: {kind, id, title, version, added}}`: records that this work was reviewed under the current approved version (`400` when there is none). Recording the same work under the same version again is a no-op (`added: false`).
* `GET /tasks/{id}/decisions` and `GET /orgs/{o}/snapshots/{id}/decisions` → `{decisions: [{decision: {taskId, title}, reviewedUnder, current, stillApplies, reviewedAt}]}`: each decision this work was last reviewed under that the reader may see, with the version that applied then and the version that applies now.
* Deleting a decision task that has versions is `409 conflict`: supersede it instead. Reviewed work and evidence can still be deleted; the record keeps the links and shows them as unreadable.
* Audit: `decision.suggest`, `decision.approve`, `decision.decline`, `decision.review` (target kind `task`, the decision task).
* Stored shape (for export): `decision_versions(task_id, version, base_version, status, owner_id, outcome, rationale, evidence_json, review_date, created_by, created_at, decided_by, decided_at)`, primary key `(task_id, version)`; `decision_refs(decision_task_id, ref_kind, ref_id, version, created_by, created_at)`, primary key `(decision_task_id, ref_kind, ref_id, version)`. Both cascade when the decision task goes.
## Document reviews (Prompt 32)

A teammate shares **one PDF they chose** into a project; teammates comment on a page or a passage of the **revision** they saw.
See [docs/design/document-review.md](design/document-review.md). Each revision is an ordinary project snapshot of kind `document`
(org visibility, opened by id only, never by link) holding the PDF (standard base64) and each page's text; rows beside it
(`crates/mini-portal/src/service/document_review.rs`, migration `p32_document_reviews`) number the revisions and hold the notes.
Revisions and notes are append-only. Anyone who can see the project (`ViewProject`) reads, comments and replies; sharing also needs
`CreateSnapshot` (not guests); a new revision is for the person who shared the review or a project manager. Everyone else gets `404`
on every route, the revision's snapshot included.

| Route | Body → answer |
| --- | --- |
| `POST /projects/{p}/document-reviews` | `{title, fileName, pdf, pages: [{text}]}` → the review view below (revision 1). `fileName` is a base name (a path, `/`, `\` or `:` is `400`); unknown fields are `400`. The PDF is at most **256 KB** and must start with `%PDF-` (`400 not_a_pdf`); 1–1,000 pages; title, file name and page text are scanned for secrets (`400 secrets_detected`). |
| `POST /document-reviews/{id}/revisions` | `{baseRevision, fileName, pdf, pages}` → the view. `baseRevision` must be the latest (`409 stale_revision`, `detail.latestRevision`). Earlier revisions and their notes are not touched. |
| `GET /document-reviews/{id}` | → `{review: {id, title, orgId, workspaceId, projectId, createdBy, createdAt, latestRevision, canRevise}, revisions: [Revision], comments: [Note]}`. |
| `GET /document-reviews/{id}/revisions/{n}[?pdf=1]` | → `{review, revision: Revision, textLayer, pages: [{page, text, hasText}], pdf?}`: the accessible text fallback, and the bytes on request. A revoked or expired revision is `409 revision_unavailable`. |
| `POST /document-reviews/{id}/comments` | `{revision, contentHash, page, quote?, prefix?, suffix?, body}` → `{comment: Note}`. `contentHash` is the revision's `sha256` (`409 version_mismatch` otherwise); the revision must be live (`409 revision_unavailable`). `quote` (≤ 400 characters) must be on that page after whitespace is collapsed (`400 quote_not_on_page`); on a page with no text it is `400 no_text_layer` (comment on the page instead). `prefix`/`suffix` (≤ 80) are kept only when they surround the quote there. `body` 1–4,000 characters, scanned for secrets. |
| `POST /document-reviews/{id}/comments/{c}/replies` | `{body}` → `{reply: {id, body, author, createdAt, cites}}`. A reply cites its note's revision, hash, page and passage. |
| `GET /projects/{p}/document-reviews` | → `{reviews: [{id, title, createdBy, createdAt, latestRevision, comments, onOlderRevisions}]}`, newest first. |

* `Revision`: `{revision, fileName, sha256, bytes, pages, textPages, snapshotId, readable, createdBy, createdAt}`. `readable: false` once its snapshot is revoked or expired; its notes stay listed.
* `Note`: `{id, revision, contentHash, anchor: {kind: passage|page, page, quote, prefix, suffix}, body, author, createdAt, outdated, onLatest, cites, reference, replies}`. The anchor never changes. `onLatest` reports the note against the latest revision: `{revision, state, pages, reason?}` with `state` `current`, `same_page`, `moved` (the passage, or the page's text, is on `pages`), `not_found`, or `unknown` (`reason`: `no_text_layer`, `revision_unavailable`). A page note is followed by its page's text hash, so a page without text is `unknown`.
* `cites`: `{revision, contentHash, page, quote, text}`, `text` being `[Title, rev 1, p. 2] “quote”`. `reference`: `{reviewId, revision, page, quote, commentId}`: what a client sends to open Reader there (Reader: intent `open.review` with `{review: reference}`). No file path appears anywhere.
* Audit: `document_review.share`, `.revise`, `.comment`, `.reply` (target kind `document_review`; never the text). Revisions also audit `snapshot.create`. A project export does not offer a revision's snapshot as an artifact and lists "Document reviews (revisions, notes and replies)" as staying behind, since each note is tied to its revision. The Portal app's Shared view shows a revision as its page text, never the base64.
* Stored shape: `doc_reviews(id, org_id, workspace_id, project_id, title, created_by, created_at)`; `doc_review_revisions(review_id, revision, snapshot_id, file_name, sha256, bytes, page_count, page_hashes_json, created_by, created_at)`; `doc_review_comments(id, review_id, revision, content_hash, page, quote, prefix, suffix, page_text_hash, body, parent_id, author_id, created_at)`. All cascade with the project.

## Cross-team work orders

One team (a workspace) asks another team in the same org for a piece of work. Neither side joins the other's workspace: the order is the only thing both teams read, and it carries only what each side put on it. Nothing of either workspace's board, chats or artifacts travels with it.

A **lead** of a team is a workspace admin, or the workspace's named lead (`leadUserId`) while they can still work on its tasks. Membership is checked on every call, so someone who leaves a team loses its orders at once, and the team keeps them.

* `GET /workspaces/{ws}/work-orders` → `{sent, received, teams}`. Anyone who can see the workspace. `teams` is the other workspaces of the org as `{id, name}` only, and only for callers who may send; otherwise `[]`.
* `POST /workspaces/{ws}/work-orders {to, objective, acceptance, links?: [{label?, url}], key?}` → `{order, duplicate}`. Anyone who can work on the workspace's tasks (not guests).
  * `to`: another workspace of the same org. `objective`, `acceptance`: required, at most 2000 characters. `links`: at most 10, `http(s)` only, URL at most 2000 characters, label at most 120.
  * **Secrets are refused.** A credential in the objective, the acceptance condition or a link is `400 invalid_input`; nothing is stored.
  * **Duplicates.** Repeating a `key` (at most 120 characters) returns the first order with `duplicate: true`; the same key with different content is `409 conflict`. With no key, the same requester repeating the same still-open request also gets the first order back.
* `GET /work-orders/{id}` → `{order}`. `404` for anyone on neither team (the portal never says whether it exists).
* `POST /work-orders/{id}/{step} {note?, owner?, bot?, summary?, links?}` → `{order, repeated}`. Repeating a step that already took effect returns the order with `repeated: true`; a step someone else got to first is `409 conflict`.

| Step | Who | From | To | Needs |
|---|---|---|---|---|
| `clarify` | a lead of the receiving team | `submitted` | `clarifying` | `note` (the question) |
| `answer` | anyone who can work on the requesting team's tasks | `clarifying` | `submitted` | `note` |
| `accept` | a lead of the receiving team | `submitted`, `clarifying` | `accepted` | `owner?` (the accountable person; defaults to the accepting lead; must be able to work on the receiving team's tasks), `bot?` (an Agent registered for the receiving team or the whole org) |
| `decline` | a lead of the receiving team | `submitted`, `clarifying` | `declined` | `note` (the reason) |
| `withdraw` | the requester, or a lead of the requesting team | `submitted`, `clarifying` | `withdrawn` | `note?` |
| `deliver` | the accountable person, or a lead of the receiving team | `accepted` | `delivered` | `summary`, `links?` |

`order`: `id, status, side` (`requesting` \| `receiving` \| `both`), `from`, `to`, `requestedBy`, `objective`, `acceptance`, `links`, `decidedBy?`, `decidedAt?`, `owner?`, `agent?`, `result?: {summary, links, deliveredBy, deliveredAt}`, `history: [{at, by, action, note?}]`, `can: {withdraw, answer, decide, deliver}`, `createdAt`, `updatedAt`. The requesting team sees an Agent that is private to the receiving workspace only as `{private: true}`. `can` is what the caller may do next, so a client does not have to re-derive the rules.

Two leads deciding at once leave one decision: the first wins and the other gets `409`. Once accepted, the work is in the receiving team's hands and can no longer be withdrawn.

Audit: `work_order.submit|clarify|answer|accept|decline|withdraw|deliver` (target kind `work_order`; `detail`: `{from, to, status}`, never the text). These are not on the live event feed yet, so a client refreshes the list to see a change made by the other team.

### Boundary releases

One action that crosses from one team to the other on a work order, parked until **each team has approved its own half**. The action today is `publish_report`: the team that took the order (the *producing* team) wrote a report, and it lands as a read-only `report` snapshot in a project of the team that asked (the *consuming* team). A lead of the producing team approves what leaves; a lead of the consuming team approves what enters. Neither approval stands in for the other.

Both approvals are given against one `binding`: a digest of the action, the release's id, the report's title and text, the destination project and the expiry. Change any of them and the binding changes, so earlier approvals stay on record as `stale` and no longer count. `approve` and `publish` must send the `binding` the caller was looking at; a missing one is `400`, an out-of-date one is `409` with the current one in `detail.binding`.

* `GET /work-orders/{id}/releases` → `{releases}`, newest first. `404` for anyone on neither team.
* `POST /work-orders/{id}/releases {title, content, destination?, expiresAt?, separation?}` → `{release}`. Anyone who can work on the producing team's tasks, on an `accepted` or `delivered` order (`409` otherwise, and `409` while another release on the order is still waiting). `destination` is an open project of the consuming team and may be named later. `expiresAt` is epoch ms, between one minute and 30 days ahead (a day when left out). A title or text that looks like it holds a credential is refused with `400`, never rewritten: what the teams approve is exactly what lands. `separation: false` lets one person approve for both teams and is accepted only from an org admin.
* `GET /boundary-releases/{id}` → `{release}`.
* `POST /boundary-releases/{id}/{step}` → `{release, repeated}`. Repeating a step that already took effect returns the release with `repeated: true` and records nothing.

| Step | Who | Body | Effect |
|---|---|---|---|
| `revise` | the report: someone on the producing team · destination and expiry: someone on either team | `{title?, content?, destination?, expiresAt?}` | new terms, new `binding`; both approvals become `stale` |
| `approve` | a lead of the team named by `side` (`side` may be left out by someone who leads only one) | `{binding, side?}` | records that team's approval of these terms. The consuming lead must be able to open the destination project |
| `veto` | a lead of either team | `{reason, side?}` | `stopped`, for good, whatever the other team decided |
| `publish` | a lead of either team, or the proposer | `{binding}` | publishes once, if everything below holds |

`publish` checks again, in the same write: both approvals quote the current binding; each approver **still leads** their team (otherwise that approval is `lapsed`); the two approvals come from different people unless separation was waived; the order is still accepted or delivered; the destination is still an open project of the consuming team; the expiry has not passed. Anything else is `409` and nothing is published. Someone who leads both teams gets `400` until they say which `side` they act for, and `403` when they try to hold both approvals.

`release`: `id, workOrderId, action, status, side, producing, consuming, report: {title, content, revision, hash, bytes}, destination, expiresAt, binding, separation, approvals: {producing, consuming}` (each `null` or `{by, at, standing: current|stale|lapsed}`), `stopped: {side, by, at, reason}?`, `published: {snapshotId, by, at}?`, `proposedBy`, `history: [{at, by, action, note}]`, `can: {approve: [side…], veto, revise, publish}`, `createdAt`, `updatedAt`. `status` is `parked`, `ready` (both approvals current and the order live), `published`, `stopped` or `expired`. An expired release can be restarted only by a `revise` that sets a new `expiresAt`, which needs fresh approvals from both teams.

Audit: `boundary_release.propose|revise|approve|veto|publish` (target kind `boundary_release`; `detail`: `{workOrderId, action, binding, revision, destination, status, snapshotId}`, never the report's text), plus the usual `snapshot.create` for what landed. Not on the live event feed yet.

### Evidence grants

One team of a work order lends the other a few lines of a snapshot, for **one named Agent run**. The lines are copied and redacted when the grant is made, so what is read later is exactly what the lender previewed. The borrowing team does not join the lender's workspace and cannot open the snapshot; until a read is allowed it sees only the grant's description.

* `POST /work-orders/{id}/evidence-grants/preview {snapshotId, runId, to?, fromLine?, toLine?, expiresAt?, shareBack?}` → `{preview}`: the grant as it would be, including `evidence: {content, modelContext}`, with `id` and `path` `null`. Nothing is stored. It runs the same checks as the real call.
* `POST /work-orders/{id}/evidence-grants` (same body) → `{grant}`. The caller must have shared the snapshot (`404` otherwise), work on the tasks of one of the order's two teams (`403`), and the order must still be `submitted`, `clarifying` or `accepted` (`409`). The lender is the caller's team and the borrower the other one; someone who works in both names the borrower with `to` (a workspace id). A snapshot tied to a workspace can only be lent by that team. `fromLine`/`toLine` are 1-based and inclusive (the whole snapshot when left out); the excerpt is at most 64 KB. `runId` is 1–120 characters with no spaces. `expiresAt` defaults to a day from now and is never later than 30 days, than the snapshot's own expiry, or than the organization's `maxSnapshotRetentionDays` allows: an explicit value beyond that is `400` with `detail.latest`. `shareBack` defaults to `false`. At most 50 grants per order.
* `GET /work-orders/{id}/evidence-grants` → `{grants}`, newest first · `GET /evidence-grants/{id}` → `{grant}`. `404` for anyone on neither team.
* `POST /evidence-grants/{id}/read {runId}` → `{grant, evidence: {title, kind, fromLine, toLine, content, hash, redactions}, modelContext, terms: {runId, expiresAt, shareBack}}`. Decided again on every call: the caller must work on the borrowing team's tasks (`403`; `404` on neither team), `runId` must be the run the grant names (`403`), and the grant must be `active` (`409` with `detail.status` otherwise). `modelContext` is the excerpt framed with its origin and terms, word for word what the lender's preview showed.
* `POST /evidence-grants/{id}/revoke {reason?}` → `{grant, repeated}`. The lender, or a lead of the lending team. Asking again returns `repeated: true` and records nothing.

`grant`: `id, workOrderId, status, side, from, to, runId, source: {snapshotId, title, kind, fromLine, toLine, lines}, bytes, hash, redactions: [{kind, line}], shareBack, expiresAt, grantedBy, grantedAt, updatedAt, revoked: {at, by, reason}?, reads: {count, firstAt, recent: [{at, by}]}, recall: {possible, note}, enforced, evidence, path, can: {read, revoke}`. `evidence` is `{content, modelContext}` for the lender and `null` for everyone else. `status` is worked out when asked: `active`, `revoked`, `expired`, `closed` (the order was declined, withdrawn or delivered), `source_gone` (the snapshot was revoked or expired) or `lapsed` (the lender no longer works in the lending team).

**What a grant does not do.** `enforced` is `{reader, run, expiry, revocation: true, recallAfterRead: false, derivedOutput: false}`. Revoking or expiring stops future reads; it cannot take back a read that already happened (`recall.possible` is `false` once `reads.count > 0`, and `recall.note` says so). `shareBack` is the lender's stated term, passed to the model in `modelContext`; the Portal cannot follow what a run derives from the excerpt. A run is named by the caller, not authenticated: the check is that an authenticated member of the borrowing team asked for the run the grant names, and each read records who.

Audit: `evidence_grant.create|read|revoke` (target kind `evidence_grant`; `detail` carries ids, line numbers, `bytes`, `hash` and counts, never the text). A refused read is not recorded. Not on the live event feed yet.

### Deliverables

What a work order is to hand over, and whether the team that asked for it accepted it. A run finishing and the work being accepted are separate facts: the two teams agree a **contract** (an output type, named acceptance checks and a reviewer from the asking team), the providing team **submits** a delivery, the Portal runs the contract's checks on exactly what was sent, and the **reviewer** accepts, rejects with reasons or asks for another revision. The asking team is `requester` (`consuming`); the team doing the work is `provider` (`producing`).

* `GET /work-orders/{id}/deliverable` → `{deliverable}`, the same for both teams; `null` (with `outputTypes`) until terms are proposed. `404` for anyone on neither team.
* `POST /work-orders/{id}/deliverable/{step}` → `{deliverable, repeated}`. Repeating a step that already took effect returns `repeated: true` and changes nothing.

| Step | Body | Who | Effect |
|---|---|---|---|
| `propose` | `{outputType, checks: [{name, kind, value}], reviewer, side?}` | the requester or a lead of the asking team; the accountable person or a lead of the providing team | sets the terms as a new contract `version`, unagreed. `outputType` is `report`. `kind` is `section` (the report has a non-empty section headed `value`), `source` (the evidence cites `value` with a link or a quote) or `checklist` (the item `value` is ticked). `reviewer` is a user id of someone who works on tasks in the asking team. `side` is needed only by someone who speaks for both teams. The same terms again are not a change. Allowed while the order is `submitted`, `clarifying` or `accepted` and the delivery is not accepted |
| `agree` | `{version}` | someone who speaks for the *other* team, not the proposer | agrees to that version. `409` with `detail.version` when the terms changed since they were read |
| `submit` | `{title, sections: [{heading, body}], evidence: [{source, url?, quote?}], checklist: [{item, done}], run?: {id, status}}` | the accountable person or a lead of the providing team | adds a revision and checks it. Needs an `accepted` order and agreed terms. At most 64 KB; a credential anywhere in it is refused with `400`, never rewritten. `run.status` is `succeeded` or `failed` |
| `accept` | `{binding}` | the reviewer | accepts the latest revision and moves the order to `delivered`, with the report's title and its linked evidence as the order's `result`. `409` with `detail.failed` when any check failed |
| `reject` · `revise` | `{binding, reasons: [..]}` | the reviewer | turns the revision down, or asks for another. 1-5 reasons. The order stays `accepted`; the provider may send another revision |

**What this guarantees.**

* *An order with agreed terms is closed by the reviewer's acceptance and by nothing else.* The plain `deliver` step of the work order answers `409` once terms are agreed. A run that reports success changes nothing by itself, and a revision with a failed check cannot be accepted. Terms nobody agreed to bind nobody: until `agree`, the order is delivered as before.
* *Every revision is kept as sent*, with the checks it got and the verdict and reasons it received. Sending again adds a revision; it never rewrites one.
* *Checks do not carry over.* They belong to one revision and one contract version. A verdict must quote the `binding` of the revision it is about: a missing one is `400`, one that is no longer current is `409` with `detail: {binding, revision}`. When the terms change, revisions checked under the earlier version show `checks.superseded: true` and cannot be decided; the same text sent again under the new terms is a new revision, checked afresh.
* *The same delivery sent twice is one delivery*, whoever sends it. A revision that was rejected or sent back cannot be sent again unchanged (`409`).
* *Nobody reviews a delivery they sent* (`403`). If the reviewer no longer works in the asking team, a lead of that team decides instead, and the verdict says `stoodIn: true`.

`deliverable`: `id, workOrderId, status, requester, provider, summary: {ran, delivered, checksPassed, verdict, accepted, orderStatus, note}, contract: {version, outputType, checks, reviewer, proposedBy, proposedSide, proposedAt, agreed: {by, at}?}, revisions: [{number, hash, binding, submittedBy, submittedAt, run: {id, reported, verified: false}?, contractVersion, checks: {passed, superseded, results: [{name, kind, value, passed, detail?}]}, verdict: {decision, by, at, reasons, stoodIn}?, artifact}], history: [{at, by, action, note}], can: {propose, agree, submit, review}, createdAt, updatedAt`. `status` is `proposed`, `agreed`, `submitted`, `revision_requested`, `rejected` or `accepted`. `summary` keeps the three facts apart: `ran` is what the run reported (`succeeded`, `failed` or `not_reported`), `delivered` the latest revision number, `accepted` the reviewer's decision.

**What a deliverable does not do.** The run report is the providing team's own statement: the Portal did not observe the run and marks it `verified: false`. The checks look at the shape of what was sent (a heading, a named source, a ticked item), not at whether it is true; that judgement is the reviewer's. A rejection does not close the order: an accepted work order still ends only by delivery, so after `reject` it stays `accepted` until a later revision is accepted.

Audit: `deliverable.propose|agree|submit|accept|reject|revise` (target kind `deliverable`; `detail` carries ids, the revision number, `hash`, `contractVersion`, `checksFailed` and counts, never the report or the reasons). Retries and refusals are not recorded. Not on the live event feed yet.

## Enterprise governance (Wave 10)

* Audit readers may filter `GET /orgs/{o}/audit` by `target` (exact target kind or substring of target id). `GET /orgs/{o}/audit.csv?actor=&action=&target=&since=&limit=` is limited to owner/admin/approver, clamps `limit` to 10,000, returns `text/csv; charset=utf-8`, applies RFC-4180 quoting, and prefixes spreadsheet formula cells beginning with `=`, `+`, `-` or `@` with an apostrophe.
* `GET/POST /orgs/{o}/webhooks`, `PATCH/DELETE /orgs/{o}/webhooks/{id}`, `GET /orgs/{o}/webhooks/{id}/deliveries`, and `POST /orgs/{o}/webhooks/{id}/test` are owner/admin-only. URLs must use `http` or `https`. Creation accepts optional `description` and `events`; omitted events default to `["*"]`. A newly created secret is returned once; subsequent reads show a short mask. Test requests write an HMAC-SHA256 signed test event to the delivery outbox with `status:"pending"` and header value format `X-Mini-Signature: sha256=<hex>`. An embedding host can use `admin::pending_webhook_dispatches` to obtain the URL, payload and signature, send outside the store transaction, then call `admin::record_webhook_attempt` to record the outcome. This build exposes the worker step but does not include a network delivery loop.
* Access reviews are created at org or workspace scope by an org owner/admin or workspace admin. Creation snapshots current members and roles; `title` defaults to `Access review`, and `dueAt` is an optional positive Unix millisecond timestamp. `POST /access-reviews/{id}/items/{userId}/decide` requires `{decision:"keep"|"remove", note, applyImmediately?}`. A removal applies immediately when requested or when `POST /access-reviews/{id}/close` closes the review. Org removals mark a member removed and drop their workspace/project memberships; the final active owner is protected.
* `GET/PUT /orgs/{o}/sso` lets an org owner or admin configure OIDC single sign-on (`{enabled, issuer, authorizationEndpoint, tokenEndpoint, clientId, clientSecret?, scopes, defaultRole, jitProvisioning}`). Leaving `clientSecret` blank on update keeps the saved secret (`clientSecretSet: true`). `POST /auth/oidc/{org}/start` creates a 10-minute PKCE `S256` authorization request (`{authorizationUrl, state, nonce, codeVerifier, codeChallenge, redirectUri}`), and `POST /auth/oidc/{org}/exchange` consumes `state` once, verifies `codeVerifier` against the stored PKCE state, links `(org, subject)` in `user_identities` (creating or activating the org member when `jitProvisioning` is enabled), and issues a session or device token.
* `POST /auth/oidc/{org}/exchange` (`{state, codeVerifier, nonce?, subject, email, name?, emailVerified?}`) signs someone in. A returning subject signs in to the same account. A new subject whose email matches an **existing account** is attached to it only when the provider says `emailVerified: true` (or `email_verified`) **and** that account is already a member of this organization; otherwise the call is refused with 403 and a plain reason, and nothing is created or changed. A new subject with no matching account is provisioned as before when just-in-time provisioning is on. The mock provider used in tests and the e2e scenario sends `emailVerified: true`.
* **Identity provider groups (PL-47).** An identity-provider bridge (SCIM or OIDC; a mock in tests) maps provider groups to workspace roles. All routes need org owner or admin (`403` otherwise); the subject of a group member is the OIDC subject the person signs in with, never a display name.
  * `GET/PUT /orgs/{o}/idp/mappings` `{mappings: [{group, workspaceId, role}]}` replaces the whole list (roles `admin`, `member`, `viewer`; the workspace must belong to the org). `GET /orgs/{o}/idp/grants` → `{grants}`: who has which access and why.
  * `POST /orgs/{o}/idp/preview` `{groups: {group: [subject]}}` writes nothing and returns `{applied: false, gain, change, lose, removeFromOrganization, removalEffects, protected, pendingSignIn, skippedGroups}`. `removalEffects` is `null` unless someone loses access, otherwise `{revokes, keeps}`: removal revokes the access the group gave and, for a person with no other access, ends organization membership, tokens and devices, but everything they wrote keeps its author.
  * `POST /orgs/{o}/idp/apply` `{eventId, groups}` reconciles to the snapshot. `eventId` is required; a replayed id answers `{applied: false, duplicate: true}` and changes nothing. A request with no `groups` is an outage: `{applied: false}`, nobody is granted or removed. A group the snapshot omits is skipped, not emptied.
  * `PUT /orgs/{o}/idp/groups/{group}` `{eventId, members, dryRun?}` reconciles only that group and leaves every other group alone. No `members` (absent or `null`) is an outage and removes nobody. An explicit empty list, `members: []`, means everyone has left the group and revokes every grant it gave, so a bridge must never send `[]` when it could not read the group. `dryRun: true` previews.
  * Roles: a person in two groups mapped to the same workspace gets the highest role of the two (`admin` over `member` over `viewer`), always a role some mapping gives and never more. Leaving one group keeps the seat while another still grants it, at that group's role. A group missing from the snapshot keeps its grants as they were: it never grants, removes or changes a role, and a reconcile never touches the organization role.
  * Safeguards: an org owner or admin is never removed from the organization by a provider fault. They are listed in `protected`, and `protectedNotes` says in words who is kept and why (for example "Kept in the organization because they are an org admin"). A reconcile that would leave the organization with no owner or admin is refused (`409`). Single sign-on never replaces the local sign-in: a local owner can still sign in with a password and change or clear the mappings while the provider is down. Someone who has not signed in yet is listed in `pendingSignIn` with a reason and is granted at first sign-in.

## Project access review (who can use a project, and one verified change)

* `GET /projects/{p}/access` (project manager, workspace admin or org admin): everyone with a path into the project (active org owners/admins, workspace members, project members), each with `reasons` (`org` / `workspace` / `project` / `operator`, with role and a sentence), `surfaces` (`[{key, allowed}]`) and the `agents` (registered bots) that act with their access. `surfaces` at the top level is the registry (`service::project_access::SURFACES`): each place a teammate meets the project and the permissions its endpoints check (`checks`). Every answer comes from `perm::allowed` over the person's roles read from the store.
* `POST /projects/{p}/access/preview` with one change: `{kind: "removeProjectMember" | "removeWorkspaceMember", userId}` or `{kind: "setProjectRole", userId, role}`. Read-only. Returns `summary`, `lost` / `kept` / `gained` surfaces, `keptBecause` (the paths that still open the project, such as an org admin role), `agents` with what they lose, `workspace.otherProjects` for a workspace change (only the projects the caller can open are named; the rest are a `hiddenProjects` count), `leadsCleared`, `history` (counts of tasks and comments the person wrote in this project, which stay attributed; there is no audit count because the audit trail is not indexed by project and an org-wide count would expose activity elsewhere), `stillReachable` (live snapshot links of the project, which membership does not close), `exported` (what the Portal withdraws and what it cannot pull back from copies already exported), `canApply` and a `fingerprint` of the memberships that decide access.
* `POST /projects/{p}/access/apply {change, fingerprint}`: `409 conflict` (`detail.code: "stale_preview"`) unless `fingerprint` is the preview's for this same change: it hashes the change (kind, person, role) with the state that decides its outcome (the person's org membership and workspace role, this project's members and lead, and for a workspace removal the workspace's projects with the person's role and lead in each). An edit that cannot change the outcome, such as a membership edit in an unrelated project, does not make a preview stale. The `fingerprint` of `GET …/access` and of the apply answer only says the member list moved; it cannot be used to apply. A change that would not alter any membership (`membershipChanges: false` in the preview) is refused with `409 conflict` (`detail.code: "no_change"`) and records nothing. Otherwise the change goes through the member endpoints' own path (same permission check, `project.members` / `workspace.members` audit, lead cleanup). The person is then resolved again from the store, and the call fails and rolls back unless every surface came out as previewed. One `project.access_change` audit row records the change, the preview summary and `verified: true`. Answers `{preview, verification: {ok, surfaces, agents, otherProjects}, fingerprint}`.
* When a member list change or an access review takes someone off a project or workspace they can then no longer see, they get a notice. `GET /me/access-notices` lists the newest per scope they still cannot see (`{scopeKind, scopeId, scopeName, removedBy, via, at, message}`). That project's or workspace's `404 not_found` carries `detail: {code: "access_removed", notice}` for them alone; for anyone else it stays a plain `404`. A notice is dropped once the person can see that project or workspace again (a member list change or an org role that lets them back in), and when the project or workspace is deleted.

## Rate limiting (`429 rate_limited`)

Every endpoint can answer `429` when a device or user asks too often (the events feed and snapshot writes are the ones most likely to):

```
HTTP/1.1 429 Too Many Requests
Retry-After: 3
Content-Type: application/json

{"error": {"code": "rate_limited", "message": "Too many requests. Try again in 3 seconds."}}
```

* `error.code` is `rate_limited` (`mini_contract::ErrorCode::RateLimited`, HTTP `429`). `Retry-After` is a whole number of seconds (decimals are accepted by hosts; an HTTP date is ignored).
* Nothing was done: the request had no effect, so retrying it after the wait is safe. A `429` is **not** an outage: the account stays `online`.
* The host keeps the wait as `detail.retryAfterMs` on the `MiniError` it returns to its caller (bounded to 1 s – 15 min, 30 s when the header is missing), and asks nothing of that org's feed until it has passed. An app that calls the portal through `portal.api` gets `{status: 429, body}`; the header is not forwarded, so it should wait at least 30 s before it tries again.
* Clients should add jitter and must not retry in a tight loop.

## Federation (mail and direct messages between orgs and portals)

People and bots in different orgs, on this portal or another one, exchange mail and direct messages (docs/design/company-and-federation.md § 3). Every message for someone outside the conversation's org goes through an outbox and the receiving side's inbox; another org on the same portal is the loopback transport, so it takes the same path in process. Each org keeps its own copy of a cross-org conversation: no org's rows, `message.created` events or notifications reach another org.

**Off by default.** The operator turns it on with `mini portal --federation` (`MINI_PORTAL_FEDERATION=1`); without it nothing crosses an org, not even between two orgs of this portal, and a remote address is `400 federation_disabled` as before. Other portals are reached only with an HTTPS `--public-url` without a path (its host is this portal's name, for example `mini.acme.com`); without one, only this portal's own orgs exchange mail. `--federation-insecure-local` (`MINI_PORTAL_FEDERATION_INSECURE_LOCAL=1`) also allows plain HTTP and loopback or private peers, and takes the host from the listen address when there is no public URL: tests on one machine only. With it the portal refuses to start unless it listens on a loopback address, and prints a warning at start.

**Addresses.** A person or bot of this portal is `user:<id>` / `bot:<owner>/<bot>` whatever org they are in; on another portal it carries that portal's host, `user:<id>@<host>`. An address with this portal's own host is the local address. Other portals see this portal's people with `@<this host>` added; the inbox removes it again.

### Settings

| Route | Who | |
| --- | --- | --- |
| `GET /orgs/{org}/federation` | members | `{portal: {enabled, host}, org, policy: {enabled, allow, deny, updatedAt?, updatedBy?}, canEdit}` |
| `PUT /orgs/{org}/federation {enabled, allow, deny}` | owner, admin | Replaces the policy (audited as `federation.policy`). A bad entry is `400` with `detail.code: "bad_entry"`; at most 200 entries per list. |
| `GET /me/federation` | anyone signed in | `{portal, receiveOrg: {id, slug, name} \| null, chosen, address}`: the org the caller's outside mail arrives in, and their address as other portals write it. |
| `PUT /me/federation {receiveOrg}` | anyone signed in | An org id or slug the caller is active in, or `null` for the default (the oldest org they are active in). |

Policy entries: `*` (anyone), `portal.example.com` (every org there), `portal.example.com/<org-slug>`, `local` (every other org here) or `local/<org-slug>`. They are lowercased and deduplicated. `local/<org-slug>` must name an org of this portal (else `bad_entry`): it is stored by that org's id and shown by the slug it has now, so it keeps naming the same org if its slug changes, and an org that later takes the slug is not that entry's. A deny entry wins. An org that is not enabled, or whose allow list is empty, exchanges nothing; both sides have to allow each other. Mail leaving for another portal is checked against its host only (that portal decides which of its orgs receives); mail arriving is checked against `<origin>/<org-slug>`.

### Messaging with people outside the org

`POST /orgs/{org}/conversations` and `POST …/{id}/members` take members outside the org: someone of another org here (`user:<id>`), or someone on another portal (`user:<id>@<host>`). Only mail and direct messages, org-wide:

| `detail.code` | Status | When |
| --- | --- | --- |
| `federation_disabled` | 400 | The operator has not turned federation on and the address is on another portal. |
| `federation_denied` | 403 | This org's policy does not allow the address's portal (or, here, its org). |
| `federation_kind` | 400 | A channel: channels are for the org's own members. |
| `federation_scope` | 400 | Mail in a workspace or project. |
| `federation_unavailable` | 400 | An address on another portal, and this portal has no HTTPS public URL. |
| `unknown_member` | 400 | As before: nobody on this portal answers for the address (or they have no active org to receive in). |

Sending (`POST …/{id}/messages`) stores the message and, in the same transaction, one outbox row per destination; the answer does not wait for delivery. An org has at most 10,000 rows waiting to be delivered and a person 1,000: past that, a message for anyone outside the org is `429` with `detail.code: "outbox_full"` and `Retry-After` (mail inside the org is not affected). A message from outside carries `origin` (the portal's host, or `local` for another org here). A person who leaves the org stays in the member list of its old conversations, as before, and gets nothing through the loopback.

Where a recipient's copy lives: the org that already holds the conversation with them as a member (so an answer joins the conversation it answers), else their receiving org. Its members are the recipients there and the remote senders; someone copied on another portal sees only what reaches them (like replying to one person, not to all).

**Who is in it** is decided where the conversation started. `POST …/{id}/members {add}` on a copy of a conversation that started in another org or on another portal is `403 not_origin` (removing, and leaving, work as before). Whoever is added to mail later, by its starter or an admin here or by the side it started on, reads the messages from the one they were added with on: history (`since` included), the mailbox preview, `unread`, `replyTo` and replayed events leave out what came before. A channel shows its history to whoever joins, as before; a direct message keeps its two members.

**Delivery.** At least once, stored once. A failed attempt is retried after 1 minute, doubling up to 1 hour (a receiver's `Retry-After` is a floor, counted up to an hour); 5 days after the message was written, or when the receiver refuses for good (policy, unknown recipient, hop cap), the sender's conversation gets a notice. This portal's other orgs are delivered to in a pass of their own; other portals at once, two messages to each at a time and eight per pass (the next pass follows at once while they all get through), and once one for a portal does not get through, its others wait for that one's next try. A notice is a message from the portal itself, `from: "system:federation"` (an address nobody can write to or add), with the failed message's hop count, `replyTo` that message, a body that says what each error code means (never the receiver's own words), and `notice: {code: "not_delivered", message, to: [addresses], reasons: [{to, code}]}`; it names only addresses the message was sent to. Show it as a line from the portal (the SDK's `noticeText`), not as something anyone said. A notice is never sent on, and the Agent never answers one.

**Bots.** Mail from another portal never starts a bot on its own: the Agent holds it for the owner ("Waiting for you"), whatever the bot's "Also accept mail from" says. Hops count across portals: the receiver takes the higher of its own count and the sender's `hops`, and refuses past 8 (`hop_limit`).

### Between portals

`GET /.well-known/mini-portal` (no auth; `404` while federation is off):

```json
{"host": "mini.acme.com", "inbox": "https://mini.acme.com/fed/v1/inbox",
 "keys": [{"id": "k1763460000ab12", "alg": "ed25519", "pub": "<base64 of 32 bytes>"},
          {"id": "k1760000000cd34", "alg": "ed25519", "pub": "…", "notAfter": 1763460000000}]}
```

The key is made on first start in the data folder (`federation-keys.json`, mode 0600). `mini portal federation-key --rotate` starts signing with a new one and keeps the old one listed with `notAfter` (ms), so a signature it made before then still verifies; `--revoke <id>` stops listing a key at all (one that may have leaked; revoking the signing key starts a new one). Restart the portal afterwards. Receivers fetch a peer's keys again after an hour, so a revoked key is refused within the hour (until a fetch succeeds they use the last keys, for at most a day), and at most once a minute for a key id they do not know.

Fetching a peer's document and delivering to its inbox are HTTPS only, follow no redirects, use no proxy, read at most 64 KB and time out (5 s for the document, 10 s for a delivery), and refuse a host that resolves to any loopback, private, link-local (cloud metadata), shared, multicast or reserved address (the check runs on the addresses the connection then uses).

`POST /fed/v1/inbox` (at most 256 KB), signed with a minimal RFC 9421 profile:

```
Content-Digest: sha-256=:<base64 of SHA-256 of the body>:
Signature-Input: fed=("@method" "@target-uri" "content-digest");created=<unix seconds>;nonce="<8–128 of A-Z a-z 0-9 _ - .>";keyid="<host>#<key id>";alg="ed25519"
Signature: fed=:<base64 of the Ed25519 signature>:
```

The signature base is RFC 9421 § 2.5's, with `@target-uri` the inbox URL from the receiver's own well-known document. The receiver refuses (`401`, `detail.code`): other components or parameters (`signature_malformed`), a digest that is not the body's (`digest_mismatch`), `created` more than 5 minutes away, whatever its value (`signature_expired`), a nonce it saw in the last 10 minutes (`signature_replayed`), a key the signing host does not publish or published only until before `created` (`unknown_key`), a bad signature (`bad_signature`). Then alignment (`403 alignment`): `origin` and the host of every sender address and message id must be the signing host, so a portal speaks only for its own people and bots, and never for the receiver's.

```json
{"v": 1, "origin": "mini.acme.com", "org": "acme",
 "to": ["user:usr_2@mini.beta.org"],
 "conversation": {"id": "mini.acme.com/cnv_1", "kind": "mail", "title": "Launch"},
 "message": {"id": "mini.acme.com/msg_1", "from": "user:usr_1@mini.acme.com", "via": "…", "subject": "Launch", "body": "…",
             "replyTo": "mini.beta.org/msg_7", "hops": 0, "at": 1763460000000}}
```

`conversation.id` is where the conversation started; each copy is found again by it (a direct message also by its two members). Only that conversation's own portal (the host in its id) opens a copy of it or adds people to one, and never to a direct message: another portal naming a conversation the receiving org has no copy of is refused (`not_origin`), and any sender that is not where the conversation started must already be a member and reaches only members (anyone else `not_a_member`). Into a conversation that started on the receiver, no delivery adds anyone. Unknown fields are refused. The answer is `200 {accepted: [addresses], refused: [{to, code, message}]}` with `code` one of `not_here`, `unknown_recipient`, `federation_denied`, `hop_limit`, `not_a_member`, `not_origin`, `too_large`; a recipient it already has the message for counts as accepted. A sender's notice uses only the code.

**Key lookups.** A request whose portal's keys are cached needs none. Otherwise, before the signature can be checked, the receiver fetches them only for a portal some enabled org there could admit (else `401 unknown_key` at once), at most 10 and then one every 6 seconds per registrable domain (`mini.acme.com` and `x.acme.com` share `acme.com`; an IPv4 address is its own; the port does not count) and as many per caller address, and at most 8 at once (5 s each); past either, `429`. The hourly refresh of a peer's keys has 2 slots of its own and none of these limits, and is due again a minute after it starts, so no other traffic can hold it off.

**Rate limits** (`429` with `Retry-After`): per client address before the signature is checked (600, then 10 a second). Once it checked out and is aligned, and before anything is stored (the nonce included, so a limited delivery's retry is not a replay): per remote portal's registrable domain (300, then 5 a second; `local/<org id>` for the loopback), per remote sender (30, then one every 2 seconds), then all portals together (2,000, then 100 a second), so a portal over its own limits spends nothing of the shared one. As it is stored: per receiving org (600, then 10 a second), per recipient (60, then one a second) and per conversation a portal opens in an org (30, then one every 20 seconds); over one of these the whole delivery is refused for now. `MINI_PORTAL_RATE_LIMIT=off` turns them off with the others.

## Portfolios (several projects, one view)

A portfolio lets a lead see the commitments several projects chose to share, and what waits on what across them. Nothing is shared by default: each project's lead puts a milestone or task into the portfolio, and can withdraw it.

* `POST /orgs/{org}/portfolios {name, projectIds, viewerUserIds?}` → `{portfolio}` (`201`). The caller becomes the lead. `projectIds`: 2–50 projects of the org, each one the caller can view. `viewerUserIds` get the limited view.
* `GET /orgs/{org}/portfolios` → `{portfolios}`: only those the caller leads or is a listed viewer of, with their role (`lead` or `viewer`).
* `POST /portfolios/{id}/shares {kind: "milestone"|"task", itemId}` → `{share}`. Needs manager rights on the owning project. `DELETE /portfolios/{id}/shares/{share}` withdraws it.
* `POST /portfolios/{id}/dependencies {dependentKind, dependentId, shareId}`: the dependent item waits on the item behind `shareId` (a live share in this portfolio), across projects. A loop is `400 invalid_input` with `detail: {reason: "dependency_cycle"}`. A milestone counts as waiting on its own tasks, so a loop through a milestone's tasks is refused too. Adding an in-project task dependency that would close such a loop is refused the same way.
* `GET /portfolios/{id}` → `{portfolio, projects, items, dependencies, view}`.
  * **Lead (`view: "lead"`)** also gets `atRisk` (each with `reasons`: `late_blocker`, `reopened_blocker`, `blocker_due_after_dependent`, and `decisionOwner`: the blocker project's lead, else the portfolio lead), `review` (the last review, if any), `removedSince` and, per item, `changes` since that review: `added`, `due_changed` (with `previousDue`), `completed`, `reopened`, `retitled`.
  * **Limited viewer (`view: "limited"`)** gets shared items only (title, due, done, late) and a dependency only when both ends are shared. No notes, unshared titles, counts, review mark, risk or owner. A stranger gets `404`, never `403`.
* `POST /portfolios/{id}/reviews` → `{review}` (`201`). Lead only. Records a snapshot of due dates, done state, titles, dependencies and shares; the next read marks what changed since. A viewer gets `403`.
* Audit: `portfolio.create`, `portfolio.share`, `portfolio.withdraw`, `portfolio.dependency.add`, `portfolio.review`.

The Portal app's project home (Prompt 21) reads these same two routes for its **Across projects** section: only the portfolios the caller leads or may view, only those that include the project, and only the dependencies that touch it. A project member who is not a lead or listed viewer reads an empty list.

### Partner review (Prompt 40, gated pilot)

One read-only, project-scoped snapshot (at most 64 KB, live) shared with one named person on another portal. See [docs/design/partner-review.md](design/partner-review.md). The share travels as an ordinary federated direct message carrying the reference `mini-share:<origin host>/<share id>`. The content does not travel in the message. The recipient's portal fetches the content from the origin on each open and stores nothing. Body fields not listed below are refused (`400`).

| Route | Who | Body → answer |
| --- | --- | --- |
| `PUT /orgs/{org}/partner-shares/pilot` | owner, admin | `{enabled}` → `{pilot: {enabled, updatedBy, updatedAt, canEdit}}`. Off by default. Off stops every open. Audited `partner_share.pilot`. |
| `POST /orgs/{org}/partner-shares/preview` | can view the snapshot's project | `{snapshotId, recipient, note?}` → `{recipient: {address, portal}, allowed, blockers: [{code, message}], leavesNow: {kind: "dm", to, body}, leavesOnEachOpen: {title, kind, content, bytes, sharedBy}, staysHome, cannotRecall}`. Records and sends nothing. Blockers: `share_pilot_off`, `federation_denied`, `share_exists`. |
| `POST /orgs/{org}/partner-shares` | can view the snapshot's project | Same body → `{share}` (the record below). It also sends the DM through the outbox. A blocker becomes `403 share_pilot_off` / `403 federation_denied` / `409 share_exists`. |
| `GET /orgs/{org}/partner-shares` | member | `{pilot, shares: [...], cannotRecall}`. This lists the shares the caller may see: their own, and all of them for an owner or admin or anyone who can view the project. Record: `{id, snapshotId, title, recipient, conversationId, createdBy: {id, name}, createdAt, state: "live"\|"revoked"\|"snapshot_gone", revokedAt, revokedBy, openCount, lastOpenedAt, delivery: {state, attempts, nextAt, error}}`. |
| `DELETE /orgs/{org}/partner-shares/{id}` | the sharer, owner, admin | → `{share, alreadyRevoked, cannotRecall}`. Future opens are refused. Audited `partner_share.revoke`. |
| `POST /me/partner-shares/open` | signed-in person (recipient side) | `{reference}` → `{share: {id, origin, title, kind, content, sharedBy, sharedAt, readOnly: true, cannotRecall}}`. The answer from the origin is untrusted. Only these fields are kept, and they are bounded. |
| `POST /fed/v1/share` | another portal, signed | `{share, recipient}`. The signature, freshness, key, limits and nonce are checked by the same code as `/fed/v1/inbox`, against this URL. The body is at most 4 KB. |

The origin checks the following on each open, in order: the signature, then the nonce (`401 replay`), then the share. The share must exist, the recipient must be the named person, and the signer must be that person's portal. Any mismatch gets `404 share_unavailable`, and the answer does not say whether the share exists. Next, the share must not be revoked, the snapshot must still be live, the pilot switch must be on, and the federation policy must still reach the signer. Each failure gets `403 share_revoked`. Opens are audited as `partner_share.open` and refusals as `partner_share.open_refused` with the code.

The recipient's portal reports what happened to the recipient:

- `400 federation_disabled` when it has no federation of its own or the origin does not federate.
- `502 origin_unreachable` when the origin cannot be reached.
- the origin's own `share_revoked` / `share_unavailable` otherwise.

## Extensions implemented beyond v1 spec

* Policy area `publishing`: `{approverCanApproveOrg: bool, publishRequires: "member"|"developer"}`; policy area `devices`: `{approval: "auto"|"if_compliant"|"manual", minVersion?, …}` (migration 6 rewrites `requireApproval`; PL-4).
* `POST /packages/{id}/versions/{v}/listings {scopeKind, scopeId?, availability?}` — list an existing version in another scope (publisher only).
* `GET /agent-requests/{id}` — requester or deciders (hosts poll it). `GET /health` — open.
* Env `MINI_PORTAL_CLOSED=1` disables self-service registration and org creation (invites only).
* Extra columns: `package_versions.blocked_at`, `package_versions.blocked_by` (operator-wide block), `org_members.offboard_at`, `org_members.transfer_to`, `invites.accepted_by`, `packages.updated_at`, `listings.org_id` (owning org for queues and counts).
* `require` returns `not_found` (not `forbidden`) when the caller cannot see the org/workspace/project at all.

## Hosting (D8)

The same binary and code serve both setups; nothing is a build option. Covered by `crates/mini-portal/tests/hosting.rs`.

* **One organisation on a server of its own.** Start with `mini portal --closed` (or `MINI_PORTAL_CLOSED=1`): self-service registration and org creation are off, so people join by invite only. Register the operator with the setup code (see below), create the org, then invite everyone else. `--closed` and the variable mean the same; the flag wins when both are given (`--closed=false` opens a portal whose environment says closed). The setting is read when the server opens its store.
* **Several organisations on shared hosting.** Start without `--closed`: anyone may register and create an org. Orgs are isolated: a member of one gets `404` (not `403`) for every route of another, org slugs are unique on the whole server, and policy, skills, devices, invites, audit and app configuration are per org. The first account is the operator (server-wide package blocks, and creating orgs when the server is closed); being the operator gives no access to another org's data.
* **Not done.** Postgres (the SQL is portable and the store is behind the `Tx` trait, but only SQLite exists) and per-org quotas (storage, members, rate limits). A single portal process is a single writer: scale up, not out.

### First run: the operator setup code

A new portal must not be taken by whoever reaches it first, so the first account needs a **one-time setup code**.

1. On start, a portal with no operator creates a code (25 characters from a 32-symbol alphabet, 125 bits, shown as `ABCDE-FGHJK-...`), keeps only its SHA-256 hash (table `setup_code`, one row), and prints it **once** on the console with instructions. It is never logged, stored in the clear or returned by the API.
2. The operator registers with `POST /auth/register {email, name, password, setupCode}`. The code is compared in constant time, ignoring case and separators, and is checked and used up in the same transaction that creates the account, so two requests cannot both use it. Without it: `403` with `detail.reason` `setup_code_required`; wrong: `setup_code_invalid`; older than 24 hours: `setup_code_expired`; none pending: `setup_code_missing`. A refused attempt creates nothing and does not use the code up. The Mini host forwards `setupCode` from `POST /api/v1/accounts` (`register: true`).
3. The code ends when it is used or after 24 hours. Later accounts (members signing up on an open portal, people accepting invites) never need one, and a used code does not make a second operator.
4. Lost or expired: on the server, run `mini portal setup-code --rotate [--data DIR]`. It opens the portal's database directly (so it works only where the data directory is), replaces any pending code and prints a new one. It refuses once an operator exists. A restart of a portal that still has no operator also replaces the code, and prints it.
5. A portal that already has an operator is unaffected: it creates no code at start, and sign-in and sign-up work as before. `--seed-demo` creates its operator in-process and needs no code.

Covered by `crates/mini-portal/tests/setup_code.rs` and `hosting.rs`.

### Private catalog: importing a signed bundle (Prompt 48)

For a portal on a restricted network. The operator carries a signed catalog bundle in (`bundle.json`, `bundle.json.sig`, `packages/*.minipkg`) and imports it on the server, with no network:

`mini portal import-bundle DIR --trusted-key HEX --operator EMAIL [--data DIR]`

It opens the portal's database directly, so it runs only where the data folder is, on a stopped portal. `HEX` is the Ed25519 public key the operator trusts; Mini's root key does not sign bundles yet, so the operator passes it by hand. The bundle is imported as a whole or not at all. Refusals, each recorded with a reason: `broken_signature`, `malformed`, `unsupported_host` (the bundle needs a newer Mini than this portal runs), `missing_package`, `package_digest_mismatch`, `version_conflict`, `expired`, `superseded` (an older `bundleVersion` than one already imported). Accepted packages appear in the Public catalog and are installed and upgraded through the portal like any other listing.

* `GET /catalog/bundle` (any signed-in user) → `{origins: {"appId@version": {source, signer, bundleSha256}}, lastImport, highestBundleVersion}`. `origins` answers "where did this app come from" for every member. `lastImport` is `{outcome, reason, origin, bundleVersion, packages:[{appId, version}], checkedAt}` for the **operator only**, and `null` for everyone else, so a refusal reason never reaches members. `outcome` is `valid` or one of the refusals above.

Covered by `crates/mini-portal/tests/private_catalog.rs` (the refusals end to end, and the command on a stopped portal) and `crates/mini/tests/private_catalog.rs` (a real host and portal: discover, install, upgrade 1.0.0 to 1.1.0 through the portal alone).

Two behaviours that are deliberate, and that the operator may not expect:

* **Importing the same bundle again is refused as `superseded`.** A bundle is accepted only if its `bundleVersion` is *higher* than `highestBundleVersion`; an equal one counts as already imported, and nothing is re-imported or repaired. To change what is in the catalog, import a bundle with a higher `bundleVersion`. The refusal is recorded as the last import result and leaves the catalog as it was.
* **An imported app is in the Public catalog, but it appears on an organisation's Catalog screen only after it is offered to that organisation.** Importing does not offer anything to an organisation. Until the operator (or an org admin) requests and approves a listing for the org, members of that org do not see the app on the Catalog screen; `GET /catalog/bundle` still reports its origin. This is not automatic on purpose; whether an import should be offered to the org straight away has not been decided.

## Seeding (`--seed-demo`)

Creates operator `admin@acme.test` (password printed once), org **Acme** with workspaces *Engineering* (projects *Mini 1.4*, *Parity*) and *Support*, members with each role, nine Team board tasks for Engineering / Mini 1.4 (created as the people involved through the task service; written only while that project has no board, so a re-run never brings back deleted tasks), the **Software team** template applied to Engineering (once: only while the workspace has no `template` setting, so a re-run never undoes an admin's change) with Type, Priority, Story points, Sprint and Component values on the tasks (an old demo database gets them filled in once, for tasks that have no field values; a re-seed otherwise changes nothing), while Support keeps the default (and the "Choose a template" card), an org template (Team board and Agent required; Notes, Terminal, Editor and Browser suggested), and publishes every first-party package from the embedded `packages/` set to the public catalog, all through the same code paths as the API (no fixtures written straight into tables). Demo accounts (`admin`, `priya`, `sara`, `rahul`, `lena`, `vinny` `@acme.test`) and their passwords are printed once on first seed; a second run leaves existing accounts unchanged.

## Model gateway & budgets

Organisation-level AI model routing, masked provider secrets, and micro-USD budget enforcement (`1_000_000` micros = 1 USD; `0` = unlimited).

* `GET /orgs/{o}/gateway` → `{gateway, usage, canManage}`. Any active member; only org owners/admins see `keyHint` (`…WXYZ`) and `baseUrl` on providers, and raw `secret` values are never returned, logged, audited, or emitted on the event stream.
* `PUT /orgs/{o}/gateway` `{enabled?, defaultModel?, allowedModels?, monthlyBudgetMicros?, perMemberDailyMicros?, workspaceBudgetsMicros?, providers?: [{id?, kind: "anthropic"|"openai"|"custom", baseUrl?, secret?}]}` → `{gateway, usage, canManage}` (org owner/admin). Omitting `secret` on an existing provider preserves its stored secret; `secret: null` clears it; `baseUrl` must use `https://`. Audit `gateway.update`; org event `gateway.updated`.
* `POST /orgs/{o}/gateway/meter` `{model, workspaceId?, inputTokens?, outputTokens?, costMicros}` → `{allowed: true, spentMicros, remainingMicros}`. Non-guest org members. Refuses disabled gateways (`gateway_disabled`), disallowed models (`model_not_allowed`), or budget overruns (`budget_exceeded` with `scope: "org"|"workspace"|"member"`, `limitMicros`, `spentMicros`) with `403 denied_by_rule`.

## Bots that take work

docs/design/company-and-federation.md § 2. A person's bot (an Agent bot on their device, `bot:<ownerId>/<botId>`) can be assigned tasks once its owner registers it. Its task is then **work**: portal state that only its owner's devices move, by compare-and-set.

**Sharing.** Whether colleagues see and give work to each other's bots is the org's `sharedBots` (`GET /orgs/{o}` → `org.sharedBots`, the effective value, and `org.sharedBotsChoice`, the org's own choice or `null`; `PATCH /orgs/{o} {sharedBots: true|false|null}`, owners and admins, audited as `org.update` with `detail.sharedBots`). `null` follows the portal's default, off unless the operator starts the portal with `MINI_PORTAL_SHARED_BOTS=1`. Off, a person's bots are theirs alone: the register lists only the caller's own, assigning someone else's bot is `400` (`detail.code: "bot_not_shared"`, said the same whether it is registered or not; a task that already has it may be edited, its assignee sent unchanged), and to anyone but its owner a bot on a task, a bot's comment and the `task.assigned` / `task.work` events read `assigneeLabel` / `fromName` `"A bot"` (the address stays, an id). A colleague's task from before stays queued, and waits for the owner when it runs.

* `GET /orgs/{o}/bots/members` → `{bots:[{address, name, role, acceptsFrom, colleagues?, workspaceId, owner:{id,name,email}, mine, createdAt, updatedAt}], shared}`: the caller's own registered bots, and, while bots are shared, others' whose `acceptsFrom` covers the caller (`org`: any non-guest member; `team`: someone who shares a workspace with the owner) and whose owner takes colleagues' work (`colleagues` not `never`; shown to the owner only). Only bots whose owner is an active member.
* `PUT /orgs/{o}/bots/members` `{address, name, role?, acceptsFrom?: owner|team|org, workspaceId?, colleagues?: start|ask|never}` → `{bot, adoptedTasks}`: the owner registers one of their own bots, or changes its registration (guests may not). `workspaceId` is the workspace whose Agent holds the bot (where its owner's devices run its work). `colleagues` mirrors the owner's work rule for colleagues' tasks (absent: kept, else `ask`); on `never` nobody else is offered the bot and assigning it is `400` (`detail.code: "bot_not_accepting"`). Registering or renaming gives the bot's tasks its name, and moves the owner's tasks of a free-text agent of the same name to it when no other of their bots has that name (`adoptedTasks`; they are not queued). At most 50 per owner and org.
* `DELETE /orgs/{o}/bots/members?address=` → `{ok, removed}`: the owner takes a bot off the register; its tasks keep it until reassigned, and nobody can give it new ones.
* `GET /orgs/{o}/work?owner=me` → `{tasks}`: the caller's bots' tasks whose work is not `done`, oldest first. Each is the work view below.
* `GET /tasks/{id}/work` → `{task}`: one of the caller's bot tasks, as their Agent runs it: the task plus `parties`, `sharedBots`, `trust` and `writers`, `assignedByName`, `depth` (how many parents), `bot:{address, name, role, acceptsFrom, workspaceId}` and the board's `columns`. Anyone else's bot task is `404`. `writers` is everyone who wrote the title and notes (an address, or `via:<user id>` for an agent or app writing for someone); it changes only when the title or notes do, never on assigning, moving, labels, approvals or work moves. `trust` is decided as the task stands, the least trusted of whoever assigned it and every writer: `owner` (the bot's owner and their bots only: it starts and its report goes out), `trusted` (everyone else is inside the bot's `acceptsFrom`: `org` any active member but guests, `team` a member of the task's workspace that the owner is in too; it starts, its report waits for the owner), `other` (anyone else, anyone remote, any `via` writer, or an assignment made `via` an agent or app: it waits for the owner's Start, and its report too). `trust` is for older Agents; the Agent applies its owner's rules for the bot to `parties`: `[{source, app?}]`, one per kind of party who shaped the task, `own` (the owner or their bots), `teammate` (anyone else who wrote or edited what the owner gave the bot), `colleague` (the assigner, while bots are shared and the bot's `acceptsFrom` covers them), `app` (an agent or app writing or assigning for someone; `app` is its id when the host named it with `viaApp`), `federated` (anyone on another portal), `outside` (any other person; their work always waits) or `unknown`; a writer who is also the assigner counts once, as the assigner. `writers` names an app as `via:<user id>:<app id>`.
* `POST /tasks/{id}/work` `{from, to, host, wait?, code?, report?, run?, reportHash?, deferUntil?}` → `{task}`: one move of the work, by the bot's owner only. `from` must be the state it is in (else `409 conflict`, `detail.code: "work_changed"`, with the current `work`). Allowed moves: `queued→claimed`; `claimed→running|waiting_owner|queued|failed`; `running→done|failed|waiting_owner`; `waiting_owner→claimed|done|failed`; `failed→queued`; `done→queued`. Work does not start while the task is blocked by an unfinished dependency: `queued→claimed` and the owner's start (`waiting_owner→claimed` with `wait: start`) return `409 conflict` with `detail.reason: "blocked_by_dependencies"` and the blockers, and the work stays where it was. Leaving `claimed` or `running` needs the claiming `host`, except that a claim older than 15 minutes may be taken back by any of the owner's hosts (`claimed|running→claimed`). `waiting_owner` carries `wait`: `start` (default: someone else's task waits for its owner to start it), `approval` (a headless run stopped for an approval) or `result` (its report waits for the owner's yes). `code` goes with `failed`: `bot_missing`, `circuit_open`, `not_started`, `run_failed` (the default), `run_stopped`, `declined`, `host_gave_up` or `not_accepted` (its owner's rules never take work like it); any other is `400`. A task's `work` (here, on the board and in its `task.work` event) carries `errorCode` and `error`, a fixed message for the code or for what it waits for, never text a client sent: what went wrong in detail stays on the owner's device. An `error` an older client sends is ignored. `report: {body, via?}` goes only with `→ done`: the bot's report, posted on the task as the bot (a comment `from` the assignee, `via` its name) in the same step as the move, so it lands only if the move does (a host that lost its claim posts nothing) and a report that cannot be posted undoes the move. A report that waits for the owner (`→ waiting_owner` with `wait: result`) names the run that wrote it and a hex hash of its text (`run`, `reportHash`; `400` without them), and is let go only by naming them again (`waiting_owner → done`, else `409`), so a copy of a report since turned down (`→ failed`, `code: declined`) or replaced by another run's can never be posted. Its text goes with it as `report: {body, via?}` (its SHA-256 must be `reportHash`; at most 4000 characters) and is kept on the portal apart from the task, for the owner's devices: the owner's work view shows it (`work.held: {run, hash, body}`), so any of them shows, edits and posts it. Nobody else reads it, not the board, not an org admin, not the task's events, audit or webhooks; it is deleted when the work leaves the wait (let go, turned down, replaced) or the task is reassigned. `deferUntil` (unix ms) goes only with `→ queued`: no host claims it before then (`409 work_changed`; at most an hour away, a time gone is none); a host gives work back so when its bot is over its runs per hour, and `work.deferredUntil` says until when. Every move's `task.work` event names the host that made it (`byHost`), so a host's router can tell its own give-backs from work queued for it.
* `POST /tasks/{id}/work/renew` `{host}` → `{claimedAt}`: the claiming host's run goes on (waiting on approvals too), so its claim is not taken back as stale. Not a move: no event, no audit row, the task is not changed. `409 conflict` (`work_changed`) once `host` no longer holds the work, which tells its run to stop.

`work` on a task is `{state, wait, host, claimedAt, error}` with `state` one of `queued`, `claimed`, `running`, `waiting_owner`, `done`, `failed`. Assigning a bot queues its task (and records `assignedBy`); assigning anyone else drops it. Every move writes a `task.work` audit row, announced as the org event `task.work` (`{title, assignee, assigneeLabel, owner, from, to, wait, host, error, workspaceId, projectId}`) to the task's scope; the owner's host wakes on it, and on `task.assigned`. A move to `done`, `failed` or `waiting_owner` leaves a `task_work` notification for whoever assigned the task, unless that is the owner. A subtask that the person its parent was given to handed to their own bot also tells whoever assigned the parent, on `done` or `failed`, when they can read the subtask (a manager hears how the part their report gave a bot went); a subtask anyone else split from the task does not.

A **lead bot** creates subtasks as itself: `POST …/tasks` with `as: <its address>` (one of the caller's registered bots) and `parentId` (a task assigned to that bot, in the same org). Its subtask's assignee must be another of the owner's registered bots; work is split at most 3 levels deep (`400`, `detail.code: "subtask_depth"`). The subtask's `assignedBy` is the lead bot. Any subtask (with or without `as`) takes its parent's writers and assigner as writers of its own, copied when it is made: its words come from the parent, so a subtask of a teammate's task is the teammate's too at every level, and stays so when the parent is deleted.

## Shared team bots

Reusable bot blueprints published across an organisation or scoped to one workspace, which members can install locally via `agent.bot.create.v1`.

* `GET /orgs/{o}/bots` → `{bots, canPublish}`: org-wide bots plus workspace-scoped bots visible to the caller, each carrying `canEdit`, `tagline` (always; `""` when none) and `look` (only when the bot has one).
* `POST /orgs/{o}/bots` `{name, role, instructions, defaultMode?: "read"|"ask", recommendedModel?, scheduleHint?, allowedActions?, workspaceId?}` → `{bot}` (org owner, admin, or developer).
* **Identity (additive).** A team bot has a `tagline` and a `look`, the same two things a bot has in the Agent app; a client that ignores them keeps working. `POST` and `PATCH` take both as optional.
  * `tagline`: text, at most 80 characters after trimming, one line (no control characters). Always in the bot JSON, `""` when there is none. `""` or `null` on `PATCH` clears it.
  * `look`: `{seed, hue?, glyph?}`, in the bot JSON only when the bot has one. `seed` 1 to 64 characters; `hue` a whole number 0 to 359; `glyph` exactly one character (an emoji made of several parts counts as one). A picture is not part of it. No `look` means draw the avatar from the bot's `id`, which is what every bot made before this has. `"look": null` on `PATCH` clears it; leaving `look` or `tagline` out of a `PATCH` leaves it as it is.
  * A value outside these limits is refused with `400` and a plain message, and nothing is cut to fit: `The tagline is at most 80 characters.`, `The tagline must be one line.`, `The tagline must be text.`, `The look must be an object with a seed.`, `The look needs a seed of 1 to 64 characters.`, `The look's hue must be a whole number from 0 to 359.`, `The look's glyph must be one character or emoji.` The limits are those of `apps/agent/src/core/bot-limits.ts`. `PATCH` lists `tagline` and `look` in the audit entry's `changed`.
* `PATCH /orgs/{o}/bots/{id}` / `DELETE /orgs/{o}/bots/{id}` → `{bot}` / `{ok: true}` (bot creator or org owner/admin).
* Audit `bot.publish|update|delete`; org events `bot.published|updated|deleted` (workspace-scoped bot events are delivered only to members who can read that workspace).

## Org access & SSO

* `GET /orgs/{o}/access` → `{access: {joinMode: "invite_only"|"domain_auto_join"|"domain_request", allowedDomains: [string], ssoProvider: {kind: "oidc"|"saml", issuerUrl, clientId, enforceSso}|null}, canEdit}`. Any active member.
* `PUT /orgs/{o}/access` → `{access, canEdit}` (org owner/admin). `domain_auto_join` requires at least one corporate domain and rejects common consumer email domains (`gmail.com`, `outlook.com`, `yahoo.com`, `icloud.com`, `proton.me`, etc.); matching accounts registering via `POST /auth/register` automatically join as `member` (audit `member.auto_join`). `ssoProvider.issuerUrl` must use `https://`; `ssoProvider: null` clears SSO. Audit `access.update`.

## Workspace kits (Prompt 26)

A kit is a versioned starting point for a workspace: required and optional apps, a layout, entry links and optional team instructions. Org level, published by someone with `EditTemplates` (owner/admin); every member reads the latest. It reuses the shell's saved-recipe shape, so there is no second layout format.

| Route | What |
| --- | --- |
| `GET /orgs/{org}/kits` | latest version of each live kit (summary) |
| `POST /orgs/{org}/kits` | `{name, description, body}` publishes the next version; identical content is a no-op |
| `GET /orgs/{org}/kits/{name}[?version=n]` | one version (default latest) |
| `GET /orgs/{org}/kits/{name}/versions` | version history |
| `DELETE /orgs/{org}/kits/{name}` | retract (recipients no longer see it) |

The body is shape-checked (32 KiB max): a closed set of fields (`format`, `host.minVersion`, `apps`, `layout`, `links`, `instructions`); keys that name a session, path, command or credential are refused, as are `file:`/`javascript:` links, local paths and secret-looking text. The shell previews what applying would do (missing required app or too-old host blocks; a missing optional app is left out), applies to a **new** workspace only, and records the adopted version on this device. A newer version shows a diff and changes nothing until accepted. Kits never install apps, run commands or carry billing.

## Shared compute pools (Prompt 53)

One org (the owner) runs a pool of isolated runners and gives other orgs (teams) a **grant**: how many jobs the team may have running at once (`maxConcurrent`, 1 to 32) and how many may wait (`maxQueued`). The grants' `maxQueued` values add up to at most the pool's `maxQueue` (default 20, at most 1000), so one team's burst fills only its own share. A pool takes structured data jobs and the mock provider only (`data.summarize`, `mock.complete`); remote shells, private repositories, private memories, credentials and personal hosts are refused (`refuses` lists them) and an input has no field to name any of them. A job nobody eligible can run waits (`waiting: "no_eligible_runner"`); it is never run on another host.

Fields are camelCase. Pool owner calls need `ManageOrg` on the owning org; team calls need `UseGateway` (not guests) on the team org; a team with no grant gets `404`, as does a team that asks for another team's job.

| Route | What |
| --- | --- |
| `GET /orgs/{org}/compute/pools` | `{owned, granted}`. `owned` (admins only): pool with `teams` (`id, name, maxConcurrent, maxQueued, termsRef, counts`), `runners`, `queued`. `granted`: pool with `owner`, `queueDepth`, the team's own `share` (`maxConcurrent, maxQueued, counts`) and `runners` (`name, status, kinds, online`). Counts are `{queued, running, done, failed}`. Never another team's jobs, inputs or results |
| `POST /orgs/{org}/compute/pools` | `{name, maxQueue?, leaseMs?}` creates a pool (`leaseMs` 500 to 3600000, default 60000) |
| `PUT /compute/pools/{pool}/grants` | `{team, maxConcurrent, maxQueued, termsRef?}` (`team` is an org id or slug); `409` if the shares would exceed `maxQueue` |
| `DELETE /compute/pools/{pool}/grants/{team}` | cancels that team's queued jobs (`error: "grant_removed"`); a running job finishes |
| `POST /compute/pools/{pool}/status` | `{status: "open" \| "draining"}`; a draining pool admits nothing new and still serves what is queued |
| `POST /compute/pools/{pool}/runners` | `{name, kinds?}` returns `{runner}` with a one-time `token` (`mrt_...`) |
| `POST /compute/pools/{pool}/runners/{id}/drain` | the runner takes nothing new and becomes `drained` once it holds no job |
| `POST /orgs/{org}/compute/pools/{pool}/jobs` | `{kind, input}` returns `{job}`. `data.summarize` input is `{values: [numbers, 1 to 10000], op: "count"\|"sum"\|"min"\|"max"\|"mean"}`; `mock.complete` input is `{prompt (1 to 4000 characters), maxTokens? (1 to 256)}`. Unknown fields are refused. A full share is `429 rate_limited` with `detail.retryAfterMs`; a draining pool is `409` |
| `GET /orgs/{org}/compute/jobs` | the team's own jobs (latest 200) |
| `GET /orgs/{org}/compute/jobs/{id}` | `{job}`: `id, poolId, kind, state (queued, leased, done, failed, cancelled), attempts, maxAttempts, ahead, waiting, result, error, inputHash, cleanedUp, createdAt, startedAt, finishedAt` |
| `POST /orgs/{org}/compute/jobs/{id}/cancel` | the submitter or a team admin; a running job's lease is dropped |

### Runner calls

These use `Authorization: Bearer <runner token>` and nothing else; the token opens only these routes, for its own pool. A person's token does not work here and a runner token does not work anywhere else (`401`).

| Route | What |
| --- | --- |
| `GET /compute/runner` | the runner's state, `accepts`, `refuses`, `needsCleanup`, `holding` |
| `PUT /compute/runner/kinds` | `{kinds}` (at least one of the pool's kinds) |
| `POST /compute/runner/claim` | leases the next job fairly: among teams under their `maxConcurrent` with a queued job this runner accepts, the one served least recently, then the oldest job. Returns `{job: {id, kind, input, attempt, leaseToken, leaseExpiresAt, scratch}}` (no team, no other input) or `{job: null, reason}` (`no_work`, `cleanup_pending`, `draining`, `drained`) |
| `POST /compute/runner/jobs/{id}/heartbeat` | `{leaseToken}` extends the lease; a lapsed or cancelled lease is `409` |
| `POST /compute/runner/jobs/{id}/finish` | `{leaseToken, result?, error?}` (result at most 64 KB) |
| `POST /compute/runner/jobs/{id}/clean` | attests the job's scratch space is wiped; until then the runner claims nothing |
| `POST /compute/runner/drain` | the runner drains itself |

A lease that is not renewed lapses: the job goes back to its team's queue, or fails with `lease_expired` after `maxAttempts` (2), and the runner that held it is marked unclean and its old lease token opens nothing.

## Joint runs (Prompt 58)

One job shared by two teams: the requesting workspace proposes a cost ceiling and **one named sponsoring workspace**; the sponsor sees the estimate and its basis, then approves (the ceiling is reserved) or declines. The producing workspace reports mock usage per attempt; the run reconciles once. If the sponsor declines or has no capacity nothing falls back to the producing team's or a personal budget: the run stays proposed or declined and no usage can be booked. Rules live in `crates/mini-portal/src/joint_run.rs` (pure); the service in `service/joint_run.rs`.

A person acts for a workspace when they can manage it (workspace admin or org admin). A person's roles on a run are requester, sponsor and/or producer; the response is the union of what those roles may see.

| Route | Who | What |
| --- | --- | --- |
| `GET /orgs/{org}/joint-runs` | any party | runs the caller is a party to |
| `GET /orgs/{org}/joint-runs/{id}` | any party | one run (`404` for anyone else); the sponsor also gets `capacity` while it is proposed |
| `POST /orgs/{org}/joint-runs` | requester | `{requestId?, workOrder: {id, requestingWorkspaceId, producingWorkspaceId}, sponsorWorkspaceId, ceilingMicros, estimate?: {model, inputTokens, outputTokens}}`; the same `requestId` and content is a no-op, different content is `409`; one open run per work order |
| `POST …/{id}/approve` | sponsor | reserves the ceiling; `403 denied_by_rule` when the sponsor's capacity cannot hold it (nothing reserved); a repeat is a no-op |
| `POST …/{id}/decline` | sponsor | `{decision: "decline", note?}`; final |
| `POST …/{id}/cancel` | requester or sponsor | releases the hold down to what settled |
| `POST …/{id}/attempts` | producer | `{attemptId, retryOf?, outcome: completed\|failed\|cancelled, model, usage?: {inputTokens, outputTokens}, reference?}`; an attempt id reported again changes nothing |
| `POST …/{id}/reconcile` | requester or sponsor | settles once: charged + released = reserved; a repeat is a no-op |

* **Capacity** is the sponsor workspace's gateway budget (`workspaceBudgetsMicros`), else the org's `monthlyBudgetMicros`, minus the month's metered spend and other runs' unreconciled holds. `service::joint_run::sponsor_capacity` is the one place a different limit plugs in.
* **Gaps.** Missing usage or a model without a price books a gap (`usage_unavailable`, `pricing_unavailable`), never an invented charge; a run with gaps cannot be reconciled until they are filled. Cost is gateway list price in micro-USD.
* **Roles.** The sponsor and requester see money (ceiling, estimate with basis, statement, per-attempt cost, events). The producer sees the work, whether it is funded and whether usage was reported, and no amounts.
* **Receipts carry amounts and references only.** Unknown fields (a prompt, a document) are refused by name and never echoed. Every change is in the audit log (`joint_run.*`).
* Table `joint_runs` (migration `p58_joint_runs`); the run is stored as JSON.

The web UI is the *Joint runs* section of `apps/portal`.

## Blocked-job escalation (Prompt 59)

An agreed human path, not a feed and not an approval bypass. A work order names a **primary owner** and an eligible **fallback**. When a pending decision on it passes its deadline, the job is `blocked`, one escalation is routed to the person allowed to act, and the acknowledgement is visible to both teams. Elapsed time is never approval. All bodies are camelCase.

| Route | What |
| --- | --- |
| `GET /orgs/{org}/work-orders/{wo}/escalation-owners` | `{owners:{primary, fallback, primaryAway}}` (people are `{id,name}`) |
| `PUT /orgs/{org}/work-orders/{wo}/escalation-owners` `{requesterWorkspaceId, deciderWorkspaceId, primaryUserId?, fallbackUserId?}` | name the two teams and the owners; the fallback must be a different person. Needs `ManageWorkspace` on the deciding team. Audited |
| `PUT /orgs/{org}/work-orders/{wo}/escalation-owners/away` `{away}` | mark the primary away or back; audited |
| `POST /orgs/{org}/work-orders/{wo}/decisions` `{decisionRef, kind: approval\|acceptance, deadlineAt}` | register a pending decision. Registering the same `decisionRef` again changes nothing |
| `GET /orgs/{org}/blocked-decisions?workOrderId=&routedToMe=` | `{decisions:[decision]}` for the caller's teams |
| `POST /orgs/{org}/escalations/wake` | run the escalation rules now (the portal's periodic sweep does the same); `{created, rerouted}`. Safe to repeat |
| `POST /blocked-decisions/{id}/acknowledge` | the routed person confirms they have it; the first acknowledgement stands. Not a decision |
| `POST /blocked-decisions/{id}/resolve` `{outcome: approved\|rejected}` | decide. Only someone who independently qualifies for that decision kind on the deciding team |

A decision is `{id, workOrderId, decisionRef, kind, status: pending|resolved, deadlineAt, blocked, blockedReason: {code:"decision_overdue", overdueMs, waitingOn:{id,name}, requestedBy:{id,name}}|null, requesterTeam, deciderTeam, owners, escalation: {at, state: unrouted|routed|acknowledged, routedTo, role: primary|fallback, reason, routeCount, acknowledgedBy, acknowledgedAt}|null, resolution: {by, at, outcome}|null, callerCanDecide}`. `reason` is `primary_available`, `primary_away`, `primary_lost_access`, `primary_not_named` or `no_eligible_owner`; with the last, nothing is routed and the decision stays pending.

* Routing: the primary owner if present and qualified; otherwise the fallback if they qualify; otherwise nobody. A route changes only when the holder stops qualifying, and every change is audited (`escalation.created`, `escalation.rerouted`, `escalation.acknowledged`, `decision.resolved`).
* Errors: `403 forbidden` with `detail.code: "escalation_not_eligible"` (named but not qualified) or `"escalation_not_routed_to_you"`; `409 conflict` with `detail.code: "escalation_already_resolved"` and `detail.resolvedBy` / `detail.outcome` for a late response, which changes nothing.

## Linked external reviews (Prompt 39)

One external pull request or issue brought into a project as a review task, with a link back. v1 reads from a **local provider simulator only** (`provider: "simulator"`); no live service is connected and Mini never writes to the provider. Code: `service/external_review.rs`, `http/p39_external_review.rs`; tests: `crates/mini-portal/tests/external_review.rs`. Tables: `review_sources`, `review_links` (`UNIQUE(source_id, item_ref)`), `review_deliveries` (`PRIMARY KEY(source_id, delivery_id)`), migration `p39_external_review`.

| Route | What |
| --- | --- |
| `POST /projects/{p}/review-sources` `{provider?: "simulator", scope}` | connect one provider scope (`acme/widgets`). `ManageProject`. → `{source, secret?, created}`; the signing `secret` is shown only when made. Connecting a disconnected or no-access source again reuses its row (its links stay) with a new secret. Audited `review_source.connect` |
| `DELETE /review-sources/{id}` | disconnect. `ManageProject`. Reviews and their last mirror stay; later deliveries get `410`; refresh no longer reads the provider. Audited `review_source.disconnect` |
| `GET /projects/{p}/review-links` | `{sources:[source], links:[link]}`. `ReadTasks`. Never returns secrets |
| `POST /projects/{p}/review-links` `{sourceId, kind?: pull_request\|issue, number, reviewer}` | `WriteTasks`. Reads the item first: nothing is created unless that read succeeds (`502` with `detail.code: "provider_unavailable"`, `404`, or `403 source_no_access`). Creates one task in the board's `review` column (else the first column) assigned to `reviewer` (a user id, required: `400` without one), whose inbox gets the usual `task_assigned` row (none when people assign themselves). The same item again → the existing link with `created: false` |
| `POST /review-links/{id}/refresh` | `ReadTasks`. Reads the item again and never changes the task. Unreachable → the mirror stays, `state: "stale"`, `lastError` set; `403` → the source becomes `no_access`; a later successful read restores `active`. Disconnected → answered from the stored mirror, without a read |
| `POST /review-hooks/{sourceId}` | provider deliveries, **unauthenticated**: `X-Mini-Signature: sha256=<hex HMAC-SHA256 of the raw body with the source secret>`, `X-Mini-Delivery: <id>`, body `{event: "item.updated", item}` or `{event: "access.revoked"}`, at most 256 KB. → `{outcome}`: `applied`, `duplicate` (that delivery id was already recorded: applied at most once), `older` (its `updatedAt` is not newer than the mirror: nothing changes), `ignored` (item not linked: deliveries never create reviews), `no_access`. Unknown source or bad signature → `401` before anything is recorded; disconnected → `410 source_disconnected` |

A **link** is `{id, taskId, projectId, source: {id, provider, scope, status: active|no_access|disconnected}, item: {kind, number, title, url, state, author, updatedAt}, state: current|stale|no_access|disconnected, lastSyncedAt, lastCheckAt, lastError, mirrored, miniOwned}`. `item` is the mirror: a closed list of provider fields (`mirrored`), read-only in Mini. Anything else in a provider payload (body, comments, attachments, reviewers) is dropped when parsed and never stored, audited or shown. `miniOwned` (`title, assignee, column, notes, due, comments`) is the task's, and only people change it: an item merged or closed upstream is shown, the reviewer still moves the card. `url` is accepted only as http(s).

* **Inbox:** `GET /orgs/{org}/notifications` rows about a task that holds a linked review carry `externalReview` (a link, as above). There is no second feed; the Portal inbox shows the source, a link to open the item, whether Mini is current with the last successful update, and which fields are mirrored.
* **Live:** sync, access and disconnect changes write an audit row `task.review_link` (`{workspaceId, projectId, linkId, sourceId, change, state}`, no provider payload), published as the event `task.review_link` on the project's audience, so hosts refresh `tasks`.
* **Simulator:** tests put an in-process `ReviewSimulator` on `PortalState::set_review_provider`. A running portal reads from `MINI_PORTAL_REVIEW_SIMULATOR=<loopback http(s) URL>` (`GET {base}/scopes/{scope}/items/{kind}/{number}` → the item, `403` or `404`; GET only, no redirects, 5 s timeout); any other host is refused at start. With no provider configured, links cannot be made and refresh reads as `stale`.

## Control room for shared Agent runs (Prompt 56)

A supervisor pauses *new dispatch* for one work order (a root task and its subtasks), reviews what is still in flight, then resumes under current permissions. It is a per-work-order control, not a service-health view.

- `GET /orgs/{org}/control-room` → `{orders: [...], at}`. Each order: `id`, `title` (null when the root is not readable), `team`, `rootVisible`, `paused`, `revision`, `control` (`paused`, `revision`, `reason`, `pausedBy`, `pausedAt`, `resumedBy`, `resumedAt`), `canIntervene`, `cannotInterveneBecause`, `runs`, `hiddenRuns` (a count only), `counts`, `limits`. Each run: `taskId`, `title`, `team`, `assignee`, `parentId`, `state`, `step`, `outcome` (`finished`, `failed`, `in_flight`, `unknown`, `waiting`, `not_started`), `note`, `pendingDecision`, `lastProgressAt`, `heldByDevice`. Runs in teams the caller cannot read are never listed or described, only counted.
- `GET /tasks/{id}/control` → `{order}`: the work order the task belongs to.
- `POST /tasks/{id}/control/pause {revision, reason}`: managers of the work order's team (or org admins). `409 control_changed` when `revision` is stale; a team that cannot see the order gets `404`, a reader without the right gets `403`.
- `POST /tasks/{id}/control/resume {revision, reviewed}`: `reviewed` must be true (`400` otherwise); the caller's permissions are checked at resume, not at pause.

While paused, a claim (including taking a stale claim back) and a lead bot's subtask split return `409 dispatch_paused`. A host that already holds a run may still report on it. Pausing never undoes, stops or rolls back anything already claimed, running or finished; a run whose host stopped confirming is `unknown`, not failed. Pause and resume are audited as `task.dispatch_paused` and `task.dispatch_resumed`.


## Organisation knowledge (repository)

An organisation can connect one git repository of Markdown files. The portal clones it, indexes it into `portal.db`, and serves a status, a folder tree, single entries and a search. Who may read a folder is set by the `ACCESS` files in the repository; see `docs/superpowers/specs/2026-11-23-org-knowledge-repo-design.md`. Phase 1 is read-only: there is no proposing, approving or capture yet. Code: `http/knowledge.rs`, `service/knowledge.rs`, `service/knowledge_read.rs`, `knowledge/`; tests: `crates/mini-portal/tests/knowledge.rs`.

| Route | What |
| --- | --- |
| `GET /orgs/{org}/knowledge/repo` | the status. `ManageKnowledge` |
| `PUT /orgs/{org}/knowledge/repo` `{url, branch?, username?, token?, sshKey?}` | connect, or change the connection, then start a sync. `ManageKnowledge`. → `{connected: true, repo}`. Audited `knowledge.repo.connect` (the address, the branch and how it signs in, never the token) |
| `DELETE /orgs/{org}/knowledge/repo` | remove the connection, the index and the clone. `ManageKnowledge`. → `{connected: false}`; harmless when nothing is connected. Audited `knowledge.repo.disconnect` |
| `POST /orgs/{org}/knowledge/repo/sync` | start a sync unless one is running. `ManageKnowledge`. → the status, so `syncing` is `true`. `400` when no repository is connected |
| `GET /orgs/{org}/knowledge/tree?path=` | the folders below `path` and the entries in it that the caller may see. `ReadKnowledge` |
| `GET /orgs/{org}/knowledge/entries/{path}` | one entry with its text. `ReadKnowledge` |
| `GET /orgs/{org}/knowledge/search?q=&limit=` | full-text search over the folders the caller may read. `ReadKnowledge` |

`{org}` is the organisation's id or slug. The two capabilities are `ReadKnowledge` (any active member of the organisation) and `ManageKnowledge` (org owners and admins, and portal operators). What a caller who lacks the capability is told:

* **Manage routes** (status, connect, disconnect, sync): an active member who is not an owner or admin gets `403`. Anyone who is not an active member of the organisation, including a removed or offboarding member, gets `404 "Not found."`.
* **Read routes** (tree, entry, search): they need only active membership, so an active member never gets `403` from them. Anyone else gets `404 "Not found."`.
* A portal operator who is not a member of the organisation is the one exception to both: an operator passes both capabilities, so neither check refuses them. An unknown organisation or an entry that does not exist is still `404` for an operator.
* **A closed entry** (the caller may not read its folder) gets `404 "Entry not found."`, the same answer as an entry that does not exist. This is on purpose: a client cannot tell the two apart.

An unknown organisation is `404`.

### Connecting

`url` is required and is one of `https://host/path`, `ssh://user@host/path` (a port is allowed), `user@host:path` or `local:<name>`. The short form `user@host:path` is stored as `ssh://user@host/path`, so its path starts at the root of the host, not in the home folder. Anything else is `400`.

Every text field is trimmed first. `url` must be a string. `branch`, `username`, `token` and `sshKey` must each be a string or `null`, and anything else is `400`. `null` for `branch` or `username` means the default; for `sshKey` it means none; for `token` it removes the stored one.

| Field | Rule |
| --- | --- |
| `url` | required. 1 to 2048 characters, with no whitespace, control character or backslash. `https://host[:port]/path` takes no user or password. `ssh://[user@]host[:port]/path`; a user is at most 64 characters (letters, digits, `.`, `_`, `-`, starting with a letter, digit or `_`). A host is at most 253 characters (letters, digits, `.`, `-`, starting with a letter or digit, no `..`); a port is 1 to 65535. The path has something after the slash, no `?`, `#` or `..` step. The short form `user@host:path` needs the user, takes no port, and its path may start with `/`. The portal does not follow redirects, so the address must be the repository's final one |
| `branch` | absent or `null` is `main`. 1 to 200 characters, with no whitespace, control character, backslash or any of `: ~ ^ ? * [`; not starting with `-` or `/`, not ending with `/` or `.`, and no `..`, `//` or `@{` |
| `username` | absent or `null` is `x-access-token`. 1 to 100 characters, with no whitespace, control character, backslash or colon. Used with a token |
| `token` | 8 to 512 characters, with no whitespace or control character; only with an `https://` address. A whitespace-only token is `400`, not a removal |
| `sshKey` | the name of a file in `<data>/knowledge/keys/<org id>/`, never a path: at most 128 characters (letters, digits, `.`, `_`, `-`, starting with a letter or digit, no `..`). An `ssh://` or short ssh address needs one. With an `https://` or `local:` address a non-empty `sshKey` is `400`, and so is a non-empty `sshKey` together with a new `token`. An empty string or `null` means none. A whitespace-only `sshKey` is `400`, not none |

* `local:<name>` is the folder `<data>/knowledge/local/<org id>/<name>` on the portal machine. `<name>` is lower-case letters, digits, dots, dashes and underscores, at most 64 characters. Each organisation has its own folder, so one organisation cannot connect a repository placed for another. `sshKey` and `local:<name>` are names, never paths.
* An `ssh://` address always signs in with the named key file, never with the keys of the user the portal runs as. A name that is not a file in the organisation's key folder is `400`.
* A token and an SSH key together are refused.
* The token is never sent back. The status carries only `tokenSet` and `tokenHint` (`…` and the last four characters).
* Leaving `token` out of a `PUT` keeps the stored one. `null` or an empty string (`""`) removes it. A kept token is refused when the address moves to another host: send the token again, or remove it. Leaving `sshKey` out keeps the stored key.
* A new `url` or `branch` removes the index of the old one; the same address and branch keep it.
* `400` when `git` 2.31 or newer is not on the portal machine (`PUT` and `POST /sync`).

### Status

`GET /repo` answers, with nothing connected, `{available, reason?, connected: false}`. `available` is `false` when `git` is missing or too old, and `reason` then says so. With a repository connected:

```json
{"available": true, "connected": true, "syncing": false,
 "repo": {"url": "https://git.acme.test/acme/knowledge.git", "branch": "main", "username": "x-access-token",
          "auth": "token", "tokenSet": true, "tokenHint": "…1234", "sshKey": null},
 "indexedCommit": "…", "lastSyncAt": 1700000000000,
 "lastError": {"at": 1700000000000, "message": "…"}, "unreachableSince": null,
 "counts": {"entries": 12, "folders": 5},
 "skipped": [{"path": "…", "reason": "…"}], "skippedTotal": 0,
 "faults": [{"folder": "…", "message": "…"}], "unattached": ["workspaces/eng"]}
```

* `auth` is `token`, `ssh` or `none`. `lastError` and `unreachableSince` are `null` when the last sync worked; times are milliseconds. `indexedCommit` and `lastSyncAt` are `null` until the first sync succeeds. `indexedCommit` is also `null` again after a `url` or `branch` change, and while a large re-index is in progress.
* `lastError.message` is the last line of git's own error output that is not one of git's closing hints, with any `Authorization:` value removed, at most 300 characters.
* `skipped` lists at most 200 files that were not indexed, each with a reason; `skippedTotal` counts them all. `reason` is one of: `outside_layout` (not under `org/` or `workspaces/`), `not_markdown` (not a `.md` file), `too_large` (an entry over 256 KiB, or an `ACCESS` file over 16 KiB), `not_text` (not UTF-8, or holds a NUL) and `bad_path` (not a safe path).
* An `ACCESS` file counts at the root, at `workspaces/` and `workspaces/<w>/projects/`, and in `org/`, any workspace or project folder and any folder below them; anywhere else it is skipped as `outside_layout`. One at `workspaces/` or `workspaces/<w>/projects/` is read as the root's is, with no workspace of its own, so a project name in it needs its workspace (`project:<w>/<p>`).
* `faults` lists each folder with a broken `ACCESS` file once. An `ACCESS` file over 16 KiB, or one that cannot be parsed, is a fault on its folder, which is closed to everyone but organisation owners and portal operators. A broken or oversized `mini-knowledge.json` is a fault on the root (`folder: ""`), and no workspace or project folder is matched while it is broken.
* `unattached` lists the workspace and project folders that matched no workspace or project of the organisation.

The portal fetches every connected repository every five minutes (a git run is killed after 120 seconds). `POST /sync` does it now. A run that is already going is not started twice.

### Reading

All three answers carry `stamp` = `{commit, syncedAt}`, the commit the answer was read from.

* **Tree.** `GET /tree?path=` (default the root) answers `{path, folders, entries, stamp}`. A folder is `{path, label, scope, canPropose, canApprove, fault}`; `scope` is `{kind: "org"|"workspace"|"project", id, name}` or `null`, and `fault` is a boolean. `canPropose` and `canApprove` are worked out from the rules and returned, but phase 1 has no route that acts on them. A folder shows only when the caller may read it or something under it. `entries` are the entry heads of `path` itself, empty when the caller may not read it. A path that is not there, not a safe path, or holds nothing the caller may see answers with empty lists. With no repository connected the answer is exactly `{"connected": false}`, with no `path`, `folders`, `entries` or `stamp`.
* **Entry.** `GET /entries/{path}` answers `{entry, stamp}`; with no repository connected it is `404 "Entry not found."`. The entry is the head plus `text` and `commit`. An entry the caller may not read and an entry that does not exist both give `404 "Entry not found."`; so does a path that cannot be an entry (`..`, an absolute path, an `ACCESS` file, the manifest). Reading an entry whose `share` is `portal` writes an audit row `knowledge.entry.read` with the path (never the text). If that row cannot be written the request fails and no text is returned.
* **Search.** `GET /search?q=&limit=` answers `{query, results, stamp}`; each result is an entry head plus `snippet`. The text is trimmed, at most 200 characters (`400` above that, and `400` when it is empty). This is checked before the no-repository answer, so a bad `q` is `400` even when nothing is connected. Only the first eight words count. They match as plain words, and the last one as a prefix; no search syntax is read. `limit` defaults to 20 and is held between 1 and 50. Only folders the caller may read are searched. With no repository connected the answer is exactly `{"connected": false}`.

An entry head is `{path, title, kind, share, state, pin, url, author, updatedAt}`. `kind` is `note`, `link`, `runbook`, `decision` or `handover`; a value that is not one of these becomes `note`. `share` is `portal` or `client`: the entry's own, else its folder's, and always `portal` under `_captured`. `pin` is `"onboarding"` or `null`. `state` is `reviewed`, or `captured` for a file under `_captured`. In phase 1 the only thing `share` changes is the audit row for reading a `portal` entry (see Entry above).

### Event

`knowledge.updated` goes to every member of the organisation and carries only `{"commit": …}`, never a path. The portal sends it when a sync indexes a new commit or changes the folders. It is not a live push to the Portal app in phase 1: the app reads again when it becomes visible, after a sync it was watching, and on its Refresh button.

## First team and workspace (client flow)

A new portal has no organisation: `register` with a setup code makes the operator account only. A person who accepts an invite that
names no workspace belongs to an organisation with none. The shell handles both (`ui/shell/src/pages/common/teamLogic.ts`,
`TeamWorkspace.tsx`): in onboarding's `managed` step and in Settings › Workspaces it shows a form, then calls `POST /orgs`
(only when there is no organisation) and `POST /orgs/{o}/workspaces`, refreshes the account (`POST /api/v1/accounts/{id}/refresh`) so
the host's cached `me` knows the new workspace, and switches to it. A member who is not owner or admin sees "ask an owner or admin" instead.
